// The same refused PR through the follower and the mechanical landing. Only the slop door needs real git.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record } from '../engine/lib/records.mjs';
import { followerPrs } from '../engine/lib/mergeland.mjs';
import { landPass, loadLand } from '../engine/lib/landing.mjs';
import { loadMqWhy } from '../engine/lib/mqwhy.mjs';
import { hostWrite } from '../engine/lib/slop/host.mjs';
import { projectSlop } from '../engine/lib/slop/runend.mjs';
import { rulesHash } from '../engine/lib/slop/check.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
function fixture(mode, branch = 'feat/x') {
  const root = mkTmp('land-reasons-'), state = path.join(root, 'state', 't'), lane = 'x';
  const project = { name: 't', root, state, file: path.join(root, 'project.json'), policy: { merge: { suite: 'skip' }, slop: { enabled: ['block', 'throw'].includes(mode) } } };
  let tip = 'a'.repeat(40);
  if (mode === 'block') {
    const g = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    g('init', '-q', '-b', 'main');
    g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'base');
    tip = g('rev-parse', 'HEAD');
    const blocks = [{ rule: 'K2', level: 'BLOCK', new: true, file: 'x.orig', msg: 'synthetic', fp: 'x' }];
    hostWrite(state, { type: 'check', branch, head: tip, base: tip, hash: rulesHash(projectSlop({ state }).rules), blocks, findings: blocks });
  }
  const rec = (kind, ev, data, id, by = 'launcher') => record(state, { kind, ev, data, id, by }, { views: false }).id;
  rec('lane', 'create', { name: lane }, undefined, 'controller');
  const run = rec('run', 'start', { lane, kind: 'worker', executor: 'fake', worktree: root });
  rec('run', 'end', { outcome: 'done', exit: 0, head: tip, branch }, run);
  const id = rec('deliverable', 'create', { repo: root, branch, lane, tip, run });
  const git = (_, a) => {
    if (a[0] === 'remote') return 'https://github.com/o/r.git';
    if (a[0] === 'merge') return { code: 0 };
    if (a[0] === 'rev-parse') return a.at(-1) === 'MERGE_HEAD' || (mode === 'unpushed' && a.at(-1).endsWith(branch)) ? null : tip;
    return a[0] === 'rev-list' && mode !== 'empty' && a.at(-1) !== tip ? tip : '';
  };
  const gh = () => assert.fail('no GitHub request expected');
  const follower = () => {
    const [pr] = followerPrs(project, state, { git, gh });
    return { pr, skip: loadMqWhy(state)[branch] };
  };
  const land = async (cli = () => ({ code: 0, out: 'QUEUED RUN-90' })) => {
    const row = { id, branch, lane, tip, run, gate: 'stage', word: 'clean' };
    const pass = await landPass({ stateDir: state, project, locksDir: path.join(root, 'locks'), rows: [row], cfg: { repo: root, main: 'main', remote: 'origin' }, git, gh, cli });
    return { pass, saved: loadLand(state, id) };
  };
  return { follower, land };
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

test('a claim refusal also exits 3 but queues no resolve', async () => {
  const calls = [], { saved, pass } = await fixture('empty').land(args => { calls.push(args[0]); return { code: 3, out: 'REFUSED: claim: work held' }; });
  assert.deepEqual([calls, pass.fallback[0].stage, saved.queued], [['run'], 'MERGE', null]);
});
