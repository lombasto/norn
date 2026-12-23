#!/usr/bin/env node
// perf-decay D3 (RM-b-83, filed S13, DEC-b-182): the daily bench. Builds the seeded large fixture (lib/dashbench.mjs) in a temp folder,
// starts a dashboard on it in its own process (so the build and the timing client do not share its loop), times each budget route 5
// times after a warm-up and appends { route, median_ms, kb, starts, log_reads } to <meta>/local/dash-bench.jsonl; the live watcher
// judges the rows (speedwatch.mjs decay()). The bench's dashboard is a temp copy: its GETs write nothing in <meta> but the bench rows.
// --copy: a second pass on a copy of this machine's event logs (every registered project's state, no worktree, no repo) records what
// grows with use and no fixture has: rows and KB per answer, lanes, runs, worktrees, transcript folders, log MB (kind copy, not judged).
// usage: node engine/bin/dash-bench.mjs [--meta DIR] [--seed N] [--scale F] [--low] [--copy] [--counts]
//   --low: below-normal priority (the tick's daily start); --counts: judge counts and KB only, exit 1 on one over (GitHub's nightly:
//   a hosted runner is too noisy for the time rule); --scale (the test's) shrinks the fixture.
//        node engine/bin/dash-bench.mjs --serve DIR   (the bench's child: a dashboard on DIR's projects; prints PORT n)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkScratch } from '../lib/scratch.mjs';
import { buildFixture, prRepo, benchFile, median, BUSY_PCT } from '../lib/dashbench.mjs';
import { cpuTotals, busyPct } from '../lib/cpu.mjs';
import { loadMachine, loadProject, metaRoot } from '../lib/config.mjs';
import { loadState } from '../lib/records.mjs';
import { nornVersion } from '../lib/version.mjs';
import { decayOf, BUDGETS } from '../dash/speedwatch.mjs';

const argv = process.argv.slice(2), arg = k => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined), flag = k => argv.includes(k);
const SELF = fileURLToPath(import.meta.url), LOW = os.constants.priority.PRIORITY_BELOW_NORMAL;
// one GET per budget row (dash-budgets.test's routes); `other` stands for every other /api/ GET; /api/guard: the header part, the one every
// page fetches (DEC-b-376); the code viewer's History and Blame (source-speed S1) of the fixture repo's file (prRepo), only where there is
// a repo (git: the fixture; a copy's root is an empty folder)
const routes = (p, git) => [['/api/strip', `/api/strip?project=${p}`], ['/api/lanes', `/api/lanes?project=${p}`], ['/api/agents', `/api/agents?project=${p}`], ['/api/home', `/api/home?project=${p}`],
  ['/api/records', `/api/records?project=${p}`], ['/api/guard', `/api/guard?project=${p}&part=header`], ['/api/inbox', `/api/inbox?project=${p}`], ['/api/usage', `/api/usage?project=${p}`],
  ['/api/roadmap', `/api/roadmap?project=${p}`], ['/api/settings', `/api/settings?project=${p}`], ['/api/ledger', `/api/ledger?project=${p}`],
  ['/api/dwarves', `/api/dwarves?project=${p}`], ['/api/adopt', `/api/adopt?project=${p}`], ['/api/deliverables', `/api/deliverables?project=${p}`], ['/api/branches', `/api/branches?project=${p}`], ['other', '/api/projects'],
  ...(git ? [['/api/source/history', `/api/source/history?project=${p}&file=${git}`], ['/api/source/blame', `/api/source/blame?project=${p}&file=${git}`]] : [])];

function get(port, url) {
  return new Promise((res, rej) => { const t0 = performance.now(); http.get({ host: '127.0.0.1', port, path: url, agent: false }, x => { const cs = [];
    x.on('data', c => cs.push(c)); x.on('end', () => { const b = Buffer.concat(cs); res({ status: x.statusCode, ms: performance.now() - t0, bytes: b.length, body: b }); }); x.on('error', rej); }).on('error', rej); });
}
// the dashboard child on dir: its port once it listens; stop() ends its input and waits for its exit
async function serve(dir, low) {
  const c = spawn(process.execPath, [SELF, '--serve', dir], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  if (low) try { os.setPriority(c.pid, LOW); } catch { /* a platform that refuses: it runs at the bench's own priority */ }
  const port = await new Promise((res, rej) => { let out = ''; c.stdout.on('data', b => { out += b; const m = /PORT (\d+)/.exec(out); if (m) res(Number(m[1])); }); c.once('exit', code => rej(new Error(`the bench's dashboard exited ${code} before it listened`))); });
  return { port, stop: () => new Promise(r => { c.once('exit', r); c.stdin.end(); setTimeout(() => c.kill(), 15000).unref(); }) };
}
// rows per answer: the longest array at its top level (lanes, runs, decisions...)
const rowsOf = body => { try { const j = JSON.parse(body); return Math.max(0, ...Object.values(j).filter(Array.isArray).map(a => a.length)); } catch { return null; /* not JSON: no row count, the row says null */ } };
/** time each route of rs on the dashboard of dir: a warm-up GET each, a pause for the boot refresher, then 5 GETs each; the counts are
 *  the watcher's own (GET /api/speed, warm-ups left out); cpu: how busy this PC was with other work meanwhile, in % of all cores (the
 *  bench itself keeps about one busy) -> [{ route, median_ms, kb, cpu, starts, log_reads, rows }] */
async function bench(dir, rs, low) {
  const s = await serve(dir, low), out = [];
  try {
    for (const [, url] of rs) await get(s.port, url);
    await new Promise(r => setTimeout(r, 2000));
    const c0 = cpuTotals();
    for (const [route, url] of rs) { const xs = []; for (let i = 0; i < 5; i++) xs.push(await get(s.port, url));
      if (xs.some(x => x.status !== 200)) throw new Error(`${url}: ${xs.find(x => x.status !== 200).status} ${xs.at(-1).body.toString().slice(0, 200)}`);
      out.push({ route, median_ms: Math.round(median(xs.map(x => x.ms)) * 10) / 10, kb: Math.round(xs.at(-1).bytes / 102.4) / 10, rows: rowsOf(xs.at(-1).body) }); }
    const cpu = Math.max(0, Math.round(busyPct(c0, cpuTotals()) - 100 / os.cpus().length));
    const v = JSON.parse((await get(s.port, '/api/speed')).body).budgets, val = (r, k) => v.find(b => b.budget === `${r} ${k}`)?.value ?? null;
    for (const x of out) Object.assign(x, { cpu, starts: val(x.route, 'starts'), log_reads: val(x.route, 'log_reads') });
  } finally { await s.stop(); }
  return out;
}
// the copy of this machine's event logs: each registered project's state files (no wt/, logs/, or other folder but homes/), its project
// file with its root on an empty folder (no git of the real repo starts), the crew
function copyState(meta, to) {
  const m = loadMachine(path.join(meta, 'local', 'machine.json'), { meta }), ps = [];
  const cp = (from, dest, deep) => { if (!fs.existsSync(from)) return; for (const e of fs.readdirSync(from, { withFileTypes: true })) { const f = path.join(from, e.name), t = path.join(dest, e.name);
    if (e.isFile() && /\.jsonl?$/.test(e.name)) { fs.mkdirSync(dest, { recursive: true }); fs.copyFileSync(f, t); } else if (e.isDirectory() && (deep || e.name === 'homes')) cp(f, t, true); } };
  for (const x of m.projects) { const p = loadProject(x.config, { home: m.home, meta }); ps.push(p);
    cp(p.state, path.join(to, 'state', p.name), false);
    fs.mkdirSync(path.join(to, 'projects'), { recursive: true }); fs.mkdirSync(path.join(to, `repo-${p.name}`), { recursive: true });
    fs.writeFileSync(path.join(to, 'projects', `${p.name}.json`), JSON.stringify({ schema: 1, name: p.name, title: p.title ?? p.name, root: `\${norn}/repo-${p.name}`, policy: { lanes: {} } }, null, 2) + '\n'); }
  cp(path.join(meta, 'state', 'crew'), path.join(to, 'state', 'crew'), true);
  fs.mkdirSync(path.join(to, 'local'), { recursive: true }); for (const f of ['budget.json']) if (fs.existsSync(path.join(meta, 'local', f))) fs.copyFileSync(path.join(meta, 'local', f), path.join(to, 'local', f));
  return ps;
}
const dirs = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).length; } catch { return 0; /* no such folder (no worktree yet, no transcripts): 0 of them */ } };
const logMb = d => { try { return Math.round(fs.readdirSync(d).filter(f => f.endsWith('.jsonl')).reduce((a, f) => a + fs.statSync(path.join(d, f)).size, 0) / 104857.6) / 10; } catch { return 0; /* the state folder went: no log bytes counted */ } };

async function main() {
  const meta = arg('--meta') ?? metaRoot(), seed = Number(arg('--seed') ?? 1), scale = Number(arg('--scale') ?? 1), low = flag('--low'), at = new Date().toISOString();
  if (low) try { os.setPriority(LOW); } catch { /* as above */ }
  const sha = nornVersion().sha ?? null, file = benchFile(meta), temp = [], rows = [];
  try {
    const fx = mkScratch('bench-'); temp.push(fx);
    buildFixture(fx, { seed, scale });
    const { file: src } = prRepo(path.join(fx, 'repo-bench'), { branches: Math.max(6, Math.round(60 * scale)) });
    for (const x of await bench(fx, routes('bench', src), low)) rows.push({ at, run: at, kind: 'fixture', seed, scale, sha, ...x });
    if (flag('--copy')) {
      const cd = mkScratch('bench-copy-'); temp.push(cd);
      for (const p of copyState(meta, cd)) {
        for (const x of await bench(cd, routes(p.name), low)) rows.push({ at, run: at, kind: 'copy', project: p.name, sha, ...x });
        const st = loadState(path.join(cd, 'state', p.name)), items = Object.values(st.items);
        rows.push({ at, run: at, kind: 'growth', project: p.name, sha, lanes: items.filter(i => i.kind === 'lane').length, runs: Object.keys(st.runs ?? {}).length,
          worktrees: dirs(path.join(p.state, 'wt')), transcripts: dirs(path.join(os.homedir(), '.claude', 'projects')), log_mb: logMb(p.state) });
      }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, rows.map(r => JSON.stringify(r) + '\n').join(''));
    const all = fs.readFileSync(file, 'utf8').split('\n').flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; /* a torn line (a crash mid-append): the rows around it stand */ } }), decayed = decayOf(all, { time: !flag('--counts') });
    for (const r of rows.filter(x => x.kind !== 'growth')) console.log(`${r.kind.padEnd(7)} ${(r.project ?? '').padEnd(10)} ${r.route.padEnd(13)} ${String(r.median_ms).padStart(8)} ms ${String(r.kb).padStart(8)} KB  starts ${r.starts}  log reads ${r.log_reads}  rows ${r.rows}`);
    for (const r of rows.filter(x => x.kind === 'growth')) console.log(`growth  ${r.project}: ${r.lanes} lanes, ${r.runs} runs, ${r.worktrees} worktrees, ${r.transcripts} transcript folders, ${r.log_mb} MB of logs`);
    const busy = rows.find(r => r.kind === 'fixture').cpu; if (busy > BUSY_PCT) console.log(`this PC was ${busy} % busy with other work: the times are not judged (over ${BUSY_PCT} %), the counts and KB are`);
    console.log(decayed.length ? decayed.map(d => `DECAY ${d.route}: ${d.why}`).join('\n') : `no decay (budgets.json decay: ${BUDGETS.decay.pct} % over ${BUDGETS.decay.days} days)`);
    // --counts (GitHub: no history there): a start or a log read over its budget is red outright; it does not grow with the fixture, as
    // KB does (lanes 691 KB on it, budget 200: printed, not red)
    const over = flag('--counts') ? rows.filter(r => r.kind === 'fixture').flatMap(r => ['starts', 'log_reads'].filter(k => r[k] > (BUDGETS.routes[r.route].now?.[k] ?? BUDGETS.routes[r.route][k])).map(k => `OVER ${r.route} ${k} ${r[k]}`)) : [];
    if (over.length) console.log(over.join('\n'));
    return flag('--counts') && (decayed.length || over.length) ? 1 : 0;
  } catch (e) { console.error(`dash bench: ${e.stack ?? e.message}`); return 2; }
  finally {
    for (const d of temp) fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 });
    // the tick's mark: this run has ended (tickBench starts no second while a mark without end names a live pid)
    const mark = path.join(meta, 'local', 'dash-bench.started');
    try { const m = JSON.parse(fs.readFileSync(mark, 'utf8')); if (m.pid === process.pid) fs.writeFileSync(mark, JSON.stringify({ ...m, end: new Date().toISOString() }) + '\n'); } catch { /* not started by the tick */ }
  }
}

if (arg('--serve')) {   // the child: a dashboard on the folder's projects, no evaluation (no breach row even in the temp folder)
  const dir = arg('--serve'), { createDashboard } = await import('../dash/server.mjs');
  const projects = fs.readdirSync(path.join(dir, 'projects')).sort().map(f => loadProject(path.join(dir, 'projects', f), { home: dir, meta: dir }));
  const d = createDashboard({ projects, machine: { home: dir }, budgetFile: path.join(dir, 'local', 'budget.json'), projectsDir: path.join(dir, 'claude-projects'), codexDir: path.join(dir, 'codex-sessions'),
    liveUsage: path.join(dir, 'live-usage.json'), speedEvalMs: 0, registered: false });
  d.server.listen(0, '127.0.0.1', () => console.log(`PORT ${d.server.address().port}`));
  process.stdin.on('end', () => d.close().finally(() => process.exit(0))); process.stdin.resume();   // the bench ends its input: done
} else process.exitCode = await main();
