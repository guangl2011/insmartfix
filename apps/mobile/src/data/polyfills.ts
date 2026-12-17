/**
 * Web globals the MSW contract mocks need at module load, which Hermes/React Native do not have.
 * Without them the release bundle throws before the first screen and the app dies on launch
 * (Nightly Maestro: login never shown):
 *   - `MessageEvent`: `rettime` (MSW) does `class TypedEvent extends MessageEvent`.
 *   - `BroadcastChannel`: `msw/core/ws` does `new BroadcastChannel(...)` at import.
 *   - `localStorage`: MSW's cookie store refuses to start outside Node without it.
 *   - `crypto`: Hermes has no Web Crypto, so `newIdempotencyKey()` threw on every accept, decline,
 *     lifecycle advance and submit (the call surfaced as "Couldn't reach the server"). Backed by
 *     the platform CSPRNG via `expo-crypto`, never `Math.random`.
 * Import this BEFORE any `msw` / `@insmartfix/contracts/mocks` import. Existing globals are kept.
 */
type Ctor = new (type: string, init?: Record<string, unknown>) => object;
const g = globalThis as Record<string, unknown>;

function define(name: string, value: unknown): void {
  if (typeof g[name] === 'undefined') {
    Object.defineProperty(g, name, { value, configurable: true, writable: true });
  }
}

if (typeof g.Event === 'function') {
  const BaseEvent = g.Event as Ctor;
  class MessageEventPolyfill extends BaseEvent {
    readonly data: unknown;
    readonly origin: string;
    readonly lastEventId: string;
    readonly source: unknown;
    readonly ports: readonly unknown[];
    constructor(type: string, init: Record<string, unknown> = {}) {
      super(type, init);
      this.data = init.data ?? null;
      this.origin = (init.origin as string | undefined) ?? '';
      this.lastEventId = (init.lastEventId as string | undefined) ?? '';
      this.source = init.source ?? null;
      this.ports = (init.ports as unknown[] | undefined) ?? [];
    }
  }
  define('MessageEvent', MessageEventPolyfill);
}

/** In-process only: there is a single JS context, so nothing to broadcast to. */
class BroadcastChannelPolyfill {
  onmessage: ((event: unknown) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;
  constructor(readonly name: string) {}
  postMessage(): void {}
  close(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
  dispatchEvent(): boolean {
    return false;
  }
}
define('BroadcastChannel', BroadcastChannelPolyfill);

class MemoryStorage {
  #items = new Map<string, string>();
  get length(): number {
    return this.#items.size;
  }
  key(index: number): string | null {
    return [...this.#items.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.#items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.#items.set(key, String(value));
  }
  removeItem(key: string): void {
    this.#items.delete(key);
  }
  clear(): void {
    this.#items.clear();
  }
}
define('localStorage', new MemoryStorage());

if (
  typeof (g.crypto as { getRandomValues?: unknown } | undefined)?.getRandomValues !== 'function'
) {
  // Native module loaded only when the platform lacks Web Crypto (Hermes), so Node/jest never touch it.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const native: typeof import('expo-crypto') = require('expo-crypto');
  const existing = (g.crypto as Record<string, unknown> | undefined) ?? {};
  Object.defineProperty(g, 'crypto', {
    value: Object.assign(existing, {
      getRandomValues: native.getRandomValues,
      randomUUID: native.randomUUID,
    }),
    configurable: true,
    writable: true,
  });
}

export {};
