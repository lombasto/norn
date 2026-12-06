// lanes-planned S1 (RM-a-96, notes/lanes-planned/PLAN.md 5.1): the planned work, one row per roadmap item with work left and no run
// queued or running, in the order it is meant to start. Most planned work has no lane yet (75 of 157 entries on 6 Dec), so a row is an
// item, never a LANE record. Pure: the derived items (roadmap.mjs itemsOf(buildTree)) and the lanes' states (lanestate.mjs lanesState
// with { all: true }) in, rows out; no file, no clock, so the dashboard, `norn road next` and roadmapLeft read one rule.
import { laneNameIn } from './records.mjs';

// the horizon's rank: now, next, none (or a word the roadmap does not know), later
const HZ = { now: 0, next: 1, later: 3 }, rank = h => HZ[h] ?? 2;
const OPEN = s => !['shipped', 'dropped'].includes(s);
// why a startable item has not started, from its lanes: a lane with a live record says its state (idle, parked, ...) first, then an
// archived one, then a link no record answers; no lane at all is the common case (the first run makes one)
const laneWhy = ls => { const live = ls.find(l => l.state && l.group !== 'archived'), arch = ls.find(l => l.group === 'archived');
  return !ls.length ? 'no lane yet' : live ? `lane ${live.lane} is ${live.state}` : arch ? `lane ${arch.lane} is archived` : `lane ${ls[0].lane} has no record`; };

/** a derived item -> { key, left }: its first planned stage (declared, no run carried it) by its first word, as roadmap.mjs derive
 *  matches a run to a stage (not the declared line), and how many planned stages are left; key null when none is declared left */
export function nextStage(item) {
  const planned = (item?.stages || []).filter(x => x.state === 'planned'), k = planned[0]?.key;
  return { key: k ? String(k).trim().split(/\s+/)[0] : null, left: planned.length };
}

/** the derived items -> the planned rows, ordered horizon now, next, none, later and then the input (the roadmap's) order:
 *  [{ item, title, parent, horizon, rev, status, stage, left, lanes: [{ lane, group }], reason, startable, place, next }].
 *  Work left = a planned stage of an open item, or an open item with no stage that is planned or an idea (an item needs no lane: the
 *  first run makes one). A queued or running item is its lane's row, so it gives none. lanes = each lane link with the group its
 *  lane sits in ('archived' included; 'no record' for a link no LANE record answers). reason = why it has not started, in the records'
 *  words; an item that waits (an open question, a parked lane: derive's row 3) is not startable. next marks the first startable row.
 *  o: { lanes (lane states: { lane, state, group }), here (this home's id: a lane link names L:<here>/x as x) } */
export function plannedRows(items, { lanes = [], here = null } = {}) {
  const byLane = new Map((lanes || []).map(s => [s.lane, s])), name = x => laneNameIn(`L:${x}`, here), rows = [];
  (items || []).forEach((i, at) => {
    if (!OPEN(i.status) || (i.live || []).length || (i.queued || []).length) return;
    const { key, left } = nextStage(i);
    if (!left && !['planned', 'idea'].includes(i.status)) return;
    const ls = (i.links || []).filter(x => String(x).startsWith('lane:')).map(x => { const l = name(String(x).slice(5)), s = byLane.get(l); return { lane: l, group: s ? s.group : 'no record', state: s?.state ?? null }; });
    const waits = i.status === 'waiting';
    rows.push({ at, item: i.id, title: i.title ?? '', parent: i.parent ?? null, horizon: i.horizon ?? null, rev: i.rev ?? null, status: i.status, stage: key, left,
      lanes: ls.map(({ lane, group }) => ({ lane, group })), reason: waits ? `waits: ${i.why}` : laneWhy(ls), startable: !waits });
  });
  rows.sort((a, b) => rank(a.horizon) - rank(b.horizon) || a.at - b.at);
  const first = rows.findIndex(r => r.startable);
  return rows.map(({ at, ...r }, n) => ({ ...r, place: n + 1, next: n === first }));
}

// lanes-planned S6 (PLAN 5.3 step 2, Q-b-144 -> DEC-b-345 bind): the order binds at the launcher's --item door. Three places start
// freely, not one: two check-ins at once, or a first row waiting on something found an hour ago, must not each need a why
export const START_FREE = 3;
/** the rows (plannedRows) + an item -> null when it is among the first START_FREE startable rows or has no row (queued, running, no
 *  work left: not in the order) | { place, first: the ids of those rows } (a waiting row is past them: it is not startable) */
export function pastStart(rows, id) {
  const r = rows.find(x => x.item === id), first = rows.filter(x => x.startable).slice(0, START_FREE).map(x => x.item);
  return !r || first.includes(id) ? null : { place: r.place, first };
}
