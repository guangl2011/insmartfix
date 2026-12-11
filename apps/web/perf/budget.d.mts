export const BUDGET: Readonly<{
  performance: number;
  accessibility: number;
  firstContentfulPaintMs: number;
}>;
export function cookieFromSetCookie(setCookies: string[], name: string): string | null;
export function pickJobId(schedule: {
  active?: { wo_id: string }[];
  offers?: { wo_id: string }[];
}): string | null;
