import type { ReactNode } from 'react';

export interface TopBarProps {
  title: string;
  /** e.g. a back link on the job detail. */
  leading?: ReactNode;
  trailing?: ReactNode;
}

/** Screen title bar (design §5). The title is the page's one h1. */
export function TopBar({ title, leading, trailing }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 flex min-h-[56px] items-center gap-2 border-b border-border bg-surface-2 px-4 pt-[env(safe-area-inset-top)]">
      {leading}
      <h1 className="m-0 flex-1 truncate text-headline text-primary">{title}</h1>
      {trailing}
    </header>
  );
}
