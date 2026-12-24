// META-GUARD R1 item 2: where the week's tokens went - per lane + stage: runs, tokens by type (never summed naively), ~share of the
// plan, outcomes (done / stopped / handoff / merged), tokens per merged branch; the top 5 spenders with why (turns x context).
// Synthetic runs + deliverable facts only (no git).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { usageWeek, formatUsageWeek } from '../engine/lib/usageweek.mjs';
import { refreshAccountUsage, sessionUsage, runSession } from '../engine/lib/cost.mjs';
import { modelInfo, BUILT_IN } from '../engine/lib/models.mjs';
import { main } from '../engine/bin/norn.mjs';

after(cleanTmp);
const NOW = Date.parse('2026-11-13T12:00:00Z');
// usage-context S1b: an ended Claude run is priced from its session in the account cache only. Each run's end usage here becomes its
// session's calls (from a second after its start) in a cache of its own -> usageWeek's o.sessions. The record keeps it: that the $ never
// comes from it is the red rows' (STATUS, Spend, the counts line). d: where the cache goes
// (a state dir: the CLI finds it there, as accountCacheFile does)
function onAccount(part, d = mkTmp('meta-uw-acct-')) {
  const pd = path.join(d, 'projects'), cacheFile = path.join(d, 'account-usage.json');
  fs.mkdirSync(path.join(pd, 'C--wt'), { recursive: true });
  for (const r of part.items) {
    const e = r.end;
    if (r.kind !== 'run' || !e?.usage) continue;
    const sid = runSession(r) ?? (r.data.session_id = r.id), model = e.model ?? (r.data.model ? modelInfo(BUILT_IN, r.data.model).id : 'claude-opus-5-5');
    fs.writeFileSync(path.join(pd, 'C--wt', sid + '.jsonl'), Array.from({ length: callsOf(r) }, (_, i, n = callsOf(r)) => JSON.stringify({ type: 'assistant', timestamp: new Date(Date.parse(r.created) + 1000 + i).toISOString(), requestId: 'q' + r.id + i,
      message: { id: 'm' + r.id + i, model, role: 'assistant', content: [], usage: nth(e.usage, n, i) } }) + '\n').join(''));
  }
  refreshAccountUsage({ projectsDir: pd, cacheFile, now: NOW });
  return sessionUsage(cacheFile);
}
// a usage as n calls that add up to it (the first takes the remainder), and how many calls a run made: its final's num_turns, one without a final
const nth = (v, n, i) => (typeof v === 'number' ? Math.floor(v / n) + (i ? 0 : v % n) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, nth(x, n, i)])));
const callsOf = r => (r.data.final ? JSON.parse(fs.readFileSync(r.data.final, 'utf8')).num_turns : 1);
function fixture() {
  const st = mkTmp('meta-uw-'), at = t => ({ now: () => new Date(t), run: null });
  const run = (lane, stage, day, outcome, cr, out, turns) => {
    const fin = path.join(st, 'f', `${lane}-${stage}-${day}.json`);
    fs.mkdirSync(path.dirname(fin), { recursive: true }); fs.writeFileSync(fin, JSON.stringify({ num_turns: turns }));
    const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane, stage, final: fin, session_id: `s-${lane}-${stage}-${day}` } }, at(`2026-11-${day}T08:00:00Z`)).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome, exit: 0, usage: { cache_read_input_tokens: cr, cache_creation_input_tokens: 1000, input_tokens: 10, output_tokens: out } } }, at(`2026-11-${day}T09:00:00Z`));
    return id;
  };
  const ids = {
    w1: run('water', 'S1', 10, 'done', 20e6, 50000, 200), w2: run('water', 'S1', 11, 'handoff', 10e6, 20000, 100),
    m1: run('map', 'S2', 12, 'done', 4e6, 10000, 40), m2: run('map', 'S2', 12, 'stopped', 1e6, 5000, 20),
    d1: run('docs', 'S1', 13, 'done', 2e6, 4000, 25), old: run('water', 'S1', '01', 'done', 99e6, 1, 1),
  };
  const dlvs = [{ id: 'DLV-1', runs: [ids.w1, ids.w2], merged_at: '2026-11-12T10:00:00Z' }, { id: 'DLV-2', runs: [ids.m1], merged_at: null }];
  const part = { project: 'x', items: Object.values(loadState(st).items), dlvs };
  return { st, ids, part, sessions: onAccount(part) };
}

test('weekly table per lane + stage: runs, tokens by type, ~plan share, outcomes, merged, tokens per merged branch; top 5 with why', () => {
  const { ids, part, sessions } = fixture();
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2, sessions });
  assert.equal(u.days, 7);
  const row = (lane, stage) => u.rows.find(r => r.lane === lane && r.stage === stage);
  const w = row('water', 'S1');
  assert.equal(w.runs, 2, 'the run before the window is out');
  assert.deepEqual(w.tokens, { input: 20, cache_create: 2000, cache_read: 30e6, output: 70000, thinking: 0 });
  assert.deepEqual(w.outcomes, { done: 1, stopped: 0, handoff: 1, other: 0, merged: 1 });
  assert.equal(w.merged, 1);
  assert.deepEqual(w.per_merged, { cache_read: 30e6, output: 70000, pct: w.pct, usd: w.usd });
  assert.ok(w.pct > 0 && w.pct_approx === true);
  assert.equal(row('map', 'S2').merged, 0); assert.equal(row('map', 'S2').per_merged, null);
  assert.deepEqual(u.rows.map(r => r.lane), ['water', 'map', 'docs'], 'ranked by the plan share they used');
  const sum = u.rows.reduce((a, r) => a + r.pct, 0);
  assert.ok(Math.abs(sum - u.totals.pct) < 1e-9);
  assert.equal(u.top.length, 5);
  assert.equal(u.top[0].id, ids.w1);
  assert.match(u.top[0].why, /200 turns x ~100k context/);
  const txt = formatUsageWeek(u);
  assert.match(txt, /water\s+S1\s+opus\s+2\s+.*30\.0M/, 'no run named a model: the column names the one their sessions ran on');
  assert.match(txt, /~\d/, 'the plan share says ~');
  assert.match(txt, /Top 5 spenders/);
});

// 21 December: "82 turns x ~926k context" for a run whose own thread never held more than 339k in its 60 requests: the cache reads of its
// subagents were in the product, the turns were the CLI's num_turns, and the row stood under the subagents' model, the costlier one of its final
test('a run with subagents: its turns, its context per turn and its model are its own thread\'s; what the subagents read is said apart', () => {
  const st = mkTmp('meta-uw-sub-'), pd = path.join(st, 'projects'), cacheFile = path.join(st, 'account-usage.json'), at = t => ({ now: () => new Date(t), run: null });
  const calls = (model, n, reads) => reads.map((cr, i) => JSON.stringify({ type: 'assistant', timestamp: `2026-11-12T08:0${i + 1}:00Z`, requestId: 'q' + n + i, message: { id: 'm' + n + i, model, role: 'assistant', content: [],
    usage: { cache_read_input_tokens: cr, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 1000 } } }) + '\n').join('');
  fs.mkdirSync(path.join(pd, 'C--wt', 'lead', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(pd, 'C--wt', 'lead.jsonl'), calls('claude-fable-5-2', 'l', [100000, 200000, 300000]));
  fs.writeFileSync(path.join(pd, 'C--wt', 'lead', 'subagents', 'agent-a.jsonl'), calls('claude-opus-5-5', 'a', [4e6, 6e6]));
  fs.writeFileSync(path.join(pd, 'C--wt', 'solo.jsonl'), calls('claude-sonnet-5-5', 's', [50000]));
  refreshAccountUsage({ projectsDir: pd, cacheFile, now: NOW });
  const run = (sid, model, num_turns, end) => { const final = path.join(st, sid + '.json'); fs.writeFileSync(final, JSON.stringify({ num_turns }));
    const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: sid, stage: 'S1', model, effort: 'high', session_id: sid, final } }, at('2026-11-12T08:00:00Z')).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0, ...end, usage: { cache_read_input_tokens: 600000, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 300 } } }, at('2026-11-12T09:00:00Z')); };
  run('lead', 'fable[1m]', 9, { model: 'claude-opus-5-5' }); run('solo', 'sonnet', 4, { model: 'claude-sonnet-5-5' });
  const part = { project: 'x', items: Object.values(loadState(st).items), dlvs: [] }, u = usageWeek([part], { now: NOW, usdPerPct: 0.2, sessions: sessionUsage(cacheFile) });
  assert.deepEqual(u.top.map(t => [t.lane, t.key.label, t.why.replace(/ \(turn 1 .*?\)/, '')]), [['lead', 'Fable 5.2 1M', '3 turns x ~200k context, its subagents read 10.0M more, output 5k'], ['solo', 'Sonnet 5.5', '1 turn x ~50k context, output 1k']]);
  assert.deepEqual(u.models.map(m => [m.key.label, m.turns, m.ctx_mean]), [['Fable 5.2 1M', 3, 200000], ['Sonnet 5.5', 1, 50000]]);
  assert.equal(u.totals.tokens.cache_read, 10650000, 'its $ and its tokens still count them');
});

// 22 December: a merge lands every stage its deliverable went through, and the page's total added the rows up: 209 merges in a week with 173
test('the merges: one that landed two stages stands in both rows and once in the total; two projects\' DLV-1 are two', () => {
  const { ids, part, sessions } = fixture(), of = (p, runs) => ({ ...p, dlvs: [{ id: 'DLV-1#1', runs, merged_at: '2026-11-12T10:00:00Z' }] });
  const one = usageWeek([of(part, [ids.w1, ids.m1])], { now: NOW, usdPerPct: 0.2, sessions });
  assert.deepEqual(one.rows.map(r => [r.lane, r.merged]), [['water', 1], ['map', 1], ['docs', 0]]); assert.equal(one.totals.merged, 1);
  assert.match(formatUsageWeek(one).split('\n')[0], / runs, ~plan [^,]+, 1 merge of their work into main$/, 'not "1 merged": of the runs, that reads');
  const two = usageWeek([of(part, [ids.w1]), { ...of(part, [ids.w1]), project: 'y' }], { now: NOW, usdPerPct: 0.2, sessions });
  assert.equal(two.totals.merged, 2); assert.equal(two.models.reduce((n, m) => n + m.merged, 0), 2, 'by model too');
});

test('norn usage [--week] [--json]: the CLI prints the table (read-only)', () => {
  const { st, part } = fixture();
  onAccount(part, st);   // the run's $ is its session in the home's account cache: none, and the top 5 is empty
  const o = [], e = [];
  const code = main(['usage', '--json', '--state', st, '--now', new Date(NOW).toISOString()], { ...process.env, META_ROOT: path.dirname(st) }, s => o.push(s), s => e.push(s));
  assert.equal(code, 0, e.join('\n'));
  const j = JSON.parse(o.join('\n'));
  assert.ok(j.rows.length >= 3 && j.top.length === 5);
  assert.equal(main(['usage', '--bogus', '--state', st], process.env, () => {}, () => {}), 2);
  assert.equal(main(['usage', '--by', 'stage', '--state', st], process.env, () => {}, () => {}), 2, '--by is lane | model');
});

test('--sources: the files the runs read, summed per project file (a worktree copy is the project\'s file), ranked by the cache reads they caused; the producers unchanged', () => {
  const st = mkTmp('meta-uw-files-'), at = t => ({ now: () => new Date(t), run: null }), L = o => JSON.stringify(o);
  const asst = (i, cr, cc, tool, n) => L({ type: 'assistant', timestamp: '2026-11-12T08:00:00Z', requestId: 'q' + n + i, message: { id: 'm' + n + i, model: 'claude-opus-5-5', content: tool ? [{ type: 'tool_use', id: 'tu' + i, name: 'Read', input: tool }] : [],
    usage: { input_tokens: 0, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: 10 } } });
  const res = (i, chars) => L({ type: 'user', timestamp: '2026-11-12T08:00:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu' + i, content: 'x'.repeat(chars) }] } });
  const run = (n, wt, reads) => {
    const tr = path.join(st, 'tr', 'C--dev-x', n + '.jsonl'), lines = [];
    reads.forEach((input, i) => lines.push(asst(i, 1000 * i, 1000, input, n), res(i, 4000)));
    lines.push(asst(reads.length, 1000 * reads.length, 0, null, n), asst(reads.length + 1, 1000 * reads.length, 0, null, n));
    fs.mkdirSync(path.dirname(tr), { recursive: true }); fs.writeFileSync(tr, lines.join('\n') + '\n');
    const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'water', stage: 'S1', worktree: wt, transcript: tr } }, at('2026-11-12T08:00:00Z')).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0, usage: { cache_read_input_tokens: 9000, cache_creation_input_tokens: 1000, input_tokens: 10, output_tokens: 10 } } }, at('2026-11-12T09:00:00Z'));
  };
  run('a', 'C:\\dev\\x-water', [{ file_path: 'C:\\dev\\x-water\\src\\sim.rs' }, { file_path: 'C:/dev/x-water/src/sim.rs', offset: 5, limit: 10 }, { file_path: 'D:/elsewhere/notes.md' }]);
  run('b', 'C:/dev/x', [{ file_path: 'C:/dev/x/state/x/wt/map/src/sim.rs' }]);
  const part = { project: 'x', items: Object.values(loadState(st).items), dlvs: [] };
  const cacheFile = path.join(st, 'account-usage.json');
  refreshAccountUsage({ projectsDir: path.join(st, 'tr'), cacheFile, now: NOW });
  const u = usageWeek([part], { now: NOW, sources: true, sessions: sessionUsage(cacheFile) });
  const sim = u.files_read.find(z => z.file === 'src/sim.rs');
  assert.deepEqual([sim.runs, sim.reads, sim.whole], [2, 3, 2], 'a worktree path and a wt/<lane> copy are one project file; a read with offset / limit is no whole read');
  assert.ok(u.files_read.some(z => z.file === 'D:/elsewhere/notes.md'), 'a file outside the project keeps its full path');
  assert.deepEqual(u.files_read.map(z => z.reread), [...u.files_read.map(z => z.reread)].sort((a, b) => b - a));
  const read = u.producers.ranked.find(z => z.key === 'tool:Read');
  assert.equal(u.files_read.reduce((a, z) => a + z.reread, 0), read.reread, 'the files share out the Read producer');
  assert.equal(sim.share, sim.reread / u.totals.tokens.cache_read);
  const text = formatUsageWeek(u);
  assert.match(text, /Files read most[^\n]*\n- src\/sim\.rs: 3 reads \(2 whole\) in 2 runs, ~\S+ tokens written -> \S+ cache reads \(~[\d.]+ % of the window's\)/);
  assert.match(text, /a read of lines counts what was read, not the file/);
  assert.doesNotMatch(formatUsageWeek(usageWeek([part], { now: NOW })), /Files read most/, 'only with --sources');
});

test('dashboard: the Spend page shows the top 5, its drawer the lane and stage table; an Agents run node carries its usage-guard chip', async () => {
  const { renderTab } = await import('../engine/dash/ui.mjs');
  const { part, sessions } = fixture();
  const week = usageWeek([part], { now: NOW, usdPerPct: 0.2, sessions });
  const zero = { cache_read: 0, cache_create: 0, input: 0, output: 0, weighted: 0, usd: 0, pct: null, runs: 0, tokens: 0 };
  const p = { project: 'x', window: 'rolling', days: 7, since: '2026-11-06T12:00:00Z', rows: [], totals: { claude: zero, codex: zero, provider: zero, unmeasured: 0 },
    checkins: { ticks: 0 }, calib: { usd_per_pct: 0.2 }, cost: { runs: 0, ms: 1, bytesRead: 0 },
    secondary: null, headline: null, account: null, week };
  const html = renderTab('spend', { parts: [p] }, { project: 'x', now: NOW }), stage = renderTab('spend', { parts: [p], sub: 'stage' }, { project: 'x', now: NOW });
  assert.match(stage, /id="spend-stage"[\s\S]*Lane and stage[\s\S]*<b>water<\/b><\/td><td>S1<\/td>/);
  assert.match(html, /id="spend-top"[\s\S]*200 turns x ~100k context/);
  const ag = renderTab('runs', { tree: [{ id: 'RUN-7', kind: 'run', state: 'running', executor: 'claude', lane: 'water', project: 'x',
    guard: [{ id: 'GRD-1', cls: 'runaway', why: '43.5M cache reads = 6.1x', state: 'open', action: null }] }], queue: [] }, { project: 'x', now: NOW });
  assert.match(ag, /guard-chip" title="GRD-1: 43\.5M cache reads = 6\.1x"><span class="chip bad">runaway<\/span>/);
});

// model-limits S2c: each row names its runs' catalogue families, a top spender its runKey (usage-context S7c); norn usage prints the
// account's readings (weekly + each calibrated family, the rest not calibrated) under the header
test('model column: a row names the families of its runs, a top spender its key; the Readings line under the header', () => {
  const st = mkTmp('meta-uw-model-'), at = t => ({ now: () => new Date(t), run: null });
  const run = (lane, model, cr) => {
    const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane, stage: 'S1', ...(model ? { model } : {}) } }, at('2026-11-12T08:00:00Z')).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0, usage: { cache_read_input_tokens: cr, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 10 } } }, at('2026-11-12T09:00:00Z'));
    return id;
  };
  const ids = { f: run('water', 'fable', 3e6), o: run('water', 'claude-opus-5-5', 2e6), n: run('docs', null, 1e6) };
  const part = { project: 'x', items: Object.values(loadState(st).items), dlvs: [] };
  const readings = { weekly: 78, models: [{ family: 'fable', label: 'Fable', reading: 83, rated: true }, { family: 'opus', label: 'Opus', reading: 8, rated: false }], uncalibrated: ['haiku', 'sonnet'] };
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2, readings, sessions: onAccount(part) });
  assert.deepEqual(u.rows.map(r => [r.lane, r.model]), [['water', 'fable+opus'], ['docs', 'opus']], 'docs named no model: its session did');
  assert.deepEqual(Object.fromEntries(u.top.map(t => [t.id, t.key.family])), { [ids.f]: 'fable', [ids.o]: 'opus', [ids.n]: 'opus' }, 'a top spender carries its runKey (S7c)');
  assert.deepEqual(u.readings, readings, 'the readings ride in the result (--json)');
  const L = formatUsageWeek(u).split('\n');
  assert.equal(L[1], 'Readings: weekly ~78.0 % · Fable ~83.0 % · Opus 8 % as calibrated (no rate yet) · not calibrated: haiku, sonnet');
  assert.match(L.find(l => l.startsWith('lane')), /^lane\s+stage\s+model\s+runs/);
  assert.match(L.find(l => l.startsWith('water')), /^water\s+S1\s+fable\+opus\s+2\s/);
  assert.match(L.find(l => l.startsWith(`- ${ids.f} `)), new RegExp(`^- ${ids.f} water S1 Fable 5.2 done:`));
  assert.ok(!formatUsageWeek(usageWeek([part], { now: NOW })).includes('Readings:'), 'no readings given (API billing, the dash): no line');
  assert.equal(formatUsageWeek(usageWeek([part], { now: NOW, readings: { weekly: null, models: [], uncalibrated: ['haiku', 'sonnet', 'opus', 'fable'] } })).split('\n')[1],
    'Readings: weekly not calibrated · not calibrated: haiku, sonnet, opus, fable');
});

test('norn usage --week: the Readings line from the budget (weekly estimate + model readings), read on a temp root', () => {
  const st = mkTmp('meta-uw-read-'), root = path.dirname(st), cfg = mkTmp('meta-uw-cfg-');
  fs.mkdirSync(path.join(root, 'local'), { recursive: true });
  fs.writeFileSync(path.join(root, 'local', 'budget.json'), JSON.stringify({ reset: '2026-11-11T14:00Z', calib_time_utc: '2026-11-12T00:00Z', calib_pct: 30, usd_per_pct: 2,
    model_calib: { fable: { pct: 8, time_utc: '2026-11-12T00:00Z' } } }));
  const o = [], e = [];
  const code = main(['usage', '--week', '--state', st, '--now', new Date(NOW).toISOString()], { ...process.env, META_ROOT: root, CLAUDE_CONFIG_DIR: cfg }, s => o.push(s), s => e.push(s));
  assert.equal(code, 0, e.join('\n'));
  assert.equal(o.join('\n').split('\n')[1], 'Readings: weekly ~30.0 % · Fable 8 % as calibrated (no rate yet) · not calibrated: haiku, sonnet, opus');
});

// usage-context S7c (PLAN-effort S7c): rows by runKey (model version, window, effort), the cross block of a lane / agent that ran on 2+
// keys, thinking apart; the same runs as the lane / stage table (one accounting path: the cell sum)
function keyFixture(runs) {
  const st = mkTmp('meta-uw-key-'), at = t => ({ now: () => new Date(t), run: null }), ids = [];
  for (const [i, x] of runs.entries()) {
    const day = 10 + (i % 3), tr = x.ran ? path.join(st, 'tr', `${i}.jsonl`) : null;
    if (tr) { fs.mkdirSync(path.dirname(tr), { recursive: true }); fs.writeFileSync(tr, [JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } }),
      JSON.stringify({ type: 'assistant', effort: x.ran, message: { id: 'm' + i, model: 'claude-opus-5-5', content: [], usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 1, output_tokens: 1 } } })].join('\n') + '\n'); }
    const fin = path.join(st, 'f', `${i}.json`);
    fs.mkdirSync(path.dirname(fin), { recursive: true }); fs.writeFileSync(fin, JSON.stringify({ num_turns: x.turns ?? 10 }));
    const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: x.lane, stage: 'S1', agent: x.agent ?? 'imp', model: x.model ?? 'claude-opus-5-5', effort: x.effort, final: fin, ...(tr ? { transcript: tr } : {}) } }, at(`2026-11-${day}T08:00:00Z`)).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: x.outcome ?? 'done', exit: 0, model: x.model ?? 'claude-opus-5-5',
      usage: { cache_read_input_tokens: x.cr ?? 1e6, cache_creation_input_tokens: 1000, input_tokens: 10, output_tokens: x.out ?? 1000, ...(x.think ? { output_tokens_details: { thinking_tokens: x.think } } : {}) } } }, at(`2026-11-${day}T09:00:00Z`));
    ids.push(id);
  }
  const part = { project: 'x', items: Object.values(loadState(st).items), dlvs: [] };
  return { ids, part, sessions: onAccount(part) };
}
const keyOfRow = r => `${r.key.label} ${r.key.effort}`;

test('two runs of one lane at high and xhigh give two rows and one cross line', () => {
  const { part, sessions } = keyFixture([{ lane: 'water', effort: 'high', turns: 20, cr: 2e6 }, { lane: 'water', effort: 'xhigh', turns: 40, cr: 6e6, outcome: 'handoff' },
    { lane: 'docs', effort: 'high', turns: 5 }]);
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2, sessions });
  assert.deepEqual(u.models.map(keyOfRow).sort(), ['Opus 5.5 high', 'Opus 5.5 xhigh']);
  const hi = u.models.find(r => r.key.effort === 'high');
  assert.deepEqual([hi.runs, hi.pieces, hi.turns, hi.outcomes.done], [2, 2, 25, 2]);
  assert.equal(hi.ctx_mean, 3e6 / 25, 'mean context per turn = the key\'s cache reads / its turns');
  assert.ok(Math.abs(hi.per_done - hi.usd / 2) < 1e-12, '$ per done = all its runs\' $ over its done runs');
  assert.equal(u.cross.length, 1, 'docs ran on one key: no cross line');
  const c = u.cross[0];
  assert.deepEqual([c.lane, c.agent, c.cells.map(keyOfRow)], ['water', 'imp', ['Opus 5.5 xhigh', 'Opus 5.5 high']]);
  assert.deepEqual(c.cells.map(x => [x.turns_per_piece, x.outcomes.handoff, x.outcomes.stopped]), [[40, 1, 0], [20, 0, 0]]);
  assert.ok(Math.abs(c.cells[0].usd_per_turn - c.cells[0].usd / 40) < 1e-12);
  const sum = k => u.models.reduce((a, r) => a + r[k], 0), lane = k => u.rows.reduce((a, r) => a + r[k], 0);
  assert.equal(sum('runs'), lane('runs')); assert.ok(Math.abs(sum('usd') - lane('usd')) < 1e-12, 'the key rows sum to the lane / stage rows');
  assert.ok(u.top.every(t => t.key && t.key.effort), 'a top spender carries its key');
  const txt = formatUsageWeek(u, { by: 'model' });
  assert.match(txt, /^Opus 5\.5\s+high\s+2\s+2\s+25\s/m);
  assert.match(txt, /^- x water \/ imp: Opus 5\.5 xhigh .*\| Opus 5\.5 high /m);
  assert.doesNotMatch(txt, /^lane\s+stage/m, '--by model: the key table, not the lane table');
  assert.match(formatUsageWeek(u), /^lane\s+stage/m, 'the lane table stays the default');
  assert.match(formatUsageWeek(u), /^- RUN-\d+ water S1 Opus 5\.5 xhigh handoff:/m, 'effort on every run line');
});

// usage-context S3: turns (median / max), context per turn and hand-off churn on the lane / stage rows, from the one cell sum
test('a lane / stage row of runs of 40, 60 and 90 turns shows median 60, max 90 and its ctx/turn', () => {
  const { part, sessions } = keyFixture([{ lane: 'water', turns: 40 }, { lane: 'water', turns: 60 }, { lane: 'water', turns: 90 }]);
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2, sessions }), w = u.rows[0];
  assert.deepEqual([w.turns, w.turns_med, w.turns_max], [190, 60, 90]);
  assert.equal(w.ctx_mean, 3e6 / 190);
  assert.equal(w.churn, 0, 'no continuation: no churn');
  assert.match(formatUsageWeek(u), /^lane\s+stage\s+model\s+runs\s+turns med\/max\s+ctx\/turn\s+churn\s/m);
  assert.match(formatUsageWeek(u), /^water\s+S1\s+\S+\s+3\s+60\/90\s+16k\s+0k\s/m);
  assert.equal(u.models[0].turns_max, 90, 'the key rows read the same cell sum');
});
test('a continuation\'s churn sums into its row, the totals and the footer: its start-up + its predecessor\'s context past its no-new-step mark', () => {
  const st = mkTmp('meta-uw-churn-'), at = t => ({ now: () => new Date(t), run: null }), wt = path.join(st, 'wt');
  const tr = (n, rows) => { const f = path.join(st, 'tr', n + '.jsonl'); fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, rows.map(([c, edit], i) => JSON.stringify({ type: 'assistant', timestamp: '2026-11-10T08:0' + i + ':00Z', requestId: `q${n}${i}`, message: { id: `m${n}${i}`, model: 'claude-opus-5-5', role: 'assistant',
      usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: c, output_tokens: 1 }, content: edit ? [{ type: 'tool_use', id: `t${n}${i}`, name: 'Edit', input: { file_path: path.join(wt, edit) } }] : [] } })).join('\n') + '\n'); return f; };
  const marks = { role: 'implementer', no_new_step_k: 170, handoff_k: 200, hard_max_k: 240, src: 'role' }, ids = [];
  for (const [i, f] of [tr('a', [[40000, 'a.mjs'], [170000], [190000]]), tr('b', [[50000], [70000, 'b.mjs'], [80000]])].entries()) {
    const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'water', stage: 'S1', model: 'claude-opus-5-5', transcript: f, ctx_marks: marks, ...(i ? { resume_of: ids[0] } : {}) } }, at(`2026-11-1${i}T08:00:00Z`)).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: i ? 'done' : 'handoff', exit: 0, model: 'claude-opus-5-5', usage: { cache_read_input_tokens: (2 - i) * 1e6, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 1 } } }, at(`2026-11-1${i}T09:00:00Z`));
    ids.push(id);
  }
  const part = { project: 'x', items: Object.values(loadState(st).items), dlvs: [] }, u = usageWeek([part], { now: NOW, usdPerPct: 0.2, sessions: onAccount(part) });
  assert.equal(u.rows[0].churn, 410000, '50k start-up + 190k and 170k at or past the 170k mark');
  assert.deepEqual([u.totals.churn, u.totals.churn_share], [410000, 410000 / 3e6]);
  assert.match(formatUsageWeek(u), /^Hand-off churn 410k = ~13\.7 % of the window's cache reads /m);
  assert.equal(usageWeek([part], { now: NOW, sessions: onAccount(part), money: true }).totals.churn, null, 'money mode reads no transcript: no churn');
});
test('thinking is shown apart and the weighted / $ total is unchanged (norn usage)', () => {
  const kf = x => { const k = keyFixture([x]); return usageWeek([k.part], { now: NOW, usdPerPct: 0.2, sessions: k.sessions }); };
  const a = kf({ lane: 'water', effort: 'high', out: 1000, think: 600 }), b = kf({ lane: 'water', effort: 'high', out: 1000 });
  assert.equal(a.models[0].tokens.thinking, 600); assert.equal(a.models[0].tokens.output, 1000, 'output keeps its thinking');
  assert.equal(a.rows[0].tokens.thinking, 600); assert.equal(a.totals.tokens.thinking, 600);
  assert.equal(a.models[0].usd, b.models[0].usd); assert.equal(a.totals.pct, b.totals.pct);
  assert.match(formatUsageWeek(a, { by: 'model' }), /^Opus 5\.5\s+high\s+1\s+1\s+10\s+1\.0M\s+1k\s+0k\s+1k\s/m, 'output 0.4k not thinking, thinking 0.6k');
  assert.match(formatUsageWeek(a), /output \d+k \(thinking 1k\)/, 'the top spender line names its thinking');
});

test('a run whose transcript effort differs from data.effort is keyed by data.effort and flagged', () => {
  const { ids, part, sessions } = keyFixture([{ lane: 'water', effort: 'high', ran: 'medium' }, { lane: 'water', effort: 'high', ran: 'high' }]);
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2, sessions });
  assert.deepEqual(u.models.map(keyOfRow), ['Opus 5.5 high']);
  assert.equal(u.models[0].effort_differs, 1);
  const t = Object.fromEntries(u.top.map(x => [x.id, x.effort_ran ?? null]));
  assert.deepEqual(t, { [ids[0]]: 'medium', [ids[1]]: null }, 'only the run that ran at another effort names it');
  assert.match(formatUsageWeek(u, { by: 'model' }), /^Opus 5\.5\s+high .*\(1 ran at another effort\)/m);
  assert.match(formatUsageWeek(u), new RegExp(`^- ${ids[0]} water S1 Opus 5\\.5 high \\(ran medium\\) done:`, 'm'));
});

// usage-context S1a: the sessions outside runs - each Claude session in the project's folders (its root, its state, its worktrees, as
// Claude Code names the folder) whose id is on no run or check-in record; the account headline split into runs, this project's hand
// sessions and elsewhere. Read from the account cache (o.accountFile: cost.mjs accountSessions), never a second sum.
const claudeDir = p => path.resolve(p).split(path.sep).join('/').replace(/[^A-Za-z0-9]/g, '-');
function handFixture({ chat = false } = {}) {
  const st = mkTmp('meta-uw-hand-'), root = path.dirname(path.dirname(st)), pd = path.join(mkTmp('meta-uw-cl-'), 'projects'), at = t => ({ now: () => new Date(t), run: null });
  const L = (id, cr, ts, model = 'claude-opus-5-5', cc = 0, inp = 0) => JSON.stringify({ type: 'assistant', timestamp: ts, requestId: 'q' + id, effort: 'medium',
    message: { id, model, role: 'assistant', content: [], usage: { cache_read_input_tokens: cr, cache_creation_input_tokens: cc, input_tokens: inp, output_tokens: 0 } } }) + '\n';
  const w = (rel, s) => { const f = path.join(pd, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
  const R = claudeDir(root), W = claudeDir(path.join(st, 'wt', 'water'));
  // a Claude Code <synthetic> line first (an interrupted request): no request the account counts, so not the session's model
  w(`${R}/hand1.jsonl`, L('h0', 0, '2026-11-12T09:59:00Z', '<synthetic>') + L('h1', 3e6, '2026-11-12T10:00:00Z', 'claude-fable-5-2', 1000, 10) + L('h2', 1e6, '2026-11-12T11:00:00Z', 'claude-opus-5-5', 0, 0));
  const ck = w(`${R}/ck1.jsonl`, L('k1', 2e6, '2026-11-12T09:00:00Z'));
  w(`${W}/runw.jsonl`, L('r1', 5e6, '2026-11-12T08:10:00Z'));
  w(`${W}/runw/subagents/agent-a.jsonl`, L('r2', 1e6, '2026-11-12T08:20:00Z'));
  w(`${W}/runw/subagents/agent-b.jsonl`, L('r3', 2e6, '2026-11-12T08:25:00Z', 'claude-sonnet-5-5'));
  w('C--elsewhere/away.jsonl', L('e1', 4e6, '2026-11-12T12:00:00Z'));
  // S1c: Norn's own chat - its thread's segment line names the session; it ran in the project root folder, where a hand session would be
  if (chat) { w(`${R}/chat1.jsonl`, L('c1', 6e6, '2026-11-12T13:00:00Z', 'claude-sonnet-5-5'));
    fs.mkdirSync(path.join(st, 'chat'), { recursive: true });
    fs.writeFileSync(path.join(st, 'chat', 'thread.jsonl'), JSON.stringify({ ts: '2026-11-12T12:59:00Z', seg: 1, kind: 'segment', n: 1, session_id: 'chat1', executor: 'claude', model: 'claude-sonnet-5-5', effort: 'low', why: 'first' }) + '\n'); }
  const run = (data, end, t) => { const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', model: 'claude-opus-5-5', ...data } }, at(t)).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0, ...end } }, at(t.replace('T08', 'T09'))); return id; };
  const u = cr => ({ cache_read_input_tokens: cr, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 0 });
  // the final usage as Claude Code writes it: low (no subagents, part of the main thread) - the runs are priced from their sessions
  run({ kind: 'worker', lane: 'water', stage: 'S1', session_id: 'runw' }, { usage: u(1e6) }, '2026-11-12T08:00:00Z');
  run({ kind: 'checkin' }, { usage: u(5e5), transcript: ck }, '2026-11-12T08:30:00Z');
  const cacheFile = path.join(st, 'account-usage.json');
  refreshAccountUsage({ projectsDir: pd, cacheFile, now: NOW });
  const part = { project: 'x', items: Object.values(loadState(st).items), dlvs: [], root, state: st };
  return { st, root, pd, part, accountFile: cacheFile };
}

test('a transcript in the project root with no run record is a hand-session row with its model family split', () => {
  const { part, accountFile, root } = handFixture();
  const o = usageWeek([part], { now: NOW, usdPerPct: 0.2, accountFile }).outside;
  assert.deepEqual(o.sessions.map(s => s.id), ['hand1']);
  const h = o.sessions[0];
  assert.deepEqual([h.project, h.folder, h.calls, h.cache_read, h.by_family], ['x', claudeDir(root), 2, 4e6, { fable: 3e6, opus: 1e6 }]);
  assert.equal(h.ctx_mean, (4e6 + 1000 + 10) / 2, 'mean context per call: cache reads + writes + input over the calls');
  assert.deepEqual([h.first, h.last], ['2026-11-12T10:00:00.000Z', '2026-11-12T11:00:00.000Z']);
  assert.ok(h.usd > 0 && Math.abs(h.pct - h.usd / 0.2) < 1e-9);
  assert.deepEqual([o.hand.sessions, o.hand.usd], [1, h.usd]);
  const txt = formatUsageWeek(usageWeek([part], { now: NOW, usdPerPct: 0.2, accountFile }));
  assert.match(txt, /Sessions outside runs/); assert.match(txt, /hand1 .*fable 3\.0M.*opus 1\.0M/);
});

test('a run\'s own transcript (and its subagent files) is never counted as a hand session', () => {
  const { part, accountFile } = handFixture();
  const o = usageWeek([part], { now: NOW, usdPerPct: 0.2, accountFile }).outside;
  assert.ok(!o.sessions.some(s => ['runw', 'ck1', 'agent-a'].includes(s.id)), 'the worker (session id), the check-in (transcript path) and the subagent file are runs');
  assert.deepEqual([o.run_sessions.sessions, o.run_sessions.cache_read], [2, 10e6], 'the account side of the runs: 5M + its subagents 1M + 2M + the check-in 2M');
});

test('a session in a folder of no project is counted under elsewhere', () => {
  const { part, accountFile } = handFixture();
  const o = usageWeek([part], { now: NOW, usdPerPct: 0.2, accountFile }).outside;
  assert.deepEqual([o.elsewhere.sessions, o.elsewhere.cache_read], [1, 4e6]);
  assert.ok(!o.sessions.some(s => s.id === 'away'));
  const none = usageWeek([part], { now: NOW, usdPerPct: 0.2 });
  assert.equal(none.outside, null, 'no account cache: no block');
});

test('the weekly split (runs + hand + elsewhere) sums to the headline within 1 %', () => {
  const { st, part, accountFile } = handFixture();
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2, accountFile }), o = u.outside;
  assert.equal(o.headline.cache_read, 18e6, 'hand 4M + check-in 2M + worker 5M + its subagents 1M + 2M + elsewhere 4M');
  assert.ok(Math.abs(o.residual.pct) < 1, `residual ${o.residual.pct} %`);
  assert.ok(Math.abs(o.runs.usd - o.run_sessions.usd) < 1e-9, 'the runs table: its sessions\' $ on the account');
  assert.equal(u.totals.tokens.cache_read, 10e6, 'the runs table reads the sessions (subagents in), not the final usage (1.5M)');
  assert.ok(o.runs.usd > 0 && Math.abs(o.runs.usd - u.rows.reduce((a, r) => a + r.usd, 0)) < 1e-9, 'runs = the runs table\'s $ (one sum)');
  assert.ok(Math.abs(o.runs.usd + o.hand.usd + o.elsewhere.usd - o.headline.usd) < 1e-9, JSON.stringify(o));
  assert.ok(Math.abs(o.residual.usd) < 1e-9 && Math.abs(o.residual.pct) < 1e-9);
  const out = [], err = [];
  assert.equal(main(['usage', '--json', '--state', st, '--now', new Date(NOW).toISOString()], { ...process.env, META_ROOT: path.dirname(st) }, s => out.push(s), s => err.push(s)), 0, err.join('\n'));
  const j = JSON.parse(out.join('\n'));
  assert.deepEqual([j.outside.headline.cache_read, j.outside.hand.sessions + j.outside.elsewhere.sessions], [18e6, 2], '--json carries the block (the account cache of the state dir; --state alone names no root)');
});

test('norn usage says how many runs have no transcript left (not priced, no guess from the final usage)', () => {
  const { st, part, accountFile } = handFixture(), at = t => ({ now: () => new Date(t), run: null });
  const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'map', stage: 'S2', session_id: 'gone' } }, at('2026-11-12T10:00:00Z')).id;
  record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0, usage: { cache_read_input_tokens: 9e6, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 0 } } }, at('2026-11-12T11:00:00Z'));
  const u = usageWeek([{ ...part, items: Object.values(loadState(st).items) }], { now: NOW, usdPerPct: 0.2, accountFile });
  assert.equal(u.totals.unmeasured, 1);
  assert.equal(u.totals.tokens.cache_read, 10e6, 'the gone run adds nothing');
  assert.match(formatUsageWeek(u), /1 run with no transcript left \(not priced\)/);
});

// eight reviews on a CLI that reports no tokens read "0 turns, 0k, $0.00 list price, $0.00 a done run"
test('a row none of whose runs was measured reads "-" in every token and $ column, never 0', () => {
  const { st, part, sessions } = fixture(), at = t => ({ now: () => new Date(t), run: null });
  const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'grok', kind: 'cli', model: 'gpt-6.3-astra', effort: 'high', lane: 'rev', stage: 'R1' } }, at('2026-11-12T10:00:00Z')).id;
  record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0 } }, at('2026-11-12T11:00:00Z'));
  const u = usageWeek([{ ...part, items: Object.values(loadState(st).items), dlvs: [...part.dlvs, { id: 'DLV-3', runs: [id], merged_at: '2026-11-12T12:00:00Z' }] }], { now: NOW, sessions });
  const line = (by, re) => formatUsageWeek(u, { by }).split('\n').find(l => re.test(l)).trim().split(/\s{2,}/);
  assert.deepEqual(line('lane', /^rev /), ['rev', 'R1', 'astra', '1', '-', '-', '0k', '-', '-', '-', '-', '-', '1/0/0', '1', '-']);
  assert.deepEqual(line('model', /^gpt-6\.3-astra /), ['gpt-6.3-astra', 'high', '1', '1', '-', '-', '-', '-', '-', '-', '1/0/0', '-', '-', '-', '- (1)']);
  assert.deepEqual(u.totals.tokens, usageWeek([part], { now: NOW, sessions }).totals.tokens, 'it adds nothing to the totals');
});

// usage-context S1b (RM-a-102): the counts line's unfinished $ is the runs table's - each run's session in the account cache - never the CLI's
// end.cost_usd (a third source: the main thread without its subagents)
test('the unfinished $ of the counts line reads the same source as the runs table', () => {
  const { st, pd, part, accountFile } = handFixture(), at = t => ({ now: () => new Date(t), run: null });
  const W = path.join(pd, claudeDir(path.join(st, 'wt', 'water')));
  fs.writeFileSync(path.join(W, 'stop1.jsonl'), JSON.stringify({ type: 'assistant', timestamp: '2026-11-12T10:30:00Z', requestId: 'qs',
    message: { id: 'ms', model: 'claude-opus-5-5', role: 'assistant', content: [], usage: { cache_read_input_tokens: 3e6, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 0 } } }) + '\n');
  refreshAccountUsage({ projectsDir: pd, cacheFile: accountFile, now: NOW });
  const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'water', stage: 'S2', session_id: 'stop1' } }, at('2026-11-12T10:00:00Z')).id;
  record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'stopped', exit: 0, cost_usd: 0.01, usage: { cache_read_input_tokens: 1, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 0 } } }, at('2026-11-12T11:00:00Z'));
  const u = usageWeek([{ ...part, items: Object.values(loadState(st).items) }], { now: NOW, usdPerPct: 0.2, accountFile });
  assert.ok(Math.abs(u.counts.unfinished.usd - 0.6) < 1e-9, `3M Opus 5.5 cache reads = $0.60, not end.cost_usd: ${u.counts.unfinished.usd}`);
  assert.match(u.counts.text, /unfinished 1 \(\$0\.60: 1 stopped\)/);
  assert.ok(Math.abs(u.counts.usd - u.outside.runs.usd) < 1e-9, 'the counts\' $ is the runs table\'s');
});

// usage-context S1c (DEC-b-510): Norn's own chat (<state>/chat/thread.jsonl, its sessions named by its segment lines) is its own row, and
// each hand / chat session is keyed like a run (the model of its requests, the effort its transcript records) into the same key rows
test('a session named by the chat thread\'s segment line is the row Norn chat, not a hand session', () => {
  const { part, accountFile } = handFixture({ chat: true });
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2, accountFile }), o = u.outside;
  assert.deepEqual(o.sessions.map(s => s.id), ['hand1'], 'the chat session is no hand session');
  assert.deepEqual([o.chat.sessions, o.chat.cache_read], [1, 6e6]);
  assert.deepEqual(o.chat_sessions.map(s => [s.id, s.project]), [['chat1', 'x']]);
  assert.ok(Math.abs(o.runs.usd + o.hand.usd + o.chat.usd + o.elsewhere.usd - o.headline.usd) < 1e-9, 'the split still sums to the headline');
  assert.match(formatUsageWeek(u), /\+ Norn chat \$[\d.]+ \(1 session\)/);
});

test('a hand session on Fable at medium effort is a --by model row beside the runs\' rows, marked hand', () => {
  const { part, accountFile } = handFixture({ chat: true });
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2, accountFile }), row = (k, l) => u.models.find(m => m.kind === k && m.key.label === l);
  const h = row('hand', 'Fable 5.2'), c = row('chat', 'Sonnet 5.5');
  assert.ok(h, JSON.stringify(u.models.map(m => [m.kind, m.key.label, m.key.effort])));
  assert.deepEqual([h.key.effort, h.runs, h.tokens.cache_read, h.turns], ['medium', 1, 4e6, 2], 'keyed by its first request\'s model (not the <synthetic> line before it) and its transcript\'s effort; its calls are its turns');
  assert.deepEqual([c.key.effort, c.runs, c.tokens.cache_read], ['low', 1, 6e6], 'the chat session: the effort its segment line records');
  assert.ok(u.models.some(m => m.kind === 'run'), 'the runs\' rows stay, marked run');
  const sum = k => u.models.filter(m => m.kind === k).reduce((a, m) => a + m.usd, 0);
  assert.ok(Math.abs(sum('run') - u.rows.reduce((a, r) => a + r.usd, 0)) < 1e-9, 'the run key rows = the lane totals');
  assert.ok(Math.abs(sum('hand') - u.outside.hand.usd) < 1e-9 && Math.abs(sum('chat') - u.outside.chat.usd) < 1e-9, 'the hand / chat key rows = the outside rows (one sum)');
  const txt = formatUsageWeek(u, { by: 'model' });
  assert.match(txt, /^Fable 5\.2 \[hand\]\s+medium\s+1 /m); assert.match(txt, /^Sonnet 5\.5 \[chat\]\s+low\s+1 /m);
});
