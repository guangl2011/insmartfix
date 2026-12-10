'use client';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { Button, cx, focusRing } from '@insmartfix/ui-web';

export const BAD_CREDENTIALS = 'Email or password is incorrect';
export const NETWORK_ERROR = "Can't reach InsmartFix. Check your connection and try again.";
export const RATE_LIMITED = 'Too many attempts. Wait a minute and try again.';

type Failure = 'credentials' | 'network' | 'rate' | null;

export interface LoginFormProps {
  /** Same-origin BFF route; tests point it at an absolute URL. */
  endpoint?: string;
  /** Where to go once signed in (FR-1.1). */
  redirectTo?: string;
}

const FIELD =
  'min-h-button w-full rounded-lg border border-border-input bg-surface-2 px-4 text-body text-primary';

/**
 * Sign in (D§6.1, FR-1.1, FR-1.5). Enabled only when both fields are non-empty; disabled with a
 * spinner while submitting; a wrong password shows an inline message and keeps the fields; a
 * network failure shows the connection message with Retry. The token never reaches this code: the
 * BFF answers with the profile only and sets the httpOnly cookie.
 */
export function LoginForm({ endpoint = '/api/auth/login', redirectTo = '/inbox' }: LoginFormProps) {
  const router = useRouter();
  const ids = { email: useId(), password: useId(), error: useId() };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<Failure>(null);

  const canSubmit = email.trim() !== '' && password !== '' && !submitting;

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setFailure(null);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
        credentials: 'same-origin',
      });
      if (res.ok) {
        router.replace(redirectTo);
        router.refresh();
        return; // stay disabled while navigating
      }
      setFailure(res.status === 401 ? 'credentials' : res.status === 429 ? 'rate' : 'network');
    } catch {
      setFailure('network');
    }
    setSubmitting(false);
  }

  const message =
    failure === 'credentials'
      ? BAD_CREDENTIALS
      : failure === 'rate'
        ? RATE_LIMITED
        : failure === 'network'
          ? NETWORK_ERROR
          : null;

  return (
    <form
      method="post"
      onSubmit={submit}
      noValidate
      aria-describedby={message ? ids.error : undefined}
      className="flex flex-1 flex-col"
    >
      <fieldset disabled={submitting} className="m-0 flex flex-col gap-4 border-0 p-0">
        <legend className="sr-only">Sign in</legend>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.email} className="text-body-strong text-primary">
            Email
          </label>
          <input
            id={ids.email}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={failure === 'credentials' || undefined}
            aria-describedby={failure === 'credentials' ? ids.error : undefined}
            className={cx(FIELD, focusRing)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.password} className="text-body-strong text-primary">
            Password
          </label>
          <input
            id={ids.password}
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={failure === 'credentials' || undefined}
            aria-describedby={failure === 'credentials' ? ids.error : undefined}
            className={cx(FIELD, focusRing)}
          />
        </div>
        <div id={ids.error} role="alert" className="min-h-6">
          {message ? <p className="m-0 text-body-strong text-primary">{message}</p> : null}
        </div>
        {failure === 'network' ? (
          <Button variant="secondary" onClick={() => void submit()} data-testid="retry">
            Retry
          </Button>
        ) : null}
      </fieldset>
      <div className="sticky bottom-0 mt-auto bg-surface-0 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4">
        <Button
          type="submit"
          variant="primary"
          block
          disabled={!canSubmit}
          busy={submitting}
          busyLabel="Signing in…"
        >
          Sign in
        </Button>
      </div>
    </form>
  );
}
