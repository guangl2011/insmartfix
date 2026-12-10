import { cookies } from 'next/headers';
import {
  fetchMe,
  fetchSchedule,
  fetchWorkOrder,
  type MeResult,
  type ScheduleResult,
  type WorkOrderResult,
} from './server';
import { SESSION_COOKIE } from '../server/session';

/** Resolve the signed-in user for this request (server components only). */
export async function getMe(): Promise<MeResult> {
  const jar = await cookies();
  return fetchMe(jar.get(SESSION_COOKIE)?.value ?? null);
}

export async function getSchedule(): Promise<ScheduleResult> {
  const jar = await cookies();
  return fetchSchedule(jar.get(SESSION_COOKIE)?.value ?? null);
}

export async function getWorkOrder(woId: string): Promise<WorkOrderResult> {
  const jar = await cookies();
  return fetchWorkOrder(jar.get(SESSION_COOKIE)?.value ?? null, woId);
}
