// supervisor-trace S1: a run's supervisor starts with its stdout + stderr in <base>.boot.log beside the run's log (RUN-b-1046 / RUN-b-1101
// died in their first second and said nothing: stdio was 'ignore'); the sweep's lost reason quotes that file; an empty one goes at the end.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startSupervisor } from '../engine/lib/runs.mjs';
import { sweepLost, recordEnd } from '../engine/lib/lost.mjs';
import { hbPath, pidGone } from '../engine/lib/heartbeat.mjs';
import { bootPath } from '../engine/lib/runfacts.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';

function sandbox() {
  const t = mkTmp('meta-boot-'), state = path.join(t, 'state', 'demo');
  for (const d of ['hb', 'runs', 'logs']) fs.mkdirSync(path.join(state, d), { recursive: true });
  const item = id => loadState(state).items[id];
  const log = n => path.join(state, 'logs', `demo-${n}.log`);
  const start = (data = {}) => record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'demo', ...data } }).id;
  const hb = (id, o) => fs.writeFileSync(hbPath(state, id), JSON.stringify({ run: id, ts: new Date().toISOString(), ...o }));
  return { t, state, item, log, start, hb };
}
const deadPid = () => spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;   // a process that has exited: its pid names nothing now
const exited = async pid => { for (let i = 0; i < 200 && !pidGone(pid); i++) await new Promise(r => setTimeout(r, 50)); assert.equal(pidGone(pid), true, `pid ${pid} still runs`); };

test('the start: a supervisor that prints and dies leaves its words in the boot file; a silent one leaves it empty', async () => {
  const d = sandbox(), spec = path.join(d.state, 'runs', 'RUN-1.spec.json');
  fs.writeFileSync(spec, '{}');
  const loud = path.join(d.t, 'loud.mjs'), quiet = path.join(d.t, 'quiet.mjs');
  fs.writeFileSync(loud, "process.stdout.write('starting\\n'); process.stderr.write('Error: Cannot find module x\\n'); process.exit(1);\n");
  fs.writeFileSync(quiet, 'process.exit(0);\n');
  const b1 = bootPath(d.log(1)), b2 = bootPath(d.log(2));
  assert.equal(b1, path.join(d.state, 'logs', 'demo-1.boot.log'), 'beside the run log, same base');
  const p1 = startSupervisor(spec, { cwd: d.t, boot: b1, script: loud }), p2 = startSupervisor(spec, { cwd: d.t, boot: b2, script: quiet });
  assert.ok(Number.isInteger(p1) && Number.isInteger(p2));
  await exited(p1); await exited(p2);
  const text = fs.readFileSync(b1, 'utf8');
  assert.match(text, /starting/); assert.match(text, /Cannot find module x/);
  assert.equal(fs.readFileSync(b2, 'utf8'), '', 'the file exists and is empty');
});

test('the lost reason: a gone supervisor quotes its boot file (last words, 300 chars, one line), says an empty one, adds nothing without one', () => {
  const d = sandbox(), pid = deadPid();
  const [a, b, c] = [1, 2, 3].map(n => d.start({ log: d.log(n) }));
  const long = Array.from({ length: 40 }, (_, i) => `line ${i} of node's last words`).join('\n') + '\n\tFATAL ERROR: heap out of memory  \n';
  fs.writeFileSync(bootPath(d.log(1)), long); fs.writeFileSync(bootPath(d.log(2)), '');
  for (const id of [a, b, c]) d.hb(id, { supervisor_pid: pid });
  assert.deepEqual(sweepLost(d.state).sort(), [a, b, c].sort());
  const base = `supervisor pid ${pid} gone without an end record`;
  const wa = d.item(a).lost.why, boot = wa.slice(base.length);
  assert.ok(boot.startsWith('; boot: '), wa);
  const words = boot.slice('; boot: '.length);
  assert.ok(words.length <= 300 && words.length > 200, `${words.length} chars`); assert.doesNotMatch(words, /\s{2}|\n|\t/);
  assert.ok(words.endsWith('line 39 of node\'s last words FATAL ERROR: heap out of memory'), words);
  assert.equal(d.item(b).lost.why, `${base}; boot log empty`);
  assert.equal(d.item(c).lost.why, base, 'no boot file (an older engine started it): the reason is today\'s');
});

test('the end: a recorded end drops an empty boot file and keeps one with text (evidence)', () => {
  const d = sandbox();
  const ids = [1, 2].map(n => { const id = d.start({ log: d.log(n) }); fs.writeFileSync(path.join(d.state, 'runs', id + '.spec.json'), JSON.stringify({ run: id, log: d.log(n) })); return id; });
  fs.writeFileSync(bootPath(d.log(1)), ''); fs.writeFileSync(bootPath(d.log(2)), '(node:1) Warning: something\n');
  for (const id of ids) recordEnd(d.state, id, { exit: 0, outcome: 'done' });
  assert.equal(fs.existsSync(bootPath(d.log(1))), false, 'an empty boot file is gone');
  assert.equal(fs.readFileSync(bootPath(d.log(2)), 'utf8'), '(node:1) Warning: something\n', 'one with text is kept');
  for (const id of ids) assert.equal(d.item(id).state, 'exited');
});
