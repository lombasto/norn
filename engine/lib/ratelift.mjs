// rate-override S1 (RM-a-106, DEC-b-200): the owner's timed lift of the usage rate hold - "dispatch past the rate cap until HH:MM". One
// record { by, at, until, why, rate, cap } in RATE-LIFT beside the machine-level PAUSED (pausemode.mjs pauseFiles: the folder above every
// project's state dir), so it binds every project as the cap does. It lifts the verdict only: status.mjs usageSection keeps the measured
// rate and says RATE_OK=1 while `until` is ahead; past it the file is ignored (the lift ends by itself) and the tick deletes it.
// Who (Q-b-100 b): the owner, the dashboard, and a controller chat that quotes the owner in its why; a check-in or a worker never (exit 3,
// as a pause refuses them). 15 to 240 min, 120 when no length is given (Q-b-99 b: the rate window, so the burst has left the count).
// A leaf: status.mjs, tick.mjs and the verb (cmd/ops.mjs `norn rate`) read it; the decision record is the verb's.
import fs from 'node:fs';
import path from 'node:path';

export const LIFT_MIN = { min: 15, max: 240, default: 120 };
export const LIFTERS = ['owner', 'dashboard', 'controller'];
export class LiftError extends Error { constructor(msg, code = 2) { super(msg); this.code = code; } }
const fwd = p => String(p).replace(/\\/g, '/');
/** the lift file of a state dir: the machine level, beside every project's state dir (one cap, one lift) */
export const liftFile = state => path.join(path.dirname(path.resolve(state)), 'RATE-LIFT');
// a file with no until time (made by hand) is no lift: the hold stays, fail closed
const parseLift = (raw, f) => { let r = null; try { r = JSON.parse(raw); } catch { /* not a lift record */ } return Number.isFinite(Date.parse(r?.until)) ? { ...r, file: fwd(f) } : null; };
/** the lift record of a state dir -> { by, at, until, why, rate, cap, file } | null, in force or not */
export function readLift(state) {
  const f = liftFile(state);
  try { return parseLift(fs.readFileSync(f, 'utf8'), f); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
/** the lift if it is in force at `now` (ms), else null */
export const liftOn = (lift, now) => (lift && Date.parse(lift.until) > now ? lift : null);
const lifter = (by, run, verb) => {
  if (run) throw new LiftError(`a call inside a run (${run}) does not ${verb} the rate hold: the owner does, or a controller chat quoting the owner`, 3);
  if (!LIFTERS.includes(by)) throw new LiftError(`a ${by || 'caller with no role'} does not ${verb} the rate hold: the owner does, or a controller chat quoting the owner`, 3);
};
/** lift the rate hold for `min` minutes (default 120) -> the record. run: the caller's META_RUN_ID (a run never lifts); rate / cap: the
 *  trailing 2 h rate and the cap at the lift, kept so the record says what was lifted */
export function setLift(state, { by, why, min, run = null, rate = null, cap = null, now = new Date() }) {
  lifter(by, run, 'lift');
  if (!String(why ?? '').trim()) throw new LiftError('--why is required: the owner\'s words (a controller chat quotes them)');
  const m = min === undefined ? LIFT_MIN.default : Number(min);
  if (!Number.isInteger(m) || m < LIFT_MIN.min || m > LIFT_MIN.max) throw new LiftError(`--min must be a whole number of minutes ${LIFT_MIN.min}-${LIFT_MIN.max} (got ${min})`);
  const f = liftFile(state), t = `${f}.${process.pid}.tmp`;
  const rec = { by, at: now.toISOString(), until: new Date(now.getTime() + m * 60000).toISOString(), why: String(why).trim().slice(0, 300),
    rate: Number.isFinite(rate) ? Math.round(rate * 100) / 100 : null, cap: Number.isFinite(cap) ? cap : null };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(t, JSON.stringify(rec) + '\n');
  fs.renameSync(t, f);
  return { ...rec, file: fwd(f) };
}
/** end the lift now -> the lift that was in force, or null (none: nothing deleted) */
export function endLift(state, { by, run = null, now = Date.now() }) {
  lifter(by, run, 'end a lift of');
  const l = liftOn(readLift(state), now);
  if (l) fs.rmSync(liftFile(state), { force: true });
  return l;
}
/** the tick's sweep: delete a lift file that is no longer in force -> the ended lift (or { file } for a file that is no lift), null = none */
export function dropEnded(state, now = Date.now()) {
  const f = liftFile(state);
  let raw; try { raw = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const l = parseLift(raw, f);
  if (liftOn(l, now)) return null;
  fs.rmSync(f, { force: true });
  return l ?? { file: fwd(f) };
}
