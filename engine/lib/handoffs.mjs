// The live hand-off state of a run chain (one home: every page reads the `handoff` field this builds, never its own guess). Pure over
// a loadState() fold; talked / wrote come from the caller. lanestate.mjs reads it for a lane's running and queued words, agents.mjs
// for a run node, the dashboard for the feed head.
// A worker at its context limit writes its result HANDOFF (`norn done`) and stops; its executor may still be finishing (a background
// command it started keeps the process alive), then the supervisor records the end and auto-resumes: a NEW run on the same lane and
// brief (data.resume_of = the run that handed off, data.resumes + 1 = its session number), which starts, then talks. Through all of
// that the old run's last message ("I stopped this run with a hand-off ...") is the newest thing on screen. Walk from any run of the
// chain to its tip (the newest run along resume.next and the queue entries between, as after.mjs follows a HANDOFF), then:
//   pending, step 'closing'  the tip is running and its own result (written since its start) says HANDOFF: the session handed off and
//                            its executor is exiting; session n+1 comes next
//   pending, step 'ending'   the tip exited HANDOFF and the supervisor has no resume verdict yet (at most waitMs after the end: a
//                            supervisor that died there never decides, and the lane then reads "handed off, no next session started")
//   pending, step 'queued'   the tip is the hand-off resume and waits in the queue (queued / claimed)
//   pending, step 'starting' the tip is the hand-off resume, running, and its session has said nothing yet (talked(id) false)
//   resumed                  the tip is the hand-off resume, running, and its session has talked: the run goes on
//   null                     anything else: no hand-off, a person paused it (it waits for norn resume), the resume was refused (the lane
//                            says why and that the controller starts the next session), or the chain ended (its tip's own state says how)
// talked(id) = the run's session produced its first model event (agents.mjs runTalked); wrote(id) = its result.json says handoff,
// written since its start. A 'closing' run whose resume is later refused (cap, pause, weekly guard) drops to null at its end.
import { endMs } from './runchain.mjs';

// the start itself takes a loaded machine minutes (norn, November to December: 13 of 149 verdicts came later than 2 min after the end, the last at 231 s)
export const HANDOFF_WAIT_MS = 10 * 60000;
export const sessionOf = r => (Number(r?.data?.resumes) || 0) + 1;
/** r exited HANDOFF and its supervisor still decides on the next session (step 'ending'): no stop, and no gate on it can be called lost (after.mjs makeEval).
 *  Measured from its end, never its last event: a review 30 min later opened the wait anew, and a dead hand-off read "in progress" again */
export const deciding = (r, now = Date.now(), waitMs = HANDOFF_WAIT_MS) => r?.state === 'exited' && r.end?.outcome === 'handoff' && !r.end.paused && !r.resume && now - endMs(r) <= waitMs;
// the causes of a lost run (lost.mjs sweepLost) whose death is certain: Norn relaunches it by itself; `stale` may be a stall, never relaunched
export const DEAD_CAUSES = ['boot', 'gone', 'no-start'];
export const LOST_RESUME_MAX_AGE_MS = 24 * 3600e3;   // an older dead run is the check-in's (its worktree has moved on)
/** a lost run the next tick relaunches, or writes down why not (relaunch.mjs relaunchLost; a check-in is the tick's own, a helper belongs to its parent):
 *  until that verdict it is no stop, nobody else moves it, and no gate on it can be called lost (after.mjs makeEval) */
export const relaunchable = (r, now = Date.now()) => r?.state === 'lost' && !r.review && DEAD_CAUSES.includes(r.lost?.cause) && !r.history.some(h => h.ev === 'resume')
  && r.data.kind !== 'checkin' && r.data.role !== 'helper' && now - endMs(r) <= LOST_RESUME_MAX_AGE_MS;
// the run r went on as: a hand-off's next session, and the run its queue entry became - filled (52 of 57 resumes of one project start under an id of
// their own, and "session n starting" was said of none of them), or queued again
const wentOn = (r, items) => items[r?.end?.outcome === 'handoff' ? r.resume?.next : { filled: r?.fill, withdrawn: r?.withdraw }[r?.state]?.next] ?? null;
const handoffResume = (r, items) => { const p = items[r?.data?.resume_of], d = r?.data || {}; let n = wentOn(p, items);
  for (const seen = new Set(); n && n.id !== r.id && !seen.has(n.id) && ['filled', 'withdrawn'].includes(n.state); n = wentOn(n, items)) seen.add(n.id);
  return p?.end?.outcome === 'handoff' && (n ? n.id : p.resume?.next ?? r.id) === r.id && !d.slop_of && !d.dod_of && !d.nudge; };
// text = the full words; short = the same for a map node / label (no room for the full line)
export const handoffWords = (h, short = false) => (!h ? null : h.phase === 'resumed' ? (short ? `resumed (session ${h.session})` : `resumed after hand-off (session ${h.session})`)
  : `${short ? 'hand-off:' : 'hand-off in progress -'} session ${h.session} ${h.step === 'closing' && !short ? 'next (the last session is closing)' : ['closing', 'ending'].includes(h.step) ? 'next' : h.step === 'queued' ? 'queued' : 'starting'}`);
/** r (a fold run) -> { phase: pending | resumed, step, session, run (the tip), from (the run that handed off), text, short } | null; see above */
export function handoffOf(r, items, { talked = () => true, wrote = () => false, now = Date.now(), waitMs = HANDOFF_WAIT_MS } = {}) {
  if (!r || r.kind !== 'run') return null;
  let tip = r;
  for (let seen = new Set([r.id]), n; (n = wentOn(tip, items)) && !seen.has(n.id); seen.add(n.id)) tip = n;
  const out = (phase, step, session, from) => { const h = { phase, step, session, run: tip.id, from }; return { ...h, text: handoffWords(h), short: handoffWords(h, true) }; };
  if (tip.state === 'running' && wrote(tip.id)) return out('pending', 'closing', sessionOf(tip) + 1, tip.id);
  if (deciding(tip, now, waitMs)) return out('pending', 'ending', sessionOf(tip) + 1, tip.id);
  if (!handoffResume(tip, items)) return null;
  const from = tip.data.resume_of;
  if (['queued', 'claimed'].includes(tip.state)) return out('pending', 'queued', sessionOf(tip), from);
  if (tip.state !== 'running') return null;
  return talked(tip.id) ? out('resumed', null, sessionOf(tip), from) : out('pending', 'starting', sessionOf(tip), from);
}
