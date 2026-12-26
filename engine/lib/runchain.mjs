// run-chain S1: THE list of fields by which a run continues another, and the backward walk over it. The queue's walk (after.mjs), the
// mailbox (records.mjs) and the estimates' families (plan.mjs) each kept their own list and read different fields (the mailbox only the
// first it found, no replaces, no parent): MAIL-b-348's decision went to a queued resume whose filling run named it as from_queue beside
// resume_of, the mailbox took resume_of, and three sessions never saw it. A leaf: it imports nothing of engine/lib (records.mjs imports it).
// LIVE is the one list of the live states of a run (14 modules kept their own and some twenty places spelled it out). A reader that counts a
// lost run too, as it may come back (`alive`) or be relaunched, says so at its own list: records.mjs OPEN, runs.mjs, pagechips.mjs, orders.mjs.
// The writer of each field is runs.mjs runTail; its launch options (runs.mjs CONTINUES, the duplicate check) are fromQueue, resumeOf, ...
//   from_queue  the queue entry a started run fills (fill pass)        resume_of    the run a resume continues (handoff, lost, nudge)
//   requeue_of  the run a limit / crash re-queue carries on            fallback_of  the run a model fallback carries on
//   replaces    the queue entry a norn requeue replaces                parent       a hand resume's run - or the run that started a helper
export const CONTINUES = ['from_queue', 'resume_of', 'requeue_of', 'fallback_of', 'replaces', 'parent'];
export const LIVE = ['queued', 'running'];
// A run ends with the LAST of these events, never the first: the sweep records `lost` for a run whose own end may still come (start > lost >
// end). Some twenty modules each kept this reading; those that took the first one, or `end` alone, printed "outcome=undefined" for such a
// run, left it out of the digest and let a killed run's minutes grow with the clock (22 December: 46 runs of two projects).
const ENDS = ['end', 'lost', 'kill'];
/** the event that ended run r | null: it runs (also again: `alive` after `lost`, a late beat came back), or never ran */
export const endEv = r => { const h = r?.history?.findLast(x => ENDS.includes(x.ev) || x.ev === 'alive'); return h && h.ev !== 'alive' ? h : null; };
/** its time as the log has it | null */
export const endAt = r => endEv(r)?.ts ?? null;
/** the same in ms | NaN */
export const endMs = r => Date.parse(endAt(r) ?? '');
/** when run r stopped: endEv, but for an end the sweep wrote. That one closes a run recorded lost seconds to a week before, so the loss is when it
 * stopped (RUN-b-1438: lost 17:43Z, the sweep's crash end 18:06Z); a lost run whose own end came later ended then (RUN-b-1471). For the time only:
 * what the end says (outcome, why) is endEv's */
export const runEnd = r => (r?.end?.outcome_source === 'sweep' ? r.history?.findLast(h => h.ev === 'lost') : null) ?? endEv(r);
/** the same in ms | NaN: how long a run ran, wherever that is told */
export const runEndMs = r => Date.parse(runEnd(r)?.ts ?? '');
/** the event that stopped run r from outside, with who, why and the intent it carries (stopintent.mjs stopIntent): its kill, or Norn's own `lost`, the one with no cause. null: it ended
 * by itself, or died: the sweep found it gone and wrote its cause, an early one only its supervisor's pid (RUN-b-33: heartbeat 878 s old). One rule for the lane's line, the Runs row,
 * the digest and the Roadmap: "killed" read as work discarded (RM-a-134) */
export const stopOf = r => { const of = ev => r.history?.findLast(h => h.ev === ev) ?? null, lost = r.state === 'lost' || r.end?.outcome_source === 'sweep' ? of('lost') : null;
  return r.state === 'killed' ? of('kill') : lost?.data?.why && !lost.data.cause && !lost.data.supervisor_pid ? lost : null; };
// parent has two meanings: a helper / check-in names the run that started it (its work, not a continuation); a run beside a parent that
// is still live is its child (it may mail it, records.mjs mailGuard), not its resume
const helperish = r => r?.data?.role === 'helper' || r?.data?.kind === 'checkin';
/** namedBy(r, live(id) -> bool) -> the ids r continues by its record, each once, never itself: parent not from a helper / check-in, nor while live(parent) */
export function namedBy(r, live = () => false) {
  const d = r?.data || {};
  return [...new Set(CONTINUES.filter(k => k !== 'parent' || !(helperish(r) || live(d.parent))).map(k => d[k]).filter(p => p && p !== r.id))];
}
/** before(runs { RUN-n: run }, id) -> [id, every run it continues through every field, to the end] - each once, records only; [] for no record */
export function before(runs, id) {
  const out = [], seen = new Set(), todo = [id], live = p => LIVE.includes(runs[p]?.state);
  while (todo.length) { const x = todo.shift(); if (seen.has(x) || !runs[x]) continue; seen.add(x); out.push(x); todo.push(...namedBy(runs[x], live)); }
  return out;
}
