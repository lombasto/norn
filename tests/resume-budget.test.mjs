// RM-b-14 (DEC-a-788): a run Norn resumes (a HANDOFF auto-resume, a fix or nudge resume, a lost run's relaunch) starts under the machine
// budget of NOW, read from the budget file as the queue fill does (liveBudget) - never the copy in the old run's spec. The supervisor's
// call sites (autoResume, fixEnd, nudgeResume) build their spec through resumeSpec; relaunchLost is driven here with an injected start.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resumeSpec } from '../engine/lib/runs.mjs';
import { relaunchLost } from '../engine/lib/relaunch.mjs';
import { sweepLost } from '../engine/lib/lost.mjs';
import { hbPath } from '../engine/lib/heartbeat.mjs';
import { RunError } from '../engine/lib/runerrors.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const old = o => ({ run: 'RUN-1', log: 'a.log', final: 'a.json', session_id: 'sid-1', lockFile: 'l.lock', lockFiles: ['l.lock'], resumeSid: 'sid-0',
  lane: 'demo', executor: 'fake', brief: 'b.md', budget: { max_claude_workers: 3 }, ...o });
const CARRIED_NOT = ['run', 'log', 'final', 'session_id', 'lockFile', 'lockFiles', 'resumeSid', 'nudge'];

test('resumeSpec: the budget is the file of NOW, not the stored copy; the run-own fields are gone', () => {
  const t = mkTmp('meta-rbud-'), bf = path.join(t, 'budget.json');
  fs.writeFileSync(bf, JSON.stringify({ max_claude_workers: 1 }));
  const s = resumeSpec(old({ budget_file: bf }), { resumeOf: 'RUN-1' });
  assert.deepEqual(s.budget, { max_claude_workers: 1 }, 'the owner lowered the cap: the resume reads 1, not the 3 it started under');
  assert.equal(s.budget_file, path.resolve(bf)); assert.equal(s.resumeOf, 'RUN-1'); assert.equal(s.lane, 'demo');
  for (const k of CARRIED_NOT) assert.equal(s[k], undefined, k);
});

test('resumeSpec: a nudged run\'s mail prompt is not carried; extra wins', () => {
  const t = mkTmp('meta-rbud-'), bf = path.join(t, 'budget.json');
  fs.writeFileSync(bf, '{}');
  assert.equal(resumeSpec(old({ budget_file: bf, nudge: 'MAIL-1', promptText: 'mail' })).promptText, undefined);
  assert.equal(resumeSpec(old({ budget_file: bf, promptText: 'own' })).promptText, 'own', 'a prompt of its own stays');
  assert.equal(resumeSpec(old({ budget_file: bf, nudge: 'MAIL-1' }), { promptText: 'fix' }).promptText, 'fix');
});

test('resumeSpec: a removed budget file = {} as the fill reads it; no budget_file = this install\'s local/budget.json; never the stored copy', () => {
  const t = mkTmp('meta-rbud-');
  assert.deepEqual(resumeSpec(old({ budget_file: path.join(t, 'gone.json') })).budget, {}, 'not the stored { max_claude_workers: 3 }');
  const root = path.join(t, 'meta'); fs.mkdirSync(path.join(root, 'local'), { recursive: true });
  fs.writeFileSync(path.join(root, 'local', 'budget.json'), JSON.stringify({ max_claude_workers: 2 }));
  const s = resumeSpec(old(), {}, { env: { META_ROOT: root } });
  assert.deepEqual(s.budget, { max_claude_workers: 2 }); assert.equal(s.budget_file, path.resolve(root, 'local', 'budget.json'));
});

test('resumeSpec: a budget file that does not parse throws the fill\'s RunError, never a start under the old copy', () => {
  const t = mkTmp('meta-rbud-'), bf = path.join(t, 'budget.json');
  fs.writeFileSync(bf, '{ not json');
  assert.throws(() => resumeSpec(old({ budget_file: bf })), e => e instanceof RunError && /unreadable .*held until it parses/.test(e.message));
});

function lostRun(specO) {
  const t = mkTmp('meta-rbud-'), state = path.join(t, 'state', 'demo');
  fs.mkdirSync(path.join(state, 'hb'), { recursive: true }); fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'demo' } }).id;
  fs.writeFileSync(path.join(state, 'runs', id + '.spec.json'), JSON.stringify(old({ state, run: id, resumes: 0, policy: { auto_resume_max: 2 }, ...specO(t) })));
  fs.writeFileSync(hbPath(state, id), JSON.stringify({ run: id, ts: new Date().toISOString(), supervisor_pid: spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid }));
  sweepLost(state, { load: () => 0 });
  return { t, state, id };
}

test('relaunchLost: the spec handed to start carries the live budget and none of the dead run\'s own fields', () => {
  let bf;
  const d = lostRun(t => { bf = path.join(t, 'budget.json'); fs.writeFileSync(bf, JSON.stringify({ max_claude_workers: 1 })); return { budget_file: bf }; });
  const calls = [];
  const rows = relaunchLost(d.state, { start: o => { calls.push(o); return { run: 'RUN-99' }; } });
  assert.equal(rows[0].next, 'RUN-99'); assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].budget, { max_claude_workers: 1 }); assert.equal(calls[0].resumeOf, d.id); assert.equal(calls[0].resumes, 1);
  for (const k of CARRIED_NOT) assert.equal(calls[0][k], undefined, k);
});

test('relaunchLost: a budget file that does not parse refuses the relaunch, its resume record says why; start is not called', () => {
  const d = lostRun(t => { const bf = path.join(t, 'budget.json'); fs.writeFileSync(bf, '{ not json'); return { budget_file: bf }; });
  const calls = [];
  const rows = relaunchLost(d.state, { start: o => { calls.push(o); return { run: 'RUN-99' }; } });
  assert.equal(calls.length, 0); assert.ok(!rows[0].next);
  assert.match(loadState(d.state).items[d.id].resume.refused, /budget .*unreadable .*held until it parses/);
});
