// lanes-planned S1 (RM-a-96, notes/lanes-planned/PLAN.md 5.1): the planned work, one row per roadmap item with work left and no run
// queued or running, in the order it is meant to start. Most planned work has no lane yet (75 of 157 entries on 6 Dec), so a row is an
// item, never a LANE record. Pure: the derived items (roadmap.mjs itemsOf(buildTree)) and the lanes' states (lanestate.mjs lanesState
// with { all: true }) in, rows out; no file, no clock, so the dashboard, `norn road next` and roadmapLeft read one rule.
import { laneNameIn } from './records.mjs';

// the horizon's rank: now, next, none (or a word the roadmap does not know), later
const HZ = { now: 0, next: 1, later: 3 }, rank = h => HZ[h] ?? 2;
const OPEN = s => !['shipped', 'dropped'].includes(s), firstWord = k => String(k).trim().split(/\s+/)[0];
// a declared stage as people read it: its code (S3, B2a, PLAN), or the whole line in quotes when it has none. Every line was cut at its first word, as if each had one: "Owner next" stood
// on the item whose next stage is "Owner pastes the setup checklist" (23 December)
const CODE = /^[A-Za-z]+-?\d|^[A-Z]{2,}$/, stageSays = k => { const line = String(k).trim(), w = firstWord(line); return CODE.test(w) || w === line ? w : `"${line}"`; };
// why a startable item has not started, from its lanes: an open lane says its state (idle, ...) first; when every one is through, or there is none, the lane that
// ran the item last is named ("no lane yet" stood on an item two lanes had built, "lane a/x is away" of a lane this home had taken over and finished); then an
// archived one, then a link no record answers; no lane at all is the common case (the first run makes one)
const laneWhy = (ls, last) => { const over = l => ['old', 'archived'].includes(l.group), l = ls.find(l => l.state && !over(l)) ?? (last && ls.every(over) ? null : ls.find(l => l.state) ?? ls[0]);
  return l ? `lane ${l.lane} ${l.state ? `is ${l.state}` : 'has no record'}` : last ? `last ran on lane ${last}` : 'no lane yet'; };

/** the declared stages of a derived item that are still open (no run carried them), in the declared order: the first one is the item's next, here, in its why
 *  (roadmap.mjs derive) and for `norn road next` */
export const openStages = item => (item?.stages || []).filter(x => x.state === 'planned');
/** a derived item -> { key, left }: its next stage by its first word, as roadmap.mjs derive matches a run to a stage (not the declared line), and how many are open; key null when none is */
export function nextStage(item) {
  const open = openStages(item), k = open[0]?.key;
  return { key: k ? firstWord(k) : null, left: open.length };
}
/** the lanes an item's lane: links name, as this home (here) names them */
export const linkedLanes = (item, here = null) => (item.links || []).filter(x => String(x).startsWith('lane:')).map(x => laneNameIn(`L:${String(x).slice(5)}`, here));
/** whose the planned stages of a derived item are -> Map(lane -> [the stages left for it, as people read them; [null]: the item declares none]). A planned stage that
 *  names its lane (<lane>/<stage>) is that lane's, linked or not: `norn run --item` links the run and never the lane, so a lane read Finished
 *  between two declared stages of its own, and the tick archived it in mid-task (22 December: 284 lane hours in 8 days). Only when none names
 *  one are the planned stages left for a linked lane none of the item's stages ran on, and for the one lane that ran them; an item
 *  whose stages ran on several lanes leaves them to none of those (RM-b-87: the newest run's lane - stage-model, before it merge-only-branch -
 *  is no owner of S1). An item that names no stage leaves itself (null) to a linked lane with no run */
export function stageLanes(item, here = null) {
  const out = new Map(), stages = item.stages || [], name = x => laneNameIn(`L:${x}`, here), planned = openStages(item);
  if (!OPEN(item.status)) return out;
  const words = xs => [...new Set(xs.map(x => stageSays(x.key)))], by = Map.groupBy(planned.filter(x => x.lane), x => name(x.lane));
  if (by.size) return new Map([...by].map(([l, xs]) => [l, words(xs)]));
  const ran = new Set(stages.filter(x => x.lane && x.run).map(x => name(x.lane))), left = planned.length ? words(planned) : [null];
  for (const l of linkedLanes(item, here)) if (!ran.has(l)) out.set(l, left);
  if (planned.length && ran.size === 1) out.set([...ran][0], left);
  return out;
}

/** the derived items -> the planned rows, ordered horizon now, next, none, later and then the input (the roadmap's) order:
 *  [{ item, title, parent, horizon, rev, status, stage, says, left, lanes: [{ lane, group }], reason, startable, place, next }].
 *  stage = its next stage's first word (nextStage), says = that stage as people read it, both null for an item that names none.
 *  Work left = a planned stage of an open item, or an open item with no stage that is planned or an idea (an item needs no lane: the
 *  first run makes one). A queued or running item is its lane's row, so it gives none. lanes = the lanes its next stages are for (stageLanes),
 *  then its other lane links, each with the group its lane sits in ('archived' included; 'no record' for one no LANE record answers). reason = why it has not started, in the records'
 *  words; an item that waits for your answer or whose lane is parked (derive's row 3) is not startable. next marks the first startable row.
 *  o: { lanes (lane states: { lane, state, group }), here (this home's id: a lane link names L:<here>/x as x) } */
export function plannedRows(items, { lanes = [], here = null } = {}) {
  const byLane = new Map((lanes || []).map(s => [s.lane, s])), rows = [];
  (items || []).forEach((i, at) => {
    if (!OPEN(i.status) || (i.live || []).length || (i.queued || []).length) return;
    const { key, left } = nextStage(i);
    if (!left && !['planned', 'idea'].includes(i.status)) return;
    const ls = [...new Set([...stageLanes(i, here).keys(), ...linkedLanes(i, here)])].map(l => { const s = byLane.get(l); return { lane: l, group: s ? s.group : 'no record', state: s?.state ?? null }; });
    const waits = ['waiting', 'parked'].includes(i.status), last = (i.stages || []).filter(x => x.run && x.lane).reduce((m, x) => (m && !(x.ts > m.ts) ? m : x), null);
    rows.push({ at, item: i.id, title: i.title ?? '', parent: i.parent ?? null, horizon: i.horizon ?? null, rev: i.rev ?? null, status: i.status, stage: key, says: left ? stageSays(openStages(i)[0].key) : null, left,
      lanes: ls.map(({ lane, group }) => ({ lane, group })), reason: waits ? `waits: ${i.why}` : laneWhy(ls, last && laneNameIn(`L:${last.lane}`, here)), startable: !waits });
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
