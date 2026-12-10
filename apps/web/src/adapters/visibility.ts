/** `visibilitychange` -> core VisibilityPort: visible only while the tab is in the foreground. */
import type { VisibilityPort } from '@insmartfix/core';

export function createBrowserVisibility(doc: Document = document): VisibilityPort {
  return {
    isVisible: () => doc.visibilityState !== 'hidden',
    subscribe(listener) {
      const onChange = () => listener(doc.visibilityState !== 'hidden');
      doc.addEventListener('visibilitychange', onChange);
      return () => doc.removeEventListener('visibilitychange', onChange);
    },
  };
}
