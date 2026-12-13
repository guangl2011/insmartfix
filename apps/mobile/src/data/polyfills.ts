/**
 * Hermes has no global `MessageEvent`, but `rettime` (an MSW dependency, loaded by the in-process
 * contract mocks) does `class TypedEvent extends MessageEvent` at module load. Without this the
 * release bundle throws "Property 'MessageEvent' doesn't exist" before the first screen and the
 * app dies on launch (Nightly Maestro: login never shown). Import this BEFORE any `msw` import.
 */
const g = globalThis as {
  MessageEvent?: unknown;
  Event?: new (type: string, init?: object) => object;
};

if (typeof g.MessageEvent === 'undefined' && typeof g.Event === 'function') {
  const BaseEvent = g.Event;
  class MessageEventPolyfill extends (BaseEvent as new (type: string, init?: object) => object) {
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
  g.MessageEvent = MessageEventPolyfill;
}

export {};
