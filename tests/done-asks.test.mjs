// asks-shape AS1 (RM-b-111): `norn done` reads the run's notes as the launcher will (laneout ownerAsks) and refuses a DONE whose question
// has two or more options and no pick - no (recommended) option and no "No recommendation: <why>" - with the question, the notes file
// and line, and the two forms: no result, its own exit code. stopped and handoff print the same words and write the result. The real
// CLI on an empty META_ROOT, as done-checklist.test.mjs.
// reads: engine/bin/cmd/run.mjs, engine/lib/runasks.mjs, engine/lib/laneout.mjs, engine/lib/qsource.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';

const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
const ASK = '# NOTES\n\nbuilt the shelf.\n\n## Owner-only questions\n\n1. Which wood for the new shelf frame?\n   - (a) oak, heavy\n   - (b) pine, light\n   - (c) birch ply\n';

/** a state with run RUN-1 (no brief, no worktree: no checklist, no branch check) and its NOTES */
function fixture(notes) {
  const root = mkTmp('meta-done-asks-'), state = path.join(root, 'state'), nf = path.join(root, 'NOTES.md');
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  fs.writeFileSync(nf, notes);
  fs.writeFileSync(path.join(state, 'runs', 'RUN-1.spec.json'), JSON.stringify({ run: 'RUN-1', lane: 'x', notes: nf }));
  return { root, state, nf };
}
const done = ({ root, state }, ...a) => spawnSync(process.execPath, [NORN, 'done', ...a], { encoding: 'utf8', env: { ...process.env, META_ROOT: root, META_RUN_ID: 'RUN-1', META_RUN_STATE: state, META_RESULT_DIR: '' }, windowsHide: true });
const written = state => fs.existsSync(path.join(state, 'results', 'RUN-1', 'result.json'));

test('AS1 (g) three keyed options and no mark: refused with the gate\'s exit code, the question, the file and line; no result', () => {
  const fx = fixture(ASK), r = done(fx);
  assert.equal(r.status, 7, r.stdout + r.stderr);
  assert.match(r.stdout, /RUN-1 DONE refused: question "Which wood for the new shelf frame\?" \(\S*NOTES\.md line 7\) has 3 options and no recommended one\./);
  assert.match(r.stdout, /Put \(recommended\) after the text of exactly one option, or write "No recommendation: <why>" in the question\. No result written\./);
  assert.match(r.stdout, /norn done --outcome stopped --why "<the reason>"/);
  assert.equal(written(fx.state), false);
});

test('AS1 (h) two options marked: refused, the words say two are marked', () => {
  const fx = fixture(ASK.replace('oak, heavy', 'oak, heavy (recommended)').replace('pine, light', 'pine, light (recommended)')), r = done(fx);
  assert.equal(r.status, 7, r.stdout + r.stderr);
  assert.match(r.stdout, /has 3 options and 2 of them are marked: mark exactly one\./);
  assert.equal(written(fx.state), false);
});

test('AS1 (i) one option marked (recommended), or "No recommendation: <why>": the result is written', () => {
  const one = fixture(ASK.replace('birch ply', 'birch ply (recommended)'));
  assert.equal(done(one).status, 0); assert.ok(written(one.state));
  const none = fixture(ASK.replace('frame?', 'frame? No recommendation: all three hold the load.'));
  const r = done(none);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.ok(written(none.state));
});

test('AS1 (j) the notes of (g) with --outcome stopped and --outcome handoff: the result is written, the words a warning', () => {
  for (const a of [['--outcome', 'stopped', '--why', 'x'], ['--outcome', 'handoff', '--handoff', 'x\n\n## Read next\n- none\n']]) {
    const fx = fixture(ASK), r = done(fx, ...a);
    assert.equal(r.status, 0, r.stdout + r.stderr); assert.ok(written(fx.state), a[1]);
    assert.match(r.stdout, /RUN-1: question "Which wood for the new shelf frame\?" \(\S*NOTES\.md line 7\) has 3 options and no recommended one\./);
    assert.match(r.stdout, /\(the result is written\)/); assert.doesNotMatch(r.stdout, /refused/);
  }
});

test('AS1 (k) not checked: no options, "None.", a STOPPED heading, a heading the launcher reads as ruled', () => {
  for (const notes of ['# NOTES\n\n## Owner-only questions\n\n1. Should the shelf be painted later on, by hand.\n',
    '# NOTES\n\n## Owner-only questions\n\nNone.\n',
    '# NOTES\n\n## STOPPED: the wood ran out\n\nWhich wood next?\n',
    ASK.replace('## Owner-only questions', '## Owner-only questions (Q-9)')]) {
    const fx = fixture(notes), r = done(fx);
    assert.equal(r.status, 0, notes + r.stdout + r.stderr); assert.ok(written(fx.state)); assert.doesNotMatch(r.stdout, /options and/);
  }
});
