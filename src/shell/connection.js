// One stream per page. Ordinary disconnects use EventSource's built-in retry.
// After sleep a socket can still look open. A heartbeat detects that case even
// when nothing in the household changes.
export function follow(url, receive, lost, probe) {
  let stream, timer, last = 0, paused = false;
  const stale = () => Date.now() - last > 40_000 || Date.now() < last;
  function stop() {
    clearTimeout(timer);
    stream?.close();
    stream = null;
  }
  function open() {
    stop();
    if (paused) return;
    last = Date.now();
    const es = stream = new EventSource(url);
    es.onmessage = (e) => {
      if (stream !== es) return;
      last = Date.now();
      receive(JSON.parse(e.data));
    };
    es.addEventListener("heartbeat", () => { if (stream === es) last = Date.now(); });
    es.addEventListener("unpaired", () => { if (stream === es) { stop(); location.reload(); } });
    es.onerror = () => {
      if (stream !== es) return;
      lost(true);
      if (es.readyState !== EventSource.CLOSED) return;
      // A retired page token or a lost pairing needs a fresh page. Keep
      // retrying while the server itself is away, preserving any open work.
      async function check() {
        try {
          const res = await fetch(probe, { cache: "no-store", signal: AbortSignal.timeout(8000) });
          if (stream !== es) return;
          if (res.status === 401 || (res.ok && probe === "/api/registry")) return location.reload();
          if (res.ok) return open();
        } catch { /* still away */ }
        if (stream === es) timer = setTimeout(check, 2000);
      }
      clearTimeout(timer);
      timer = setTimeout(check, 1200);
    };
  }
  function wake() {
    if (document.hidden || paused) return;
    if (!stream || stale()) { lost(true); open(); }
  }
  addEventListener("offline", () => { stop(); lost(true); });
  addEventListener("online", open);
  addEventListener("pagehide", () => { paused = true; stop(); });
  addEventListener("pageshow", (e) => { if (e.persisted) { paused = false; open(); } });
  document.addEventListener("visibilitychange", wake);
  setInterval(wake, 5000);
  open();
  return open;
}

// Scanning again on an already linked browser should never leave a live
// six-digit code in its history.
export function clearScan() {
  const clear = () => { if (/^#\d{6}$/.test(location.hash)) history.replaceState(history.state, "", location.pathname + location.search); };
  clear();
  addEventListener("hashchange", clear);
}
