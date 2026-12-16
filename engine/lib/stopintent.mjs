// Stop syntax and wording for the CLI, MCP, dashboard, lane state and Norn's own stops. runs.mjs performs the stop.
import { NID } from './nid.mjs';
import { RunError } from './runerrors.mjs';

// lane-state S4b (RM-a-134, the owner reading the runs list: "stopped ... doesnt tell us what the intent is with the lane - a permanent
// stop or a temporary pause waiting on something?"): whoever stops a run says what is meant by it, on the event that stops it - a
// kill, a withdraw, a pause, Norn's own `lost` - as data.intent, beside the free why. One of five kinds, each with its one object:
//   superseded { run }                    other work replaces it
//   paused { run | q | pr | at | hand }   until that run ends, that question is answered, that PR merges, that time, or resumed by hand
//   blocked { run | q | lane }            on that run, that question, that lane
//   withdrawn                             for good
//   discarded { ruling }                  by that decision or directive
// Norn records the intent and says it (lanestate.mjs); it does not act on the condition: nothing resumes by itself when it clears.
// A death the sweep finds (a `lost` with a cause) is nobody's stop and has none; nor has a record older than this stage.
export const STOP_INTENTS = { superseded: ['run'], paused: ['run', 'q', 'pr', 'at', 'hand'], blocked: ['run', 'q', 'lane'], withdrawn: [], discarded: ['ruling'] };
export const INTENT_USAGE = 'superseded-by RUN-n | paused-until <RUN-n | Q-n | PR #n | an ISO time | hand> | blocked-on <RUN-n | Q-n | lane NAME> | withdrawn | discarded-by <DEC-n | DIR-n>';
const isId = (p, v) => typeof v === 'string' && new RegExp(`^${NID(p)}$`).test(v), ISO_TIME = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/;
const INTENT_OBJECT = { run: v => isId('RUN', v), q: v => isId('Q', v), ruling: v => isId('(?:DEC|DIR)', v), pr: v => Number.isInteger(v) && v > 0,
  at: v => typeof v === 'string' && ISO_TIME.test(v) && !Number.isNaN(Date.parse(v)), hand: v => v === true, lane: v => typeof v === 'string' && /^[\w./-]+$/.test(v) };
const NO_INTENT = `a stop says what is meant by it - one of: ${INTENT_USAGE}`;
/** an intent as a writer hands it in -> the same, checked: one of the five kinds with exactly the one object its kind takes */
export function stopIntent(i) {
  const takes = STOP_INTENTS[i?.kind], keys = Object.keys(i ?? {}).filter(k => k !== 'kind');
  if (!takes) throw new RunError(NO_INTENT);
  if (keys.length !== Math.min(takes.length, 1) || !keys.every(k => takes.includes(k) && INTENT_OBJECT[k](i[k]))) throw new RunError(`${i.kind} ${takes.length ? `names one of ${takes.join(' | ')}` : 'names nothing'}, not ${JSON.stringify(i)} - ${NO_INTENT}`);
  return i;
}
/** the intent as typed (norn stop --intent, the dashboard's Stop, norn_stop: INTENT_USAGE) -> { kind, <its object> }, checked */
export function parseIntent(text) {
  const m = /^(superseded-by|paused-until|blocked-on|withdrawn|discarded-by)(?:\s+(\S.*))?$/.exec(String(text ?? '').trim()), v = m?.[2]?.trim(), kind = m?.[1].split('-')[0];
  if (!m) throw new RunError(NO_INTENT);
  const pr = /^(?:PR\s*)?#(\d+)$/i.exec(v ?? ''), lane = /^lane\s+(\S+)$/.exec(v ?? '');
  // an object no rule knows is kept under `what`, so that the check names it in its refusal
  const obj = v === undefined ? {} : kind === 'discarded' ? { ruling: v } : pr ? { pr: Number(pr[1]) } : lane ? { lane: lane[1] } : v === 'hand' ? { hand: true } : isId('RUN', v) ? { run: v } : isId('Q', v) ? { q: v }
    : INTENT_OBJECT.at(v) ? { at: new Date(Date.parse(v)).toISOString() } : { what: v };
  return stopIntent({ kind, ...obj });
}
const dayTime = t => `${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} ${new Date(t).toISOString().slice(11, 16)}Z`;
/** what a paused intent waits for, as what follows "until"; tag: what the reader knows of its object (" (audit)", ' "which layout?"') */
export const untilWords = (i, tag = '') => (i.hand ? 'resumed by hand' : i.at ? dayTime(i.at) : i.pr != null ? `PR #${i.pr} merges` : i.q ? `${i.q}${tag} is answered` : `${i.run}${tag} ends`);
/** an intent in words: "paused until RUN-7 (audit) ends", "blocked on lane y", "superseded by RUN-9", "withdrawn for good", "discarded by DEC-12" */
export const intentWords = (i, tag = '') => (i.kind === 'paused' ? `paused until ${untilWords(i, tag)}` : i.kind === 'blocked' ? `blocked on ${i.lane ? `lane ${i.lane}` : `${i.run ?? i.q}${tag}`}`
  : i.kind === 'superseded' ? `superseded by ${i.run}${tag}` : i.kind === 'discarded' ? `discarded by ${i.ruling}` : 'withdrawn for good');
