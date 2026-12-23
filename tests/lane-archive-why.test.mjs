// RM-b-87 S9: archiving a parked lane that is refused says why - which guard held it and what lets it through - on both paths:
// the check-in's archive event (records.mjs archiveGuard, `norn rec archive L:x`) and the tick's archive (lifecycle.mjs tickLanes,
// whose `refused` is the tick log line "L:x (state) not archived: <why>"). A parked lane the records call shipped but whose worktree or
// branch holds work main lacks was skipped by the tick with no line at all. RM-a-87 S3a: the tick archives on the lane's one answer
// (Finished, a rule fact due: its archive days after its run's end are over); its own git probes stay the guard before the act, and their
// refusal names the way through.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { tickLanes } from '../engine/lib/lifecycle.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const T0 = Date.parse('2026-11-17T10:00:00Z'), H = 3600e3, DUE = T0 + H + 7 * 24 * H;   // each run ended at T0 + 1 h: its lane's 7 archive days are over at DUE
const at = ms => () => new Date(ms);
const rec = (state, ev, o = {}) => record(state, ev, { views: false, ...o });
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

// a repo with main, a worktree on branch lane/<n> per lane; each lane parked after a stopped run was reviewed, then its deliverable merged
// as PR #n (shipped by the records: Finished, archived by the tick 7 days after the run's end), and the scan read after the run's end found
// its worktree clean. eol: main also holds `.gitattributes` (eol=lf) and f.txt, as stat-dirty's fixture. -> { ids: lane -> its run }
function world(lanes, { eol = false } = {}) {
  const t = mkTmp('lane-arch-why-'), repo = path.join(t, 'repo'), state = path.join(t, 'state', 'p');
  fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(state, { recursive: true });
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); fs.writeFileSync(path.join(repo, 'a'), 'a'); g(repo, 'add', 'a'); g(repo, 'commit', '-q', '-m', 'init');
  if (eol) { fs.writeFileSync(path.join(repo, '.gitattributes'), '* text=auto eol=lf\n'); fs.writeFileSync(path.join(repo, 'f.txt'), 'a\r\nb\r\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'eol'); }
  const wts = {}, ids = {}, tip = g(repo, 'rev-parse', 'HEAD');
  lanes.forEach((n, i) => {
    const wt = wts[n] = path.join(t, `wt-${n}`); g(repo, 'worktree', 'add', '-q', '-b', `lane/${n}`, wt);
    rec(state, { kind: 'lane', ev: 'create', id: `L:${n}`, by: 'owner', data: { name: n, branch: `lane/${n}` } }, { now: at(T0) });
    const id = ids[n] = rec(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: n, stage: 'S1', worktree: wt } }, { now: at(T0) }).id;
    rec(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'stopped', why: 'x' } }, { now: at(T0 + H) });
    rec(state, { kind: 'run', ev: 'review', id, by: 'checkin', data: { refs: [] } }, { now: at(T0 + 1.1 * H) });   // DEC-99: a stopped run's lane archives once it is reviewed
    rec(state, { kind: 'lane', ev: 'park', id: `L:${n}`, by: 'controller', data: { why: 'waits on the owner' } }, { now: at(T0 + 1.2 * H) });
    const d = rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo, branch: `lane/${n}`, tip, lane: n, run: id, delivers: n } }, { now: at(T0 + 1.3 * H) }).id;
    rec(state, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'pr', pr: i + 1, url: `https://github.com/o/r/pull/${i + 1}` } }, { now: at(T0 + 1.4 * H) });
  });
  fs.writeFileSync(path.join(state, 'branches.json'), JSON.stringify({ at: new Date(T0 + 1.5 * H).toISOString(), runs: {}, refs: [], worktrees: lanes.map(n => ({ path: wts[n], dirty: 0 })) }));
  return { t, repo, state, wts, ids };
}

test('the tick: a parked lane shipped by the records but holding work main lacks is refused with the guard and the way through, not skipped in silence', () => {
  const { repo, state, wts, ids } = world(['dirty', 'ahead', 'clean']);
  // after the scan: the lane's answer is Finished on the landing, the tick's own git probes find what main lacks
  fs.writeFileSync(path.join(wts.dirty, 'wip.txt'), 'not committed');
  fs.writeFileSync(path.join(wts.ahead, 'b'), 'b'); g(wts.ahead, 'add', 'b'); g(wts.ahead, 'commit', '-q', '-m', 'ahead');
  assert.deepEqual(tickLanes(state, { now: DUE - H, project: { root: repo }, dry: true }).map(x => [x.id, x.refused ? 'refused' : 'archived']), [], 'an hour before the day: nothing archived, nothing refused');
  const out = tickLanes(state, { now: DUE, project: { root: repo } }), by = Object.fromEntries(out.map(x => [x.id, x]));
  assert.deepEqual(by['L:clean'], { id: 'L:clean', rule: 'finished', why: `Finished: S1 landed as PR #3 (${ids.clean}) - by the tick`, worktree: 'removed' }, JSON.stringify(out));
  assert.equal(loadState(state).items['L:clean'].state, 'archived');
  const held = why => `work not on main (${why}) - commit it and land it on main, or rule it dropped (norn runs drop / norn branches drop); the next tick archives it then`;
  for (const n of ['dirty', 'ahead']) {
    assert.equal(loadState(state).items[`L:${n}`].state, 'parked', `${n} stays parked`);
    assert.ok(by[`L:${n}`], `${n}: the tick names the refusal (it skipped the lane silently): ${JSON.stringify(out)}`);
  }
  assert.deepEqual(by['L:dirty'], { id: 'L:dirty', rule: 'finished', refused: held(`${wts.dirty}: uncommitted changes`) });
  assert.deepEqual(by['L:ahead'], { id: 'L:ahead', rule: 'finished', refused: held(`${wts.ahead}: commits not on main`) });
  // a dry tick reports the same refusals, writing nothing
  const dry = tickLanes(state, { now: DUE + H, project: { root: repo }, dry: true });
  assert.deepEqual(dry.filter(x => x.refused).map(x => x.id).sort(), ['L:ahead', 'L:dirty']);
});

// stat-dirty S2: f.txt written with CRLF, added (the index keeps that size), then turned back to LF is ` M` to `git status` beside an empty
// `git diff` - no uncommitted change: that lane archives (`git worktree remove` itself still refuses such a worktree: NOTES-S2); a lane
// whose f.txt content changed is held as before
test('the tick: a worktree whose only change is a size-only file (line ends turned back) is not "uncommitted changes"; a content change is', () => {
  const { repo, state, wts } = world(['eol', 'edited'], { eol: true });
  for (const n of ['eol', 'edited']) { fs.writeFileSync(path.join(wts[n], 'f.txt'), 'a\r\nb\r\n'); g(wts[n], 'add', 'f.txt'); fs.writeFileSync(path.join(wts[n], 'f.txt'), n === 'eol' ? 'a\nb\n' : 'a\nc\n'); }
  assert.equal(g(wts.eol, 'status', '--porcelain'), 'M f.txt', 'git calls it modified'); assert.equal(g(wts.eol, 'diff', '--name-only'), '', 'its content is the index blob');
  const out = tickLanes(state, { now: DUE, project: { root: repo } }), by = Object.fromEntries(out.map(x => [x.id, x]));
  assert.ok(by['L:eol'] && !by['L:eol'].refused, JSON.stringify(out)); assert.equal(loadState(state).items['L:eol'].state, 'archived');
  assert.match(by['L:edited']?.refused ?? '', /: uncommitted changes\)/, JSON.stringify(out)); assert.equal(loadState(state).items['L:edited'].state, 'parked');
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
