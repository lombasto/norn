// perf-decay D2: profile one dashboard GET, the command a speed-fix brief names (lib/speedfix.mjs profileCmd). A second, short-lived
// dashboard in this process over the machine's projects (GETs only; not the registered one: no pid, no tick, no lane queued), on a
// random port, its breach and slow logs in a temp folder (its GETs must not open breaches in the live dash-speed.jsonl). Per request it
// prints the status, ms, bytes and what the request did: process starts by command, whole reads of *.jsonl logs (count, KB, which),
// other file reads, stats, directory reads; with --prof-dir, a CPU profile of each request after the first (the warm-up), for Chrome's
// DevTools or `node --cpu-prof` readers. The counts are the process's over the request's span: the first one holds the boot refresher's
// starts too (the warm-up), a later one any refresher turn that ran beside it. Moved in from the notes (lanes-speed/dash-prof.mjs, dash-speed/tools/count-preload.mjs).
// usage: node engine/bin/dash-prof.mjs "<route, e.g. /api/lanes?project=norn>" [n = 3] [--root <the machine's Norn root: META_ROOT>] [--prof-dir <dir>]
//   [--out <file: the last body>]. --root: a lane's worktree is not the root whose local/machine.json lists the projects
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import inspector from 'node:inspector';
import { createRequire, syncBuiltinESMExports } from 'node:module';

const argv = process.argv.slice(2), opt = k => { const i = argv.indexOf(k); return i < 0 ? null : argv.splice(i, 2)[1]; };
const profDir = opt('--prof-dir'), out = opt('--out'), root0 = opt('--root'), [route = '/api/lanes', nArg = '3'] = argv, n = Number(nArg);
if (!route.startsWith('/') || !(n >= 1)) { console.error('usage: node engine/bin/dash-prof.mjs "<route>" [n] [--root <dir>] [--prof-dir <dir>] [--out <file>]'); process.exit(2); }

// the counters: patched before the dashboard loads, so every read and start of its modules goes through them
const require = createRequire(import.meta.url), cp = require('node:child_process');
const c = { spawn: {}, jsonl: 0, jsonlB: 0, jsonlFiles: {}, reads: 0, readB: 0, stats: 0, dirs: 0 };
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
const cmd = a => { const exe = path.basename(String(a?.[0] ?? '?')).toLowerCase(); return exe + (/node(\.exe)?$/.test(exe) ? ` ${path.basename(String(a?.[1]?.[0] ?? ''))} ${a?.[1]?.[1] ?? ''}` : /git/.test(exe) ? ` ${a?.[1]?.[0] === '-C' ? a?.[1]?.[2] : a?.[1]?.[0] ?? ''}` : ''); };
for (const f of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) { const o = cp[f]; cp[f] = function (...a) { bump(c.spawn, `${f}: ${cmd(a)}`); return o.apply(this, a); }; }
const noteRead = (p, b) => { if (/\.jsonl$/i.test(String(p))) { c.jsonl++; c.jsonlB += b; bump(c.jsonlFiles, String(p).split(/[\\/]/).slice(-2).join('/')); } else { c.reads++; c.readB += b; } };
const rfs = fs.readFileSync; fs.readFileSync = function (p, ...a) { const r = rfs.call(this, p, ...a); if (typeof p !== 'number') noteRead(p, r?.length ?? 0); return r; };
const prf = fs.promises.readFile; fs.promises.readFile = async function (p, ...a) { const r = await prf.call(this, p, ...a); if (typeof p !== 'number' && typeof p?.fd !== 'number') noteRead(p, r?.length ?? 0); return r; };
for (const f of ['statSync', 'existsSync', 'lstatSync']) { const o = fs[f]; fs[f] = function (...a) { c.stats++; return o.apply(this, a); }; }
{ const o = fs.promises.stat; fs.promises.stat = function (...a) { c.stats++; return o.apply(this, a); }; }
{ const o = fs.readdirSync; fs.readdirSync = function (...a) { c.dirs++; return o.apply(this, a); }; }
{ const o = fs.promises.readdir; fs.promises.readdir = function (...a) { c.dirs++; return o.apply(this, a); }; }
syncBuiltinESMExports();
const copy = () => JSON.parse(JSON.stringify(c));
function diff(a, b) {
  const sp = {}; for (const k of new Set([...Object.keys(a.spawn), ...Object.keys(b.spawn)])) { const d = (b.spawn[k] || 0) - (a.spawn[k] || 0); if (d) sp[k] = d; }
  const lf = {}; for (const k of Object.keys(b.jsonlFiles)) { const d = b.jsonlFiles[k] - (a.jsonlFiles[k] || 0); if (d) lf[k] = d; }
  return { starts: Object.values(sp).reduce((x, y) => x + y, 0), start: sp, log_reads: b.jsonl - a.jsonl, log_kb: Math.round((b.jsonlB - a.jsonlB) / 1024), logs: lf,
    other_reads: b.reads - a.reads, other_kb: Math.round((b.readB - a.readB) / 1024), stats: b.stats - a.stats, dirs: b.dirs - a.dirs };
}
const session = new inspector.Session(); session.connect();
const post = (m, p) => new Promise((ok, no) => session.post(m, p, (e, r) => (e ? no(e) : ok(r))));

const { loadProject, loadMachine, metaRoot } = await import('../lib/config.mjs');
const { createDashboard } = await import('../dash/server.mjs');
const root = root0 ? path.resolve(root0) : metaRoot(), machine = loadMachine(path.join(root, 'local', 'machine.json'), { meta: root });
const projects = machine.projects.map(p => loadProject(p.config, { home: machine.home, meta: root }));
// the logs folder: a temp copy of the budget file, so the second dashboard's metaRoot (budgetFile/..) is not the live one
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'norn-dash-prof-')), bf = path.join(tmp, 'local', 'budget.json');
fs.mkdirSync(path.dirname(bf), { recursive: true });
try { fs.copyFileSync(path.join(root, 'local', 'budget.json'), bf); } catch { fs.writeFileSync(bf, '{}\n'); }
console.log(`projects: ${projects.map(p => p.name).join(', ')}`);
const d = createDashboard({ projects, machine, budgetFile: bf, speedEvalMs: 0, registered: false });
await new Promise(r => d.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${d.server.address().port}`, headers = { 'x-dash-token': d.token };
try {
  for (let i = 1; i <= n; i++) {
    const a0 = copy(), prof = profDir && i >= 2;
    if (prof) { await post('Profiler.enable'); await post('Profiler.setSamplingInterval', { interval: 200 }); await post('Profiler.start'); }
    const t = performance.now(), r = await fetch(base + route, { headers }), b = Buffer.from(await r.arrayBuffer()), ms = performance.now() - t;
    if (prof) { const { profile } = await post('Profiler.stop'); fs.mkdirSync(profDir, { recursive: true }); fs.writeFileSync(path.join(profDir, `req${i}.cpuprofile`), JSON.stringify(profile)); }
    if (out && i === n) fs.writeFileSync(out, b);
    console.log(`${route} ${r.status} ${ms.toFixed(0)} ms ${(b.length / 1024).toFixed(1)} KB${i === 1 ? ' (warm-up)' : ''} ${JSON.stringify(diff(a0, copy()))}`);
  }
  if (profDir) console.log(`profiles: ${profDir.replace(/\\/g, '/')}/req2..${n}.cpuprofile`);
} finally { await d.close?.(); fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(0), 200).unref(); }
