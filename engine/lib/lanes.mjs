// Truthful lanes (META-GENERAL-DESIGN 5, 12-S6): the lane list is LANE records only (no folder scan). What a lane is doing, why and
// who moves it next is lanestate.mjs's one answer (RM-a-87); this module builds the Lanes rows around it (laneRows: the lane's
// identity, its run strip, priority and place in the fill order, and `st`) and keeps the run-chain helpers (handoffOf, stripsOf,
// sortLanes). Pure over the caller's world.
import { queueOf, DEFAULT_PRIORITY } from './runs.mjs';
import { doerOf } from './crew.mjs';
import { isMergeStage } from './usageguard.mjs';
import { LIVE } from './lifecycle.mjs';
import { idNum as runNum, laneNameIn } from './records.mjs';
import { runWord } from './map.mjs';
import { isLanded } from './deliverables.mjs';
import { lanesState, stateLine, factWords } from './lanestate.mjs';

// fair-slots item 3 + owner 2026-11-23: the priority of the lane's subject run (data.priority; none = the fill's default P2, said so);
// live = queued, claimed or running: only then can it be changed; no run = null
export const priorityOf = r => !r ? null : { p: r.data?.priority ?? DEFAULT_PRIORITY, dflt: !r.data?.priority, live: LIVE.includes(r.state) };
// queue bookkeeping, not a run of the lane: withdrawn before it started, or a queue entry filled into the real run
const BOOKKEEPING = ['withdrawn', 'filled'];

// ---------- the live hand-off state (one home: every page reads the `handoff` field this builds, never its own guess) ----------
// A worker at its context limit writes its result HANDOFF (`norn done`) and stops; its executor may still be finishing (a background
// command it started keeps the process alive), then the supervisor records the end and auto-resumes: a NEW run on the same lane and
// brief (data.resume_of = the run that handed off, data.resumes + 1 = its session number), which starts, then talks. Through all of
// that the old run's last message ("I stopped this run with a hand-off ...") is the newest thing on screen. Walk from any run of the
// chain to its tip (the newest run along resume.next, as after.mjs follows a HANDOFF), then:
//   pending, step 'closing'  the tip is running and its own result (written since its start) says HANDOFF: the session handed off and
//                            its executor is exiting; session n+1 comes next
//   pending, step 'ending'   the tip exited HANDOFF and the supervisor has no resume verdict yet (at most waitMs after the end: a
//                            supervisor that died there never decides, and the lane then reads plain "exited: HANDOFF")
//   pending, step 'queued'   the tip is the hand-off resume and waits in the queue (queued / claimed)
//   pending, step 'starting' the tip is the hand-off resume, running, and its session has said nothing yet (talked(id) false)
//   resumed                  the tip is the hand-off resume, running, and its session has talked: the run goes on
//   null                     anything else: no hand-off, the resume was refused (the lane says "waiting: auto-resume refused"),
//                            or the chain ended (its tip's own state says how)
// talked(id) = the run's session produced its first model event (agents.mjs runTalked); wrote(id) = its result.json says handoff,
// written since its start. A 'closing' run whose resume is later refused (cap, pause, weekly guard) drops to null at its end.
const HANDOFF_WAIT_MS = 2 * 60000;
const sessionOf = r => (Number(r?.data?.resumes) || 0) + 1;
const handoffResume = (r, items) => { const p = items[r?.data?.resume_of], d = r?.data || {};
  return !!p && p.end?.outcome === 'handoff' && (p.resume?.next ?? r.id) === r.id && !d.slop_of && !d.dod_of && !d.nudge; };
// text = the full words; short = the same for a map node / label (no room for the full line)
export const handoffWords = (h, short = false) => (!h ? null : h.phase === 'resumed' ? (short ? `resumed (session ${h.session})` : `resumed after hand-off (session ${h.session})`)
  : `${short ? 'hand-off:' : 'hand-off in progress -'} session ${h.session} ${h.step === 'closing' ? (short ? 'next' : 'next (the last session is closing)') : h.step === 'queued' ? 'queued' : 'starting'}`);
/** r (a fold run) -> { phase: pending | resumed, step, session, run (the tip), from (the run that handed off), text, short } | null; see above */
export function handoffOf(r, items, { talked = () => true, wrote = () => false, now = Date.now(), waitMs = HANDOFF_WAIT_MS } = {}) {
  if (!r || r.kind !== 'run') return null;
  let tip = r;
  for (const seen = new Set([r.id]); tip.end?.outcome === 'handoff' && items[tip.resume?.next] && !seen.has(tip.resume.next);) { tip = items[tip.resume.next]; seen.add(tip.id); }
  const out = (phase, step, session, from) => { const h = { phase, step, session, run: tip.id, from }; return { ...h, text: handoffWords(h), short: handoffWords(h, true) }; };
  if (tip.state === 'running' && wrote(tip.id)) return out('pending', 'closing', sessionOf(tip) + 1, tip.id);
  if (tip.state === 'exited' && tip.end?.outcome === 'handoff' && !tip.resume && now - Date.parse(tip.updated) <= waitMs) return out('pending', 'ending', sessionOf(tip) + 1, tip.id);
  if (!handoffResume(tip, items)) return null;
  const from = tip.data.resume_of;
  if (['queued', 'claimed'].includes(tip.state)) return out('pending', 'queued', sessionOf(tip), from);
  if (tip.state !== 'running') return null;
  return talked(tip.id) ? out('resumed', null, sessionOf(tip), from) : out('pending', 'starting', sessionOf(tip), from);
}

// the page groups the rows by st.group, so the one order is newest first (row.at: a live run's start, else since when the state holds)
export const sortLanes = rows => rows.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));

/**
 * The Lanes rows: one per lane record of the world (lanestate.mjs laneWorld, or the dashboard's worldOf; an archived lane only with
 * all), in sortLanes order. A row is the lane's identity { name, id, state (the record's), data, created }, its subject run (run =
 * st.run: who runs it, run_state, started, budget_min), its run strip (runs, runs_total, ask), priority and position (queueOf: its
 * place in the fill order while it is queued; redPrs: deliverables.mjs redPrLanes, the fill's order) and `st` = its laneState - the
 * state, reason, who, group, facts and acts every reader prints. line (stateLine) and before (the words of the one `before` fact: the
 * run before the subject's and where its work is) are joined here, because the browser imports no engine/lib module. live and build
 * (the newest non-MERGE run) are prStep's inputs only.
 * pick (lane record, name) -> boolean: rows are built only for the lanes it takes (the strip: the lanes with a running run)
 */
export function laneRows(world, { all = false, pick = null, redPrs = null } = {}) {
  const here = world.home?.id ?? null, items = Object.values(world.items), strips = stripsOf(items, world.now), asks = asksOf(items);
  const recs = new Map(), build = {}, living = {};
  for (const i of items) {
    if (i.kind === 'lane') recs.set(laneNameIn(i.id, here), i);
    else if (i.kind === 'run' && i.data?.lane) {
      if (LIVE.includes(i.state)) living[i.data.lane] = true;
      if (!BOOKKEEPING.includes(i.state) && !isMergeStage(i.data.stage) && (!build[i.data.lane] || runNum(i.id) > runNum(build[i.data.lane].id))) build[i.data.lane] = i;
    }
  }
  const pos = Object.fromEntries(queueOf(items, {}, redPrs).map(q => [q.id, q.position]));
  return sortLanes(lanesState(world, { all }).filter(st => !pick || pick(recs.get(st.lane), st.lane)).map(st => {
    const l = recs.get(st.lane), r = world.items[st.run] ?? null, bf = st.facts.find(f => f.key === 'before');
    // a lane parked on a question shows that question's bead while it is open, else its newest open question's
    const pq = l.state === 'parked' ? l.history.findLast(h => h.ev === 'park')?.data?.q : null;
    return { name: st.lane, id: l.id, state: l.state, data: l.data, created: l.created, run: st.run, ...(r ? doerOf(r) : { dwarf: null, kind_word: null }), executor: r?.data.executor ?? null, agent: r?.data.agent ?? null,
      model: r ? r.end?.model ?? r.data.model ?? null : null, effort: r ? r.end?.effort ?? r.data.effort ?? null : null, run_state: r?.state ?? null, started: r?.created ?? null, budget_min: r?.data.budget_min ?? null,
      at: r && LIVE.includes(r.state) ? r.created : st.since ?? l.updated, runs: (strips[st.lane] ?? []).slice(-STRIP), runs_total: strips[st.lane]?.length ?? 0,
      ask: pq && world.items[pq]?.state === 'open' ? pq : asks[st.lane] ?? null, priority: priorityOf(r), position: pos[st.run] ?? null,
      st, line: stateLine(st), before: bf ? factWords(bf, st) : null, live: !!living[st.lane], build: build[st.lane]?.id ?? null };
  }));
}

// ---------- the attention board: the Map's lane band folded into each row ----------
// The run strip: a lane's runs oldest first (the way mapGraph folds lanesOf + resume_of + helpersOf), bookkeeping runs left out; a bead
// joins its predecessor (cont) when it is that run's hand-off resume - a gap is a fresh start; by = the run (a check-in) that started
// or queued it. The row keeps the last STRIP.
export const STRIP = 6;
function stripsOf(items, now) {
  const helpers = {}, by = {};
  for (const r of items) if (r.kind === 'run') { if (r.data?.role === 'helper') helpers[r.data.parent] = (helpers[r.data.parent] ?? 0) + 1;
    else if (r.data?.lane && !BOOKKEEPING.includes(r.state)) (by[r.data.lane] ??= []).push(r); }
  return Object.fromEntries(Object.entries(by).map(([lane, rs]) => [lane, rs.sort((a, b) => runNum(a.id) - runNum(b.id)).map((r, i) => {
    const [cls, word] = ['queued', 'claimed'].includes(r.state) ? ['idle', 'queued'] : runWord(r), e = r.history.findLast(h => h.ev === 'end')?.ts;
    return { id: r.id, ...doerOf(r), cls, word, min: Math.max(0, Math.round(((e ? Date.parse(e) : now) - Date.parse(r.created)) / 60000)),
      cont: !!r.data.resume_of && r.data.resume_of === rs[i - 1]?.id, helpers: helpers[r.id] ?? 0, by: r.history.find(h => h.ev === 'start' || h.ev === 'queue')?.run ?? null }; })]));
}
// a lane's open question (the strip's "!" bead): the newest open question that names the lane
const asksOf = items => { const o = {}; for (const q of items) if (q.kind === 'question' && q.state === 'open' && q.data?.lane && (!o[q.data.lane] || runNum(q.id) > runNum(o[q.data.lane]))) o[q.data.lane] = q.id; return o; };
/** The newest deliverable's track; live or newer work clears step and names the last delivery in words instead. lane = a laneRows row. */
export function prStep(rows, lane = {}) {
  const r = [...(rows || [])].sort((a, b) => runNum(b.id) - runNum(a.id))[0]; if (!r) return null;
  const step = r.dropped ? 'dropped' : isLanded(r) ? (r.state === 'installed' ? 'installed' : 'merged') : r.pr ? 'pr' : 'done';   // RM-b-69 S3: dropped = ended, never To land
  const pr = r.merge_pr ?? r.pr?.number ?? null, older = lane.live || LIVE.includes(lane.run_state) || (r.run && runNum(lane.build !== undefined ? lane.build : lane.run) > runNum(r.run));
  return { step: older ? null : step, install: r.target === 'install', pr, url: /^https:\/\//.test(r.pr?.url ?? '') ? r.pr.url : null, branch: r.branch ?? null,
    ...(older ? { last_step: step === 'pr' ? 'PR open' : step, last: `last delivery ${r.id} ${step === 'pr' ? 'PR open' : step}${pr != null ? `, PR #${pr}` : ''}` } : {}) };
}
