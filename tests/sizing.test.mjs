// WORK-SIZING S1 (RM-25): the size of a session from its transcript (floor, first real edit, peak, commits), the verdict on a lane
// stage against the marks each session RAN under (never today's policy), the marks on a run's start record and `norn size`.
// FAKE executor, temp dirs only.
// usage-context S4 (RM-a-102): the start-up need of a stage and the policy row whose no-new-step mark covers it, on `norn size`.
// usage-context S3 (RM-a-102): hand-off churn per session (startup_cr, tail_cr past the mark the predecessor ran under), on `norn size` with the chains.
// usage-context S5 (RM-a-102): the predicted turns of a brief from its peers and the one split line of `norn run`.
// reads: engine/bin/cmd/quality.mjs, engine/bin/cmd/run.mjs, engine/lib/sizing.mjs, engine/lib/ctxlimit.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sizeOfRun, stageSizes, verdict, sizingThresholds, startupNeed, rowFor, startupLine, churnOf, runChurn, predictTurns, splitLine } from '../engine/lib/sizing.mjs';
import { startRun } from '../engine/lib/runs.mjs';
import { loadState, record } from '../engine/lib/records.mjs';
import { POLICY_DEFAULTS, SETTINGS, sectionOf } from '../engine/lib/policy.mjs';
import { readTokens } from '../engine/lib/tokens.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 30000) {
  const t0 = performance.now();
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); }
}
const U = c => ({ input_tokens: 4, cache_read_input_tokens: c - 1004, cache_creation_input_tokens: 1000, output_tokens: 50 });
// one request: its context + the tool uses it made ([name, input]); side = a sidechain line (not the main chain)
const req = (i, c, tools = [], side = false) => JSON.stringify({ type: 'assistant', isSidechain: side, timestamp: new Date(Date.parse('2026-11-18T10:00:00Z') + i * 60000).toISOString(),
  requestId: `req-${i}`, message: { id: `msg-${i}`, role: 'assistant', usage: U(c),
    content: tools.length ? tools.map(([name, input], k) => ({ type: 'tool_use', id: `tu-${i}-${k}`, name, input })) : [{ type: 'text', text: 'x' }] } });
const write = (file, rows) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, rows.join('\n') + '\n'); return file; };

test('sizeOfRun: floor, first real edit (not the notes folder, not a hand-off file; a git commit is one), peak, end, commits', () => {
  const t = mkTmp('norn-size-'), notes = path.join(t, 'notes', 'lane'), wt = path.join(t, 'wt');
  const f = write(path.join(t, 'p', 'x', 's.jsonl'), [
    req(0, 39000, [['Read', { file_path: path.join(wt, 'brief.md') }]]),
    req(1, 50000, [['Write', { file_path: path.join(notes, 'NOTES.md') }]]),
    req(2, 60000, [['Write', { file_path: path.join(wt, 'HANDOFF-1.md') }]]),
    req(3, 70000, [['Bash', { command: 'cat src/a.mjs' }]]),
    req(4, 999000, [['Edit', { file_path: path.join(wt, 'src', 'side.mjs') }]], true),   // a subagent's sidechain line: not this session
    req(5, 74000, [['Bash', { command: 'git add src/a.mjs && git commit -m "fix(a): b"' }]]),
    req(6, 90000, [['Edit', { file_path: path.join(wt, 'src', 'a.mjs') }]]),
    req(7, 95000, [['PowerShell', { command: 'git -C x commit -m "c"' }]]),
    req(8, 88000)]);
  assert.deepEqual(sizeOfRun(f, { notesDir: notes }), { floor: 39000, first_edit: 74000, peak: 95000, end: 88000, requests: 8, commits: 2, startup_cr: 219000 });
  const g = write(path.join(t, 'p', 'x', 'e.jsonl'), [req(0, 30000), req(1, 41000, [['Write', { file_path: path.join(notes, 'NOTES.md') }]]), req(2, 52000, [['Edit', { file_path: path.join(wt, 'b.mjs') }]])]);
  assert.equal(sizeOfRun(g, { notesDir: notes }).first_edit, 52000, 'the first Edit outside the notes folder');
  const h = write(path.join(t, 'p', 'x', 'n.jsonl'), [req(0, 30000), req(1, 41000, [['Write', { file_path: path.join(t, 'handoff.md') }]])]);
  assert.deepEqual(sizeOfRun(h, { notesDir: notes }), { floor: 30000, first_edit: null, peak: 41000, end: 41000, requests: 2, commits: 0, startup_cr: 71000 });
  assert.equal(sizeOfRun(path.join(t, 'none.jsonl')), null);
});

const M = (no_new_step_k, handoff_k, hard_max_k = handoff_k + 50) => ({ role: 'implementer', no_new_step_k, handoff_k, hard_max_k, src: 'role' });
const S = (run, outcome, size, marks = M(110, 130)) => ({ run, outcome, live: false, size: { floor: 39000, first_edit: null, peak: 0, end: 0, requests: 20, commits: 1, ...size }, marks, orders: [] });

test('verdict: thrashing, tight, fits, loose, none - each against the marks the session ran under', () => {
  const th = sizingThresholds({});
  assert.deepEqual(th, { thrash_startup_pct: 60, loose_pct: 40, split_turns: 60 });
  const thr = verdict(['RUN-1', 'RUN-2', 'RUN-3'].map(r => S(r, 'handoff', { first_edit: 85800, peak: 112000 })), th);
  assert.equal(thr.code, 'thrashing');
  assert.match(thr.words, /78 %/); assert.match(thr.words, /floor 39k/); assert.match(thr.words, /first edit 86k/); assert.match(thr.words, /mark 110k/);
  assert.equal(verdict([S('RUN-1', 'handoff', { first_edit: 30000, commits: 0 }), S('RUN-2', 'handoff', { first_edit: 30000 })], th).code, 'thrashing', 'a hand-off without a commit');
  const tight = verdict([S('RUN-1', 'handoff', { first_edit: 44000, peak: 131000, commits: 4 }), S('RUN-2', 'done', { peak: 60000 })], th);
  assert.equal(tight.code, 'tight'); assert.equal(tight.words, 'tight: one hand-off at 131k after 4 commits');
  const fits = verdict([S('RUN-1', 'done', { peak: 0.47 * 130000 })], th);
  assert.equal(fits.code, 'fits'); assert.equal(fits.words, 'limit fits: peak 61k of 130k');
  const loose = verdict([S('RUN-1', 'done', { peak: 39000 }), S('RUN-2', 'done', { peak: 90000 }, M(270, 300))], th);
  assert.equal(loose.code, 'loose', 'each against its own hand-off mark: 30 % and 30 %');
  assert.equal(loose.words, 'never above 30 %: the mark could be lower');
  assert.equal(verdict([S('RUN-1', 'done', { peak: 90000 })], th).code, 'fits', '90k of 130k: the same peak under smaller marks fits');
  const old = verdict([S('RUN-1', 'handoff', { first_edit: 85800 }, null), S('RUN-2', 'handoff', { first_edit: 85800 }, null)], th);
  assert.equal(old.code, 'none'); assert.equal(old.words, 'marks not recorded', 'a run started before S1 never borrows today\'s policy');
  assert.equal(verdict([], th).code, 'none');
  assert.equal(verdict([{ ...S('RUN-1', 'running', { peak: 90000 }), live: true }], th).words, 'not measured yet', 'a live session is not judged');
  assert.equal(verdict(['RUN-1', 'RUN-2'].map(r => S(r, 'handoff', { first_edit: 85800 })), { thrash_startup_pct: 80 }).code, 'tight', 'the threshold is the policy\'s');
});

test('policy: sizing defaults, three Settings rows under Agents & context', () => {
  assert.deepEqual(POLICY_DEFAULTS.sizing, { thrash_startup_pct: 60, loose_pct: 40, split_turns: 60 });
  const rows = SETTINGS.filter(s => s.key.startsWith('policy.sizing.'));
  assert.deepEqual(rows.map(s => [s.key, s.min, s.max]), [['policy.sizing.thrash_startup_pct', 30, 95], ['policy.sizing.loose_pct', 5, 90], ['policy.sizing.split_turns', 10, 500]]);
  for (const s of rows) assert.deepEqual(sectionOf(s), ['agents', 'context', 'sizing']);
  assert.deepEqual(sizingThresholds({ sizing: { loose_pct: 25 } }), { thrash_startup_pct: 60, loose_pct: 25, split_turns: 60 });
});

test('fake run: the start record keeps the marks it launched under after the policy changes; the end record its size; norn size --lane --json', async () => {
  const t = mkTmp('norn-size-'), state = path.join(t, 'state', 'demo'), locks = path.join(t, 'state', 'locks'), wt = path.join(t, 'wt'), notes = path.join(t, 'NOTES.md');
  const projects = path.join(t, 'projects');
  for (const d of [state, locks, wt]) fs.mkdirSync(d, { recursive: true });
  const pf = path.join(t, 'project.json'), proj = context => fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: t.replace(/\\/g, '/'), policy: { context } }));
  proj({ implementer: { no_new_step_k: 170, handoff_k: 200, hard_max_k: 220 } });
  const brief = path.join(t, 'brief.md');
  fs.writeFileSync(brief, `mode: done\nms: 1500\nctx_dir: ${path.join(projects, 'C--wt')}\nctx_steps: 40000,95000,80000\nctx_ms: 100\n\n## Read first\n- \`a.md\` - a file\n- gone.md - missing\n`);
  fs.writeFileSync(path.join(wt, 'a.md'), 'one\ntwo\n');
  const r = startRun({ state, locksDir: locks, executor: 'fake', lane: 'demo', stage: 'S1', worktree: wt, notes, hbMs: 100, staleMs: 3000, projectsDir: projects, ctx_from: pf,
    policy: { trigger_on_exit: false }, budget: {}, brief });
  const row = { role: 'implementer', no_new_step_k: 170, handoff_k: 200, hard_max_k: 220, src: 'role' };
  assert.deepEqual(loadState(state).items[r.run].data.ctx_marks, row, 'the role row of the policy at launch');
  proj({ implementer: { no_new_step_k: 30, handoff_k: 40, hard_max_k: 300 } });
  const end = await waitFor(() => { const it = loadState(state).items[r.run]; return settled(it) && it.history.find(h => h.ev === 'end'); });
  assert.equal(end.data.outcome, 'done');
  assert.deepEqual(loadState(state).items[r.run].data.ctx_marks, row, 'still the launch marks after the policy file changed');
  assert.deepEqual(end.data.ctx, { floor: 40000, first_edit: null, peak: 95000, end: 80000, requests: 3, commits: 0, startup_cr: 215000 });
  const s = stageSizes(state, { lane: 'demo' }, { projectsDir: projects });
  assert.equal(s.stage, 'S1'); assert.deepEqual(s.sessions.map(x => [x.run, x.outcome]), [[r.run, 'done']]);
  const cli = spawnSync(process.execPath, [META, 'size', '--lane', 'demo', '--json', '--state', state], { encoding: 'utf8', timeout: 60000 });
  assert.equal(cli.status, 0, cli.stderr);
  const j = JSON.parse(cli.stdout);
  assert.equal(j.lane, 'demo'); assert.equal(j.stage, 'S1');
  assert.deepEqual(j.sessions[0].marks, row); assert.deepEqual(j.sessions[0].size, end.data.ctx);
  const rp = j.sessions[0].read_price, at = readTokens('one\ntwo\n');
  assert.deepEqual([rp.files, rp.tokens, rp.handoff_k, rp.not_priced], [1, at, 200, [{ path: 'gone.md', why: 'missing' }]], 'the brief on disk, priced against the launch hand-off line');
  assert.deepEqual([j.verdict.code, j.verdict.words], ['fits', 'limit fits: peak 95k of 200k'], 'judged on the launch marks (95k of 40k would be a hand-off)');
  const txt = spawnSync(process.execPath, [META, 'size', r.run, '--state', state], { encoding: 'utf8', timeout: 60000 });
  assert.equal(txt.status, 0, txt.stderr);
  assert.match(txt.stdout, new RegExp(`- ${r.run} done: floor 40k, first edit -, peak 95k; marks 170/200/220k; orders none; commits 0`));
  assert.ok(txt.stdout.includes(`\n  reading list: 1 file, ~${at} tokens to read whole = 0 % of the hand-off line (200k); heaviest a.md ~${at}; 1 not priced (gone.md: missing)\n`), txt.stdout);
  assert.match(txt.stdout, /^verdict: limit fits: peak 95k of 200k$/m);
  assert.equal(spawnSync(process.execPath, [META, 'size', '--state', state], { encoding: 'utf8', timeout: 60000 }).status, 2, 'a run or a lane is required');
});

test('a launch with no project.json (a check-in, RUN-188) starts and records the default marks of its role', async () => {
  const t = mkTmp('norn-size-'), state = path.join(t, 'state', 'demo'), locks = path.join(t, 'state', 'locks'), wt = path.join(t, 'wt');
  for (const d of [state, locks, wt]) fs.mkdirSync(d, { recursive: true });
  const brief = path.join(t, 'brief.md');
  fs.writeFileSync(brief, 'mode: done\nms: 300\n');
  const r = startRun({ state, locksDir: locks, executor: 'fake', lane: 'demo', kind: 'checkin', worktree: wt, hbMs: 100, staleMs: 3000, ctx_from: path.join(t, 'project.json'),
    policy: { trigger_on_exit: false }, budget: {}, brief });
  assert.deepEqual(loadState(state).items[r.run].data.ctx_marks, { role: 'checkin', ...POLICY_DEFAULTS.context.checkin, src: 'role' });
  const end = await waitFor(() => { const it = loadState(state).items[r.run]; return settled(it) && it.history.find(h => h.ev === 'end'); });
  assert.equal(end.data.outcome, 'done');
});

test('norn run prints the reading list price under STARTED, the paths against the run worktree', async () => {
  const t = mkTmp('norn-size-'), state = path.join(t, 'state', 'demo'), wt = path.join(t, 'wt'), brief = path.join(t, 'brief.md');
  for (const d of [state, wt]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(wt, 'a.md'), 'one\ntwo\n');
  fs.writeFileSync(brief, 'mode: done\nms: 300\n\n## Read first\n- a.md - a file\n\n## Ready\n\nScope: a.md\nTests: none\nDone: done\n');
  const r = spawnSync(process.execPath, [META, 'run', '--executor', 'fake', '--lane', 'demo', '--brief', brief, '--worktree', wt, '--state', state, '--no-tick'], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const n = readTokens('one\ntwo\n'), h = POLICY_DEFAULTS.context.implementer.handoff_k;
  assert.match(r.stdout, new RegExp(`^STARTED .*\\nreading list: 1 file, ~${n} tokens to read whole = 0 % of the hand-off line \\(${h}k\\); heaviest a\\.md ~${n}$`, 'm'));
  const id = /^STARTED (RUN-\S+)/m.exec(r.stdout)[1];
  await waitFor(() => settled(loadState(state).items[id]));
});

test('norn size --brief prices one brief with no run: paths against the current folder, the hand-off line of --agent; read-only', () => {
  const t = mkTmp('norn-size-'), pf = path.join(t, 'project.json'), brief = path.join(t, 'brief.md');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: t.replace(/\\/g, '/'), policy: { context: { planner: { no_new_step_k: 80, handoff_k: 100, hard_max_k: 120 } } } }));
  fs.writeFileSync(brief, '# B\n## Read first\n1. lib/x.mjs:2-3 - two lines\n');
  fs.mkdirSync(path.join(t, 'lib')); fs.writeFileSync(path.join(t, 'lib', 'x.mjs'), 'a\nb\nc\nd\n');
  const before = fs.readdirSync(t).sort(), run = (...a) => spawnSync(process.execPath, [META, 'size', '--brief', brief, '--project', pf, ...a], { encoding: 'utf8', timeout: 60000, cwd: t, windowsHide: true });
  const r = run('--agent', 'planner'), n = readTokens('b\nc');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `reading list: 1 file, ~${n} tokens to read whole = 0 % of the hand-off line (100k); heaviest lib/x.mjs ~${n}`);
  const j = JSON.parse(run('--json').stdout);
  assert.deepEqual([j.read_price.tokens, j.read_price.handoff_k], [n, POLICY_DEFAULTS.context.implementer.handoff_k], 'no --agent: the implementer row');
  fs.writeFileSync(brief, '# B\nno list\n');
  assert.equal(run().stdout.trim(), 'reading list: none in the brief');
  assert.deepEqual(fs.readdirSync(t).sort(), before, 'nothing written');
  assert.equal(spawnSync(process.execPath, [META, 'size', '--brief', brief, '--lane', 'x'], { encoding: 'utf8', timeout: 60000, windowsHide: true }).status, 2);
});

// usage-context S4 (RM-a-102): the start-up need of a stage (its peers' first-edit p75 + their median growth after it) and the smallest
// policy.context row of the role whose no-new-step mark covers it - judged against the no-new-step mark, never the hard max (the critique's
// 231k on 170/200/240k). A signal on `norn size` and the thrashing words; it changes no launch.
const SAP = { context: { implementer: { no_new_step_k: 170, handoff_k: 200, hard_max_k: 240 } } };
const E = (run, first_edit, peak, outcome = 'handoff') => S(run, outcome, { first_edit, peak }, M(170, 200, 240));
test('startupNeed + rowFor: peers first editing at 165k, 170k, 180k need more than a 170k no-new-step mark: the line names the row that covers it', () => {
  const need = startupNeed([E('RUN-1', 165000, 185000), E('RUN-2', 170000, 190000), E('RUN-3', 180000, 200000), { ...E('RUN-4', 300000, 310000), live: true }]);
  assert.deepEqual(need, { need_k: 195, peers: 3, basis: 'stage' }, 'p75 175k + median growth 20k; a live session is no peer');
  assert.deepEqual(rowFor(195, SAP, 'implementer'), { role: 'implementer_1m', ...POLICY_DEFAULTS.context.implementer_1m });
  assert.equal(startupLine(need, SAP, 'implementer'), 'start-up need ~195k: the implementer no-new-step mark 170k is below it - the implementer_1m row covers it');
  assert.equal(rowFor(195, {}, 'implementer').role, 'implementer', 'the default 270k row covers it: no raise');
  assert.equal(startupLine(need, {}, 'implementer'), 'start-up need ~195k: the implementer no-new-step mark 270k covers it');
  assert.equal(rowFor(195, {}, 'implementer_1m').role, 'implementer_1m', 'never a lower row than the run\'s own');
  const thr = verdict([E('RUN-1', 165000, 185000), E('RUN-2', 170000, 190000), E('RUN-3', 180000, 200000)], sizingThresholds({}), startupLine(need, SAP, 'implementer'));
  assert.equal(thr.code, 'thrashing');
  assert.match(thr.words, / - start-up need ~195k: the implementer no-new-step mark 170k is below it - the implementer_1m row covers it$/, 'the thrashing words name the row');
  const sameAgent = startupNeed([], [E('RUN-7', 100000, 140000, 'done'), E('RUN-8', 120000, 150000, 'done')]);
  assert.deepEqual(sameAgent, { need_k: 150, peers: 2, basis: 'agent' }, 'no stage peer: the same agent\'s runs (p75 115k + growth 35k)');
});
test('rowFor: a need above the standard row\'s hard max names the _1m row; so does a need between its no-new-step mark and its hard max; past every row, none', () => {
  assert.equal(rowFor(260, SAP, 'implementer').role, 'implementer_1m', '260k > hard max 240k');
  assert.equal(rowFor(231, SAP, 'implementer').role, 'implementer_1m', '231k < hard max 240k but > the 170k no-new-step mark (the critique ruling)');
  assert.equal(rowFor(600, SAP, 'implementer'), null);
  assert.equal(startupLine({ need_k: 600, peers: 2, basis: 'stage' }, SAP, 'implementer'), 'start-up need ~600k: the implementer no-new-step mark 170k is below it - no implementer row covers it (implementer_1m 450k)');
  assert.equal(rowFor(260, SAP, 'controller').role, 'controller', 'a role without a _1m row: its own row (270k) covers it');
  assert.equal(rowFor(300, SAP, 'controller'), null);
});
test('startupNeed: with no peers there is no line', () => {
  assert.equal(startupNeed([]), null);
  assert.equal(startupNeed([E('RUN-1', null, 90000), { ...E('RUN-2', 165000, 185000), live: true }, { ...E('RUN-3', 165000, 185000), size: null }]), null, 'no first edit, live, or not measured: no peer');
  assert.equal(startupLine(null, SAP, 'implementer'), null);
  const v = verdict([E('RUN-1', 165000, 185000), E('RUN-2', 170000, 190000)], sizingThresholds({}), startupLine(null, SAP, 'implementer'));
  assert.match(v.words, / - raise the mark or trim the start-up$/, 'the thrashing words as before');
});
test('norn size prints the start-up need from the records (end ctx): the line, the thrashing words, --json; an agent with no peer anywhere: none', () => {
  const t = mkTmp('norn-size-'), state = path.join(t, 'state', 'demo'), pf = path.join(t, 'project.json');
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: t.replace(/\\/g, '/'), policy: SAP }));
  const marks = { role: 'implementer', no_new_step_k: 170, handoff_k: 200, hard_max_k: 240, src: 'role' };
  const run = (lane, agent, fe, peak) => { const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane, stage: 'S1', agent, ctx_marks: marks } }, { views: false }).id;
    record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'handoff', ctx: { floor: 40000, first_edit: fe, peak, end: peak, requests: 30, commits: 1 } } }, { views: false }); return id; };
  for (const [fe, peak] of [[165000, 185000], [170000, 190000], [180000, 200000]]) run('sap', 'demo-implementer', fe, peak);
  run('fresh', 'demo-implementer', null, 150000); run('lone', 'other-implementer', null, 150000);
  const cli = (...a) => spawnSync(process.execPath, [META, 'size', ...a, '--project', pf, '--state', state], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  const txt = cli('--lane', 'sap');
  assert.equal(txt.status, 0, txt.stderr);
  assert.match(txt.stdout, /^verdict: thrashing: 3 hand-offs, .* - start-up need ~195k: the implementer no-new-step mark 170k is below it - the implementer_1m row covers it$/m);
  const j = JSON.parse(cli('--lane', 'sap', '--json').stdout);
  assert.deepEqual([j.startup.need_k, j.startup.peers, j.startup.basis, j.startup.role, j.startup.row.role], [195, 3, 'stage', 'implementer', 'implementer_1m']);
  const fresh = cli('--lane', 'fresh');
  assert.match(fresh.stdout, /^start-up need ~195k \(the agent's runs\): the implementer no-new-step mark 170k is below it - the implementer_1m row covers it$/m, 'no stage peer: the same agent\'s runs');
  const lone = cli('--lane', 'lone');
  assert.equal(lone.status, 0, lone.stderr);
  assert.doesNotMatch(lone.stdout, /start-up need/, 'no peer: no line');
  assert.equal(JSON.parse(cli('--lane', 'lone', '--json').stdout).startup, null);
});

// usage-context S3 (RM-a-102): hand-off churn - a continuation's context before its first work edit (startup_cr) + its predecessor's
// context at or past the no-new-step mark the predecessor RAN under (tail_cr); per session on `norn size`, a chain's parts listed.
test('a continuation\'s churn is its cache reads before its first edit plus its predecessor\'s reads past the no-new-step mark it ran under', () => {
  const t = mkTmp('norn-churn-'), wt = path.join(t, 'wt');
  const pf = write(path.join(t, 'p', 'a.jsonl'), [req(0, 40000), req(1, 120000, [['Edit', { file_path: path.join(wt, 'a.mjs') }]]), req(2, 170000), req(3, 185000), req(4, 120000), req(5, 175000)]);
  const cf = write(path.join(t, 'p', 'b.jsonl'), [req(0, 45000), req(1, 60000, [['Read', { file_path: path.join(wt, 'a.mjs') }]]), req(2, 80000, [['Edit', { file_path: path.join(wt, 'b.mjs') }]]), req(3, 90000)]);
  assert.equal(sizeOfRun(cf).startup_cr, 105000, 'the requests before the one that made the first work edit');
  assert.equal(sizeOfRun(pf, { mark_k: 170 }).tail_cr, 530000, 'every request at or past 170k (the one after a compaction is not)');
  assert.equal('tail_cr' in sizeOfRun(pf), false, 'no mark: no tail');
  const prev = { id: 'RUN-1', data: { transcript: pf, ctx_marks: M(170, 200) }, end: { outcome: 'handoff' } }, cur = { id: 'RUN-2', data: { transcript: cf, resume_of: 'RUN-1' }, end: { outcome: 'done' } };
  assert.deepEqual(runChurn(cur, prev), { startup_cr: 105000, tail_cr: 530000, churn: 635000 });
  assert.deepEqual(churnOf({ size: { startup_cr: 105000 } }, { size: { tail_cr: 530000 }, marks: M(170, 200) }), { startup_cr: 105000, tail_cr: 530000, churn: 635000 });
  assert.equal(runChurn(cur, { ...prev, data: { ...prev.data, ctx_marks: M(180, 200) } }).tail_cr, 185000, 'the mark the predecessor ran under, never today\'s');
  assert.deepEqual(runChurn(cur, { ...prev, data: { transcript: pf } }), { startup_cr: 105000, tail_cr: null, churn: 105000 }, 'marks not recorded: no tail counted');
});
test('a run with no predecessor and no hand-off has churn 0', () => {
  const t = mkTmp('norn-churn-'), f = write(path.join(t, 'p', 'c.jsonl'), [req(0, 45000), req(1, 60000), req(2, 80000, [['Edit', { file_path: path.join(t, 'c.mjs') }]])]);
  assert.deepEqual(runChurn({ id: 'RUN-3', data: { transcript: f }, end: { outcome: 'done' } }, null), { startup_cr: 0, tail_cr: 0, churn: 0 });
  assert.deepEqual(churnOf({ size: { startup_cr: 105000 } }, null), { startup_cr: 0, tail_cr: 0, churn: 0 }, 'a first session\'s start-up is the work\'s, not churn');
});
test('norn size: each session line names its churn part; a hand-off chain lists its parts', () => {
  const t = mkTmp('norn-churn-'), state = path.join(t, 'state', 'demo'), wt = path.join(t, 'wt');
  fs.mkdirSync(state, { recursive: true });
  const marks = { role: 'implementer', no_new_step_k: 170, handoff_k: 200, hard_max_k: 240, src: 'role' };
  const tr = [write(path.join(t, 'p', '1.jsonl'), [req(0, 40000, [['Edit', { file_path: path.join(wt, 'a.mjs') }]]), req(1, 170000), req(2, 190000)]),
    write(path.join(t, 'p', '2.jsonl'), [req(0, 50000), req(1, 70000, [['Edit', { file_path: path.join(wt, 'b.mjs') }]]), req(2, 180000)]),
    write(path.join(t, 'p', '3.jsonl'), [req(0, 60000), req(1, 65000), req(2, 90000, [['Edit', { file_path: path.join(wt, 'c.mjs') }]])])];
  const ids = [];
  for (const [i, f] of tr.entries()) {
    const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'sap', stage: 'S1', agent: 'demo-implementer', ctx_marks: marks, transcript: f, ...(i ? { resume_of: ids[i - 1] } : {}) } }, { views: false }).id;
    record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: i < 2 ? 'handoff' : 'done' } }, { views: false }); ids.push(id);
  }
  const cli = (...a) => spawnSync(process.execPath, [META, 'size', ...a, '--state', state], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  const txt = cli('--lane', 'sap');
  assert.equal(txt.status, 0, txt.stderr);
  assert.match(txt.stdout, new RegExp(`^- ${ids[0]} handoff: .*; churn 0 \\(no predecessor\\)$`, 'm'));
  assert.match(txt.stdout, new RegExp(`^- ${ids[1]} handoff: .*; churn 410k = start-up 50k \\+ ${ids[0]} past 170k 360k$`, 'm'));
  assert.match(txt.stdout, new RegExp(`^- ${ids[2]} done: .*; churn 305k = start-up 125k \\+ ${ids[1]} past 170k 180k$`, 'm'));
  assert.match(txt.stdout, new RegExp(`^chain ${ids.join(' -> ')}: churn 715k \\(${ids[1]} 410k, ${ids[2]} 305k\\)$`, 'm'));
  const j = JSON.parse(cli('--lane', 'sap', '--json').stdout);
  assert.deepEqual(j.sessions.map(s => s.churn.churn), [0, 410000, 305000]);
  assert.deepEqual(j.chains, [{ runs: ids, churn: 715000 }]);
});

// usage-context S5 (RM-a-102): a brief's predicted turns at queue time - its peers' median and p75 (the lane's ended stages of the same kind,
// a hand-off chain summed; else the agent + class's runs) from S3's per-session turns (end.ctx.requests); over policy.sizing.split_turns the
// launch prints ONE line, never a refusal.
const turnsRun = (state, data, requests, outcome = 'done') => { const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', ...data } }, { views: false }).id;
  if (requests !== null) record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome, ctx: { floor: 40000, first_edit: 60000, peak: 90000, end: 90000, requests, commits: 1 } } }, { views: false }); return id; };
test('predictTurns: a brief whose peers ran 80, 95, 110 turns gets the split line at 60', () => {
  const t = mkTmp('norn-split-'), state = path.join(t, 'state', 'demo');
  const a = turnsRun(state, { lane: 'sap', stage: 'S1' }, 80), b1 = turnsRun(state, { lane: 'sap', stage: 'S2' }, 50, 'handoff');
  turnsRun(state, { lane: 'sap', stage: 'S2', resume_of: b1 }, 45);   // a hand-off chain is one stage: 95 turns
  const c = turnsRun(state, { lane: 'sap', stage: 'S3a' }, 110);
  turnsRun(state, { lane: 'sap', stage: 'MERGE' }, 12); turnsRun(state, { lane: 'other', stage: 'S1' }, 20); turnsRun(state, { lane: 'sap', stage: 'S4' }, null);   // another kind, lane, a live run: no peer
  const p = predictTurns(state, { lane: 'sap', stage: 'S4' });
  assert.deepEqual([p.median, p.p75, p.basis, p.peers.map(x => [x.run, x.turns])], [95, 102.5, 'stage', [[a, 80], [b1, 95], [c, 110]]]);
  const line = splitLine(p, {});
  assert.match(line, /^split\? predicted ~95 turns \(p75 103\) over policy\.sizing\.split_turns 60, from 3 peers \(lane sap S stages\): /);
  assert.ok(line.includes(`${c} 110`) && line.includes(`${b1} 95`) && !line.includes('\n'), line);
  assert.equal(splitLine(p, { sizing: { split_turns: 110 } }), null, 'p75 under the line: none');
  assert.equal(predictTurns(state, { lane: 'sap', stage: 'S4' }, { before: '2000-01-01T00:00:00Z' }), null, 'a replay counts only the peers ended before the queue time');
});
test('predictTurns: no peers, no line; no stage peer = the agent + class\'s runs', () => {
  const t = mkTmp('norn-split-'), state = path.join(t, 'state', 'demo');
  assert.equal(predictTurns(state, { lane: 'fresh', stage: 'S1' }), null);
  assert.equal(splitLine(null, {}), null);
  for (const n of [70, 90]) turnsRun(state, { lane: `l${n}`, stage: 'S1', agent: 'demo-implementer', class: 'implementation' }, n);
  turnsRun(state, { lane: 'lx', stage: 'S1', agent: 'demo-implementer', class: 'planning' }, 300);
  const p = predictTurns(state, { lane: 'fresh', stage: 'S1', agent: 'demo-implementer', cls: 'implementation' });
  assert.deepEqual([p.median, p.p75, p.basis, p.peers.length], [80, 85, 'agent', 2]);
  assert.match(splitLine(p, {}), /from 2 peers \(the agent demo-implementer's implementation runs\)/);
  assert.equal(predictTurns(state, { lane: 'fresh', stage: 'S1' }), null, 'no agent, no class: no fallback');
});
test('norn run --queue prints the split line for a brief over 60 predicted turns and nothing otherwise; the exit code is unchanged', () => {
  const t = mkTmp('norn-split-'), state = path.join(t, 'state', 'demo'), wt = path.join(t, 'wt'), brief = path.join(t, 'brief.md');
  fs.mkdirSync(wt, { recursive: true }); fs.writeFileSync(brief, 'mode: done\n');
  for (const [s, n] of [['S1', 80], ['S2', 95], ['S3', 110]]) turnsRun(state, { lane: 'sap', stage: s }, n);
  fs.writeFileSync(path.join(state, 'PAUSED'), 'test');   // nothing starts: a free slot would start the queued run and hold the worktree
  const run = (lane, stage) => spawnSync(process.execPath, [META, 'run', '--executor', 'fake', '--lane', lane, '--stage', stage, '--brief', brief, '--worktree', wt, '--state', state, '--locks', path.join(t, 'locks'), '--queue', '--no-tick'],
    { encoding: 'utf8', timeout: 60000, windowsHide: true, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1' } });
  const big = run('sap', 'S4');
  assert.equal(big.status, 0, big.stderr);
  assert.match(big.stdout, /^QUEUED /m);
  assert.equal(big.stdout.split('\n').filter(l => /^split\? /.test(l)).length, 1, big.stdout);
  const fresh = run('fresh', 'S1');
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.doesNotMatch(fresh.stdout, /split\?/);
});
