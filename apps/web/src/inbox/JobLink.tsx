'use client';
import Link from 'next/link';
import { createContext, useContext, type ComponentProps } from 'react';
import { useOnline } from '../shell';

/**
 * Offline read of a job opened from the inbox (FR-3.8, T-WO-6). A client-side navigation needs the
 * server; with no signal the browser would fall back to a full page load and land on its offline
 * page. So while offline a card tap is intercepted and the inbox shows the last packet this device
 * holds, in place.
 */
export const OfflineOpenContext = createContext<((woId: string) => void) | null>(null);

export function JobLink({ href, onClick, ...rest }: ComponentProps<typeof Link>) {
  const online = useOnline();
  const open = useContext(OfflineOpenContext);
  return (
    <Link
      href={href}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        // Leave modified and non-primary clicks (new tab) to the browser.
        if (
          e.defaultPrevented ||
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.altKey ||
          e.button !== 0
        )
          return;
        if (!online && open && typeof href === 'string') {
          e.preventDefault();
          open(href.split('/').pop() ?? '');
        }
      }}
    />
  );
}
