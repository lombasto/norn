// asks-shape AS1 (RM-b-111): `norn done` reads the run's notes as the launcher will (laneout ownerAsks) and refuses a DONE whose question
// has two or more options and no pick - no (recommended) option and no "No recommendation: <why>" - with the question, the notes file
// and line, and the two forms: no result, its own exit code. stopped and handoff print the same words and write the result. The real
// CLI on an empty META_ROOT, as done-checklist.test.mjs. AS2: the gate judges exactly the asks the launcher posts (runasks.mjs runAsks):
// every Markdown file of the notes folder the run wrote, less the asks the lane has on record.
// reads: engine/bin/cmd/run.mjs, engine/lib/runasks.mjs, engine/lib/laneout.mjs, engine/lib/qsource.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';
import { record } from '../engine/lib/records.mjs';
import { postRunAsks } from '../engine/lib/runasks.mjs';

const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
const ASK = '# NOTES\n\nbuilt the shelf.\n\n## Owner-only questions\n\n1. Which wood for the new shelf frame?\n   - (a) oak, heavy\n   - (b) pine, light\n   - (c) birch ply\n';

/** a state with run RUN-1 of lane x (its record started now; no brief, no worktree: no checklist, no branch check), its NOTES and the
 *  other files of its notes folder (files { name: text }; old: names written before the run started) */
function fixture(notes, files = {}, old = []) {
  const root = mkTmp('meta-done-asks-'), state = path.join(root, 'state'), dir = path.join(root, 'notes', 'x'), nf = path.join(dir, 'NOTES.md');
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true }); fs.mkdirSync(dir, { recursive: true });
  for (const [n, t] of Object.entries({ 'NOTES.md': notes, ...files })) { fs.writeFileSync(path.join(dir, n), t); if (old.includes(n)) fs.utimesSync(path.join(dir, n), new Date(Date.now() - 7200e3), new Date(Date.now() - 7200e3)); }
  const run = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'x', notes: nf } }, { views: false }).id;
  assert.equal(run, 'RUN-1');
  fs.writeFileSync(path.join(state, 'runs', 'RUN-1.spec.json'), JSON.stringify({ run: 'RUN-1', lane: 'x', notes: nf }));
  return { root, state, nf, dir };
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

// AS2 (RM-b-111): the gate reads every file the launcher reads and skips what it skips
const PLAN = '# PLAN\n\nthe shelf plan.\n\n## Questions for the owner\n\n1. Which finish should the doors get?\n   - (a) oil\n   - (b) wax\n   - (c) paint\n';
const QUIET = '# NOTES\n\nbuilt the shelf.\n';
test('AS2 (a) the notes ask nothing, a PLAN.md the run wrote asks three options with no mark: refused, exit 7, the line names PLAN.md and its line', () => {
  const fx = fixture(QUIET, { 'PLAN.md': PLAN }), r = done(fx);
  assert.equal(r.status, 7, r.stdout + r.stderr);
  assert.match(r.stdout, /RUN-1 DONE refused: question "Which finish should the doors get\?" \(PLAN\.md line 7\) has 3 options and no recommended one\./);
  assert.equal(written(fx.state), false);
});
test('AS2 (b) the same PLAN.md with (recommended) on one option: DONE passes', () => {
  const fx = fixture(QUIET, { 'PLAN.md': PLAN.replace('(b) wax', '(b) wax (recommended)') }), r = done(fx);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.ok(written(fx.state));
});
test('AS2 (c) a shared notes file: an unmarked question the lane has on record and a new marked one pass; not on record, refused', () => {
  const notes = ASK + '2. Which screws hold the back panel?\n   - (a) brass (recommended)\n   - (b) steel\n';
  const fx = fixture(notes);
  record(fx.state, { kind: 'question', ev: 'create', by: 'checkin', data: { lane: 'x', title: 'x: Which wood for the new shelf frame?', blocks: [] } }, { views: false });
  const r = done(fx);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.ok(written(fx.state));
  const fresh = fixture(notes), r2 = done(fresh);
  assert.equal(r2.status, 7, r2.stdout + r2.stderr);
  assert.match(r2.stdout, /RUN-1 DONE refused: question "Which wood for the new shelf frame\?" \(NOTES\.md line 7\) has 3 options and no recommended one\./);
  assert.doesNotMatch(r2.stdout, /screws/);
});
test('AS2 (d) a Markdown file of the notes folder the run did not write (older than its start, not NOTES) with an unmarked question: DONE passes', () => {
  const fx = fixture(QUIET, { 'PLAN.md': PLAN }, ['PLAN.md']), r = done(fx);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.ok(written(fx.state));
});
test('AS2 (e) the gate and a dry postRunAsks of the same folder name the same questions', () => {
  const fx = fixture(ASK, { 'PLAN.md': PLAN, 'OLD.md': PLAN.replace('finish', 'colour'), 'IDEAS.md': PLAN.replace('Which finish should the doors get?', 'How tall should the cabinet stand?') }, ['OLD.md']);
  record(fx.state, { kind: 'question', ev: 'create', by: 'checkin', data: { lane: 'x', title: 'x: How tall should the cabinet stand?', blocks: [] } }, { views: false });
  const r = done(fx), gate = [...r.stdout.matchAll(/question "([^"]+)"/g)].map(m => m[1]).sort();
  const posted = postRunAsks(fx.state, 'RUN-1', { dry: true }).map(p => p.title.replace(/^x: /, '')).sort();
  assert.equal(r.status, 7, r.stdout + r.stderr);
  assert.deepEqual(gate, posted);
  assert.deepEqual(gate, ['Which finish should the doors get?', 'Which wood for the new shelf frame?']);
});

// AS4 (RM-b-122): an ask with no options is no choice: the Inbox would draw a bare text box. Refused, naming the two ways out
const PLAIN = '# NOTES\n\nbuilt the shelf.\n\n## Questions for the owner\n\n1. Follow up: tighten the hinge screws after a week of use.\n';
const OUT = [/give it 2 to 4 options with \(recommended\) after the text of one/, /move it out of the questions section to `## Found while reading`/];
test('AS4 (a) a plain ask with no options: refused, exit 7, both ways out named; no result', () => {
  const fx = fixture(PLAIN), r = done(fx);
  assert.equal(r.status, 7, r.stdout + r.stderr);
  assert.match(r.stdout, /RUN-1 DONE refused: question "Follow up: tighten the hinge screws after a week of use" \(NOTES\.md line 7\) has no options\./);
  for (const w of OUT) assert.match(r.stdout, w);
  assert.equal(written(fx.state), false);
});
test('AS4 (b) the same notes, --outcome stopped: the words a warning, the result written', () => {
  const fx = fixture(PLAIN), r = done(fx, '--outcome', 'stopped', '--why', 'x');
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.ok(written(fx.state));
  assert.match(r.stdout, /RUN-1: question "Follow up: tighten the hinge screws after a week of use" \(NOTES\.md line 7\) has no options\./);
  for (const w of OUT) assert.match(r.stdout, w);
  assert.match(r.stdout, /\(the result is written\)/); assert.doesNotMatch(r.stdout, /refused/);
});
test('AS4 (c) the same text under `## Found while reading`: DONE passes', () => {
  const fx = fixture(PLAIN.replace('## Questions for the owner', '## Found while reading')), r = done(fx);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.ok(written(fx.state)); assert.doesNotMatch(r.stdout, /no options/);
});
