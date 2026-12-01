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
import { inlineAlts } from '../engine/lib/qsource.mjs';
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

test('rec add question: a question from the file and section of an open one on the lane exits 3 and names it; --new posts it', () => {
  const st = mkTmp('ask-opt-cli-'), d = mkTmp('ask-opt-plan-'), plan = path.join(d, 'PLAN.md');
  fs.writeFileSync(plan, '# P\n\n## Store\n\n- (a) SQLite\n- (b) flat files\n- (c) LMDB\n');
  const cli = (...args) => { const out = [], err = []; const c = main(['rec', 'add', 'question', ...args, '--state', st, '--as', 'checkin'], {}, x => out.push(x), x => err.push(x)); return { c, out: out.join('\n'), err: err.join('\n') }; };
  const a = cli('--lane', 'gen', '--title', 'Which store?', '--from-source', `${plan}#Store`);
  assert.equal(a.c, 0, a.err);
  const b = cli('--lane', 'gen', '--title', 'Store: which one?', '--from-source', `${plan}#Store`);
  assert.equal(b.c, 3); assert.match(b.err, new RegExp(`${a.out}\\b.*restates an open question: supersede that one, or --new`));
  const c = cli('--lane', 'gen', '--title', 'Store again', '--source', `${plan.replace(/\\/g, '/')}#Store`, '--option', 'a|x|', '--option', 'b|y|');
  assert.equal(c.c, 3, 'a --source naming the same file and section is the same question');
  assert.equal(cli('--lane', 'other', '--title', 'Which store?', '--from-source', `${plan}#Store`).c, 0, 'another lane is another question');
  assert.equal(cli('--lane', 'gen', '--title', 'Store: which one?', '--from-source', `${plan}#Store`, '--new').c, 0, '--new posts it anyway');
});
