// Preloaded via NODE_OPTIONS so it lands in the Nuxt CLI process *and* the dev
// server it forks. A browser tab closing mid-websocket surfaces as a raw
// ECONNRESET, which the dev server treats as fatal and answers with a restart.
// Here we wrap every uncaughtException/unhandledRejection listener (including
// the ones Nuxt registers later) so those drops never reach them.

const BENIGN_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ECONNABORTED',
  'ECANCELED',
  'ERR_STREAM_PREMATURE_CLOSE',
]);

const BENIGN_MESSAGE = /ECONNRESET|EPIPE|socket hang up|aborted|premature close/i;

function isBenignDisconnect(err) {
  if (!err) return false;
  const code = err.code ?? err.cause?.code;
  if (code && BENIGN_CODES.has(code)) return true;
  const message = typeof err === 'string' ? err : err.message;
  return typeof message === 'string' && BENIGN_MESSAGE.test(message);
}

globalThis.__hseDisconnectFilter = true;

const EVENTS = new Set(['uncaughtException', 'unhandledRejection']);
const wrappers = new WeakMap();

function wrap(listener) {
  let wrapped = wrappers.get(listener);
  if (wrapped) return wrapped;
  wrapped = function (err, ...rest) {
    if (isBenignDisconnect(err)) {
      console.warn('[net] client dropped:', err?.code || err?.message || err);
      return undefined;
    }
    return listener.call(this, err, ...rest);
  };
  wrappers.set(listener, wrapped);
  return wrapped;
}

for (const method of ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) {
  const original = process[method].bind(process);
  process[method] = (event, listener) =>
    EVENTS.has(event) && typeof listener === 'function'
      ? original(event, wrap(listener))
      : original(event, listener);
}

for (const method of ['off', 'removeListener']) {
  const original = process[method].bind(process);
  process[method] = (event, listener) =>
    original(event, (EVENTS.has(event) && wrappers.get(listener)) || listener);
}
