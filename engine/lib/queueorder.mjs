// Queue order for the launcher, the fill walk, the tick and readers of the queue. The same run order breaks ties in lane histories.
import { PRIORITIES } from './records.mjs';
import { isLandingStage, isPrFix, fixesMain } from './usageguard.mjs';
import { fixFacts } from './prcache.mjs';
import { queuedSince, familyOf } from './intents.mjs';
import { idNum } from './nid.mjs';
import { runsOf } from './runrecords.mjs';

// The run stream is local: creation seq orders its bare and qualified IDs even if the clock stepped.
// For rows without history use creation time, then home and its numeric counter, never the digits in a home.
const runHome = id => id.slice(0, id.lastIndexOf('-'));
export const runOrder = (a, b) => (a.history?.[0]?.seq ?? 0) - (b.history?.[0]?.seq ?? 0)
  || (Date.parse(a.created) || 0) - (Date.parse(b.created) || 0)
  || runHome(a.id).localeCompare(runHome(b.id)) || idNum(a.id) - idNum(b.id);

// META-GTP-DAG piece 4: the fill order is priority (P0 first), then FIFO. A run with no priority ranks as P2 - the beads default
// (Gas Town `bd create`, priorities 0-4, default 2) - so a queue with no priorities keeps exactly the old FIFO order.
// MERGE-FIRST: land before start - a landing run outranks the other runs of its own priority and of one level above (a P1 MERGE
// goes before a P0 build, a P0 MERGE before everything), so finished work reaches main before new work takes the slot.
// pr-fix-first: a run of a lane whose open PR is red (usageguard.mjs isPrFix) ranks the same - it fixes work already on its way to main.
// work-order W6: a run that fixes a red main (usageguard.mjs fixesMain) has the rank MAIN_FIX_KEY, the one place it is set.
// An id tie-break reads the number after the last '-' (nid.mjs idNum: RUN-a-20 is younger than RUN-a-3).
export const DEFAULT_PRIORITY = 'P2';
const rank = r => PRIORITIES.indexOf(PRIORITIES.includes(r.data.priority) ? r.data.priority : DEFAULT_PRIORITY);
// Owner question Q-b-132 ("How far ahead does the fix go?") is not answered: this is its recommended option 1, ahead of everything - a P0
// landing run is -3, so -4 passes merges and P0 work. Option 2 (ahead of new work, behind the queued merges: a P1 landing run is -1, P0
// work 0) is -0.5; option 3 (as today: the check-in's priority) is null.
export const MAIN_FIX_KEY = -4;
const fillKey = (r, f) => (MAIN_FIX_KEY !== null && fixesMain(r.data, f) ? MAIN_FIX_KEY : 2 * rank(r) - (isLandingStage(r.data.stage) || isPrFix(r.data, f) ? 3 : 0));
/** the run ids of a home's queue in fill order (work-order W1: the order gatherIntents places queued runs by; pr-fix-first and W6: with the red PRs and main) */
export const fillOrder = state => queueOf(runsOf(state), {}, fixFacts(state)).map(q => q.id);
/** The queued runs of a fold's run items in fill order (priority, landing first, then the oldest family first), with their 1-based position in it (pure).
 * pins (crew.mjs lanePins): a pinned lane's row names the dwarf who takes it; no other queued row has a dwarf (it is picked at the start)
 * prs (prcache.mjs fixFacts): the lanes whose open PR is red, a row of one carries pr_fix { number, url }; main's red CI run, a row that
 * fixes it carries main_fix { run } (work-order W6) */
export function queueOf(runs, pins = {}, prs = null) {
  const by = Object.fromEntries(runs.map(r => [r.id, r])), since = r => queuedSince(by, r), first = r => by[familyOf(by, r)[0]];   // a re-queue keeps its family's place
  return runs.filter(r => r.kind === 'run' && r.state === 'queued').sort((a, b) => fillKey(a, prs) - fillKey(b, prs) || since(a) - since(b) || runOrder(first(a), first(b)) || runOrder(a, b))
    .map((r, i) => ({ id: r.id, pr_fix: isPrFix(r.data, prs) ? prs.red[r.data.lane] : null, main_fix: fixesMain(r.data, prs) ? { run: prs.main.run } : null, dwarf: pins[r.data.lane] ?? null, state: r.state, position: i + 1, lane: r.data.lane ?? null, stage: r.data.stage ?? null, kind: r.data.kind ?? null, role: r.data.role ?? null,
      executor: r.data.executor ?? null, model: r.data.model ?? null, not_before: r.data.not_before ?? null, requeue_of: r.data.requeue_of ?? null, queued: r.created,
      after: r.data.after ?? [], inputs: r.data.inputs ?? [], priority: r.data.priority ?? null }));
}
