// META-LIMIT-GATE R1 + model-limits S1 (DEC-a-739): an executor or a model out of quota is never dispatched. The one source is the run
// records: the newest `end` with outcome `limit` whose reset is still ahead closes, until that reset, one of two kinds of entry:
// - the FAMILY entry, key `<family>` (built-ins: their harness - codex-sol + codex-astra share the Codex account; typed executors: their
//   own name): a limit whose text names no model (no `limit_model`: the account's usage / weekly / session limit). It refuses every run
//   of the family. A later done / stopped / handoff / nudged run of the family opens it, and so does a decision on lane `limit-<family>`.
// - the MODEL entry, key `<family>:<model>` (model = a catalogue family, `claude:fable`): the end recorded `limit_model` (the supervisor
//   reads it from "your <X> limit" through models.mjs: RUN-118 "You've hit your Fable limit" closed Fable while Opus had quota). It
//   refuses only a run whose model resolves to that model; it is opened only by a later end of a run OF THAT MODEL (done / stopped /
//   handoff / nudged, or a limit of it with no reset) or a decision on lane `limit-<family>-<model>` - never by a run of another model.
//   The ':' keeps it apart from every family key, so a reader that looks a family up by limitKey sees only family entries.
// An unread reset (null) closes nothing (the supervisor's re-queue already waits 60 min). An entry stays closed LIMIT_GRACE_MS past its
// reset: a launch on the dot can meet the old limit and read the NEXT such reset ("resets 2pm" read at 14:00:05 = tomorrow). The gate is
// the only hold on a limit re-queue with a read reset (supervisor.requeue sets no not_before), so a limit-* decision releases it at once
// (DEC-337). `norn run` refuses a closed executor (exit 4, runs.startRun), the queue fill holds it (runs.walkQueue); work routed to a
// closed model takes its fallback setting (runs.limitFallback: policy.fallbacks.fable_unavailable) or waits like a family limit.
// STATUS / doctor / the dashboard print limitLines; `norn executors` marks the family entries.
import fs from 'node:fs';
import path from 'node:path';
import { loadState } from './records.mjs';
import { BUILTIN } from './executors.mjs';
import { loadCatalogue, modelInfo, defaultModel } from './models.mjs';
import { withDefaults, merged } from './policy.mjs';
import { loadProject, loadMachine, metaRoot } from './config.mjs';
import { modelHold } from './usageguard.mjs';

const OPENS = ['done', 'stopped', 'handoff', 'nudged'];
export const LIMIT_GRACE_MS = 120000;
const DISPATCHABLE = Object.keys(BUILTIN).filter(n => n !== 'fake');
/** The family of executor `name`: a built-in's harness, else the name itself. */
export const limitKey = name => (Object.hasOwn(BUILTIN, name ?? '') ? BUILTIN[name].harness : String(name));
const members = key => Object.keys(BUILTIN).filter(n => limitKey(n) === key);
const modelKey = (family, model) => `${family}:${model}`;
// the policy.fallbacks key of a model's "who takes its work": only Fable has one (policy.mjs); any other model closed = its work waits
const FALLBACK_KEY = { fable: 'fable_unavailable' };

// The quota can come back before the parsed reset (owner 11-15: a plan reset at 100 %), and a closed family can start no run to
// prove it. So a recorded decision on lane `limit-<family>` / `limit-<family>-<model>` ("the quota is back", by the owner or the
// controller relaying the owner) opens a limit recorded BEFORE it. Run events and decisions keep separate seq counters
// (records.loadState), so the order between them is their timestamp; in the same second the limit stands (record the decision again).
export const LIMIT_LANE = /^limit-(.+)$/;

/** the catalogue family a limit line names ("your Fable limit" -> 'fable'); null = account-wide ("usage", "weekly", none). The catalogue is the list. */
export function limitModelOf(line) {
  const w = /\byour\s+(.+?)\s+limit\b/i.exec(String(line ?? ''))?.[1];
  return (w && modelInfo(loadCatalogue(), w.toLowerCase()).family) || null;
}
const familyOf = model => (model ? modelInfo(loadCatalogue(), model).family : null);
/**
 * The model family run spec `spec` launches on: spec.model, else (when the spec says what it is launched for: a project, a budget, a
 * lane or a class) the launch default of its executor (models.mjs defaultModel, the one resolver). The check-in's bare { executor }
 * resolves to none, so only a family entry refuses it (stage 1b passes its model). The one resolver: the usage guard's model hold too.
 */
export function specModel(spec) {
  if (spec.model) return familyOf(spec.model);
  if (!(spec.project || spec.budget || spec.lane || spec.cls || spec.class)) return null;
  return familyOf(defaultModel(spec.executor, { project: typeof spec.project === 'object' ? spec.project : undefined, budget: spec.budget || {} }).model);
}
// the model of an ended run (its start record): the recorded model, else its executor's launch default
const runModel = d => familyOf(d.model ?? defaultModel(d.executor).model);

// one run end, in seq order, on the entries `last` (each keeps the lane of the decision that opens it, and its time, until the end)
function applyEnd(last, e) {
  const fam = limitKey(e.data.executor), lm = e.end.outcome === 'limit' ? e.end.limit_model : null, entry = { reset: e.end.reset, run: e.run, line: e.end.limit_line ?? null, executor: e.data.executor, at: e.at };
  if (lm) { if (e.end.reset) last[modelKey(fam, lm)] = { ...entry, model: lm, label: lm.charAt(0).toUpperCase() + lm.slice(1), lane: `${fam}-${lm}` }; else delete last[modelKey(fam, lm)]; return; }
  if (e.end.outcome === 'limit' && e.end.reset) { last[fam] = { ...entry, lane: fam }; return; }
  if (e.end.outcome !== 'limit' && !OPENS.includes(e.end.outcome)) return;
  delete last[fam];
  if (e.end.outcome !== 'limit') { const m = runModel(e.data); if (m) delete last[modelKey(fam, m)]; }   // the quota of THIS model is back
}

/** { <family>: { reset, run, line, executor }, <family>:<model>: { ..., model, label } } (label: the family as a row says it, "Fable") - every entry closed at `now` (ms). */
export function openLimits(state, { now = Date.now() } = {}) {
  const ends = [], opened = [];
  for (const it of Object.values(loadState(state).items)) {
    if (it.kind === 'decision' && LIMIT_LANE.test(it.data?.lane ?? '')) {
      const h = it.history.find(x => x.ev === 'create');
      if (h?.ts) opened.push({ lane: LIMIT_LANE.exec(it.data.lane)[1], at: Date.parse(h.ts) });
      continue;
    }
    if (it.kind !== 'run' || !it.end || !it.data?.executor) continue;
    const h = it.history.find(x => x.ev === 'end');
    ends.push({ seq: h?.seq ?? 0, at: Date.parse(h?.ts ?? '') || 0, run: it.id, data: it.data, end: it.end });
  }
  const last = {};
  for (const e of ends.sort((a, b) => a.seq - b.seq)) applyEnd(last, e);
  for (const o of opened) for (const [k, v] of Object.entries(last)) if (v.lane === o.lane && o.at > v.at) delete last[k];
  for (const v of Object.values(last)) { delete v.at; delete v.lane; }
  return Object.fromEntries(Object.entries(last).filter(([, v]) => Date.parse(v.reset) + LIMIT_GRACE_MS > now));
}

/** the model entry that closes spec `spec` while its family is open, else null. o.limits: a precomputed openLimits. */
export function modelLimit(state, spec, { now = Date.now(), limits } = {}) {
  if (!state || !spec?.executor) return null;
  const all = limits ?? openLimits(state, { now }), fam = limitKey(spec.executor);
  if (all[fam]) return null;
  const m = specModel(spec);
  return (m && all[modelKey(fam, m)]) || null;
}

/** policy.fallbacks.<key> of the model `model` for launch spec `spec` (its project.json + budget): undefined = the model has none (waits) */
export function fallbackSetting(spec, model) {
  const key = FALLBACK_KEY[model];
  if (!key) return undefined;
  let policy;
  try { policy = spec?.refill?.project_file ? loadProject(spec.refill.project_file).policy : undefined; } catch { /* unreadable: the default */ }
  return withDefaults(merged(spec?.budget || {}, policy)).policy.fallbacks[key];
}
const routeWords = (spec, model) => { const to = fallbackSetting(spec, model); return to && to !== 'wait' ? `work routed to it goes to ${to}` : 'work routed to it waits for the reset'; };

/** The refusal of run spec `spec` ({ executor, model?, ... }) while its family or its model is out of quota, else null. o.limits: a precomputed openLimits. */
export function limitRefusal(state, spec, { now = Date.now(), limits } = {}) {
  if (!state || !spec?.executor) return null;
  const all = limits ?? openLimits(state, { now }), l = all[limitKey(spec.executor)];
  return l ? familyRefusal(spec, l, all) : modelRefusal(spec, modelLimit(state, spec, { now, limits: all }));
}
const why = l => `${l.run}${l.line ? `: ${l.line}` : ''}`;
const modelRefusal = (spec, ml) => ml && `limit: ${ml.label} out of quota until ${ml.reset} (${why(ml)}) - ${routeWords(spec, ml.model)}; ${spec.executor} runs its other models`;
function familyRefusal(spec, l, all) {
  const open = DISPATCHABLE.filter(n => !all[limitKey(n)]);
  const route = open.length ? `route the work to an open executor instead (${open.join(', ')})` : 'no built-in executor is open: queue it (norn run --queue waits for the reset)';
  return `limit: ${spec.executor} out of quota until ${l.reset} (${why(l)}) - ${route}`;
}

// model-limits S1 (DEC-a-739): work routed to a model out of quota (its family open: modelLimit) starts on the model's
// fallback setting (policy.fallbacks.fable_unavailable): opus-xhigh = the same executor on Opus at xhigh, a built-in executor = that
// executor on its default model, a role = a Claude worker running that agent. The spec gets limitFallback { from, to, why, until } (the
// start record's `fallback`). wait, no setting, a target with no executable here, or a target itself closed = unchanged: limitRefusal
// then refuses / holds it with the model's words. An explicit --model fable is routed work too (no flag forces the closed model).
const machineExe = harness => { try { const mf = path.join(metaRoot(), 'local', 'machine.json'); return fs.existsSync(mf) ? loadMachine(mf)?.[harness]?.exe : undefined; } catch { return undefined; } };
// model-limits S2b (PLAN-S2 4.3): a model the usage guard holds (usageguard.modelHold: its reading at weekly_stop_pct) is routed the
// same way, why `usage guard: Fable 96.0 % >= 95 %`, until the weekly reset on its STATUS line. A model with no reading (unknown) waits.
const guardHold = o => { const h = modelHold(o, o.state); return h && !h.unknown ? { model: h.model, line: `usage guard: ${h.label} ${h.reading} % >= ${h.stop} %`, reset: h.reset } : null; };
export function limitFallback(o, { now = o.now, limits, exeOf = machineExe } = {}) {
  const ml = modelLimit(o.state, o, { now, limits }) || guardHold(o);
  if (!ml) return o;
  const to = fallbackSetting(o, ml.model);
  if (!to || to === 'wait') return o;
  const fb = { limitFallback: { from: ml.model, to, why: ml.line, until: ml.reset } };
  const next = to === 'opus-xhigh' ? { ...o, ...fb, model: 'opus', effort: 'xhigh' }
    : Object.hasOwn(BUILTIN, to) ? { ...o, ...fb, executor: to, model: BUILTIN[to].model, exe: to === 'fake' ? o.exe : exeOf(BUILTIN[to].harness), provider: undefined }
    : { ...o, ...fb, executor: 'claude', agent: to, model: defaultModel('claude', { budget: o.budget || {} }).model, exe: o.executor === 'claude' ? o.exe : exeOf('claude'), provider: undefined };
  if (next.executor !== 'fake' && !next.exe) return o;   // the target is not set up on this machine: it waits
  return limitRefusal(o.state, next, { now, limits }) || modelHold(next, next.state) ? o : next;   // the target closed or held too: it waits
}
// the launch spec of run `run` (its fallback setting is the one its project had): none = the defaults
const specOf = (state, run) => { try { return JSON.parse(fs.readFileSync(path.join(state, 'runs', run + '.spec.json'), 'utf8')); } catch { return {}; } };
/** One line per closed entry, for STATUS / doctor / the dashboard. */
export function limitLines(state, { now = Date.now() } = {}) {
  return Object.entries(openLimits(state, { now })).map(([k, l]) => {
    if (l.model) return `${l.label} out of quota until ${l.reset} (${l.run}) - ${routeWords(specOf(state, l.run), l.model)}`;
    const m = members(k);
    return `${k}${m.length && !(m.length === 1 && m[0] === k) ? ` (${m.join(', ')})` : ''}: out of quota until ${l.reset} (${l.run})`;
  });
}
