// The Ledger page's routes (PLAN-W9 3.4, stage D9): the ledger's lines a page at a time, and a synced project's Homes and Claims blocks
// (async git on the local ledger repo only, kept in memory on its refs, built at boot and rebuilt by the module's refresher step:
// ledger-speed S1, S2). The blocks are the Ledger page's only: Settings > Sync builds its own Homes rows (settings-speed S1), so the
// module shares nothing. server.mjs loads it with every module of the folder. It imports neither server.mjs nor another route module.
// The prose renderer's keys are no part of the answer: the page reads them as ctx.prose (GET /api/prose, readable-text S7).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ledgerConfig } from '../../lib/ledger.mjs';
import { isStale, leaderKey } from '../../lib/claims.mjs';

export default cx => {
  const { stAsync, readA, policyOf, machine, metaRootDir, one, statSig, track, asRefresher } = cx;
  // the Ledger tab (LEDGER-UX R1): `count` lines (default 100, max 2000) ending `offset` lines before the end ("show older" pages);
  // runs = the run ids the Runs page lists, so the tab links only those
  async function ledgerPage(p, url) {
    const n = url.searchParams.get('count'), o = url.searchParams.get('offset');
    const count = Math.min(2000, Math.max(1, Number.parseInt(n ?? '', 10) || 100)), offset = Math.max(0, Number.parseInt(o ?? '', 10) || 0);
    // the lines and the blocks side by side: each serial fs round waits a CPU slice on a busy machine (CI-48036554342)
    const [all, sync] = await Promise.all([p.ledger ? linesOf(p.ledger) : [], syncBlocks(p)]), end = Math.max(0, all.length - offset), start = Math.max(0, end - count);
    return { file: p.ledger ?? null, ledger: all.slice(start, end), total: all.length, count, offset, more: start > 0, ...sync };
  }
  // ledger-speed S1: the file's lines kept on its mtime + size (a GET stats it): the live ledger is 0.8 MB, read and split on every answer
  const lines = new Map();
  async function linesOf(f) {
    const s = await statSig(f), k = lines.get(f);
    if (k?.sig === s) return k.all;
    const text = await readA(f, null), all = text === null ? [] : text.replace(/\r/g, '').replace(/\n$/, '').split('\n');
    lines.set(f, { sig: s, all });
    return all;
  }
  // RM-46 S3 (SPEC sec. 8 S3): a synced project's Ledger page carries the Homes block (each other home's fetched head, the last fetch, lag,
  // clock offset) and the Claims block (work claims with the stale flag on this home's clock, the merge leader). Async git on the local
  // ledger repo only: the fetch is the sync loop's (S4), never the page's. {} when the project is not synced.
  // ledger-speed S1 (RM-b-82): that git (3 children: the home heads, the claims tree, its bodies) ran in every GET, 1.4 s warm live (a start
  // is 450-500 ms on Windows). Its result is kept per ledger repo in two parts, each on its ref files' text (+ packed-refs' stat: a pack
  // moves them there): homes on refs/sync/home/*, claims on refs/sync/claims (a renew moves it). The refresher rebuilds a part whose refs
  // moved while a page asked in the last o.ledgerWantMs (15 min); a GET whose refs moved before that turn awaits the build (started as
  // the refresher's: no start in the request), so no answer is older than the refs it read. A failed git (no claims ref yet) is kept as
  // empty under its sig, as the GET showed it before: the next move of the ref rebuilds it.
  const kept = new Map(), dirs = new Map();   // ledger dir -> { asked (ms), homes, claims: { sig, val, want, busy } }; project -> its ledger dir
  const refText = f => fs.promises.readFile(f, 'utf8').then(t => t.trim(), () => '-');
  async function sigsOf(L) {
    const hd = path.join(L, 'refs', 'sync', 'home'), homes = fs.promises.readdir(hd).catch(() => []).then(ns => Promise.all(ns.sort().map(h => refText(path.join(hd, h)).then(t => `${h} ${t}`))));
    const [hs, packed, claims] = await Promise.all([homes, statSig(path.join(L, 'packed-refs')), refText(path.join(L, 'refs', 'sync', 'claims'))]);
    return { homes: `${hs.join(',')}|${packed}`, claims: `${claims}|${packed}` };
  }
  const BUILD = {
    homes: async L => String(await gitA(L, ['for-each-ref', '--format=%(refname:lstrip=3) %(objectname)', 'refs/sync/home/']) || '').split('\n').filter(Boolean).map(l => l.split(' ')),
    // every claim at the tip (all projects': one listing serves each), its body parsed once; null = not JSON (that claim is left out)
    claims: async L => {
      const ls = String(await gitA(L, ['ls-tree', '-r', '-z', 'refs/sync/claims^{commit}']) || '').split('\0').filter(Boolean).map(l => { const [m, key] = l.split('\t'); return { sha: m.split(' ')[2], key }; })
        .filter(e => e.key.startsWith('work/') || e.key.startsWith('leader/'));
      const bodies = ls.length ? batchBodies(await gitA(L, ['cat-file', '--batch'], ls.map(e => e.sha).join('\n') + '\n') || Buffer.alloc(0)) : [];
      return ls.map((e, i) => { try { return { key: e.key, c: JSON.parse(bodies[i]) }; } catch { return { key: e.key, c: null }; } });
    },
  };
  /** part k of L at sig s: the kept value, else the build of s (queued behind one in flight, so the last sig asked lands last) */
  const entry = L => { let e = kept.get(L); if (!e) kept.set(L, e = { asked: 0, homes: {}, claims: {} }); return e; };
  function partOf(L, k, s) {
    const x = entry(L)[k];
    if (x.sig === s) return x.val;
    if (x.busy && x.want === s) return x.busy;
    x.want = s;
    const b = x.busy = (x.busy || Promise.resolve()).then(() => track(asRefresher(() => BUILD[k](L)))).then(v => { x.val = v; x.sig = s; if (x.busy === b) x.busy = null; return v; });
    return b;
  }
  const gitPart = async L => { const s = await sigsOf(L); return Promise.all([partOf(L, 'homes', s.homes), partOf(L, 'claims', s.claims)]); };
  // ledger-speed S2: the first GET after a start awaited that build in the request (909 ms S1, 1,521 ms speed-closeout: 3 git starts). The
  // refresher's first turn per project builds a synced one's parts and the ledger's lines and counts as an ask, so the window keeps them
  // fresh until a page asks; a GET in the meantime finds the build in flight on the same sig (partOf) and awaits it, never a second one
  const booted = new Set();
  async function bootKept(p) {
    booted.add(p.name);
    const r = await repoOf(p); if (!r) return;
    dirs.set(p.name, r.L); entry(r.L).asked = Date.now();
    await Promise.all([gitPart(r.L), p.ledger && linesOf(p.ledger)]);
  }
  /** the refresher's step: a project's repo at boot, then once a page asked it in the window */
  const refreshKept = p => { if (!booted.has(p.name)) return bootKept(p); const L = dirs.get(p.name); if (L && Date.now() - entry(L).asked < (cx.o.ledgerWantMs ?? 900000)) return gitPart(L); };
  const gitA = (dir, args, input) => new Promise(res => { const c = execFile('git', args, { env: { ...process.env, GIT_DIR: dir }, encoding: 'buffer', windowsHide: true, timeout: 60000, maxBuffer: 32 << 20 }, (e, out) => res(e ? null : out)); if (input !== undefined) c.stdin.end(input); });
  // cat-file --batch output -> [body string | null] in the order asked ("<sha> <type> <size>\n<body>\n" or "<name> missing\n")
  function batchBodies(buf) {
    const out = []; let i = 0;
    while (i < buf.length) { const nl = buf.indexOf(10, i), head = buf.subarray(i, nl).toString('utf8').split(' ');
      if (head[1] === 'missing' || head.length < 3) { out.push(null); i = nl + 1; continue; }
      const n = Number(head[2]); out.push(buf.subarray(nl + 1, nl + 1 + n).toString('utf8')); i = nl + 2 + n; }
    return out;
  }
  /** p's ledger repo dir and this home's id; null when p is not synced */
  async function repoOf(p) {
    let home; try { home = JSON.parse(await readA(path.join(p.state, 'home.json'), 'null'))?.id; } catch { home = null; /* a torn home.json: shown as not synced, no blocks */ }
    const cfg = home ? ledgerConfig(machine, { metaRoot: metaRootDir ?? path.resolve(p.state, '..', '..') }) : null;
    return cfg ? { home, L: cfg.dir } : null;
  }
  // a file the blocks read beside the git parts; a read that failed (a busy file) shows as empty, as when it was awaited in the try
  const small = f => readA(f, '{}').catch(() => '{}');
  async function syncBlocks(p) {
    const r = await repoOf(p); if (!r) return {};
    const { home, L } = r, now = Date.now();
    dirs.set(p.name, L);
    // the fold, the kept git parts and the two small files at once: one fs round, not four, per GET (CI-48036554342)
    const [s, [refs, ls], ftText, seenText] = await Promise.all([stAsync(p), gitPart(L), small(path.join(L, 'sync-fetch.json')), small(path.join(p.state, 'sync', 'claims-seen.json'))]);
    entry(L).asked = now; const newest = s.newest || {};
    let ft = {}; try { ft = JSON.parse(ftText) || {}; } catch { /* a torn file: no fetch shown */ }
    // dash-process P4: a row carries the home's newest record time (newest_at), not a lag on this clock: the page counts the lag, so an
    // answer with nothing changed keeps its etag (a nested clock field is in the hash) and is 304
    const rows = await Promise.all(refs.filter(([h]) => h !== home).map(async ([h, head]) => {
      const m = (await fs.promises.stat(path.join(p.state, 'homes', h, 'records.jsonl')).catch(() => null))?.mtimeMs, ts = newest[h];
      return { home: h, head, newest_at: ts ? new Date(ts).toISOString() : null, ahead_s: ts && m ? Math.max(0, Math.round((ts - m) / 1000)) : null };
    }));
    // the claims at the fetched tip (kept: one ls-tree, one cat-file --batch per move); seen = this home's observer clock (S2b)
    let seen = {}; try { seen = JSON.parse(seenText) || {}; } catch { /* a torn file: nothing seen yet */ }
    const pol = policyOf(p).policy.sync, work = [], lk = leaderKey(p.name);
    let leader = null;
    for (const { key, c } of ls) { if (c === null || !(key.startsWith(`work/${p.name}/`) || key === lk)) continue;   // a body that is not JSON: that claim is left out
      if (key === lk) { leader = c; continue; }
      if (c?.kind === 'work') work.push({ key, home: c.home, lane: c.lane, n: c.n, run: c.run ?? null, items: c.items || [], renewed_at: c.renewed_at, stale: c.home !== home && isStale(seen[key], c, now, pol) }); }
    return { homes: { home, fetched_at: ft.fetched_at ?? null, fetch_error: ft.fetch_error ?? null, rows }, claims: { work, leader } };
  }

  return {
    routes: { 'GET /api/ledger': ({ url }) => ledgerPage(one(url), url) },
    refresh: p => refreshKept(p),   // the boot build, then a kept repo whose refs moved, rebuilt between two GETs
  };
};
