'use client';
import type { ReactNode } from 'react';
import { BottomNav } from './BottomNav';
import { OfflineBanner } from './OfflineBanner';
import { ShellProvider } from './ShellProvider';

/** Authenticated frame: offline banner, one scrolling column, bottom nav (design §5). */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ShellProvider>
      <div className="mx-auto flex min-h-dvh w-full max-w-content flex-col bg-surface-0">
        <OfflineBanner />
        <div className="flex flex-1 flex-col">{children}</div>
        <BottomNav />
      </div>
    </ShellProvider>
  );
}
