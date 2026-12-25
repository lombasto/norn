// DWARVES S2 (DWARVES.md 2.4): `norn runstats`' fold - one row per ended worker run (refusals, ask.run questions, reds and redo links
// counted per run), the group index against the crew (leave-one-out, the stratum fallback under 8 runs, a = 5, the Poisson range, the
// gates) and the runs that read "not recorded". Pure: records built in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runRows, runStats, groupStats, formatRunStats, statIndex, statWords, missingOf, prefixTable, STATS, RS, tokensOf, usdOf, ENDED } from '../engine/lib/runstats.mjs';
import { scopeOfLaunch } from '../engine/lib/runs.mjs';
import { executorInfo } from '../engine/lib/executors.mjs';
import { mergeRounds } from '../engine/lib/dlvmerge.mjs';

const T0 = Date.parse('2026-12-01T00:00:00Z');
const at = min => new Date(T0 + min * 60e3).toISOString();
const BS = { bytes: 2000, items: 3, scope_globs: 2, scope_files: 5, tests: true, sha: 'x' };
let n = 0;
/** an ended worker run: o.data / o.end merge over a S2-era start on Claude Code (brief_stats) that ended done after 30 min */
function run(o = {}) {
  const id = o.id ?? `RUN-b-${++n}`, start = o.start ?? n, end = { outcome: 'done', ...o.end };
  return { id, kind: 'run', project: o.project ?? 'p', state: o.state ?? 'exited', created: at(start), data: { kind: 'worker', executor: 'claude', lane: 'L', stage: 'S1', model: 'opus', effort: 'high', class: 'implementation', brief_stats: BS, ...o.data },
    end, history: [{ ev: 'start', ts: at(start) }, { ev: 'end', ts: at(start + 30) }, ...(o.history ?? [])], ...(o.landed ? { landed: { why: 'x' } } : {}) };
}
const stat = k => STATS.find(s => s.key === k);

test('rows: one per ended worker run with its facts; a check-in, a MERGE, a helper, a live run and one before --since are left out', () => {
  const r = run({ id: 'RUN-b-1', start: 10, data: { dwarf: 'D-1', dwarf_name: 'Brokk Ironhand', resume_of: 'RUN-b-0', resumes: 1 },
    end: { usage: { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 300, output_tokens: 70 }, cost_usd: 1.5, own_diff: { files: 2, added: 30, removed: 5 },
      slop: { block: 0, warn: 1, info: 2 }, ctx: { peak: 150000 } } });
  const skipped = [run({ data: { kind: 'checkin' } }), run({ data: { stage: 'MERGE' } }), run({ data: { role: 'helper' } }), run({ state: 'running' }), run({ start: -100 })];
  const rows = runRows({ runs: [r, ...skipped], merged: [{ project: 'p', run: 'RUN-b-1' }] }, { since: T0 });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { id: 'RUN-b-1', project: 'p', lane: 'L', stage: 'S1', dwarf: 'Brokk Ironhand', dwarf_id: 'D-1', at: at(10), role: 'implementer', agent_role: null, config: 'opus/high', model: 'opus', effort: 'high',
    class: 'implementation', brief_stats: BS, attempt: 'resume', outcome: 'done', landed: true, tokens: 400, usd: 1.5, own_diff: { files: 2, added: 30, removed: 5 },
    slop: { block: 0, warn: 1, info: 2 }, refusals: null, reds: null, redo_of: null, redo_by: [], questions: null, minutes: 30, ctx_peak: 150000 });
  assert.equal(runRows({ runs: [run({ state: 'killed' })] })[0].outcome, 'killed', 'a killed or lost run is ended, its state its outcome');
  assert.equal(runRows({ runs: [run({ data: { agent: 'norn-planner' } })] })[0].role, 'planner', 'a start with no agent_role: the role is derived (ctxRole)');
});

// one deliverable lives through a lane's stages and is merged once a stage: the pages that credited its first run only, its last only or none said 7 % landed for 95 % (22 December)
test('mergeRounds: a merge credits the runs of its own round, the round still open is not merged; a revert or a still-open ruling takes the last merge back', () => {
  const rounds = (...evs) => mergeRounds({ id: 'DLV-1', history: evs.map(([ev, data], i) => ({ ev, ts: at(i), data })) }).map(x => [x.id, x.runs.join(' '), x.merged_at]);
  const three = [['create', { run: 'RUN-1' }], ['merged', { how: 'pr', merged_at: at(90) }], ['done', { run: 'RUN-2' }], ['pr', { number: 6 }], ['done', { run: 'RUN-3' }], ['merged', { how: 'git' }], ['done', { run: 'RUN-4' }]];
  assert.deepEqual(rounds(...three), [['DLV-1#1', 'RUN-1', at(90)], ['DLV-1#2', 'RUN-2 RUN-3', at(5)], ['DLV-1#3', 'RUN-4', null]], 'GitHub\'s merge time, else the event\'s own');
  const back = [['create', { run: 'RUN-1' }], ['merged', {}], ['revert', { commit: 'c' }]];
  assert.deepEqual(rounds(...back), [['DLV-1#1', 'RUN-1', null]]);
  assert.deepEqual(rounds(...back, ['merged', {}]), [['DLV-1#1', 'RUN-1', at(3)]], 'merged again');
  assert.deepEqual(rounds(['create', { run: 'RUN-1' }], ['merged', {}], ['still_open', { how: 'ruling' }]), [['DLV-1#1', 'RUN-1', null]]);
  assert.deepEqual(rounds(['create', {}]), [], 'a branch no run made is no round of a run');
});

// PR #977 merged with STOP1 on 17 December once STOP1b had ended: no event names that merge, and the timeline said "STOP1, STOP1b merged as PR #978"; PR #977 had no row
test('mergeRounds: a PR GitHub merged once the next run had ended keeps the runs it took, and the next PR is credited with its own alone', () => {
  const url = n => `https://github.com/o/r/pull/${n}`, pr = n => ['pr', { number: n, url: url(n) }], merged = n => ['merged', { how: 'pr', pr: n, url: url(n), merged_at: at(90 + n) }];
  const rounds = (late, ...evs) => mergeRounds({ id: 'DLV-1', history: evs.map(([ev, data], i) => ({ seq: i + 1, ev, ts: at(i), data })) }, late).map(x => [x.id, x.runs.join(' '), x.pr, x.merged_at]);
  const two = [['create', { run: 'RUN-1', tip: 'a1' }], pr(7), ['done', { run: 'RUN-2', tip: 'b2' }]], late = { [url(7)]: { at: at(80), head: 'a1' } };
  assert.deepEqual(rounds(late, ...two, pr(8), merged(8)), [['DLV-1#1', 'RUN-1', 7, at(80)], ['DLV-1#2', 'RUN-2', 8, at(98)]]);
  assert.deepEqual(rounds(late, ...two), [['DLV-1#1', 'RUN-1', 7, at(80)], ['DLV-1#2', 'RUN-2', null, null]], 'and before PR #8 merges, RUN-1 has landed');
  assert.deepEqual(rounds({}, ...two, pr(8), merged(8)), [['DLV-1#1', 'RUN-1 RUN-2', 8, at(98)]], 'PR #7 closed without a merge: PR #8 took both');
  // PR #929 (15 December): F36 was pushed to the open PR of F35, and it merged at F36's tip
  assert.deepEqual(rounds({ [url(7)]: { at: at(80), head: 'b2' } }, ...two, ['done', { run: 'RUN-3', tip: 'c3' }], pr(8), merged(8)), [['DLV-1#1', 'RUN-1 RUN-2', 7, at(80)], ['DLV-1#2', 'RUN-3', 8, at(98)]], 'a run whose work was in the PR when it merged is that PR\'s');
  // the latch read the merge from git: its event names no PR, and no run overtook it. One merge, told once
  assert.deepEqual(rounds(late, ['create', { run: 'RUN-1' }], pr(7), ['merged', { how: 'git' }], ['done', { run: 'RUN-2' }]), [['DLV-1#1', 'RUN-1', null, at(2)], ['DLV-1#2', 'RUN-2', null, null]]);
});

test('rows: the role is the start\'s agent_role when it holds one; a start without it derives the role and counts as "not recorded"', () => {
  const rec = run({ data: { agent_role: 'runner', agent: 'norn-planner' } }), old = run({ data: { agent: 'norn-planner' } });
  const [a, b] = runRows({ runs: [rec, old] });
  assert.equal(a.role, 'runner', 'the recorded field wins over the agent name'); assert.equal(a.agent_role, 'runner');
  assert.equal(b.role, 'planner'); assert.equal(b.agent_role, null);
  assert.equal(missingOf([a, b]).agent_role, 1);
});

// nine builds on the CLI that the review row names were stamped "review" from that alone: the view compared them with the crew's reviews, not with its builds
test('rows: the class is the one that Spend reads: a stage that only its agent CLI made a review on the record is an implementation; no class on the record is not recorded', () => {
  const cls = data => runRows({ runs: [run({ data })] })[0].class, byCli = { class: 'review', class_basis: 'policy' };
  assert.equal(cls(byCli), 'implementation');
  assert.equal(cls({ ...byCli, class_basis: 'stage', stage: 'S3-REVIEW' }), 'review'); assert.equal(cls({ ...byCli, class_basis: 'given' }), 'review');
  assert.equal(cls({ class: undefined }), null);
});

test('rows: redo_by, reds, scope refusals (not watch ones) and ask.run questions are counted per run, per project', () => {
  const a = run({ id: 'RUN-b-1', start: 1, history: [{ ev: 'red', ts: at(50), data: { dlv: 'DLV-b-1', gate: 'g', sha: 'abc' } }, { ev: 'red', ts: at(60), data: {} }] });
  const b = run({ id: 'RUN-b-2', start: 2, data: { redo_of: 'RUN-b-1' } }), c = run({ id: 'RUN-b-3', start: 3, data: { redo_of: 'RUN-b-1' } });
  const other = run({ id: 'RUN-b-2', project: 'q', start: 2 });
  const refusals = [{ project: 'p', run: 'RUN-b-2', at: at(0) }, { project: 'p', run: 'RUN-b-2', at: at(5) }, { project: 'p', run: 'RUN-b-2', at: at(6), watch: true }, { project: 'q', run: 'RUN-b-2', at: at(0) }];
  const questions = [{ project: 'p', created: at(0), data: { ask: { run: 'RUN-b-3' } } }, { project: 'p', created: at(4), data: {} }];
  const rows = runRows({ runs: [a, b, c, other], refusals, questions });
  const row = (p, id) => rows.find(r => r.project === p && r.id === id);
  assert.deepEqual(row('p', 'RUN-b-1').redo_by, ['RUN-b-2', 'RUN-b-3']);
  assert.equal(row('p', 'RUN-b-1').reds, 2);
  assert.equal(row('p', 'RUN-b-2').redo_of, 'RUN-b-1');
  assert.equal(row('p', 'RUN-b-2').refusals, 2, 'a watch line is no refusal');
  assert.equal(row('q', 'RUN-b-2').refusals, 1, 'a RUN id of another project is its own run');
  assert.equal(row('p', 'RUN-b-3').questions, 1);
  assert.equal(row('p', 'RUN-b-2').questions, 1 - 1, 'started after the first ask.run question: 0, recorded');
});

// 24 December: 84 runs on an agent CLI that Norn's hook does not reach counted as 0 refusals, "2426 (1342-2426) better", and made the model most of the work runs on read "worse"
test('refusals: a run launched without the scope guard reads not recorded, never 0, and no other config is compared with it', () => {
  n = 0;
  const ten = (model, data) => Array.from({ length: 10 }, () => run({ data: { model, ...data } })), crew = [...ten('fable'), ...ten('opus')], grok = ten('gpt', { kind: 'cli', executor: 'grok' });
  const refusals = crew.flatMap(r => Array(3).fill({ project: 'p', run: r.id, at: at(0) }));
  assert.deepEqual(groupStats(runRows({ runs: [...crew, ...grok], refusals }), 'config').groups.map(g => [g.group, statWords(g.stats.scope)]), [['fable/high', '100 (81-131)'], ['gpt/high', 'not recorded'], ['opus/high', '100 (81-131)']]);
  // the launch decides it (runs.mjs scopeOfLaunch): the row says the same for every kind of executor
  for (const [executor, provider] of [['claude'], ['codex-sol'], ['agy'], ['fake'], ['grok', { type: 'cli' }], ['glm', { type: 'claude-compatible' }], ['gw', { type: 'openai-compatible' }]]) {
    const { kind, harness } = executorInfo(executor, provider), [row] = runRows({ runs: [run({ data: { kind, harness, executor } })], refusals });
    assert.equal(row.refusals, scopeOfLaunch({ executor, provider, state: 'x' }) ? 0 : null, executor);
  }
});

// a run starts before it asks: the one that asked a project's first two questions read "not recorded", and its dwarf's Q was two short (21 November)
test('refusals and questions: a run that has one on record counts with it, also when it started before the project\'s first', () => {
  const rows = runRows({ runs: [run({ id: 'RUN-b-1', start: 10 }), run({ id: 'RUN-b-2', start: 5 })], refusals: [{ project: 'p', run: 'RUN-b-1', at: at(12) }],
    questions: [14, 15].map(m => ({ project: 'p', created: at(m), data: { ask: { run: 'RUN-b-1' } } })) });
  assert.deepEqual(rows.map(r => [r.id, r.refusals, r.questions]), [['RUN-b-1', 1, 2], ['RUN-b-2', null, null]]);
  assert.equal(groupStats(rows, 'dwarf').groups[0].q, 2);
});

// only the landing check writes a red: 1,041 runs of two projects whose landing runs none counted as checked and clean, and every RED+ read "100 (0-100)" (24 December)
test('reds: a project with none on record measured none, so RED+ reads not recorded; from its first red on a run without one counts as 0', () => {
  n = 0;
  const red = { ev: 'red', ts: at(40), data: { dlv: 'DLV-b-1', gate: 'g', sha: 'abc' } }, ten = model => Array.from({ length: 10 }, () => run({ landed: true, data: { model } })), crew = [...ten('fable'), ...ten('opus')];
  assert.deepEqual(groupStats(runRows({ runs: crew }), 'config').groups.map(g => statWords(g.stats.red)), ['not recorded', 'not recorded']);
  assert.deepEqual(runRows({ runs: [run({ start: 1, history: [red] }), run({ start: 2 }), run({ start: 41 }), run({ start: 41, project: 'q' })] }).map(r => r.reds), [1, null, 0, null]);
});

test('not recorded: an old run (no brief_stats, before the first refusal / ask.run line / red) reads null, never 0, and a stat leaves it out', () => {
  const old = run({ id: 'RUN-b-1', start: 1, data: { brief_stats: undefined }, end: { usage: undefined } });
  const neu = run({ id: 'RUN-b-2', start: 100, history: [{ ev: 'red', ts: at(140), data: {} }], end: { own_diff: { files: 1, added: 10, removed: 0 }, slop: { block: 1, warn: 0, info: 0 } } });
  const rows = runRows({ runs: [old, neu], refusals: [{ project: 'p', run: 'RUN-b-2', at: at(50) }], questions: [{ project: 'p', created: at(50), data: { ask: { run: 'RUN-b-2' } } }] });
  const o = rows.find(r => r.id === 'RUN-b-1');
  for (const f of ['brief_stats', 'reds', 'refusals', 'questions', 'own_diff', 'slop', 'tokens']) assert.equal(o[f], null, f);
  assert.equal(o.redo_of, null);
  const m = missingOf(rows);
  assert.equal(m.brief_stats, 1); assert.equal(m.reds, 1); assert.equal(m.refusals, 1); assert.equal(m.own_diff, 1); assert.equal(m.usd, 2);
  const g = groupStats(rows, 'lane').groups[0];
  assert.equal(g.stats.err.runs, 1); assert.equal(g.stats.err.missing, 1, 'ERR+ counts the one run with slop and own_diff');
  assert.equal(g.stats.scope.runs, 1); assert.equal(g.stats.red.runs, 1); assert.equal(g.stats.done.runs, 2);
});

test('run-own-commits S3: a run row carries `own_diff`; an end record that holds only the old `diff` reads not recorded and ERR+ leaves the run out', () => {
  const old = run({ id: 'RUN-b-1', end: { diff: { files: 1211, added: 147570, removed: 100216 }, slop: { block: 1, warn: 0, info: 0 } } });
  const neu = run({ id: 'RUN-b-2', end: { own_diff: { files: 9, added: 431, removed: 17 }, slop: { block: 0, warn: 2, info: 0 } } });
  const rows = runRows({ runs: [old, neu] }), o = rows.find(r => r.id === 'RUN-b-1'), w = rows.find(r => r.id === 'RUN-b-2');
  assert.deepEqual(w.own_diff, { files: 9, added: 431, removed: 17 });
  assert.equal(o.own_diff, null, 'the old field is not read');
  assert.ok(!('diff' in w), 'no row field of the old name');
  assert.equal(missingOf(rows).own_diff, 1);
  const e = groupStats(rows, 'lane').groups[0].stats.err;
  assert.equal(e.runs, 1); assert.equal(e.missing, 1, 'ERR+ counts the one run with slop and own_diff');
});

// the hand example: dwarf A 10 runs, 8 done / 2 handoff; dwarf B 10 runs, 5 done / 5 handoff; one stratum
const pair = () => { n = 0; return [...Array.from({ length: 10 }, (_, i) => run({ data: { dwarf_name: 'A' }, end: { outcome: i < 8 ? 'done' : 'handoff' } })),
  ...Array.from({ length: 10 }, (_, i) => run({ data: { dwarf_name: 'B' }, end: { outcome: i < 5 ? 'done' : 'handoff' } }))]; };

test('the index and its range, hand-computed: leave-one-out E, a = 5 runs at the crew rate, O +- 1.96 sqrt(O)', () => {
  const rows = runRows({ runs: pair() }), A = groupStats(rows, 'dwarf').groups.find(g => g.group === 'A');
  const d = A.stats.done;
  assert.equal(d.O, 8);
  assert.equal(d.E, 5, "E from B's runs only: 10 x 0.5 (A's own 8 of 10 left out, else 6.5)");
  assert.equal(d.a, 2.5, '5 runs at the crew rate 0.5');
  assert.ok(Math.abs(d.index - 140) < 1e-9, `100 (8 + 2.5) / (5 + 2.5) = 140, got ${d.index}`);
  const sd = 1.96 * Math.sqrt(8);
  assert.ok(Math.abs(d.range[0] - 100 * (8 - sd + 2.5) / 7.5) < 1e-9 && Math.abs(d.range[1] - 100 * (8 + sd + 2.5) / 7.5) < 1e-9, JSON.stringify(d.range));
  assert.equal(d.verdict, 'level', 'the range holds 100'); assert.equal(d.shown, true); assert.equal(d.fallback, 0);
  const h = A.stats.handoff;
  assert.ok(Math.abs(h.index - 100 * (5 + 2.5) / (2 + 2.5)) < 1e-9, 'a bad count is inverted: E over O');
  const B = groupStats(rows, 'dwarf').groups.find(g => g.group === 'B');
  assert.ok(Math.abs(B.stats.done.index - 100 * (5 + 4) / (8 + 4)) < 1e-9, "B against A's 0.8: a = 4");
  assert.equal(A.G, 10); assert.equal(A.stopped, 0);
});

test('gates: a number shows from 10 runs ("too few" below), per-line stats from 2,000 changed lines', () => {
  const rows = runRows({ runs: pair().slice(1) }), A = groupStats(rows, 'dwarf').groups.find(g => g.group === 'A');
  assert.equal(A.stats.done.shown, false); assert.deepEqual(A.stats.done.too_few, [9, RS.runs]); assert.equal(A.stats.done.verdict, null);
  const lined = runRows({ runs: pair().map(r => ({ ...r, end: { ...r.end, own_diff: { files: 1, added: 150, removed: 0 }, slop: { block: 0, warn: 1, info: 0 } } })) });
  const e = groupStats(lined, 'dwarf').groups.find(g => g.group === 'A').stats.err;
  assert.deepEqual(e.too_few, [1500, RS.lines], '10 runs of 150 lines: under 2,000');
});

test('the stratum fallback: under 8 crew runs the last key (attempt) goes; --by config leaves config out of the stratum', () => {
  n = 0;
  const crew = [...Array.from({ length: 3 }, () => run({ data: { dwarf_name: 'B', resumes: 1, resume_of: 'RUN-b-0' } })),
    ...Array.from({ length: 10 }, () => run({ data: { dwarf_name: 'B' }, end: { outcome: 'handoff' } }))];
  const mine = Array.from({ length: 2 }, () => run({ data: { dwarf_name: 'C', resumes: 1, resume_of: 'RUN-b-0' } }));
  const rows = runRows({ runs: [...crew, ...mine] }), own = r => r.dwarf === 'C';
  const d = statIndex(stat('done'), rows, own);
  assert.equal(d.fallback, 2, 'the 3 crew resumes are under 8: both of C\'s runs drop attempt');
  assert.ok(Math.abs(d.E - 2 * (3 / 13)) < 1e-9, `E from the 13 crew runs of the wider stratum, got ${d.E}`);
  const full = Array.from({ length: 8 }, () => run({ data: { dwarf_name: 'B', resumes: 1, resume_of: 'RUN-b-0' } }));
  assert.equal(statIndex(stat('done'), runRows({ runs: [...crew, ...full, ...mine] }), own).fallback, 0, '11 crew resumes: no fallback');
  n = 0;
  const cfg = [...Array.from({ length: 10 }, () => run({ data: { effort: 'medium' } })), ...Array.from({ length: 10 }, () => run({ end: { outcome: 'handoff' } }))];
  const g = groupStats(runRows({ runs: cfg }), 'config').groups.find(x => x.group === 'opus/high');
  assert.equal(g.stats.done.fallback, 0, 'config is no stratum key when the groups are configs');
  assert.equal(g.stats.done.E, 10);
  assert.equal(prefixTable(runRows({ runs: cfg })).values().next().value.length, 7, 'depths 0..6');
});

test('the text says what a + number is compared with: by config, the runs on all other models, not on the same one', () => {
  const runs = [['opus', 1], ['fable', 10]].flatMap(([model, cost_usd]) => Array.from({ length: 10 }, () => run({ data: { model }, end: { cost_usd } })));
  const text = by => formatRunStats(runStats({ runs }, { by })).split('\n'), usd = xs => xs.filter(l => l.startsWith('  DONE+')).map(l => l.split('$+ ')[1].split(' ')[0]);
  assert.deepEqual(usd(text('config')), ['14', '250'], 'ten runs at $10 against ten at $1, and the other way round');
  assert.match(text('config').at(-1), /^Each \+ number compares the group with what the crew does on runs like its own: same role, class, brief size, files in scope, first run or a resume, on all other models \/ efforts \(/);
  assert.match(text('lane').at(-1), /: same role and model \/ effort, class, brief size, files in scope, first run or a resume \(/);
});

test('runStats: the rows, the not-recorded counts and the groups in one view', () => {
  const v = runStats({ runs: pair() }, { by: 'lane' });
  assert.equal(v.rows.length, 20); assert.equal(v.by, 'lane'); assert.equal(v.groups.length, 1); assert.equal(v.groups[0].group, 'p/L');
  assert.equal(v.missing.own_diff, 20);
  assert.equal(v.groups[0].stats.done.index, null, 'one group: no crew to compare with');
  assert.throws(() => groupStats([], 'model'), /--by must be lane \| config \| dwarf/);
});

test('stuck-rule S4a: an end record\'s tokens and $ are one function each, exported for the item cost fold (stuck.mjs); none recorded = null, never 0', () => {
  assert.equal(tokensOf({ usage: { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 4 } }), 10);
  assert.deepEqual([tokensOf({ tokens: 7 }), tokensOf({}), tokensOf(undefined)], [7, null, null]);
  assert.deepEqual([usdOf({ cost_usd: 0 }), usdOf({ cost_usd: '1' }), usdOf(undefined)], [0, null, null]);
  assert.deepEqual(ENDED, ['exited', 'killed', 'lost']);
});
