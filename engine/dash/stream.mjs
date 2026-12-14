// State stream (META-VISUAL-B S1; META-QUEUE "Queued" 4, the #4 push channel): GET /api/stream?project=<name|all> = ONE
// Server-Sent-Events stream per dashboard tab, replacing the page's 15 s full refetch. It sends what changed, when it changes:
//   state  {project, paused, quiet, tick_locked}       on connect, then on every flip (PAUSED / QUIET / tick.lock files)
//   rec    {project, file, records: [...]}            each complete line appended to a records file (records / runs /
//                                                     deliverables .jsonl), in file order; id = the byte cursor after it
//   pulse  {project, ts}                              the heartbeat dir changed (a run beat): at most one per pulseMs
//   derived {project, ts, parts}                      something the tabs show that is not a record changed: a watched file
//                                                     (ledger, the usage reading, live usage, docs) or an async cache the
//                                                     server refreshes (deliverables from git, account usage) - a part of
//                                                     sig() differs; parts = the names of the parts changed since the last
//                                                     one sent (dash-speed S11a: a tab refetches only for the parts it reads).
//                                                     At most one per pulseMs. kick() runs every deriveMs while watched.
//                                                     DEC-341: a part of urgent() differs (the end of a rebuild a page shows
//                                                     as refreshing) -> sent at once, outside that window; it carries the
//                                                     pending sig parts. Bounded by its source (one per rebuild).
//   reset  {project, file}                            a records file shrank (rewritten): the page refetches everything
//   chat   {project, i, line} | {project, live}       controller-window L2: a source's feed (the controller chat): each thread line (i =
//                                                     its line number) and each live event, the join snapshot first. Per tab, from its
//                                                     greeting on; no id (it moves no record cursor: a resume re-reads the chat's tail)
// One poller per watched set, shared by its clients (refcounted, stops lingerMs after the last leaves). Cost per poll: one
// stat per records file + flag + the hb dir, and the appended bytes - nothing when nothing changed (DEC-683: idle ~ free).
// controller-window E1 (PLAN 3.4 "faster source"): a hub also watches the folders of its records files (fs.watch); a change there polls at
// once (a burst of writes = one poll, WATCH_MS later), so a record reaches the tabs in tens of ms, not up to a second. The 1,000 ms poll
// stays as the net: a watch that drops an event, a folder fs.watch cannot watch (a network share), a change during a poll.
// Read-only: it never writes a record or a file (DIR-72 strictly additive).
import fs from 'node:fs';
import path from 'node:path';
import { encodeCursor } from './feed.mjs';
import { watchDir } from '../lib/watchdir.mjs';

const MAX_CATCHUP = 1 << 20;   // a resume further back than 1 MB per file is a reset (the page refetches)
const CHUNK = 200;             // records per rec event
const WATCH_MS = 30;           // E1: a change seen by the watch polls this long after it (the writes of one act land together)

/**
 * o: { pollMs = 1000, pulseMs = 15000, deriveMs = 60000, lingerMs = 10000, max = 16, boot = null }. boot: the server's start mark, in every
 *   hello (inbox-live S4: the reconnect after a restart tells an open page that it is older than the server).
 * join(key, sources, res, cursor): sources = [{ project, files: {name: path}, flags: () => object, hbDir, sig?: () => {part: string},
 *   urgent?: () => {part: string}, kick?: () => void, poll?: () => Promise<(path) => size>, feed?: (emit(event, data)) => off }] -> false at the cap.
 *   poll: the 1 s poll drives the caller's state store first and takes each file's size from it (no second stat). feed: a push of the
 *   source's own, subscribed per tab after its greeting and ended when it leaves.
 */
export function createStreams({ pollMs = 1000, pulseMs = 15000, deriveMs = 60000, lingerMs = 10000, max = 16, boot = null } = {}) {
  const hubs = new Map();
  let clients = 0, closed = false;
  // CI-47591473406: a poll's client list is taken before its awaits; a response ended inside them (close(), the tab leaving) is
  // still in it, and Node reports a write after end through the response's 'error' event, not a throw - so it is checked here
  const write = (res, event, data, id) => { if (res.writableEnded || res.destroyed) return; try { res.write(`${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* the socket is gone: its res 'close' leaves the hub, the event is dropped */ } };
  // META-DASH-ASYNC R1: every poll's stat / read / flag / sig is on fs.promises - a stalled syscall delays this hub's tick only
  const size = async f => { try { return (await fs.promises.stat(f)).size; } catch { return 0; } };
  const mtime = async d => { try { return (await fs.promises.stat(d)).mtimeMs; } catch { return 0; } };
  // a failed flags read throws (the poll retries): a { project } without paused would tell every tab the project runs again
  const flagsOf = async s => ({ project: s.project, ...(await s.flags()) });

  // complete lines in [from, to) of f -> { records, end } (end = the byte after the last newline; a partial line waits)
  async function readLines(f, from, to) {
    if (to <= from) return { records: [], end: from };
    const fh = await fs.promises.open(f, 'r');
    try {
      const b = Buffer.alloc(to - from); await fh.read(b, 0, b.length, from);
      const nl = b.lastIndexOf(10); if (nl < 0) return { records: [], end: from };
      const records = [];
      for (const l of b.subarray(0, nl).toString('utf8').split('\n')) { const t = l.trim(); if (!t) continue; try { records.push(JSON.parse(t)); } catch { /* torn line: skip */ } }
      return { records, end: from + nl + 1 };
    } finally { await fh.close(); }
  }
  const fileKey = (s, name) => `${s.project}/${name}`;
  // a source's parts {name: signature}; a failed read is null - no part is taken as changed (the next poll reads them again)
  const partsOf = async f => { try { return f ? { ...(await f()) } : {}; } catch { return null; /* a sig read failed: the kept parts stand, the next poll reads them again */ } };
  // the names of the parts of g that differ from the kept ones (a part gone counts); the kept ones become g
  const changed = (kept, g) => { const out = new Set(); for (const k of new Set([...Object.keys(kept), ...Object.keys(g)])) if (String(kept[k]) !== String(g[k])) out.add(k); return out; };
  const sendDerived = (d, s, all) => { const parts = [...d.pend]; d.pend.clear(); for (const c of all) write(c.res, 'derived', { project: s.project, ts: new Date().toISOString(), parts }); };

  // send the appended lines of every file past the cursor `cur` to one client (or all: c = null); advance `cur` in place
  async function sendRecs(h, cur, targets) {
    for (const s of h.sources) {
      // dash-speed S5: poll() drives the server's state store (its one stat per log this second) and gives the sizes it found
      let sizeOf = size; if (s.poll) { try { const z = await s.poll(); sizeOf = async f => z(f); } catch { /* the store retries: stat here */ } }
      for (const [name, f] of Object.entries(s.files)) {
        const k = fileKey(s, name), at = cur[k] ?? 0, n = await sizeOf(f);
        if (n < at) { cur[k] = n; for (const c of targets) write(c.res, 'reset', { project: s.project, file: name }); continue; }
        if (n === at) continue;
        let r; try { r = await readLines(f, at, n); } catch { continue; }
        cur[k] = r.end;
        for (let i = 0; i < r.records.length; i += CHUNK) {
          const last = i + CHUNK >= r.records.length, id = last ? encodeCursor(cur) : null;
          for (const c of targets) write(c.res, 'rec', { project: s.project, file: name, records: r.records.slice(i, i + CHUNK) }, id);
        }
      }
    }
  }
  // one poll or join catch-up at a time per hub (h.busy = the promise of the one running). A poll takes its client list, then
  // awaits the files; a tab resuming inside those awaits read the not-yet-advanced cursor and was not in the list: the append
  // reached it by neither path (CI 43999056272). A join waits for the running poll and holds the next one off while it catches up.
  async function exclusive(h, fn) {
    while (h.busy) await h.busy;
    let done; h.busy = new Promise(r => { done = r; });
    try { return await fn(); } finally { h.busy = null; done(); }
  }
  async function tick(h) {
    if (h.busy) return;   // a slow poll is skipped over, never queued
    try { await exclusive(h, () => poll(h)); } catch { /* the next poll retries */ }
  }
  async function poll(h) {
    const all = [...h.clients];
    await sendRecs(h, h.cursor, all);
    for (const s of h.sources) {
      const fl = JSON.stringify(await flagsOf(s));
      if (fl !== h.flags.get(s.project)) { h.flags.set(s.project, fl); for (const c of all) write(c.res, 'state', JSON.parse(fl)); }
      const m = await mtime(s.hbDir), p = h.pulse.get(s.project);
      if (m !== p.m) { p.m = m; p.due = true; }
      // a pulse's ts is its window start (p.at): consecutive pulses are >= pulseMs apart by construction, the same ts for every client
      if (p.due && Date.now() - p.at >= pulseMs) { p.due = false; p.at = Date.now(); const ts = new Date(p.at).toISOString(); for (const c of all) write(c.res, 'pulse', { project: s.project, ts }); }
      const d = h.derived.get(s.project);
      if (s.kick && Date.now() - d.kicked >= deriveMs) { d.kicked = Date.now(); try { s.kick(); } catch { /* the next kick retries */ } }
      const g = await partsOf(s.sig);
      if (g) { for (const k of changed(d.sig, g)) d.pend.add(k); d.sig = g; }
      const u = await partsOf(s.urgent), now = u ? changed(d.urgent, u) : new Set();
      if (u) d.urgent = u;
      if (now.size) { for (const k of now) d.pend.add(k); sendDerived(d, s, all); }   // DEC-341: at once
      else if (d.pend.size && Date.now() - d.at >= pulseMs) { d.at = Date.now(); sendDerived(d, s, all); }
    }
  }
  // E1: each folder holding a watched file, once; only a change to one of those files counts (a chat thread write beside them does not)
  function watch(h) {
    const by = new Map();
    for (const s of h.sources) for (const f of Object.values(s.files)) { const d = path.dirname(path.resolve(f)); (by.get(d) ?? by.set(d, new Set()).get(d)).add(path.basename(f)); }
    for (const [d, names] of by) {
      try {
        const w = watchDir(d, { persistent: false }, (ev, name) => { if (name && !names.has(String(name))) return; if (!h.soon && h.clients.size) h.soon = setTimeout(() => { h.soon = null; tick(h); }, WATCH_MS); });
        h.watches.push(w);   // the folder gone, watchDir closes it: the poll stays
      } catch { /* not watchable here (no folder yet, a share): the poll alone */ }
    }
  }
  function stop(h) { clearInterval(h.timer); clearTimeout(h.linger); clearTimeout(h.soon); for (const w of h.watches) w.close(); hubs.delete(h.key); }
  function leave(h, c) {
    if (!h.clients.delete(c)) return;
    clients--;
    for (const off of c.offs ?? []) off?.();
    if (!h.clients.size) { clearTimeout(h.linger); h.linger = setTimeout(() => { if (!h.clients.size) stop(h); }, lingerMs); h.linger.unref?.(); }
  }

  const opening = new Map();   // key -> the hub being built (two tabs joining at once share one)
  async function open(key, sources) {
    const cur = {};
    for (const s of sources) for (const [name, f] of Object.entries(s.files)) cur[fileKey(s, name)] = await size(f);
    const pulse = new Map(), derived = new Map(), flags = new Map();
    for (const s of sources) {
      pulse.set(s.project, { m: await mtime(s.hbDir), at: 0, due: false });
      derived.set(s.project, { sig: (await partsOf(s.sig)) ?? {}, urgent: (await partsOf(s.urgent)) ?? {}, pend: new Set(), at: 0, kicked: Date.now() });
      flags.set(s.project, JSON.stringify(await flagsOf(s)));
    }
    const h = { key, sources, clients: new Set(), cursor: cur, flags, pulse, derived, timer: null, linger: null, busy: false, watches: [], soon: null };
    hubs.set(key, h);
    watch(h);
    return h;
  }
  /** -> Promise<false at the cap | true> */
  async function join(key, sources, res, cursor = null) {
    if (clients >= max) return false;
    clients++;   // the seat is taken before the first await (the cap holds for tabs joining at once)
    let h;
    try {
      h = hubs.get(key);
      if (!h) {
        if (!opening.has(key)) opening.set(key, open(key, sources).finally(() => opening.delete(key)));
        h = await opening.get(key);
      }
    } catch (e) { clients--; throw e; }
    // CI-47420374445: closed while its hub opened - close() never saw this tab, and a greeted stream would hold the closing server open:
    // its connection is cut (no answer yet), so the page reconnects to the dashboard that listens now
    if (closed) { clients--; if (!h.clients.size) stop(h); res.destroy(); return true; }
    clearTimeout(h.linger);
    const c = { res };
    h.clients.add(c);
    if (res.destroyed) { leave(h, c); return true; }   // the tab went away while the hub opened
    res.on('close', () => leave(h, c));
    await exclusive(h, () => greet(h, c, sources, cursor));
    // controller-window L2: each tab its own subscription to a source's push (the chat), from its greeting on - each line once per tab
    if (h.clients.has(c)) c.offs = h.sources.map(s => s.feed?.((event, data) => write(res, event, data)));
    if (!h.timer && !closed) { h.timer = setInterval(() => tick(h), pollMs); h.timer.unref?.(); }   // closed during the greeting: no poll after close
    return true;
  }
  // the new tab's first events: flags, then (a resume) the lines between its cursor and the hub's, then hello with the hub's cursor
  async function greet(h, c, sources, cursor) {
    const { res } = c;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    for (const s of sources) write(res, 'state', JSON.parse(h.flags.get(s.project)));
    // a resume: the lines between the client's cursor and the hub's, to this client only (too far back = reset)
    if (cursor) {
      const mine = {};
      for (const k of Object.keys(h.cursor)) mine[k] = Math.min(cursor[k] ?? h.cursor[k], h.cursor[k]);
      const far = Object.keys(mine).some(k => h.cursor[k] - mine[k] > MAX_CATCHUP);
      if (far) for (const s of sources) write(res, 'reset', { project: s.project, file: '*' });
      else {
        const hub = h.cursor;
        for (const s of h.sources) for (const [name, f] of Object.entries(s.files)) {
          const k = fileKey(s, name);
          if (mine[k] >= hub[k]) continue;
          const r = await readLines(f, mine[k], hub[k]);
          if (r.records.length) write(res, 'rec', { project: s.project, file: name, records: r.records }, null);
        }
      }
    }
    // exclusive holds the hub cursor fixed through replay or reset, until this tab has its resume point.
    write(res, 'hello', { at: new Date().toISOString(), boot }, encodeCursor(h.cursor));
  }
  /** every tab watching project refetches everything (the server rebuilt its store: what the tabs folded may be wrong) */
  const reset = project => { for (const h of hubs.values()) if (h.sources.some(s => s.project === project)) for (const c of h.clients) write(c.res, 'reset', { project, file: '*' }); };
  // inbox-hang S2 (CI 48201374648: the fixture's rmSync of the state dir failed EPERM after app.close): a poll or greeting already in its
  // awaits, and a hub still opening, read files under the state dir - close() settles once they have, and nothing starts after it
  const close = async () => { closed = true; const busy = [...opening.values()];
    for (const h of [...hubs.values()]) { if (h.busy) busy.push(h.busy); for (const c of h.clients) { try { c.res.end(); } catch { /* the tab is gone: its res 'close' leaves the hub, the next one is ended */ } } stop(h); }
    await Promise.allSettled(busy); };
  return { join, reset, close, hubs: () => hubs.size, clients: () => clients };
}
