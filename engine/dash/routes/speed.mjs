// The server's own timings (dash-latency, dash-speed S2; W9D10 moved their routes off server.mjs): GET /api/speed (every budget with its
// value, the open breaches), GET /api/timing (the slow requests and loop stalls of the ring, the file they go to) and the test-only
// GET /api/test/block (a loop block: o.testBlockMs caps it; unset, it is no route). The speedwatch and the timing ring stay in the core:
// every request passes through them, and close() stops them after the children. None reads project state: no snapshot is primed.
// perf-decay D5: POST /api/speed/paint, the page's click-to-paint of one tab switch, judged per tab by the watcher (`paint <tab>`).
export default cx => {
  const { o, fail } = cx, bare = fn => Object.assign(fn, { stateless: true });
  return {
    routes: {
      'GET /api/speed': bare(async () => { await cx.speed.ready; return cx.speed.view(); }),
      'GET /api/timing': bare(() => cx.timingView()),
      'GET /api/test/block': bare(({ url }) => { if (!o.testBlockMs) throw fail(404, 'Not found');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(Number(url.searchParams.get('ms')) || 0, o.testBlockMs)); return { ok: true }; }),
      // free: a paint row waits on no write (in the serial queue a slow write would add its wait to the next switch's own measure); the
      // watcher keeps it in memory, so no file is written per switch. The tab is an id word: the page's, never a path or a label
      'POST /api/speed/paint': Object.assign(({ data }) => { const { tab, ms } = data ?? {};
        if (typeof tab !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(tab) || typeof ms !== 'number' || !(ms >= 0 && ms <= 600000)) throw fail(400, 'A paint row is { tab, ms }: the tab id and the ms from the click to its paint');
        return { kept: cx.speed.paint(tab, Math.round(ms)) }; }, { free: true }),
    },
  };
};
