import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getMe } from '@/src/data/session';
import { SessionMarker } from '@/src/account';
import { QueueRunner } from '@/src/completion';
import { AppShell, IdentityProvider, SessionError } from '@/src/shell';

export const dynamic = 'force-dynamic';

/** Authenticated frame. Resolves `GET /me` on the server; a bad session goes back to /login. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const result = await getMe();
  if (result.kind === 'unauthenticated') redirect('/login');
  return (
    <AppShell>
      {result.kind === 'ok' ? (
        <IdentityProvider me={result.me}>
          <SessionMarker />
          <QueueRunner />
          {children}
        </IdentityProvider>
      ) : (
        <SessionError />
      )}
    </AppShell>
  );
}
