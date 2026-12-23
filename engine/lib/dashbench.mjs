// perf-decay D3 (RM-b-83, filed S13, DEC-b-182): decay is measured. The daily bench (engine/bin/dash-bench.mjs) times each budget route
// on a seeded large fixture and appends a row per route to <meta>/local/dash-bench.jsonl; the dashboard's watcher (speedwatch.mjs decayOf,
// decay()) judges a run against the route's own 7-day median (budgets.json `decay`) and its budget and opens `decay <route>` from it, so
// a slow week is a breach before the owner feels it. tickBench starts the bench once a day after 02:00 local as a low-priority child, at a
// quiet moment: work beside it (a night of test runs) makes every page slow, and read as 16 slow pages at once.
// The fixture (the old plan's, dash-speed PLAN.md 4): 300 lanes, 2,500 runs, 1,100 decisions, 180 deliverable branches, a 6 MB other-home
// run copy, worktree paths half missing. Its paths are ${norn}-relative, so two builds from one seed are the same bytes in any folder.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { spawnOutside } from './jobguard.mjs';
import { readDash, pidAlive } from './dashlive.mjs';
import { readCpu, cpuLogFile } from './cpu.mjs';

export const SIZES = { lanes: 300, runs: 2500, decisions: 1100, refs: 180, copy_mb: 6 };
export const benchFile = meta => path.join(meta, 'local', 'dash-bench.jsonl');
/** a PC busier than this with other work, in % of all cores, times no page: the bench waits for a quiet moment (tickBench), and a time
 *  taken all the same is neither judged nor history (speedwatch.mjs decayOf) */
export const BUSY_PCT = 50;
const DAY = 864e5, QUIET_MS = 2 * 60e3;
/** mulberry32: a small seeded generator, so the fixture is a function of its seed */
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const WORDS = 'map tile relief render seabed slop gate queue merge lane run tick dash speed budget ledger roadmap inbox guard record crew dwarf test page strip'.split(' ');

/** build the fixture in dir (a meta root): projects/bench.json, local/budget.json, state/bench (home a) with home b's synced copy.
 *  The event lines are written as record() writes them, not through it: record() locks and fsyncs each event (about 7 ms), 45 s for
 *  the fixture's 6,600. scale (the test's) shrinks every size. -> { project, sizes } */
export function buildFixture(dir, { seed = 1, scale = 1 } = {}) {
  const r = rng(seed), pick = xs => xs[Math.floor(r() * xs.length)], int = (a, b) => a + Math.floor(r() * (b - a + 1)), words = n => Array.from({ length: n }, () => pick(WORDS)).join(' ');
  const N = Object.fromEntries(Object.entries(SIZES).map(([k, v]) => [k, Math.max(k === 'copy_mb' ? 0.05 : 4, Math.round(v * scale * 100) / 100)]));
  const S = path.join(dir, 'state', 'bench'), t0 = Date.parse('2026-11-01T00:00:00Z'), iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  const log = () => { let seq = 0; const out = []; return { out, add: (t, id, kind, ev, to, by, data) => out.push(JSON.stringify({ v: 1, seq: ++seq, ts: iso(t), id, kind, ev, to, by, run: null, data })) }; };
  write(path.join(dir, 'projects', 'bench.json'), JSON.stringify({ schema: 1, name: 'bench', title: 'BENCH', root: '${norn}/repo-bench', ledger: '${root}/progress.md', docs: [{ tab: 'Plan', path: '${root}/PLAN.md' }], policy: { lanes: {} } }, null, 2) + '\n');
  write(path.join(dir, 'local', 'budget.json'), JSON.stringify({ max_claude_workers: 2, max_codex: 5, usage_rate_cap_pct_per_h: 0.43, claude_model: 'claude-opus-5-5', claude_effort: 'medium', weekly_stop_pct: 95 }, null, 2) + '\n');
  write(path.join(dir, 'repo-bench', 'PLAN.md'), '# Plan\n' + Array.from({ length: 40 }, () => `- ${words(8)}\n`).join(''));
  write(path.join(dir, 'repo-bench', 'progress.md'), Array.from({ length: 200 }, (_, i) => `p${i + 1} ${words(6)}`).join('\n') + '\n');
  write(path.join(S, 'home.json'), JSON.stringify({ id: 'a', bare_home: 'a', cut_at: iso(t0) }) + '\n');
  const lanes = Array.from({ length: N.lanes }, (_, i) => `${pick(WORDS)}-${pick(WORDS)}-${i}`), rec = log(), runs = log(), dlv = log();
  lanes.forEach((name, i) => { rec.add(t0 + i * 6e4, `L:a/${name}`, 'lane', 'create', 'active', 'controller', { name });
    if (i % 3 === 2) rec.add(t0 + 20 * DAY + i * 6e4, `L:a/${name}`, 'lane', 'archive', 'archived', 'tick', { why: 'merged and old' });
    if (i % 2 === 0) fs.mkdirSync(path.join(dir, 'repo-bench', 'wt', name), { recursive: true }); });   // half the worktrees are there
  for (let i = 1; i <= N.decisions; i++) rec.add(t0 + i * 9e4, `DEC-a-${i}`, 'decision', 'create', 'in-force', 'controller', { lane: pick(lanes), question: words(int(6, 16)), choice: words(int(4, 12)), why: words(int(8, 30)) });
  for (let i = 1; i <= N.runs; i++) { const lane = pick(lanes), t = t0 + i * 6e5, id = `RUN-a-${i}`;
    runs.add(t, id, 'run', 'start', 'running', 'launcher', { kind: 'worker', executor: pick(['claude', 'codex-sol', 'codex-astra']), lane, worktree: `wt/${lane}`, budget_min: pick([60, 90, 120]) });
    runs.add(t + int(5, 110) * 6e4, id, 'run', 'end', 'exited', 'launcher', { exit: 0, outcome: pick(['done', 'done', 'stopped', 'handoff']), why: words(int(3, 12)) }); }
  for (let i = 1; i <= N.refs; i++) { const lane = lanes[i % lanes.length]; dlv.add(t0 + i * 3e5, `DLV-a-${i}`, 'deliverable', 'create', 'open', 'controller', { repo: 'owner/bench', branch: `norn/a/${lane}`, lane, delivers: words(int(4, 10)) }); }
  for (const [f, l] of [['records.jsonl', rec], ['runs.jsonl', runs], ['deliverables.jsonl', dlv]]) write(path.join(S, f), l.out.join('\n') + '\n');
  // home b's synced copy, as the fetch writes it: its shared records and its runs, grown to copy_mb (the 6 MB of 3 Dec)
  const B = path.join(S, 'homes', 'b'), brec = log(), bruns = log(), want = N.copy_mb * 1048576;
  write(path.join(B, 'home.json'), JSON.stringify({ id: 'b', bare_home: 'a', cut_at: iso(t0) }) + '\n');
  for (let i = 0; i < 20; i++) brec.add(t0 + i * 6e4, `L:b/away-${i}`, 'lane', 'create', 'active', 'controller', { name: `away-${i}` });
  for (let i = 1, n = 0; n < want; i++) { const t = t0 + i * 3e5, id = `RUN-b-${i}`, lane = `away-${i % 20}`;
    bruns.add(t, id, 'run', 'start', 'running', 'launcher', { kind: 'worker', executor: 'claude', lane, worktree: `wt/${lane}` });
    bruns.add(t + 3e6, id, 'run', 'end', 'exited', 'launcher', { exit: 0, outcome: 'done', why: words(int(10, 40)) });
    n += bruns.out.at(-2).length + bruns.out.at(-1).length + 2; }
  write(path.join(B, 'records.jsonl'), brec.out.join('\n') + '\n'); write(path.join(B, 'copy', 'runs.jsonl'), bruns.out.join('\n') + '\n');
  return { project: path.join(dir, 'projects', 'bench.json'), sizes: N };
}

/** source-speed S1: the code viewer's repo, of norn's shape (its History / Blame cost is the walk over PR merges): `branches` PR branches
 *  of `per` commits each merged --no-ff into main; 1 branch in 6 changes the viewed file, the middle one renames it lib/core.js ->
 *  src/core.js on its first commit. ONE git fast-import (60 branches: 301 commits in about 1 s), dated from 1 Nov 2026 (one build is the same commits as the next);
 *  files already in dir stay untracked.
 *  -> { commits, touched (the commits that changed the file), file } */
export function prRepo(dir, { branches = 60, per = 4 } = {}) {
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, windowsHide: true });
  const out = [], blob = t => `data ${Buffer.byteLength(t)}\n${t}\n`, core = Array.from({ length: 200 }, (_, i) => `line ${i}`), mid = Math.floor(branches / 2);
  let mark = 0, tip, at = Date.parse('2026-11-01T00:00:00Z') / 1000, name = 'lib/core.js', touched = 1;
  const commit = (ref, from, merge, files, msg) => { out.push(`commit ${ref}\nmark :${++mark}\ncommitter Ann <a@b.test> ${at += 600} +0000\n${blob(msg)}${from ? `from :${from}\n` : ''}${merge ? `merge :${merge}\n` : ''}`
    + files.map(([f, t]) => t === null ? `D ${f}\n` : `M 100644 inline ${f}\n${blob(t)}`).join('')); return mark; };
  tip = commit('refs/heads/main', 0, 0, [[name, core.join('\n') + '\n'], ...Array.from({ length: 40 }, (_, i) => [`src/m${i % 8}/f${i}.js`, `export const f${i} = 0;\n`])], 'root');
  for (let b = 0; b < branches; b++) {
    const changed = new Map(), mv = b === mid ? name : null; let last = tip;
    if (mv) name = 'src/core.js';
    for (let k = 0; k < per; k++) {
      const files = [[`src/m${(b + k) % 8}/f${(b * per + k) % 40}.js`, `export const f = ${b * per + k};\n`]];
      if (mv && k === 0) files.push([mv, null]);
      if (b % 6 === 0 || mv) { core[(b * 7 + k * 13) % core.length] = `line changed by b${b} k${k}`; files.push([name, core.join('\n') + '\n']); touched++; }
      for (const [f, t] of files) changed.set(f, t);
      last = commit(`refs/heads/b${b}`, last, 0, files, `b${b}: change ${k}`);
    }
    tip = commit('refs/heads/main', tip, last, [...changed], `Merge pull request #${b} from b${b}`);   // the merge's tree: the branch's
  }
  execFileSync('git', ['fast-import', '--quiet'], { cwd: dir, input: out.join('\n') + '\n', windowsHide: true });
  execFileSync('git', ['reset', '-q', '--hard', 'main'], { cwd: dir, windowsHide: true });
  return { commits: mark, touched, file: name };
}

export const median = xs => { if (!xs.length) return null; const a = [...xs].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'dash-bench.mjs');
const localDay = t => new Date(t).toLocaleDateString('en-CA');
/** the tick's daily hook: `node engine/bin/dash-bench.mjs --meta <meta> --low --copy` detached, once a local day after 02:00 (the start
 *  counts: a bench that failed is tried the next night, not every tick), never while the last one runs (the mark has no `end`, the bench
 *  writes it as it exits, and its pid lives), and not while this PC was over BUSY_PCT busy for the last two minutes (the dashboard's CPU
 *  samples; none: it starts): no mark then, so the next tick looks again. The mark is per machine (<meta>/local): every project's tick shares it. Only an install
 *  with its dashboard (local/dash.json): the watcher is the rows' reader, and a test's sandbox tick starts no bench. */
export function tickBench(p, state, { spawnFn, now = Date.now() } = {}) {
  if (!p?.meta || new Date(now).getHours() < 2 || !readDash(p.meta)) return null;
  const mark = path.join(p.meta, 'local', 'dash-bench.started'); let last = null;
  try { last = JSON.parse(fs.readFileSync(mark, 'utf8')); } catch { /* never started */ }
  const at = Date.parse(last?.at ?? '');
  if (at && localDay(at) === localDay(now)) return null;
  if (at && !last.end && pidAlive(last.pid)) return null;
  const cpu = readCpu({ file: cpuLogFile(p.meta), from: now - QUIET_MS, to: now }).map(x => x.cpu), busy = cpu.length ? cpu.reduce((a, x) => a + x, 0) / cpu.length : 0;
  if (busy > BUSY_PCT) return `dash bench: waits for a quiet moment (CPU ${Math.round(busy)} %)`;
  const args = [ENTRY, '--meta', p.meta, '--low', '--copy'];
  let r = spawnFn ? spawnFn(process.execPath, args) : process.env.META_JOB ? spawnOutside(process.execPath, args, { cwd: p.meta }) : null;
  if (!r?.pid) { const c = spawn(process.execPath, args, { cwd: p.meta, detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); r = { pid: c.pid }; }
  fs.mkdirSync(path.dirname(mark), { recursive: true }); fs.writeFileSync(mark, JSON.stringify({ pid: r.pid, at: new Date(now).toISOString() }) + '\n');
  return `dash bench: started pid ${r.pid}`;
}
