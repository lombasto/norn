// The weekly growth limit (policy.slop.growth_per_week; 0 = none, the default). A list of findings never kept a codebase small: Norn's
// own main gained up to 20,000 lines of code a week while the list grew beside it. A number that new work must fit in does: the code main
// gained in the last 7 calendar days (today and the six before), added lines minus deleted ones. Code only (classes.mjs): tests, docs,
// config, generated, vendored and fixture files do not count.
// The tick counts it (daily.mjs tickGrowth) when main's tip or the day has changed: one git log, 1 to 2 s. The queue walk and a direct
// start only read the file (runs.mjs growthGate), so this module loads nothing of the slop check. No reading = nothing is held.
// Over the limit a run that would add new code waits. A repair and a removal start: the brief says so (ready.mjs, `Fix:` / `Chop:`).
// Removing code makes room, and so does time.
import path from 'node:path';
import { writeJson } from '../atomic.mjs';
import { readText } from '../fsnap.mjs';
import { slopOn } from '../policy.mjs';
import { parseReady } from '../ready.mjs';
import { workClass } from '../workclass.mjs';
import { classOf } from './classes.mjs';

export const growthFile = state => path.join(state, 'slop', 'growth.json');
/** the last reading { tip, day, since, net, landings: [{ sha, day, subject, net }] } (loc.mjs weekGrowth) | null */
export function readGrowth(state) { try { return JSON.parse(readText(growthFile(state)) ?? 'null'); } catch { return null; /* no JSON: nothing is held, and the next tick writes it whole */ } }
export const writeGrowth = (state, g) => writeJson(growthFile(state), g);
/** the limit in force: 0 = none (not set, or SloppaChoppa off for the project) */
export const growthLimit = pol => (slopOn(pol) ? Math.max(0, Number(pol?.slop?.growth_per_week) || 0) : 0);

const num = n => n.toLocaleString('en-US');
/** "+2,081 lines of code on main in 7 d, limit 3,000": the one form of the number (the tick's log, norn slop loc, a held run's term) */
export const growthWords = (g, limit) => `${g.net > 0 ? '+' : ''}${num(g.net)} lines of code on main in 7 d${limit ? `, limit ${num(limit)}` : ''}`;

// a Scope entry can hold code: neither it nor what lies under it is of another class ("tests" is a folder of tests, "engine" one of code)
const holdsCode = s => [s, `${s}/x`].every(p => classOf(p) === 'code');
/** launch spec o would add new code: an implementation run whose brief declares neither a repair nor a removal, and whose Scope (none
 *  written: the whole repo) can hold code */
export function growsCode(o, pol = {}) {
  if (!/implementation$/.test(workClass(o, pol).class)) return false;
  let text = null;
  try { text = readText(o.brief ?? ''); } catch { /* held by another program for a moment: read again at the next walk */ }
  const b = parseReady(text);
  return !b.fix && !b.chop && !/^none$/i.test(b.scope[0] ?? '') && (!b.scope.length || b.scope.some(holdsCode));
}
/** why the growth limit holds launch spec o under the live policy pol, g = the reading | null: it may start */
export function growthRefusal(g, o, pol) {
  const limit = growthLimit(pol);
  return limit && g?.net > limit && growsCode(o, pol) ? `growth: ${growthWords(g, limit)} (a repair or a removal starts: its brief says Fix: or Chop:)` : null;
}
