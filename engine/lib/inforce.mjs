// Which of the owner's orders (directives) still bind. A record leaves the state `active` only when somebody writes done, supersede or revoke, and
// nobody does so for an order that ends by itself: one with an expiry that has passed, one whose lanes (scope) were all archived after it was given,
// or one whose change a read-only run drafted (data.fixall) once that run is done and its result decided. On 2026-12-22 that was 44 of one project's
// 56 active orders, and every check-in read all 56 as binding. Such an order is over: no reader that tells an agent or the owner what binds lists it.
// The record stays `active`, so done / supersede / revoke still take it; an order of a lane that is opened again binds again.
// Pure, and so are its two imports: views.mjs and dupdirs.mjs read it.
import { localDay } from './clock.mjs';
import { LIVE, endAt } from './runchain.mjs';

export const bareLane = s => String(s).replace(/^L:/, '').split('/').pop();   // a scope names a lane with or without its home
const briefName = r => String(r.data.brief ?? '').split(/[\\/]/).pop();
/** What the records say of an order d whose change a read-only run drafts (data.fixall = the decision of the owner's tap: "Curate this file", and before
 *  that Fix all, the batch send that the Slop page once had): the engine starts the run, and the result waits for a verdict -> { runs (oldest first), live (the one
 *  queued or running, or null), ran (those that did the work: no crash, no cancelled one), verdicts (oldest first), waiting (the newest run, once it has
 *  ended with no verdict yet, or null) }. Its runs are on lane fixall, each brief named <DIR>-<stamp>.brief.md; a queued one that was withdrawn, or
 *  `filled` (the run it became has its own record), is none. */
export function fixOrder(d, items) {
  const all = Object.values(items), byCreated = (a, b) => String(a.created).localeCompare(String(b.created));
  const on = (kind, lane, f) => all.filter(i => i.kind === kind && i.data?.lane === lane && f(i)).sort(byCreated);
  const runs = on('run', 'fixall', r => !['filled', 'withdrawn'].includes(r.state) && briefName(r).startsWith(`${d.id}-`)), last = runs.at(-1);
  const verdicts = on('decision', 'fixall-result', v => v.data.directive === d.id);
  return { runs, live: runs.find(r => LIVE.includes(r.state)) ?? null, ran: runs.filter(r => r.end?.outcome !== 'crash' && r.state !== 'cancelled'), verdicts,
    waiting: last?.end && last.state !== 'cancelled' && !verdicts.some(v => v.data.run === last.id) ? last : null };
}
const fixerDone = f => f.ran.length > 0 && !f.waiting && !f.runs.some(r => LIVE.includes(r.state) || r.state === 'lost');   // a lost run may come back
const fixerEnd = f => Date.parse([...f.verdicts.map(v => v.created), ...f.runs.map(r => endAt(r) ?? '')].sort().at(-1));   // its last verdict; a killed run waits for none

/** the active orders that are over at `now` (ms), of the folded items ({ id: item } or a list) -> Map id -> { why (in words), end (ms): when it stopped binding }.
 *  With `closed` the ones somebody closed are judged as well: an order revoked a month after it ran out had bound nobody in that month */
export function ordersOver(items, now, { closed = false } = {}) {
  const all = Object.values(items || {}), lanes = new Map(), out = new Map();   // lanes: a lane's name -> the lanes of that name, one a home
  for (const i of all) if (i.kind === 'lane') { const n = bareLane(i.id); lanes.set(n, [...(lanes.get(n) ?? []), i]); }
  // when the lanes of a name ended (ms); null while one is open, or where there is none. A lane another home took over (its lane of that name was made after the first one's last work) does not count:
  // that home alone says whether it goes on. Home a was paused with its lanes open, home b landed and archived four of them, and six orders to them still read as binding (23 December). When home a
  // archives its old copy later, or lets go of a hold on it, that is no work on it, and ends nothing
  const last = (l, is) => Date.parse(l.history.findLast(h => is(h.ev)).ts), work = ev => !['archive', 'release'].includes(ev);
  const laneEnd = n => {
    const ls = (lanes.get(n) ?? []).filter((x, _, xs) => !xs.some(y => Date.parse(y.created) > last(x, work)));
    return ls.length && ls.every(l => l.state === 'archived') ? Math.max(...ls.map(l => last(l, ev => ev === 'archive'))) : null;
  };
  let fixer = null;   // the items on the fixer's lanes, taken out once: every such order goes over them more than once
  for (const d of all) if (d.kind === 'directive' && (closed || d.state === 'active')) {
    const { expires_utc: until, scope, fixall } = d.data ?? {}, over = (why, end) => out.set(d.id, { why, end });
    const ends = (scope ?? []).map(s => laneEnd(bareLane(s))), f = fixall && fixOrder(d, fixer ??= all.filter(i => String(i.data?.lane ?? '').startsWith('fixall')));
    if (until && Date.parse(until) <= now) over(`ran out ${localDay(until)}`, Date.parse(until));
    // a lane's end ends the orders given before it. DIR-b-43 was given three days after its lane was archived, and read as over from its first minute
    else if (ends.length && ends.every(t => t > Date.parse(d.created))) over(ends.length === 1 ? `its lane ${bareLane(scope[0])} is archived` : 'its lanes are archived', Math.max(...ends));
    else if (f && fixerDone(f)) over('its fixer runs are done, their results decided', fixerEnd(f));
  }
  return out;
}
/** the orders that bind at `now` (ms), of the folded items, in their order */
export const ordersInForce = (items, now) => { const over = ordersOver(items, now); return Object.values(items || {}).filter(i => i?.kind === 'directive' && i.state === 'active' && !over.has(i.id)); };
