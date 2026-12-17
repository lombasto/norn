// ask-options (DIR-b-38, RM-b-84 S1): a run-end question carries the alternatives its plan names inline - "(a) ...; (b) ...; (c) ...
// I would take (c)" - as its options with the named one recommended, and a question that restates an open one is caught: `rec add
// question` says so and exits 3 unless --new, the run end skips an ask an open question already holds (same file, section, line).
// The fixture is the "Questions for the owner" section of a solve-shack planner run's PLAN.md (1 December 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownerAsks } from '../engine/lib/laneout.mjs';
import { inlineAlts, keyAlts } from '../engine/lib/qsource.mjs';
import { questionsFor, postRunAsks } from '../engine/lib/runasks.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const PLAN = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ask-options', 'PLAN.md'), 'utf8');
const REC = ['c', 'a', 'b', 'c', 'b', 'a', 'a', 'd', 'c', 'a'];
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 1, 9, 0, tick++));

test('ownerAsks: the ten inline-lettered questions carry their alternatives and the one "I would take" names', () => {
  const asks = ownerAsks(PLAN);
  assert.equal(asks.length, 10);
  asks.forEach((a, i) => {
    assert.equal(a.kind, 'ruling');
    assert.deepEqual(a.options.map(o => o.key), i === 2 || i === 8 ? ['a', 'b', 'c'] : ['a', 'b', 'c', 'd'], `question ${i + 1}`);
    for (const o of a.options) { assert.ok(o.text && !/^\(?[a-d]\)/.test(o.text), `question ${i + 1} ${o.key}: ${o.text}`); assert.doesNotMatch(o.text, /I would take|[;.]$/); }
    assert.deepEqual(a.options.filter(o => o.rec).map(o => o.key), [REC[i]], `question ${i + 1} recommends ${REC[i]}`);
  });
  const [q1, , q3, , , , q7, , q9] = asks;
  assert.equal(q1.words, 'NEQIT (RM-12)', 'the title is the question before its alternatives');
  assert.equal(q1.options[2].text, 'use it only in the run outlook (S1 already reads it as "iterations 13, 10, 15 against NEQIT 30")', 'a parenthesis inside an alternative is no key');
  assert.equal(q1.options[3].text, 'leave it in MCP only', 'the recommendation sentence is not part of the last alternative');
  assert.equal(q3.options[1].text, 'rely on calibration from an earlier run (it corrects it today)');
  assert.equal(q7.options[3].text, 'drop RM-17');
  assert.equal(q9.options[2].text, 'leave it (markers and texts are exact)');
});

test('inlineAlts: "a) ... b) ...", numbered keys, "Default: (b)" and "recommended: a"; no set, no options', () => {
  assert.deepEqual(inlineAlts('Which store? a) SQLite, b) flat files, or c) LMDB. Default: (b).'),
    { head: 'Which store?', alts: [{ key: 'a', text: 'SQLite' }, { key: 'b', text: 'flat files' }, { key: 'c', text: 'LMDB' }], rec: 'b' });
  assert.deepEqual(inlineAlts('Cap: (1) two runs; (2) four runs (the old cap); recommended: 2'),
    { head: 'Cap', alts: [{ key: '1', text: 'two runs' }, { key: '2', text: 'four runs (the old cap)' }], rec: '2' });
  assert.equal(inlineAlts('Should the page move? (S2) is the stage that does it.'), null, 'one key is no set');
  assert.equal(inlineAlts('Keep it (b) or not (a)?'), null, 'keys out of sequence are no set');
  assert.equal(inlineAlts('Which one: (a) this; (b) that').rec, null, 'no named one, no recommendation');
});

test('questionsFor: the run-end question data carries the options and the recommendation', () => {
  const d = mkTmp('ask-opt-');
  const r = { id: 'RUN-479', kind: 'run', created: '2026-12-01T08:00:00Z', data: { lane: 'roadmap-replan', notes: path.join(d, 'NOTES.md') }, history: [{ ev: 'end', ts: '2026-12-01T09:00:00Z' }], end: { outcome: 'done' } };
  const qs = questionsFor(r, {}, { dir: d, files: { 'PLAN.md': PLAN } });
  assert.equal(qs.length, 10);
  qs.forEach((q, i) => { assert.ok(q.options.length >= 3, q.title); assert.equal(q.recommend?.key, REC[i], q.title); assert.equal(q.recommend.from, 'source'); });
  assert.equal(qs[0].title, 'roadmap-replan: NEQIT (RM-12)');
  assert.equal(qs[0].origin.section, 'Questions for the owner'); assert.equal(qs[0].origin.line, 7);
});

test('the run end skips an ask an open question on the lane already holds (same file, section and line), whatever its title', () => {
  const st = mkTmp('ask-opt-st-'), d = mkTmp('ask-opt-notes-');
  fs.writeFileSync(path.join(d, 'PLAN.md'), PLAN);
  const run = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'roadmap-replan', agent: 'planner', notes: path.join(d, 'NOTES.md') } }, { now, views: false }).id;
  const [first] = questionsFor(loadState(st).items[run], {}, { dir: d, files: { 'PLAN.md': PLAN } });
  record(st, { kind: 'question', ev: 'create', by: 'checkin', data: { ...first, title: 'Ruling: how is the iteration limit used?', ask: undefined } }, { now, views: false });
  const posted = postRunAsks(st, run, { files: { 'PLAN.md': PLAN }, dir: d, views: false });
  assert.equal(posted.length, 9, 'question 1 is open already');
  assert.ok(!posted.some(p => /NEQIT/.test(p.title)));
});

// ask-keys (DIR-b-40, RM-b-84 S1): a nested alternative that starts with its own key ("**B (I would take this):** ...", "A: ...",
// "A now, then B: ...") keeps it, cut from its text; "(I would take this)" marks the recommendation and is cut too; no key: a, b, c.
// The fixture is section 6 of a solve-shack planner run's view3d PLAN.md (1 December 2026); its five asks were posted as four.
const KPLAN = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ask-options', 'PLAN-keys.md'), 'utf8');
test('ownerAsks: nested alternatives keep the plan\'s own keys, and "(I would take this)" is the recommendation', () => {
  const asks = ownerAsks(KPLAN);
  assert.equal(asks.length, 5);
  const [q1, q2, q3, q4, q5] = asks;
  assert.deepEqual(q1.options.map(o => o.key), ['B', 'A', 'A now, then B', 'C']);
  assert.deepEqual(q1.options.map(o => o.text), ['a wgpu view beside VTK, quadratic residual after about 4 lanes, VTK gone after about 20.', 'the GLSL shader in the VTK view, about 3 lanes; wgpu later or never.',
    'the peaks this week, the move later, about 1 lane thrown away.', 'refine faces now, the renderer decided later.']);
  assert.deepEqual(q1.options.filter(o => o.rec).map(o => o.key), ['B']);
  for (const q of [q2, q3, q4, q5]) {
    assert.deepEqual(q.options.map(o => o.key), ['a', 'b', 'c'], q.words);
    assert.deepEqual(q.options.filter(o => o.rec).map(o => o.key), ['a'], q.words);
    for (const o of q.options) assert.doesNotMatch(o.text, /I would take|\*\*/, `${q.words} ${o.key}`);
  }
  assert.equal(q2.options[0].text, 'wgpu-py with our own WGSL.');
  assert.equal(q2.options[1].text, 'pygfx: more given, an unstable API, custom shaders through templates.', 'a word of five letters is no key');
});

test('keyAlts: own keys kept, a duplicate key suffixed, unkeyed ones a, b, c skipping used keys; several marks, no recommendation', () => {
  assert.deepEqual(keyAlts(['**B**: one', 'B: two', 'three (recommended)']).map(({ key, text, rec }) => [key, text, rec]), [['B', 'one', false], ["B'", 'two', false], ['a', 'three', true]]);
  assert.deepEqual(keyAlts(['A: x', 'y', 'z']).map(o => o.key), ['A', 'b', 'c'], 'a letter a key holds is no unkeyed key');
  assert.deepEqual(keyAlts(['x (my pick)', 'y (the default)']).map(o => o.rec), [false, false]);
  assert.equal(keyAlts(['Use the old: x', 'y'])[0].key, 'a', 'words of three letters are no key phrase');
});

test('postRunAsks: all five view3d asks are posted with their keys and recommendation (a lane-named title is no repeat)', () => {
  const st = mkTmp('ask-keys-st-'), d = mkTmp('ask-keys-notes-');
  fs.writeFileSync(path.join(d, 'PLAN.md'), KPLAN);
  const run = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'view3d-wgpu-plan', agent: 'planner', notes: path.join(d, 'NOTES.md') } }, { now, views: false }).id;
  const posted = postRunAsks(st, run, { files: { 'PLAN.md': KPLAN }, dir: d, views: false });
  assert.equal(posted.length, 5, posted.map(p => p.title).join(' | '));
  const qs = posted.map(p => loadState(st).items[p.id].data);
  assert.deepEqual(qs[0].options.map(o => o.key), ['B', 'A', 'A now, then B', 'C']);
  assert.deepEqual(qs.map(q => q.recommend?.key), ['B', 'a', 'a', 'a', 'a']);
  assert.ok(qs.every(q => q.recommend.from === 'source'));
});

test('rec add question: a question from the file and section of an open one on the lane exits 3 and names it; --new posts it', () => {
  const st = mkTmp('ask-opt-cli-'), d = mkTmp('ask-opt-plan-'), plan = path.join(d, 'PLAN.md');
  fs.writeFileSync(plan, '# P\n\n## Store\n\n- (a) SQLite (recommended)\n- (b) flat files\n- (c) LMDB\n');
  const cli = (...args) => { const out = [], err = []; const c = main(['rec', 'add', 'question', ...args, '--state', st, '--as', 'checkin'], {}, x => out.push(x), x => err.push(x)); return { c, out: out.join('\n'), err: err.join('\n') }; };
  const a = cli('--lane', 'gen', '--title', 'Which store?', '--from-source', `${plan}#Store`);
  assert.equal(a.c, 0, a.err);
  const b = cli('--lane', 'gen', '--title', 'Store: which one?', '--from-source', `${plan}#Store`);
  assert.equal(b.c, 3); assert.match(b.err, new RegExp(`${a.out}\\b.*restates an open question: supersede that one, or --new`));
  const c = cli('--lane', 'gen', '--title', 'Store again', '--source', `${plan.replace(/\\/g, '/')}#Store`, '--option', 'a|x|', '--option', 'b|y|', '--recommend', 'a|nearer');
  assert.equal(c.c, 3, 'a --source naming the same file and section is the same question');
  assert.equal(cli('--lane', 'other', '--title', 'Which store?', '--from-source', `${plan}#Store`).c, 0, 'another lane is another question');
  assert.equal(cli('--lane', 'gen', '--title', 'Store: which one?', '--from-source', `${plan}#Store`, '--new').c, 0, '--new posts it anyway');
});

// ask-options S3 (DIR-b-38, RM-b-84): a question written without letters still carries its choices - a plain yes / no question, or
// "X: Y (default) or Z?". The two fixtures are what a plan run wrote under "Open for the owner" (home a, RUN-a-2589, Q-a-137 / Q-a-138),
// posted with no options; the four lines that must gain none are from this repo's plans (notes/*/PLAN.md).
test('inlineAlts: a plain question reads as yes / no, "X: Y (default) or Z?" as its two alternatives; nothing else gains options', () => {
  assert.deepEqual(inlineAlts('1. Raise the live implementer row from 170/200/220 to the default 270/300/350? Recommended.'),
    { head: 'Raise the live implementer row from 170/200/220 to the default 270/300/350?', alts: [{ key: 'yes', text: 'yes' }, { key: 'no', text: 'no' }], rec: 'yes' });
  assert.deepEqual(inlineAlts('2. fable_after: 3 (default) or 0 (Fable never by escalation)?'),
    { head: 'fable_after', alts: [{ key: 'a', text: '3' }, { key: 'b', text: '0 (Fable never by escalation)' }], rec: 'a' });
  assert.equal(inlineAlts('Drop the old cap? Not recommended.').rec, 'no');
  assert.equal(inlineAlts('Drop the old cap? I would do this.').rec, 'yes');
  assert.deepEqual(inlineAlts('Drop the old cap?'), { head: 'Drop the old cap?', alts: [{ key: 'yes', text: 'yes' }, { key: 'no', text: 'no' }], rec: null }, 'no mark, no recommendation');
  assert.equal(inlineAlts('Cap: two (recommended) or four?').rec, 'a');
  assert.equal(inlineAlts('Drop the old cap.'), null, 'no question mark, no options');
  assert.equal(inlineAlts('Drop it? Or keep it?'), null, 'two questions are not one yes / no');
  assert.equal(inlineAlts('Cap: two (default), three or four?'), null, 'three alternatives');
  assert.equal(inlineAlts('Cap two (default) or four?'), null, 'no colon');
  // real lines that must not gain options
  assert.equal(inlineAlts('3. Inbox: keep the waiting card in the open list (no buttons) or move it to the resolved list? Default: keep it in the open list, not counted.'), null, 'answer-pending/PLAN.md:188');
  assert.equal(inlineAlts('4. Owner offline: skip or fail? Default: fail, with one retry inside the owner\'s own `download` wrapper (no engine change).'), null, 'no-net-install/PLAN.md:194');
  assert.equal(inlineAlts('Q5 (owner): ci.yml smoke job: three OS legs or macOS only?'), null, 'slop-pass/PLAN.md:1174: an " or " with no mark');
  assert.equal(inlineAlts('Q5. One item or two?'), null, 'ui-replan/PLAN.md:235');
});

test('ownerAsks: the two "Open for the owner" lines of RUN-a-2589 reach the Inbox with their choices and recommendation', () => {
  const asks = ownerAsks('# Plan\n\n## Open for the owner\n\n1. Raise the live implementer row from 170/200/220 to the default 270/300/350? Recommended.\n2. fable_after: 3 (default) or 0 (Fable never by escalation)?\n');
  assert.equal(asks.length, 2);
  assert.deepEqual(asks.map(a => a.options.map(o => [o.key, o.text, o.rec])), [[['yes', 'yes', true], ['no', 'no', false]], [['a', '3', true], ['b', '0 (Fable never by escalation)', false]]]);
});

test('S3: a question that asks for a thing gets no yes / no', () => {
  for (const l of ['Which cap do you want for the lane?', '3. What should the ceiling be?', 'How many runs may a lane hold?', 'The cap: which of the two rows applies?']) assert.equal(inlineAlts(l), null, l);
  assert.deepEqual(inlineAlts('Drop the unused overview route?').alts.map(a => a.key), ['yes', 'no']);
});

// asks-shape AS1 (RM-b-111): a question with options names the pick its asker would take, or says it has none. The parser reads the
// near forms workers wrote - a stop inside the mark, one or two words after "this", the mark inside the key's brackets - and never
// "not recommended"; "No recommendation: <why>" is the one way out, and the run end records it as recommend_none.
test('AS1 (a) keyAlts: "(I would take this.)" and "**(I would take this now.)**" mark their option, the mark cut', () => {
  assert.deepEqual(keyAlts(['the long road', 'the short road (I would take this.)']).map(o => [o.text, o.rec]), [['the long road', false], ['the short road', true]]);
  assert.deepEqual(keyAlts(['wait a week **(I would take this now.)**', 'go today']).map(o => [o.text, o.rec]), [['wait a week', true], ['go today', false]]);
});
test('AS1 (b) keyAlts: "Not recommended" and "I would not take this" are never the pick; a second option marked (recommended) is', () => {
  assert.deepEqual(keyAlts(['paint it blue. Not recommended.', 'paint it grey']).map(o => o.rec), [false, false]);
  assert.deepEqual(keyAlts(['paint it blue (I would not take this)', 'paint it grey']).map(o => o.rec), [false, false]);
  assert.deepEqual(keyAlts(['paint it blue, not recommended', 'paint it grey (recommended)']).map(o => [o.text, o.rec]), [['paint it blue, not recommended', false], ['paint it grey', true]]);
});
test('AS1 (c) keyAlts: "(a, recommended) <text>" gives key a, the text without the bracket, and the mark', () => {
  assert.deepEqual(keyAlts(['(a, recommended) one shelf', '(b) two shelves']).map(o => [o.key, o.text, o.rec]), [['a', 'one shelf', true], ['b', 'two shelves', false]]);
});
const NOREC = '# NOTES\n\n## Owner-only questions\n\n1. Which shelf holds the jars? No recommendation: both cost the same and only you know the room.\n   - (a) the top shelf\n   - (b) the bottom shelf\n';
test('AS1 (d) ownerAsks: a keyed list with "No recommendation: <why>" in its text gives no_rec and no marked option', () => {
  const [a] = ownerAsks(NOREC);
  assert.equal(a.no_rec, 'both cost the same and only you know the room');
  assert.deepEqual(a.options.map(o => [o.key, o.rec]), [['a', false], ['b', false]]);
  assert.equal(ownerAsks(NOREC.replace('(b) the bottom shelf', '(b) the bottom shelf (recommended)'))[0].no_rec, undefined, 'a mark and a no-pick line: two answers, both dropped');
});
test('AS1 (e) questionsFor: no_rec gives recommend_none and no recommend; a marked option gives recommend and no recommend_none', () => {
  const d = mkTmp('ask-norec-'), r = { id: 'RUN-7', kind: 'run', created: '2026-12-01T08:00:00Z', data: { lane: 'jars', notes: path.join(d, 'NOTES.md') }, history: [{ ev: 'end', ts: '2026-12-01T09:00:00Z' }], end: { outcome: 'done' } };
  const [n] = questionsFor(r, {}, { dir: d, files: { 'NOTES.md': NOREC } });
  assert.equal(n.recommend_none, 'both cost the same and only you know the room'); assert.equal(n.recommend, undefined);
  const [m] = questionsFor(r, {}, { dir: d, files: { 'NOTES.md': NOREC.replace(' No recommendation: both cost the same and only you know the room.', '').replace('the top shelf', 'the top shelf (recommended)') } });
  assert.equal(m.recommend?.key, 'a'); assert.equal(m.recommend_none, undefined);
});
test('AS1 (f) rec add question: two options need --recommend or --no-recommend (not both); --no-recommend writes recommend_none', () => {
  const st = mkTmp('ask-norec-cli-');
  const cli = (...args) => { const out = [], err = []; const c = main(['rec', 'add', 'question', '--lane', 'jars', ...args, '--state', st, '--as', 'checkin'], {}, x => out.push(x), x => err.push(x)); return { c, out: out.join('\n'), err: err.join('\n') }; };
  const two = ['--option', 'a|top|', '--option', 'b|bottom|'];
  const none = cli('--title', 'Which shelf?', ...two);
  assert.equal(none.c, 2, none.err); assert.match(none.err, /--recommend/); assert.match(none.err, /--no-recommend/);
  const nr = cli('--title', 'Which shelf now?', ...two, '--no-recommend', 'only you know the room');
  assert.equal(nr.c, 0, nr.err); assert.equal(loadState(st).items[nr.out].data.recommend_none, 'only you know the room');
  assert.equal(cli('--title', 'Which shelf then?', ...two, '--recommend', 'a|nearer', '--no-recommend', 'x').c, 2, 'both flags');
  assert.equal(cli('--title', 'One shelf?', '--option', 'a|top|').c, 0, 'one option: as before');
});

// asks-shape AS2 (RM-b-111): the forms the replay of 12 Dec showed unread - a mark on or in an inline alternative, keys written "a.",
// "A (pick):", a word key in backticks, the pick in the paragraph after the list - and the words that must stay no options
const recOf = s => s.alts.filter(o => o.key === s.rec).map(o => o.key);
test('AS2 (f) inline "(a) **Recommended**: text": three options, rec a, the mark cut from a\'s text', () => {
  const s = inlineAlts('**Q1. The look.** (a) **Recommended**: a dark ground. (b) The page\'s own theme. (c) A panel.');
  assert.deepEqual(s.alts.map(o => o.key), ['a', 'b', 'c']); assert.equal(s.rec, 'a');
  assert.match(s.alts[0].text, /^a dark ground/i);
});
test('AS2 (g) inline "(a, recommended) text": rec a', () => {
  const s = inlineAlts('**Q1 What it covers.** (a, recommended) the one folder. (b) Also the state folders. (c) Any folder of that name.');
  assert.deepEqual(s.alts.map(o => [o.key, o.text]), [['a', 'the one folder'], ['b', 'Also the state folders'], ['c', 'Any folder of that name']]); assert.equal(s.rec, 'a');
});
test('AS2 (h) inline keys "a. b. c.": three options, no rec; "(recommended)" after b\'s text: rec b', () => {
  const t = 'Which one does setup write? a. None; the owner writes the row (built). b. The first in the fixed order. c. Setup asks.', s = inlineAlts(t);
  assert.deepEqual(s.alts.map(o => [o.key, o.text]), [['a', 'None; the owner writes the row (built)'], ['b', 'The first in the fixed order'], ['c', 'Setup asks']]);
  assert.equal(s.rec, null); assert.ok(s.alts.every(o => !o.marked)); assert.equal(s.head, 'Which one does setup write?');
  const m = inlineAlts(t.replace('fixed order.', 'fixed order (recommended).'));
  assert.equal(m.rec, 'b'); assert.equal(m.alts[1].text, 'The first in the fixed order');
});
test('AS2 (i) running words with "a." are no options', () => {
  assert.equal(inlineAlts('Use e.g. a. b. as keys.'), null);
  assert.equal(inlineAlts('It is plan a. Then we go on. No b here.'), null);
});
test('AS2 (j) a list "- A (pick): text": rec A', () => {
  const [a] = ownerAsks('# NOTES\n\n## Questions for the owner\n\nHow should the report look?\n\n- A (pick): one diff per file.\n- B: one card per section.\n- C: a report only.\n');
  assert.deepEqual(a.options.map(o => [o.key, o.text, o.rec]), [['A', 'one diff per file.', true], ['B', 'one card per section.', false], ['C', 'a report only.', false]]);
});
test('AS2 (k) backtick keys and "I would take `core`" in the paragraph after the list: rec core; a key the list lacks: no rec', () => {
  const k = w => `# NOTES\n\n## Questions for the owner\n\nWhere does the rule go?\n\n- \`core\`: move the sentence.\n- \`txt\`: leave it.\n- \`none\`: drop it.\n\nI would take \`${w}\`, because every worker reads it.\n`;
  const [a] = ownerAsks(k('core'));
  assert.deepEqual(a.options.map(o => o.key), ['core', 'txt', 'none']);
  assert.deepEqual(a.options.filter(o => o.rec).map(o => o.key), ['core']);
  const [b] = ownerAsks(k('docs'));
  assert.deepEqual(b.options.map(o => o.key), ['core', 'txt', 'none']); assert.ok(b.options.every(o => !o.rec));
  const [c] = ownerAsks(k('txt').replace('Where does the rule go?', '### Q1. Where does the rule go?'));
  assert.deepEqual(c.options.filter(o => o.rec).map(o => o.key), ['txt'], 'under a sub-heading too');
});
test('AS2 (l) two marks inline: no rec, both options marked', () => {
  const s = inlineAlts('(a) Recommended: x. (b) y (recommended).');
  assert.equal(s.rec, null); assert.deepEqual(s.alts.map(o => [o.key, o.text, !!o.marked]), [['a', 'x', true], ['b', 'y', true]]);
  assert.deepEqual(recOf(s), []);
});
test('AS2 (m) a pick in running words only is not guessed: no rec', () => {
  const s = inlineAlts('I would rename the view and put the lists above. (a) Rename. (b) Keep the name.');
  assert.deepEqual(s.alts.map(o => o.key), ['a', 'b']); assert.equal(s.rec, null);
});

// asks-shape AS3 (RM-b-111): every door that posts a question with two or more options needs its pick - recommend, or no recommendation
// with its why - owner_only included; the stopped-run question names its pick at the source; two more reads of the notes parser
const mcpCall = async (s, args) => { const { handle, context } = await import('../engine/lib/mcp.mjs');
  const ctx = context({ state: s, project: null, profile: 'checkin', client: 'test', env: {}, cli: () => 0, approvalMs: 60000, pollMs: 10, notifyFn: () => {} });
  return (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'norn_question_add', arguments: { lane: 'jars', ...args } } }, ctx)).result; };
const TWO = [{ key: 'a', text: 'top' }, { key: 'b', text: 'bottom' }];
test('AS3 (a) norn_question_add: two options and no pick refused, naming the form; recommend or recommend_none accepted', async () => {
  const s = mkTmp('ask-pick-mcp-');
  const none = await mcpCall(s, { title: 'Which shelf?', options: TWO });
  assert.equal(none.isError, true); assert.match(none.content[0].text, /recommend: \{ key, why \}/); assert.match(none.content[0].text, /recommend_none/);
  const rec = await mcpCall(s, { title: 'Which shelf now?', options: TWO, recommend: { key: 'a', why: 'nearer' } });
  assert.ok(!rec.isError, rec.content[0].text);
  const nr = await mcpCall(s, { title: 'Which shelf then?', options: TWO, recommend_none: 'only you know the room' });
  assert.ok(!nr.isError, nr.content[0].text); assert.equal(loadState(s).items[nr.structuredContent.id].data.recommend_none, 'only you know the room');
  assert.equal((await mcpCall(s, { title: 'Both?', options: TWO, recommend: { key: 'a', why: 'x' }, recommend_none: 'y' })).isError, true, 'both');
  assert.ok(!(await mcpCall(s, { title: 'One shelf?', options: [TWO[0]] })).isError, 'one option: as before');
});
test('AS3 (b) owner_only is no exemption: MCP and CLI refuse it without a pick, take it with one', async () => {
  const s = mkTmp('ask-pick-oo-');
  assert.equal((await mcpCall(s, { title: 'Which look?', options: TWO, owner_only: true })).isError, true);
  assert.ok(!(await mcpCall(s, { title: 'Which look now?', options: TWO, owner_only: true, recommend: { key: 'b', why: 'calm' } })).isError);
  const cli = (...args) => { const out = [], err = []; const c = main(['rec', 'add', 'question', '--lane', 'jars', ...args, '--state', s, '--as', 'checkin'], {}, x => out.push(x), x => err.push(x)); return { c, err: err.join('\n') }; };
  const two = ['--option', 'a|top|', '--option', 'b|bottom|', '--owner-only'];
  const r = cli('--title', 'Which door?', ...two);
  assert.equal(r.c, 2, r.err); assert.match(r.err, /--recommend "key\|why"/); assert.match(r.err, /--no-recommend "<why>"/);
  assert.equal(cli('--title', 'Which door now?', ...two, '--recommend', 'a|nearer').c, 0);
});
test('AS3 (c) the stopped-run question names its pick: the run\'s own words, else no recommendation with the engine\'s why', () => {
  const d = mkTmp('ask-stop-'), r = why => ({ id: 'RUN-8', kind: 'run', created: '2026-12-01T08:00:00Z', data: { lane: 'jars', notes: path.join(d, 'NOTES.md') }, history: [{ ev: 'end', ts: '2026-12-01T09:00:00Z' }], end: { outcome: 'stopped', why } });
  const q = (notes, why) => questionsFor(r(why), {}, { dir: d, files: { 'NOTES.md': notes } }).find(x => x.ask.kind === 'stopped');
  const plain = q('# NOTES\n\n## STOPPED\n\nThe shelf does not fit the wall.\n', 'the shelf does not fit');
  assert.equal(plain.recommend, undefined); assert.match(plain.recommend_none, /\S/);
  assert.deepEqual(q('# NOTES\n\n## STOPPED\n\nThe shelf does not fit. I would take `resume`, with a smaller shelf.\n', 'x').recommend, { key: 'resume', why: 'the run names it', from: 'source' });
  assert.equal(q('# NOTES\n\n## STOPPED\n\nThe shelf does not fit.\n', 'nothing left to do: I recommend `accept`').recommend.key, 'accept', 'end.why names it');
});
const NESTED = w => `# NOTES\n\n## Questions for the owner\n\n1. **Where should the copy live?**\n   - \`core\`: move it.\n   - \`txt\`: leave it.\n   - \`none\`: drop it.\n\n   I would take \`${w}\`, because every worker reads it.\n`;
test('AS3 (d) the paragraph after a nested option list is the question\'s prose, its pick read; not glued to the last option', () => {
  const [a] = ownerAsks(NESTED('core'));
  assert.deepEqual(a.options.map(o => [o.key, o.text, o.rec]), [['core', 'move it.', true], ['txt', 'leave it.', false], ['none', 'drop it.', false]]);
  const [b] = ownerAsks(NESTED('docs'));
  assert.deepEqual(b.options.map(o => [o.key, o.text, o.rec]), [['core', 'move it.', false], ['txt', 'leave it.', false], ['none', 'drop it.', false]]);
  const [c] = ownerAsks(NESTED('core').replace('   - `none`: drop it.\n', '   - `none`: drop it,\n     all of it.\n'));
  assert.equal(c.options[2].text, 'drop it, all of it.', 'a continuation line stays part of its option');
});
test('AS3 (e) the article "a" is no key; "(a)", "a.", "a,", "A" and "b because" still are', () => {
  for (const t of ['I recommend a short trial first.', 'Recommended: a table in the repo.']) {
    assert.equal(ownerAsks(`# NOTES\n\n## Questions for the owner\n\nWhich way?\n\n- (a) wait\n- (b) go\n- (c) ask\n\n${t}\n`)[0].options.filter(o => o.rec).length, 0, t);
    assert.equal(inlineAlts(`Which way? (a) wait. (b) go. (c) ask. ${t}`).rec, null, t);
  }
  for (const [t, k] of [['Recommended: (a)', 'a'], ['Recommended: a.', 'a'], ['I would take a, because it is cheaper', 'a'], ['I would take A', 'a'], ['I would take b because it is cheaper', 'b']])
    assert.equal(inlineAlts(`Which way? (a) wait. (b) go. (c) ask. ${t}`).rec, k, t);
});
test('AS4 (d) a stopped run\'s plain ask is posted as it is: no options, ask.run and ask.kind ruling (unshaped: the controller shapes it)', () => {
  const d = mkTmp('ask-plain-'), r = { id: 'RUN-9', kind: 'run', created: '2026-12-01T08:00:00Z', data: { lane: 'jars', notes: path.join(d, 'NOTES.md') }, history: [{ ev: 'end', ts: '2026-12-01T09:00:00Z' }], end: { outcome: 'stopped', why: 'the wood ran out' } };
  const q = questionsFor(r, {}, { dir: d, files: { 'NOTES.md': '# NOTES\n\n## Questions for the owner\n\n1. Reminder: the hinge screws want tightening after a week.\n\n## STOPPED\n\nThe wood ran out.\n' } }).find(x => x.ask.kind === 'ruling');
  assert.deepEqual(q.options, []); assert.deepEqual(q.ask, { run: 'RUN-9', kind: 'ruling' }); assert.equal(q.recommend, undefined);
});
