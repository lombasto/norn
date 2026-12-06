// The server's own timings (dash-latency, dash-speed S2; W9D10 moved their routes off server.mjs): GET /api/speed (every budget with its
// value, the open breaches), GET /api/timing (the slow requests and loop stalls of the ring, the file they go to) and the test-only
// GET /api/test/block (a loop block: o.testBlockMs caps it; unset, it is no route). The speedwatch and the timing ring stay in the core:
// every request passes through them, and close() stops them after the children. None reads project state: no snapshot is primed.
export default cx => {
  const { o, fail } = cx, bare = fn => Object.assign(fn, { stateless: true });
  return {
    routes: {
      'GET /api/speed': bare(async () => { await cx.speed.ready; return cx.speed.view(); }),
      'GET /api/timing': bare(() => cx.timingView()),
      'GET /api/test/block': bare(({ url }) => { if (!o.testBlockMs) throw fail(404, 'Not found');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(Number(url.searchParams.get('ms')) || 0, o.testBlockMs)); return { ok: true }; }),
    },
  };
};
