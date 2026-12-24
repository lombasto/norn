// OVERVIEW-TRUTH (2): why a DONE deliverable is not merged, in words with a link - one rule, read by deliverablesView, so the CLI,
// the Overview, the Inbox and the drawer say the same thing. Owner report 2026-11-19: done rows read only "done / clean" with no
// reason they sat unmerged. Pure over a loadState() fold; the MERGE run's STOPPED line comes from its MERGE-NOTES (readNotes).
import { isLandingStage } from './usageguard.mjs';
import { idNum } from './nid.mjs';
import { mqWhyOf } from './mqwhy.mjs';
import { prWaits } from './dlvmerge.mjs';
import { LIVE } from './runchain.mjs';

// the STOPPED line a merge worker wrote to its notes (MERGE-NOTES.md), else the outcome's why
export const stoppedLine = text => String(text ?? '').split(/\r?\n/).map(l => l.trim()).filter(l => /\bSTOPPED\b/.test(l)).pop()?.replace(/^[#>*\-\s]+/, '').replace(/^STOPPED\s*[:\-]?\s*/, '') || null;

/**
 * row (a deliverablesView row) -> { kind, text, warn, run?, url?, position? } | null (null: not DONE, landed, parked, superseded or dropped).
 *   pr       what its PR waits for, in the lane row's words (dlvmerge.mjs prWaits), with the check Norn waits for; warn: closed (+ its question once the tick asked the
 *            owner: reopen, park or drop), checks red, or left to you by GitHub's refusal;
 *            look-pr S2: the merge queue's look skip at this tip (auto-merge off) - PR #n open: waits for the look verdict (<its why>), skip 'look'
 *   merging  merging now as RUN-n (a landing run of the lane is running)
 *   queued   merge queued as RUN-n (#k) (k = its place in the fill order), and the merge queue's skip that queued it
 *   mq       the merge queue's (or a follower's PR step's) skip at this tip, in words: not pushed, slop BLOCK, a conflict or red
 *            check and its run, busy, door work (land-push, mqwhy.mjs) - a done lane never sits with no reason
 *   stopped  merge stopped by RUN-n: <the STOPPED line of its MERGE-NOTES> (the newest landing run since the DONE ended STOPPED)
 *   build    waits for build RUN-n on the same lane (a build run of the lane is live: the DONE is not its last word yet)
 *   outside  not a Norn lane: branch made outside Norn - land it by hand, or adopt it (no LANE record, no run of Norn's made it)
 *   none     no merge queued (warn)
 * o: { items (loadState items), queue (queueorder.mjs queueOf rows: position), readNotes (file) -> text | null, mq (mqwhy.mjs loadMqWhy), merges (Norn merges an open PR itself:
 *  policy.pr.auto_merge) }
 */
// look-pr S2: a look item's PR waits for the controller's look verdict - its look skip (m) wins over the refusal (the tick took the arm back because of that hold) and over the rest
function openPr(p, m, merges, asked) {
  const n = `PR #${p.number ?? '?'}`, w = prWaits(p, merges);
  if (!p.auto && p.state !== 'closed' && m?.kind === 'look') return { kind: 'pr', skip: 'look', text: `${n} open${p.draft ? ' (draft)' : ''}: waits for the look verdict (${m.why})`, warn: false, url: p.url };
  return { kind: 'pr', text: `${n}${w.what}${p.state === 'closed' && asked ? ` (asked ${asked})` : w.who === 'norn' && p.wait ? ` (${p.wait})` : ''}`, warn: p.state === 'closed' || w.ask === 'merge' || / checks red\b/.test(w.what), url: p.url };
}
/** the newest landing run (MERGE, resolve) of these runs of one lane that ran since its work was last DONE and is over | undefined */
export const triedMerge = (runs, done_utc) => runs.filter(r => isLandingStage(r.data?.stage) && ['exited', 'lost', 'killed'].includes(r.state) && Date.parse(r.created) >= (Date.parse(done_utc ?? '') || 0))
  .sort((a, b) => idNum(b.id) - idNum(a.id))[0];
export function whyNotMerged(row, { items = {}, queue = [], readNotes = () => null, mq = {}, fill = {}, merges = true } = {}) {
  if (!row || row.state !== 'done' || row.superseded || row.dropped || row.record_state === 'parked') return null;
  if (row.pr?.url) return openPr(row.pr, mqWhyOf(mq, row), merges, row.asked);
  const all = Object.values(items), lane = row.lane;
  const runs = lane ? all.filter(r => r.kind === 'run' && r.data?.lane === lane && r.data?.kind !== 'checkin').sort((a, b) => idNum(b.id) - idNum(a.id)) : [];
  const landing = runs.filter(r => isLandingStage(r.data.stage));
  const run = landing.find(r => r.state === 'running');
  if (run) return { kind: 'merging', text: `merging now as ${run.id}`, warn: false, run: run.id };
  const q = landing.find(r => r.state === 'queued'), m = mqWhyOf(mq, row);
  if (q) { const pos = queue.find(x => x.id === q.id)?.position ?? null, w = fill[q.id]?.why; return { kind: 'queued', text: `merge queued as ${q.id}${pos ? ` (#${pos})` : ''}${w ? `, waits: ${w}` : ''}${m ? ` - ${m.why}` : ''}`, warn: false, run: q.id, position: pos }; }   // merge-slot: the fill's why (mqwhy.mjs loadFillWhy)
  const last = triedMerge(landing, row.done_utc);
  if (last?.end?.outcome === 'stopped') {
    const line = stoppedLine(last.data.notes ? readNotes(last.data.notes) : null) || last.end.why || 'no STOPPED line in its notes';
    return { kind: 'stopped', text: `merge stopped by ${last.id}: ${line}`, warn: true, run: last.id };
  }
  const build = runs.find(r => !isLandingStage(r.data.stage) && LIVE.includes(r.state));
  if (build) return { kind: 'build', text: `waits for build ${build.id} on the same lane`, warn: false, run: build.id };
  if (m) return { kind: 'mq', skip: m.kind, text: m.why, warn: m.kind !== 'busy' };
  if (!lane || (!all.some(i => i.kind === 'lane' && i.id.slice(2) === lane) && !runs.length)) return { kind: 'outside', text: 'not a Norn lane: branch made outside Norn - land it by hand, or adopt it', warn: true };
  return { kind: 'none', text: 'no merge queued', warn: true };
}
