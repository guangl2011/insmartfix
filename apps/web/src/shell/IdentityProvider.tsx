'use client';
import { createContext, useContext, type ReactNode } from 'react';
import type { MeResponse } from '@insmartfix/contracts';

const Ctx = createContext<MeResponse | null>(null);

/** The signed-in user, resolved by the server layout from `GET /me`. */
export function IdentityProvider({ me, children }: { me: MeResponse; children: ReactNode }) {
  return <Ctx.Provider value={me}>{children}</Ctx.Provider>;
}

export function useMe(): MeResponse {
  const me = useContext(Ctx);
  if (!me) throw new Error('useMe must be used inside <IdentityProvider>');
  return me;
}
