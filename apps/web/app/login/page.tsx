import { SessionSweep } from '@/src/account';
import { loginNotice } from '@/src/account/notices';
import { LoginForm } from '@/src/auth/LoginForm';

/** Sign in (D§6.1): wordmark, tagline, email + password, one teal button. Nothing else. */
export default async function LoginPage({
  searchParams,
}: {
  searchParams?: Promise<{ notice?: string }>;
} = {}) {
  const notice = loginNotice((await searchParams)?.notice);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-content flex-col gap-8 px-4 pt-16">
      <header className="flex flex-col gap-1">
        <h1 className="m-0 font-display text-display text-primary">InsmartFix</h1>
        <p className="m-0 text-body text-secondary">Jobs that arrive diagnosed.</p>
      </header>
      {notice ? (
        <p role="status" data-testid="login-notice" className="m-0 text-body text-primary">
          {notice}
        </p>
      ) : null}
      <SessionSweep />
      <LoginForm />
    </main>
  );
}
