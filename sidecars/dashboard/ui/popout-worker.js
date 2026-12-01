/* Same-origin companion heartbeat worker — exempt from Chromium main-thread timer throttling. */
'use strict';

let tickTimer = null;

function startTicker(intervalMs) {
  const safeMs =
    Number.isFinite(Number(intervalMs)) && Number(intervalMs) >= 250
      ? Math.min(10000, Math.floor(Number(intervalMs)))
      : 1000;
  if (tickTimer !== null) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  tickTimer = setInterval(() => {
    try {
      self.postMessage({ type: 'tick', now: Date.now() });
    } catch {}
  }, safeMs);
}

self.onmessage = (ev) => {
  const msg = ev && ev.data && typeof ev.data === 'object' ? ev.data : null;
  if (!msg) return;
  if (msg.type === 'stop') {
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  } else if (msg.type === 'start') {
    startTicker(msg.intervalMs);
  }
};

startTicker(1000);
