// The Ledger page's routes (PLAN-W9 3.4, stage D9): the ledger's lines a page at a time, and a synced project's Homes and Claims blocks
// (async git on the local ledger repo only), which Settings > Sync reads too through cx.use('ledger').syncBlocks. server.mjs loads it
// with every module of the folder. It imports neither server.mjs nor another route module.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ledgerConfig } from '../../lib/ledger.mjs';
import { isStale, leaderKey } from '../../lib/claims.mjs';

export default cx => {
  const { stAsync, readA, tail, policyOf, machine, metaRootDir, one } = cx;
  // the Ledger tab (LEDGER-UX R1): `count` lines (default 100, max 2000) ending `offset` lines before the end ("show older" pages);
  // runs = the run ids the Runs page lists, so the tab links only those
  async function ledgerPage(p, url) {
    const n = url.searchParams.get('count'), o = url.searchParams.get('offset');
    const count = Math.min(2000, Math.max(1, Number.parseInt(n ?? '', 10) || 100)), offset = Math.max(0, Number.parseInt(o ?? '', 10) || 0);
    const all = p.ledger ? await tail(p.ledger, Infinity) : [], end = Math.max(0, all.length - offset), start = Math.max(0, end - count);
    const sync = await syncBlocks(p);
    const ledger = all.slice(start, end), prose = await cx.use('inbox').proseOf(p, [{ body: ledger.join('\n') }]);   // the prose renderer's lanes / repo / Docs keys
    return { file: p.ledger ?? null, ledger, total: all.length, count, offset, more: start > 0, prose, ...sync };
  }
  // RM-46 S3 (SPEC sec. 8 S3): a synced project's Ledger page carries the Homes block (each other home's fetched head, the last fetch, lag,
  // clock offset) and the Claims block (work claims with the stale flag on this home's clock, the merge leader). Async git on the local
  // ledger repo only: the fetch is the sync loop's (S4), never the page's. {} when the project is not synced.
  const gitA = (dir, args, input) => new Promise(res => { const c = execFile('git', args, { env: { ...process.env, GIT_DIR: dir }, encoding: 'buffer', windowsHide: true, maxBuffer: 32 << 20 }, (e, out) => res(e ? null : out)); if (input !== undefined) c.stdin.end(input); });
  // cat-file --batch output -> [body string | null] in the order asked ("<sha> <type> <size>\n<body>\n" or "<name> missing\n")
  function batchBodies(buf) {
    const out = []; let i = 0;
    while (i < buf.length) { const nl = buf.indexOf(10, i), head = buf.subarray(i, nl).toString('utf8').split(' ');
      if (head[1] === 'missing' || head.length < 3) { out.push(null); i = nl + 1; continue; }
      const n = Number(head[2]); out.push(buf.subarray(nl + 1, nl + 1 + n).toString('utf8')); i = nl + 2 + n; }
    return out;
  }
  async function syncBlocks(p) {
    let home; try { home = JSON.parse(await readA(path.join(p.state, 'home.json'), 'null'))?.id; } catch { home = null; /* a torn home.json: shown as not synced, no blocks */ }
    const cfg = home ? ledgerConfig(machine, { metaRoot: metaRootDir ?? path.resolve(p.state, '..', '..') }) : null;
    if (!cfg) return {};
    const L = cfg.dir, now = Date.now(), s = await stAsync(p), newest = s.newest || {};
    let ft = {}; try { ft = JSON.parse(await readA(path.join(L, 'sync-fetch.json'), '{}')) || {}; } catch { /* a torn file: no fetch shown */ }
    const refs = String(await gitA(L, ['for-each-ref', '--format=%(refname:lstrip=3) %(objectname)', 'refs/sync/home/']) || '').split('\n').filter(Boolean).map(l => l.split(' '));
    const rows = await Promise.all(refs.filter(([h]) => h !== home).map(async ([h, head]) => {
      const m = (await fs.promises.stat(path.join(p.state, 'homes', h, 'records.jsonl')).catch(() => null))?.mtimeMs, ts = newest[h];
      return { home: h, head, lag_s: ts ? Math.max(0, Math.round((now - ts) / 1000)) : null, ahead_s: ts && m ? Math.max(0, Math.round((ts - m) / 1000)) : null };
    }));
    // the claims at the fetched tip: one ls-tree, one cat-file --batch; seen = this home's observer clock (S2b)
    const ls = String(await gitA(L, ['ls-tree', '-r', '-z', 'refs/sync/claims^{commit}']) || '').split('\0').filter(Boolean).map(l => { const [m, key] = l.split('\t'); return { sha: m.split(' ')[2], key }; })
      .filter(e => e.key.startsWith(`work/${p.name}/`) || e.key === leaderKey(p.name));
    const bodies = ls.length ? batchBodies(await gitA(L, ['cat-file', '--batch'], ls.map(e => e.sha).join('\n') + '\n') || Buffer.alloc(0)) : [];
    let seen = {}; try { seen = JSON.parse(await readA(path.join(p.state, 'sync', 'claims-seen.json'), '{}')) || {}; } catch { /* a torn file: nothing seen yet */ }
    const pol = policyOf(p).policy.sync, work = [];
    let leader = null;
    ls.forEach((e, i) => { let c; try { c = JSON.parse(bodies[i]); } catch { return; /* a claim body that is not JSON: that claim is left out */ }
      if (e.key === leaderKey(p.name)) { leader = c; return; }
      if (c?.kind === 'work') work.push({ key: e.key, home: c.home, lane: c.lane, n: c.n, run: c.run ?? null, items: c.items || [], renewed_at: c.renewed_at, stale: c.home !== home && isStale(seen[e.key], c, now, pol) }); });
    return { homes: { home, fetched_at: ft.fetched_at ?? null, fetch_error: ft.fetch_error ?? null, rows }, claims: { work, leader } };
  }

  return {
    routes: { 'GET /api/ledger': ({ url }) => ledgerPage(one(url), url) },
    share: { syncBlocks },   // Settings > Sync's Homes rows
  };
};
