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
import { main } from '../engine/bin/norn.mjs';

after(cleanTmp);
const NOW = Date.parse('2026-11-13T12:00:00Z');
function fixture() {
  const st = mkTmp('meta-uw-'), at = t => ({ now: () => new Date(t), run: null });
  const run = (lane, stage, day, outcome, cr, out, turns) => {
    const fin = path.join(st, 'f', `${lane}-${stage}-${day}.json`);
    fs.mkdirSync(path.dirname(fin), { recursive: true }); fs.writeFileSync(fin, JSON.stringify({ num_turns: turns }));
    const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane, stage, final: fin } }, at(`2026-11-${day}T08:00:00Z`)).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome, exit: 0, usage: { cache_read_input_tokens: cr, cache_creation_input_tokens: 1000, input_tokens: 10, output_tokens: out } } }, at(`2026-11-${day}T09:00:00Z`));
    return id;
  };
  const ids = {
    w1: run('water', 'S1', 10, 'done', 20e6, 50000, 200), w2: run('water', 'S1', 11, 'handoff', 10e6, 20000, 100),
    m1: run('map', 'S2', 12, 'done', 4e6, 10000, 40), m2: run('map', 'S2', 12, 'stopped', 1e6, 5000, 20),
    d1: run('docs', 'S1', 13, 'done', 2e6, 4000, 25), old: run('water', 'S1', '01', 'done', 99e6, 1, 1),
  };
  const dlvs = [{ id: 'DLV-1', runs: [ids.w1, ids.w2], merged_at: '2026-11-12T10:00:00Z' }, { id: 'DLV-2', runs: [ids.m1], merged_at: null }];
  return { st, ids, part: { project: 'x', items: Object.values(loadState(st).items), dlvs } };
}

test('weekly table per lane + stage: runs, tokens by type, ~plan share, outcomes, merged, tokens per merged branch; top 5 with why', () => {
  const { ids, part } = fixture();
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2 });
  assert.equal(u.days, 7);
  const row = (lane, stage) => u.rows.find(r => r.lane === lane && r.stage === stage);
  const w = row('water', 'S1');
  assert.equal(w.runs, 2, 'the run before the window is out');
  assert.deepEqual(w.tokens, { input: 20, cache_create: 2000, cache_read: 30e6, output: 70000 });
  assert.deepEqual(w.outcomes, { done: 1, stopped: 0, handoff: 1, other: 0, merged: 1 });
  assert.equal(w.merged, 1);
  assert.deepEqual(w.per_merged, { cache_read: 30e6, output: 70000, pct: w.pct });
  assert.ok(w.pct > 0 && w.pct_approx === true);
  assert.equal(row('map', 'S2').merged, 0); assert.equal(row('map', 'S2').per_merged, null);
  assert.deepEqual(u.rows.map(r => r.lane), ['water', 'map', 'docs'], 'ranked by the plan share they used');
  const sum = u.rows.reduce((a, r) => a + r.pct, 0);
  assert.ok(Math.abs(sum - u.totals.pct) < 1e-9);
  assert.equal(u.top.length, 5);
  assert.equal(u.top[0].id, ids.w1);
  assert.match(u.top[0].why, /200 turns x ~100k context/);
  const txt = formatUsageWeek(u);
  assert.match(txt, /water\s+S1\s+-\s+2\s+.*30\.0M/, 'no run named a model: the model column reads -');
  assert.match(txt, /~\d/, 'the plan share says ~');
  assert.match(txt, /Top 5 spenders/);
});

test('norn usage [--week] [--json]: the CLI prints the table (read-only)', () => {
  const { st } = fixture();
  const o = [], e = [];
  const code = main(['usage', '--json', '--state', st, '--now', new Date(NOW).toISOString()], { ...process.env, META_ROOT: path.dirname(st) }, s => o.push(s), s => e.push(s));
  assert.equal(code, 0, e.join('\n'));
  const j = JSON.parse(o.join('\n'));
  assert.ok(j.rows.length >= 3 && j.top.length === 5);
  assert.equal(main(['usage', '--bogus', '--state', st], process.env, () => {}, () => {}), 2);
});

test('--sources: the files the runs read, summed per project file (a worktree copy is the project\'s file), ranked by the cache reads they caused; the producers unchanged', () => {
  const st = mkTmp('meta-uw-files-'), at = t => ({ now: () => new Date(t), run: null }), L = o => JSON.stringify(o);
  const asst = (i, cr, cc, tool) => L({ type: 'assistant', timestamp: '2026-11-12T08:00:00Z', requestId: 'q' + i, message: { id: 'm' + i, content: tool ? [{ type: 'tool_use', id: 'tu' + i, name: 'Read', input: tool }] : [],
    usage: { input_tokens: 0, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: 10 } } });
  const res = (i, chars) => L({ type: 'user', timestamp: '2026-11-12T08:00:00Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu' + i, content: 'x'.repeat(chars) }] } });
  const run = (n, wt, reads) => {
    const tr = path.join(st, 'tr', n + '.jsonl'), lines = [];
    reads.forEach((input, i) => lines.push(asst(i, 1000 * i, 1000, input), res(i, 4000)));
    lines.push(asst(reads.length, 1000 * reads.length, 0, null), asst(reads.length + 1, 1000 * reads.length, 0, null));
    fs.mkdirSync(path.dirname(tr), { recursive: true }); fs.writeFileSync(tr, lines.join('\n') + '\n');
    const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'water', stage: 'S1', worktree: wt, transcript: tr } }, at('2026-11-12T08:00:00Z')).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0, usage: { cache_read_input_tokens: 9000, cache_creation_input_tokens: 1000, input_tokens: 10, output_tokens: 10 } } }, at('2026-11-12T09:00:00Z'));
  };
  run('a', 'C:\\dev\\x-water', [{ file_path: 'C:\\dev\\x-water\\src\\sim.rs' }, { file_path: 'C:/dev/x-water/src/sim.rs', offset: 5, limit: 10 }, { file_path: 'D:/elsewhere/notes.md' }]);
  run('b', 'C:/dev/x', [{ file_path: 'C:/dev/x/state/x/wt/map/src/sim.rs' }]);
  const part = { project: 'x', items: Object.values(loadState(st).items), dlvs: [] };
  const u = usageWeek([part], { now: NOW, sources: true });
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
  const { part } = fixture();
  const week = usageWeek([part], { now: NOW, usdPerPct: 0.2 });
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

// model-limits S2c: each row and top spender names its catalogue family (modelInfo of the run's data.model); norn usage prints the
// account's readings (weekly + each calibrated family, the rest not calibrated) under the header
test('model column: a row names the families of its runs, a top spender its own; the Readings line under the header', () => {
  const st = mkTmp('meta-uw-model-'), at = t => ({ now: () => new Date(t), run: null });
  const run = (lane, model, cr) => {
    const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane, stage: 'S1', ...(model ? { model } : {}) } }, at('2026-11-12T08:00:00Z')).id;
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0, usage: { cache_read_input_tokens: cr, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 10 } } }, at('2026-11-12T09:00:00Z'));
    return id;
  };
  const ids = { f: run('water', 'fable', 3e6), o: run('water', 'claude-opus-5-5', 2e6), n: run('docs', null, 1e6) };
  const part = { project: 'x', items: Object.values(loadState(st).items), dlvs: [] };
  const readings = { weekly: 78, models: [{ family: 'fable', label: 'Fable', reading: 83, rated: true }, { family: 'opus', label: 'Opus', reading: 8, rated: false }], uncalibrated: ['haiku', 'sonnet'] };
  const u = usageWeek([part], { now: NOW, usdPerPct: 0.2, readings });
  assert.deepEqual(u.rows.map(r => [r.lane, r.model]), [['water', 'fable+opus'], ['docs', '-']]);
  assert.deepEqual(Object.fromEntries(u.top.map(t => [t.id, t.model])), { [ids.f]: 'fable', [ids.o]: 'opus', [ids.n]: null });
  assert.deepEqual(u.readings, readings, 'the readings ride in the result (--json)');
  const L = formatUsageWeek(u).split('\n');
  assert.equal(L[1], 'Readings: weekly ~78.0 % · Fable ~83.0 % · Opus 8 % as calibrated (no rate yet) · not calibrated: haiku, sonnet');
  assert.match(L.find(l => l.startsWith('lane')), /^lane\s+stage\s+model\s+runs/);
  assert.match(L.find(l => l.startsWith('water')), /^water\s+S1\s+fable\+opus\s+2\s/);
  assert.match(L.find(l => l.startsWith(`- ${ids.f} `)), new RegExp(`^- ${ids.f} water S1 fable done:`));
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
