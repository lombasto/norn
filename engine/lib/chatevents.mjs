// controller-window E1 (PLAN 3.4, owner DEC-a-905 (1): always): the events Norn pushes into the controller chat, classed in code.
// One reader, eventsSince, feeds both the wake (chat.mjs: a wake-now event starts a turn, window or not) and the NEWS block in front of
// the next turn (what rides along). Three classes:
//   wake  - his message or pick in a question's thread; a run ending on a lane the chat holds; a red gate on a landing; urgent mail to
//           the controller. One turn starts (or the event is steered into the running one), under the hourly cap.
//   ride  - the check-ins' acts and the runs they started / stopped, runs ending on lanes the chat does not hold: in front of the next turn.
//   never - the chat's own writes (via chat:*), heartbeats (a run's alive), the owner's acts outside a question's thread (his own clicks).
// Pure but for readEvents (the logs on fs.promises). Mail other than urgent is not here: checkMailAsync delivers it in the block, once.
// controller-window H4: a reminder the chat set (norn_remind) is due -> the tick's fireDue writes its one fire event, a wake here.
import { readEventsAsync, readEvents as readLog, record, RecordError, recordsFile, fold, heldLanes, loadStateAsync, OWNER } from './records.mjs';
import { controllerMail } from './mail.mjs';

export const CLASSES = ['wake', 'ride', 'never'];
export const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n) + ' ...' : String(s));
const RUN_VERB = { start: 'started', queue: 'queued', kill: 'killed', withdraw: 'withdrew', rewire: 'rewired', landed: 'marked landed', review: 'reviewed' };
const viaChat = e => /^chat:/.test(String(e.data?.via ?? ''));
function checkinLine(e) {
  const d = e.data || {};
  const sum = e.kind === 'decision' && e.ev === 'create' ? `lane ${d.lane}: ${d.question} -> ${d.choice}`
    : e.kind === 'question' && e.ev === 'create' ? `lane ${d.lane}: ${d.title}`
    : [d.refs?.length ? `refs ${d.refs.join(',')}` : '', d.by ? `by ${d.by}` : '', d.why ?? ''].filter(Boolean).join('; ');
  return `- ${e.id} ${e.ev === 'create' ? e.kind : `${e.kind} ${e.ev}`} by check-in${e.run ? ' ' + e.run : ''}${sum ? ': ' + clip(sum, 240) : ''}`;
}
/** a record (question log) -> { cls, line, thread? } | null (never). ck = the check-in runs' ids. thread = his words in a question's
 *  thread { q, seq, text }: carried as a thread line of its own kind, the one source the verbatim guard takes for THAT question */
export function classRec(e, ck) {
  if (viaChat(e)) return null;
  if (e.kind === 'question' && OWNER.includes(e.by) && !e.data?.relayed_by) {
    if (e.ev === 'say') return { cls: 'wake', line: `- ${e.id} thread: the owner wrote (#${e.seq}): "${clip(e.data.text, 600)}"`, thread: { q: e.id, seq: e.seq, text: e.data.text } };
    if (e.ev === 'answer') return { cls: 'wake', line: `- ${e.id}: the owner answered${e.data?.choice ? ` ${e.data.choice}` : ''}${e.data?.text ? `: "${clip(e.data.text, 300)}"` : ''}` };
  }
  if (e.kind === 'reminder') return e.ev === 'fire' ? { cls: 'wake', line: `- ${e.id} reminder due at ${e.data?.at}: "${clip(e.data?.text ?? '', 600)}"` } : null;   // H4: set / cancelled: no news
  if (e.by === 'checkin' || (ck.has(e.run) && !OWNER.includes(e.by))) return { cls: 'ride', line: checkinLine(e) };
  return null;
}
// a red gate wakes always; an end wakes only on a lane the chat holds (its own work), else it rides along
function landed(e, lane, held) {
  const on = lane ? ` (lane ${lane})` : '';
  if (e.ev === 'red') return { cls: 'wake', line: `- ${e.id} a red gate on its landing${on}${e.data?.gate ? `: ${clip(e.data.gate, 200)}` : ''}` };
  const line = `- ${e.id} ended ${String(e.data?.outcome ?? '?').toUpperCase()}${on}`;
  return lane && held.has(lane) ? { cls: 'wake', line: `${line}, a lane you hold` } : { cls: 'ride', line };
}
/** a run event -> { cls, line } | null. run = the run's folded data (its lane, its kind), held = the lanes this chat holds */
export function classRun(e, { ck, run, held }) {
  const lane = run?.lane ?? e.data?.lane ?? null;
  if (viaChat(e) || e.ev === 'alive' || (e.ev === 'end' && run?.kind === 'checkin')) return null;   // a check-in's own end: its acts are the news
  if (e.ev === 'red' || e.ev === 'end') return landed(e, lane, held);
  if (!ck.has(e.run) || !RUN_VERB[e.ev] || ((e.ev === 'start' || e.ev === 'queue') && e.data?.kind === 'checkin')) return null;
  return { cls: 'ride', line: `- check-in ${e.run} ${RUN_VERB[e.ev]} ${e.id}${e.data?.lane ? ' lane ' + e.data.lane : ''}${e.data?.executor ? ' ' + e.data.executor : ''}${e.data?.why ? ': ' + clip(e.data.why, 200) : ''}` };
}
/**
 * The events since cursor { seq, runs_seq, mail } (mail: the urgent mail ids already told) -> { events [{ cls, line, thread?, at }], cursor }.
 * l: { recs, runs (the question and run logs' events), mail (controllerMail rows), held (Set of lane names the chat holds; default:
 * the chat's holds in recs) }. No cursor = the chat's first look: nothing is news (norn_boot carries the state), the cursor starts here.
 */
export function eventsSince(cursor, { recs, runs, mail = [], held = null }) {
  const urgent = mail.filter(m => m.urgent).map(m => m.id);
  const now = { seq: recs.reduce((m, e) => Math.max(m, e.seq), 0), runs_seq: runs.reduce((m, e) => Math.max(m, e.seq), 0), mail: urgent };
  if (!cursor) return { events: [], cursor: now };
  const items = fold(runs).items, ck = new Set(Object.values(items).filter(r => r.data.kind === 'checkin').map(r => r.id));
  const hs = held ?? new Set(heldLanes(fold(recs).items).filter(h => h.holder === 'chat').map(h => h.lane));
  const events = [], told = new Set(cursor.mail ?? []);
  for (const e of recs) if (e.seq > cursor.seq) { const c = classRec(e, ck); if (c) events.push({ ...c, at: e.ts }); }
  for (const e of runs) if (e.seq > cursor.runs_seq) { const c = classRun(e, { ck, run: items[e.id]?.data, held: hs }); if (c) events.push({ ...c, at: e.ts }); }
  for (const m of mail) if (m.urgent && !told.has(m.id)) events.push({ cls: 'wake', line: `- ${m.id} URGENT mail from ${m.from}: ${clip(m.subject, 200)}`, at: null });
  return { events, cursor: now };
}
/** eventsSince over the project's logs (fs.promises), the chat's holds and the controller's open mail */
export async function readEvents(state, cursor) {
  const [recs, runs, st] = await Promise.all([readEventsAsync(recordsFile(state, 'question')), readEventsAsync(recordsFile(state, 'run')), loadStateAsync(state).catch(() => null)]);
  let mail = [];
  try { mail = controllerMail(state); } catch { /* no mail log yet */ }
  const held = new Set(heldLanes(st?.items ?? {}).filter(h => h.holder === 'chat').map(h => h.lane));
  return eventsSince(cursor, { recs, runs, mail, held });
}

// ---------- controller-window H4: the reminder (PLAN sec. 1 "waited: 235 sleep loops and background jobs" - a promise kept in a head) ----------
export const REMIND_MAX_D = 30;   // a promise further out than a month is a plan, not a reminder: a question or a roadmap item holds it
const isoS = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
/** { at: 'YYYY-MM-DDTHH:MM[:SS]Z' | in: '90m', '6h', '1h30m', '2d' } -> the due time (ISO UTC, seconds) | throws Error with the rule.
 *  UTC only (a bare local time would be read in the server's zone, not the owner's); in the future, at most REMIND_MAX_D days out */
export function remindAt(a, now = Date.now()) {
  if ((a.at === undefined) === (a.in === undefined)) throw new Error('a reminder needs one of at (UTC, YYYY-MM-DDTHH:MMZ) or in (90m, 6h, 1h30m, 2d)');
  let ms;
  if (a.in !== undefined) {
    const m = /^\s*(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?\s*$/i.exec(String(a.in));
    if (!m || !(m[1] || m[2] || m[3])) throw new Error(`in: ${JSON.stringify(a.in)} is not a length (90m, 6h, 1h30m, 2d)`);
    ms = Math.floor(now / 1000) * 1000 + ((+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 60000;
  } else {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$/.test(String(a.at))) throw new Error(`at: ${JSON.stringify(a.at)} is not a UTC time YYYY-MM-DDTHH:MMZ`);
    ms = Date.parse(a.at);
    if (!Number.isFinite(ms)) throw new Error(`at: ${a.at} is no such time`);
  }
  if (ms <= now) throw new Error(`${isoS(ms)} is not in the future (now ${isoS(now)})`);
  if (ms - now > REMIND_MAX_D * 86400e3) throw new Error(`${isoS(ms)} is more than ${REMIND_MAX_D} days out: record it as a question or a roadmap item`);
  return isoS(ms);
}
/** the open reminders of this home's log (folded items), the soonest first */
export const openReminders = items => Object.values(items).filter(i => i.kind === 'reminder' && i.state === 'open').sort((a, b) => Date.parse(a.data.at) - Date.parse(b.data.at));
/** the tick's step: every open reminder due by now gets its one fire event (by tick; its at and text, so the wake line needs no fold).
 *  open -> fired under the records lock: a second tick, or a cancel that came first, is refused and skipped. -> the ids fired */
export function fireDue(state, { now = Date.now() } = {}) {
  const fired = [];
  for (const r of openReminders(fold(readLog(recordsFile(state, 'reminder'))).items)) {
    if (Date.parse(r.data.at) > now) break;
    try { record(state, { kind: 'reminder', ev: 'fire', id: r.id, by: 'tick', data: { at: r.data.at, text: r.data.text } }); fired.push(r.id); }
    catch (e) { if (!(e instanceof RecordError)) throw e; }
  }
  return fired;
}
