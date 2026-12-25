// S5 status + tick + scheduler (META-GENERAL-DESIGN D13, 3.6, 12-S5): temp dirs only, FAKE claude only, no live scheduler.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { spendSince, jsonSpendSince } from '../engine/lib/usage.mjs';
import { buildStatus, ciMainLine, weeklyEstimate, weeklyCalib, perPctFrom, weekReset, modelReadings, readingWindow, accountSpend } from '../engine/lib/status.mjs';
import { renderCheckin, tick } from '../engine/lib/tick.mjs';
import { POLICY_DEFAULTS } from '../engine/lib/policy.mjs';
import { main } from '../engine/bin/norn.mjs';
import { ADAPTERS, adapterFor, realIo } from '../engine/lib/sched/index.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { STALE_MS } from '../engine/lib/heartbeat.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, 'fixtures', 'status');
const GOLD = path.join(HERE, 'golden', 'sched');
const META = path.join(HERE, '..', 'engine', 'bin', 'norn.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// the deadline runs on the monotonic clock: a wall-clock step (the WSL runner's clock steps ~16 s) never expires it early
async function waitFor(fn, ms = 20000) {
  const t0 = performance.now();
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); }
}
const tmp = p => mkTmp(p);
const readBudget = () => JSON.parse(fs.readFileSync(path.join(FIX, 'BUDGET.json'), 'utf8').replace(/^\uFEFF/, ''));
const LINES = fs.readFileSync(path.join(FIX, 'transcript.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

// fixture transcript re-timed so its last record is `endAgoMin` before now; `tag` renames ids (a distinct session)
function transcript(file, endAgoMin, tag = '', mtime = new Date()) {
  const last = Date.parse(LINES.at(-1).timestamp), shift = Date.now() - endAgoMin * 60000 - last;
  const out = LINES.map(j => JSON.stringify({ ...j, timestamp: new Date(Date.parse(j.timestamp) + shift).toISOString(), requestId: j.requestId + tag, message: { ...j.message, id: j.message.id + tag } }));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out.join('\n') + '\n{"type":"user","message":{"content":"no usage"}}\nnot json "usage"\n');
  fs.utimesSync(file, mtime, mtime);
}

const grab = (txt, re) => { const m = txt.match(re); assert.ok(m, `no ${re} in\n${txt}`); return m; };
const num = s => Number(s.replace(/,/g, ''));

test('usage: offset-cached transcript reader = tokens.js semantics, re-reads only appended bytes', () => {
  const t = tmp('meta-usage-');
  const f = path.join(t, 'p', 'C--x', 'a.jsonl');
  transcript(f, 10);
  const since = Date.now() - 3600000, cacheFile = path.join(t, 'usage-cache.json');
  const dedup = new Map(); for (const j of LINES) dedup.set(j.message.id + ':' + j.requestId, j.message.usage.cache_read_input_tokens);
  const want = [...dedup.values()].reduce((a, b) => a + b, 0);
  const r1 = spendSince(path.join(t, 'p'), since, { cacheFile });
  assert.equal(r1.cr, want);
  assert.equal(r1.bytesRead, fs.statSync(f).size);
  const extra = JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), requestId: 'r-new', message: { id: 'm-new', usage: { cache_read_input_tokens: 1000 } } }) + '\n';
  fs.appendFileSync(f, extra + '{"partial": "usage"');      // a torn last line is not consumed yet
  const r2 = spendSince(path.join(t, 'p'), since, { cacheFile });
  assert.equal(r2.cr, want + 1000);
  assert.equal(r2.bytesRead, Buffer.byteLength(extra));
  assert.equal(spendSince(path.join(t, 'p'), Date.now() - 60000, { cacheFile }).cr, 1000, 'window filter by record timestamp');
  fs.writeFileSync(f, extra);                                  // rewritten (smaller) file -> read from 0
  assert.equal(spendSince(path.join(t, 'p'), since, { cacheFile }).cr, 1000);
  assert.deepEqual(jsonSpendSince([path.join(t, 'none', '*.json')], 0), { usd: 0, cr: 0, usdByFamily: {} });
});


function project(t, extra = {}) {
  const root = path.join(t, 'root'), state = path.join(t, 'state', 'demo');
  fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(state, { recursive: true });
  const rules = path.join(t, 'RULES.md'); fs.writeFileSync(rules, 'rule 1\n');
  const extraF = path.join(t, 'CHECKIN-demo.md'); fs.writeFileSync(extraF, '## demo extra\n- ledger {{ledger}}\n');
  return { name: 'demo', root, state, file: path.join(t, 'project.json'), ledger: path.join(t, 'progress.md'), briefs_dir: t,
    rules_read_whole: [rules], checkin_extra: extraF, checkin: { cwd: root, add_dirs: [t] }, views: {}, ...extra };
}

// a check-in that started at ms and ended a minute later
function checkinAt(state, ms) {
  const { id } = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'claude', lane: 'checkin' } }, { now: () => new Date(ms) });
  record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { now: () => new Date(ms + 60000) });
}

function startPools(state) {
  for (const [kind, executor, harness] of [['codex', 'codex-sol', 'codex'], ['agy', 'agy', 'agy'], ['provider', 'acme', 'codex'], ['provider', 'beta', 'agy']])
    record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind, executor, harness, lane: executor } });
}

test('status: stored provider harnesses do not add to Codex or agy counts', () => {
  const t = tmp('status-pools-'), { state } = project(t);
  startPools(state);
  const { text } = buildStatus({ state, project: 'demo', budget: { ...readBudget(), max_agy: 3 }, providers: { acme: {}, beta: {} },
    projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(t, 'uc.json') });
  assert.deepEqual(text.match(/^- (?:codex exec|agy) runs: .*$/gm), ['- codex exec runs: 1 / cap 2', '- agy runs: 1 / cap 3']);
  assert.match(text, /own-account executors .*acme=1 .*beta=1 /);
});

test('status strip: stored provider harnesses do not add to Codex or agy counts', async () => {
  const f = await fixture();
  try {
    startPools(f.pb.state);
    const { norn } = (await f.get(`/api/strip?project=${f.pb.name}`)).data.headcount, row = norn.projects.find(p => p.project === f.pb.name), own = Object.fromEntries(norn.own.map(x => [x.name, x.n]));
    assert.deepEqual([row.codex, row.own, own.agy, own.acme, own.beta], [1, 3, 1, 1, 1]);
  } finally { await f.done(); }
});

test('status: runs of all projects vs caps, NEW since the last check-in, Records block, lost sweep', async () => {
  const t = tmp('meta-st2-');
  const p = project(t);
  const other = path.join(t, 'state', 'other'); fs.mkdirSync(other, { recursive: true });
  const live = record(other, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'x', worktree: t, brief: 'b' } });
  fs.mkdirSync(path.join(other, 'hb'), { recursive: true }); fs.writeFileSync(path.join(other, 'hb', live.id + '.hb'), '{}');
  const ended = record(p.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'codex', executor: 'codex-sol', lane: 'y', worktree: t, brief: 'b', notes: path.join(t, 'N.md') } });
  fs.writeFileSync(path.join(t, 'N.md'), '## S\nx\n## DONE\n');
  record(p.state, { kind: 'run', ev: 'end', id: ended.id, by: 'launcher', data: { exit: 0, outcome: 'done' } });
  const dead = record(p.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'z', worktree: t, brief: 'b' } }, { now: () => new Date(Date.now() - 600000) });
  record(p.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'pick one', lane: 'y', options: [], blocks: [] } });
  checkinAt(p.state, Date.now() - 3600000);
  const s = buildStatus({ state: p.state, project: 'demo', budget: { ...readBudget(), max_claude_workers: 3 }, projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(t, 'uc.json') });
  assert.match(s.text, /^- claude workers alive: 1 \/ cap 3$/m);
  assert.match(s.text, /^- codex exec runs: 0 \/ cap 2$/m);
  assert.match(s.text, new RegExp(`^- NEW \\*\\*${ended.id}\\*\\* y codex-sol: EXITED outcome=done exit=0`, 'm'));
  assert.match(s.text, /^  - NOTES L3: ## DONE$/m);
  assert.equal(loadState(p.state).items[dead.id].state, 'lost');
  assert.match(s.text, /^## Records$/m);
  assert.match(s.text, /^- Q-1 open .*pick one/m);
  assert.match(s.text, new RegExp(`^- ${ended.id} exited unreviewed`, 'm'));
  // DEC-a-679: a reviewed run that is not NEW is one line; paths are relative to STATE; no NOTES file = no NOTES line; a directive shows 80 chars
  const old = record(p.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'w', worktree: t, brief: path.join(p.state, 'briefs', 'b.md'), log: path.join(p.state, 'logs', 'w.log') } }, { now: () => new Date(Date.now() - 7200000) });
  record(p.state, { kind: 'run', ev: 'end', id: old.id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { now: () => new Date(Date.now() - 7100000) });
  record(p.state, { kind: 'run', ev: 'review', id: old.id, by: 'checkin', data: { refs: ['DEC-1'] } }, { now: () => new Date(Date.now() - 7000000) });
  const fresh = record(p.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'v', worktree: t, brief: path.join(p.state, 'briefs', 'v.md'), log: path.join(p.state, 'logs', 'v.log'), notes: path.join(t, 'none.md') } });
  fs.mkdirSync(path.join(p.state, 'hb'), { recursive: true }); fs.writeFileSync(path.join(p.state, 'hb', fresh.id + '.hb'), '{}');
  record(p.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'x'.repeat(200) + '\nsecond line', via: 'cli' } });
  record(p.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'held' } }); record(p.state, { kind: 'lane', ev: 'park', id: 'L:held', by: 'controller', data: { why: 'waits for the design' } });
  record(p.state, { kind: 'lane', ev: 'claim', id: 'L:held', by: 'controller', data: { until: new Date(Date.now() + 1800000).toISOString(), why: 'norn_decision_add on lane held' } });
  record(p.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'ran out long ago', via: 'cli', expires_utc: '2026-01-01T00:00:00Z' } });
  const gone = (kind, ev, by, data, ago) => record(p.state, { kind, ev, by, data, ...(ev === 'archive' ? { id: 'L:gone' } : {}) }, { now: () => new Date(Date.now() - ago * 60000) });
  gone('lane', 'create', 'controller', { name: 'gone' }, 9); gone('directive', 'create', 'owner', { text: 'for a lane that is archived', via: 'cli', scope: ['gone'] }, 9); gone('lane', 'archive', 'controller', { why: 'landed' }, 1);
  const s2 = buildStatus({ state: p.state, project: 'demo', budget: { ...readBudget(), max_claude_workers: 3 }, projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(t, 'uc.json') });
  assert.match(s2.text, new RegExp(`^- ${old.id} w exited/done\\r?$`, 'm'));
  assert.doesNotMatch(s2.text, new RegExp(`\\*\\*${old.id}\\*\\*`));
  assert.match(s2.text, new RegExp(`^- \\*\\*${fresh.id}\\*\\* v claude: RUNNING since .* \\| brief briefs/v\\.md\\r?$`, 'm'));
  assert.match(s2.text, /^  - log logs\/v\.log\r?$/m);
  assert.doesNotMatch(s2.text, /no NOTES/);
  assert.match(s2.text, new RegExp(`^- DIR-\\d+ active: ${'x'.repeat(80)}\\r?$`, 'm'));
  assert.match(s2.text, /^- directives in force: 1 \(listed under ## Records; [^)]*\); 2 more are over, /m, 'one ran out, one was given to a lane that is archived');
  assert.doesNotMatch(s2.text, /ran out long ago|for a lane that is archived/, 'what binds nobody is not listed as binding');
  assert.equal(s2.text.match(/^- L:held parked: (.*?)\r?$/m)?.[1], 'waits for the design', 'why it is parked, not why somebody claimed it since');
});

test('STATUS caps: the usage rate cap is listed where it holds a start, not under API billing, which has no weekly limit to run into', () => {
  const t = tmp('meta-st-caps-'), p = project(t);
  const caps = b => buildStatus({ state: p.state, project: 'demo', budget: { ...readBudget(), ...b }, projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(t, 'uc.json') }).text.match(/^- caps: (.*?)\r?$/m)[1];
  assert.equal(caps({}), 'max_claude_workers=8; max_codex=2; max_astra=0; max_sol=2; usage_rate_cap_pct_per_h=0.43');
  assert.equal(caps({ billing: 'api' }), 'max_claude_workers=8; max_codex=2; max_astra=0; max_sol=2');
});

// the header said "since the last tick 12-23 17:05" for hours: that was the last check-in, the tick ran every 15 min; and "full: ... unreviewed" over 3 of 10 unreviewed runs
test('STATUS ## Runs: the header names the 12 h it looks back and the last check-in, whose start decides what is NEW; an older unreviewed run stands under ## Records', () => {
  const t = tmp('meta-st-runs-'), p = project(t), T = Date.parse('2026-12-07T12:00:00Z'), h = 3600000;
  const ended = ago => { const r = record(p.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'w', worktree: t, brief: 'b' } }, { now: () => new Date(T - (ago + 1) * h) });
    record(p.state, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { now: () => new Date(T - ago * h) }); return r.id; };
  const old = ended(20), before = ended(5), after = ended(3);
  const st = () => buildStatus({ state: p.state, project: 'demo', budget: readBudget(), projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(t, 'uc.json'), now: new Date(T) }).text;
  const head = last => `## Runs (running, or touched in the last 12 h; NEW = ended since the last check-in ${last}; in full: running, NEW, unreviewed; an older unreviewed run: ## Records; paths relative to STATE; caps count the live runs of every project)`;
  const runs = text => text.split('\r\n## Runs')[1].split('\r\n- claude workers')[0].split('\r\n').filter(l => l.includes(' w claude: ')).map(l => l.split(' w claude: ')[0]);
  assert.ok(st().includes(head('(none yet)')), st().match(/^## Runs.*$/m)[0]);
  assert.deepEqual(runs(st()), [`- NEW **${before}**`, `- NEW **${after}**`]);
  checkinAt(p.state, T - 4.5 * h);
  assert.ok(st().includes(head('2026-12-07T07:30Z')), st().match(/^## Runs.*$/m)[0]);
  assert.deepEqual(runs(st()), [`- **${before}**`, `- NEW **${after}**`]);
  assert.match(st(), new RegExp(`^- ${old} exited unreviewed w done\\r?$`, 'm'));
  assert.match(fs.readFileSync(path.join(HERE, '..', 'engine', 'prompts', 'CHECKIN.md'), 'utf8'), /"## Runs" shows the runs of the last 12 h:/, 'the prompt says the same');
});

test('STATUS prints the speed reading\'s verdict with its age under the workers line; no reading, no line', () => {
  const t = tmp('meta-st-speed-'), p = project(t), now = new Date('2026-12-07T12:00:00Z');
  const st = o => buildStatus({ state: p.state, project: 'demo', budget: { ...readBudget(), max_claude_workers: 4 }, projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(t, 'uc.json'), now, ...o }).text;
  assert.doesNotMatch(st(), /worker speed/, 'no reading: no line');
  const reading = verdict => JSON.stringify({ v: 1, at: '2026-12-07T09:00:00Z', hours: 168, projects: ['demo'], verdict, groups: [] });
  fs.writeFileSync(path.join(t, 'state', 'speed-reading.json'), reading({ lock: 'cargo-build', pct: 22, workers: 4, runs: 9 }));
  assert.match(st(), /^- claude workers alive: 0 \/ cap 4\r?\n- worker speed \(norn speed, 3 h ago, 168 h\): cargo-build waits are 22 % of wall at 4 workers \(9 runs\)\r?$/m);
  fs.writeFileSync(path.join(t, 'state', 'speed-reading.json'), reading(null));
  assert.match(st(), /^- worker speed \(norn speed, 3 h ago, 168 h\): no lock over 15 %\r?$/m);
  fs.writeFileSync(path.join(t, 'state', 'speed-reading.json'), '{ torn');
  assert.doesNotMatch(st(), /worker speed/, 'a torn reading: no line');
});

test('STATUS marks a speed reading over 48 h old `stale` after its age and leaves out its verdict', () => {
  const t = tmp('meta-st-speedold-'), p = project(t), now = new Date('2026-12-07T12:00:00Z');
  const st = () => buildStatus({ state: p.state, project: 'demo', budget: { ...readBudget(), max_claude_workers: 4 }, projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(t, 'uc.json'), now }).text;
  const put = at => fs.writeFileSync(path.join(t, 'state', 'speed-reading.json'), JSON.stringify({ v: 1, at, hours: 168, projects: ['demo'], verdict: { lock: 'cargo-build', pct: 22, workers: 4, runs: 9 }, groups: [] }));
  put('2026-12-04T12:00:00Z');
  assert.match(st(), /^- worker speed \(norn speed, 3 d ago, stale: the tick refreshes it daily\)\r?$/m);
  assert.doesNotMatch(st(), /cargo-build/, 'a stale reading sets no cap');
  put('2026-12-05T13:00:00Z');   // 47 h: still the verdict
  assert.match(st(), /^- worker speed \(norn speed, 47 h ago, 168 h\): cargo-build waits are 22 %/m);
});

test('CHECKIN rendering: generic prompt + project extra, every placeholder filled', () => {
  const t = tmp('meta-ck-');
  const p = project(t);
  const out = renderCheckin(p, { budgetFile: path.join(t, 'budget.json') });
  const txt = fs.readFileSync(out, 'utf8');
  assert.equal(out, path.join(p.state, 'CHECKIN.rendered.md'));
  assert.doesNotMatch(txt, /\{\{/);
  assert.match(txt, /norn status/);
  assert.match(txt, /## demo extra\n- ledger .*progress\.md/);
  assert.ok(txt.includes(path.join(t, 'RULES.md').replace(/\\/g, '/')) || txt.includes(path.join(t, 'RULES.md')));
  // kestrel's CHECKIN-kestrel.md content: norn-projects tests/owner-config.test.mjs (META-ONBOARD S6)
  const gen = fs.readFileSync(path.join(HERE, '..', 'engine', 'prompts', 'CHECKIN.md'), 'utf8');
  for (const s of ['OVERNIGHT', 'Fable', 'kestrel', 'worker.ps1', 'codex-impl.sh', 'OWNER-QUESTIONS.md']) assert.ok(!gen.includes(s), `generic CHECKIN.md mentions ${s}`);
  // a pass with every lane done must still start the roadmap's `now` stages and the directives with no action (it said "no queued work")
  assert.match(txt, /^## 2i\. New work from the roadmap and the directives/m);
  assert.match(txt, /Directives of the last 72 h with no action/); assert.match(txt, /horizon `now`/); assert.match(txt, /--queue/);
  assert.match(txt, /The critical path = .*policy\.critical_lanes/);
});

test('CHECKIN rendering: the context marks are policy.context.checkin (the row that holds the run), never fixed numbers nor the chat\'s row', () => {
  const t = tmp('meta-ck-ctx-'), p = project(t);
  const marks = context => fs.readFileSync(renderCheckin({ ...p, policy: { ...p.policy, context } }, {}), 'utf8').match(/^Your context: .*$/m)?.[0];
  const c = POLICY_DEFAULTS.context.checkin;
  assert.equal(marks({ controller: { no_new_step_k: 11, handoff_k: 22, hard_max_k: 33 } }), `Your context: start no new step past ~${c.no_new_step_k}k; hand off at ~${c.handoff_k}k; never past ~${c.hard_max_k}k.`);
  assert.equal(marks({ checkin: { no_new_step_k: 41, handoff_k: 52, hard_max_k: 63 } }), 'Your context: start no new step past ~41k; hand off at ~52k; never past ~63k.');
});

test('tick: PAUSED exits first; dry tick launches the check-in as RUN kind checkin (FAKE claude); second tick sees it running', async () => {
  const t = tmp('meta-tick-');
  const p = project(t);
  const budget = { ...readBudget(), calib_time_utc: new Date().toISOString() };
  const machine = { claude: { exe: 'never-used', projects_dir: path.join(t, 'none') } };
  // staleness is not under test here: the production threshold (a 3 s one made a 16 s wall-clock step on the WSL runner read the
  // live check-in as lost, and the second tick launched RUN-2)
  const base = { project: p, machine, budget, budgetFile: path.join(t, 'budget.json'), reason: 'test', dry: true, hbMs: 150, staleMs: STALE_MS };
  fs.writeFileSync(path.join(p.state, 'PAUSED'), '');
  let r = tick(base);
  assert.equal(r.code, 0); assert.match(r.msg, /PAUSED/);
  assert.ok(!fs.existsSync(path.join(p.state, 'STATUS.md')), 'PAUSED exits before status');
  fs.unlinkSync(path.join(p.state, 'PAUSED'));
  r = tick({ ...base, fakeMs: 1500 });
  assert.equal(r.code, 0, r.msg); assert.match(r.msg, /RUN-1/);
  assert.ok(fs.existsSync(path.join(p.state, 'STATUS.md')));
  const run = loadState(p.state).items['RUN-1'];
  assert.equal(run.data.kind, 'checkin'); assert.equal(run.data.executor, 'fake'); assert.equal(run.data.lane, 'checkin');
  assert.equal(run.data.worktree, p.root);
  const r2 = tick(base);
  assert.equal(r2.code, 0); assert.match(r2.msg, /check-in RUN-1 running/);
  const end = await waitFor(() => { const i = loadState(p.state).items['RUN-1']; return i.state === 'exited' && settled(i) && i; });
  assert.equal(end.history.at(-1).data.outcome, 'done');
  assert.equal(Object.values(loadState(p.state).items).filter(i => i.kind === 'run').length, 1, 'check-in exit triggers no tick, no resume');
  fs.writeFileSync(path.join(p.state, 'tick.lock'), 'held');
  assert.match(tick(base).msg, /lock held/);
  // sappers-faults S1: a lock record of a dead pid on this machine is taken over at once (fresh mtime); a live pid or another host is held
  const lockAt = rec => fs.writeFileSync(path.join(p.state, 'tick.lock'), JSON.stringify({ ts: new Date().toISOString(), start: 0, reason: 'x', ...rec }));
  const dead = spawnSync(process.execPath, ['-e', '0'], { stdio: 'ignore', windowsHide: true }).pid;
  lockAt({ pid: process.pid, host: os.hostname() });
  assert.match(tick(base).msg, /lock held/);
  lockAt({ pid: dead, host: os.hostname() + '-other' });
  assert.match(tick(base).msg, /lock held/);
  assert.match(fs.readFileSync(path.join(p.state, 'tick.log'), 'utf8'), /lock held \(0 min\) - exit/, 'a held exit is logged');
  lockAt({ pid: dead, host: os.hostname() });
  assert.doesNotMatch(tick(base).msg, /lock held/);
  assert.match(fs.readFileSync(path.join(p.state, 'tick.log'), 'utf8'), new RegExp(`tick lock of pid ${dead} \\(dead\\) taken over`));
});

test('norn tick / norn status CLI on a project (dry), norn runs --unreviewed + review', async () => {
  const t = tmp('meta-tickcli-');
  const root = path.join(t, 'root'); fs.mkdirSync(root);
  const pj = path.join(t, 'project.json');
  fs.writeFileSync(pj, JSON.stringify({ schema: 1, name: 'demo', title: 'demo', root: root.replace(/\\/g, '/'), ledger: '${root}/progress.md', briefs_dir: '${root}', checkin: { cwd: '${root}' } }));
  const env = { ...process.env, META_ROOT: t, META_HB_MS: '150', CLAUDE_CONFIG_DIR: path.join(t, 'claude') };
  // usage-priced S1: a budget still holding the old cache-read key loses it on the first tick (the one-time migration step)
  const bf = path.join(t, 'local', 'budget.json');
  fs.mkdirSync(path.join(t, 'local')); fs.writeFileSync(bf, JSON.stringify({ ...readBudget(), cacheR_per_pct: 4e7 }));
  let r = spawnSync(process.execPath, [META, 'status', '--project', pj], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^status -> .*STATUS\.md \(rate [\d.]+ %\/h, claude alive 0, codex 0\)/);
  r = spawnSync(process.execPath, [META, 'tick', '--project', pj, '--dry', '--reason', 'cli'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /check-in RUN-1/);
  for (const f of fs.readdirSync(t, { recursive: true }).filter(f => path.basename(f) === 'usage-cache.json')) assert.ok(fs.statSync(path.join(t, f)).size < 1000, `${f}: no transcript of the machine's owner is read`);
  assert.match(r.stdout, /^tick: .*budget\.json: dropped cacheR_per_pct 40000000 \(usd_per_pct 8\.18 already set\)/m);
  assert.deepEqual(JSON.parse(fs.readFileSync(bf, 'utf8')), readBudget(), 'the old key gone, the rest as it was');
  const state = path.join(t, 'state', 'demo');
  await waitFor(() => loadState(state).items['RUN-1']?.state === 'exited' && settled(loadState(state).items['RUN-1']));
  r = spawnSync(process.execPath, [META, 'runs', '--unreviewed', '--project', pj], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /RUN-1 +exited +done +unknown +checkin/);   // the 4th column: its closure state (closure.mjs)
  r = spawnSync(process.execPath, [META, 'runs', 'review', 'RUN-1', '--refs', 'Q-1', '--as', 'checkin', '--project', pj], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  r = spawnSync(process.execPath, [META, 'runs', '--unreviewed', '--project', pj], { env, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '');
});

const SCHED = { name: 'norn-tick', interval_min: 15, node: '/opt/node/bin/node', meta: '/srv/norn', home: '/srv/hm' };
test('scheduler goldens per OS (dry render: nothing installed)', () => {
  assert.deepEqual(Object.keys(ADAPTERS).sort(), ['cron', 'launchd', 'systemd', 'windows-task']);
  for (const kind of Object.keys(ADAPTERS)) {
    const o = kind === 'windows-task' ? { ...SCHED, node: 'C:/Program Files/nodejs/node.exe', meta: 'C:/norn', home: 'C:/home', user: 'HOST\\owner' } : SCHED;
    const plan = adapterFor(kind).plan(o);
    const flat = plan.files.map(f => `=== ${f.path}\n${f.content}`).join('') + plan.install.map(c => '$ ' + c.join(' ')).join('\n') + '\n--- remove\n' + plan.remove.map(c => '$ ' + c.join(' ')).join('\n') + '\n';
    const g = path.join(GOLD, kind + '.txt');
    if (process.env.META_UPDATE_GOLDEN) { fs.mkdirSync(GOLD, { recursive: true }); fs.writeFileSync(g, flat); }
    assert.equal(flat, fs.readFileSync(g, 'utf8'), kind);
  }
  const x = adapterFor('windows-task').plan({ ...SCHED, user: 'H\\o' }).files.find(f => f.path.endsWith('.task.xml')).content;
  for (const s of ['<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>', '<Hidden>true</Hidden>', '<ExecutionTimeLimit>PT55M</ExecutionTimeLimit>',
    '<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>', '<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>', '<Interval>PT15M</Interval>']) assert.ok(x.includes(s), s);
});

// proc-hygiene (8): the PowerShell action opened an empty Terminal window for every tick. The task runs wscript //B on a generated
// .vbs whose Run passes 0 (no window) and True (wait: IgnoreNew + the 55 min limit hold); doctor warns on a task still on PowerShell.
test('windows task: the action is wscript //B on local/<task>.vbs; the vbs runs the tick hidden (0) and waits (True); old action detected', async () => {
  const { oldAction } = await import('../engine/lib/sched/win.mjs');
  const { windowedSchedLines } = await import('../engine/lib/setup.mjs');
  const o = { ...SCHED, node: 'C:/Program Files/nodejs/node.exe', meta: 'C:/my norn', user: 'H\\o' };
  const p = adapterFor('windows-task').plan(o);
  const vbs = p.files.find(f => f.path === 'C:/my norn/local/norn-tick.vbs'), xml = p.files.find(f => f.path.endsWith('.task.xml')).content;
  assert.ok(vbs && vbs.encoding === 'utf16le', 'the vbs is generated (UTF-16: any path)');
  assert.match(xml, /<Command>wscript\.exe<\/Command><Arguments>\/\/B \/\/NoLogo &quot;C:\\my norn\\local\\norn-tick\.vbs&quot;<\/Arguments>/);
  assert.doesNotMatch(xml, /powershell/i);
  assert.equal(vbs.content.split('\n')[1], 'CreateObject("WScript.Shell").Run """C:\\Program Files\\nodejs\\node.exe"" ""C:\\my norn\\engine\\bin\\norn.mjs"" tick --reason schedule", 0, True');
  assert.ok(p.remove.some(c => c[0] === 'rm' && c[1] === vbs.path), 'remove deletes the vbs too');
  assert.equal(oldAction(xml), false);
  const oldXml = '<Exec><Command>powershell.exe</Command><Arguments>-WindowStyle Hidden -Command "&amp; node norn.mjs tick"</Arguments></Exec>';
  assert.equal(oldAction(oldXml), true);
  const io = xmlOut => ({ run: () => ({ status: 0, stdout: xmlOut }) });
  const machine = { scheduler: { kind: 'windows-task', name: 'norn-tick-1', interval_min: 15 }, node: o.node, home: 'C:/h' };
  assert.match(windowedSchedLines({ machine, meta: o.meta, io: io(oldXml) })[0], /task 'norn-tick-1' still starts the tick through powershell\.exe.*norn sched install/);
  assert.deepEqual(windowedSchedLines({ machine, meta: o.meta, io: io(xml) }), []);
});

test('scheduler install / remove go through the injected runner (cron keeps foreign lines)', () => {
  const calls = [], files = {};
  let tab = '0 1 * * * /usr/bin/backup\n';
  const io = { run: (cmd, args, input) => { calls.push([cmd, ...args].join(' ')); if (cmd === 'crontab' && args[0] === '-l') return { status: 0, stdout: tab }; if (cmd === 'crontab' && args[0] === '-') tab = input; return { status: 0, stdout: '' }; },
    write: (f, c) => { files[f] = c; }, rm: f => { delete files[f]; }, read: f => files[f] ?? null };
  const cron = adapterFor('cron');
  cron.install(SCHED, io);
  assert.match(tab, /^0 1 \* \* \* \/usr\/bin\/backup\n\*\/15 \* \* \* \* .*tick --reason schedule .*# norn:norn-tick\n$/);
  cron.install(SCHED, io);
  assert.equal(tab.split('\n').filter(l => l.includes('# norn:')).length, 1, 'idempotent');
  cron.remove(SCHED, io);
  assert.equal(tab, '0 1 * * * /usr/bin/backup\n');
  const sd = adapterFor('systemd');
  sd.install(SCHED, io);
  assert.deepEqual(Object.keys(files).sort(), ['/srv/hm/.config/systemd/user/norn-tick.service', '/srv/hm/.config/systemd/user/norn-tick.timer']);
  sd.remove(SCHED, io);
  assert.deepEqual(files, {});
  assert.ok(calls.includes('systemctl --user enable --now norn-tick.timer') && calls.includes('systemctl --user disable --now norn-tick.timer'));
});

// INJECTED CALLS ONLY (no macOS machine). launchctl as its manual says: a job that is loaded stays as it is under a second load, with exit 0
const launchd = ({ miss = 0 } = {}) => {   // miss: the exit code of an unload with nothing to unload
  const files = {}, loaded = {}, minutes = f => Number(files[f].match(/<key>StartInterval<\/key><integer>(\d+)</)[1]) / 60;
  const m = { files, loaded, refuses: null, io: { write: (f, c) => { files[f] = c; }, rm: f => { delete files[f]; }, exists: f => f in files, read: f => files[f] ?? null,
    run: (cmd, args) => { const f = args.at(-1), job = path.posix.basename(f, '.plist'), had = job in loaded;
      if (args[0] === 'list') return { status: had ? 0 : 113, stdout: '' };
      if (args[0] === 'unload') { delete loaded[job]; return { status: had ? 0 : miss, stdout: '', stderr: '' }; }
      if (minutes(f) === m.refuses) return { status: 5, stdout: '', stderr: 'Load failed' };
      if (!had) loaded[job] = minutes(f);
      return { status: 0, stdout: '' }; } } };
  return m;
};
test('macOS (injected calls only): an install over a loaded job unloads it first, so the new interval is in force at once; a first install has nothing to unload and goes through', () => {
  const a = adapterFor('launchd');
  for (const miss of [0, 5]) {
    const m = launchd({ miss });
    a.install(SCHED, m.io); assert.deepEqual(m.loaded, { 'norn-tick': 15 }, `first install, unload exits ${miss}`);
    a.install({ ...SCHED, interval_min: 30 }, m.io); assert.deepEqual(m.loaded, { 'norn-tick': 30 }, 'the loaded job runs at the new interval');
  }
});

// systemd and launchd read these files by themselves at the next login or reload: after an install that failed machine.json keeps the old interval, so the files must say it too
test('an install that fails leaves the scheduler as it was: the old files are back and the old job is in force; a first install that fails leaves no file', () => {
  const longer = { ...SCHED, interval_min: 30 }, sd = adapterFor('systemd'), ld = adapterFor('launchd');
  for (const refused of ['daemon-reload', 'enable']) {
    const files = {}, timer = '/srv/hm/.config/systemd/user/norn-tick.timer'; let refuses = null, read = null;   // read: the interval systemd took in at its last reload
    const io = { write: (f, c) => { files[f] = c; }, rm: f => { delete files[f]; }, read: f => files[f] ?? null, run: (cmd, args) => {
      if (args[1] === refuses) return { status: 1, stdout: '', stderr: 'Failed to connect to bus' };
      if (args[1] === 'daemon-reload') read = Number(files[timer].match(/OnUnitActiveSec=(\d+)min/)[1]);
      return { status: 0, stdout: '' }; } };
    sd.install(SCHED, io); const before = { ...files }; refuses = refused;
    assert.throws(() => sd.install(longer, io), /Failed to connect to bus/);
    assert.deepEqual(files, before, `systemd, ${refused} refused: the files`); assert.equal(read, 15, `systemd, ${refused} refused: what it runs`);
    for (const f of Object.keys(files)) delete files[f];
    assert.throws(() => sd.install(longer, { ...io, run: (cmd, args) => ({ status: args[1] === refused ? 1 : 0, stdout: '', stderr: 'no' }) }), /exit 1/);
    assert.deepEqual(files, {}, 'a first install that fails');
  }
  const m = launchd(); ld.install(SCHED, m.io); const plist = { ...m.files }; m.refuses = 30;
  assert.throws(() => ld.install(longer, m.io), /Load failed/);
  assert.deepEqual(m.files, plist, 'launchd: the file'); assert.deepEqual(m.loaded, { 'norn-tick': 15 }, 'launchd: the job that was unloaded for the new one is loaded again');
  // windows-task: the task that stays installed runs the .vbs, UTF-16 with its mark: the same bytes on the real disk
  const win = adapterFor('windows-task'), o = { ...SCHED, meta: tmp('meta-sched-').split(path.sep).join('/'), user: 'H\\o' }, bytes = () => win.plan(o).files.map(f => fs.readFileSync(f.path).toString('hex'));
  win.install(o, { ...realIo, run: () => ({ status: 0, stdout: '' }) }); const was = bytes();
  assert.throws(() => win.install({ ...o, node: 'C:/other/node.exe', interval_min: 30 }, { ...realIo, run: () => ({ status: 1, stdout: '', stderr: 'Access is denied.' }) }), /Access is denied/);
  assert.deepEqual(bytes(), was, 'windows-task: the bytes');
});

test('status: CI main line from gh run list, cached 10 min, a gh failure reads unknown', () => {
  const t = tmp('meta-ci-');
  const now = new Date('2026-11-08T12:00:00Z');
  const cacheFile = path.join(t, 'ci-main.json');
  let calls = 0;
  const run = [{ conclusion: 'failure', status: 'completed', headSha: 'cf2b2ce63aaaaaaaa', createdAt: '2026-11-07T06:47:35Z' }];
  const gh = args => { calls++; assert.deepEqual(args, ['run', 'list', '--repo', 'o/r', '--workflow', 'ci.yml', '--branch', 'main', '-L', '10', '--json', 'databaseId,conclusion,status,headSha,createdAt']); return JSON.stringify(run); };
  assert.equal(ciMainLine({ repo: 'o/r', workflow: 'ci.yml', gh, cacheFile, now }), 'CI main: failure cf2b2ce63 1d5h');
  assert.equal(ciMainLine({ repo: 'o/r', workflow: 'ci.yml', gh, cacheFile, now: new Date(now.getTime() + 9 * 60000) }), 'CI main: failure cf2b2ce63 1d5h', 'cached');
  assert.equal(calls, 1);
  run[0] = { conclusion: '', status: 'in_progress', headSha: '66f342153bbbb', createdAt: '2026-11-08T11:15:00Z' };
  assert.equal(ciMainLine({ repo: 'o/r', workflow: 'ci.yml', gh, cacheFile, now: new Date(now.getTime() + 11 * 60000) }), 'CI main: in_progress 66f342153 56m', 'refetched after 10 min');
  assert.equal(calls, 2);
  const broken = () => { throw new Error('gh: not logged in'); };
  assert.equal(ciMainLine({ repo: 'o/r', gh: broken, cacheFile: path.join(t, 'other.json'), now }), 'CI main: unknown');
  assert.equal(ciMainLine({ repo: 'o/r', gh: () => '[]', cacheFile: path.join(t, 'empty.json'), now }), 'CI main: unknown');
  const p = project(t);
  const s = buildStatus({ state: p.state, project: 'demo', budget: readBudget(), projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(t, 'uc.json'),
    ci: { repo: 'o/r', workflow: 'ci.yml', gh, cacheFile, now: new Date(now.getTime() + 11 * 60000) } });
  assert.match(s.text, /^CI main: in_progress 66f342153 56m\r$/m);
  // RM-5: GitHub calls the run failure, its only bad job a macOS leg GitHub gave no runner and suite passed: green, the gap named
  const mac = { name: 'rust (macos-latest)', status: 'completed', conclusion: 'cancelled', steps: [], runner_name: '' }, ok = name => ({ name, status: 'completed', conclusion: 'success', steps: [{ name: 'Set up job' }], runner_name: 'r1' });
  const gap = args => (args[0] === 'api' ? JSON.stringify({ jobs: [ok('rust (windows-latest)'), ok('rust (ubuntu-latest)'), mac, ok('suite')] })
    : JSON.stringify([{ databaseId: 7, conclusion: 'failure', status: 'completed', headSha: 'cf2b2ce63aaaaaaaa', createdAt: '2026-11-07T06:47:35Z' }]));
  const g = { repo: 'o/r', workflow: 'ci.yml', gh: gap, cacheFile: path.join(t, 'gap.json') };
  assert.equal(ciMainLine({ ...g, now }), 'CI main: failure cf2b2ce63 1d5h', 'the list read alone');
  assert.equal(ciMainLine({ ...g, now: new Date(now.getTime() + 60000) }), 'CI main: green cf2b2ce63 1d5h (macOS not checked on cf2b2ce: GitHub gave no runner)');
});

// META-USAGE-WEEK: the weekly estimate rolls at the weekly reset; the rate window is always the trailing 2 h (fixed clock)
import { parseReset, refreshAccountUsage } from '../engine/lib/cost.mjs';
import { usageRefusal } from '../engine/lib/usageguard.mjs';
import { readingFile, readingStamp } from '../engine/lib/liveusage.mjs';
import { usageWeek } from '../engine/lib/usageweek.mjs';
function weekFixture(recs) {   // recs: [[ms, cacheR, model?, output?]] -> one transcript under a temp projects dir (mtime = the last record)
  const t = tmp('meta-week-'), f = path.join(t, 'p', 'C--w', 'w.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, recs.map(([ms, cr, model, out], i) => JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), requestId: 'r' + i,
    message: { id: 'm' + i, ...(model ? { model } : {}), usage: { cache_read_input_tokens: cr, ...(out ? { output_tokens: out } : {}) } } })).join('\n') + '\n');
  const last = new Date(Math.max(...recs.map(r => r[0]))); fs.utimesSync(f, last, last);
  const state = path.join(t, 'state', 'demo'); fs.mkdirSync(state, { recursive: true });
  return { t, state, projectsDir: path.join(t, 'p') };
}
const H = 3600000, R = Date.parse(parseReset('2026-11-04T08:00 local'));   // a reset instant; the week starts at R + k * 7 d
const wkBudget = calibMs => ({ reset: '2026-11-04T08:00 local', calib_time_utc: new Date(calibMs).toISOString().replace(/:\d\d\.\d+Z$/, 'Z'), calib_pct: 90,
  usd_per_pct: 2, usage_rate_cap_pct_per_h: 0.43, weekly_stop_pct: 98 });   // $2 per 1 % = 10M Opus 5.5 cache reads ($0.2 / M)
const wkStatus = (fx, budget, now) => buildStatus({ state: fx.state, project: 'demo', budget, projectsDir: fx.projectsDir, usageJson: {}, now: new Date(now) });
const weeklyOf = s => num(grab(s.text, /^- estimated weekly now ~([\d.,]+) %/m)[1]);

test('usage week (a): a calibration inside the current week -> calib_pct + cacheR since it; the line names the NEXT reset', () => {
  const calib = R + 7 * 24 * H + 5 * 24 * H, now = calib + 3 * H;      // week 2026-11-11.., calib on day 5
  const fx = weekFixture([[calib - H, 500e6], [calib + H, 50e6]]);
  const s = wkStatus(fx, wkBudget(calib), now);
  assert.equal(weeklyOf(s), 95);
  assert.match(grab(s.text, /^- estimated weekly now .*$/m)[0], new RegExp(`reset ${new Date(R + 14 * 24 * H).toISOString().slice(0, 16)}Z$`));
});

test('usage week (b): the same budget one minute after the weekly reset -> 0 + cacheR since the reset, the guard allows', () => {
  const calib = R + 5 * 24 * H, reset2 = R + 7 * 24 * H;
  const old = [[calib + H, 90e6], [reset2 - 30 * 60000, 40e6]];
  const before = wkStatus(weekFixture(old), wkBudget(calib), reset2 - 60000);
  const fx = weekFixture([...old, [reset2 + 30000, 20e6]]), after = wkStatus(fx, wkBudget(calib), reset2 + 60000);
  assert.equal(weeklyOf(before), 103, 'old week: 90 + 13');
  assert.equal(weeklyOf(after), 2, 'new week: 0 + 20M / 10M');
  // the guard reads the account's one reading these counts wrote (liveusage.mjs usageReading), never the STATUS text
  const spec = { budget: wkBudget(calib) }, put = st => fs.writeFileSync(readingFile(path.dirname(fx.state)), JSON.stringify(st.reading));
  put(before); assert.match(usageRefusal(spec, fx.state, { rate: false }), /weekly 103.0 % >= guard 98/);
  put(after); assert.equal(usageRefusal(spec, fx.state, { rate: false }), null);
  assert.match(after.text, /^- since week start .*: transcripts \$4\.00 /m, '20M Opus cache reads = $4 list price');
});

test('usage week (c): the rate window is the trailing 2 h even right after a calibration', () => {
  const calib = R + 2 * 24 * H, now = calib + 10 * 60000;
  const fx = weekFixture([[now - 90 * 60000, 2e6], [now - 5 * 60000, 2e6]]);
  const s = wkStatus(fx, wkBudget(calib), now);
  const m = grab(s.text, /^- trailing 2 h since (\S+): \$([\d.]+) list price over ([\d.]+) h = ([\d.]+) %\/h/m);
  assert.equal(m[1], new Date(now - 2 * H).toISOString().slice(0, 16) + 'Z');
  assert.deepEqual([m[2], m[3], m[4]], ['0.80', '2.0', '0.20'], '4M Opus cache reads = $0.80 over 2 h at $2 per 1 %');
  assert.equal(s.rateOk, 1);
});

// rate-override S1 (RM-a-106, DEC-b-200): the owner's timed lift (ratelift.mjs, the RATE-LIFT file beside the machine-level PAUSED) lifts
// the verdict only - the measured rate stays the same number; the rows 1 and 5 to 9 are tests/ratelift.test.mjs
const putLift = (fx, x) => fs.writeFileSync(path.join(path.dirname(fx.state), 'RATE-LIFT'), JSON.stringify({ by: 'owner', why: 'owner: go on', rate: 2.5, cap: 0.43, ...x }));
const liftLines = s => s.text.split(/\r?\n/).filter(l => l.startsWith('- rate hold lifted:'));
const rateLine = s => grab(s.text, /^- trailing 2 h since .*$/m)[0];
test('rate lift (2): after its until the lift is ignored: RATE_OK=0, the rate line over cap, no lift line', () => {
  const calib = R + 2 * 24 * H, now = calib + H, fx = weekFixture([[now - 30 * 60000, 50e6, 'claude-opus-5-5']]);
  putLift(fx, { at: new Date(now - 3 * H).toISOString(), until: new Date(now - 60000).toISOString() });
  const s = wkStatus(fx, wkBudget(calib), now);
  assert.equal(s.rateOk, 0); assert.match(s.text, /^RATE_OK=0\r?$/m); assert.equal(s.reading.rateOK, false);
  assert.match(rateLine(s), /-> OVER CAP -> no new Claude dispatch$/); assert.deepEqual(liftLines(s), []);
});
test('rate lift (3): within the cap with a lift: the rate line unchanged, the lift line shows', () => {
  const calib = R + 2 * 24 * H, now = calib + H, fx = weekFixture([[now - 30 * 60000, 1e6, 'claude-opus-5-5']]), B = wkBudget(calib);
  const bare = rateLine(wkStatus(fx, B, now));
  putLift(fx, { at: new Date(now - 10 * 60000).toISOString(), until: new Date(now + H).toISOString() });
  const s = wkStatus(fx, B, now);
  assert.equal(rateLine(s), bare); assert.match(bare, /-> within cap$/); assert.equal(s.rateOk, 1);
  assert.equal(liftLines(s).length, 1); assert.match(liftLines(s)[0], /^- rate hold lifted: by owner since .* until .* \(rate then 2\.50 %\/h vs cap 0\.43; owner: go on\); ends by itself/);
});
test('rate lift (4): the reported rate is the same number with and without a lift', () => {
  const calib = R + 2 * 24 * H, now = calib + H, fx = weekFixture([[now - 30 * 60000, 50e6, 'claude-opus-5-5']]), B = wkBudget(calib);
  const off = wkStatus(fx, B, now);
  putLift(fx, { at: new Date(now - 10 * 60000).toISOString(), until: new Date(now + H).toISOString() });
  const on = wkStatus(fx, B, now);
  assert.deepEqual([on.rate, on.reading.rate, on.reading.cap], [off.rate, off.reading.rate, off.reading.cap]); assert.equal(on.rate, 2.5);
  assert.deepEqual([off.rateOk, on.rateOk], [0, 1], 'only the verdict moves');
  assert.equal(grab(rateLine(on), /= ([\d.]+) %\/h/)[1], grab(rateLine(off), /= ([\d.]+) %\/h/)[1]);
});
test('rate lift (S2): the reading carries the lift in force as { by, until }, null with none or an ended one', () => {
  const calib = R + 2 * 24 * H, now = calib + H, fx = weekFixture([[now - 30 * 60000, 50e6, 'claude-opus-5-5']]), B = wkBudget(calib);
  assert.equal(wkStatus(fx, B, now).reading.lift, null);
  const until = new Date(now + H).toISOString();
  putLift(fx, { at: new Date(now - 10 * 60000).toISOString(), until });
  assert.deepEqual(wkStatus(fx, B, now).reading.lift, { by: 'owner', until });
  putLift(fx, { at: new Date(now - 3 * H).toISOString(), until: new Date(now - 60000).toISOString() });
  assert.equal(wkStatus(fx, B, now).reading.lift, null);
});

// usage-priced S1 (DEC-a-879): STATUS's weekly and 2 h rate are priced spend per model and token type, not cache reads
test('usage priced: a Fable-heavy and an Opus-only window with the same list $ read the same weekly and rate; the same cache reads on Sonnet read less', () => {
  const calib = R + 2 * 24 * H, now = calib + H, at = now - 30 * 60000, st = recs => wkStatus(weekFixture(recs), wkBudget(calib), now);
  const rateOf = s => num(grab(s.text, /= ([\d.]+) %\/h vs cap/m)[1]);
  const opus = st([[at, 50e6, 'claude-opus-5-5']]);                                                          // $10
  const fable = st([[at, 25e6, 'claude-fable-5-2', 100000], [at + 60000, 5e6, 'claude-opus-5-5', 0]]);     // $5 + $4 + $1
  const sonnet = st([[at, 50e6, 'claude-sonnet-5-5']]);                                                      // $5
  assert.deepEqual([weeklyOf(opus), weeklyOf(fable), weeklyOf(sonnet)], [95, 95, 92.5], 'calib 90 % + $ / $2 per 1 %');
  assert.deepEqual([rateOf(opus), rateOf(fable), rateOf(sonnet)], [2.5, 2.5, 1.25], '$ over the trailing 2 h / $2 / 2 h');
  assert.equal(opus.rateOk, 0); assert.match(fable.text, /; by model: Fable \$9\.00, Opus \$1\.00$/m);
});

// MAIL-b-324 / DEC-a-882: Claude Code's own seven-day reading (liveusage.mjs, under 30 min old) is the weekly calibration point
test('usage priced: a live reading is the calibration point (its % + the spend since it); stale or older than the budget reading, the budget one', () => {
  const calib = R + 2 * 24 * H, now = calib + 3 * H, liveAt = now - 10 * 60000;
  const fx = weekFixture([[calib + H, 40e6], [liveAt + 60000, 10e6]]);   // $8 after the calibration, $2 of it after the live reading
  const live = { seven_day_pct: 40, resets_at_utc: null, at_utc: new Date(liveAt).toISOString() };
  const o = { state: fx.state, project: 'demo', budget: wkBudget(calib), projectsDir: fx.projectsDir, usageJson: {}, now: new Date(now) };
  assert.equal(weeklyEstimate({ ...o, live: null }, new Date(now)).weekly, 95, 'no live reading: calib 90 % + $10 / $2');
  const e = weeklyEstimate({ ...o, live }, new Date(now));
  assert.deepEqual([e.calib.src, e.weekly], ['live', 41], 'live 40 % + $2 since it / $2');
  const s = buildStatus({ ...o, live });
  assert.equal(weeklyOf(s), 41); assert.match(s.text, /^- estimated weekly now ~41\.0 % \(live 40\.0 %\)/m);
  assert.match(s.text, new RegExp(`^- since live reading ${live.at_utc.replace(/\./g, '\\.')}: transcripts \\$2\\.00 `, 'm'));
  // the file the dashboard chat writes (liveFile(metaRoot)): read when the caller passes none; 30 min old = no reading
  const root = tmp('meta-live-'), lf = path.join(root, 'local', 'live-usage.json');
  fs.mkdirSync(path.dirname(lf), { recursive: true }); fs.writeFileSync(lf, JSON.stringify(live));
  assert.deepEqual(weeklyCalib(wkBudget(calib), { env: { META_ROOT: root } }, now), { pct: 40, at: live.at_utc, src: 'live' });
  assert.equal(weeklyCalib(wkBudget(calib), { env: { META_ROOT: root } }, liveAt + 31 * 60000).src, 'budget', 'stale: the budget reading');
  assert.equal(weeklyCalib(wkBudget(now - 60000), { live }, now).src, 'budget', 'an owner reading newer than the live one wins');
});

// MAIL-b-324 / DEC-a-882: the usage guard takes the live reading as the week when it is newer than the account's one reading (liveusage.mjs
// usageReading), else that reading's priced estimate
test("usage guard: a live reading newer than the account reading is the week's reading; older, stale or none, the reading's estimate", () => {
  const t = tmp('meta-guard-live-'), state = path.join(t, 'demo'), B = { weekly_stop_pct: 95 }, spec = l => ({ budget: B, ...(l === undefined ? {} : { live: l }) });
  const reading = (pct, ms) => ({ seven_day_pct: pct, resets_at_utc: null, at_utc: new Date(ms).toISOString() }), q = (s, now) => usageRefusal(s, state, { rate: false, now });
  const count = (weekly, ms) => { fs.writeFileSync(readingFile(t), JSON.stringify({ v: 1, at: new Date(ms).toISOString(), stamp: readingStamp(B), weekly, models: [] })); return ms; };
  const written = count(50, Date.now());
  assert.equal(q(spec(null)), null, 'no live reading: the account reading at 50 %');
  assert.equal(q(spec(reading(96, written + 60000))), 'weekly 96.0 % (live) >= guard 95 %', 'newer than the account reading: the live reading');
  assert.equal(q(spec(reading(96, written - 60000))), null, 'older than the account reading: that count already includes it');
  const w2 = count(97, written + 1000);
  assert.equal(q(spec(reading(20, w2 + 60000))), null, 'a newer live 20 % lifts the reading of 97 %');
  assert.equal(q(spec(null)), 'weekly 97.0 % >= guard 95 %');
  // no spec.live: the file the dashboard chat writes (liveFile(metaRoot())), under 30 min old
  const root = tmp('meta-guard-root-'), lf = path.join(root, 'local', 'live-usage.json'), was = process.env.META_ROOT;
  fs.mkdirSync(path.dirname(lf), { recursive: true }); fs.writeFileSync(lf, JSON.stringify(reading(20, w2 + 60000)));
  try {
    process.env.META_ROOT = root;
    assert.equal(q(spec(), w2 + 2 * 60000), null, 'the live file read: 20 %');
    assert.equal(q(spec(), w2 + 32 * 60000), 'weekly 97.0 % >= guard 95 %', 'the live file 30 min old: the account reading');
  } finally { if (was === undefined) delete process.env.META_ROOT; else process.env.META_ROOT = was; }
});

// model-limits S3b: a fresh live reading's resets_at_utc is the week boundary (the budget's reset is the owner's guess of it); stale, none,
// or a reading without one: the budget's reset. Budget week R+7d..R+14d; Claude Code's reset R+16d, so its week starts R+9d.
test('usage week (S3b): resets_at_utc of a fresh live reading is the week start and the next reset, STATUS says so; else the budget reset', () => {
  const now = R + 10 * 24 * H, L = R + 16 * 24 * H, iso = ms => new Date(ms).toISOString();
  const fx = weekFixture([[now - H, 10e6, 'claude-fable-5-2']]);
  const B = { ...wkBudget(R + 8 * 24 * H), model_calib: { fable: { pct: 50, time_utc: iso(R + 8 * 24 * H) } } };
  const live = { seven_day_pct: 40, resets_at_utc: iso(L), at_utc: iso(now - 10 * 60000) };
  const o = l => ({ state: fx.state, project: 'demo', budget: B, projectsDir: fx.projectsDir, usageJson: {}, now: new Date(now), live: l });
  const e = weeklyEstimate(o(live), new Date(now));
  assert.deepEqual([e.weekStartMs, e.next, e.resetSrc], [R + 9 * 24 * H, iso(L), 'live']);
  for (const l of [null, { ...live, resets_at_utc: null }]) {
    const b = weeklyEstimate(o(l), new Date(now));
    assert.deepEqual([b.weekStartMs, b.next, b.resetSrc], [R + 7 * 24 * H, iso(R + 14 * 24 * H), 'budget'], JSON.stringify(l));
  }
  assert.deepEqual([weekReset(B, live), weekReset(B, null)], [{ iso: iso(L), src: 'live' }, { iso: parseReset(B.reset), src: 'budget' }]);
  // the Fable calibration (R+8d) lies in the budget's week but before Claude Code's: a new week there, base 0
  assert.deepEqual([modelReadings(o(live), new Date(now)).models[0].inWeek, modelReadings(o(null), new Date(now)).models[0].inWeek], [false, true]);
  assert.equal(modelReadings(o(live), new Date(now)).next, iso(L));
  assert.equal(readingWindow(o(live), B, now).weekStartMs, R + 9 * 24 * H, 'norn calib derives over Claude Code\'s week');
  assert.equal(readingWindow(o(null), B, now).weekStartMs, R + 7 * 24 * H);
  const s = buildStatus(o(live)), Lmin = iso(L).slice(0, 16) + 'Z';
  assert.match(grab(s.text, /^- estimated weekly now .*$/m)[0], new RegExp(`; reset ${Lmin} \\(Claude Code's\\)$`));
  assert.equal(s.reading.next, iso(L), 'the account reading (the holds\' "clears at the weekly reset") carries the real reset');
  assert.match(grab(buildStatus(o(null)).text, /^- estimated weekly now .*$/m)[0], new RegExp(`; reset ${iso(R + 14 * 24 * H).slice(0, 16)}Z$`));
});

// usage-context S7d (RM-a-102): ## Usage carries ONE model line - the week's top 3 keys (model version, window, effort) by list $, from
// the same cell sum as norn usage --by model (usageweek cellSum), the rest left to that command; never the table (PLAN-effort 3.1 D).
// S1b: each ended run is priced from its session in the account cache (the source norn usage reads), never its end.usage - set low here,
// as Claude Code writes it (no subagents, part of the main thread)
test('STATUS has one model line, under 200 chars, naming the week\'s top 3 keys by $ - each run its session in the account cache, not end.usage', () => {
  const now = R + 7 * 24 * H + 3 * 24 * H, fx = weekFixture([[now - 30 * 60000, 1]]), at = t => ({ now: () => new Date(t), run: null });
  let n = 0;
  const run = (model, effort, cr) => { const sid = 'sess' + ++n;
    fs.writeFileSync(path.join(fx.projectsDir, 'C--w', sid + '.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date(now - 4.5 * H).toISOString(), requestId: 'q' + n,
      message: { id: 'x' + n, model, usage: { cache_read_input_tokens: cr, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 1000 } } }) + '\n');
    const id = record(fx.state, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'l', stage: 'S1', model, effort, session_id: sid } }, at(now - 5 * H)).id;
    record(fx.state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', model, usage: { cache_read_input_tokens: 1, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 1 } } }, at(now - 4 * H)); };
  run('claude-opus-5-5', 'high', 40e6); run('claude-opus-5-5', 'high', 10e6); run('claude-fable-5-2', 'xhigh', 20e6); run('claude-opus-5-5', 'medium', 8e6); run('claude-sonnet-5-5', 'low', 1e6);
  run('claude-opus-5-5', 'xhigh', 30e6);
  const accountFile = path.join(fx.state, 'account-usage.json');
  refreshAccountUsage({ projectsDir: fx.projectsDir, cacheFile: accountFile, now });
  const B = wkBudget(R + 7 * 24 * H + H), s = wkStatus(fx, B, now), lines = s.text.split('\r\n').filter(l => /^- top keys /.test(l));
  assert.equal(lines.length, 1, 'one model line');
  assert.ok(lines[0].length < 200, `${lines[0].length} chars`);
  const u = usageWeek([{ project: 'demo', items: Object.values(loadState(fx.state).items), dlvs: [] }], { now, week: true, resetAt: B.reset, usdPerPct: B.usd_per_pct, projectsDir: fx.projectsDir, accountFile });
  const top = [...u.models].sort((a, b) => b.usd - a.usd).slice(0, 3).map(m => `${m.key.label} ${m.key.effort} $${m.usd.toFixed(2)}`);
  assert.equal(top.length, 3); assert.ok(!top.some(x => x.startsWith('Sonnet')));
  assert.match(top[0], / high \$10\.04$/, 'Opus high: its two sessions (50M cache reads + 2k output), not their end.usage');
  assert.equal(lines[0], `- top keys this week, this project: ${top.join(', ')} (norn usage --project demo --week --by model for the rest)`, 'the same cells as that command prints; without --project it counts every project, as the spend above does');
  const bare = buildStatus({ state: fx.state, budget: B, projectsDir: fx.projectsDir, usageJson: {}, now: new Date(now) }).text;
  assert.ok(bare.includes(`(norn usage --state "${fx.state}" --week --by model for the rest)`), 'a state folder of no project goes by its path, quoted: it may hold a space');
  const sec = s.text.slice(s.text.indexOf('## Usage'));
  assert.ok(sec.includes(lines[0]), 'in ## Usage');
});

// no-shim S3a (RM-38): the federation went (d-fed), so nothing writes <state>/fed-cache.json or <state>/node.json: their readers went
// with the last tests that kept them, and the priced spend has no node-runs source
test('accountSpend: transcripts, check-ins and chat only - no nodes key, even with a fed-cache.json in the state root', () => {
  const calib = R + 7 * 24 * H + 5 * 24 * H, fx = weekFixture([[calib + H, 50e6]]);
  fs.writeFileSync(path.join(fx.state, 'fed-cache.json'), JSON.stringify({ at: new Date().toISOString(), nodes: { nodew: [] } }));
  const all = accountSpend({ state: fx.state, projectsDir: fx.projectsDir, usageJson: {} }, calib);
  assert.deepEqual(Object.keys(all).sort(), ['chat', 'ck', 'cr', 'tr', 'usdByFamily']);
  assert.deepEqual(Object.keys(all.cr).sort(), ['chat', 'ck', 'tr']);
});

// META-CONTROLLER C1 (C0 finding: norn_status took ~58 s on an empty state): with no usage calibration the status shows no usage
// figure, so it reads no transcript - a cold state (no usage-cache.json) used to parse every transcript under projects_dir since the
// epoch (the anchor of an unset calibration is no date), ~5.5 GB on the owner's machine, for a number it then did not print.
test('status: no usage calibration = no transcript read (no usage-cache written), and no chat spend it never measured', () => {
  const t = tmp('meta-status-uncal-'), state = path.join(t, 'state', 'p'), projects = path.join(t, 'projects');
  transcript(path.join(projects, 'C--x', 'a.jsonl'), 10);
  fs.mkdirSync(state, { recursive: true });
  const cacheFile = path.join(state, 'usage-cache.json');
  const r = buildStatus({ state, project: 'p', budget: { usage_rate_cap_pct_per_h: 1 }, projectsDir: projects, usageJson: {}, cacheFile });
  assert.match(r.text, /usage not estimated: no usage calibration yet/);
  assert.doesNotMatch(r.text, /chat spend/, 'read "$0.00" on every tick: it counted only the files that a key of machine.json names, and the chats cost money');
  assert.equal(r.weekly, null);
  assert.ok(!fs.existsSync(cacheFile), 'no transcript scan: the usage cache is not even created');
});

// STATUS's lane lines - one a lane of this home that is not archived, lanestate.mjs stateLine (the same words as the Lanes row) over the
// digest's queued rows and the derived roadmap items
test("status: ## Lanes says per open lane whether it runs, why not, and who moves it next (the digest's queue rows, the roadmap)", () => {
  const t = tmp('meta-status-lanes-'), state = path.join(t, 'state', 'p');
  fs.mkdirSync(state, { recursive: true });
  const lane = name => record(state, { kind: 'lane', ev: 'create', by: 'controller', data: { name } }).id;
  lane('held'); lane('stop'); lane('done'); const gone = lane('gone');
  record(state, { kind: 'lane', ev: 'archive', id: gone, by: 'tick', data: { why: 'test' } });
  const start = (l, stage) => record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: l, stage, worktree: t, brief: 'b', base: 'a'.repeat(40) } }).id;
  const q = record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'held', stage: 'S2', brief: 'b' } }).id;
  const s = start('stop', 'S1'); record(state, { kind: 'run', ev: 'end', id: s, by: 'launcher', data: { exit: 0, outcome: 'stopped', why: 'budget review' } });
  const d = start('done', 'S1'); record(state, { kind: 'run', ev: 'end', id: d, by: 'launcher', data: { exit: 0, outcome: 'done' } });
  fs.writeFileSync(path.join(state, 'branches.json'), JSON.stringify({ at: new Date().toISOString(), main: 'main', refs: [], worktrees: [], prs: [], runs: { [d]: { own: 0, on_main: 'none' }, [s]: { own: 0, on_main: 'none' } } }));
  const digest = { project: 'p', at: new Date().toISOString(), window_h: 24, counts: {}, sections: { finished: [], questions: [], ended: [], directives: [],
    queued: [{ id: q, lane: 'held', stage: 'S2', not_before: null, after: [], inputs: [], ready: false, terms: ['usage: RATE_OK=0'] }] } };
  const text = r => buildStatus({ state, project: 'p', budget: {}, projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(state, 'uc.json'), digest, ...r }).text;
  const lines = text({ roadmap: [] }).split('\r\n'), at = lines.indexOf('## Lanes (is it running; if not, why, and who moves it next)');
  assert.ok(at > 0, 'the section is there');
  // the days left and the day are lanestate.mjs's (lane-state.test.mjs's rows): this test runs on the real clock, over a midnight too
  assert.deepEqual(lines.slice(at + 1, at + 4).map(l => l.replace(/ in \d days \(\d+ \w+\)$/, ' in n days (its day)')).sort(), [
    `- done: Finished: S1 done (${d}), no commit - Norn archives it in n days (its day)`,   // DEC-b-328: a done run with no commit ages out
    `- held: Queued: ${q} (stage S2), held by the usage rate cap - Norn starts it by itself`,
    `- stop: ${s} stopped: budget review; it made no commit; waits for the controller's ruling - the controller moves it next`]);
  assert.equal(lines[at + 4], '', 'the archived lane has no line');
  // an open roadmap item linked to the lane (roadmapLeft): its next stage waits for the controller, never Finished
  assert.ok(text({ roadmap: [{ id: 'RM-4', status: 'building', links: ['lane:done'], stages: [] }] }).split('\r\n')
    .includes(`- done: Awaiting queue assignment by the controller: the next stage of RM-4; S1 done (${d}), no commit - the controller moves it next`));
  // no digest: the fill walk's rows are not read, and the queued lane says so
  assert.ok(text({ digest: null, roadmap: [] }).split('\r\n').includes(`- held: Queued: ${q} (stage S2), nobody has looked at the queue yet - Norn starts it by itself`));
});

// an agent asked how a lane is doing had STATUS.md alone: as old as the last tick, and its lane lines stand below the lines norn_status shows
test('norn lane list: the lines of STATUS.md\'s ## Lanes read now, an archived lane has none; --json has their parts; a lane name is refused', () => {
  const t = tmp('meta-lane-list-'), state = path.join(t, 'state', 'p');
  fs.mkdirSync(state, { recursive: true });
  const cli = (...a) => { const out = [], err = []; const code = main(['lane', 'list', ...a, '--state', state], { META_ROOT: t, META_NO_TICK: '1' }, s => out.push(s), s => err.push(s)); return { code, out: out.join('\n'), err: err.join('\n') }; };
  assert.deepEqual(cli(), { code: 0, out: '- (no open lane)', err: '' });
  const lane = name => record(state, { kind: 'lane', ev: 'create', by: 'controller', data: { name } }).id;
  lane('fresh'); lane('stop'); record(state, { kind: 'lane', ev: 'archive', id: lane('gone'), by: 'tick', data: { why: 'test' } });
  const s = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'stop', stage: 'S1', worktree: t, brief: 'b', base: 'a'.repeat(40) } }).id;
  record(state, { kind: 'run', ev: 'end', id: s, by: 'launcher', data: { exit: 0, outcome: 'stopped', why: 'budget review' } });
  const md = buildStatus({ state, project: 'p', budget: {}, projectsDir: path.join(t, 'none'), usageJson: {}, cacheFile: path.join(state, 'uc.json'), roadmap: [] }).text.split('\r\n');
  const at = md.indexOf('## Lanes (is it running; if not, why, and who moves it next)'), got = cli();
  assert.deepEqual([got.code, got.out.split('\n')], [0, md.slice(at + 1, at + 3)]); assert.equal(md[at + 3], '');
  assert.deepEqual(JSON.parse(cli('--json').out).lanes.map(l => [l.lane, l.state, l.run, l.stage, l.who, `- ${l.lane}: ${l.line}`]).sort(), [
    ['fresh', 'new', null, null, 'the controller', '- fresh: No run yet - the controller moves it next'],
    ['stop', 'stopped', s, 'S1', 'the controller', got.out.split('\n').find(l => l.startsWith('- stop: '))]]);
  const bad = cli('stop'); assert.equal(bad.code, 2); assert.match(bad.err, /error: unexpected stop$/);
});

// usage-priced S1 (DEC-a-879) item 4: the one-time budget migration cacheR_per_pct -> usd_per_pct = the stored ratio x the $ per cache read
// of the stored reading's window [week start, calib_time_utc) (status.readingWindow, the window norn calib derives from). Its tests sit
// here, beside the window they price (tests/migrate.test.mjs is outside the brief's Scope). Week 2026-11-11, the reading on day 2.
import { migrateBudgetPriced, MigrationError } from '../engine/lib/migrate.mjs';
const PWEEK = R + 7 * 24 * H, PREAD = PWEEK + 2 * 24 * H, isoMin = ms => new Date(ms).toISOString().slice(0, 16) + 'Z';
function pricedFixture(recs) {   // recs: [[ms, cacheR, output]] on Opus 5.5 ($0.2 / M cache reads, $20 / M output) -> { dir, projectsDir, o }
  const dir = tmp('meta-priced-'), f = path.join(dir, 'p', 'C--w', 'w.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, recs.map(([ms, cr, out], i) => JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), requestId: 'r' + i,
    message: { id: 'm' + i, model: 'claude-opus-5-5', usage: { cache_read_input_tokens: cr, output_tokens: out } } })).join('\n') + '\n');
  const last = new Date(Math.max(...recs.map(r => r[0]))); fs.utimesSync(f, last, last);
  fs.mkdirSync(path.join(dir, 'state'));
  return { dir, projectsDir: path.join(dir, 'p'), o: { projectsDir: path.join(dir, 'p'), usageJson: {}, stateRoot: path.join(dir, 'state'), env: {} } };
}
// in the window: 200M cache reads ($40) + 1M output ($20) = $60 over 200M cache reads = $0.30 per M; before the week start and after the
// reading: outside it
const PWINDOW = [[PWEEK - H, 900e6, 0], [PREAD - H, 200e6, 1e6], [PREAD + H, 500e6, 5e6]];
const oldBudget = extra => ({ reset: '2026-11-04T08:00 local', calib_time_utc: isoMin(PREAD), calib_pct: 20, cacheR_per_pct: 1e7, weekly_stop_pct: 95, ...extra });
const putBudget = (dir, b) => { const f = path.join(dir, 'budget.json'); fs.writeFileSync(f, JSON.stringify(b, null, 2) + '\n'); return f; };

test('budget-priced: cacheR_per_pct x the reading window\'s $ per cache read -> usd_per_pct in its place; = norn calib\'s $ / pct for a ratio it derived', () => {
  const fx = pricedFixture(PWINDOW), f = putBudget(fx.dir, oldBudget()), before = fs.readFileSync(f, 'utf8');
  const lines = migrateBudgetPriced(f, fx.o);
  const B = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(B.usd_per_pct, 3, '1e7 cache reads per 1 % x $0.30 per M');
  assert.equal(B.usd_per_pct, perPctFrom(fx.o, B, PREAD, 20).usd_per_pct, 'the ratio norn calib derived from 20 % (200M / 20) converts to the $ / pct it derives now ($60 / 20)');
  assert.deepEqual(Object.keys(B), ['reset', 'calib_time_utc', 'calib_pct', 'usd_per_pct', 'weekly_stop_pct'], 'the new key takes the old one\'s place; cacheR_per_pct gone');
  assert.equal(fs.readFileSync(f + '.pre-migrate', 'utf8'), before, 'the old file kept as .pre-migrate');
  assert.match(lines.join('\n'), /cacheR_per_pct 10000000 -> usd_per_pct 3 \(x \$0\.3000 per M cache reads: \$60\.00 list price \/ 200\.0M cache reads from the week start /);
  assert.deepEqual(migrateBudgetPriced(f, fx.o), [`${f}: nothing to migrate`], 'a second call changes nothing');
});

test('budget-priced: a stored reading under 10 % (the account reset mid-week) still converts; a dry run writes nothing', () => {
  const fx = pricedFixture(PWINDOW), f = putBudget(fx.dir, oldBudget({ calib_pct: 0, cacheR_per_pct: 4e7 })), before = fs.readFileSync(f, 'utf8');
  assert.match(migrateBudgetPriced(f, fx.o, { dryRun: true })[0], /^would migrate .*cacheR_per_pct 40000000 -> usd_per_pct 12 /);
  assert.equal(fs.readFileSync(f, 'utf8'), before); assert.ok(!fs.existsSync(f + '.pre-migrate'));
  migrateBudgetPriced(f, fx.o);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).usd_per_pct, 12, '4e7 x $0.30 per M');
});

test('budget-priced: usd_per_pct already set -> only the old key dropped; no reading time / reset / priced window -> fail, the file as it was', () => {
  const fx = pricedFixture(PWINDOW), f = putBudget(fx.dir, oldBudget({ usd_per_pct: 7 }));
  assert.match(migrateBudgetPriced(f, fx.o)[0], /dropped cacheR_per_pct 10000000 \(usd_per_pct 7 already set\)/);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { reset: '2026-11-04T08:00 local', calib_time_utc: isoMin(PREAD), calib_pct: 20, weekly_stop_pct: 95, usd_per_pct: 7 });
  const bad = (b, re, o = fx.o) => {
    const g = putBudget(tmp('meta-priced-'), b), raw = fs.readFileSync(g, 'utf8');
    assert.throws(() => migrateBudgetPriced(g, o), e => e instanceof MigrationError && re.test(e.message), String(re));
    assert.equal(fs.readFileSync(g, 'utf8'), raw); assert.ok(!fs.existsSync(g + '.pre-migrate'));
  };
  bad(oldBudget({ calib_time_utc: undefined }), /no stored calibration to convert .*run norn calib --pct N/);
  bad(oldBudget(), /no priced usage between the week start .* and the reading/, pricedFixture([[PWEEK - H, 900e6, 0]]).o);
  bad(oldBudget({ reset: 'whenever' }), /no valid reset \(whenever\)/);
});

test('CLI: norn migrate --budget-priced --budget F --machine M: --dry-run writes nothing, the real run converts, a second finds nothing', () => {
  const fx = pricedFixture(PWINDOW), f = putBudget(fx.dir, oldBudget()), mf = path.join(fx.dir, 'machine.json');
  fs.writeFileSync(mf, JSON.stringify({ schema: 1, home: fx.dir, claude: { exe: 'claude', config_dir: fx.dir, projects_dir: fx.projectsDir }, node: process.execPath,
    scheduler: { kind: 'cron', name: 'x', interval_min: 5 }, dash: { port: 0, bind: '127.0.0.1' }, projects: [] }));
  const env = { ...process.env, META_ROOT: fx.dir }; delete env.META_RUN_ID; delete env.META_STATE;
  const cli = (...a) => spawnSync(process.execPath, [META, 'migrate', '--budget-priced', '--budget', f, '--machine', mf, ...a], { env, encoding: 'utf8', windowsHide: true });
  const before = fs.readFileSync(f, 'utf8'), dry = cli('--dry-run');
  assert.equal(dry.status, 0, dry.stderr); assert.match(dry.stdout, /would migrate .*-> usd_per_pct 3 /);
  assert.equal(fs.readFileSync(f, 'utf8'), before);
  const real = cli();
  assert.equal(real.status, 0, real.stderr); assert.match(real.stdout, /-> usd_per_pct 3 .*\(old file: budget\.json\.pre-migrate\)/);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).usd_per_pct, 3);
  assert.match(cli().stdout, /nothing to migrate/);
});
