/** Header the logout BFF route sets (see `handleLogout`); duplicated here so client code never imports server code. */
export const REVOKED_HEADER = 'x-ifx-revoked';

/** Messages the login page can show after sign-out, selected by `/login?notice=<key>` (allow-list). */
export const LOGIN_NOTICES = {
  'not-revoked':
    "You're signed out on this device. We couldn't reach the server to end the session everywhere; it will expire on its own.",
  'wipe-failed': "You're signed out, but some saved data on this device could not be removed.",
} as const;

export type LoginNoticeKey = keyof typeof LOGIN_NOTICES;

export const loginNotice = (key: string | undefined): string | null =>
  key && Object.hasOwn(LOGIN_NOTICES, key) ? LOGIN_NOTICES[key as LoginNoticeKey] : null;
