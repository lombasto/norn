// RM-b-87 S9: archiving a parked lane that is refused says why - which guard held it and what lets it through - on both paths:
// the check-in's archive event (records.mjs archiveGuard, `norn rec archive L:x`) and the tick's archive rules (lifecycle.mjs tickLanes,
// whose `refused` is the tick log line "L:x (rule) not archived: <why>"). A parked lane the records call shipped but whose worktree or
// branch holds work main lacks was skipped by the tick with no line at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { tickLanes } from '../engine/lib/lifecycle.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const T0 = Date.parse('2026-11-17T10:00:00Z'), H = 3600e3;
const at = ms => () => new Date(ms);
const rec = (state, ev, o = {}) => record(state, ev, { views: false, ...o });
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

// a repo with main, a worktree on branch lane/<n> per lane; each lane parked after a stopped run ruled landed and reviewed (shipped by the records)
function world(lanes) {
  const t = mkTmp('lane-arch-why-'), repo = path.join(t, 'repo'), state = path.join(t, 'state', 'p');
  fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(state, { recursive: true });
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); fs.writeFileSync(path.join(repo, 'a'), 'a'); g(repo, 'add', 'a'); g(repo, 'commit', '-q', '-m', 'init');
  const wts = {};
  for (const n of lanes) {
    const wt = wts[n] = path.join(t, `wt-${n}`); g(repo, 'worktree', 'add', '-q', '-b', `lane/${n}`, wt);
    rec(state, { kind: 'lane', ev: 'create', id: `L:${n}`, by: 'owner', data: { name: n, branch: `lane/${n}` } }, { now: at(T0) });
    const id = rec(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: n, stage: 'S1', worktree: wt } }, { now: at(T0) }).id;
    rec(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'stopped', why: 'x' } }, { now: at(T0 + H) });
    rec(state, { kind: 'run', ev: 'landed', id, by: 'checkin', data: { why: 'DEC-2' } });
    rec(state, { kind: 'run', ev: 'review', id, by: 'checkin', data: { refs: [] } });
    rec(state, { kind: 'lane', ev: 'park', id: `L:${n}`, by: 'controller', data: { why: 'waits on the owner' } });
  }
  return { t, repo, state, wts };
}

test('the tick: a parked lane shipped by the records but holding work main lacks is refused with the guard and the way through, not skipped in silence', () => {
  const { repo, state, wts } = world(['dirty', 'ahead', 'clean']);
  fs.writeFileSync(path.join(wts.dirty, 'wip.txt'), 'not committed');
  fs.writeFileSync(path.join(wts.ahead, 'b'), 'b'); g(wts.ahead, 'add', 'b'); g(wts.ahead, 'commit', '-q', '-m', 'ahead');
  const out = tickLanes(state, { now: T0 + 2 * H, project: { root: repo } }), by = Object.fromEntries(out.map(x => [x.id, x]));
  assert.equal(by['L:clean']?.worktree, 'removed', JSON.stringify(out));
  assert.equal(loadState(state).items['L:clean'].state, 'archived');
  for (const n of ['dirty', 'ahead']) {
    assert.equal(loadState(state).items[`L:${n}`].state, 'parked', `${n} stays parked`);
    assert.ok(by[`L:${n}`], `${n}: the tick names the refusal (it skipped the lane silently): ${JSON.stringify(out)}`);
    assert.equal(by[`L:${n}`].rule, 'shipped');
  }
  assert.match(by['L:dirty'].refused, /work not on main/); assert.match(by['L:dirty'].refused, /uncommitted changes/);
  assert.match(by['L:dirty'].refused, /commit/); assert.match(by['L:dirty'].refused, /drop/);
  assert.match(by['L:ahead'].refused, /lane\/ahead [0-9a-f]{7} not on main|commits not on main/); assert.match(by['L:ahead'].refused, /merge|land/);
  // a dry tick reports the same refusals, writing nothing
  const dry = tickLanes(state, { now: T0 + 3 * H, project: { root: repo }, dry: true });
  assert.deepEqual(dry.filter(x => x.refused).map(x => x.id).sort(), ['L:ahead', 'L:dirty']);
});

test('norn rec archive: a parked lane with a live run is refused naming the run and what lets it through', () => {
  const state = mkTmp('lane-arch-live-');
  rec(state, { kind: 'lane', ev: 'create', id: 'L:p', by: 'owner', data: { name: 'p' } }, { now: at(T0) });
  rec(state, { kind: 'lane', ev: 'park', id: 'L:p', by: 'controller', data: { why: 'owner pick' } });
  const id = rec(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'p', stage: 'S1' } }, { now: at(T0) }).id;
  assert.throws(() => rec(state, { kind: 'lane', ev: 'archive', id: 'L:p', by: 'checkin', data: { why: 'x' } }),
    e => new RegExp(`L:p cannot be archived: ${id} is running - .*(end|stop)`).test(e.message) || assert.fail(e.message));
  assert.equal(loadState(state).items['L:p'].state, 'parked');
});
