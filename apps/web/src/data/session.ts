import { cookies } from 'next/headers';
import { fetchMe, type MeResult } from './server';
import { SESSION_COOKIE } from '../server/session';

/** Resolve the signed-in user for this request (server components only). */
export async function getMe(): Promise<MeResult> {
  const jar = await cookies();
  return fetchMe(jar.get(SESSION_COOKIE)?.value ?? null);
}
