// Truthful lanes (META-GENERAL-DESIGN 5, 12-S6): the lane list is LANE records only (no folder scan); a lane's state text is its
// latest RUN on that lane, any executor. Pure over a loadState() fold; heartbeat age comes from the caller.
import { STALE_MS, queueOf, DEFAULT_PRIORITY } from './runs.mjs';
import { doerOf } from './crew.mjs';
import { loginCommand } from './authguard.mjs';
import { isMergeStage } from './usageguard.mjs';
import { laneRules, IDLE_H, ARCHIVE_DAYS, LIVE } from './lifecycle.mjs';
import { idNum as runNum, laneNameIn } from './records.mjs';
import { runWord } from './map.mjs';
import { isLanded } from './deliverables.mjs';


// fair-slots item 2: where a lane's finished work is on its way to main (the Lanes table and the Plan say the same words). awaiting-merge
// = its last build run exited DONE and its MERGE run waits in the queue; awaiting-pr = merge-land opened the PR (the deliverable's `pr`
// event, while the branch is not on main yet) and no run of the lane is live: the owner approves it.
export const LAND_WORDS = { 'awaiting-merge': 'done - awaiting merge', 'awaiting-pr': 'awaiting PR approval' };
const doneRun = r => r?.state === 'exited' && r.end?.outcome === 'done';
/** r = the lane's latest run, build = its latest non-MERGE run, pr = its open PR or null -> 'awaiting-merge' | 'awaiting-pr' | null */
export function landState(r, build, pr) {
  if (!r) return null;
  if (isMergeStage(r.data?.stage) && ['queued', 'claimed'].includes(r.state)) return doneRun(build) ? 'awaiting-merge' : null;
  return pr && doneRun(r) ? 'awaiting-pr' : null;
}
// fair-slots item 3 + owner 2026-11-23: the priority of the lane's latest run (data.priority; none = the fill's default P2, said so);
// live = queued, claimed or running: only then can it be changed; no run = null
export const priorityOf = r => !r ? null : { p: r.data?.priority ?? DEFAULT_PRIORITY, dflt: !r.data?.priority, live: ['queued', 'claimed', 'running'].includes(r.state) };

// the evidence runs.hbLate found for a late beat: the CPU the sweep sampled, or how long ago the run's own output moved
const lateWhy = l => l.cpu != null ? `CPU ${l.cpu} %` : `output ${l.output_age < 60e3 ? `${Math.round(l.output_age / 1000)} s` : `${Math.round(l.output_age / 60000)} min`} ago`;
// queue bookkeeping, not a run of the lane: withdrawn before it started, or a queue entry filled into the real run
const BOOKKEEPING = ['withdrawn', 'filled'];
function runText(r, { now, hbAge, hbLate, staleMs, cpu = null, items = {} }) {
  const d = r.data || {}, end = r.end || {};
  // OOTB-R2 N-5: a queued run is queued (it has no end), and one re-queued after an auth exit says it waits for the login
  if (r.state === 'queued' || r.state === 'claimed') {
    const prev = items[d.requeue_of];
    if (prev?.end?.outcome === 'auth' && prev.end.auth_class === 'vendor') return `queued: held for a vendor outage (${prev.id} exited: auth) - resumes by itself, no login needed`;
    return prev?.end?.outcome === 'auth' ? `queued: held for login (${prev.id} exited: auth) - run ${loginCommand(d.executor)}` : r.state;
  }
  if (r.state === 'running') {
    // a stale .hb is 'lost' unless runs.hbLate finds the supervisor alive and its output advanced or the CPU busy: then 'heartbeat late', naming which
    const age = hbAge ? hbAge(r.id, r) : 0, late = age > staleMs ? hbLate?.(r.id, r, { age, cpu }) : null;
    if (age > staleMs && !late) return 'lost';
    const min = Math.max(0, Math.round((now - Date.parse(r.created)) / 60000));
    const who = [d.executor, d.model, d.effort].filter(Boolean).join(' ');
    return `running ${who} for ${min} min` + (d.budget_min ? ` / budget ${d.budget_min}` : '') + (late ? ` - heartbeat late (${Math.round(age / 1000)} s, ${lateWhy(late)})` : '');
  }
  if (r.state === 'lost') return 'lost';
  // OVERVIEW-TRUTH (5): a withdrawn run never started - it says so and why (it read 'exited: no-result': no end outcome)
  if (r.state === 'withdrawn') return `withdrawn: ${r.history.findLast(h => h.ev === 'withdraw')?.data?.why ?? 'no reason recorded'}`;
  if (r.state === 'filled') return `filled: started as ${r.history.findLast(h => h.ev === 'fill')?.data?.next ?? '?'}`;
  if (r.state === 'killed') return 'killed' + (r.kill?.why ? `: ${r.kill.why}` : '');
  if (r.resume?.refused) return `waiting: auto-resume refused (${r.resume.refused})`;
  const o = end.outcome;
  if (o === 'done') return 'exited: DONE';
  if (o === 'stopped') return `exited: STOPPED: ${end.why ?? ''}`.trimEnd();
  if (o === 'handoff') return 'exited: HANDOFF' + (r.resume?.next ? ` -> ${r.resume.next}` : '');
  if (o === 'crash') return `exited: crash (exit ${end.exit ?? '?'})`;
  if (o === 'auth') return end.auth_class === 'vendor' ? 'exited: auth - a vendor outage (no login needed)' : `exited: auth - run ${loginCommand(d.executor)}`;
  return `exited: ${o ?? 'no-result'}`;
}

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

// the page groups the rows by boardOf, so the one order is newest first (row.at: a live run's start, else the lane's end or last change)
export const sortLanes = rows => rows.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));

/**
 * Lanes view: LANE records active | parked (all states with all), in sortLanes order. Each row: { name, id, state, data, run,
 * executor, agent, model, effort, text, handoff, created, ended, at, rule, path, land, pr, priority, position }: land = landState ('awaiting-merge' |
 * 'awaiting-pr' | null), pr = the lane's open PR ({ url, number }), priority = priorityOf the latest run, position = its place in
 * the fill order (queueOf) while it is queued.
 * o: { all, now, hbAge (runId, run) -> ms since the last heartbeat, hbLate (runId, run, { age, cpu }) -> runs.hbLate's evidence when a stale one is only late,
 *   staleMs, cpu (the last sweep's CPU %: runs.mjs sweptCpu, or null),
 *   talked / wrote (handoffOf's hooks: the row's `handoff`), prs ({ lane: { url, number } }: the PRs merge-land opened, not merged yet),
 *   idleH / archiveDays / landed / merged (lifecycle.mjs laneRules: the row's
 *   `rule` { rule, act, at, text } = which rule acts on it and when; landed / merged default to the rulings: the tick's git answer
 *   comes in from lane-rules.json), path (lane, now) -> the row's `path` { state, text, red, ... } = its path to main (lane-paths.json) }.
 * A lane idle by its rule reads "idle: no run" (boardOf: not Waiting).
 * The row's run is the lane's newest MEANINGFUL run - queue bookkeeping (a run withdrawn before it started, a queue
 * entry filled into a run) never stands for the lane, so an old 'lost' or a withdrawn MERGE does not colour it; a newer withdrawn run is
 * named after it ("withdrawn: <why>"). shipped (lane) -> why | null (laneHooks: dlvmerge.mjs laneShipped, the one rule): with no live
 * run the lane reads "shipped: <why>" and is Done today / Old on the board, whatever its last run, its record (parked) or its PR
 * said - no park, land or awaiting-pr on it; the row's `shipped` = that why (null while a run is live), read by boardOf and the dash.
 * dropped (lane) -> why | null (RM-b-69 S3, laneHooks: dlvmerge.mjs laneDropped): a lane ended by a drop reads "dropped: <why>" the same
 * way (row `dropped`), never To land.
 * closure (lane) -> closure.mjs laneClosure | null (run-closure S3, laneHooks: from the records and branches.json, no git): the row's `closure`
 * { state closed | dropped | open, ready, why } for a lane whose last run ended without DONE (else null); boardOf keeps an open one in Stopped.
 * pick (lane record, name) -> boolean: rows are built only for the lanes it takes (the strip: the lanes with a running run; the Lanes page: archived or not)
 */
export function lanesView(st, { all = false, now = Date.now(), hbAge = null, hbLate = null, staleMs = STALE_MS, cpu = null, talked, wrote, prs = {}, redPrs = null,
  idleH = IDLE_H, archiveDays = ARCHIVE_DAYS, landed = (_, r) => !!r.landed, merged = (_, r) => !!r.landed, path = () => null, shipped = () => null, dropped = () => null, closure = () => null, home = null, pick = null } = {}) {
  const rules = new Map(laneRules(st, { now, idleH, archiveDays, landed, merged, shipped, dropped, closure, home }).map(x => [x.lane, { rule: x.rule, act: x.act, at: x.at, text: x.text }]));
  const items = Object.values(st.items);
  const strips = stripsOf(items, now), asks = asksOf(items);
  const latest = {}, newest = {}, build = {}, living = {}, newer = (m, r) => !m[r.data.lane] || runNum(r.id) > runNum(m[r.data.lane].id);
  for (const r of items) if (r.kind === 'run' && r.data?.lane) {
    if (LIVE.includes(r.state)) living[r.data.lane] = true;
    if (newer(newest, r)) newest[r.data.lane] = r;
    if (BOOKKEEPING.includes(r.state)) continue;
    if (newer(latest, r)) latest[r.data.lane] = r;
    if (!isMergeStage(r.data.stage) && newer(build, r)) build[r.data.lane] = r;
  }
  const pos = Object.fromEntries(queueOf(items, {}, redPrs).map(q => [q.id, q.position]));   // redPrs: deliverables.mjs redPrLanes, the fill's order
  return sortLanes(items.filter(l => l.kind === 'lane' && (all || l.state === 'active' || l.state === 'parked') && (!pick || pick(l, laneNameIn(l.id, home)))).map(l => {
    const name = laneNameIn(l.id, home), w = newest[name], r = latest[name] ?? (w?.state === 'withdrawn' ? w : null), ship = l.state !== 'archived' ? shipped(name, r, w) : null;
    const live = !!living[name], done = ship && !live ? ship : null, drop = !ship && !live && l.state !== 'archived' ? dropped(name) : null, over = done || drop;
    const cl = r && !live && !over && l.state !== 'archived' && r.end?.outcome !== 'done' && ['exited', 'lost', 'killed'].includes(r.state) ? closure(name) : null;
    const pr = prs[name] ?? null, land = l.state === 'parked' || over ? null : landState(r, build[name], pr);
    const tail = w && w !== r && w.state === 'withdrawn' ? ` · then ${w.id} ${runText(w, { now })}` : '';
    const park = l.state === 'parked' && !over ? [...l.history].reverse().find(h => h.ev === 'park')?.data || {} : null;
    // parked on a question the owner answered = the owner's part is done; it waits for a check-in to apply the ruling
    const ruled = park?.q && st.items[park.q]?.state === 'answered' ? st.items[park.q] : null;
    // ... and once a check-in applied it (the lane unparked by that apply), the lane says who applied it and what it did until its next run
    const unpark = !park && l.state === 'active' ? l.history.findLast(h => h.ev === 'unpark' && h.data?.q) : null, aq = unpark ? st.items[unpark.data.q] : null;
    const ap = aq?.state === 'applied' && (!r || r.created < unpark.ts) ? aq.history.findLast(h => h.ev === 'apply') : null;
    const rt = r ? runText(r, { now, hbAge, hbLate, staleMs, cpu, items: st.items }) + tail : rules.get(name)?.rule === 'idle' ? rules.get(name).text : 'no runs';
    const text = done ? `shipped: ${done}` : drop ? `dropped: ${drop}` : ap ? `Applied by ${ap.run ?? ap.by}: your ruling on ${aq.id} (${aq.answer?.choice ?? aq.answer?.text ?? '?'}) -> ${(ap.data?.refs || []).join(', ') || 'no refs'}`
      : ruled ? `waiting: your ruling is being applied (you ruled: ${ruled.answer?.choice ?? ruled.answer?.text ?? '?'}, ${ruled.updated}; the next check-in applies ${ruled.id})`
      : park ? (park.q ? `parked by ${park.q}` : `parked: ${park.why ?? ''}`.trimEnd())
      : land ==='awaiting-merge' ? `${LAND_WORDS[land]}${rt.startsWith('queued: ') ? ` - ${rt.slice(8)}` : ''}`
      : land === 'awaiting-pr' ? `${LAND_WORDS[land]}: PR #${pr.number ?? '?'}` : rt;
    // a lost run ended when it was found lost (runs.mjs records `lost`, never `end`): boardOf ages it from there, so a lane lost an hour ago is Stopped, not Old
    const ended = r?.history.findLast(h => h.ev === 'end' || h.ev === 'lost')?.ts ?? l.history.findLast(h => h.ev === 'done')?.ts ?? null, at = live ? r.created : ended ?? l.updated;
    return { name, id: l.id, state: l.state, data: l.data, run: r?.id ?? null, ...(r ? doerOf(r) : { dwarf: null, kind_word: null }), executor: r?.data.executor ?? null, agent: r?.data.agent ?? null, model: r ? r.end?.model ?? r.data.model ?? null : null, effort: r ? r.end?.effort ?? r.data.effort ?? null : null, run_state: r?.state ?? null, text,
      handoff: park || over || !r ? null : handoffOf(r, st.items, { talked, wrote, now }), created: l.created, ended, at, rule: rules.get(name) ?? null, path: path(name, now),
      outcome: r?.end?.outcome ?? null, ruled: !!ruled, started: r?.created ?? null, budget_min: r?.data.budget_min ?? null, runs: (strips[name] ?? []).slice(-STRIP),
      runs_total: strips[name]?.length ?? 0, ask: park?.q && st.items[park.q]?.state === 'open' ? park.q : asks[name] ?? null,
      waits: ['queued', 'claimed'].includes(r?.state) ? (r.data.after || []).filter(c => c.kind === 'run').map(c => c.id) : [],
      land, pr: land === 'awaiting-pr' ? pr : null, priority: priorityOf(r), position: pos[r?.id] ?? null, shipped: done, dropped: drop, live, build: build[name]?.id ?? null,
      closure: cl ? { state: cl.state, nothing_lost: cl.nothing_lost, why: cl.why } : null };
  }));
}

// ---------- the attention board: the Map's lane band folded into each row, and the board groups ----------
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
/** The newest deliverable's track; live or newer work clears step and names the last delivery in words instead. lane = a lanesView row. */
export function prStep(rows, lane = {}) {
  const r = [...(rows || [])].sort((a, b) => runNum(b.id) - runNum(a.id))[0]; if (!r) return null;
  const step = r.dropped ? 'dropped' : isLanded(r) ? (r.state === 'installed' ? 'installed' : 'merged') : r.pr ? 'pr' : 'done';   // RM-b-69 S3: dropped = ended, never To land
  const pr = r.merge_pr ?? r.pr?.number ?? null, older = lane.live || LIVE.includes(lane.run_state) || (r.run && runNum(lane.build !== undefined ? lane.build : lane.run) > runNum(r.run));
  return { step: older ? null : step, install: r.target === 'install', pr, url: /^https:\/\//.test(r.pr?.url ?? '') ? r.pr.url : null, branch: r.branch ?? null,
    ...(older ? { last_step: step === 'pr' ? 'PR open' : step, last: `last delivery ${r.id} ${step === 'pr' ? 'PR open' : step}${pr != null ? `, PR #${pr}` : ''}` } : {}) };
}
// The board groups (ids; labels and page order: pages/lanes.mjs LANE_SHOW). Needs you = an Inbox row names the lane (the server's `needs`, terms.mjs isNeed: never
// counted here); Stopped = the last run ended without DONE in the last STOPPED_DAYS and nothing asks the owner; Old = that, longer ago
// or done before today; To land = done with its deliverable not on main yet; At another home = an active lane of another home (the
// server's `home`) with no run here: its runs live on that home, so it never waits for a launch on this one (MAIL-a-348); Waiting = a
// run queued, or an own active lane with no run yet that is not idle by its rule. A shipped row (lanesView `shipped`) is Done today /
// Old by its end, whatever asks about it; so is a dropped row (lanesView `dropped`, RM-b-69 S3). run-closure S3: a stopped lane whose closure
// (lanesView `closure`) is neither closed nor dropped stays in Stopped past STOPPED_DAYS - only closed or dropped work moves to Old.
export const STOPPED_DAYS = 7;
/** a lanesView row + its needs count -> its board group id */
export function boardOf(l, now = Date.now()) {
  if (l.state === 'archived') return 'archived';
  if (l.shipped || l.dropped) return l.ended && now - Date.parse(l.ended) < 864e5 ? 'today' : 'old';
  if (l.needs > 0) return 'needs';
  if (l.run_state === 'running') return 'running';
  if (l.home && !l.run_state && l.state === 'active') return 'away';
  if (['queued', 'claimed'].includes(l.run_state) || (!l.run_state && l.state === 'active' && l.rule?.rule !== 'idle')) return 'waiting';
  if (l.state === 'parked' || l.ruled) return 'parked';
  const age = l.ended ? now - Date.parse(l.ended) : Infinity;
  if (l.state === 'done' || l.outcome === 'done') return ['done', 'pr'].includes(l.dlv?.step) ? 'land' : age < 864e5 ? 'today' : 'old';
  return age <= STOPPED_DAYS * 864e5 || (l.closure && !['closed', 'dropped'].includes(l.closure.state)) ? 'stopped' : 'old';
}
