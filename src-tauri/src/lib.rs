//! Database host for the app. The frontend sends SQL + parameters; this side owns the single
//! SQLite connection, so transactions are real (one connection, no pool) and backups are consistent.
//! The database lives in the OS app-data folder, never next to the executable, so updates and
//! reinstalls keep the data.

use rusqlite::{backup::Backup, types::ValueRef, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value};
use std::{fs, path::PathBuf, sync::Mutex, time::Duration};
use tauri::{Manager, State};

const DB_FILE: &str = "app.sqlite";
const KEEP_AUTO_BACKUPS: usize = 10;

struct Db {
    conn: Mutex<Connection>,
    dir: PathBuf,
}

type Res<T> = Result<T, String>;
fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn open(path: &PathBuf) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")?;
    Ok(conn)
}

fn to_sql(v: &Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as V;
    match v {
        Value::Null => V::Null,
        Value::Bool(b) => V::Integer(*b as i64),
        Value::Number(n) => n.as_i64().map(V::Integer).unwrap_or_else(|| V::Real(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => V::Text(s.clone()),
        other => V::Text(other.to_string()),
    }
}

fn to_json(v: ValueRef) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::Number(i.into()),
        ValueRef::Real(f) => Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::Array(b.iter().map(|x| Value::Number((*x).into())).collect()),
    }
}

fn params(p: &[Value]) -> Vec<rusqlite::types::Value> {
    p.iter().map(to_sql).collect()
}

#[tauri::command]
fn db_query(db: State<Db>, sql: String, params: Vec<Value>) -> Res<Vec<Map<String, Value>>> {
    let conn = db.conn.lock().map_err(err)?;
    let mut stmt = conn.prepare_cached(&sql).map_err(err)?;
    let cols: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
    let rows = stmt
        .query_map(rusqlite::params_from_iter(self::params(&params)), |row| {
            let mut m = Map::new();
            for (i, c) in cols.iter().enumerate() {
                m.insert(c.clone(), to_json(row.get_ref(i)?));
            }
            Ok(m)
        })
        .map_err(err)?;
    rows.collect::<rusqlite::Result<_>>().map_err(err)
}

#[derive(Serialize)]
struct RunResult {
    changes: usize,
}

#[tauri::command]
fn db_run(db: State<Db>, sql: String, params: Vec<Value>) -> Res<RunResult> {
    let conn = db.conn.lock().map_err(err)?;
    let changes = conn.execute(&sql, rusqlite::params_from_iter(self::params(&params))).map_err(err)?;
    Ok(RunResult { changes })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stmt {
    sql: String,
    params: Vec<Value>,
    expect_changes: Option<usize>,
    fail_message: Option<String>,
}

/// All statements in one transaction. Any error, or an `expectChanges` mismatch, rolls everything back.
#[tauri::command]
fn db_batch(db: State<Db>, statements: Vec<Stmt>) -> Res<()> {
    let mut conn = db.conn.lock().map_err(err)?;
    let tx = conn.transaction().map_err(err)?;
    for (i, s) in statements.iter().enumerate() {
        let n = tx.execute(&s.sql, rusqlite::params_from_iter(params(&s.params))).map_err(err)?;
        if let Some(want) = s.expect_changes {
            if n != want {
                return Err(s.fail_message.clone().unwrap_or_else(|| format!("CONFLICT: statement {i} expected {want} change(s), got {n}")));
            }
        }
    }
    tx.commit().map_err(err)
}

/// Consistent copy of the live database to `dest` (must not already exist).
#[tauri::command]
fn db_backup(db: State<Db>, dest: String) -> Res<()> {
    let dest = PathBuf::from(dest);
    if dest.exists() {
        fs::remove_file(&dest).map_err(err)?; // the save dialog already asked the user to confirm overwrite
    }
    let conn = db.conn.lock().map_err(err)?;
    conn.execute("VACUUM INTO ?1", [dest.to_string_lossy()]).map_err(err)?;
    Ok(())
}

fn auto_backup(conn: &Connection, dir: &PathBuf, label: &str) -> Res<PathBuf> {
    let folder = dir.join("backups");
    fs::create_dir_all(&folder).map_err(err)?;
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(err)?.as_secs();
    let safe: String = label.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
    let path = folder.join(format!("{secs}-{safe}.sqlite"));
    conn.execute("VACUUM INTO ?1", [path.to_string_lossy()]).map_err(err)?;
    // Keep the newest few automatic backups of each kind (on-close copies must not push out pre-migrate ones).
    let kind = format!("-{}", safe.split('-').take(2).collect::<Vec<_>>().join("-"));
    let mut files: Vec<_> = fs::read_dir(&folder)
        .map_err(err)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.file_name().map_or(false, |n| n.to_string_lossy().contains(&kind)))
        .collect();
    files.sort();
    while files.len() > KEEP_AUTO_BACKUPS {
        let _ = fs::remove_file(files.remove(0));
    }
    Ok(path)
}

/// Safety copy into <app-data>/backups, e.g. before a schema upgrade.
#[tauri::command]
fn db_auto_backup(db: State<Db>, label: String) -> Res<String> {
    let conn = db.conn.lock().map_err(err)?;
    auto_backup(&conn, &db.dir, &label).map(|p| p.to_string_lossy().into_owned())
}

/// Replaces the live database with `src` after checking it, keeping an automatic copy of the current data.
#[tauri::command]
fn db_restore(db: State<Db>, src: String) -> Res<()> {
    let source = Connection::open_with_flags(&src, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    let ok: String = source.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(|_| "That file is not a valid backup.".to_string())?;
    if ok != "ok" {
        return Err("That backup file is damaged and cannot be restored.".into());
    }
    let ours: Option<String> = source
        .query_row("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'", [], |r| r.get(0))
        .optional()
        .map_err(err)?;
    if ours.is_none() {
        return Err("That file is not a backup from this app.".into());
    }
    let mut conn = db.conn.lock().map_err(err)?;
    auto_backup(&conn, &db.dir, "pre-restore")?;
    Backup::new(&source, &mut conn).map_err(err)?.run_to_completion(256, Duration::from_millis(5), None).map_err(err)?;
    conn.execute_batch("PRAGMA foreign_keys = ON;").map_err(err)
}

#[tauri::command]
fn db_location(db: State<Db>) -> String {
    db.dir.join(DB_FILE).to_string_lossy().into_owned()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(&dir)?;
            let conn = open(&dir.join(DB_FILE))?;
            app.manage(Db { conn: Mutex::new(conn), dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![db_query, db_run, db_batch, db_backup, db_auto_backup, db_restore, db_location])
        .build(tauri::generate_context!())
        .expect("error while building the application")
        .run(|app, event| {
            // A copy on every close: a single counter PC's disk is the most likely thing to lose the data.
            if let tauri::RunEvent::Exit = event {
                let db = app.state::<Db>();
                let guard = db.conn.lock();
                if let Ok(conn) = &guard {
                    let _ = auto_backup(conn, &db.dir, "on-close");
                }
                drop(guard);
            }
        });
}
