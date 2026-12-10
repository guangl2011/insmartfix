/** `navigator.onLine` + online/offline events -> core ConnectivityPort (plan §4). */
import type { ConnectivityPort } from '@insmartfix/core';

export function createBrowserConnectivity(win: Window = window): ConnectivityPort {
  return {
    isOnline: () => win.navigator.onLine !== false,
    subscribe(listener) {
      const on = () => listener(true);
      const off = () => listener(false);
      win.addEventListener('online', on);
      win.addEventListener('offline', off);
      return () => {
        win.removeEventListener('online', on);
        win.removeEventListener('offline', off);
      };
    },
  };
}
