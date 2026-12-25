// What the Slop page shows, made from what Norn has stored (routes/slop.mjs reads the files, pages/slop.mjs draws it):
//   growthView  the code main gained in the last 7 days against the project's limit, the landings that moved it, the weeks before it
//   structureOf the functions and files over their caps, per day
//   chopsView   the next piece of old slop to take out, what holds it, what became of every chop before it
// The third view, the rules, is the route's own (check.mjs ruleTable, rulestore.mjs, linters.mjs). Pure: nothing here reads a file.
import { laneIdIn } from '../records.mjs';
import { stateLine } from '../lanestate.mjs';
import { growthLimit } from './growth.mjs';
import { CHOP, CHOP_KINDS, chopsPerWeek, chopWait, chopOnItsWay } from './chop.mjs';

const MOVED = 8, WEEKS = 12;
const back = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 864e5).toISOString().slice(0, 10), sum = xs => xs.reduce((a, b) => a + b, 0);
/** the 7 days of the reading g and the ones before them, oldest first: [{ from, to, net }]. The older ones add up the stored landings (points: host.mjs
 *  landings.jsonl, the same count of the same commits); one that began before the first stored day would be too small and is left out */
export function weeksOf(g, points) {
  const first = points.reduce((a, p) => (p.day < a ? p.day : a), g.since), out = [{ from: g.since, to: g.day, net: g.net }];
  for (let from = back(g.since, 7); from >= first && out.length < WEEKS; from = back(from, 7)) {
    const to = back(from, -6);
    out.unshift({ from, to, net: sum(points.filter(p => p.day >= from && p.day <= to).map(p => p.code_net)) });
  }
  return out;
}
/** g = growth.mjs readGrowth (null: main is not counted yet) -> { limit (0 = none), net, since, day, n (landings), moved (the ones that moved it most), weeks } */
export function growthView(g, pol, points) {
  const limit = growthLimit(pol);
  if (!g) return { limit, net: null };
  const moved = g.landings.filter(l => l.net).sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  return { limit, net: g.net, since: g.since, day: g.day, n: g.landings.length, moved: moved.slice(0, MOVED), weeks: weeksOf(g, points) };
}

// RM-42 S2: the structure series the daily stores per day (series.json days[d].structure, measure.mjs structurePoint): functions over any cap
// and over each cap, one line each, and the last day's numbers. The caps are named in the labels (measure.mjs CAPS).
const STRUCT_LINES = [['over_any', 'over a cap'], ['complexity', 'complexity over 20'], ['lines', 'lines over 80'], ['depth', 'depth over 4'], ['params', 'params over 6']];
const STRUCT_DAYS = 90;
/** series.json's days -> { days, series: [{ key, label, points }], last: { day, ...structure } } over the last STRUCT_DAYS days that measured a function | { none: true, day,
 *  tests_per_code } (a daily ran and the project has no JavaScript function: only the last day's ratio of its lines) | null (no point yet) */
export function structureOf(days = {}) {
  const ran = Object.entries(days).filter(([, p]) => p?.structure !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)), pts = ran.filter(([, p]) => p.structure?.functions).slice(-STRUCT_DAYS).map(([day, p]) => ({ day, ...p.structure }));
  if (!ran.length) return null;
  if (!pts.length) { const [day, p] = ran.at(-1), t = p.loc?.totals; return { none: true, day, tests_per_code: t?.code ? (t.tests || 0) / t.code : null }; }
  const y = (p, k) => (k === 'over_any' ? p.over_any : p.over?.[k] ?? 0);
  return { days: pts.map(p => p.day), series: STRUCT_LINES.map(([k, label]) => ({ key: 'st-' + k, label, points: pts.map(p => ({ x: p.day, y: y(p, k) })) })), last: pts.at(-1) };
}

/**
 * chops = chop.mjs chopsOf; world = the lane world (lanestate.mjs: items, dlvs, home, now), lanes = its lanesState with the archived ones, points = the stored
 * landings -> { week (chops that start by themselves in 7 days), wait (why the next one does not start by itself | null), busy (one is on its way: none can start), quiet_days,
 *   looked (null: no look yet, or { at, target { label, words, key } | null, why (what could not look), refused? }), started, skipped (newest first) }. A started one tells its
 *   lane's state and line, what its last run said, and the lines of code its landings gained (net; null: nothing of it is on main)
 */
export function chopsView(chops, pol, { world, lanes, points }) {
  const { items, dlvs, home, now } = world, kind = r => ({ label: CHOP_KINDS[r.kind], words: r.words });
  const became = s => {
    const st = lanes.find(x => x.lane === s.lane), branch = items[laneIdIn(s.lane, home?.id)]?.data.branch, landed = points.filter(p => branch && p.branch === branch);
    return { at: s.at, by: s.by, lane: s.lane, ...kind(s), run: st?.run ?? s.run, state: st?.state ?? null, line: st ? stateLine(st) : null, said: items[st?.run ?? s.run]?.end?.summary ?? null, net: landed.length ? sum(landed.map(p => p.code_net)) : null };
  };
  const { next } = chops, t = next?.target;
  return { week: chopsPerWeek(pol), wait: chopWait(null, pol, chops.started, { items, dlvs, now }), busy: !!chopOnItsWay(null, chops.started, { items, dlvs }), quiet_days: CHOP.quiet_days,
    looked: next && { at: next.at, why: next.why, target: t && { key: t.key, ...kind(t) }, ...(next.refused ? { refused: next.refused } : {}) },
    started: chops.started.map(became).reverse(), skipped: chops.skipped.map(s => ({ at: s.at, by: s.by, why: s.why, ...kind(s) })).reverse() };
}
