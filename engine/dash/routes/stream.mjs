// The state stream (GET /api/stream; W9D10 moved it off server.mjs): record appends and flag flips pushed to the page, so it never polls.
// The hub (stream.mjs) is this module's: the core's parity check resets a project through cx.use('stream').streams, close() ends it
// through the close hook. Each source reads the core's store (cx.pollStore), every module's polled step and sig part (cx.hooks), and feeds
// the project's controller chat (controller-window L2: the controller module's chatFeed). L4: a one-project stream is that project's open window -
// each tab attaches its chat (chat.mjs attach: warm while attached) until it leaves; a stream of all projects warms none.
import path from 'node:path';
import { createStreams } from '../stream.mjs';
import { decodeCursor } from '../feed.mjs';
import { snap, newSnap, existsA, readTextA } from '../../lib/fsnap.mjs';
import { quietFlag } from '../../lib/tick.mjs';
import { readingFile } from '../../lib/liveusage.mjs';
import { branchesFile } from '../../lib/branches.mjs';
import { attach, readThreadA } from '../../lib/chat.mjs';

export default cx => {
  const { o, fail, pick, track, statSig, STREAM_MAX, RECORD_FILES } = cx;
  const streams = createStreams({ pollMs: o.streamPollMs ?? 1000, pulseMs: o.streamPulseMs ?? 15000, deriveMs: o.deliverablesTtlMs ?? 60000, lingerMs: o.streamLingerMs ?? 10000, max: STREAM_MAX, boot: cx.boot });
  // META-DASH-ASYNC R1: the hub polls on its own timers, which inherit the opening request's snapshot (AsyncLocalStorage) - each call
  // runs in a fresh one (a stale snapshot would hide every flip); the kick primes its project first (its derivations then read memory)
  const fresh = fn => snap.run(newSnap(), fn);
  // dash-speed S5: poll = the hub's 1 s poll drives the project's store (the store's own timer then skips it); size = the store's stat
  const streamSource = (p, window) => ({ project: p.name, hbDir: path.join(p.state, 'hb'), poll: async () => { const s = await cx.pollStore(p); cx.hooks('polled', p); return f => s.entry(f)?.size ?? 0; },
    files: Object.fromEntries(RECORD_FILES.map(f => [f, path.join(p.state, f + '.jsonl')])),
    flags: () => fresh(async () => { const [a, b, quiet, tick_locked] = await Promise.all([...cx.pausedFiles(p).map(existsA), existsA(quietFlag(p)), cx.use('runs').lockFreshA(p)]); return { paused: a || b, quiet, tick_locked }; }),
    // what the tabs show besides records, as named parts (dash-speed S11a: the derived event names those that changed, a tab refetches for
    // the parts it reads): the ledger, the account usage reading (burn), live usage, the branch scan (a landed Scan now / tick refresh repaints
    // the Branches view), the docs - one stat per file - and each module's sig parts (cache CONTENT hashes: an unchanged refresh is no event);
    // kick() keeps the caches fresh while watched
    sig: () => fresh(async () => {
      const stat = f => (f ? statSig(f) : '-'), [ledger, reading, live, branches, ...docs] = await Promise.all([p.ledger, readingFile(path.dirname(path.resolve(p.state))), o.liveUsage, branchesFile(p.state), ...(p.docs || []).map(d => d.path)].map(stat));
      return Object.assign({ ledger, reading, live, branches, docs: docs.join('|') }, ...await Promise.all(cx.hooks('sig', p)));
    }),
    // DEC-341: a new instruction view / the end of a rebuild a page shows as "refreshing" goes out at once, outside the pulse window
    // (bounded: one change per rebuild, a rebuild at most one per insTtlMs)
    urgent: () => ({ ins: cx.use('context').insSig(p.name) }),
    // CI-47601162502: a kick is a read under the state dir (tracked: close() awaits it), and one whose prime outlasts the start of close()
    // kicks no account worker - the close hooks already ended the running one, a new one wrote state/<p>/account-usage.json under the caller's rmSync
    kick: () => track(fresh(async () => { await cx.primeFor([p]); if (!cx.closing) cx.use('spend').accountKick(); })).catch(() => { /* the next kick retries */ }),   // the children: the refresher's
    // controller-window L2: the project's controller chat (its lines and live events) on this one stream, no second connection per tab
    // L4: a window's tab attaches once what a warm start reads (the thread, project.json, the machine budget) is read on fs.promises into a
    // snapshot of its own - the join reads no file sync; a tab gone by then attaches nothing
    feed: emit => { const off = cx.use('controller').chatFeed(p, emit); if (!window) return off;
      let detach = null, gone = false;
      fresh(() => Promise.all([readThreadA(p.state), readTextA(p.file), readTextA(o.budgetFile)]).then(() => { if (!gone) detach = attach(p.state); }))
        .catch(() => { if (!gone) detach = attach(p.state); /* a read failed: the attach goes on, the warm start reads what it needs itself */ });
      return () => { gone = true; off(); detach?.(); }; } });
  return {
    routes: {
      'GET /api/stream': async ({ req, res, url }) => { const ps = pick(url, { all: true }), from = decodeCursor(req.headers['last-event-id'] ?? '');
        if (!(await streams.join(ps.map(p => p.name).join('|'), ps.map(p => streamSource(p, ps.length === 1)), res, from))) throw fail(429, `Too many dashboard tabs open (max ${STREAM_MAX})`); },
    },
    share: { streams },
    close: () => streams.close(),   // app.close awaits it: a hub poll mid-read under the state dir has ended
  };
};
