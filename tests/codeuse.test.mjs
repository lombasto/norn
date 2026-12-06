// RM-a-92 code-use S1: a counted process hands over one line at its end (codeuse.mjs). Real child processes against a layout whose
// machine file registers this repo (tests/helpers/codeuse-fixture.mjs): called-not-loaded, len + sha of the executed source, no
// argument in the spool, a killed child, one run in N, the server's intervals, an unwritable spool; and a test's processes never count.
// reads: tests/fixtures/codeuse/**
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { useLayout, countedEnv, spoolLines, REPO } from './helpers/codeuse-fixture.mjs';
import { handOver, slotFile, kindOf, USE } from '../engine/lib/codeuse.mjs';

after(cleanTmp);

const NORN = path.join(REPO, 'engine', 'bin', 'norn.mjs'), FIX = path.join(REPO, 'tests', 'fixtures', 'codeuse');
const run = (file, args, env) => spawnSync(process.execPath, [file, ...args], { env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
const sha = buf => crypto.createHash('sha1').update(buf).digest('hex');
function walk(d, out = []) { if (!fs.existsSync(d)) return out; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); out.push(p); if (e.isDirectory()) walk(p, out); } return out; }

test('kindOf: hook and scope are the hook path; tick, dash; every other command is cli', () => {
  assert.deepEqual([['hook', 'session'], ['scope', 'check'], ['tick'], ['dash'], ['rec', 'list'], []].map(kindOf), ['hook', 'hook', 'tick', 'dash', 'cli', 'cli']);
});

test('a test\'s processes leave no line: the CLI started as tests start it, against a machine file that registers this repo', () => {
  const L = useLayout(), S = mkTmp('meta-cu-s-');
  const env = { ...process.env, META_ROOT: L.root };
  for (const args of [['help'], ['rec', 'list', '--state', S], ['scope', 'check', '--state', S]]) run(NORN, args, env);
  assert.deepEqual([...walk(L.base), ...walk(S)].filter(p => /[\\/]code[\\/]use$/.test(p)), []);
});

test('a counted CLI run writes one line of the PLAN shape; no argument reaches the spool', () => {
  // kind cli counts one run in USE.kinds.cli.every: run until one is drawn ((3/4)^60 ~ 3e-8 for every 4)
  const L = useLayout(), every = USE.kinds.cli.every;
  let r;
  for (let i = 0; i < 60 && !spoolLines(L.state).length; i++) r = run(NORN, ['help', 'a secret sentence'], countedEnv(L));
  const lines = spoolLines(L.state), raw = walk(path.join(L.state, 'code')).filter(f => f.endsWith('.jsonl')).map(f => fs.readFileSync(f, 'utf8')).join('');
  assert.equal(lines.length, 1, r.stderr);
  const [l] = lines;
  assert.deepEqual([l.v, l.src, l.kind, l.cmd, l.entry, l.w, l.unit], [1, 'node', 'cli', 'help', 'engine/bin/norn.mjs', every, 'offset']);
  assert.ok(Math.abs(l.at - Date.now()) < 60000 && l.files['engine/bin/norn.mjs']);
  assert.ok(!raw.includes('secret'));
  assert.equal(path.basename(slotFile(L.state, l.at)), fs.readdirSync(path.join(L.state, 'code', 'use', 'spool'))[0]);
});

test('called, not loaded: a call at load is not counted, an unused module is absent, a block that did not run counts 0; len and sha are the source\'s', () => {
  const L = useLayout(), r = run(path.join(FIX, 'entry.mjs'), ['called'], countedEnv(L));
  assert.equal(JSON.parse(r.stdout).counting, true, r.stdout + r.stderr);
  const [l] = spoolLines(L.state), lc = l.files['tests/fixtures/codeuse/load-call.mjs'];
  assert.deepEqual([l.cmd, l.entry], ['called', 'tests/fixtures/codeuse/entry.mjs']);
  assert.deepEqual(lc.f.map(([n, , c]) => [n, c]), [['later', 1]]);
  assert.equal(l.files['tests/fixtures/codeuse/unused.mjs'], undefined);
  assert.ok(lc.b.some(([, , c]) => c === 0), JSON.stringify(lc.b));
  const src = fs.readFileSync(path.join(FIX, 'load-call.mjs'));
  assert.deepEqual([lc.len, lc.sha], [src.toString('utf8').length, sha(src)]);
});

test('a file edited at the same length while the process runs keeps the sha of the source that ran', () => {
  const L = useLayout(), root = L.base + '/src', mod = root + '/mod.mjs', before = 'export function f() { return \'one\'; }\n';
  fs.mkdirSync(root); fs.writeFileSync(mod, before);
  const r = run(path.join(FIX, 'edit.mjs'), [], countedEnv(L, { CU_ROOT: root, CU_STATE: L.state }));
  const [l] = spoolLines(L.state), m = l?.files['mod.mjs'];
  assert.ok(m, r.stderr);
  assert.notEqual(fs.readFileSync(mod, 'utf8'), before);
  assert.deepEqual([m.len, m.sha, m.f.map(x => x[0])], [before.length, sha(Buffer.from(before)), ['f']]);
});

test('a child killed after its first call leaves a spool in which every line parses', async () => {
  const L = useLayout(), c = spawn(process.execPath, [path.join(FIX, 'entry.mjs'), 'hang'], { env: countedEnv(L, { CU_HANG: '1' }), windowsHide: true });
  await new Promise(res => c.stdout.once('data', res));
  c.kill('SIGKILL');
  await new Promise(res => c.once('exit', res));
  assert.doesNotThrow(() => spoolLines(L.state));
});

test('one run in N: with every 4 and a fixed draw, 1 line in 4 runs with w 4; an uncounted run opens no session', () => {
  const L = useLayout(), outs = ['0.1', '0.3', '0.6', '0.9'].map(x => JSON.parse(run(path.join(FIX, 'entry.mjs'), ['every'], countedEnv(L, { CU_EVERY: '4', CU_RAND: x })).stdout));
  assert.deepEqual(outs.map(o => [o.counting, o.inspector]), [[true, true], [false, false], [false, false], [false, false]]);
  const lines = spoolLines(L.state);
  assert.deepEqual(lines.map(l => l.w), [4]);
});

test('the server: an interval with no request writes no line; served intervals write one dash line each, no call counted twice', () => {
  const L = useLayout(), srv = path.join(FIX, 'server.mjs');
  run(srv, [], countedEnv(L, { CU_INTERVAL: '300', CU_END: '1000' }));
  assert.deepEqual(spoolLines(L.state), []);
  const r = run(srv, [], countedEnv(L, { CU_INTERVAL: '400', CU_REQ: '100,500', CU_END: '1100' }));
  assert.equal(JSON.parse(r.stdout).counting, true, r.stdout + r.stderr);
  const lines = spoolLines(L.state), served = lines.flatMap(l => l.files['tests/fixtures/codeuse/server.mjs']?.f.filter(([n]) => n === 'serve').map(x => x[2]) ?? []);
  assert.ok(lines.length >= 1 && lines.length <= 2 && lines.every(l => l.kind === 'dash' && l.cmd === 'dash'), JSON.stringify(lines.map(l => l.kind)));
  assert.equal(served.reduce((a, b) => a + b, 0), 2);
});

test('the server on a stalled loop: a request whose timer comes due with the end\'s is still served and counted before the end', () => {
  const L = useLayout(), srv = path.join(FIX, 'server.mjs');
  // a 700 ms stall from 450 ms: the 500 ms request, the 800 ms tick and the 1100 ms end fire in one timers phase, in that order
  const r = run(srv, [], countedEnv(L, { CU_INTERVAL: '400', CU_REQ: '100,500', CU_END: '1100', CU_STALL: '450:700' }));
  assert.equal(JSON.parse(r.stdout).counting, true, r.stdout + r.stderr);
  const lines = spoolLines(L.state), served = lines.flatMap(l => l.files['tests/fixtures/codeuse/server.mjs']?.f.filter(([n]) => n === 'serve').map(x => x[2]) ?? []);
  assert.ok(lines.length >= 1 && lines.length <= 2 && lines.every(l => l.kind === 'dash' && l.cmd === 'dash'), JSON.stringify(lines.map(l => l.kind)));
  assert.equal(served.reduce((a, b) => a + b, 0), 2, r.stderr);
});

test('handOver on a folder it cannot write does not throw, and the command\'s exit code is unchanged', () => {
  const L = useLayout(), S = mkTmp('meta-cu-w-');
  fs.writeFileSync(path.join(S, 'code'), 'a file where the folder goes');
  assert.doesNotThrow(() => handOver(S, { v: 1, at: Date.now(), files: {} }));
  fs.mkdirSync(path.dirname(L.state), { recursive: true }); fs.writeFileSync(L.state, 'a file where the state goes');
  const r = run(path.join(FIX, 'entry.mjs'), ['code'], countedEnv(L, { CU_EXIT: '3' }));
  assert.deepEqual([r.status, r.stderr], [3, '']);
});
