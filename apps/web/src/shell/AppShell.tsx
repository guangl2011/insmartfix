'use client';
import type { ReactNode } from 'react';
import { cx, focusRing } from '@insmartfix/ui-web';
import { BottomNav } from './BottomNav';
import { OfflineBanner } from './OfflineBanner';
import { ShellProvider } from './ShellProvider';

/** Authenticated frame: offline banner, one scrolling column, bottom nav (design §5). */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ShellProvider>
      <div className="mx-auto flex min-h-dvh w-full max-w-content flex-col bg-surface-0">
        <a
          href="#content"
          className={cx(
            'sr-only focus:not-sr-only focus:m-2 focus:rounded-lg focus:bg-surface-2 focus:px-4 focus:py-3 focus:text-body-strong focus:text-primary',
            focusRing,
          )}
        >
          Skip to content
        </a>
        <OfflineBanner />
        <div id="content" tabIndex={-1} className="flex flex-1 flex-col outline-none">
          {children}
        </div>
        <BottomNav />
      </div>
    </ShellProvider>
  );
}
