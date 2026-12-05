// doc-findings-view H5: the daily report's "Rule register" section ends with SloppaChoppa's recommendations - homes.mjs recommend over
// the kept instructions view (the data Docs > Rules is built from), so the report and the page read one function. No kept view: said
// "not measured"; a torn one: said so; the rest of the report is still written.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderDaily, homesNow } from '../engine/lib/slop/daily.mjs';
import { recommend, homesOfView } from '../engine/lib/slop/homes.mjs';
import { CLASSES, APART } from '../engine/lib/slop/classes.mjs';
import { insViewFile } from '../engine/lib/ctxitems.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const loc = { series: [], ref: 'main', head: 'abc1234def', totals: Object.fromEntries(CLASSES.map(c => [c, 1])), apart: Object.fromEntries(APART.map(c => [c, 0])), areas: {}, landings: [] };
const sw = { main: 'main', real: [], empty: [], unrelated: [], dead: [], at_risk: [], remote_merged: [] };
const REGISTER = { noCheck: 0, unchecked: [], noRow: [], rotten: [], noGuarantor: [], breaches: [] };
const ROOT = 'C:/r/CLAUDE.md', NOW = Date.parse('2026-12-05T12:00:00Z');
const V = { rows: [{ id: 'root', path: ROOT, load: 'session', exists: true, measures: { sections: [[1, 30, 1, 0], [8, 600, 9, 0]] } }], findings: [],
  rules: { folders: {}, rules: [{ id: 'D-stash', text: 'Never run `git stash` in a worktree.', home: { path: ROOT, line: 3, row: 'root' }, homes: [{ path: ROOT, line: 3, row: 'root' }], state: 'prose', repeats: 0,
    register: { on: false, guarantor: { kind: 'hook', ids: ['PH-no-stash'] } }, breaks: 0, would: 2 }] } };

test('Rule register section: the drift, then the recommendations of the kept view - the same findings recommend gives the page', () => {
  const state = mkTmp('meta-daily-homes-');
  fs.writeFileSync(insViewFile(state), JSON.stringify({ at: '2026-12-05T11:00:00Z', v: V }));
  const h = homesNow(state, NOW), page = recommend(homesOfView(V, { now: NOW }));
  assert.deepEqual(h.findings.map(a => [a.id, a.home]), page.findings.map(a => [a.id, a.home]), 'report and page: one function, one answer');
  assert.deepEqual(h.findings.map(a => a.home), ['note-on-demand', 'rule-guarantor']);
  const { markdown } = renderDaily(loc, sw, { day: '2026-12-05', register: REGISTER, homes: h });
  const sec = markdown.slice(markdown.indexOf('## Rule register'));
  assert.match(sec, /^## Rule register: rules with no check: 0[^]*### Recommendations: 2 \(the scan of 2026-12-05T11:00:00Z\)/);
  assert.match(sec, /- rule-guarantor: D-stash has no guarantor on and a watch would have stopped 2[^\n]*-> propose a hook on the command as its guarantor `r\/CLAUDE\.md:3`/);
  assert.match(sec, /- note-on-demand: a large \(600 tokens\) block[^\n]*`r\/CLAUDE\.md:8`/);
  assert.match(sec, /Rule tokens per run: every run \d+ \(1 rules\); nested 0 \(0 rules\); on demand 0 \(0 rules\)\./);
  assert.match(sec, /Not measured: guarantor-ready/, 'no watch numbers for PH-no-stash: said, not guessed');
});

test('no kept view: "not measured"; a torn one: said; no register section: no recommendations either', () => {
  const state = mkTmp('meta-daily-homes-');
  assert.equal(homesNow(state, NOW), null);
  assert.match(renderDaily(loc, sw, { day: '2026-12-05', register: REGISTER, homes: null }).markdown, /### Recommendations: not measured \(no kept instructions view/);
  fs.writeFileSync(insViewFile(state), '{ torn');
  const torn = homesNow(state, NOW);
  assert.match(torn.error, /^could not read the kept view: /);
  assert.match(renderDaily(loc, sw, { day: '2026-12-05', register: REGISTER, homes: torn }).markdown, /### Recommendations: could not read the kept view/);
  assert.doesNotMatch(renderDaily(loc, sw, { day: '2026-12-05' }).markdown, /Recommendations/);
});
