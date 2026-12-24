// Truthful lanes (META-GENERAL-DESIGN 5, 12-S6): the lane list is LANE records only (no folder scan). What a lane is doing, why and
// who moves it next is lanestate.mjs's one answer (RM-a-87); this module builds the Lanes rows around it (laneRows: the lane's
// identity, its run chain, priority and place in the fill order, `st` and what the row says of its facts) and keeps the run chain
// helpers (stripsOf, sortLanes). Pure over the caller's world.
import { queueOf, DEFAULT_PRIORITY } from './queueorder.mjs';
import { doerOf } from './crew.mjs';
import { laneNameIn } from './records.mjs';
import { idNum as runNum } from './nid.mjs';
import { runWord } from './map.mjs';
import { lanesState, stateLine, factWords } from './lanestate.mjs';
import { LIVE, runEndMs } from './runchain.mjs';
import { BOOKKEEPING, hasRun } from './runcount.mjs';
import { mergeRounds } from './dlvmerge.mjs';
import { isLandingStage } from './usageguard.mjs';

// fair-slots item 3 + owner 2026-11-23: the priority of the lane's subject run (data.priority; none = the fill's default P2, said so);
// live = queued or running: only then can it be changed; no run = null
export const priorityOf = r => !r ? null : { p: r.data?.priority ?? DEFAULT_PRIORITY, dflt: !r.data?.priority, live: LIVE.includes(r.state) };

// the page groups the rows by st.group, so the one order is newest first (row.at: a live run's start, else since when the state holds)
export const sortLanes = rows => rows.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));

/**
 * The Lanes rows: one per lane record of the world (lanestate.mjs laneWorld, or the dashboard's worldOf; an archived lane only with
 * all), in sortLanes order. A row is the lane's identity { name, id, state (the record's), data, created }, its subject run (run =
 * st.run: who runs it, run_state, started, budget_min), its run strip (runs, runs_total, ask), its first Inbox row (inbox: the world's
 * needs - the Needs you row's Open Inbox opens it; none = no Open Inbox), priority and position (queueOf: its
 * place in the fill order while it is queued; fixes: prcache.mjs fixFacts, the fill's order) and `st` = its laneState - the
 * state, reason, who, group, facts and acts every reader prints. line (stateLine) and said are joined here, because the browser
 * imports no engine/lib module. said = st.facts as the row prints them, one entry per fact in their order: { key, tone, words
 * (factWords: another run's fact leads with its run and stage), in_line (the reason already holds the fact's own words: the row does
 * not say them twice), track (a delivery fact's place on the PR track) } - the row's work mark and words, its progress line, the PR
 * track's pips, the run before and the other fact lines are all read from it (S2b), never from a second reader.
 * pick (lane record, name) -> boolean: rows are built only for the lanes it takes (the strip: the lanes with a running run)
 */
export function laneRows(world, { all = false, pick = null, fixes = null } = {}) {
  const here = world.home?.id ?? null, items = Object.values(world.items), strips = stripsOf(items, world), asks = asksOf(items);
  // another home's lane ran there: its runs are in the copies of that home's records, counted and never drawn. A strip of 27 such runs read "no runs" (23 December)
  const there = {}; for (const a of Object.values(world.away ?? {})) for (const r of a.runs) if (inChain(r) && hasRun(r)) there[r.data.lane] = (there[r.data.lane] ?? 0) + 1;
  const recs = new Map(items.filter(i => i.kind === 'lane').map(i => [laneNameIn(i.id, here), i]));
  const pos = Object.fromEntries(queueOf(items, {}, fixes).map(q => [q.id, q.position]));
  return sortLanes(lanesState(world, { all }).filter(st => !pick || pick(recs.get(st.lane), st.lane)).map(st => {
    const l = recs.get(st.lane), r = world.items[st.run] ?? null;
    // a lane parked on a question shows that question's bead while it is open, else its newest open question's
    const pq = l.state === 'parked' ? l.history.findLast(h => h.ev === 'park')?.data?.q : null;
    return { name: st.lane, id: l.id, state: l.state, data: l.data, created: l.created, run: st.run, ...(r ? doerOf(r) : { dwarf: null, kind_word: null }), executor: r?.data.executor ?? null, agent: r?.data.agent ?? null,
      model: r ? r.end?.model ?? r.data.model ?? null : null, effort: r ? r.end?.effort ?? r.data.effort ?? null : null, run_state: r?.state ?? null, started: r?.created ?? null, budget_min: r?.data.budget_min ?? null,
      at: r && LIVE.includes(r.state) ? r.created : st.since ?? l.updated, runs: newest(strips[st.lane] ?? []), runs_total: strips[st.lane]?.length ?? there[st.lane] ?? 0,
      ask: pq && world.items[pq]?.state === 'open' ? pq : asks[st.lane] ?? null, inbox: world.needs?.[st.lane]?.[0] ?? null, priority: priorityOf(r), position: pos[st.run] ?? null,
      st, line: stateLine(st), said: st.facts.map(f => ({ key: f.key, tone: f.tone, words: factWords(f, st), ...(st.reason.includes(f.words) ? { in_line: true } : {}), ...(f.track ? { track: f.track } : {}) })) };
  }));
}

// ---------- the attention board: the Map's lane band folded into each row ----------
// The run chain (S4a, C1 8.4): a lane's runs by stage (one that names none by its brief: another brief is other work) - each stage's runs oldest first, the stages in the order of their newest run, so
// the lane's newest run ends the chain - bookkeeping left out (a queue entry filled into a run is no bead: the run is). In id order
// alone a second stage's round sat between the first stage's runs and every link read "fresh start" (dash-speed). A bead says what it
// continues: link 'handoff' = it is the next session of the run that handed off (of: data.resume_of, a run of the chain that ended
// handoff), 'round' = a later round of its stage (round n, of = the first run of that work), null = a fresh start: no run before it on
// its stage; a check-in or an audit, which continues nothing (its standing lane has one stage); or a MERGE or resolve run after a landing:
// a lane uses those two again for each pull request, and the run that opened PR #346 read "round 21" of the one that opened PR #212
// (21 December). round = which round of that work it is in (a hand-off stays in its round). min = the minutes it ran, null for a queued
// run: it has not started (PLAN 2.3 rule 6). by = the run (a check-in) that started or queued it. The row keeps the lane's STRIP newest runs, in the chain's order: the chain's end alone was six
// resolve runs of one lane, and none of the builds that ran between them (23 December).
export const STRIP = 6;
const newest = chain => { const from = chain.map(r => runNum(r.id)).sort((a, b) => b - a)[STRIP - 1] ?? 0; return chain.filter(r => runNum(r.id) >= from); };
const STANDING = ['checkin', 'audit'], inChain = r => r.data?.role !== 'helper' && r.data?.lane && !BOOKKEEPING.includes(r.state);
function stripsOf(items, world) {
  const helpers = {}, by = {}, lands = {}, now = world.now, startOf = r => (r.state === 'queued' ? now : Date.parse(r.created));
  // the lane's work landed between the starts of two of its runs; its deliverables are read only for a lane with two landing runs of a stage
  const landed = (lane, a, b) => (lands[lane] ??= Object.values(world.dlvs ?? {}).filter(d => d.data?.lane === lane).flatMap(d => mergeRounds(d, world.dlv_rows?.rows[d.id]?.late)).map(x => Date.parse(x.merged_at)))
    .some(t => t > startOf(a) && t <= startOf(b));
  for (const r of items) if (r.kind === 'run') { if (r.data?.role === 'helper') helpers[r.data.parent] = (helpers[r.data.parent] ?? 0) + 1;
    else if (inChain(r)) (by[r.data.lane] ??= []).push(r); }
  return Object.fromEntries(Object.entries(by).map(([lane, rs]) => {
    const stages = new Map(), ids = new Map(rs.map(r => [r.id, r]));
    for (const r of rs.sort((a, b) => runNum(a.id) - runNum(b.id))) { const k = r.data.stage ?? r.data.brief ?? ''; (stages.get(k) ?? stages.set(k, []).get(k)).push(r); }
    return [lane, [...stages.values()].sort((a, b) => runNum(a.at(-1).id) - runNum(b.at(-1).id)).flatMap(st => { let first = st[0], rounds = 0; const round = new Map();
      return st.map((r, i) => {
        const [cls, word] = r.state === 'queued' ? ['idle', 'queued'] : runWord(r), e = runEndMs(r), p = ids.get(r.data.resume_of), handed = p?.end?.outcome === 'handoff';
        if (i && !handed && isLandingStage(r.data.stage) && landed(lane, st[i - 1], r)) { first = r; rounds = 0; }
        const link = r === first || STANDING.includes(r.data.kind) ? null : handed ? 'handoff' : 'round';
        round.set(r.id, link === 'handoff' ? round.get(p.id) ?? rounds : ++rounds);
        return { id: r.id, ...doerOf(r), cls, word, stage: r.data.stage ?? null, min: r.state === 'queued' ? null : Math.max(0, Math.round(((e || now) - Date.parse(r.created)) / 60000)),
          link, of: link === 'handoff' ? p.id : link ? first.id : null, round: round.get(r.id), helpers: helpers[r.id] ?? 0, by: r.history.find(h => h.ev === 'start' || h.ev === 'queue')?.run ?? null }; }); })]; }));
}
// a lane's open question (the strip's "!" bead): the newest open question that names the lane
const asksOf = items => { const o = {}; for (const q of items) if (q.kind === 'question' && q.state === 'open' && q.data?.lane && (!o[q.data.lane] || runNum(q.id) > runNum(o[q.data.lane]))) o[q.data.lane] = q.id; return o; };
