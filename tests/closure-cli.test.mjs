// run-closure S3: the rulings and the standing check through the CLI - norn runs drop, norn branches drop, norn branches --unclosed - and a dropped
// run's lane left to the owner's Archive with its branch kept (critique P2, RUN-a-2100). An empty META_ROOT and a temp repo from mkTmp.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { record, loadState } from '../engine/lib/records.mjs';
import { runClosure } from '../engine/lib/closure.mjs';
import { tickLanes } from '../engine/lib/lifecycle.mjs';
import { laneState, laneSnap, laneWorld } from '../engine/lib/lanestate.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const GENV = { ...process.env, GIT_AUTHOR_NAME: 'ann', GIT_AUTHOR_EMAIL: 'a@t', GIT_COMMITTER_NAME: 'ann', GIT_COMMITTER_EMAIL: 'a@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, msg) => { fs.writeFileSync(path.join(repo, file), msg + '\n'); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
const fwd = p => p.replace(/\\/g, '/');

function sandbox() {
  const root = mkTmp('closure-cli-'), meta = path.join(root, 'meta'), repo = path.join(root, 'repo'), state = path.join(root, 'state');
  for (const d of [meta, repo, state]) fs.mkdirSync(d, { recursive: true });
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, 'README.md', 'init');
  const pf = path.join(root, 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'p', title: 'P', root: fwd(repo) }));
  const cli = args => { const r = spawnSync(process.execPath, [META, ...args, '--state', state], { encoding: 'utf8', windowsHide: true,
    env: { ...GENV, META_ROOT: meta, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1' } });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
  const rec = (ev, data, id, by = 'launcher') => record(state, { kind: 'run', ev, id, by, data }, { views: false });
  return { root, repo, state, pf, cli, rec, item: id => loadState(state).items[id] };
}

test('norn runs drop: a stopped run is ruled dropped (its closure reads dropped); a live run and a DONE run are refused with the why', () => {
  const s = sandbox();
  const stopped = s.rec('start', { kind: 'worker', executor: 'claude', lane: 'x', stage: 'S1' }).id;
  s.rec('end', { exit: 0, outcome: 'stopped' }, stopped);
  const live = s.rec('start', { kind: 'worker', executor: 'claude', lane: 'y' }).id;
  const done = s.rec('start', { kind: 'worker', executor: 'claude', lane: 'z' }).id;
  s.rec('end', { exit: 0, outcome: 'done' }, done);

  assert.equal(s.cli(['runs', 'drop', stopped, '--as', 'checkin']).code, 2, 'refused without --why');
  const r = s.cli(['runs', 'drop', stopped, '--why', 'kill criterion met, approach given up', '--refs', 'DEC-9', '--as', 'checkin']);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /dropped/);
  const it = s.item(stopped);
  assert.deepEqual(it.drop, { why: 'kill criterion met, approach given up', refs: ['DEC-9'] });
  const c = runClosure(it, { items: loadState(s.state).items });
  assert.equal(c.state, 'dropped'); assert.match(c.words, /dropped: kill criterion met/);

  const l = s.cli(['runs', 'drop', live, '--why', 'w', '--as', 'checkin']);
  assert.equal(l.code, 2); assert.match(l.err, /is running: a live run's work is not given up/);
  const d = s.cli(['runs', 'drop', done, '--why', 'w', '--as', 'checkin']);
  assert.equal(d.code, 2); assert.match(d.err, /ended DONE/);
  assert.equal(s.item(done).drop, undefined); assert.equal(s.item(live).drop, undefined);
  // the list's closure column and --json's closure object
  const list = s.cli(['runs']);
  assert.match(list.out, new RegExp(`${stopped}  exited  stopped  dropped  x`));
  // the stage after the lane; a queued run says what it waits for: "#1 not_before -" stood in all 467 rows of 8 to 21 December, whatever held them
  const q = s.rec('queue', { kind: 'worker', executor: 'claude', lane: 'w', stage: 'S2', after: [{ kind: 'run', id: live, state: 'merged' }] }).id;
  const budgetFile = path.join(s.root, 'budget.json'), worktree = path.join(s.root, 'wt');
  for (const [f, j] of [[budgetFile, {}], [path.join(s.state, 'runs', `${q}.queue.json`), { budget_file: budgetFile, worktree, executor: 'claude' }]]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(j)); }
  const rows = s.cli(['runs']).out;
  assert.match(rows, new RegExp(`^${stopped}  exited  stopped  dropped  x  S1  claude  `, 'm'));
  assert.match(rows, new RegExp(`^${q}  queued  #1 waits for ${live} to merge.*  -  w  S2  claude$`, 'm'));
  const j = JSON.parse(s.cli(['runs', '--json']).out);
  assert.equal(j.find(x => x.id === stopped).closure.state, 'dropped'); assert.equal(j.find(x => x.id === live).closure, null);
});

test('norn branches --unclosed lists work nothing carries, worst first; a queued run, an open PR or a drop ruling carries it; a new commit voids the drop', () => {
  const s = sandbox(), { repo } = s;
  const old = g(repo, 'rev-parse', 'HEAD');
  g(repo, 'checkout', '-q', '-b', 'norn/far'); commit(repo, 'far.txt', 'far work'); g(repo, 'checkout', '-q', 'main');
  for (let i = 0; i < 101; i++) g(repo, 'commit', '-q', '--allow-empty', '-m', `main ${i}`);
  for (const b of ['hand/off', 'norn/q', 'hand/pr', 'hand/d']) { g(repo, 'checkout', '-q', '-b', b); commit(repo, `${b.replace('/', '-')}.txt`, `work on ${b}`); g(repo, 'checkout', '-q', 'main'); }
  const dirty = path.join(s.root, 'wt-dirty');
  g(repo, 'worktree', 'add', '-q', '-b', 'norn/dirty', dirty, 'main'); fs.writeFileSync(path.join(dirty, 'wip.txt'), 'uncommitted\n');
  assert.ok(old);
  record(s.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'q', branch: 'norn/q' } }, { views: false });
  s.rec('queue', { kind: 'worker', executor: 'claude', lane: 'q', stage: 'S2' });   // a queued run carries norn/q
  assert.equal(s.cli(['branches', '--refresh', '--project', s.pf]).code, 0);
  // an open PR carries hand/pr (the scan's gh answer, written as the refresh would)
  const bf = path.join(s.state, 'branches.json'), facts = JSON.parse(fs.readFileSync(bf, 'utf8'));
  fs.writeFileSync(bf, JSON.stringify({ ...facts, prs: [{ number: 5, state: 'open', head: 'hand/pr', sha: null, url: null }] }));

  const d = s.cli(['branches', 'drop', 'hand/d', '--why', 'superseded by hand/off', '--project', s.pf]);
  assert.equal(d.code, 0, d.err); assert.match(d.out, /dec DEC-\d+/);
  const dec = Object.values(loadState(s.state).items).find(i => i.kind === 'decision');
  assert.deepEqual(dec.data.drop, { branch: 'hand/d', tip: g(repo, 'rev-parse', 'hand/d') });

  const unclosed = () => { const r = s.cli(['branches', '--unclosed', '--json', '--project', s.pf]); assert.equal(r.code, 0, r.err); return JSON.parse(r.out); };
  const rows = unclosed(), names = rows.map(r => r.name);
  assert.deepEqual(names, ['norn/dirty', 'norn/far', 'hand/off'], 'dirty first, then far behind, then the rest');
  const far = rows.find(r => r.name === 'norn/far');
  assert.ok(far.behind > 100); assert.ok(far.kinds.includes('far-behind')); assert.equal(far.ahead, 1);
  assert.deepEqual(rows.find(r => r.name === 'norn/dirty').kinds, ['dirty']); assert.equal(rows.find(r => r.name === 'norn/dirty').dirty, 1);
  assert.deepEqual(rows.find(r => r.name === 'hand/off').acts, ['pr', 'adopt', 'drop']);
  const text = s.cli(['branches', '--unclosed', '--project', s.pf]);
  assert.equal(text.code, 0); assert.match(text.out, /3 unclosed/); assert.match(text.out, /hand\/off .*do: open its PR \| META branches adopt hand\/off/);

  // the drop covers that tip only: a new commit on hand/d brings it back
  g(repo, 'checkout', '-q', 'hand/d'); commit(repo, 'more.txt', 'more on d'); g(repo, 'checkout', '-q', 'main');
  assert.equal(s.cli(['branches', '--refresh', '--project', s.pf]).code, 0);
  assert.ok(unclosed().some(r => r.name === 'hand/d'), 'the tip moved: the ruling no longer applies');
});

// Dropped work is finished work: the lane reads Finished and the tick archives it after its archive days, or you do before - the guard lets
// that through on the same answer. The branch ahead of main and its worktree stay: nothing of the dropped work is lost
test('tickLanes: a stopped lane whose run was ruled dropped reads Finished and is archived after its days, its branch ahead of main kept (critique P2)', () => {
  const s = sandbox(), { repo } = s, wt = path.join(s.root, 'wt-x');
  g(repo, 'worktree', 'add', '-q', '-b', 'norn/x', wt, 'main');
  const base = g(wt, 'rev-parse', 'HEAD'), head = commit(wt, 'x.txt', 'x work');
  record(s.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x', branch: 'norn/x', worktree: fwd(wt) } }, { views: false });
  const id = s.rec('start', { kind: 'worker', executor: 'claude', lane: 'x', stage: 'S1', worktree: fwd(wt), base }).id;
  s.rec('end', { exit: 0, outcome: 'stopped', head, branch: 'norn/x' }, id);
  record(s.state, { kind: 'run', ev: 'review', id, by: 'checkin', data: { refs: ['DEC-1'] } }, { views: false });
  const project = { root: fwd(repo), deliverables: { repo: fwd(repo) } };
  assert.deepEqual(tickLanes(s.state, { project }), [], 'commits off main, no ruling: the tick never archives it');
  assert.equal(s.item('L:x').state, 'active');
  assert.equal(s.cli(['runs', 'drop', id, '--why', 'kill criterion', '--as', 'checkin']).code, 0);
  // the scan after the run's end: finished needs its worktree read clean (2.5 rule 8)
  assert.equal(s.cli(['branches', '--refresh', '--project', s.pf]).code, 0);
  const st = laneState(laneSnap(laneWorld(s.state), 'x'));
  assert.deepEqual([st.state, st.reason, st.who, st.acts], ['finished', 'Finished: dropped - kill criterion (kept on branch norn/x)', 'Norn', ['archive']]);
  assert.match(st.facts.find(f => f.key === 'rule')?.words ?? '', /^the lane archives in 7 days /);
  assert.deepEqual(tickLanes(s.state, { project }), [], 'dropped just now: its archive days are ahead');
  assert.deepEqual(tickLanes(s.state, { project, now: Date.now() + 8 * 864e5, dry: true }).map(x => [x.id, x.rule, x.refused ?? null]), [['L:x', 'finished', null]], 'its days over: the tick archives it, the dropped commits no reason to refuse');
  assert.equal(s.item('L:x').state, 'active');
  record(s.state, { kind: 'lane', ev: 'archive', id: 'L:x', by: 'owner', data: { why: 'dropped work, kept on its branch' } }, { views: false });
  assert.equal(s.item('L:x').state, 'archived', 'the guard reads the same answer: the owner\'s Archive passes with no override');
  assert.ok(fs.existsSync(wt), 'the worktree is kept'); assert.equal(g(repo, 'rev-parse', 'norn/x'), head, 'the branch is kept');
});
