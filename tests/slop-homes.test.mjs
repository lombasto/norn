// doc-findings-view H5 (PLAN-HOMES s.5): SloppaChoppa recommends - engine/lib/slop/homes.mjs, pure. Each finding of s.5 from a fixture,
// each with places and a fix; a rule whose paths lie in two folders stays put; a hard stop never moves; "not measured" where no per-run
// record or watch number exists; the breaks join (refusals + stored slop checks onto the rule) and the daily report's lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend, joinBreaks, namedOf, folderOf, renderHomes, homesOfView, HOME_FINDINGS } from '../engine/lib/slop/homes.mjs';

const NOW = Date.parse('2026-12-05T12:00:00Z'), ago = d => new Date(NOW - d * 864e5).toISOString();
const ROOT = 'C:/r/CLAUDE.md', NEST = 'C:/r/engine/CLAUDE.md', NOTE = 'C:/r/docs/agents/build.md';
const ROWS = [{ id: 'root', path: ROOT, load: 'session', exists: true, measures: { sections: [[1, 50, 3, 0], [10, 520, 40, 0], [30, 80, 90, 1], [40, 60, 2, 0]] } },
  { id: 'nest', path: NEST, load: 'on-read', folder: 'engine/', exists: true, record: { loaded: 3, runs: 12 } },
  { id: 'note', path: NOTE, load: 'on-demand', kind: 'note', exists: true }];
const rule = (id, text, line, o = {}) => ({ id, text, home: { path: ROOT, line, row: 'root' }, homes: [{ path: ROOT, line, row: 'root' }], state: 'prose', repeats: 0, ...o });
const LIB = [rule('R-a', 'Never import `engine/lib/x.mjs` from `engine/lib/y.mjs`.', 3), rule('R-b', 'You must keep `engine/lib/z.mjs` pure.', 4), rule('R-c', 'Never call git from `engine/lib/w.mjs`.', 5)];
const RUNS = [{ run: 'RUN-1', files: ['engine/lib/x.mjs'], loaded: ['CLAUDE.md'] }, { run: 'RUN-2', files: ['engine/lib/y.mjs'], loaded: ['CLAUDE.md', 'engine/CLAUDE.md'] }, { run: 'RUN-3', files: ['tests/a.test.mjs'], loaded: ['CLAUDE.md'] }];
const keys = h => h.findings.map(a => a.home);
const of = (h, k) => h.findings.filter(a => a.home === k);

test('namedOf / folderOf: backticked paths, commands and code; the deepest common folder, empty for two top folders', () => {
  assert.deepEqual(namedOf('Never run `git stash`; keep `engine/lib/a.mjs` and `mkTmp`.'), { paths: ['engine/lib/a.mjs'], commands: ['git stash'], code: ['mkTmp'] });
  assert.equal(folderOf(['engine/lib/a.mjs', 'engine/lib/b/c.mjs']), 'engine/lib');
  assert.equal(folderOf(['engine/a.mjs', 'tests/b.mjs']), '', 'two folders: no one home');
});

test('rule-home-folder: a rule whose paths and breaking runs lie in one big folder with 3 such rules -> move it to F/CLAUDE.md, with K of N and tokens a day', () => {
  const rules = [{ ...LIB[0], broke: ['RUN-1'] }, LIB[1], LIB[2]];
  const h = recommend({ rules, rows: ROWS, folders: { 'engine/lib': 40 }, runs: RUNS, days: 30, now: NOW });
  const f = of(h, 'rule-home-folder');
  assert.deepEqual(f.map(a => a.rule), ['R-a', 'R-b', 'R-c']);
  assert.equal(f[0].fix.action, 'move it to engine/lib/CLAUDE.md');
  assert.match(f[0].why, /2 of 3 runs worked in engine\/lib: saves \d+ tokens a day/);
  assert.deepEqual(f[0].places, [{ file: ROOT, line: 3, note: 'rule' }]);
  assert.equal(of(recommend({ rules, rows: ROWS, folders: { 'engine/lib': 19 }, runs: RUNS, now: NOW }), 'rule-home-folder').length, 0, 'a folder under 20 files keeps no CLAUDE.md');
  assert.equal(of(recommend({ rules: rules.slice(0, 2), rows: ROWS, folders: { 'engine/lib': 40 }, runs: RUNS, now: NOW }), 'rule-home-folder').length, 0, 'two short rules are not enough');
  const outside = recommend({ rules: [{ ...LIB[0], broke: ['RUN-3'] }, LIB[1], LIB[2]], rows: ROWS, folders: { 'engine/lib': 40 }, runs: RUNS, now: NOW });
  assert.deepEqual(of(outside, 'rule-home-folder').map(a => a.rule), ['R-b', 'R-c'], 'a run that broke it outside the folder keeps it at the root');
});

test('a rule whose paths lie in two folders stays put; a hard stop never moves; a bare command keeps it at the root', () => {
  const two = rule('R-two', 'Never edit `engine/a.mjs` and `tests/b.mjs` together.', 6), hard = { ...LIB[0], hard: true }, cmd = rule('R-cmd', 'Never run `node --test engine/lib/` from `engine/lib/q.mjs`.', 7);
  const h = recommend({ rules: [two, hard, LIB[1], LIB[2], cmd], rows: ROWS, folders: { 'engine/lib': 40, engine: 90 }, runs: RUNS, now: NOW });
  const moved = of(h, 'rule-home-folder').map(a => a.rule);
  for (const id of ['R-two', 'R-a', 'R-cmd']) assert.ok(!moved.includes(id), `${id} stays where it is`);
});

test('note-on-demand: a large or cold block with no rule in a session file -> docs/agents/, one index line; a block holding a rule stays', () => {
  const h = recommend({ rules: [rule('R-x', 'Never do X.', 42)], rows: ROWS, now: NOW });
  const f = of(h, 'note-on-demand');
  assert.deepEqual(f.map(a => a.places[0]), [{ file: ROOT, line: 10, end: 29 }, { file: ROOT, line: 30, end: 39 }], 'the 520-token block and the cold one; not the small warm one, not the block with R-x');
  assert.match(f[0].why, /large \(520 tokens\)/);
  assert.match(f[0].fix.action, /docs\/agents\/<topic>\.md and leave one index line/);
});

test('the five home checks (instrchecks 24-28) are listed by their plan name, the same records; nested-not-delivered measured from the per-run record', () => {
  const chk = n => ({ id: `A-${n}`, check: n, key: `instr-c${n}`, why: `check ${n}`, places: [{ file: NOTE, line: 1 }], fix: { tier: 'card', action: 'do it', kind: 'drafts' } });
  const h = recommend({ rows: ROWS, checks: [24, 25, 26, 27, 28, 3].map(chk), now: NOW });
  assert.deepEqual(h.findings.filter(a => a.home !== 'note-on-demand').map(a => [a.id, a.home]), [['A-24', 'rule-in-note'], ['A-25', 'note-no-index'], ['A-26', 'note-imported'], ['A-27', 'nested-misplaced'], ['A-28', 'nested-not-delivered']]);
  const m = of(recommend({ rows: ROWS, runs: RUNS, now: NOW }), 'nested-not-delivered');
  assert.equal(m.length, 1);
  assert.match(m[0].why, /1 of 3 runs changed files in engine\/ without loading engine\/CLAUDE\.md \(RUN-1\)/);
  assert.equal(m[0].fix.action, 'name engine/CLAUDE.md in the briefs whose Scope is engine/');
});

test('rule-guarantor: no guarantor on and (a break, a would-have, said twice, a hard stop) -> propose one, its kind from the words', () => {
  const rs = [rule('R-br', 'Never run `git stash` in a worktree.', 2, { breaks: 2 }), rule('R-wd', 'Never edit `engine/hook-rs/src/main.rs` by hand.', 3, { would: 1 }),
    rule('R-said', 'Never call `spawnSync` in a test.', 4, { repeats: 2 }), rule('R-hard', 'Never lose the owner\'s data.', 5, { hard: true }),
    rule('R-on', 'Never push main.', 6, { breaks: 3, register: { on: true, guarantor: { kind: 'hook', ids: ['H-x'] } } }), rule('R-calm', 'Keep it short.', 7)];
  const f = of(recommend({ rules: rs, rows: ROWS, now: NOW }), 'rule-guarantor');
  assert.deepEqual(f.map(a => [a.rule, a.fix.action]), [['R-br', 'propose a hook on the command as its guarantor'], ['R-wd', 'propose a hook on the path as its guarantor'],
    ['R-said', 'propose a hook on the text a run writes as its guarantor'],['R-hard', 'propose a test (a lane brief) as its guarantor']]);
  assert.match(f[0].why, /broke 2 times in 30 days/);
});

test('guarantor-ready (off 14 days, a would-have, fixture green, replay in budget) and guarantor-noisy (on, half its findings waived); none measured: said so', () => {
  const g = (on, o) => ({ register: { on, guarantor: { kind: 'hook', ids: ['PH-x'] } }, ...o });
  const ready = rule('R-r', 'Never use git stash.', 2, g(false, { would: 2 })), noisy = rule('R-n', 'Never use git stash here.', 3, g(true, {}));
  const h = recommend({ rules: [ready], rows: ROWS, guarantors: { 'PH-x': { off_since: ago(15), fixture: 'green', replay: true } }, now: NOW });
  assert.deepEqual(of(h, 'guarantor-ready').map(a => a.fix.action), ['turn PH-x on']);
  assert.equal(of(recommend({ rules: [ready], rows: ROWS, guarantors: { 'PH-x': { off_since: ago(10), fixture: 'green', replay: true } }, now: NOW }), 'guarantor-ready').length, 0, '10 days is too early');
  assert.equal(of(recommend({ rules: [ready], rows: ROWS, guarantors: { 'PH-x': { off_since: ago(15), fixture: 'red', replay: true } }, now: NOW }), 'guarantor-ready').length, 0, 'a red fixture never');
  assert.deepEqual(of(recommend({ rules: [noisy], rows: ROWS, guarantors: { 'PH-x': { findings: 6, waived: 3 } }, now: NOW }), 'guarantor-noisy').map(a => a.fix.ways), [['Back to watch', 'Fix its data']]);
  assert.equal(of(recommend({ rules: [noisy], rows: ROWS, guarantors: { 'PH-x': { findings: 6, waived: 2 } }, now: NOW }), 'guarantor-noisy').length, 0);
  const none = recommend({ rules: [ready, noisy, ...LIB], rows: ROWS, folders: { 'engine/lib': 40 }, now: NOW });
  assert.deepEqual(none.unmeasured, ['rule-home-folder', 'nested-not-delivered', 'guarantor-ready', 'guarantor-noisy'], 'no per-run record, no watch numbers: not measured, no finding guessed');
  assert.ok(!keys(none).some(k => ['rule-home-folder', 'nested-not-delivered', 'guarantor-ready', 'guarantor-noisy'].includes(k)));
});

test('every finding names its s.5 kind, has places and a fix; costs per home: root every run, nested x its measured share, unmeasured null', () => {
  const nested = { ...rule('R-n', 'Never import `engine/lib/x.mjs`.', 2), home: { path: NEST, line: 2, row: 'nest' } }, demand = { ...rule('R-d', 'Never X.', 2), home: { path: NOTE, line: 2, row: 'note' } };
  const h = recommend({ rules: [LIB[0], nested, demand, { ...rule('R-hard', 'Never.', 9), hard: true }], rows: ROWS, runs: RUNS, now: NOW });
  for (const a of h.findings) { assert.ok(HOME_FINDINGS.includes(a.home), a.home); assert.ok(a.places.length && a.fix.action, a.home); }
  assert.deepEqual(h.costs['R-a'], { load: 'session', tokens: Math.ceil(LIB[0].text.length / 4), per_run: Math.ceil(LIB[0].text.length / 4) });
  assert.equal(h.costs['R-n'].per_run, Math.round(h.costs['R-n'].tokens * 3 / 12));
  assert.deepEqual(h.costs['R-d'], { load: 'on-demand', tokens: 2, per_run: null, per_day: null }, 'no reads per day: not measured');
  const L = renderHomes(h).join('\n');
  assert.match(L, /### Recommendations: \d+/);
  assert.match(L, /on demand not measured \(1 rules\)/);
  assert.match(renderHomes(null).join('\n'), /not measured/);
});

test('the breaks join: a hook rule\'s refusals (watch: would) and a slop rule\'s new findings (one per fingerprint, shadow: would; a check that could not run found nothing) in 30 days, the last run; no record: not measured', () => {
  const hook = rule('D-stash', 'Never use git stash.', 2, { register: { on: true, guarantor: { kind: 'hook', ids: ['PH-no-stash'] } } });
  const slop = rule('D-pop', 'Never call Popen bare.', 3, { register: { on: true, guarantor: { kind: 'slop', ids: ['K9'] } } });
  const prose = rule('R-p', 'Never be rude.', 4), test1 = rule('D-t', 'Keep it green.', 5, { register: { on: true, guarantor: { kind: 'test', ids: ['tests/a.test.mjs'] } } });
  const refusals = [{ at: ago(2), run: 'RUN-9', rule: 'PH-no-stash', why: 'x' }, { at: ago(1), run: 'RUN-10', rule: 'PH-no-stash', why: 'x' }, { at: ago(3), run: 'RUN-8', rule: 'PH-no-stash', watch: true }, { at: ago(40), run: 'RUN-1', rule: 'PH-no-stash' }];
  const checks = [{ at: ago(5), run: 'RUN-5', findings: [{ fp: 'a', rule: 'K9/popen', new: true }, { fp: 'b', rule: 'K9', shadow: true }, { fp: 'c', rule: 'K9', new: false }] }, { at: ago(4), run: 'RUN-6', findings: [{ fp: 'a', rule: 'K9' }, { fp: 'n', rule: 'K9', new: true, unrun: true, snippet: 'could-not-run' }] }];
  const [h, s, p, t] = joinBreaks([hook, slop, prose, test1], { refusals, checks, now: NOW });
  assert.deepEqual([h.breaks, h.would, h.last, h.broke], [2, 1, { run: 'RUN-10', at: ago(1) }, ['RUN-10', 'RUN-9']]);
  assert.deepEqual([s.breaks, s.would, s.last.run], [1, 1, 'RUN-5'], 'one finding per fingerprint, a shadow one would have');
  assert.ok(!('breaks' in p) && !('breaks' in t), 'a rule no record speaks for: not measured');
  assert.deepEqual(joinBreaks([hook], { now: NOW })[0].breaks, 0, 'a hook rule with no refusal broke 0 times (measured)');
  const at = (mode, records) => joinBreaks([{ ...hook, register: { ...hook.register, on: false, ids: [{ id: 'PH-no-stash', on: false, gone: false, ...mode }] } }], { now: NOW, ...records })[0].breaks;
  assert.deepEqual([at({}), at({ mode: 'watch' }), at({}, { refusals })], [undefined, 0, 2], 'off: it records nothing, so a 0 would be a guess; in watch it records; what it stopped before it was switched off stands');
});

test('homesOfView: the kept view -> the measurements (rules, rows, the scan findings, the ledger folders)', () => {
  const v = { rows: ROWS, findings: [{ check: 24 }], rules: { rules: LIB, folders: { 'engine/lib': 40 } } };
  assert.deepEqual(Object.keys(homesOfView(v, { runs: null })), ['rules', 'rows', 'checks', 'folders', 'runs']);
  assert.equal(homesOfView(v).folders['engine/lib'], 40);
});
