// Which of the owner's orders (directives) still bind. A record leaves the state `active` only when somebody writes done, supersede or revoke, and
// nobody does so for an order that ends by itself: one with an expiry that has passed, one whose lanes (scope) were all archived after it was given,
// or a Fix all whose fixer runs are done and decided. On 2026-12-22 that was 44 of one project's 56 active orders, and every check-in read all 56
// as binding. Such an order is over: no reader that tells an agent or the owner what binds lists it. The record stays `active`, so done / supersede
// / revoke still take it; an order of a lane that is opened again binds again, and so does a Fix all once the owner approves more runs.
// Pure, and so are its two imports: views.mjs and dupdirs.mjs read it.
import { localDay } from './clock.mjs';
import { LIVE, endAt } from './runchain.mjs';

export const bareLane = s => String(s).replace(/^L:/, '').split('/').pop();   // a scope names a lane with or without its home
const briefName = r => String(r.data.brief ?? '').split(/[\\/]/).pop();
/** What the records say of a Fix all order d (data.fixall = the decision of its Send): the engine starts its fixer runs, never more than the owner's
 *  taps approved, and each result waits for a verdict -> { runs (oldest first), live (the one queued or running, or null), ran (those that use up
 *  an approval: no crash, no cancelled one), approved (a number), verdicts (oldest first), waiting (the ended runs with no verdict yet) }. Its runs are on
 *  lane fixall, each brief named <DIR>-<stamp>.brief.md; a queued one that was withdrawn, or `filled` (the run it became has its own record), is none. */
export function fixOrder(d, items) {
  const all = Object.values(items), byCreated = (a, b) => String(a.created).localeCompare(String(b.created));
  const on = (kind, lane, f) => all.filter(i => i.kind === kind && i.data?.lane === lane && f(i)).sort(byCreated);
  const runs = on('run', 'fixall', r => !['filled', 'withdrawn'].includes(r.state) && briefName(r).startsWith(`${d.id}-`));
  const verdicts = on('decision', 'fixall-result', v => v.data.directive === d.id), judged = new Set(verdicts.map(v => v.data.run));
  const taps = [all.find(i => i.id === d.data.fixall), ...on('decision', 'fixall', x => x.data.rest_of === d.id && x.state === 'in-force')];
  return { runs, live: runs.find(r => LIVE.includes(r.state)) ?? null, ran: runs.filter(r => r.end?.outcome !== 'crash' && r.state !== 'cancelled'),
    approved: taps.reduce((n, t) => n + (Number(t?.data?.runs) || 1), 0), verdicts, waiting: runs.filter(r => r.end && r.state !== 'cancelled' && !judged.has(r.id)) };
}
const fixerDone = f => f.ran.length >= f.approved && !f.waiting.length && !f.runs.some(r => LIVE.includes(r.state) || r.state === 'lost');   // a lost run may come back, or be started again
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
  let fixer = null;   // the items on the fixer's lanes, taken out once: every Fix all goes over them more than once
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
