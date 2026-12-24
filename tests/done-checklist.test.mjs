// run-closure S5 (the gate, Q-a-118): `norn done --outcome done` holds a run whose brief declares a "## Checklist" while an item has
// no stated line ("N. done - <evidence>" / "N. not done - <why>") in the run's NOTES section "Checklist". policy.dod.checklist:
// refuse (the default: no result, exit 5, the missing numbers) | warn (the same words, the result written) | off. stopped and
// handoff are never held; no brief, no notes file or no declared checklist ends as before. The real CLI on an empty META_ROOT.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { unstatedItems } from '../engine/lib/progress.mjs';
import { POLICY_DEFAULTS, SETTINGS } from '../engine/lib/policy.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
const BRIEF = '# task\n## Read first\n1. a file\n2. another\n## Checklist\n1. **Parser**: reads the list\n2. **Line**: the ended line\n3. **Cells**: the two cells\n## Tests\n1. one\nScope: a/**\n';
const NO_LIST = '# task\n## Read first\n1. a file\n2. another\n## Build\n1. the parser\n2. the line\n';
const TWO = '# NOTES\n## Checklist\n1. done - 1111111 feat(progress): the parser\n2. done - tests/checklist.test.mjs\n';

/** a state with run RUN-1 (no worktree: no branch check), its brief and NOTES; mode = the project's policy.dod.checklist (none = no project file); stage = the run's */
function fixture({ brief = BRIEF, notes = TWO, mode = null, stage = null } = {}) {
  const root = mkTmp('meta-done-cl-'), state = path.join(root, 'state'), bf = path.join(root, 'brief.md'), nf = path.join(root, 'NOTES.md'), pf = path.join(root, 'project.json');
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  if (brief !== null) fs.writeFileSync(bf, brief);
  if (notes !== null) fs.writeFileSync(nf, notes);
  if (mode) fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: root.replace(/\\/g, '/'), policy: { dod: { checklist: mode } } }));
  fs.writeFileSync(path.join(state, 'runs', 'RUN-1.spec.json'), JSON.stringify({ run: 'RUN-1', lane: 'x', ...(brief !== null ? { brief: bf } : {}), notes: nf, ...(mode ? { ctx_from: pf } : {}), ...(stage ? { stage } : {}) }));
  return { root, state, nf };
}
const done = ({ root, state }, ...a) => spawnSync(process.execPath, [NORN, 'done', ...a], { encoding: 'utf8', env: { ...process.env, META_ROOT: root, META_RUN_ID: 'RUN-1', META_RUN_STATE: state, META_RESULT_DIR: '' }, windowsHide: true });
const result = state => path.join(state, 'results', 'RUN-1', 'result.json');
const outcome = state => JSON.parse(fs.readFileSync(result(state), 'utf8')).outcome;

test('refuse (the default): 3 declared items, 2 stated = exit 5, no result, item 3 named with the two line forms; the third line added = DONE', () => {
  assert.equal(POLICY_DEFAULTS.dod.checklist, 'refuse');
  const fx = fixture();
  let r = done(fx);
  assert.equal(r.status, 5, r.stdout + r.stderr);
  assert.equal(fs.existsSync(result(fx.state)), false, 'no result written');
  assert.match(r.stdout, /DONE refused: checklist item 3 \(Cells\) has no stated line/);
  assert.match(r.stdout, /N\. done - <evidence>/); assert.match(r.stdout, /N\. not done - <why>/); assert.match(r.stdout, /## Checklist/);
  assert.doesNotMatch(r.stdout, /item 1|item 2|items/);
  fs.appendFileSync(fx.nf, '3. done - cells.mjs, 2 cells\n');
  r = done(fx);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /RUN-1 DONE/);
  assert.equal(outcome(fx.state), 'done');
});

test('an item stated "not done - why" counts as stated; two missing items are both named', () => {
  const fx = fixture({ notes: TWO + '3. not done - the cells moved to S3 (owner)\n' });
  assert.equal(done(fx).status, 0); assert.equal(outcome(fx.state), 'done');
  const two = fixture({ notes: '## Checklist\n2. done - x\n' }), r = done(two);
  assert.equal(r.status, 5); assert.match(r.stdout, /checklist items 1 \(Parser\), 3 \(Cells\) have no stated line/);
  assert.deepEqual(unstatedItems(BRIEF, '## Checklist\n2. done - x\n').map(it => it.n), [1, 3]);
  assert.deepEqual(unstatedItems(BRIEF, '1. done - a\n2. done - b\n3. done - c\n').map(it => it.n), [1, 2, 3], 'lines outside the NOTES section "Checklist" state nothing');
});

test('warn: the result is written and the output names the missing item; off: no word', () => {
  const fx = fixture({ mode: 'warn' }), r = done(fx);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /checklist item 3 \(Cells\) has no stated line/); assert.match(r.stdout, /N\. not done - <why>/); assert.doesNotMatch(r.stdout, /refused/);
  assert.equal(outcome(fx.state), 'done');
  const off = fixture({ mode: 'off' }), o = done(off);
  assert.equal(o.status, 0); assert.doesNotMatch(o.stdout, /checklist/); assert.equal(outcome(off.state), 'done');
  const ref = fixture({ mode: 'refuse' });
  assert.equal(done(ref).status, 5, 'refuse set by the project');
});

// MAIL-b-489: one lane's NOTES holds every stage's section; S1's "## Checklist" came first and shadowed S2's (RUN-b-1628 renamed its
// headings to get round it). The gate reads the checklist under a heading that names the run's stage, or in the stage's own
// NOTES-<stage>.md; with neither nothing is stated: the file's last checklist let 25 runs end on another stage's ticks
const STAGED = '# NOTES\n## S1\nbuilt the parser\n## Checklist\n1. done - a\n2. done - b\n3. done - c\n## S2\nthe cells\n## Checklist\n1. done - a\n';
test('a NOTES with an S1 and an S2 "## Checklist": a run of stage S2 is gated on the S2 items; a stage no heading names has stated nothing', () => {
  const fx = fixture({ notes: STAGED, stage: 'S2' }), r = done(fx);
  assert.equal(r.status, 5, r.stdout + r.stderr); assert.match(r.stdout, /checklist items 2 \(Line\), 3 \(Cells\) have no stated line/);
  fs.appendFileSync(fx.nf, '2. done - b\n3. not done - moved to S3\n');
  assert.equal(done(fx).status, 0); assert.equal(outcome(fx.state), 'done');
  const miss = (notes, stage) => unstatedItems(BRIEF, notes, stage, ['S1', 'S2', 'S20']).map(it => it.n);
  assert.deepEqual([miss(STAGED, 'S1'), miss(STAGED, 'S2'), miss(STAGED, 'S3')], [[], [2, 3], [1, 2, 3]], 'S1 and S2 their own, S3 none');
  assert.deepEqual(miss(STAGED.replace('## S2', '## S20'), 'S2'), [1, 2, 3], 'S20 is not S2');
  assert.deepEqual(miss(STAGED + '## S2 (resumed)\nmore\n', 'S2'), [2, 3], 'a resumed S2 heading with no checklist: the S2 one before it');
});

test('a run of a stage no heading names: refused in words that say which heading; its own NOTES-<stage>.md states it too, and the count is that file\'s', () => {
  const fx = fixture({ notes: STAGED + '2. done - b\n3. done - c\n', stage: 'CI-51' }), r = done(fx);
  assert.equal(r.status, 5, r.stdout + r.stderr); assert.match(r.stdout, /items 1 \(Parser\), 2 \(Line\), 3 \(Cells\) have no stated line in \S+\/NOTES\.md\. There, under a heading that names CI-51, write `## Checklist` with one line per item: `N\. done - <evidence>`/);
  fs.writeFileSync(path.join(fx.root, 'NOTES-CI-51.md'), '# CI-51\n## Checklist\n1. done - a\n2. not done - no cause found\n3. not done - no cause found\n');
  assert.equal(done(fx).status, 0); assert.deepEqual(count(fx.state), { done: 1, total: 3, not_done: 2, not_stated: 0 });
});

test('stopped and handoff are written whatever is missing', () => {
  const st = fixture({ notes: '' }), r = done(st, '--outcome', 'stopped', '--why', 'the lock is S3');
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.doesNotMatch(r.stdout, /checklist/); assert.equal(outcome(st.state), 'stopped');
  const ho = fixture({ notes: '' });
  assert.equal(done(ho, '--outcome', 'handoff', '--handoff', 'half way\n\n## Read next\n- none').status, 0); assert.equal(outcome(ho.state), 'handoff');
});

test('no declared checklist, no brief: written as before; a declared checklist with no notes file holds every item', () => {
  for (const fx of [fixture({ brief: NO_LIST, notes: '' }), fixture({ brief: null }), fixture({ brief: NO_LIST, notes: null })]) {
    const r = done(fx);
    assert.equal(r.status, 0, r.stdout + r.stderr); assert.doesNotMatch(r.stdout, /checklist/); assert.equal(outcome(fx.state), 'done');
  }
  assert.deepEqual(unstatedItems(null, null), []); assert.deepEqual(unstatedItems(NO_LIST, TWO), []);
});

// lane-state S4a: the result keeps the count for every outcome (the run's end record takes it from there): the lane's one notes file
// goes on to the next stage, so an ended run's progress is never read from it again
const count = state => JSON.parse(fs.readFileSync(result(state), 'utf8')).stated;
test('the result carries the checklist count: done with every item stated, stopped with lines missing; no declared checklist = no key', () => {
  const fx = fixture({ notes: TWO + '3. not done - the cells moved to S3\n' });
  assert.equal(done(fx).status, 0);
  assert.deepEqual(count(fx.state), { done: 2, total: 3, not_done: 1, not_stated: 0 });
  const st = fixture(), r = done(st, '--outcome', 'stopped', '--why', 'x');
  assert.equal(r.status, 0, r.stdout + r.stderr);   // stopped is never refused by the gate, so the count may hold unstated items
  assert.equal(outcome(st.state), 'stopped'); assert.deepEqual(count(st.state), { done: 2, total: 3, not_done: 0, not_stated: 1 });
  const empty = fixture({ notes: '' });
  assert.equal(done(empty, '--outcome', 'stopped', '--why', 'x').status, 0); assert.deepEqual(count(empty.state), { done: 0, total: 3, not_done: 0, not_stated: 3 });
  const none = fixture({ brief: NO_LIST });
  assert.equal(done(none).status, 0); assert.equal(outcome(none.state), 'done');
  assert.equal('stated' in JSON.parse(fs.readFileSync(result(none.state), 'utf8')), false);
});

test('policy.dod.checklist is a setting: off | warn | refuse, recommended refuse', () => {
  const s = SETTINGS.find(x => x.key === 'policy.dod.checklist');
  assert.deepEqual(s.options, ['off', 'warn', 'refuse']); assert.equal(s.recommended, 'refuse');
});
