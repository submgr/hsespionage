// Same guard as scripts/ignore-disconnect.mjs, for runtimes that start the
// server without that preload (production / `nuxt preview`). A client dropping
// its websocket must never take the process down.

const BENIGN_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ECONNABORTED',
  'ECANCELED',
  'ERR_STREAM_PREMATURE_CLOSE',
]);

const BENIGN_MESSAGE = /ECONNRESET|EPIPE|socket hang up|aborted|premature close/i;

type MaybeError = { code?: string; cause?: { code?: string }; message?: string } | string | null | undefined;

function isBenignDisconnect(err: MaybeError) {
  if (!err) return false;
  if (typeof err === 'string') return BENIGN_MESSAGE.test(err);
  const code = err.code ?? err.cause?.code;
  if (code && BENIGN_CODES.has(code)) return true;
  return typeof err.message === 'string' && BENIGN_MESSAGE.test(err.message);
}

type ProcessEvent = 'uncaughtException' | 'unhandledRejection';
type Listener = (...args: unknown[]) => unknown;

const EVENTS = new Set<string>(['uncaughtException', 'unhandledRejection']);

function install() {
  const scope = globalThis as typeof globalThis & { __hseDisconnectFilter?: boolean };
  if (scope.__hseDisconnectFilter) return;
  scope.__hseDisconnectFilter = true;

  const wrappers = new WeakMap<Listener, Listener>();
  const wrap = (listener: Listener): Listener => {
    const cached = wrappers.get(listener);
    if (cached) return cached;
    const wrapped: Listener = function (this: unknown, ...args: unknown[]) {
      if (isBenignDisconnect(args[0] as MaybeError)) {
        console.warn('[net] client dropped:', (args[0] as { code?: string })?.code || args[0]);
        return undefined;
      }
      return listener.apply(this, args);
    };
    wrappers.set(listener, wrapped);
    return wrapped;
  };

  const proc = process as unknown as Record<string, (event: string, listener: Listener) => unknown>;

  // Handlers registered before this plugin loaded, re-added through the raw API.
  const rawOn = proc.on.bind(process);
  const rawRemove = proc.removeListener.bind(process);
  for (const event of ['uncaughtException', 'unhandledRejection'] as ProcessEvent[]) {
    for (const listener of process.listeners(event).slice() as Listener[]) {
      rawRemove(event, listener);
      rawOn(event, wrap(listener));
    }
  }

  for (const method of ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) {
    const original = proc[method].bind(process);
    proc[method] = (event, listener) =>
      EVENTS.has(event) && typeof listener === 'function'
        ? original(event, wrap(listener))
        : original(event, listener);
  }

  for (const method of ['off', 'removeListener']) {
    const original = proc[method].bind(process);
    proc[method] = (event, listener) =>
      original(event, (EVENTS.has(event) && wrappers.get(listener)) || listener);
  }
}

export default defineNitroPlugin(() => {
  install();
});
