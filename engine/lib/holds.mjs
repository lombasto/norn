// GAP-1: a blocked Norn says so. The usage guard once held every queued run and merge for ~20 h ("usage: weekly unknown") and said
// it only as one STATUS digest line. Now: when EVERY queued run of a project (or every queued run on the Claude account) waits on the
// same term that no run can clear (runs.mjs walkQueue: a usage term of usageguard.mjs / billing.mjs, a pause that holds starts -
// `PAUSED <mode> (<file>)`, pausemode.mjs: Hold the queue / Pause everything; Pause check-ins holds nothing - or the weekly growth limit) for
// policy.holds.notice_min (default 60) minutes, the project gets ONE needs-you item (dashboard Inbox), ONE digest row (the check-in
// reports it) and ONE owner notice per episode (tick -> norn notify, class alert). Level-triggered like the digest: <state>/hold.json
// keeps only the episode (term, since, notified); the tick deletes it once the walk no longer holds, and the item and the row leave.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './atomic.mjs';
import { isMergeStage } from './usageguard.mjs';
import { queueSpecPath, liveBudget } from './runs.mjs';
import { waitWords, hhmm } from './waitwords.mjs';

export const NOTICE_MIN = 60;
/** the minutes a whole hold lasts before it is surfaced: project policy.holds.notice_min (a Settings row), else NOTICE_MIN */
export const noticeMin = pol => { const n = Number(pol?.holds?.notice_min); return Number.isFinite(n) && n >= 0 ? n : NOTICE_MIN; };
// nothing a check-in or a run can clear: the usage guard (weekly / rate / API $ cap), the PAUSED files, the growth limit (slop/growth.mjs)
const isMachine = t => /^(usage: |growth: |PAUSED)/.test(t);
// one episode = one term; the growth limit's number moves with every landing, and it is the same hold
const episode = t => (t?.startsWith('growth: ') ? 'growth' : t);
const file = state => path.join(state, 'hold.json');
const rows0 = rows => (rows || []).filter(r => !r.withdraw);
// a walk row on the Claude account: runs.mjs marks it (row.account); an older row without the mark counts as one
const onAccount = r => r.account !== false;

/**
 * wholeHold(rows: the fill walk's rows, runs.readiness) -> null | { term, scope: 'all' | 'claude', runs: [ids], merges: n }.
 * PAUSED and the growth limit hold when every queued row carries them; a usage term when every queued run on the Claude account carries the same one
 * (a Codex run free to go does not clear a hold of all the Claude work, but a free Claude run - a MERGE at RATE_OK=0 - does).
 */
export function wholeHold(rows) {
  const q = rows0(rows);
  if (!q.length) return null;
  const by = new Map();
  for (const r of q) for (const t of new Set((r.terms || []).filter(isMachine))) by.set(t, [...(by.get(t) || []), r]);
  for (const [term, held] of by) {
    const scope = term.startsWith('usage: ') ? q.filter(onAccount) : q;
    if (!scope.length || held.length !== scope.length) continue;
    return { term, scope: held.length === q.length ? 'all' : 'claude', runs: held.map(r => r.id), merges: held.filter(r => isMergeStage(r.stage)).length };
  }
  return null;
}

export function readHold(state) { try { return JSON.parse(fs.readFileSync(file(state), 'utf8')); } catch { return null; } }
export async function readHoldAsync(state) { try { return JSON.parse(await fs.promises.readFile(file(state), 'utf8')); } catch { return null; } }
const write = (state, rec) => atomicWrite(file(state), JSON.stringify(rec) + '\n');

/** the tick's step after the fill: (re)write hold.json from the walk (same term = same episode, its since kept); null = no hold, file gone.
 * billing (for the words) = the budget billing key the guard saw: the live budget file of the first held run's queue spec, never a copy. */
export function trackHold(state, rows, { now = Date.now() } = {}) {
  const h = wholeHold(rows), prev = readHold(state);
  if (!h) { if (prev) { try { fs.unlinkSync(file(state)); } catch { /* gone */ } } return null; }
  const same = episode(prev?.term) === episode(h.term);
  const billing = holdBudget(state, h.runs[0])?.billing ?? null;
  const rec = { ...h, since: same ? prev.since : new Date(now).toISOString(), billing, notified: same ? prev.notified ?? null : null };
  if (JSON.stringify(rec) !== JSON.stringify(prev)) write(state, rec);
  return rec;
}

/** the live budget a held run's guard read (its queue spec's budget file, never a copy) | null: no spec, or the budget unreadable */
export function holdBudget(state, run) {
  try { return liveBudget(JSON.parse(fs.readFileSync(queueSpecPath(state, run), 'utf8'))); } catch { return null; }   // no spec, or the budget file unreadable: the caller has no billing / reading words
}

const minsOf = (rec, now) => Math.max(0, Math.floor((now - Date.parse(rec.since)) / 60000));
const what = rec => `${rec.runs.length} queued ${rec.scope === 'claude' ? 'Claude ' : ''}run${rec.runs.length === 1 ? '' : 's'}${rec.merges ? ` (${rec.merges} merge${rec.merges === 1 ? '' : 's'})` : ''}`;

/** the needs-you item of a hold.json record once it is min minutes old, else null (the dashboard Inbox; the digest row) */
export function holdItem(rec, { now = Date.now(), min = NOTICE_MIN, reading = null, project = null } = {}) {
  if (!rec?.term || !rec.since || !rec.runs?.length) return null;
  const minutes = minsOf(rec, now);
  if (minutes < min) return null;
  // the card's words (waitwords.mjs): short = the Lanes sentence, reason = the title's; command / file / resume only where the fix has one
  const { code: _c, text: short, ...w } = waitWords(rec.term, { billing: rec.billing, reading });
  return { type: 'hold', id: 'hold', project, term: rec.term, scope: rec.scope, runs: rec.runs, merges: rec.merges ?? 0, since: rec.since, minutes, created: rec.since,
    title: `All ${what(rec)} held since ${hhmm(rec.since)}: ${w.reason}`, short, ...w };
}

/** the owner notice of the episode, ONCE (hold.json notified): null before min minutes or when sent; the caller sends it (norn tick) */
export function holdNoticeDue(state, { now = Date.now(), min = NOTICE_MIN, reading = null, project = null } = {}) {
  const rec = readHold(state), it = holdItem(rec, { now, min, reading, project });
  if (!it || rec.notified) return null;
  write(state, { ...rec, notified: new Date(now).toISOString() });
  return { title: `Norn${project ? ' ' + project : ''}: all queued work held ${Math.round(it.minutes / 6) / 10} h - ${it.reason}`,
    body: `${it.title}. Fix: ${it.fix}.${it.clears ? ` Or it clears ${it.clears}.` : ''} Held: ${it.runs.join(', ')}.` };
}
