// lane-outputs: a lane's notes folder as its output (laneout.mjs) - the files listed and grouped with the run that wrote each, the
// path guard (no ../ escape), the owner summary taken verbatim, every owner ask a NOTES / plan text makes (one fixture per heading
// form), the CLI's background cut-off line; runasks.mjs posts the asks as Inbox questions at a run's end whatever its exit (no
// duplicates), the tick's sweep, and an answered ruling written into its stage brief. The lane's state is tests/lane-state.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { groupOf, groupOutputs, walkOutputs, writerOf, ownerSummary, findingsOf, ownerAsks, cutoffOf, lanePrs, stageWhere, notesDirOf, laneRuns, laneAsks } from '../engine/lib/laneout.mjs';
import { laneIndex } from '../engine/lib/laneindex.mjs';
import { postRunAsks, sweepAsks, applyRulings, askedAlready } from '../engine/lib/runasks.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { laneDetail, fileViewer } from '../engine/dash/pages/lanes.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const NOTES = `# audit / plan (RUN-1)

Design run.

## Summary for the owner

1. The **Lanes** page hides what a lane wrote.
2. | a | b |
   |---|---|

## Open for the owner

- S1: where the outputs list lives. Default: the lane's details. Alternative: a Docs sub-view.
- Whether to keep the old chip (recommended: drop it).

## DONE
`;

// ---------- the files ----------
test('groupOf: images anywhere, brief-*.md at the top = stage briefs, other top-level .md = the report, the rest data', () => {
  assert.equal(groupOf('AUDIT.md'), 'report'); assert.equal(groupOf('NOTES.md'), 'report'); assert.equal(groupOf('MERGE-NOTES.md'), 'report');
  assert.equal(groupOf('brief-S1.md'), 'briefs'); assert.equal(groupOf('brief-worker-gil.md'), 'briefs');
  assert.equal(groupOf('shots/home-phone.png'), 'images'); assert.equal(groupOf('a.JPG'), 'images');
  assert.equal(groupOf('data/raw.json'), 'data'); assert.equal(groupOf('walk.json'), 'data'); assert.equal(groupOf('data/notes.md'), 'data');
});

test('walkOutputs + groupOutputs: every file with size, time and the run whose window holds its time; groups in order, the plan before NOTES', async () => {
  const dir = path.join(mkTmp('laneout-'), 'notes', 'audit');
  for (const [f, t] of [['NOTES.md', 'n'], ['AUDIT.md', 'plan'], ['brief-S2.md', 'b2'], ['brief-S1.md', 'b1'], ['shots/a.png', 'png'], ['data/raw.csv', '1,2']]) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t);
  }
  const old = new Date('2026-11-01T10:30:00Z');
  fs.utimesSync(path.join(dir, 'shots/a.png'), old, old);
  const { files, cut } = await walkOutputs(dir);
  assert.equal(files.length, 6); assert.equal(cut, null, 'every file is listed');
  assert.equal(files.find(f => f.rel === 'data/raw.csv').size, 3);
  const runs = [{ kind: 'run', id: 'RUN-1', created: '2026-11-01T10:00:00Z', history: [{ ev: 'end', ts: '2026-11-01T11:00:00Z' }] }, { kind: 'run', id: 'RUN-2', created: new Date(Date.now() - 60e3).toISOString(), history: [] }];
  const g = groupOutputs(files, runs);
  assert.deepEqual(g.map(x => x.group), ['report', 'briefs', 'images', 'data']);
  assert.deepEqual(g[0].files.map(f => f.rel), ['AUDIT.md', 'NOTES.md']);
  assert.deepEqual(g[1].files.map(f => f.rel), ['brief-S1.md', 'brief-S2.md']);
  assert.equal(g[2].files[0].run, 'RUN-1', 'written in RUN-1\'s window');
  assert.equal(g[0].files[0].run, 'RUN-2', 'written now: the running RUN-2');
  assert.equal(writerOf('2026-10-01T00:00:00Z', runs), null, 'before any run');
  assert.deepEqual(await walkOutputs(path.join(dir, 'missing')), { files: [], cut: null });
});

// a list of 400 files read as the whole of a folder that holds 3,980, and 54 of the 170 at its top, the notes among them, were not in it (23 December)
test('walkOutputs: a folder\'s own files before those of its sub-folders, and a list that leaves files out says so', async () => {
  const fake = tree => { const at = d => d.split(/[\\/]/).slice(2).reduce((x, k) => x[k], tree);
    return { readdir: async d => Object.entries(at(d)).map(([name, v]) => ({ name, isDirectory: () => v !== 1, isFile: () => v === 1 })), stat: async () => ({ size: 1, mtimeMs: 0 }) }; };
  const n = k => Object.fromEntries(Array.from({ length: k }, (_, i) => [`f${i}.csv`, 1])), walk = async tree => { const { files, cut } = await walkOutputs('/n', { fsp: fake(tree) }); return [files.length, files.slice(0, 2).map(f => f.rel), cut]; };
  const says = 'Not every file is listed: the list stops at 400 files and 2 folders down.', top = { 'NOTES.md': 1, 'PLAN.md': 1 };
  assert.deepEqual(await walk({ data: n(399), ...top }), [400, ['NOTES.md', 'PLAN.md'], says]);
  assert.deepEqual(await walk({ data: n(398), ...top }), [400, ['NOTES.md', 'PLAN.md'], null], 'exactly 400');
  assert.deepEqual(await walk({ a: { b: { c: { 'deep.txt': 1 }, 'b.txt': 1 } }, 'NOTES.md': 1 }), [2, ['NOTES.md', 'a/b/b.txt'], says]);
  assert.deepEqual(await walk({ a: { b: { c: {} } }, 'NOTES.md': 1 }), [1, ['NOTES.md'], null], 'an empty folder holds no file');
});

test('notesDirOf: the newest run\'s NOTES folder, else <state>/notes/<lane>', () => {
  const items = { 'RUN-3': { id: 'RUN-3', kind: 'run', data: { lane: 'a', notes: '/x/notes/a-S2/NOTES.md' } }, 'RUN-9': { id: 'RUN-9', kind: 'run', data: { lane: 'a', notes: '/x/notes/a/NOTES.md' } } };
  assert.equal(notesDirOf('/s', 'a', items), path.resolve('/x/notes/a'));
  assert.equal(notesDirOf('/s', 'b', items), path.resolve('/s/notes/b'));
});

// a resolve run writes its conflict notes to <state>/resolve/, beside every other lane's: an opened lane listed 58 of them as its own outputs (23 December)
test('notesDirOf: a landing run\'s notes are not the lane\'s - the folder of its newest other run, else <state>/notes/<lane>', () => {
  const r = (id, lane, stage, notes) => [id, { id, kind: 'run', data: { lane, stage, notes } }];
  const items = Object.fromEntries([r('RUN-3', 'a', 'S2', '/s/notes/a/NOTES.md'), r('RUN-9', 'a', 'resolve', '/s/resolve/DLV-4-ab12-cd34-NOTES.md'), r('RUN-10', 'a', 'MERGE', '/s/merges/a.md'), r('RUN-11', 'b', 'resolve', '/s/resolve/DLV-5-ab12-ef56-NOTES.md')]);
  assert.deepEqual(['a', 'b'].map(l => notesDirOf('/s', l, items)), [path.resolve('/s/notes/a'), path.resolve('/s/notes/b')]);
});

test('writerOf: a queue entry wrote nothing - the run whose window holds the file, else none', () => {
  const end = ts => [{ ev: 'end', ts }], q = (id, state) => ({ kind: 'run', id, state, created: '2026-12-21T11:00:00Z', history: [] });
  const runs = [{ kind: 'run', id: 'RUN-1993', state: 'exited', created: '2026-12-21T10:50:00Z', history: end('2026-12-21T11:30:00Z') }, q('RUN-1997', 'filled'), q('RUN-1998', 'withdrawn'), q('RUN-1999', 'queued')];
  assert.equal(writerOf('2026-12-21T11:23:00Z', runs), 'RUN-1993', 'its window holds the file: an entry has no end, so its own never closed');
  assert.equal(writerOf('2026-12-21T18:00:00Z', runs), null, 'after the last run: no run wrote it');
});

// ---------- the summary ----------
test('ownerSummary: the LAST "Summary for the owner" / "For the owner" section, verbatim (markdown kept); never "Open for the owner"', () => {
  const s = ownerSummary(NOTES);
  assert.equal(s.heading, 'Summary for the owner');
  assert.equal(s.text, '1. The **Lanes** page hides what a lane wrote.\n2. | a | b |\n   |---|---|');
  assert.equal(ownerSummary('# x\n## For the owner, in ten lines\n- one\n## Next\n').text, '- one');
  assert.equal(ownerSummary('# x\n## Summary for the owner\nold\n## RUN 2\n### Summary for the owner (10 lines)\nnew\n').text, 'new', 'the newest run\'s');
  assert.equal(ownerSummary('# x\n## Open for the owner\n- a\n'), null);
});

// seven of eleven waiting lanes read "No 'Summary for the owner' in the lane's NOTES.md" beside a stage's NOTES-S4d.md that held one; an eighth showed NOTES.md's, five days old,
// under a line that called it the newest run's own (23 December)
test('findingsOf: the summary of the newest notes file of the lane that holds one, with the file, its time and the run that wrote it', async () => {
  const at = h => `2026-12-16T${h}:30:00.000Z`, sum = t => `# x\n## For the owner\n${t}\n`, texts = { 'NOTES.md': sum('old'), 'NOTES-S2.md': sum('newer'), 'NOTES-S3.md': '# nothing for the owner\n', 'PLAN.md': sum('a plan'), 'data/NOTES.md': sum('data') };
  const files = [['NOTES.md', '10'], ['NOTES-S2.md', '12'], ['NOTES-S3.md', '14'], ['PLAN.md', '15'], ['data/NOTES.md', '16']].map(([rel, h]) => ({ rel, path: `/n/${rel}`, size: 1, mtime: at(h) })), read = async p => texts[p.slice(3)] ?? null;
  const run = (id, h) => ({ kind: 'run', id, state: 'exited', created: `2026-12-16T${h}:00:00Z`, history: [{ ev: 'end', ts: `2026-12-16T${h}:50:00Z` }] }), f = await findingsOf(files, [run('RUN-7', '10'), run('RUN-8', '12'), run('RUN-9', '14')], read);
  assert.deepEqual([f.text, f.file, f.at, f.run], ['newer', 'NOTES-S2.md', at('12'), 'RUN-8']);
  assert.equal(await findingsOf(files.slice(2), [], read), null, 'no notes file of the lane holds one');
});

// ---------- the asks: one fixture per heading form ----------
const asks = t => ownerAsks(t).map(a => ({ kind: a.kind, words: a.words, default: a.default, briefs: a.briefs, options: a.options?.map(o => `${o.key}${o.rec ? '*' : ''}`) }));
test('an "Open for the owner" section: each item one ask, its default and alternatives, its stage', () => {
  const xs = ownerAsks(NOTES);
  assert.equal(xs.length, 2);
  assert.deepEqual([xs[0].words, xs[0].default, xs[0].alts, xs[0].stage], ['S1: where the outputs list lives', "the lane's details", ['a Docs sub-view'], 'S1']);
  assert.equal(xs[1].default, 'drop it');
});
test('"Decisions for you", "your rulings", "owner to decide", "Questions for the owner" headings; a section with no list = one ask', () => {
  assert.deepEqual(asks('# n\n## Decisions for you\n\n- Run the calibration or not.\n- Keep the headline as is? Default: yes.\n').map(a => [a.words, a.default ?? null]), [['Run the calibration or not', null], ['Keep the headline as is?', 'yes']]);
  assert.equal(asks('# n\n## Your rulings\n1. Pick the order of the briefs\n').length, 1);
  assert.deepEqual(asks('# n\n## Owner to decide\nWhether the cache is kept across restarts.\n').map(a => a.words), ['Whether the cache is kept across restarts']);
  assert.equal(asks('# n\n## Questions for the owner\n- a thing to pick\n').length, 1);
  assert.deepEqual(asks('# n\n### Classify (code, then owner rulings)\n- keep in W\n- move to B\n'), [], 'an aside naming rulings is no ask');
  assert.deepEqual(asks('# n\n## Owner rulings (binding)\n- Read OWNER-RULINGS.md first\n## Owner ruling (Q-12)\nS1: x\n'), [], 'rulings already given');
});
test('a STOPPED heading is an ask while it is the last outcome heading; a later DONE answers it', () => {
  const stopped = '# worker-gil\n## Tests\n- ok\n## STOPPED: step 3 measured as a regression; reverted, owner to decide\nkeep it reverted or try a smaller read?\n';
  assert.deepEqual(asks(stopped).map(a => a.kind), ['stopped']);
  assert.match(ownerAsks(stopped)[0].text, /^step 3 measured as a regression; reverted, owner to decide keep it reverted/);
  assert.deepEqual(asks(stopped + '## RUN (finish)\n- DEC-28: dropped\n## DONE\n'), []);
});
test('a "not queued" brief list: a lead-in line, a list item and a heading', () => {
  assert.deepEqual(asks('# p\n## Summary for the owner\n8. Ranked briefs, not queued: `brief-a.md`, `brief-b.md`.\n').map(a => [a.kind, a.briefs]), [['not-queued', ['brief-a.md', 'brief-b.md']]]);
  assert.deepEqual(asks('# p\n## Not queued\n- brief-x.md: the fast path\n- brief-y.md\n').map(a => a.briefs), [['brief-x.md', 'brief-y.md']]);
});
test('a lead-in line before a list ("Owner rulings the briefs wait on (each brief has a default):") and Q-blocks with keyed alternatives', () => {
  const plan = '# UI audit\n## 9. Stages\nOwner rulings the briefs wait on (each brief has a default):\n1. S1: where the landed list lives. Default: a Landed card. Alternative: the Done filter.\n2. **[look]** S3: card subtitles. Default: body font.\n\nMore prose.\n';
  assert.deepEqual(asks(plan).map(a => [a.words, a.default]), [['S1: where the landed list lives', 'a Landed card'], ['[look] S3: card subtitles', 'body font']]);
  const qs = '# tg: owner rulings\n\nEach ruling below.\n\nQ1. **What does a MERGE run test?**\n   - (a) **changed** tests plus smoke. Recommended.\n   - (b) full suite.\n\nQ2. **Where does the suite run?**\n   - (a) nightly\n   - (b) **GitHub Actions** (recommended)\n';
  assert.deepEqual(asks(qs).map(a => [a.words, a.options]), [['What does a MERGE run test?', ['a*', 'b']], ['Where does the suite run?', ['a', 'b*']]]);
});
// a spec's "Open for the owner" with one sub-heading per ask (Sappers Q-23): one ask per sub-heading, its list = its options
const SUBHEADS = '# p3 S2\n## 12. Open for the owner\nOne heading each. The recommendation is what the plan builds unless the owner rules otherwise.\n### Q1. How many slots on the bar, and how many off it?\n- **9 on the bar, 3 off it (recommended).** Fits the phone width.\n- 10 on the bar, 2 off it.\n- 12 on the bar.\n- 8 on the bar, 4 off it.\n\nThe bar is the bottom strip.\n### Q2. Does the off-bar list sort by use?\n- Yes, by use.\n- No, fixed order.\n## 13. Tests\n- none\n';
test('an ask section with sub-headings: one ask per sub-heading, its list items its options; a fenced block is no structure', () => {
  const xs = ownerAsks(SUBHEADS);
  assert.deepEqual(xs.map(a => [a.words, a.options?.length]), [['How many slots on the bar, and how many off it?', 4], ['Does the off-bar list sort by use?', 2]]);
  assert.equal(xs[0].options[0].rec, true); assert.equal(xs[0].section, '12. Open for the owner'); assert.equal(xs[0].line, 4);
  assert.match(xs[0].text, /The bar is the bottom strip/);
  assert.deepEqual(ownerAsks('# plan\n## Fault 6\nThe shape:\n\n```\n## 12. Open for the owner\nOne heading each.\n### Q1. How many slots?\n- 9 (recommended)\n```\n\nCause: x.\n'), [], 'a quoted section in a code block');
});

test('cutoffOf: the CLI\'s "Background tasks still running ... stopping them" line -> the task names', () => {
  assert.deepEqual(cutoffOf('start RUN-296\nBackground tasks still running 10m after the last turn (subagent "Measure test time from run logs"); stopping them. Set X=0 to wait.\nexit=0'), ['Measure test time from run logs']);
  assert.deepEqual(cutoffOf('Background tasks still running 10m after the last turn (subagent "A", shell "B"); stopping them.'), ['A', 'B']);
  assert.equal(cutoffOf('exit=0'), null);
});

test('stageWhere + lanePrs: a stage queued / built / merged / on the roadmap / dropped; every PR of the lane, newest first, and what is on main with no PR on record', () => {
  const items = { 'RUN-5': { id: 'RUN-5', kind: 'run', state: 'queued', data: { lane: 'a' }, history: [] }, 'RUN-6': { id: 'RUN-6', kind: 'run', state: 'exited', end: { outcome: 'done' }, data: { lane: 'a-s2' }, history: [{ ev: 'end', ts: 'x' }] } };
  const R = { items: { 'RM-40': { id: 'RM-40', horizon: 'next' } } };
  assert.equal(stageWhere({ key: 'S1', state: 'queue', ref: 'RUN-5' }, { items }).where, 'queued as RUN-5');
  assert.equal(stageWhere({ key: 'S2', state: 'launched', ref: 'RUN-6' }, { items }).where, 'built (RUN-6)');
  assert.equal(stageWhere({ key: 'S2', state: 'launched', ref: 'RUN-6' }, { items, work: () => ({ where: 'landed' }) }).where, 'merged (RUN-6)');
  assert.equal(stageWhere({ key: 'S2', state: 'launched', ref: 'RUN-6' }, { items, work: () => ({ where: 'dlv' }) }).where, 'built (RUN-6)', 'its merge is still to come');
  // 22 December: a stage names its queue entry, which the fill ends as "filled" and starts under a new id: 21 of 64 stages read "RUN-n ended null" with their
  // work on main. Followed to the run it became, a stopped run's landed work reads merged too, and an entry taken out of the queue says so
  const run = (id, state, more = {}) => ({ id, kind: 'run', state, data: { lane: 'a' }, history: more.end ? [{ ev: 'end', ts: 'x' }] : [], ...more });
  const q = { 'RUN-1': run('RUN-1', 'filled', { fill: { next: 'RUN-2' } }), 'RUN-2': run('RUN-2', 'exited', { end: { outcome: 'handoff' }, resume: { next: 'RUN-3' } }), 'RUN-3': run('RUN-3', 'exited', { end: { outcome: 'stopped' } }), 'RUN-4': run('RUN-4', 'withdrawn') };
  const of = (ref, place) => stageWhere({ key: 'S1', state: 'queue', ref }, { items: q, work: r => (r.id === 'RUN-3' ? { where: place } : null) }).where;
  assert.deepEqual([of('RUN-1', 'landed'), of('RUN-1', 'review'), of('RUN-1', 'off'), of('RUN-4')], ['merged (RUN-3)', 'on main, not reviewed yet (RUN-3)', 'RUN-3 ended stopped', 'withdrawn (RUN-4)']);
  // 23 December: two plans' S1 read "merged" by the name of a run that only looked again and made no commit: the lane rule names the run that made them (made_by). A probe's only run landed
  // nothing, and one stopped before it made a commit is not done
  const at = { 'RUN-6': ['S1', 'done', { where: 'landed', made_by: 'RUN-5' }], 'RUN-7': ['S0', 'done', { where: 'none' }], 'RUN-8': ['S2', 'stopped', { where: 'none' }] }, looked = Object.fromEntries(Object.entries(at).map(([id, [stage, outcome]]) => [id, run(id, 'exited', { data: { lane: 'a', stage }, end: { outcome } })]));
  assert.deepEqual(['RUN-6', 'RUN-7', 'RUN-8'].map(ref => stageWhere({ key: at[ref][0], state: 'launched', ref }, { items: looked, work: r => at[r.id][2] }).where), ['merged (RUN-5)', 'done, no commit (RUN-7)', 'RUN-8 ended stopped']);
  assert.equal(stageWhere({ key: 'S3', state: 'later', ref: 'RM-40' }, { R }).where, 'on the roadmap as RM-40, horizon next');
  assert.equal(stageWhere({ key: 'S4', state: 'drop' }).where, 'dropped');
  const rows = [{ id: 'DLV-1', lane: 'a', branch: 'norn/a', state: 'merged', prs: [{ number: 12, state: 'merged', merged_at: 't' }, { number: 9, state: 'closed' }] }, { id: 'DLV-2', lane: 'a', branch: 'norn/ci-fix', state: 'done', prs: [{ number: 14, url: 'u', state: 'open' }] }, { id: 'DLV-3', lane: 'b', prs: [{ number: 1 }] }];
  assert.deepEqual(lanePrs(rows, 'a').map(p => [p.number, p.state, p.dlv]), [[14, 'open', 'DLV-2'], [12, 'merged', 'DLV-1'], [9, 'closed', 'DLV-1']]);
  // the work of 37 archived lanes is on main with no PR on record: git found it there, and no event names the PR that brought it
  assert.deepEqual(lanePrs(['merged', 'installed', 'reverted', 'done'].map((state, i) => ({ id: `DLV-${4 + i}`, lane: 'c', branch: 'norn/c', state, prs: [] })), 'c'), ['DLV-4', 'DLV-5'].map(dlv => ({ on_main: true, dlv, branch: 'norn/c' })));
  // 23 December, cache-warm: "#553 merged" and beside it "DLV-b-199 on main, no pull request on record", which #553 had landed: the tick latched that merge from git, and the branch scan knows its PR
  const got = { id: 'DLV-9', lane: 'd', branch: 'norn/d', state: 'merged', run: 'RUN-9', merged_at: '2026-12-06T03:02:37Z', prs: [] }, unknown = { on_main: true, dlv: 'DLV-9', branch: 'norn/d' };
  const scan = (pr, on_main = 'yes') => ({ 'RUN-9': { own: 4, on_main, took: on_main === 'yes' ? { sha: '7ecb520d', at: '2026-12-06T03:01:50.000Z', pr } : null } });
  assert.deepEqual(lanePrs([got], 'd', scan(553)), [{ number: 553, url: null, state: 'merged', merged_at: '2026-12-06T03:01:50.000Z', dlv: 'DLV-9', branch: 'norn/d' }], 'the PR and its merge, as the scan has them');
  assert.deepEqual([lanePrs([got], 'd', scan(null)), lanePrs([got], 'd', scan(553, 'no')), lanePrs([got], 'd')], [[unknown], [unknown], [unknown]], 'no source knows it');
  assert.deepEqual(lanePrs([got, { ...got, id: 'DLV-8', run: 'RUN-8', prs: [{ number: 553, url: 'u', state: 'merged' }] }], 'd', scan(553)).map(p => [p.number, p.dlv]), [[553, 'DLV-8']], 'a PR that another deliverable of the lane names is listed once');
  assert.equal(lanePrs([got, { ...got, id: 'DLV-8' }], 'd', scan(553)).length, 1, 'and so is one that took two of them, neither naming it');
  assert.deepEqual(lanePrs([got], 'd', scan(null, 'none')), [], 'its run made no commit: nothing of it went to main');
});

// ---------- the asks reach the Inbox ----------
function laneState({ notes = NOTES, outcome = 'done', end = true } = {}) {
  const root = mkTmp('runasks-'), state = path.join(root, 'state'), dir = path.join(state, 'notes', 'audit');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'brief-S1.md'), '# audit / S1: outputs list\n');
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'audit', stage: 'plan', agent: 'planner', brief: path.join(state, 'b.md'), notes: path.join(dir, 'NOTES.md') } });
  fs.writeFileSync(path.join(dir, 'NOTES.md'), notes);
  if (end) record(state, { kind: 'run', ev: 'end', id: 'RUN-1', by: 'launcher', data: { exit: 0, outcome } });
  return { root, state, dir };
}
const qs = state => Object.values(loadState(state).items).filter(i => i.kind === 'question');

test('postRunAsks: one question per ask (the default recommended, the notes as origin, the stage brief named); a second post adds none', () => {
  const { state, dir } = laneState();
  const posted = postRunAsks(state, 'RUN-1');
  assert.deepEqual(posted.map(p => p.title), ['audit: S1: where the outputs list lives', 'audit: Whether to keep the old chip (recommended: drop it)']);
  const [q1, q2] = qs(state);
  assert.equal(q1.by, 'launcher');
  assert.deepEqual(q1.data.options.map(o => [o.key, o.text]), [['default', "the lane's details"], ['alt1', 'a Docs sub-view']]);
  assert.equal(q1.data.recommend.key, 'default'); assert.equal(q1.data.recommend.from, 'source');
  assert.deepEqual(q1.data.origin, { file: path.join(dir, 'NOTES.md').replace(/\\/g, '/'), section: 'Open for the owner', line: 13 });
  assert.equal(q1.data.brief, path.join(dir, 'brief-S1.md').replace(/\\/g, '/'));
  assert.equal(q2.data.brief, undefined);
  assert.deepEqual(postRunAsks(state, 'RUN-1'), [], 'no duplicates');
});
test('postRunAsks: a spec with one sub-heading per ask posts one question per sub-heading, with its options', () => {
  const { state } = laneState({ notes: SUBHEADS });
  assert.equal(postRunAsks(state, 'RUN-1').length, 2);
  assert.deepEqual(qs(state).map(q => q.data.options.length), [4, 2]);
});

test('the asks reach the Inbox whatever the exit: no-result, STOPPED, a lost run swept by the tick; a hand-posted ask is not asked twice', () => {
  const nr = laneState({ outcome: 'no-result' });
  assert.equal(postRunAsks(nr.state, 'RUN-1').length, 2);
  const st = laneState({ notes: '# gil\n## STOPPED: step 3 regressed; reverted, owner to decide\n', outcome: 'stopped' });
  assert.deepEqual(postRunAsks(st.state, 'RUN-1').map(p => p.title), ['audit: stopped - step 3 regressed; reverted, owner to decide']);
  const lost = laneState({ end: false });
  assert.deepEqual(sweepAsks(lost.state), [], 'the first sweep starts the clock');
  record(lost.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'Ruling 1 (S1): where does the outputs list live?', lane: 'audit', options: [], blocks: [] } });
  record(lost.state, { kind: 'run', ev: 'lost', id: 'RUN-1', by: 'launcher', data: { why: 'stale heartbeat' } });
  const swept = sweepAsks(lost.state);
  assert.deepEqual(swept.map(x => [x.run, x.posted.map(p => p.title)]), [['RUN-1', ['audit: Whether to keep the old chip (recommended: drop it)']]]);
  assert.deepEqual(sweepAsks(lost.state), [], 'each run once');
  assert.equal(askedAlready(['Q3 tests: per-run test budget and what happens past it'], 'tg: The per-run test budget, and what happens past it', 'tg'), true);
  assert.equal(askedAlready(['Q3 tests: per-run test budget'], 'tg: Where does the suite run?', 'tg'), false);
});

test('a "not queued" list asks which brief to queue (only the briefs no run took)', () => {
  const { state, dir } = laneState({ notes: '# p\n## Summary for the owner\n8. Ranked briefs, not queued: `brief-fast.md`, `brief-S1.md`, `brief-gone.md`.\n' });
  fs.writeFileSync(path.join(dir, 'brief-fast.md'), '# fast\n');
  record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'audit-s1', stage: 'S1', brief: path.join(dir, 'brief-S1.md') } });
  postRunAsks(state, 'RUN-1');
  const [q] = qs(state);
  assert.deepEqual(q.data.options.map(o => o.text), ['Queue brief-fast.md (ranked first)', 'Queue none of them now']);
  assert.deepEqual(laneAsks(loadState(state).items, 'audit').map(a => [a.id, a.open, a.ask]), [[q.id, true, true]]);
});

test('applyRulings: an answered ask that names a stage brief is written into the brief once', () => {
  const { state, dir } = laneState();
  postRunAsks(state, 'RUN-1');
  const q = qs(state)[0];
  record(state, { kind: 'question', ev: 'answer', id: q.id, by: 'owner', data: { choice: 'alt1', text: 'Rule: (alt1)', via: 'dashboard' } });
  assert.deepEqual(applyRulings(state), [{ q: q.id, brief: path.join(dir, 'brief-S1.md').replace(/\\/g, '/') }]);
  const b = fs.readFileSync(path.join(dir, 'brief-S1.md'), 'utf8');
  assert.match(b, new RegExp(`## Owner ruling \\(${q.id}\\)\naudit: S1: where the outputs list lives\n\n\\(alt1\\) a Docs sub-view\n`));
  assert.deepEqual(applyRulings(state), [], 'once');
  assert.deepEqual(ownerAsks(b), [], 'the written ruling is no new ask');
});

// ---------- the dashboard's parts ----------
test('laneDetail: Findings verbatim first, the follow-up, the grouped Outputs; fileViewer per kind', () => {
  const d = { project: 'p', lane: 'audit', dir: '/s/notes/audit', findings: { ...ownerSummary(NOTES), file: 'NOTES-S1.md', at: '2026-11-19T09:00:00Z', run: 'RUN-1' }, status_line: 'last line', cutoff: ['Measure'],
    plan: { run: 'RUN-1', title: 'Decide: audit plan', open: 1, stages: [{ key: 'S1', title: 'outputs', where: 'on the roadmap as RM-40, horizon next', by: 'dashboard', at: '2026-11-19T10:00:00Z' }] },
    asks: [{ id: 'Q-3', title: 'audit: S1', open: false, state: 'answered', answer: { choice: 'default', text: 'details', by: 'owner', at: '2026-11-19T11:00:00Z' } }],
    prs: [{ number: 12, url: 'https://github.com/o/r/pull/12', state: 'merged', merged_at: '2026-11-19T12:00:00Z', dlv: 'DLV-1', branch: 'norn/audit' }],
    outputs: [{ group: 'report', label: 'Report', files: [{ rel: 'AUDIT.md', path: '/s/notes/audit/AUDIT.md', size: 2048, mtime: '2026-11-19T09:00:00Z', run: 'RUN-1' }] }], written: [] };
  const h = laneDetail(d, { project: 'p', now: Date.parse('2026-11-19T13:00:00Z') });
  assert.ok(h.indexOf('id="lane-findings"') < h.indexOf('id="lane-outputs"'));
  assert.match(h, /<strong>Lanes<\/strong>/);
  // lane-state S2a: the subject run's own last summary line and the work its CLI cut off sit under the Findings heading
  assert.match(h, /<h4>Findings<\/h4><div class="lane-status small mute" title="the run's own last summary line"><span class="prose pinline">last line<\/span><\/div><div class="lane-cut small"><span class="chip warn">background work cut off: Measure<\/span><\/div>/);
  assert.match(h, /<\/span><\/div><p class="small mute">NOTES-S1\.md · [^·<]+ · RUN-1<\/p><div class="lane-find">/, 'whose findings they are, and of when');
  assert.match(laneDetail({ ...d, findings: null }), /<p class="small mute">No 'Summary for the owner' in the lane's notes\.<\/p>/);
  // ui-pass S4: the details sit in the open row under its story: what happens next is the row's own line, the rulings its Decided line,
  // the PRs its Landed line (tests/lanes-page.test.mjs S4) - none said a second time here
  assert.doesNotMatch(h, /Q-3|PR #12/);
  assert.match(h, /S1<\/b> outputs - on the roadmap as RM-40, horizon next/); assert.match(h, /picked by dashboard/);
  assert.match(h, /data-act="lane-file" data-path="\/s\/notes\/audit\/AUDIT.md">AUDIT.md<\/button> <span class="mute">2.0 KB · [^·]+ · RUN-1/);
  assert.match(laneDetail({ ...d, outputs_cut: 'Not every file is listed.' }), /<h4>Outputs [^\n]*?<\/h4><p class="small mute">Not every file is listed\.<\/p><h4>Report/);
  assert.match(fileViewer({ name: 'a.png', path: 'C:/s/a.png', image: true }, { project: 'p' }), /<img class="fileview-img" alt="a.png" src="\/api\/file\?project=p&amp;path=C%3A%2Fs%2Fa.png">/);
  assert.match(fileViewer({ name: 'A.md', path: '/s/A.md', text: '# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nx\n```\n' }), /<h1[^>]*>T<\/h1>[\s\S]*<table>[\s\S]*<code/);
  const src = fileViewer({ name: 'run.sh', path: '/s/run.sh', text: 'echo <a>\nexit', code: 'sh' });
  assert.match(src, /<td class="ln mute">1<\/td><td class="lt"><code>echo &lt;a&gt;<\/code>/); assert.match(src, /<td class="ln mute">2<\/td>/);
  assert.match(fileViewer({ path: '/x', error: 'Outside the allowed roots' }), /not shown/);
});

test('lanes-speed: laneRuns, laneAsks and notesDirOf give the same with one shared lane index as without (merge, helper, withdrawn run, no run)', () => {
  const end = (ts, outcome = 'done', summary = null) => ({ history: [{ ev: 'start', ts: '2026-11-01T10:00:00Z' }, { ev: 'end', ts }], end: { outcome, ...(summary ? { summary } : {}) } });
  const r = (id, lane, data, state = 'exited', x = end('2026-11-01T11:00:00Z')) => ({ id, kind: 'run', state, created: '2026-11-01T10:00:00Z', data: { kind: 'worker', lane, ...data }, ...(state === 'exited' ? x : { history: [] }) });
  const items = {
    'RUN-4': r('RUN-4', 'a', { stage: 'S1', notes: '/n/a/NOTES.md' }, 'exited', end('2026-11-01T11:00:00Z', 'done', 'S1 built')), 'RUN-11': r('RUN-11', 'a', { stage: 'MERGE', notes: '/n/a-m/NOTES.md' }),
    'RUN-12': r('RUN-12', 'a', { role: 'helper', notes: '/n/help/NOTES.md' }), 'RUN-6': r('RUN-6', 'b', { stage: 'S2' }, 'exited', end('2026-11-01T11:00:00Z', 'stopped')),
    'RUN-7': r('RUN-7', 'b', { stage: 'S3' }, 'withdrawn'), 'RUN-8': r('RUN-8', 'c', { stage: 'plan' }, 'running'),
    'Q-3': { id: 'Q-3', kind: 'question', state: 'open', data: { lane: 'b', title: 'pick', ask: { kind: 'not-queued', briefs: ['brief-x.md'] } }, history: [] },
    'Q-9': { id: 'Q-9', kind: 'question', state: 'answered', data: { lane: 'b', title: 'which', options: [{ key: 'k', text: 'K' }] }, history: [{ ev: 'answer', by: 'owner', ts: 't', data: { choice: 'k' } }] },
    'Q-5': { id: 'Q-5', kind: 'question', state: 'open', data: { lane: 'a', title: 'one' }, history: [] }, 'L:none': { id: 'L:none', kind: 'lane', state: 'idle', data: {} },
  };
  const ix = laneIndex(items);
  for (const n of ['a', 'b', 'c', 'none']) {
    assert.deepEqual(laneRuns(n, items, ix), laneRuns(n, items), n);
    assert.deepEqual(laneAsks(items, n, ix), laneAsks(items, n), n);
    assert.deepEqual(notesDirOf('/s', n, items, ix), notesDirOf('/s', n, items), n);
  }
  assert.deepEqual(laneRuns('a', items, ix).map(x => x.id), ['RUN-11', 'RUN-4'], 'helpers aside, newest first');
  assert.deepEqual(laneAsks(items, 'b', ix).map(q => q.id), ['Q-9', 'Q-3']);
});
