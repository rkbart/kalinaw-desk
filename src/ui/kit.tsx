import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { BedDouble, CheckCircle2, CircleSlash, Sparkles, Wrench, X } from 'lucide-react';
import { isConflict } from '../db';
import { ValidationError } from '../lib/validation';
import { formatMoney } from '../lib/money';
import type { HkStatus } from '../modules/rooms/service';
import { hkLabels } from '../modules/rooms/service';
import { statusLabels, type StayStatus } from '../modules/stays/service';

// ---------- data loading + refresh after any change ----------

const listeners = new Set<() => void>();
/** Call after a successful save: every mounted useLoad re-runs, so all screens show the new state. */
export const dataChanged = () => listeners.forEach((l) => l());

export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const run = useCallback(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    load()
      .then((data) => live && setState({ data, loading: false }))
      .catch((e) => live && setState({ error: errorText(e), loading: false }));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    let cancel = run();
    const reload = () => {
      cancel();
      cancel = run();
    };
    listeners.add(reload);
    return () => {
      cancel();
      listeners.delete(reload);
    };
  }, [run]);
  return state;
}

export function errorText(e: unknown) {
  if (isConflict(e)) return 'This record was changed by someone else. It has been reloaded; check it and try again.';
  return (e as Error)?.message ?? String(e);
}

/** Runs a save: busy state, field errors, toast on success, refresh. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const run = async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const result = await fn();
      if (success) toast(success);
      dataChanged();
      return result;
    } catch (e) {
      if (e instanceof ValidationError) setFields(e.fields);
      setError(errorText(e));
      if (isConflict(e)) dataChanged();
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  /** Like run, but resolves true on success even when fn returns nothing. */
  const ok = async (fn: () => Promise<unknown>, success?: string) => (await run(async () => (await fn(), true), success)) === true;
  return { run, ok, busy, error, fields, clear: () => (setError(null), setFields({})) };
}

// ---------- toasts ----------

const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string }[]>([]);
  const push = useCallback((msg: string) => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, msg }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2">
        {items.map((t) => (
          <div key={t.id} className="flex items-center gap-2 rounded-md bg-ink px-4 py-2.5 text-sm text-white shadow-lg">
            <CheckCircle2 size={16} aria-hidden /> {t.msg}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- buttons ----------

type Tone = 'primary' | 'quiet' | 'plain' | 'danger';
const tones: Record<Tone, string> = {
  primary: 'bg-reef text-white hover:bg-reef-deep border border-reef',
  quiet: 'bg-pane text-ink border border-edge hover:bg-pearl',
  plain: 'text-ink hover:bg-pearl border border-transparent',
  danger: 'bg-pane text-danger border border-danger/60 hover:bg-danger hover:text-white',
};

export function Button({ tone = 'quiet', size = 'md', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; size?: 'sm' | 'md' | 'lg' }) {
  const sizes = { sm: 'h-8 px-2.5 text-sm', md: 'h-10 px-3.5', lg: 'h-12 px-5 text-base' };
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${sizes[size]} ${tones[tone]} ${className}`}
      {...props}
    />
  );
}

export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="rounded border border-shallows bg-pane px-1.5 py-0.5 font-sans text-xs text-tide">{children}</kbd>
);

// ---------- form fields ----------

const inputCls = 'w-full rounded-md border border-edge bg-pane px-3 h-10 text-[15px] text-ink placeholder:text-tide/70 disabled:bg-pearl aria-[invalid=true]:border-danger';

function FieldShell({ label, hint, error, id, children, className = '' }: { label: string; hint?: ReactNode; error?: string; id: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">{label}</label>
      {children}
      {error ? (
        <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-danger">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-sm text-tide">{hint}</p>
      ) : null}
    </div>
  );
}

export function Field({ label, hint, error, className, ...props }: { label: string; hint?: ReactNode; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <FieldShell label={label} hint={hint} error={error} id={id} className={className}>
      <input id={id} className={inputCls} aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined} {...props} />
    </FieldShell>
  );
}

export function Select({ label, hint, error, className, children, ...props }: { label: string; hint?: ReactNode; error?: string } & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <FieldShell label={label} hint={hint} error={error} id={id} className={className}>
      <select id={id} className={inputCls} aria-invalid={!!error} {...props}>{children}</select>
    </FieldShell>
  );
}

export function TextArea({ label, hint, error, className, ...props }: { label: string; hint?: ReactNode; error?: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <FieldShell label={label} hint={hint} error={error} id={id} className={className}>
      <textarea id={id} className={`${inputCls} h-auto min-h-20 py-2`} aria-invalid={!!error} {...props} />
    </FieldShell>
  );
}

export const FormError = ({ error }: { error: string | null }) =>
  error ? <p role="alert" className="rounded-md border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{error}</p> : null;

// ---------- dialog + drawer (native <dialog>: focus trap, Esc and backdrop for free) ----------

export function Dialog({ open, onClose, title, children, wide = false }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={`m-auto rounded-lg bg-pane p-0 text-ink shadow-2xl ${wide ? 'w-[720px]' : 'w-[460px]'} max-w-[calc(100vw-2rem)]`}
      aria-labelledby="dialog-title"
    >
      {open && (
        <div className="p-6">
          <div className="mb-5 flex items-start justify-between gap-4">
            <h2 id="dialog-title" className="font-serif text-2xl leading-tight">{title}</h2>
            <button onClick={onClose} aria-label="Close" className="-m-1 rounded p-1 text-tide hover:bg-pearl"><X size={20} /></button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function Drawer({ open, onClose, label, children }: { open: boolean; onClose: () => void; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={label}
      className="m-0 ml-auto h-full max-h-none w-[600px] max-w-[95vw] bg-capiz p-0 text-ink shadow-2xl"
    >
      {open && children}
    </dialog>
  );
}

// ---------- chips ----------

const stayTone: Record<StayStatus, string> = {
  reserved: 'bg-reserved-tint text-reserved',
  checked_in: 'bg-inhouse-tint text-inhouse',
  checked_out: 'bg-departed-tint text-departed',
  cancelled: 'bg-departed-tint text-departed line-through',
  no_show: 'bg-dirty-tint text-dirty',
};
export const StayChip = ({ status }: { status: StayStatus }) => (
  <span className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold ${stayTone[status]}`}>{statusLabels[status]}</span>
);

const hkTone: Record<HkStatus, { cls: string; Icon: typeof Sparkles }> = {
  clean: { cls: 'bg-clean-tint text-clean', Icon: Sparkles },
  inspected: { cls: 'bg-clean text-white', Icon: CheckCircle2 },
  dirty: { cls: 'bg-dirty-tint text-dirty', Icon: BedDouble },
  out_of_order: { cls: 'bg-ooo-tint text-ooo', Icon: Wrench },
};
export function HkChip({ status, compact = false }: { status: HkStatus; compact?: boolean }) {
  const { cls, Icon } = hkTone[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold ${cls}`} title={hkLabels[status]}>
      <Icon size={12} aria-hidden />
      {compact ? <span className="sr-only">{hkLabels[status]}</span> : hkLabels[status]}
    </span>
  );
}

/** Room number on a little capiz pane — the app's one recurring motif. */
export const RoomPane = ({ number, size = 'md' }: { number: string | null; size?: 'md' | 'lg' }) =>
  number ? (
    <span className={`capiz-pane inline-grid place-items-center rounded-sm font-semibold text-ink ${size === 'lg' ? 'h-12 min-w-14 px-2 font-serif text-2xl' : 'h-8 min-w-11 px-1.5'}`}>{number}</span>
  ) : (
    <span className="inline-grid h-8 min-w-11 place-items-center rounded-sm border border-dashed border-edge px-1.5 text-xs text-tide" title="No room assigned yet">
      <CircleSlash size={14} aria-hidden /><span className="sr-only">No room</span>
    </span>
  );

export const Money = ({ value, className = '' }: { value: number; className?: string }) => (
  <span className={`tabular-nums ${value < 0 ? 'text-inhouse' : ''} ${className}`}>{formatMoney(value)}</span>
);

export const Loading = () => <p role="status" className="p-6 text-tide">Loading…</p>;
export const LoadError = ({ error }: { error?: string }) => (error ? <p role="alert" className="m-6 rounded-md border border-danger/40 bg-pane p-4 text-danger">{error}</p> : null);

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-shallows px-5 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-sm text-tide">{children}</div>}
    </div>
  );
}

/** Renders children into #print and opens the print dialog once. */
export function PrintPortal({ children, onDone }: { children: ReactNode; onDone: () => void }) {
  useEffect(() => {
    const after = () => onDone();
    window.addEventListener('afterprint', after);
    const t = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', after);
    };
  }, [onDone]);
  return createPortal(children, document.getElementById('print')!);
}
