// The same refused PR through the follower and the mechanical landing. Only the slop door needs real git.
// reads: engine/bin/cmd/run.mjs, engine/bin/cmd/lanes.mjs, engine/lib/landing.mjs, engine/lib/mergeland.mjs, engine/lib/checkins.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { record, readEvents, recordsFile } from '../engine/lib/records.mjs';
import { followerPrs } from '../engine/lib/mergeland.mjs';
import { landPass, loadLand } from '../engine/lib/landing.mjs';
import { loadMqWhy } from '../engine/lib/mqwhy.mjs';
import { hostWrite } from '../engine/lib/slop/host.mjs';
import { projectSlop } from '../engine/lib/slop/runend.mjs';
import { rulesHash } from '../engine/lib/slop/check.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { queuedRun, refusedRun } from './helpers/run-result.mjs';
import { reason } from '../engine/lib/runerrors.mjs';

test.after(cleanTmp);
function fixture(mode, branch = 'feat/x', { lane = 'x', outcome = 'done' } = {}) {
  const root = mkTmp('land-reasons-'), state = path.join(root, 'state', 't');
  const project = { name: 't', root, state, file: path.join(root, 'project.json'), policy: { merge: { suite: mode === 'red' ? 'changed' : 'skip' }, slop: { enabled: ['block', 'throw'].includes(mode) } } };
  let tip = 'a'.repeat(40);
  if (mode === 'block') {
    const g = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
    g('init', '-q', '-b', 'main');
    g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'base');
    tip = g('rev-parse', 'HEAD');
    const blocks = [{ rule: 'K2', level: 'BLOCK', new: true, file: 'x.orig', msg: 'synthetic', fp: 'x' }];
    hostWrite(state, { type: 'check', branch, head: tip, base: tip, hash: rulesHash(projectSlop({ state }).rules), blocks, findings: blocks });
  }
  const rec = (kind, ev, data, id, by = 'launcher') => record(state, { kind, ev, data, id, by }, { views: false }).id;
  rec('lane', 'create', { name: lane }, undefined, 'controller');
  const run = rec('run', 'start', { lane, kind: 'worker', executor: 'fake', worktree: root });
  rec('run', 'end', { outcome, exit: 0, head: tip, branch }, run);
  const id = rec('deliverable', 'create', { repo: root, branch, lane, tip, run });
  const git = (_, a) => {
    if (a[0] === 'remote') return 'https://github.com/o/r.git';
    if (a[0] === 'merge') return { code: 0 };
    if (a[0] === 'for-each-ref') return `refs/remotes/origin/main\t${tip}`;
    if (a[0] === 'rev-parse') return a.at(-1) === 'MERGE_HEAD' || (mode === 'unpushed' && a.at(-1).endsWith(branch)) ? null : tip;
    return a[0] === 'rev-list' && mode !== 'empty' && a.at(-1) !== tip ? tip : '';
  };
  const gh = a => {
    assert.equal(mode, 'create');
    if (a[1] === 'list') return { code: 0, out: '[]' };
    assert.equal(a[1], 'create');
    return { code: 1, err: 'cannot create slop rules' };
  };
  const follower = () => {
    const [pr] = followerPrs(project, state, { git, gh });
    return { pr, skip: loadMqWhy(state)[branch] };
  };
  const land = async (cli = () => queuedRun('RUN-90')) => {
    const row = { id, branch, lane, tip, run, gate: mode === 'door' ? 'door' : 'stage', word: 'clean' };
    const pass = await landPass({ stateDir: state, project, locksDir: path.join(root, 'locks'), rows: [row], cfg: { repo: root, main: 'main', remote: 'origin' }, git, gh, cli, gateRunner: async (_, { log }) => ({ ok: false, code: 1, log }) });
    return { pass, saved: loadLand(state, id) };
  };
  return { follower, land, state, run, tip };
}

test('a follower names the unpushed branch and the tick that will push it', () => {
  const { pr, skip } = fixture('unpushed').follower();
  assert.equal(pr.why, 'feat/x is not on origin: push the lane branch first');
  assert.deepEqual([skip.kind, skip.why], ['unpushed', "not pushed at aaaaaaa: the tick's path to main pushes it, then its PR opens"]);
});

async function checkRefusal(f, words, slop) {
  const { pr, skip } = f.follower(), { pass, saved } = await f.land();
  assert.match(pr.why, words);
  assert.equal(skip.why, `PR not opened: ${pr.why}`);
  const status = slop ? 'slop' : 'pr';
  assert.deepEqual([skip.kind, saved.status, pass.fallback[0].kind], [slop ? 'slop' : 'failed', status, status]);
  assert.match(saved.why, words);
  assert.ok(fs.readFileSync(saved.brief, 'utf8').includes(`\n${slop ? 'Slop block' : 'PR refused'}: ${saved.why}\n`));
  assert.deepEqual([pass.fallback[0].stage, saved.queued], ['MERGE', 'RUN-90']);
}
test('an open BLOCK stops both doors', () => checkRefusal(fixture('block'), /^1 open slop BLOCK finding/, true));
test('a door that throws stops both paths', () => checkRefusal(fixture('throw'), /^slop check could not run:/, true));
test('no commits past main is a PR refusal', () => checkRefusal(fixture('empty'), /^feat\/x has no commits past main: nothing to land$/, false));
test('slop in a branch name is not a BLOCK', () => checkRefusal(fixture('empty', 'norn/x/slop-rules'), /^norn\/x\/slop-rules has no commits past main: nothing to land$/, false));
test('slop in GitHub text is not a BLOCK', () => checkRefusal(fixture('create'), /^gh pr create failed: cannot create slop rules$/, false));

test('a native row is the controller\'s to land: no pull request, no run', async () => {
  const { pass, saved } = await fixture('door').land(() => assert.fail('a run was queued'));
  assert.deepEqual([pass.landed, pass.fallback, pass.skips['feat/x'].kind, saved], [[], [], 'door', null]);
});

test('STOPPED work does not land, on a lane named auto-merge either', async () => {
  for (const lane of ['x', 'auto-merge']) {
    const { pass, saved } = await fixture('create', 'feat/x', { lane, outcome: 'stopped' }).land(() => assert.fail('a run was queued'));
    assert.deepEqual([pass.landed, pass.skips['feat/x'].kind, saved], [[], 'not-done', null], lane);
  }
});

test('a red check is noted on the run that made the work', async () => {
  const { land, state, run, tip } = fixture('red'), { saved } = await land();
  assert.equal(saved.status, 'red');
  assert.deepEqual(readEvents(recordsFile(state, 'run')).filter(e => e.ev === 'red').map(e => [e.id, e.data.dlv, e.data.sha]), [[run, 'DLV-1', tip]]);
});

test('a claim refusal also exits 3 but queues no resolve', async () => {
  const calls = [], { saved, pass } = await fixture('empty').land(args => { calls.push(args[0]); return refusedRun(reason('claim', 'claim: work held')); });
  assert.deepEqual([calls, pass.fallback[0].stage, saved.queued], [['run'], 'MERGE', null]);
});

test('invalid stdout cannot queue a run or redirect by its diagnostics', async () => {
  const { saved, pass } = await fixture('empty').land(() => ({ code: 0, stdout: 'not JSON', out: 'QUEUED RUN-99' }));
  assert.deepEqual([pass.fallback[0].stage, saved.queued], ['MERGE', null]);
});

test('the queued MERGE comes from stdout, not a warning about another run', async () => {
  const { saved } = await fixture('empty').land(() => ({ code: 0, out: 'warning: RUN-99 changed', stdout: JSON.stringify({ status: 'queued', run: 'RUN-23' }) }));
  assert.equal(saved.queued, 'RUN-23');
});

for (const retry of [false, true]) test(`leader refusal retry=${retry}: only permanent loss redirects, only stdout names the run`, async () => {
  const calls = [], { saved, pass } = await fixture('empty').land(args => {
    calls.push(args);
    const result = args[0] === 'run' ? { status: 'refused', code: 3, reason: { kind: 'leader', retry, text: retry ? 'this home only opens PRs' : 'elsewhere' } }
      : { status: 'queued', run: 'RUN-b-27' };
    return { code: result.code ?? 0, stdout: JSON.stringify(result), out: retry ? 'this home only opens PRs' : 'warning about RUN-99\nchanged words' };
  });
  assert.deepEqual([pass.fallback[0].stage, saved.queued], retry ? ['MERGE', null] : ['resolve', 'RUN-b-27']);
  assert.ok(calls.every(a => a.includes('--json')));
});

test('run --queue --json writes one result on stdout for queue and duplicate; resolve uses the same refusal', () => {
  const root = mkTmp('run-result-'), brief = path.join(root, 'brief.md'), project = path.join(root, 'project.json'), state = path.join(root, 'state', 'p');
  fs.writeFileSync(brief, 'mode: done\n');
  // --queue can start immediately when a slot is free. Keep the first run queued for the duplicate check.
  const budget = path.join(root, 'budget.json');
  fs.writeFileSync(budget, JSON.stringify({ max_claude_workers: 0 }));
  fs.writeFileSync(project, JSON.stringify({ schema: 1, name: 'p', title: 'P', root: root.replace(/\\/g, '/') }));
  const env = { ...process.env, META_ROOT: root, META_ROLE: '', META_PROJECT: '', META_RUN_ID: '', META_STATE: '', META_NO_TICK: '1' };
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../engine/bin/norn.mjs', import.meta.url)), ...args, '--json', '--state', state],
    { env, encoding: 'utf8', windowsHide: true });
  const queue = () => cli('run', '--queue', '--budget', budget, '--executor', 'fake', '--lane', 'x', '--stage', 'S1', '--worktree', root, '--brief', brief, '--no-tick');
  const q = queue();
  assert.equal(q.status, 0, q.stderr);
  assert.deepEqual(JSON.parse(q.stdout), { status: 'queued', run: 'RUN-1' });
  for (const r of [queue(), cli('deliverables', 'resolve', 'DLV-1', '--project', project)]) {
    assert.equal(r.status, 3, r.stderr);
    const x = JSON.parse(r.stdout);
    assert.deepEqual(x, { status: 'refused', code: 3, reason: { kind: 'refused', retry: true, text: x.reason.text } });
    assert.match(x.reason.text, /already queued as RUN-1|DLV-1 does not exist/);
  }
});
