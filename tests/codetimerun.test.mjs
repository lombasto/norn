// code-heat S5: a profiler session a person starts (codetimerun.mjs, `norn code time run -- <norn arguments>`). One run writes one raw
// V8 profile and its .top.json; the session is uncounted and untimed; the file holds no argument; the newest 10 are kept.
// This file is also the measured process of test (2): started with CR=spin it runs the child half below (a session, then a 300 ms
// spin in a named function) and exits before a test is declared.
// reads: engine/lib/codetimerun.mjs, engine/lib/codetime.mjs, engine/lib/codetimestore.mjs, engine/lib/codecli.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkTmp } from './helpers/tmp.mjs';
import { useLayout, countedEnv, spoolLines, REPO } from './helpers/codeuse-fixture.mjs';
import { sessionProcess, runSession, pruneSessions, sessionsDir, SESSION } from '../engine/lib/codetimerun.mjs';
import { sessionsAt } from '../engine/lib/codetimestore.mjs';

const SELF = fileURLToPath(import.meta.url), NORN = path.join(REPO, 'engine', 'bin', 'norn.mjs'), MARK = 'zq5marker7wv';

// ---- the child half: the measured process ----
function spinHot(ms, mark) { const end = performance.now() + ms; let x = 0; while (performance.now() < end) for (let i = 0; i < 1e5; i++) x += (i ^ mark.length) % 7; return x; }
if (process.env.CR === 'spin') { sessionProcess(); spinHot(300, process.argv[3]); process.exit(0); }

const read = f => fs.readFileSync(f, 'utf8');
const sessionFiles = state => { try { return fs.readdirSync(sessionsDir(state)).sort(); } catch { return []; /* the run wrote no sessions folder: the asserts then name what is missing */ } };

test('(1) norn code time run -- help writes one .cpuprofile that parses and one .top.json, and prints the tops and the path', () => {
  const state = mkTmp('ctr-help-');
  const r = spawnSync(process.execPath, [NORN, 'code', 'time', 'run', '--state', state, '--', 'help'], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const names = sessionFiles(state);
  assert.equal(names.filter(n => n.endsWith('.cpuprofile')).length, 1, names.join(', '));
  assert.equal(names.filter(n => n.endsWith('.top.json')).length, 1, names.join(', '));
  const prof = path.join(sessionsDir(state), names.find(n => n.endsWith('.cpuprofile')));
  assert.match(path.basename(prof), /^\d{8}-\d{6}-help\.cpuprofile$/);
  const p = JSON.parse(read(prof));
  assert.ok(p.nodes.length && p.samples.length && p.timeDeltas.length, 'a V8 CPU profile');
  const t = JSON.parse(read(prof.replace(/\.cpuprofile$/, '.top.json')));
  assert.deepEqual(Object.keys(t), ['v', 'at', 'cmd', 'seconds', 'samples', 'interval_us', 'busy_us', 'fns', 'lines']);
  assert.equal(t.cmd, 'help');
  // `help` runs about 50 ms: its own functions are on the stack, its self time can all be Node's (then no own line has time)
  assert.ok(t.samples > 0 && t.interval_us > 0 && t.busy_us > 0 && t.fns.length > 0, JSON.stringify(t).slice(0, 400));
  assert.ok(t.fns.length <= SESSION.top && t.lines.length <= SESSION.top);
  assert.ok(r.stdout.trim().endsWith(prof), r.stdout.slice(-300));
  assert.match(r.stdout, /functions \(self, total\):/);
  const at = sessionsAt(state);
  assert.equal(at.length, 1);
  assert.equal(at[0].file, prof); assert.equal(at[0].cmd, 'help'); assert.deepEqual(at[0].top, t.fns[0]);
});

test('(2) the spinning function comes first, the line inside its loop among the top lines; (3) the marker argument is in no written byte', () => {
  const state = mkTmp('ctr-spin-');
  const r = runSession({ argv: ['spin', MARK], state, entry: SELF, env: { ...process.env, CR: 'spin' }, stdio: 'pipe' });
  assert.equal(r.code, 0, r.why);
  const [fn] = r.top.fns, src = read(SELF).split('\n'), loop = src.findIndex(l => l.startsWith('function spinHot')) + 1;
  assert.equal(fn[0], 'tests/codetimerun.test.mjs'); assert.equal(fn[1], 'spinHot'); assert.equal(fn[2], loop);
  assert.ok(fn[3] > 200000, `self ${fn[3]} us`);
  assert.ok(r.top.lines.some(([f, line]) => f === 'tests/codetimerun.test.mjs' && line === loop), JSON.stringify(r.top.lines));
  // the real interval, not the 100 us asked: Windows samples about every 1.6 ms whatever is asked below that
  assert.ok(Math.abs(r.top.interval_us - 1e6 * r.top.seconds / r.top.samples) <= 500 / r.top.samples + 0.1,   // seconds is rounded to the ms
    `real interval ${r.top.interval_us} us`);
  for (const n of sessionFiles(state)) assert.ok(!fs.readFileSync(path.join(sessionsDir(state), n)).includes(MARK), `${n} holds the marker`);
});

test('(4) the eleventh session removes the oldest', () => {
  const dir = sessionsDir(mkTmp('ctr-prune-'));
  fs.mkdirSync(dir, { recursive: true });
  const name = i => `20261203-1200${String(i).padStart(2, '0')}-help`;
  for (let i = 0; i < 11; i++) { fs.writeFileSync(path.join(dir, name(i) + '.cpuprofile'), '{}'); fs.writeFileSync(path.join(dir, name(i) + '.top.json'), '{}'); }
  assert.deepEqual(pruneSessions(dir), [name(0) + '.cpuprofile']);
  const left = fs.readdirSync(dir);
  assert.equal(left.length, 20); assert.ok(!left.some(n => n.startsWith(name(0))));
  // and the bytes: past max_bytes the older ones go, the newest stays
  assert.deepEqual(pruneSessions(dir, { max_bytes: 9 }), [8, 7, 6, 5, 4, 3, 2, 1].map(i => name(i) + '.cpuprofile'));
});

test('(5) a session run writes no use line and no time line where a plain run of the same command is counted', () => {
  const L = useLayout({ prefix: 'ctr-rule-' }), pin = path.join(L.base, 'pin.mjs');
  fs.writeFileSync(pin, 'Math.random = () => 0;\n');   // every draw falls: a plain run is counted (cli counts one in 4)
  const env = countedEnv(L, { NODE_OPTIONS: `--import ${pathToFileURL(pin).href}` });
  const plain = spawnSync(process.execPath, [NORN, 'help'], { env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  assert.equal(plain.status, 0, plain.stderr);
  assert.ok(spoolLines(L.state).length > 0, 'the plain run is counted: the layout passes the rule');
  fs.rmSync(path.join(L.state, 'code'), { recursive: true, force: true });
  const r = runSession({ argv: ['help'], state: mkTmp('ctr-rule-out-'), env, stdio: 'pipe' });
  assert.equal(r.code, 0, r.why);
  assert.equal(spoolLines(L.state).length, 0, 'no use line');
  assert.ok(!fs.existsSync(path.join(L.state, 'code', 'time', 'spool')), 'no time line');
});
