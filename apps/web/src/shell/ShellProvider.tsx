'use client';
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import {
  createServerClock,
  systemClock,
  type ConnectivityPort,
  type ServerClock,
  type VisibilityPort,
} from '@insmartfix/core';
import { createBrowserConnectivity, createBrowserVisibility } from '../adapters';

export interface ShellPorts {
  connectivity: ConnectivityPort;
  visibility: VisibilityPort;
  /** Device clock corrected by every API response's `server_time` (FR-2.4). */
  clock: ServerClock;
}

const Ctx = createContext<ShellPorts | null>(null);

/** What a server render sees: online and visible, so nothing flashes offline before hydration. */
const SERVER_PORTS: ShellPorts = {
  connectivity: { isOnline: () => true, subscribe: () => () => {} },
  visibility: { isVisible: () => true, subscribe: () => () => {} },
  clock: createServerClock(systemClock()),
};

/** Supplies the browser ports to core. Tests pass their own `ports`. */
export function ShellProvider({ children, ports }: { children: ReactNode; ports?: ShellPorts }) {
  const value = useMemo<ShellPorts>(
    () =>
      ports ??
      (typeof window === 'undefined'
        ? SERVER_PORTS
        : {
            connectivity: createBrowserConnectivity(),
            visibility: createBrowserVisibility(),
            clock: createServerClock(systemClock()),
          }),
    [ports],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useShellPorts(): ShellPorts {
  const v = useContext(Ctx);
  if (!v) throw new Error('useShellPorts must be used inside <ShellProvider>');
  return v;
}

/** Live connectivity; online on the server render so there is no offline flash on load. */
export function useOnline(): boolean {
  const { connectivity } = useShellPorts();
  return useSyncExternalStore(
    (cb) => connectivity.subscribe(cb),
    () => connectivity.isOnline(),
    () => true,
  );
}

export function useVisible(): boolean {
  const { visibility } = useShellPorts();
  return useSyncExternalStore(
    (cb) => visibility.subscribe(cb),
    () => visibility.isVisible(),
    () => true,
  );
}
