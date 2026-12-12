import { useState, type FormEvent, type ReactNode } from 'react';
import { appConfig } from '../app.config';
import { createOwner, resetOwnerPassword, signIn } from '../lib/auth';

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-full place-items-center p-6">
      <div className="w-full max-w-sm rounded-lg border border-line bg-surface p-8">
        <p className="text-sm text-muted">{appConfig.appName}</p>
        <h1 className="mb-6 text-2xl font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

function Field({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="mb-4 block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      <input className="w-full rounded border border-line bg-surface px-3 py-2 text-base" required {...props} />
    </label>
  );
}

function useSubmit(action: (form: FormData) => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await action(new FormData(e.currentTarget));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, onSubmit };
}

const Submit = ({ busy, children }: { busy: boolean; children: ReactNode }) => (
  <button disabled={busy} className="w-full rounded bg-accent px-4 py-2.5 font-medium text-accent-ink disabled:opacity-60">
    {busy ? 'Please wait…' : children}
  </button>
);

const ErrorText = ({ error }: { error: string | null }) =>
  error ? <p role="alert" className="mb-4 text-sm text-danger">{error}</p> : null;

function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }) {
  return (
    <Card title="Save your recovery code">
      <p className="mb-4 text-sm text-muted">
        If you forget the owner password, this code is the only way back in. Write it down or print this screen and keep it somewhere safe, away from this computer.
      </p>
      <p className="mb-6 rounded border border-line p-4 text-center font-mono text-lg tracking-wider" aria-label="Recovery code">{code}</p>
      <div className="flex gap-3">
        <button type="button" onClick={() => window.print()} className="flex-1 rounded border border-line px-4 py-2.5">Print</button>
        <button type="button" onClick={onDone} className="flex-1 rounded bg-accent px-4 py-2.5 font-medium text-accent-ink">I saved it</button>
      </div>
    </Card>
  );
}

/** First launch: create the owner account. There is no default password anywhere. */
export function FirstRun({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const { error, busy, onSubmit } = useSubmit(async (f) => {
    if (f.get('password') !== f.get('confirm')) throw new Error('The passwords do not match.');
    const { recoveryCode } = await createOwner({ name: String(f.get('name')), username: String(f.get('username')), password: String(f.get('password')) });
    setCode(recoveryCode);
  });
  if (code) return <RecoveryCode code={code} onDone={onDone} />;
  return (
    <Card title="Set up the owner account">
      <form onSubmit={onSubmit}>
        <ErrorText error={error} />
        <Field label="Your name" name="name" autoComplete="name" />
        <Field label="Username" name="username" autoComplete="username" />
        <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={8} />
        <Field label="Confirm password" name="confirm" type="password" autoComplete="new-password" />
        <Submit busy={busy}>Create account</Submit>
      </form>
    </Card>
  );
}

function RecoverOwner({ onBack }: { onBack: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const { error, busy, onSubmit } = useSubmit(async (f) => {
    if (f.get('password') !== f.get('confirm')) throw new Error('The passwords do not match.');
    setCode(await resetOwnerPassword(String(f.get('code')), String(f.get('password'))));
  });
  if (code) return <RecoveryCode code={code} onDone={onBack} />;
  return (
    <Card title="Reset the owner password">
      <form onSubmit={onSubmit}>
        <ErrorText error={error} />
        <Field label="Recovery code" name="code" autoComplete="off" spellCheck={false} />
        <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} />
        <Field label="Confirm new password" name="confirm" type="password" autoComplete="new-password" />
        <Submit busy={busy}>Reset password</Submit>
        <button type="button" onClick={onBack} className="mt-3 w-full text-sm text-muted underline">Back to sign in</button>
      </form>
    </Card>
  );
}

export function SignIn() {
  const [recovering, setRecovering] = useState(false);
  const { error, busy, onSubmit } = useSubmit(async (f) => {
    await signIn(String(f.get('username')), String(f.get('password')));
  });
  if (recovering) return <RecoverOwner onBack={() => setRecovering(false)} />;
  return (
    <Card title="Sign in">
      <form onSubmit={onSubmit}>
        <ErrorText error={error} />
        <Field label="Username" name="username" autoComplete="username" autoFocus />
        <Field label="Password" name="password" type="password" autoComplete="current-password" />
        <Submit busy={busy}>Sign in</Submit>
        <button type="button" onClick={() => setRecovering(true)} className="mt-3 w-full text-sm text-muted underline">
          Forgot the owner password?
        </button>
      </form>
    </Card>
  );
}
