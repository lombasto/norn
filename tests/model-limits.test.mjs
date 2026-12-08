// model-limits S1 (RM-a-79, DEC-a-739): a usage limit whose text names a model (the Sappers line, RUN-118 / RUN-119) closes that model
// only: another model of the family runs on, the check-in runs on (stage 1b: the tick passes its own model), and work routed to the closed model
// takes policy.fallbacks.fable_unavailable (or waits). A limit that names no model closes the whole family as before. Temp dirs only;
// the fake executor stands in for every agent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRun, queueRun, readiness, classifyLimit, RunRefused } from '../engine/lib/runs.mjs';
import { limitPatterns } from '../engine/lib/executors.mjs';
import { limitRefusal, openLimits, limitLines, limitModelOf, limitFallback } from '../engine/lib/limitgate.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { usageRefusal, modelHold } from '../engine/lib/usageguard.mjs';
import { waitWords } from '../engine/lib/waitwords.mjs';
import { tick, policyLine } from '../engine/lib/tick.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const SAPPERS = "You've hit your Fable limit - resets Dec 2, 8am (America/Chicago). Switch to another model to keep working.";
const RESET = '2026-12-02T14:00:00Z';
const BEFORE = Date.parse('2026-11-30T10:00:00Z'), AFTER = Date.parse(RESET) + 121000;

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 20000) {
  const t0 = performance.now();
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); }
}
function sandbox({ fallback } = {}) {
  const t = mkTmp('meta-modellimits-');
  const d = { t, state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), notes: path.join(t, 'NOTES.md') };
  for (const k of ['state', 'locks']) fs.mkdirSync(d[k], { recursive: true });
  // the project.json the launch names (refill.project_file): its policy.fallbacks.fable_unavailable is the setting the gate reads
  d.project = path.join(t, 'project.json');
  fs.writeFileSync(d.project, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: t.replace(/\\/g, '/'), ...(fallback ? { policy: { fallbacks: { fable_unavailable: fallback } } } : {}) }));
  d.wt = n => { const w = path.join(t, 'wt' + n); fs.mkdirSync(w, { recursive: true }); return w; };
  d.brief = (body, name = 'brief.md') => { const f = path.join(t, name); fs.writeFileSync(f, body); return f; };
  d.item = id => loadState(d.state).items[id];
  d.opts = (o = {}) => ({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt(1), notes: d.notes, hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0 }, budget: { max_claude_workers: 2 }, tick: null, brief: d.brief('mode: done\n'), refill: { project_file: d.project }, ...o });
  d.ended = id => waitFor(() => { const it = d.item(id); return settled(it) && it; });
  // an ended run of `executor` on `model` (the record the supervisor writes); a limit end names its limit_model when the text did
  d.end = (executor, model, outcome, { reset = RESET, limitModel, at } = {}) => {
    const s = record(d.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor, model, lane: 'x' } }, at);
    record(d.state, { kind: 'run', ev: 'end', id: s.id, by: 'launcher', data: { exit: 1, outcome, ...(outcome === 'limit' ? { reset, limit_line: limitModel ? SAPPERS : "You've hit your usage limit", ...(limitModel ? { limit_model: limitModel } : {}) } : {}) } }, at);
    return s.id;
  };
  return d;
}

// ---------- 1. the model of a limit ----------
test('model limits: the Sappers line names the Fable model; a usage / weekly / 429 line names none (account-wide)', () => {
  const claude = limitPatterns('claude'), now = new Date(2026, 10, 30, 3, 17, 0);
  const l = classifyLimit(SAPPERS, claude, now);
  assert.equal(l.model, 'fable');
  assert.equal(limitModelOf(l.line), 'fable');
  assert.equal(limitModelOf("You've hit your usage limit · resets 3pm"), null);
  assert.equal(limitModelOf("You've hit your weekly limit"), null);
  assert.equal(limitModelOf("You've hit your session limit"), null);
  assert.equal(limitModelOf("You've hit your limit · resets 3pm"), null);
  assert.equal(limitModelOf('API Error: 429 Too Many Requests: rate limit'), null);
  assert.equal(classifyLimit("You've hit your usage limit · resets 3pm", claude, now).model, null);
});

// ---------- 2. the gate ----------
test('model limits: a Fable limit refuses Fable work only; Opus and the check-in run on', () => {
  const d = sandbox();
  const run = d.end('claude', 'fable', 'limit', { limitModel: 'fable' });
  const r = limitRefusal(d.state, { executor: 'claude', model: 'fable' }, { now: BEFORE });
  assert.match(r, /Fable out of quota until 2026-12-02T14:00:00Z/);
  assert.match(r, new RegExp(run));
  assert.match(limitRefusal(d.state, { executor: 'claude', model: 'claude-fable-5-2' }, { now: BEFORE }) ?? '', /Fable out of quota/, 'an id of the family');
  assert.match(limitRefusal(d.state, { executor: 'claude', lane: 'x', budget: { claude_model: 'fable' } }, { now: BEFORE }) ?? '', /Fable out of quota/, 'no model: the launch default (Fable) is refused');
  assert.equal(limitRefusal(d.state, { executor: 'claude', model: 'opus' }, { now: BEFORE }), null, 'Opus runs');
  assert.equal(limitRefusal(d.state, { executor: 'claude', lane: 'x' }, { now: BEFORE }), null, 'no model: the default (Opus) runs');
  assert.equal(limitRefusal(d.state, { executor: 'claude' }, { now: BEFORE }), null, "the check-in's spec (nothing to resolve a model from): never a model entry");
  // stage 1b passes the check-in's own model (tick.mjs: limitRefusal(state, { executor, model: cx.model }))
  assert.equal(limitRefusal(d.state, { executor: 'claude', model: 'claude-opus-5-5' }, { now: BEFORE }), null);
  assert.equal(limitRefusal(d.state, { executor: 'codex-sol' }, { now: BEFORE }), null, 'another family: open');
  assert.deepEqual(Object.keys(openLimits(d.state, { now: BEFORE })), ['claude:fable'], 'a model entry beside the family entries');
  assert.equal(openLimits(d.state, { now: AFTER })['claude:fable'], undefined, 'open past the reset + grace');
  assert.equal(openLimits(d.state, { now: Date.parse(RESET) + 60000 })['claude:fable']?.reset, RESET, 'closed within the grace');
});

test('model limits: only a run of THAT model, a limit-<family>-<model> decision or a no-reset limit of it opens it', () => {
  const d = sandbox();
  const at = s => ({ now: () => new Date(Date.parse('2026-11-30T09:00:00Z') + s * 1000) });
  d.end('claude', 'fable', 'limit', { limitModel: 'fable', at: at(0) });
  d.end('claude', 'opus', 'done', { at: at(10) });
  d.end('claude', undefined, 'handoff', { at: at(11) });
  assert.match(limitRefusal(d.state, { executor: 'claude', model: 'fable' }, { now: BEFORE }) ?? '', /Fable out of quota/, 'a done Opus run leaves it closed');
  d.end('claude', 'claude-fable-5-2', 'done', { at: at(20) });
  assert.equal(limitRefusal(d.state, { executor: 'claude', model: 'fable' }, { now: BEFORE }), null, 'a done Fable run opens it');
  d.end('claude', 'fable', 'limit', { limitModel: 'fable', at: at(30) });
  record(d.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'limit-claude', question: 'quota back', choice: 'open', why: 'owner' } }, at(40));
  assert.match(limitRefusal(d.state, { executor: 'claude', model: 'fable' }, { now: BEFORE }) ?? '', /Fable out of quota/, 'the family decision is not the model one');
  record(d.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'limit-claude-fable', question: 'quota back', choice: 'open', why: 'owner' } }, at(50));
  assert.equal(limitRefusal(d.state, { executor: 'claude', model: 'fable' }, { now: BEFORE }), null, 'a limit-claude-fable decision opens it');
  d.end('claude', 'fable', 'limit', { limitModel: 'fable', at: at(60) });
  d.end('claude', 'fable', 'limit', { limitModel: 'fable', reset: null, at: at(70) });
  assert.equal(limitRefusal(d.state, { executor: 'claude', model: 'fable' }, { now: BEFORE }), null, 'a later no-reset limit of it closes nothing');
});

test('model limits: an account-wide limit closes every model of the family as before; its opening leaves a model entry closed', () => {
  const d = sandbox();
  const at = s => ({ now: () => new Date(Date.parse('2026-11-30T09:00:00Z') + s * 1000) });
  d.end('claude', 'opus', 'limit', { at: at(0) });
  for (const model of ['fable', 'opus', 'sonnet', undefined]) assert.match(limitRefusal(d.state, { executor: 'claude', model }, { now: BEFORE }) ?? '', /claude out of quota until/, String(model));
  d.end('claude', 'fable', 'limit', { limitModel: 'fable', at: at(10) });
  d.end('claude', 'sonnet', 'done', { at: at(20) });
  assert.equal(limitRefusal(d.state, { executor: 'claude', model: 'opus' }, { now: BEFORE }), null, 'the family opens on a done run');
  assert.match(limitRefusal(d.state, { executor: 'claude', model: 'fable' }, { now: BEFORE }) ?? '', /Fable out of quota/, 'Fable stays closed');
});

// ---------- 3. the words ----------
test('model limits: limitLines names the model by its catalogue label and where its work goes', () => {
  const d = sandbox();
  const run = d.end('claude', 'fable', 'limit', { limitModel: 'fable' });
  assert.deepEqual(limitLines(d.state, { now: BEFORE }), [`Fable out of quota until ${RESET} (${run}) - work routed to it goes to opus-xhigh`]);
  const w = sandbox({ fallback: 'wait' });
  const wr = w.end('claude', 'fable', 'limit', { limitModel: 'fable' });
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'runs', wr + '.spec.json'), JSON.stringify({ refill: { project_file: w.project } }));
  assert.deepEqual(limitLines(w.state, { now: BEFORE }), [`Fable out of quota until ${RESET} (${wr}) - work routed to it waits for the reset`]);
  w.end('codex-sol', undefined, 'limit');
  assert.equal(limitLines(w.state, { now: BEFORE }).length, 2, 'a family line as before beside it');
  assert.match(limitLines(w.state, { now: BEFORE }).join('\n'), /codex \(codex-sol, codex-astra\): out of quota until/);
});

// ---------- 4. routed work ----------
test('model limits: Fable work starts on Opus xhigh (opus-xhigh, the default) and its start record says so', async () => {
  const d = sandbox();
  d.end('fake', 'fable', 'limit', { limitModel: 'fable' });
  const r = startRun(d.opts({ model: 'fable', effort: 'high', now: BEFORE }));
  const it = d.item(r.run);
  assert.equal(it.data.model, 'opus');
  assert.equal(it.data.effort, 'xhigh');
  assert.deepEqual(it.data.fallback, { from: 'fable', to: 'opus-xhigh', why: SAPPERS, until: RESET });
  assert.ok(r.warnings.some(w => /Fable out of quota until .* started on opus-xhigh/.test(w)), r.warnings.join('; '));
  assert.equal((await d.ended(r.run)).end.outcome, 'done');
});

test('model limits: an executor or role fallback names that executor; wait or a closed target holds', () => {
  const d = sandbox({ fallback: 'codex-astra' });
  d.end('fake', 'fable', 'limit', { limitModel: 'fable' });
  const o = d.opts({ model: 'fable', now: BEFORE });
  const to = limitFallback(o, { now: BEFORE, exeOf: () => 'codex.exe' });
  assert.equal(to.executor, 'codex-astra');
  assert.equal(to.exe, 'codex.exe');
  assert.equal(to.limitFallback.to, 'codex-astra');
  assert.equal(limitFallback(o, { now: BEFORE, exeOf: () => undefined }), o, 'no codex on this machine: it waits');
  d.end('codex-astra', undefined, 'limit');
  assert.equal(limitFallback(o, { now: BEFORE, exeOf: () => 'codex.exe' }), o, 'the target closed: it waits');
  const role = sandbox({ fallback: 'implementer' });
  role.end('claude', 'fable', 'limit', { limitModel: 'fable' });
  const ro = limitFallback(role.opts({ executor: 'claude', exe: 'claude.exe', model: 'fable', now: BEFORE }), { now: BEFORE });
  assert.equal(ro.executor, 'claude');
  assert.equal(ro.agent, 'implementer');
  assert.equal(ro.model, 'claude-opus-5-5');
  const w = sandbox({ fallback: 'wait' });
  w.end('fake', 'fable', 'limit', { limitModel: 'fable' });
  assert.throws(() => startRun(w.opts({ model: 'fable', now: BEFORE })), e => e instanceof RunRefused && e.code === 4 && /Fable out of quota until/.test(e.message));
  const { run } = queueRun(w.opts({ model: 'fable' }));
  const row = readiness(w.state, { now: BEFORE }).find(x => x.id === run);
  assert.ok(row.terms.some(t => /^limit: Fable .*out of quota/.test(t)), row.terms.join('; '));
  assert.equal(readiness(w.state, { now: AFTER }).find(x => x.id === run).ready, true, 'past the reset it goes');
  const o2 = sandbox();
  o2.end('fake', 'fable', 'limit', { limitModel: 'fable' });
  o2.end('fake', 'opus', 'limit', { limitModel: 'opus' });
  const held = o2.opts({ model: 'fable', now: BEFORE });
  assert.equal(limitFallback(held, { now: BEFORE }), held, 'Opus closed too: it waits');
});

// ---------- 5. the usage guard per model (S2b, PLAN-S2 4.3) ----------
// STATUS as S2a writes it: the weekly at 80 %, Fable at 96 %; the stop is the weekly's (weekly_stop_pct 95), applied to a calibrated model
const CALIB = { fable: { pct: 50, time_utc: '2026-11-30T09:00:00Z' } };
const STATUS_96 = '## Usage\n- estimated weekly now ~80.0 % (calib 70 %); reset 2026-12-02T14:00Z\n'
  + '- model reading fable: Fable ~96.0 % (calib 50 % at 2026-11-30T09:00:00Z; Fable cache reads 460.0M since then at 10.0M per 1 %); reset 2026-12-02T14:00Z\n'
  + '- model readings not calibrated: haiku, sonnet, opus (norn calib --pct N --model <family>, or Settings > Usage calibration)\n';
function guarded(d, { calib = CALIB, status = STATUS_96 } = {}) {
  const statusFile = path.join(d.t, 'STATUS.md');
  fs.writeFileSync(statusFile, status);
  const budget = { max_claude_workers: 2, weekly_stop_pct: 95, ...(calib ? { model_calib: calib } : {}) }, budget_file = path.join(d.t, 'budget.json');
  fs.writeFileSync(budget_file, JSON.stringify(budget));   // the fill reads the budget of NOW (runs.liveBudget)
  return o => d.opts({ statusFile, budget, budget_file, ...o });
}

test('model guard: a Fable spec over the stop is held with the Fable words; an Opus spec runs', () => {
  const d = sandbox(), g = guarded(d);
  assert.equal(usageRefusal(g({ model: 'fable' }), d.state), 'Fable 96.0 % >= guard 95 %');
  assert.equal(usageRefusal(g({ model: 'opus' }), d.state), null);
  assert.deepEqual(modelHold(g({ model: 'fable' }), d.state), { model: 'fable', label: 'Fable', reading: '96.0', stop: 95, reset: '2026-12-02T14:00Z' });
  assert.equal(modelHold(g({ model: 'opus' }), d.state), null);
  const under = guarded(sandbox(), { status: STATUS_96.replace('~96.0', '~94.0') });
  assert.equal(usageRefusal(under({ model: 'fable' }), d.state), null, 'under the stop: it runs');
});

test('model guard: Fable work over the stop starts on opus-xhigh with the why; with wait it is held by the guard', async () => {
  const d = sandbox(), g = guarded(d), o = g({ model: 'fable', now: BEFORE });
  const to = limitFallback(o, { now: BEFORE });
  assert.equal(to.model, 'opus');
  assert.equal(to.effort, 'xhigh');
  assert.deepEqual(to.limitFallback, { from: 'fable', to: 'opus-xhigh', why: 'usage guard: Fable 96.0 % >= 95 %', until: '2026-12-02T14:00Z' });
  assert.equal(usageRefusal(to, d.state), null, 'the rerouted spec meets the guard on Opus');
  const r = startRun(o);
  assert.deepEqual(d.item(r.run).data.fallback, { from: 'fable', to: 'opus-xhigh', why: 'usage guard: Fable 96.0 % >= 95 %', until: '2026-12-02T14:00Z' });
  assert.equal((await d.ended(r.run)).end.outcome, 'done');
  const w = sandbox({ fallback: 'wait' }), gw = guarded(w), ow = gw({ model: 'fable', now: BEFORE });
  assert.equal(limitFallback(ow, { now: BEFORE }), ow, 'wait: unchanged');
  assert.equal(usageRefusal(ow, w.state), 'Fable 96.0 % >= guard 95 %');
  const { run } = queueRun(gw({ model: 'fable' }));
  const row = readiness(w.state, { now: BEFORE }).find(x => x.id === run);
  assert.ok(row.terms.includes('usage: Fable 96.0 % >= guard 95 %'), row.terms.join('; '));
});

// round 2 (DEC-a-821): a calibrated model with no rate reads its calibrated per cent while its week lasts, 0 % in a later week (STATUS knows the week)
const asCalib = (pct, line) => ({ calib: { fable: { pct, time_utc: '2026-11-30T09:00:00Z' } }, status: STATUS_96.replace(/^- model reading fable:.*$/m, '- model reading fable: ' + line) });
const NO_RATE = ' (does not advance: no rate yet; a reading under 10 % cannot set the rate: calibrate again at >= 10 %); reset 2026-12-02T14:00Z';
// S7e (RM-a-102): a stale reading's words come after its number, so the guard reads the same number
test('model guard: modelHold still reads the stale line\'s number', () => {
  const st = asCalib(50, 'Fable ~96.0 % stale (calibrated in an older week: calibrate again) (new week: base 0 %; calib 50 % at 2026-11-20T09:00:00Z; Fable cache reads 960.0M since week start 2026-11-25T14:00Z at 10.0M per 1 %); reset 2026-12-02T14:00Z');
  const d = sandbox(), o = guarded(d, st)({ model: 'fable', now: BEFORE });
  assert.deepEqual(modelHold(o, d.state), { model: 'fable', label: 'Fable', reading: '96.0', stop: 95, reset: '2026-12-02T14:00Z' });
  assert.equal(usageRefusal(o, d.state), 'Fable 96.0 % >= guard 95 %');
});
test('model guard: calibrated 5 % with no rate inside this week reads 5 %: a Fable spec starts', () => {
  const d = sandbox(), g = guarded(d, asCalib(5, 'Fable 5 % as calibrated at 2026-11-30T09:00:00Z' + NO_RATE)), o = g({ model: 'fable', now: BEFORE });
  assert.equal(usageRefusal(o, d.state), null);
  assert.equal(modelHold(o, d.state), null);
  assert.equal(limitFallback(o, { now: BEFORE }), o, 'unchanged: it runs on Fable');
});
test('model guard: calibrated 96 % with no rate inside this week is held at the stop, routed to the fallback; the words say as calibrated', () => {
  const st = asCalib(96, 'Fable 96 % as calibrated at 2026-11-30T09:00:00Z' + NO_RATE), d = sandbox(), g = guarded(d, st), o = g({ model: 'fable', now: BEFORE });
  assert.equal(usageRefusal(o, d.state), 'Fable 96 % >= guard 95 %');
  assert.deepEqual(modelHold(o, d.state), { model: 'fable', label: 'Fable', reading: '96', stop: 95, reset: '2026-12-02T14:00Z', calibratedAt: '2026-11-30T09:00:00Z' });
  const to = limitFallback(o, { now: BEFORE });
  assert.equal(to.model, 'opus');
  assert.deepEqual(to.limitFallback, { from: 'fable', to: 'opus-xhigh', why: 'usage guard: Fable 96 % >= 95 %', until: '2026-12-02T14:00Z' });
  const w = sandbox({ fallback: 'wait' }), gw = guarded(w, st), ow = gw({ model: 'fable', now: BEFORE });
  assert.equal(limitFallback(ow, { now: BEFORE }), ow, 'wait: unchanged');
  const { run } = queueRun(gw({ model: 'fable' }));
  const row = readiness(w.state, { now: BEFORE }).find(x => x.id === run);
  assert.ok(row.terms.includes('usage: Fable 96 % >= guard 95 %'), row.terms.join('; '));
  const words = waitWords('usage: Fable 96 % >= guard 95 %', { reading: { next: '2026-12-02T14:00:00Z', models: [{ family: 'fable', rated: false, calib_at: '2026-11-30T09:00:00Z' }] } });
  assert.match(words.reason, /as calibrated at 2026-11-30T09:00:00Z and does not advance \(no rate yet\)/);
  assert.match(words.fix, /calibrate Fable again with today's per cent/);
});
test('model guard: calibrated 96 % with no rate in an EARLIER week reads 0 %: a Fable spec starts', () => {
  const d = sandbox(), g = guarded(d, asCalib(96, 'Fable 0 % (new week; calib 96 % at 2026-11-20T09:00:00Z no longer counts; no rate yet: calibrate again at >= 10 %); reset 2026-12-02T14:00Z'));
  const o = g({ model: 'fable', now: BEFORE });
  assert.equal(usageRefusal(o, d.state), null);
  assert.equal(limitFallback(o, { now: BEFORE }), o);
});

test('model guard: a model nobody calibrated is never held by a reading; calibrated with no line = Fable unknown (fail closed)', () => {
  const d = sandbox(), none = guarded(d, { calib: null, status: STATUS_96.replace('~96.0', '~199.0') });
  assert.equal(usageRefusal(none({ model: 'fable' }), d.state), null);
  assert.equal(modelHold(none({ model: 'fable' }), d.state), null);
  const o = none({ model: 'fable', now: BEFORE });
  assert.equal(limitFallback(o, { now: BEFORE }), o);
  const gone = guarded(sandbox(), { status: STATUS_96.replace(/^- model reading fable:.*\n/m, '') });
  assert.equal(usageRefusal(gone({ model: 'fable' }), d.state), 'Fable unknown');
  assert.deepEqual(modelHold(gone({ model: 'fable' }), d.state), { model: 'fable', label: 'Fable', unknown: true });
  assert.equal(usageRefusal(gone({ model: 'opus' }), d.state), null, 'another model runs on');
});

// ---------- 6. stage 1b (S2d): the check-in's own model at the gate, the POLICY line ----------
test('model limits: the tick passes the check-in its own model: Fable closed, a check-in on Opus runs, one on Fable holds', async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'status', 'BUDGET.json'), 'utf8').replace(/^\uFEFF/, ''));
  const tickOf = checkin_model => {
    const d = sandbox(), root = d.wt('root');
    d.end('fake', 'fable', 'limit', { limitModel: 'fable', reset: new Date(Date.now() + 3600e3).toISOString() });   // dry: the fake executor runs the check-in
    const project = { name: 'demo', root, state: d.state, ledger: path.join(d.t, 'progress.md'), briefs_dir: d.t, checkin: { cwd: root } };
    const r = tick({ project, machine: { claude: { exe: 'x', projects_dir: path.join(d.t, 'none') } }, budget: { ...fixture, max_claude_workers: 1, calib_time_utc: new Date().toISOString(), checkin_model },
      budgetFile: path.join(d.t, 'budget.json'), reason: 'test', dry: true, hbMs: 150, staleMs: 3000, fakeMs: 200 });
    return { d, r, ck: Object.values(loadState(d.state).items).find(i => i.kind === 'run' && i.data.kind === 'checkin') };
  };
  const opus = tickOf('claude-opus-5-5');
  assert.equal(opus.r.code, 0, opus.r.msg);
  assert.ok(opus.ck, `the check-in on Opus runs: ${opus.r.msg}`);
  assert.equal(opus.ck.data.model, 'claude-opus-5-5');
  const fable = tickOf('claude-fable-5-2');
  assert.match(fable.r.msg, /skip: limit: Fable out of quota until/);
  assert.equal(fable.ck, undefined, 'no check-in on the closed model');
  await opus.d.ended(opus.ck.id);
});

test('model guard: the POLICY line names each calibrated model beside the weekly guard; unchanged with none', () => {
  const B = { max_claude_workers: 2, weekly_stop_pct: 95 };
  assert.match(policyLine(B), /; weekly guard 95 %\.$/);
  assert.match(policyLine({ ...B, model_calib: { fable: { pct: 50, time_utc: '2026-11-30T09:00:00Z' } } }), /; weekly guard 95 % \(also each calibrated model: Fable\)\.$/);
  assert.match(policyLine({ ...B, model_calib: { opus: { pct: 20, time_utc: '2026-11-30T09:00Z' }, fable: { pct: 50, time_utc: '2026-11-30T09:00:00Z' } } }), /weekly guard 95 % \(also each calibrated model: Opus, Fable\)\./);
  assert.match(policyLine({ ...B, model_calib: { fable: { pct: 50 } } }), /; weekly guard 95 %\.$/, 'no calibration time: not calibrated (STATUS lists none)');
  assert.doesNotMatch(policyLine({ ...B, billing: 'api', model_calib: { fable: { pct: 50, time_utc: '2026-11-30T09:00:00Z' } } }), /calibrated model/, 'API billing: no weekly guard');
});
