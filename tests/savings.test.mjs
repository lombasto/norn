// savings S1 (RM-b-23, SAVINGS.md 3.1): the hand-off savings model - the same work as one plain session per unit, no hand-off - over
// fixture transcripts with known per-call usage (claude-opus-5-5: input $4, output $20, cache read $0.20, 1-h write $8 per M), so every
// figure is computed by hand below. Synthetic transcripts and fold items in a mkTmp folder; the command runs in-process (no spawn).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { savingsOf, rowOf, replay, callsOfRun, formatSavings, storeSavings, tickSavings, savingsFile, weeksFile, laneLine, runLine, weekLine, A_CENTRAL, W } from '../engine/lib/savings.mjs';
import { savingsCmd } from '../engine/bin/cmd/quality.mjs';

after(cleanTmp);
process.env.TZ = 'UTC';   // the rows name local days
const L = o => JSON.stringify(o), T0 = Date.parse('2026-11-20T10:00:00Z'), iso = s => new Date(T0 + s * 1000).toISOString();
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} ${a} != ${b}`);
// one call: [second, cache_read, cache_create, input, output, tools?] -> transcript lines (tools: [[name, file_path, result text]])
function transcript(file, calls, model = 'claude-opus-5-5') {
  const lines = [];
  calls.forEach(([s, cr, cw, inp, out, tools = []], i) => {
    const content = tools.length ? tools.map(([name, p], j) => ({ type: 'tool_use', id: `tu_${s}_${j}`, name, input: name === 'Bash' ? { command: p } : { file_path: p } })) : [{ type: 'text', text: 'ok' }];
    lines.push(L({ type: 'assistant', timestamp: iso(s), requestId: `req_${s}_${i}`, message: { id: `msg_${s}_${i}`, model, role: 'assistant', content,
      usage: { input_tokens: inp, output_tokens: out, cache_read_input_tokens: cr, cache_creation_input_tokens: cw, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: cw } } } }));
    tools.forEach(([, , text = ''], j) => lines.push(L({ type: 'user', timestamp: iso(s + 1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `tu_${s}_${j}`, content: text }] } })));
  });
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.join('\n') + '\n');
  return file;
}
// a fold item of an ended run; o: { lane, stage, kind, resume_of, outcome, cost, transcript, from, to (seconds), resume (its resume event data) }
const run = (id, o) => ({ id, kind: 'run', state: 'exited', created: iso(o.from), updated: iso(o.to + 30),
  data: { kind: o.kind ?? 'worker', executor: 'claude', lane: o.lane ?? 'build', stage: o.stage ?? 'S1', session_id: 'sid-' + id, resume_of: o.resume_of, brief: o.brief, notes: o.notes },
  end: { outcome: o.outcome ?? 'done', cost_usd: o.cost ?? 1, ...(o.transcript ? { transcript: o.transcript } : {}) },
  history: [{ ev: 'start', ts: iso(o.from) }, { ev: 'end', ts: iso(o.to) }, ...(o.resume ? [{ ev: 'resume', ts: iso(o.to + 10), data: o.resume }] : [])] });

// the 3-session chain: actual 0.18004 + 0.06404 | 0.13004 + 0.09304 | 0.10004 + 0.03044 = $0.59764
function chain(dir, extra = {}) {
  const t1 = transcript(path.join(dir, 't', 'a.jsonl'), [[10, 0, 20000, 10, 1000], [20, 20000, 5000, 10, 1000]]);
  const t2 = transcript(path.join(dir, 't', 'b.jsonl'), [[110, 0, 15000, 10, 500], ...(extra.read ? [[115, 15000, 0, 10, 0, [['Read', extra.read, '']]]] : []), [120, 15000, 10000, 10, 500]]);
  const t3 = transcript(path.join(dir, 't', 'c.jsonl'), [[210, 0, 12000, 10, 200], [220, 12000, 3000, 10, 200]]);
  return [run('RUN-1', { from: 0, to: 50, outcome: 'handoff', transcript: t1, resume: { next: 'RUN-2', count: 1, max: 2 } }),
    run('RUN-2', { from: 100, to: 150, outcome: 'handoff', resume_of: 'RUN-1', transcript: t2, resume: { refused: 'cap 2/2', count: 2, max: 2 } }),
    run('RUN-3', { from: 200, to: 250, resume_of: 'RUN-2', transcript: t3 })];
}
const NOW = T0 + 86400000;
// the run log of fold items (the CLI reads the state dir); the same chain as stage S2 of the same lane, in its own folder
function writeRuns(dir, items) {
  const evs = items.flatMap(r => r.history.map(h => ({ ts: h.ts, id: r.id, kind: 'run', ev: h.ev, by: 'launcher', run: null, data: h.ev === 'start' ? r.data : h.ev === 'end' ? r.end : h.data })));
  fs.writeFileSync(path.join(dir, 'runs.jsonl'), evs.map((e, i) => L({ v: 1, seq: i + 1, ...e })).join('\n') + '\n');
}
const stage2 = dir => chain(dir).map(r => ({ ...r, id: r.id.replace('RUN-', 'RUN-1'), data: { ...r.data, stage: 'S2', session_id: 'sid-2' + r.id, resume_of: r.data.resume_of?.replace('RUN-', 'RUN-1') } }));
const cliIn = dir => argv => { let out = '', err = ''; const code = savingsCmd(argv, { META_ROOT: path.join(dir, 'root'), CLAUDE_CONFIG_DIR: path.join(dir, 'cfg') }, x => { out += x; }, x => { err += x; }); return { code, out, err }; };
const usd = v => `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`;

test('a 3-session chain with known per-call usage gives the hand-computed plain cost to the cent', () => {
  const dir = mkTmp('savings-chain-'), s = savingsOf([{ project: 'p', items: chain(dir), state: dir }], { now: NOW, projectsDir: path.join(dir, 'none') });
  const p = s.projects[0];
  close(p.actual_usd, 0.59764, 'actual');
  // session 1 as recorded (0.24408); E = 25010 + 1000. Session 2: off 11000, its first call reads 26000 (0.01524), the next reads 26000 +
  // writes 10000 (0.09524); E = 25010 + 500 + 11000. Session 3: off 24500, reads 36500 (0.01134), then 36500 + writes 3000 (0.03534)
  close(p.plain.central, 0.40124, 'plain');
  assert.equal(Math.round(p.plain.central * 100), 40);
  close(p.saved.central, 0.40124 - 0.59764);
  assert.equal(p.units.length, 1); assert.equal(p.units[0].sessions, 3); assert.equal(p.units[0].plain_peak, 15010 + 24500, 'session 3\'s last call carries 24500 more');
  close(p.priced_ratio, 0.59764 / 3, 'priced / the CLI\'s 3 x $1');
});

test('a single-session unit saves 0', () => {
  const dir = mkTmp('savings-one-'), t = transcript(path.join(dir, 't', 'a.jsonl'), [[10, 0, 20000, 10, 1000], [20, 20000, 5000, 10, 1000]]);
  const p = savingsOf([{ project: 'p', items: [run('RUN-1', { from: 0, to: 50, transcript: t })] }], { now: NOW }).projects[0];
  close(p.actual_usd, 0.24408);
  for (const k of ['low', 'central', 'high']) close(p.saved[k], 0, k);
  assert.match(formatSavings(savingsOf([{ project: 'p', items: [run('RUN-1', { from: 0, to: 50, transcript: t })] }], { now: NOW })), /1 unit of one session: none: no hand-off/);
});

test('a chain that passes A compacts once and its next call reads C0 and writes W', () => {
  const dir = mkTmp('savings-compact-'), runs = chain(dir), o = { projectsDir: path.join(dir, 'none'), cache: new Map() };
  const unit = runs.map(r => ({ run: r, m: callsOfRun(r, o) }));
  // A 30k, W 2k: session 2's second call would carry 36010 -> one summarising call (reads 36010, writes 8k output: 0.167202), then that call
  // reads C0 = 20010 and writes W = 2000 (0.030042); off = 22010 - 25010. Session 3: off 10500 (0.00854 + 0.03254)
  const r = replay(unit, { A: 30000, W: 2000, drop: false });
  assert.equal(r.compactions, 1);
  close(r.usd, 0.24408 + 0.01524 + 0.167202 + 0.030042 + 0.00854 + 0.03254);
  assert.equal(replay(unit, { A: A_CENTRAL, W, drop: false }).compactions, 0);
});

test('drop removes a call that only reads the hand-off', () => {
  const dir = mkTmp('savings-drop-'), runs = chain(dir, { read: path.join(dir, 'results', 'RUN-1', 'HANDOFF.md') }), o = { projectsDir: path.join(dir, 'none'), cache: new Map() };
  const unit = runs.map(r => ({ run: r, m: callsOfRun(r, o) }));
  assert.deepEqual(unit[1].m.calls[1].tools.map(t => t.name), ['Read']);
  const drop = replay(unit, { A: A_CENTRAL, W, drop: true }), keep = replay(unit, { A: A_CENTRAL, W, drop: false });
  assert.equal(drop.dropped, 1); assert.equal(keep.dropped, 0);
  // the dropped call read 26000 from the cache (0.0052 + 0.00004 input); with no output and an empty result it carried nothing: the rest is equal
  close(keep.usd - drop.usd, (10 * 4 + 26000 * 0.2) / 1e6);
});

test('drop removes the hand-off tail a shell heredoc writes (the trace keeps 400 characters: the norn done after it is cut off)', () => {
  const dir = mkTmp('savings-tail-'), cmd = `cat > ../../notes/x-S1-handoff.md <<'EOF'\n# hand-off\n${'state '.repeat(80)}\nEOF\nnorn done --outcome handoff --handoff-file ../../notes/x-S1-handoff.md`;
  const t1 = transcript(path.join(dir, 't', 'a.jsonl'), [[10, 0, 20000, 10, 1000], [20, 20000, 5000, 10, 1000, [['Bash', cmd, 'ok']]], [30, 26010, 0, 10, 50]]);
  const t2 = transcript(path.join(dir, 't', 'b.jsonl'), [[110, 0, 15000, 10, 500]]);
  const runs = [run('RUN-1', { from: 0, to: 50, outcome: 'handoff', transcript: t1 }), run('RUN-2', { from: 100, to: 150, resume_of: 'RUN-1', transcript: t2 })];
  const unit = runs.map(r => ({ run: r, m: callsOfRun(r, { projectsDir: path.join(dir, 'none') }) }));
  assert.equal(replay(unit, { A: A_CENTRAL, W, drop: true }).dropped, 2, 'the call that writes the hand-off and the one after it');
  assert.equal(replay([unit[0]], { A: A_CENTRAL, W, drop: true }).dropped, 0, 'the last session\'s hand-off tail stays: nothing follows it');
});

test('a run that resumes its predecessor\'s session is out of priced_ratio: its CLI cost covers the whole session', () => {
  const dir = mkTmp('savings-ratio-'), runs = chain(dir);
  runs[1].data.session_id = runs[0].data.session_id; runs[1].end.cost_usd = 1 + 0.22308;   // the CLI's figure: RUN-1's $1 again + its own
  const s = savingsOf([{ project: 'p', items: runs }], { now: NOW, projectsDir: path.join(dir, 'none') }), p = s.projects[0];
  assert.equal(p.cli_usd, 2); close(p.priced_ratio, (0.24408 + 0.13048) / 2, 'RUN-1 and RUN-3 against their $1 each');
  assert.match(formatSavings(s), /The work cost \$0\.60 in 3 runs\.[^]*priced \/ CLI cost: 0\.187, both over the runs with a CLI cost of their own \(the price table is an estimate; the CLI's own figure \$2\.00\)/);
});

test('a run with no transcript counts in unmeasured', () => {
  const dir = mkTmp('savings-unm-'), runs = chain(dir);
  const p = savingsOf([{ project: 'p', items: [...runs, run('RUN-4', { from: 300, to: 350, lane: 'other' })] }], { now: NOW, projectsDir: path.join(dir, 'none') }).projects[0];
  assert.equal(p.unmeasured, 1); assert.equal(p.runs, 3); close(p.actual_usd, 0.59764);
});

test('`net` = `saved` - check-in cost, negative shown as it is', () => {
  const dir = mkTmp('savings-net-'), ck = transcript(path.join(dir, 't', 'k.jsonl'), [[400, 0, 500000, 10, 1000]]);
  fs.mkdirSync(path.join(dir, 'ctx'), { recursive: true }); fs.writeFileSync(path.join(dir, 'ctx', 'RUN-2.json'), L({ sent: ['no_new_step'] }));
  fs.writeFileSync(path.join(dir, 'guard.jsonl'), [L({ v: 1, seq: 1, ts: iso(130), id: 'GRD-1', kind: 'guard', ev: 'create', data: {} }), L({ v: 1, seq: 2, ts: iso(140), id: 'GRD-1', kind: 'guard', ev: 'rule', data: { action: 'mail' } })].join('\n') + '\n');
  const items = [...chain(dir), run('RUN-9', { from: 390, to: 450, kind: 'checkin', lane: null, stage: null, transcript: ck })];
  const s = savingsOf([{ project: 'p', items, state: dir }], { now: NOW, projectsDir: path.join(dir, 'none') }), p = s.projects[0];
  close(p.checkins.usd, (40 + 20000 + 4000000) / 1e6); assert.equal(p.checkins.ticks, 1);
  for (const k of ['low', 'central', 'high']) close(p.net[k], p.saved[k] - p.checkins.usd, k);
  assert.ok(p.net.central < 0);
  assert.match(formatSavings(s), /check-ins cost \$4\.02 \(1\) · net about -\$4 \([^]* · 2 pieces of work, 1 continued in a later run\n/);
  assert.deepEqual(p.counts, { pieces: 2, chained: 1, auto_resumes: 1, refused: { cap: 1 }, slop_resumes: 0, orders: { no_new_step: 1, handoff: 0 }, alarms: { raised: 1, ruled: { mail: 1 } } });
});

test('norn savings --json prints low, central, high, check-ins, net and priced_ratio per project', () => {
  const dir = mkTmp('savings-cli-'); writeRuns(dir, chain(dir));
  let out = '', err = '';
  const code = savingsCmd(['--state', dir, '--now', new Date(NOW).toISOString(), '--json'], { META_ROOT: path.join(dir, 'root'), CLAUDE_CONFIG_DIR: path.join(dir, 'cfg') }, s => { out += s; }, s => { err += s; });
  assert.equal(code, 0, err);
  const p = JSON.parse(out).projects[0];
  for (const k of ['low', 'central', 'high']) { assert.equal(typeof p.saved[k], 'number'); assert.equal(typeof p.net[k], 'number'); }
  close(p.plain.central, 0.40124); assert.equal(typeof p.checkins.usd, 'number'); assert.equal(typeof p.priced_ratio, 'number');
});

// savings S2 (RM-b-23): the tick stores the reading (the dashboard never replays transcripts in a request, RM-b-82) and one line per closed week
test('storeSavings(state, reading) writes <state>/savings.json atomically, keeps the rolling 7 days, and adds one line per closed week to savings-weeks.jsonl once', () => {
  const dir = mkTmp('savings-store-'), items = chain(dir), H = 3600e3, D = 24 * H;
  const at = t => savingsOf([{ project: 'p', items, state: dir }], { now: t, projectsDir: path.join(dir, 'none') });
  const stored = () => JSON.parse(fs.readFileSync(savingsFile(dir), 'utf8')), weeks = () => (fs.existsSync(weeksFile(dir)) ? fs.readFileSync(weeksFile(dir), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []);
  const MON = Date.parse('2026-11-23T00:00:00Z');   // a Monday 00:00Z: the week's end with no plan reset
  const r1 = at(MON - H); storeSavings(dir, r1);
  assert.deepEqual(stored(), r1, 'the whole reading, as savingsOf gave it');
  assert.equal(Date.parse(stored().now) - Date.parse(stored().since), 7 * D, 'the rolling 7 days');
  assert.deepEqual(fs.readdirSync(dir).filter(f => /\.tmp$/.test(f)), [], 'no temp file left: written to a temp name and renamed');
  assert.deepEqual(weeks(), [], 'the week before has been closed for 6 days: this reading is not its week');
  const r2 = at(MON + H / 2); storeSavings(dir, r2);
  assert.deepEqual(stored(), r2, 'the newest reading replaces the last');
  const w = weeks();
  assert.equal(w.length, 1, 'the closed week: one line');
  assert.deepEqual(Object.keys(w[0]), ['week_to', 'since', 'now', 'projects']);
  assert.deepEqual([w[0].week_to, w[0].since, w[0].now], [new Date(MON).toISOString(), r2.since, r2.now], 'the week it closes, and the window the reading really covers');
  const p = r2.projects[0];
  assert.deepEqual(w[0].projects, [{ project: 'p', runs: p.runs, actual_usd: p.actual_usd, saved: p.saved, checkins: p.checkins, net: p.net, unmeasured: p.unmeasured }]);
  storeSavings(dir, at(MON + 2 * H));
  assert.equal(weeks().length, 1, 'the same week is written once');
  storeSavings(dir, at(MON + 7 * D + H));
  assert.deepEqual(weeks().map(x => x.week_to), [MON, MON + 7 * D].map(t => new Date(t).toISOString()), 'the next closed week: its own line');
  // a plan reset sets the week's end (SAVINGS.md 7.4)
  const d2 = mkTmp('savings-reset-'), R = Date.parse('2026-11-25T08:00:00Z');
  storeSavings(d2, savingsOf([{ project: 'p', items: [], state: d2 }], { now: R + 14 * D + H }), { resetAt: new Date(R).toISOString() });
  assert.equal(JSON.parse(fs.readFileSync(weeksFile(d2), 'utf8')).week_to, new Date(R + 14 * D).toISOString());
});

// savings S3 (RM-b-23, SAVINGS.md 7.2 to 7.4): the figure per run, the lane / run / week lines, `norn savings --lane | --run | --weeks`
test('replay\'s `per` sums to its usd, and the first session of a 3-session chain adds its own cost only', () => {
  const dir = mkTmp('savings-per-'), unit = chain(dir).map(r => ({ run: r, m: callsOfRun(r, { projectsDir: path.join(dir, 'none') }) }));
  for (const A of [30000, A_CENTRAL]) for (const drop of [true, false]) { const r = replay(unit, { A, W, drop }); assert.equal(r.per.length, 3); close(r.per.reduce((a, b) => a + b, 0), r.usd, `A ${A} drop ${drop}`); }
  const per = replay(unit, { A: A_CENTRAL, W, drop: true }).per;
  close(per[0], 0.24408, 'session 1 as recorded'); close(per[1], 0.01524 + 0.09524, 'session 2 with its carried context'); close(per[2], 0.01134 + 0.03534, 'session 3');
});

test('a unit row carries per_run for each of its runs', () => {
  const dir = mkTmp('savings-perrun-'), u = savingsOf([{ project: 'p', items: chain(dir), state: dir }], { now: NOW, projectsDir: path.join(dir, 'none') }).projects[0].units[0];
  assert.deepEqual(u.per_run.map(r => r.id), ['RUN-1', 'RUN-2', 'RUN-3']);
  [[0.24408, 0.24408], [0.22308, 0.11048], [0.13048, 0.04668]].forEach(([a, pl], i) => {
    const r = u.per_run[i]; close(r.actual_usd, a, r.id); close(r.plain_usd, pl, r.id); assert.ok(r.plain_low <= pl + 1e-12 && pl <= r.plain_high + 1e-12, r.id);
  });
  close(u.per_run.reduce((a, r) => a + r.plain_usd, 0), u.plain_usd, 'the central plain cost, split by run');
});

// an opened lane read its cost to date and right below it a smaller sum of "72 sessions": two totals, the second of the last 7 days
test('laneLine names the days it covers, sums a lane\'s two stages and keeps the range', () => {
  const d1 = mkTmp('savings-lane-'), d2 = mkTmp('savings-lane2-'), t = transcript(path.join(d1, 't', 'o.jsonl'), [[310, 0, 20000, 10, 1000], [320, 20000, 5000, 10, 1000]]);
  const items = [...chain(d1), ...stage2(d2), run('RUN-30', { from: 300, to: 350, lane: 'other', transcript: t })];
  const p = rowOf(savingsOf([{ project: 'p', items, state: d1 }], { now: NOW, projectsDir: path.join(d1, 'none') })), us = p.units.filter(u => u.lane === 'build');
  assert.equal(us.length, 2);
  const lo = us.reduce((a, u) => a + u.plain_low, 0), hi = us.reduce((a, u) => a + u.plain_high, 0), act = 2 * 0.59764;
  assert.equal(laneLine(p, 'build'), `build, last 7 days: 6 sessions, $1.20. As one plain session per stage about $0.80 (${usd(lo)} to ${usd(hi)}); hand-offs saved about -$0.39 (${usd(lo - act)} to ${usd(hi - act)}). Context peaked at 25k; one session would have reached 40k.`);
  assert.equal(laneLine(p, 'other'), 'other, last 7 days: 1 session, $0.24 · none: no hand-off');
  assert.equal(laneLine(p, 'nope'), 'nope, last 7 days: no ended work run with a transcript');
});

// RUN-2050 handed its work to RUN-2059 and read "none: no hand-off": every first session did
test('runLine: only a unit of one session reads none: no hand-off; the first of more reads its own part of the plain session, less the hand-off it wrote', () => {
  const dir = mkTmp('savings-runline-'), t = transcript(path.join(dir, 't', 'o.jsonl'), [[310, 0, 20000, 10, 1000], [320, 20000, 5000, 10, 1000]]);
  const p = savingsOf([{ project: 'p', items: [...chain(dir), run('RUN-30', { from: 300, to: 350, lane: 'other', transcript: t })], state: dir }], { now: NOW, projectsDir: path.join(dir, 'none') }).projects[0];
  assert.equal(runLine(p, 'RUN-1'), 'RUN-1 (build | S1, session 1 of 3): cost $0.24; its calls in one plain session about $0.24 ($0.24 to $0.24): saved about $0.00 ($0.00 to $0.00)');
  assert.equal(runLine(p, 'RUN-30'), 'RUN-30 (other | S1, session 1 of 1): cost $0.24 · none: no hand-off');
  const r = p.units.find(u => u.lane === 'build').per_run[1];
  assert.equal(runLine(p, 'RUN-2'), `RUN-2 (build | S1, session 2 of 3): cost $0.22; its calls in one plain session about $0.11 (${usd(r.plain_low)} to ${usd(r.plain_high)}): saved about -$0.11 (${usd(r.plain_low - r.actual_usd)} to ${usd(r.plain_high - r.actual_usd)})`);
  // the second call writes the hand-off, the third ends the run: $0.07 of its $0.25, which one plain session does not spend
  const wrote = transcript(path.join(dir, 't', 'w.jsonl'), [[410, 0, 20000, 10, 1000], [420, 20000, 5000, 10, 1000, [['Write', path.join(dir, 'HANDOFF.md'), 'ok']]], [430, 26010, 0, 10, 50]]);
  const next = transcript(path.join(dir, 't', 'n.jsonl'), [[510, 0, 15000, 10, 500]]), o = { lane: 'hand' };
  const q = savingsOf([{ project: 'p', items: [run('RUN-41', { ...o, from: 400, to: 450, outcome: 'handoff', transcript: wrote }), run('RUN-42', { ...o, from: 500, to: 550, resume_of: 'RUN-41', transcript: next })] }], { now: NOW, projectsDir: path.join(dir, 'none') }).projects[0];
  assert.equal(runLine(q, 'RUN-41'), 'RUN-41 (hand | S1, session 1 of 2): cost $0.25; its calls in one plain session about $0.18 ($0.18 to $0.25): saved about -$0.07 (-$0.07 to $0.00)');
});

// RUN-1582 read "session 2 of 18" and a saving: it was the lane's second merge of that week, and no merge goes on with another one's work
test('two merges of one lane are two pieces of work of one session each; a resumed merge is session 2 of its own', () => {
  const dir = mkTmp('savings-merge-'), t = (n, s) => transcript(path.join(dir, 't', n + '.jsonl'), [[s + 10, 0, 20000, 10, 1000], [s + 20, 20000, 5000, 10, 1000]]);
  const m = (id, from, o) => run(id, { stage: 'MERGE', from, to: from + 50, transcript: t(id, from), ...o });
  const p = savingsOf([{ project: 'p', items: [m('RUN-1', 0), m('RUN-2', 100), m('RUN-3', 200, { outcome: 'crash' }), m('RUN-4', 300, { resume_of: 'RUN-3' })], state: dir }], { now: NOW, projectsDir: path.join(dir, 'none') }).projects[0];
  assert.deepEqual(p.units.map(u => u.runs.join(' ')).sort(), ['RUN-1', 'RUN-2', 'RUN-3 RUN-4']);
  assert.equal(runLine(p, 'RUN-2'), 'RUN-2 (build | MERGE, session 1 of 1): cost $0.24 · none: no hand-off');
  assert.match(runLine(p, 'RUN-4'), /^RUN-4 \(build \| MERGE, session 2 of 2\): cost \$0\.24; its calls in one plain session about /);
});

test('runLine of a run with no transcript reads not measured', () => {
  const dir = mkTmp('savings-runnm-'), p = savingsOf([{ project: 'p', items: [...chain(dir), run('RUN-4', { from: 300, to: 350, lane: 'other' })], state: dir }], { now: NOW, projectsDir: path.join(dir, 'none') }).projects[0];
  assert.deepEqual(p.unmeasured_runs, ['RUN-4']); assert.equal(p.unmeasured, 1);
  assert.equal(runLine(p, 'RUN-4'), 'RUN-4: not measured (no transcript)');
  assert.equal(runLine(p, 'RUN-99'), 'RUN-99: not in this reading (no ended work run with a transcript)');
});

// savings S3b (SAVINGS.md 7.3): the dashboard passes the run's start and end; the stored reading (its `at`) is up to an hour old and covers the runs of 7 days
test('runLine: a run in no unit that ended after the reading reads not read yet; one that started before its 7 days, older; an unmeasured run, not measured whatever its times', () => {
  const dir = mkTmp('savings-runat-'), started = new Date(NOW - 3600e3).toISOString(), after = { started, ended: new Date(NOW + 60e3).toISOString() }, before = { started, ended: new Date(NOW - 60e3).toISOString() };
  const p = rowOf(savingsOf([{ project: 'p', items: [...chain(dir), run('RUN-4', { from: 300, to: 350, lane: 'other' })], state: dir }], { now: NOW, projectsDir: path.join(dir, 'none') }), 'p');
  assert.equal(runLine(p, 'RUN-99', after), 'RUN-99: not read yet (the tick reads the savings hourly)');
  assert.equal(runLine(p, 'RUN-99', before), 'RUN-99: not in this reading (no ended work run with a transcript)');
  for (const t of [after, before, undefined]) assert.equal(runLine(p, 'RUN-4', t), 'RUN-4: not measured (no transcript)');
  // RUN-1112 ran, ended done and has its transcript: nothing is missing, it is only older than the window
  const old = new Date(NOW - 8 * 86400e3).toISOString();
  assert.equal(runLine(p, 'RUN-99', { started: old, ended: old }), 'RUN-99: older than the 7 days this reading covers');
  assert.equal(rowOf({ projects: [] }, 'p'), null);
});

const WEEK = { week_to: '2026-11-23T00:00:00.000Z', since: '2026-11-16T00:30:00.000Z', now: '2026-11-23T00:30:00.000Z',
  projects: [{ project: 'p', runs: 97, actual_usd: 130.1, saved: { low: 3, central: 17, high: 29 }, checkins: { ticks: 86, usd: 21.84 }, net: { low: -19, central: -5, high: 7 }, unmeasured: 0 }] };
test('weekLine prints runs, check-ins, saved and net with their ranges', () => {
  assert.equal(weekLine(WEEK), 'Week to 2026-11-23: 97 work runs $130.10, 86 check-ins $21.84. Hand-offs saved about $17 ($3 to $29) against one session per task; net about -$5 (-$19 to +$7).');
  assert.equal(weekLine({ ...WEEK, projects: [{ ...WEEK.projects[0], unmeasured: 2 }] }), weekLine(WEEK) + ' Not measured (2): no transcript.');
  assert.equal(weekLine({ ...WEEK, projects: [{ ...WEEK.projects[0], runs: 0, actual_usd: 0, unmeasured: 0 }] }), 'Week to 2026-11-23: no ended work run with a transcript · check-ins $21.84 (86).');
  try { process.env.TZ = 'America/Chicago'; assert.match(weekLine(WEEK), /^Week to 2026-11-22: /, 'the day here at which it ended'); } finally { process.env.TZ = 'UTC'; }
});

test('`norn savings --weeks` prints the stored weeks newest first and reads no transcript; no file: no closed week stored yet', () => {
  const dir = mkTmp('savings-weeks-'), cli = cliIn(dir);
  assert.deepEqual(cli(['--state', dir, '--weeks']), { code: 0, out: 'no closed week stored yet', err: '' });
  const items = chain(dir); writeRuns(dir, items); fs.rmSync(path.join(dir, 't'), { recursive: true });   // the transcripts are gone: the stored weeks still read
  const w2 = { ...WEEK, week_to: '2026-11-30T00:00:00.000Z', projects: [{ ...WEEK.projects[0], runs: 12 }] };
  fs.writeFileSync(weeksFile(dir), [WEEK, w2].map(L).join('\n') + '\n');
  assert.deepEqual(cli(['--state', dir, '--weeks']), { code: 0, out: [weekLine(w2), weekLine(WEEK)].join('\n'), err: '' });
  assert.deepEqual(JSON.parse(cli(['--state', dir, '--weeks', '--json']).out).map(w => w.week_to), [w2.week_to, WEEK.week_to]);
  assert.ok(!fs.existsSync(savingsFile(dir)), 'no reading taken, none stored');
});

test('`--lane` with `--run` is refused', () => {
  const dir = mkTmp('savings-flags-'), cli = cliIn(dir);
  for (const a of [['--lane', 'build', '--run', 'RUN-1'], ['--weeks', '--all'], ['--lane', 'build', '--weeks'], ['--run', 'RUN-1', '--all']]) {
    const r = cli(['--state', dir, ...a]); assert.equal(r.code, 2, a.join(' ')); assert.match(r.err, /error: --lane, --run, --weeks and --all exclude each other/);
  }
  writeRuns(dir, chain(dir));
  const at = ['--now', new Date(NOW).toISOString()], p = rowOf(savingsOf([{ project: path.basename(dir), items: chain(mkTmp('savings-flags2-')) }], { now: NOW }));
  assert.deepEqual(cli(['--state', dir, ...at, '--lane', 'build']), { code: 0, out: laneLine(p, 'build'), err: '' });
  assert.deepEqual(cli(['--state', dir, ...at, '--run', 'RUN-2']), { code: 0, out: runLine(p, 'RUN-2'), err: '' });
  assert.equal(cli(['--state', dir, '--now', new Date(NOW + 9 * 86400e3).toISOString(), '--run', 'RUN-2']).out, 'RUN-2: older than the 7 days this reading covers');
  assert.deepEqual(JSON.parse(cli(['--state', dir, ...at, '--lane', 'build', '--json']).out).map(u => u.key), ['build|S1'], 'with --json: the unit rows');
});

test('storeSavings returns the week row once, then null', () => {
  const dir = mkTmp('savings-ret-'), MON = Date.parse('2026-11-23T00:00:00Z'), H = 3600e3, at = t => savingsOf([{ project: 'p', items: [], state: dir }], { now: t });
  assert.equal(storeSavings(dir, at(MON - H)), null, 'no week closed in the last day');
  const w = storeSavings(dir, at(MON + H));
  assert.deepEqual(w, JSON.parse(fs.readFileSync(weeksFile(dir), 'utf8')));
  assert.equal(storeSavings(dir, at(MON + 2 * H)), null, 'written once');
  const d2 = mkTmp('savings-tickline-');
  assert.equal(tickSavings({ name: 'p' }, d2, { now: MON + H }), `savings: stored (0 runs); ${weekLine(JSON.parse(fs.readFileSync(weeksFile(d2), 'utf8')))}`, 'the tick.log line names the week it wrote');
});
