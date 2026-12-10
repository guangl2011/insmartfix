import { getServerConfig } from '@/lib/config';

/** Fail closed at startup on a bad or unsafe configuration (e.g. DATA_SOURCE=mock in production). */
export function register() {
  getServerConfig();
}
