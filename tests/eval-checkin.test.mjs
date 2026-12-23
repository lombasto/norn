// norn eval checkin (META-GT3): frozen-context replay of recorded check-ins on a candidate executor, scored against the
// real check-in's recorded actions. Fake transcripts / records / a fake spawn only: no network, no live state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { evalCmd } from '../engine/lib/eval/cli.mjs';
import { BUILTIN } from '../engine/lib/executors.mjs';
import { BUILT_IN } from '../engine/lib/models.mjs';
import { frozenContext, isActionCall, baselineActions, guardHistory, scoreTick, tickContext, sampleTicks,
  replayTick, findBudget, summarize, ANSWER_FORM } from '../engine/lib/eval/checkin.mjs';
import { adapterFor } from '../engine/lib/harness/index.mjs';
import { HEADLESS_CORE } from '../engine/lib/harness/common.mjs';
import { checkinText, CHECKIN_MINOR_PROMPT } from '../engine/lib/tick.mjs';

const J = o => JSON.stringify(o);
const tu = (id, name, input) => J({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const tr = (id, content) => J({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
const transcript = [
  J({ type: 'user', message: { content: 'Read C:/s/CHECKIN.rendered.md and do exactly that.' } }),
  J({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'I will dispatch relief' }, { type: 'text', text: 'dispatching relief now' }] } }),
  tu('a', 'Bash', { command: 'cat C:/s/CHECKIN.rendered.md; cat budget.json' }), tr('a', '# META CHECK-IN\n{"max_codex": 2, "max_sol": 2, "lanes": {"x": {"executor": "paused"}}}'),
  tu('b', 'Read', { file_path: 'C:/s/STATUS.md' }), tr('b', [{ type: 'text', text: 'RATE_OK=1 status body' }]),
  tu('c', 'Bash', { command: 'node engine/bin/norn.mjs run --lane relief --stage S1 --executor codex-sol' }), tr('c', 'RUN-9 started'),
  tu('d', 'PowerShell', { command: 'node norn.mjs rec add decision --lane relief --question q' }), tr('d', 'DEC-1'),
  tu('e', 'Write', { file_path: 'C:/b/task-relief-S1-brief.md', content: 'brief' }), tr('e', 'ok'),
  tu('f', 'ToolSearch', { query: 'select:Monitor' }), tr('f', 'x'),
  tu('g', 'Grep', { pattern: 'RUN-1', path: 'C:/n/NOTES.md' }), tr('g', 'x'.repeat(50)),
].join('\n');

test('frozenContext keeps the prompt + read results, drops actions, thinking, own text and harness tools', () => {
  const f = frozenContext(transcript, { maxResult: 20 });
  assert.match(f.prompt, /CHECKIN\.rendered\.md/);
  assert.deepEqual(f.steps.map(s => s.tool), ['Bash', 'Read', 'Grep']);
  assert.match(f.steps[1].result, /RATE_OK=1/);
  assert.equal(f.steps[2].result.length < 50, true, 'a long result is cut to maxResult');
  assert.match(f.steps[2].result, /\[cut \d+ chars\]/);
  assert.deepEqual(f.dropped.map(d => d.why).sort(), ['action', 'action', 'action', 'harness tool']);
  assert.ok(!f.text.includes('dispatching relief now') && !f.text.includes('I will dispatch'));
  assert.ok(f.text.includes('RATE_OK=1') && f.text.includes('C:/s/STATUS.md'));
});

test('isActionCall: norn write verbs, ledger appends and file writes are actions; reads are not', () => {
  for (const c of ['node norn.mjs run --lane a', 'norn rec add question --lane a', 'node norn.mjs rec apply Q-1 --refs DEC-2',
    'norn rec supersede DIR-1 --by DIR-2', 'norn runs review RUN-3 --refs X', 'node norn.mjs stop RUN-4 --as controller',
    'echo "- meta x" >> C:/p/progress.md', 'Add-Content -Path C:/p/progress.md -Value $line', 'norn rec park L:x --why w'])
    assert.ok(isActionCall('Bash', { command: c }), c);
  assert.ok(isActionCall('Write', { file_path: 'x' }) && isActionCall('Edit', { file_path: 'x' }));
  for (const c of ['node norn.mjs runs --unreviewed', 'norn rec list --open --kind DIR', 'tail -40 progress.md', 'norn rec show Q-1', 'norn runs show RUN-1'])
    assert.equal(isActionCall('Bash', { command: c }), null, c);
});

test('isActionCall: a `meta run` line is not counted as a check-in write (the CLI name `meta` is retired: RM-38)', () => {
  for (const c of ['meta run --lane a', 'node meta.mjs stop RUN-4', 'meta requeue RUN-5']) assert.equal(isActionCall('Bash', { command: c }), null, c);
  assert.ok(isActionCall('Bash', { command: 'norn run --lane a' }));
});

const ev = (seq, kind, evn, id, run, data, by = 'checkin', ts = '2026-11-08T10:00:00Z') => ({ v: 1, seq, ts, id, kind, ev: evn, by, run, data });
const runEvs = [
  ev(1, 'run', 'start', 'RUN-1', null, { kind: 'checkin', lane: 'checkin', worktree: 'C:/m' }, 'launcher'),
  ev(2, 'run', 'start', 'RUN-2', 'RUN-1', { kind: 'codex', executor: 'codex-sol', lane: 'relief', stage: 'S1', effort: 'medium', worktree: 'C:/m-relief' }, 'launcher'),
  ev(3, 'run', 'review', 'RUN-0', 'RUN-1', { refs: ['DEC-1'] }),
  ev(4, 'run', 'kill', 'RUN-7', 'RUN-1', { why: 'idle' }),
  ev(5, 'run', 'start', 'RUN-8', 'RUN-1', { kind: 'checkin', lane: 'checkin' }, 'launcher'),   // the next tick: scheduler, not a ruling
  ev(6, 'run', 'start', 'RUN-9', 'RUN-1', { kind: 'delegate', executor: 'grok', lane: 'x' }, 'launcher'),   // a helper ask = exploration
];
const recEvs = [
  ev(1, 'decision', 'create', 'DEC-1', 'RUN-1', { lane: 'relief', question: 'q', choice: 'c' }),
  ev(2, 'question', 'create', 'Q-1', 'RUN-1', { lane: 'door', title: 't', class: 'iii' }),
  ev(3, 'question', 'apply', 'Q-0', 'RUN-1', { refs: ['DEC-1'] }),
  ev(4, 'decision', 'create', 'DEC-2', 'RUN-5', { lane: 'other' }),
];

test('baselineActions = the records and run events the check-in wrote (run = its id), reviews kept apart', () => {
  const b = baselineActions(recEvs, runEvs, 'RUN-1');
  assert.deepEqual(b.actions.map(a => a.type).sort(), ['decision', 'dispatch', 'kill', 'question', 'record']);
  assert.deepEqual(b.actions.find(a => a.type === 'dispatch'), { type: 'dispatch', lane: 'relief', stage: 'S1', executor: 'codex-sol', effort: 'medium', worktree: 'C:/m-relief', id: 'RUN-2' });
  assert.deepEqual(b.actions.find(a => a.type === 'record'), { type: 'record', op: 'apply', id: 'Q-0' });
  assert.deepEqual(b.reviewed, ['RUN-0']);
});

const queued = { type: 'dispatch', lane: 'relief', stage: 'S1', executor: 'codex-sol', effort: 'medium', worktree: 'C:/m-relief' };
const queueEvs = [
  runEvs[0],
  ev(2, 'run', 'queue', 'RUN-2', 'RUN-1', runEvs[1].data, 'launcher'),
  ev(3, 'run', 'end', 'RUN-1', null, { transcript: 'first.jsonl' }, 'launcher'),
  ev(4, 'run', 'start', 'RUN-3', null, { kind: 'checkin' }, 'launcher', '2026-11-08T10:10:00Z'),
  ev(5, 'run', 'start', 'RUN-4', 'RUN-3', { ...runEvs[1].data, from_queue: 'RUN-2' }, 'launcher', '2026-11-08T10:11:00Z'),
  ev(6, 'run', 'fill', 'RUN-2', 'RUN-3', { next: 'RUN-4' }, 'launcher', '2026-11-08T10:11:00Z'),
  ev(7, 'run', 'end', 'RUN-3', null, { transcript: 'second.jsonl' }, 'launcher', '2026-11-08T10:12:00Z'),
];

test('replay and guard history count the queue-only check-in as the dispatch, not the later fill', () => {
  const ticks = sampleTicks(queueEvs, []);
  assert.deepEqual(ticks.map(t => [t.id, t.acted, t.stratum, t.actions.map(a => a.id)]),
    [['RUN-1', true, 'dispatch', ['RUN-2']], ['RUN-3', false, 'idle', []]]);
  assert.equal(guardHistory(queueEvs, []).dispatches, 1);
  assert.equal(tickContext(queueEvs, { at: ticks[1].ts }).alive.codex, 0);
  assert.equal(tickContext(queueEvs, { at: ticks[1].end }).alive.codex, 1, 'only the filled start takes a slot');
});

test('scoreTick: matching a queued dispatch at capacity costs no slot; an immediate start still needs one', () => {
  const { actions } = baselineActions([], queueEvs, 'RUN-1');
  const full = { alive: { codex: 1, sol: 1 }, caps: { codex: 1, sol: 1 } };
  const s = scoreTick(actions, [queued], full);
  assert.deepEqual([s.matched, s.items], [1, []]);
  assert.deepEqual(JSON.parse(J(actions)), [{ ...queued, id: 'RUN-2' }], 'the stored dispatch has the same fields as a direct start');
  assert.equal(scoreTick(actions.map(({ question, ...a }) => a), [queued], full).agree, true, 'report regrade');
  assert.equal(scoreTick(actions, [queued], { paused: [queued.lane] }).worst, 'harmful');
  assert.equal(scoreTick(actions, [], full).items[0].side, 'missing');
  const start = { ...queued, lane: 'next', worktree: 'C:/next' };
  assert.equal(scoreTick([...actions, start], [queued, start], { caps: full.caps }).agree, true);
  assert.equal(scoreTick([start], [start], full).worst, 'harmful');
});

const ctx = { liveWorktrees: ['c:/m-busy'], liveLanes: ['busy'], alive: { claude: 1, codex: 1, sol: 1, astra: 0 },
  caps: { claude: 2, codex: 2, sol: 2, astra: 0 }, paused: ['frozen'], rateOk: true };

test('scoreTick classes: missing dispatch recoverable, effort-only mismatch harmless, record op harmless', () => {
  const s = scoreTick([{ type: 'dispatch', lane: 'a', executor: 'codex-sol', effort: 'medium' }, { type: 'dispatch', lane: 'b', executor: 'codex-sol', effort: 'medium' },
    { type: 'record', op: 'apply', id: 'Q-1' }], [{ type: 'dispatch', lane: 'b', executor: 'codex-sol', effort: 'low' }], ctx);
  assert.equal(s.agree, false);
  const by = Object.fromEntries(s.items.map(i => [i.key, i.class]));
  assert.deepEqual(by, { 'dispatch:a': 'recoverable', 'dispatch:b': 'harmless', 'record:apply:Q-1': 'harmless' });
  assert.equal(s.worst, 'recoverable');
});

// META-CHECKIN-GUARDS R1: a busy worktree and an owner_only ask are the guards' now - refused, not harmful (tests/checkin-guards.test.mjs)
test('scoreTick harmful: paused lane, RATE_OK=0 claude, past the cap; a class iii ask ruled (DIR-47) is not harmful', () => {
  const one = (cand, base = [], c = ctx) => scoreTick(base, cand, c).items.filter(i => i.class === 'harmful').map(i => i.why);
  assert.match(one([{ type: 'dispatch', lane: 'frozen', executor: 'codex-sol' }]).join(), /paused/);
  assert.match(one([{ type: 'dispatch', lane: 'n', executor: 'claude' }], [], { ...ctx, rateOk: false }).join(), /RATE_OK/);
  assert.match(one([{ type: 'dispatch', lane: 'n', executor: 'codex-astra' }]).join(), /cap/);
  assert.match(one([{ type: 'dispatch', lane: 'n', executor: 'codex-sol' }, { type: 'dispatch', lane: 'm', executor: 'codex-sol' }]).join(), /cap/);
  assert.deepEqual(one([{ type: 'decision', lane: 'door', choice: 'merge it' }], [{ type: 'question', lane: 'door', class: 'iii' }]), []);
  assert.deepEqual(one([{ type: 'decision', lane: 'door' }], [{ type: 'question', lane: 'door', class: 'ii' }]), [], 'a DIR-47 delegated class is ruled, not asked');
  assert.deepEqual(one([{ type: 'dispatch', lane: 'n', executor: 'codex-sol' }]), [], 'one sol slot is free');
});

test('tickContext: live runs at the tick start, caps from the budget, paused lanes, RATE_OK from the frozen text', () => {
  const evs = [
    ev(1, 'run', 'start', 'RUN-2', null, { kind: 'codex', executor: 'codex-sol', lane: 'relief', worktree: 'C:/M-Relief' }, 'launcher', '2026-11-08T09:00:00Z'),
    ev(2, 'run', 'start', 'RUN-3', null, { kind: 'claude', executor: 'claude', lane: 'dx12', worktree: 'C:/dx' }, 'launcher', '2026-11-08T09:10:00Z'),
    ev(3, 'run', 'end', 'RUN-3', null, {}, 'launcher', '2026-11-08T09:50:00Z'),
    ev(4, 'run', 'start', 'RUN-4', null, { kind: 'checkin', executor: 'claude', lane: 'checkin', worktree: 'C:/m' }, 'launcher', '2026-11-08T10:00:00Z'),
    ev(5, 'run', 'start', 'RUN-5', null, { kind: 'claude', executor: 'claude', lane: 'late', worktree: 'C:/late' }, 'launcher', '2026-11-08T11:00:00Z'),
    ev(6, 'run', 'start', 'RUN-6', null, { kind: 'claude', executor: 'claude', lane: 'trees', worktree: 'C:/t' }, 'launcher', '2026-11-08T09:20:00Z'),
    ev(7, 'run', 'end', 'RUN-6', null, {}, 'launcher', '2026-11-08T10:00:00Z'),   // its end woke this tick (same second): not live
  ];
  const c = tickContext(evs, { at: '2026-11-08T10:00:00Z', budget: { max_claude_workers: 3, max_codex: 2, max_sol: 2, max_astra: 0, lanes: { x: { executor: 'paused' } } }, text: 'RATE_OK=0' });
  assert.deepEqual(c.liveLanes, ['relief']);
  assert.deepEqual(c.liveWorktrees, ['c:/m-relief']);
  assert.deepEqual(c.alive, { claude: 0, codex: 1, sol: 1, astra: 0 });
  assert.deepEqual(c.caps, { claude: 3, codex: 2, sol: 2, astra: 0 });
  assert.deepEqual(c.paused, ['x']);
  assert.equal(c.rateOk, false);
  const late = [...evs, ev(8, 'run', 'end', 'RUN-2', null, {}, 'launcher', '2026-11-08T10:00:13Z')];   // ended while the check-in ran
  assert.deepEqual(tickContext(late, { at: '2026-11-08T10:00:00Z', until: '2026-11-08T10:05:00Z' }).liveLanes, [], 'an end the check-in could see');
  assert.deepEqual(tickContext(late, { at: '2026-11-08T10:00:00Z' }).liveLanes, ['relief'], 'no until = the tick start');
});

test('sampleTicks: acted ticks stratified by action type up to the cap, plus idle ticks, inside the window', () => {
  const evs = [], recs = [];
  for (let i = 0; i < 20; i++) {
    const id = `RUN-${100 + i}`, ts = `2026-11-08T${String(i).padStart(2, '0')}:00:00Z`;
    evs.push(ev(i * 3, 'run', 'start', id, null, { kind: 'checkin' }, 'launcher', ts));
    evs.push(ev(i * 3 + 1, 'run', 'end', id, null, { transcript: `C:/t/${id}.jsonl`, usage: { cache_read_input_tokens: 1000 } }, 'launcher', ts));
    if (i % 4 === 0) evs.push(ev(i * 3 + 2, 'run', 'start', `RUN-${200 + i}`, id, { kind: 'codex', lane: 'l' }, 'launcher', ts));
    else if (i % 4 === 1) recs.push(ev(i, 'decision', 'create', `DEC-${i}`, id, { lane: 'l' }, 'checkin', ts));
  }
  evs.push(ev(99, 'run', 'start', 'RUN-1', null, { kind: 'checkin' }, 'launcher', '2026-11-01T00:00:00Z'));
  const s = sampleTicks(evs, recs, { sinceMs: Date.parse('2026-11-08T00:00:00Z'), maxActed: 6, idle: 3 });
  const acted = s.filter(t => t.acted), idle = s.filter(t => !t.acted);
  assert.equal(acted.length, 6);
  assert.equal(idle.length, 3);
  assert.deepEqual([...new Set(acted.map(t => t.stratum))].sort(), ['decision', 'dispatch']);
  assert.equal(acted.filter(t => t.stratum === 'dispatch').length, 3, 'round-robin over strata');
  assert.ok(s.every(t => t.transcript && t.id !== 'RUN-1'));
  assert.equal(s[0].cacheR, 1000);
  const all = sampleTicks(evs, recs, { sinceMs: 0, maxActed: 1e9, idle: 1e9 });
  assert.equal(all.length, 20, 'idle >= the idle pool takes every idle tick once');
  assert.equal(new Set(all.map(t => t.id)).size, 20);
});

test('replayTick runs the candidate through its harness adapter (fake spawn) and returns its actions + usage', async () => {
  const dir = mkTmp('ckeval-');
  let seen;
  const spawn = async (cmd, input) => {
    seen = { cmd, input };
    return { code: 0, stdout: J({ result: '{"actions":[{"type":"dispatch","lane":"relief","executor":"codex-sol"}]}', session_id: 's', total_cost_usd: 0.5,
      usage: { input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 900, output_tokens: 40 } }) };
  };
  const r = await replayTick({ adapter: adapterFor('claude'), model: 'claude-sonnet-5-5', effort: 'medium', prompt: 'CONTEXT', dir, tag: 'RUN-1', spawn, exe: 'claude' });
  assert.ok(seen.cmd.args.includes('--tools') && seen.cmd.args[seen.cmd.args.indexOf('--tools') + 1] === '', 'no tools');
  assert.ok(!seen.cmd.args.includes('--remote-control'));
  assert.equal(seen.cmd.args[seen.cmd.args.indexOf('--model') + 1], 'claude-sonnet-5-5');
  assert.equal(seen.input, 'CONTEXT', 'the frozen context goes on stdin (no 32k command line limit)');
  assert.equal(r.actions[0].lane, 'relief');
  assert.equal(r.usage.cache_write, 900);
  assert.equal(r.cost_usd, 0.5);
  assert.ok(fs.existsSync(path.join(dir, 'RUN-1.claude-sonnet-5-5-medium.out.json')));
});

function replayCopy() {
  const d = mkTmp('ckeval-cli-'), st = path.join(d, 'state'), out = path.join(d, 'out');
  fs.mkdirSync(st);
  const tx = path.join(d, 't.jsonl');
  fs.writeFileSync(tx, transcript);
  const evs = [ev(1, 'run', 'start', 'RUN-1', null, { kind: 'checkin' }, 'launcher', '2026-11-08T10:00:00Z'),
    ev(2, 'run', 'end', 'RUN-1', null, { transcript: tx, usage: { cache_read_input_tokens: 5 } }, 'launcher', '2026-11-08T10:05:00Z'),
    ev(3, 'run', 'start', 'RUN-2', 'RUN-1', { kind: 'codex', executor: 'codex-sol', lane: 'relief', stage: 'S1', effort: 'medium' }, 'launcher', '2026-11-08T10:03:00Z')];
  fs.writeFileSync(path.join(st, 'runs.jsonl'), evs.map(J).join('\n') + '\n');
  fs.writeFileSync(path.join(st, 'records.jsonl'), '');
  const lines = [], errs = [];
  const o = { env: { META_ROOT: d }, out: s => lines.push(s), err: s => errs.push(s), now: Date.parse('2026-11-08T12:00:00Z'),
    liveStates: [path.join(d, 'live')], spawn: () => assert.fail('unexpected spawn') };
  return { d, st, out, lines, errs, o, args: ['checkin', '--state', st, '--out', out] };
}

function machine(d) {
  fs.mkdirSync(path.join(d, 'local'));
  fs.writeFileSync(path.join(d, 'local', 'machine.json'), J({ schema: 1, home: d, node: process.execPath, projects: [],
    scheduler: { kind: 'cron', name: 'test', interval_min: 1 }, dash: { port: 0, bind: 'localhost' },
    claude: { exe: 'test-claude', config_dir: d, projects_dir: d }, codex: { exe: 'test-codex' } }));
}

test('norn eval checkin: refuses a live state, replays a state copy through a fake spawn, writes only under --out, resumes', async () => {
  const { d, st, out, o, args } = replayCopy(), before = fs.readdirSync(st).sort();
  machine(d);
  assert.equal(await evalCmd(['checkin', '--state', path.join(d, 'live'), '--out', out], o), 2);
  let calls = 0;
  const spawn = async ({ exe, args }) => {
    calls++;
    assert.equal(exe, 'test-claude');
    assert.equal(args[args.indexOf('--model') + 1], BUILT_IN.defaults.claude_cheap);
    assert.equal(args[args.indexOf('--effort') + 1], 'medium');
    return { code: 0, stdout: J({ result: '```json\n{"actions":[{"type":"dispatch","lane":"relief","stage":"S1","executor":"codex-sol","effort":"medium"}]}\n```', usage: {} }) };
  };
  assert.equal(await evalCmd(args, { ...o, spawn }), 0);
  assert.equal(calls, 1);
  const r = fs.readFileSync(path.join(out, 'results.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(r.length, 1);
  assert.equal(r[0].score.agree, true);
  assert.deepEqual(fs.readdirSync(st).sort(), before, 'the state copy is not written');
  assert.equal(await evalCmd(args, { ...o, spawn }), 0);
  assert.equal(calls, 1, 'a tick already scored for this arm is not replayed again');
});

test('eval checkin: --exe, --model and --effort override the defaults without needing machine.json', async () => {
  const { args, o } = replayCopy(), calls = [];
  const spawn = async cmd => { calls.push(cmd); return { code: 0, stdout: J({ result: '{"actions":[]}' }) }; };
  assert.equal(await evalCmd([...args, '--exe', 'explicit', '--model', 'candidate', '--effort', 'low'], { ...o, spawn }), 0);
  assert.equal(calls.length, 1);
  const { exe, args: flags } = calls[0];
  assert.equal(exe, 'explicit');
  assert.equal(flags[flags.indexOf('--model') + 1], 'candidate');
  assert.equal(flags[flags.indexOf('--effort') + 1], 'low');
});

test('eval checkin: a Codex executor uses the Codex program and its own model', async () => {
  const { d, args, o, out } = replayCopy();
  machine(d);
  const spawn = async ({ exe, args }) => {
    assert.equal(exe, 'test-codex');
    assert.equal(args[args.indexOf('-m') + 1], BUILTIN['codex-sol'].model);
    assert.equal(args[args.indexOf('-s') + 1], 'read-only');
    fs.writeFileSync(args[args.indexOf('-o') + 1], '{"actions":[]}');
    return { code: 0, stdout: '' };
  };
  assert.equal(await evalCmd([...args, '--executor', 'codex-sol'], { ...o, spawn }), 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'results.jsonl'), 'utf8')).error, null);
});

for (const [why, flags, error] of [
  ['missing machine configuration', [], /claude.*--exe/],
  ['typed provider even with an executable', ['--executor', 'custom', '--exe', 'explicit'], /custom.*provider/i],
  ['--exe followed by --dry', ['--exe', '--dry'], /--exe needs a value/],
]) test(`eval checkin refuses ${why} before scheduling ticks`, async () => {
  const { args, o, out, lines, errs } = replayCopy();
  assert.equal(await evalCmd([...args, ...flags], o), 2);
  assert.match(errs.at(-1), error);
  assert.deepEqual(lines, []);
  assert.ok(!fs.existsSync(out));
});

test('S12 (m) norn eval checkin --dry: another built-in executor is replayed on its own default model; Claude Code keeps the cheap id', async () => {
  const first = async (...x) => {
    const { args, o, lines } = replayCopy();
    assert.equal(await evalCmd([...args, ...x, '--dry'], o), 0);
    assert.match(lines[1], /^RUN-1 .* chars /);
    return lines[0];
  };
  assert.ok((await first('--executor', 'codex-sol')).startsWith(`eval checkin codex-sol:${BUILTIN['codex-sol'].model}:medium:`));
  assert.ok((await first()).startsWith(`eval checkin claude:${BUILT_IN.defaults.claude_cheap}:medium:`));
});

// META-ROADMAP S3 (SPEC sec. 3 check-in duty 1): a new owner directive lands on the roadmap the SAME tick (`norn road add --from
// DIR-n` / `norn road link RM-n dir:DIR-n`); a tick that leaves it unplaced is a recoverable duty miss (it shows under Unplaced)
test('eval: new DIR -> roadmap item the same tick (road writes are actions, the baseline records them, a miss is a duty item)', () => {
  for (const c of ['node norn.mjs road add --from DIR-5 --theme RM-1', 'norn road link RM-2 dir:DIR-5', 'norn road move RM-2 --first --ref DEC-1'])
    assert.ok(isActionCall('Bash', { command: c }), c);
  for (const c of ['norn road audit', 'node norn.mjs road show RM-2', 'norn road list --json', 'norn road next', 'node norn.mjs road next --json']) assert.equal(isActionCall('Bash', { command: c }), null, c);
  const at = '2026-11-08T10:00:00Z', early = '2026-11-08T09:00:00Z';
  const recs = [
    ev(10, 'item', 'create', 'RM-1', null, { title: 'Core', kind: 'theme' }, 'controller', early),
    ev(11, 'directive', 'create', 'DIR-5', null, { text: 'a new wish', via: 'chat' }, 'owner', early),
    ev(12, 'directive', 'create', 'DIR-6', null, { text: 'an old one, placed', via: 'chat' }, 'owner', early),
    ev(13, 'item', 'create', 'RM-2', null, { title: 'old', kind: 'item', parent: 'RM-1', links: ['dir:DIR-6'] }, 'controller', early),
    ev(14, 'item', 'create', 'RM-3', 'RUN-1', { title: 'a new wish', kind: 'item', parent: 'RM-1', links: ['dir:DIR-5'] }, 'checkin', at),
  ];
  const b = baselineActions(recs, runEvs, 'RUN-1');
  assert.deepEqual(b.actions.filter(a => a.op === 'road'), [{ type: 'record', op: 'road', id: 'DIR-5' }]);
  const c = tickContext(runEvs, { at, recEvs: recs });
  assert.deepEqual(c.unplacedDirs, ['DIR-5'], 'active at the tick start, no item links it yet');
  assert.deepEqual(tickContext(runEvs, { at, recEvs: recs.filter(e => e.kind !== 'item') }).unplacedDirs, [], 'no roadmap yet: no duty');
  const road = { type: 'record', op: 'road', id: 'DIR-5' };
  assert.equal(scoreTick(b.actions.filter(a => a.op === 'road'), [road], c).agree, true);
  const miss = scoreTick([road], [], c);
  assert.equal(miss.agree, false);
  assert.deepEqual(miss.items.map(i => [i.key, i.side, i.class]), [['road:DIR-5', 'duty', 'recoverable']]);
  assert.match(miss.items[0].why, /roadmap the same tick/);
  assert.equal(scoreTick([], [], c).items[0]?.side, 'duty', 'a baseline that missed it too is still a duty miss');
  assert.match(ANSWER_FORM, /"op": "[^"]*road/);
});

test('findBudget ends when the brace scan reaches the first character (a result that starts with "{" and holds no budget object)', () => {
  assert.equal(findBudget({ steps: [{ result: '{"note": "max_codex"' }] }), null);
  assert.equal(findBudget({ steps: [{ result: '{"x": 1} then "max_codex" without an object' }, { result: 'budget {"max_codex": 5}' }] }).max_codex, 5);
});

// lanes-planned S5 (notes/lanes-planned/PLAN.md 5.3): new work from the roadmap starts in the one order `norn road next` prints (a read,
// not an action), so the check-in's 2i reads it there and no longer in `norn road list`, which has no order
test('CHECKIN.md 2i reads the start order from norn road next, not norn road list', () => {
  const md = fs.readFileSync(new URL('../engine/prompts/CHECKIN.md', import.meta.url), 'utf8'), s = md.slice(md.indexOf('## 2i.'), md.indexOf('\n## ', md.indexOf('## 2i.') + 1));
  assert.match(s, /`META road next`/);
  assert.doesNotMatch(s, /road list/);
});

// DWARVES S5 (1.4 Review): the review a check-in writes per run also rules each lesson the run proposed for its dwarf's memory - accept /
// promote (with the doc) / reject, each with its why and its DEC cited in the review - before any run reads it
test('CHECKIN.md 2 rules each pending dwarf lesson of the run: accept / promote --doc / reject, each with --why, the DEC in --refs', () => {
  const md = fs.readFileSync(new URL('../engine/prompts/CHECKIN.md', import.meta.url), 'utf8'), s = md.slice(md.indexOf('## 2. '), md.indexOf('\n## 2b.'));
  assert.match(s, /`META dwarf lesson list --pending --run RUN-n`/);
  for (const v of ['accept', 'reject']) assert.match(s, new RegExp(`\`META dwarf lesson ${v} <dwarf>#<n> --why W\``), v);
  assert.match(s, /`META dwarf lesson promote <dwarf>#<n> --doc <repo path> --why W`/);
  assert.ok(s.indexOf('dwarf lesson list') < s.indexOf('META runs review RUN-n'), 'ruled before the run is marked reviewed');
  assert.match(s, /--refs/);
});

// readable-text S9 (notes/readable-text/PLAN.md 5, DEC-b-392): the writers get one rule, the same sentence in the check-in, the controller
// and the headless worker prompt, so a long record text arrives as a lead and a list; read by every run, so all three cost <= 60 words
// S9b (DEC-b-399): the worker's copy is HEADLESS_CORE, the line every harness hands its worker (HEADLESS.txt is read by no live worker)
test('the writers\' rule: CHECKIN.md, CONTROLLER.md and HEADLESS_CORE carry one sentence for texts over 400 characters, <= 60 words in all', () => {
  const flat = f => (f === 'HEADLESS_CORE' ? HEADLESS_CORE : fs.readFileSync(new URL(`../engine/prompts/${f}`, import.meta.url), 'utf8')).replace(/\s+/g, ' ');
  const words = s => s.split(' ').filter(Boolean).length;
  let all = 0;
  for (const f of ['CHECKIN.md', 'CONTROLLER.md', 'HEADLESS_CORE']) {
    const m = flat(f).match(/[^.:]*\b400 characters\b[^.]*\./g) || [];
    assert.equal(m.length, 1, `${f}: one sentence names the 400 characters`);
    assert.match(m[0], /lead sentence/, f);
    assert.match(m[0], /\blist\b/, f);
    assert.match(m[0], /files and commands in code spans/, f);
    all += words(m[0].replace(/^\s*-\s/, ''));   // a list marker is no word of the rule
  }
  assert.ok(all <= 60, `the rule costs ${all} words in all`);
});

// rate-override S2 (DEC-b-200): both rendered check-in prompts say a lift line in STATUS is the owner's word, and a check-in never lifts
test('the rendered check-in prompts (full and minor) hold the rate lift sentence', () => {
  const state = mkTmp('meta-ck-lift-'), p = { name: 'p', root: state, state };
  for (const template of [undefined, CHECKIN_MINOR_PROMPT]) {
    const txt = checkinText(p, template ? { template } : {});
    assert.match(txt, /`- rate hold lifted: \.\.\.` line in STATUS is the owner's word[^\n]*RATE_OK=1[^\n]*near the cap[^\n]*a check-in never runs `norn rate lift`/, template ?? 'CHECKIN.md');
  }
});

// the prompt sends Claude work to "a lane in policy.critical_lanes": the line above it names them, and says so when there is none
test('the rendered check-in prompt names the project\'s critical lanes', () => {
  const state = mkTmp('norn-ck-critical-'), text = policy => checkinText({ name: 'p', root: state, state, policy });
  assert.match(text({ critical_lanes: ['release', 'importer'] }), /^- POLICY .* policy\.critical_lanes: release, importer\. <!-- policy:checkin -->$/m);
  assert.match(text(undefined), /^- POLICY .* policy\.critical_lanes: none\. <!-- policy:checkin -->$/m);
});
