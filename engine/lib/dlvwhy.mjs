// OVERVIEW-TRUTH (2): why a DONE deliverable is not merged, in words with a link - one rule, read by deliverablesView, so the CLI,
// the Overview, the Inbox and the drawer say the same thing. Owner report 2026-11-19: done rows read only "done / clean" with no
// reason they sat unmerged. Pure over a loadState() fold; the MERGE run's STOPPED line comes from its MERGE-NOTES (readNotes).
import { isLandingStage } from './usageguard.mjs';
import { idNum } from './nid.mjs';
import { mqWhyOf } from './mqwhy.mjs';

const LIVE = ['running', 'queued', 'claimed'];
// the STOPPED line a merge worker wrote to its notes (MERGE-NOTES.md), else the outcome's why
export const stoppedLine = text => String(text ?? '').split(/\r?\n/).map(l => l.trim()).filter(l => /\bSTOPPED\b/.test(l)).pop()?.replace(/^[#>*\-\s]+/, '').replace(/^STOPPED\s*[:\-]?\s*/, '') || null;

/**
 * row (a deliverablesView row) -> { kind, text, warn, run?, url?, position? } | null (null: not DONE, landed, parked, superseded or dropped).
 *   pr       PR #n open, awaiting approval (a PR merge-land opened; the tick latches it merged); RM-b-69 S2: PR #n closed without a merge
 *            (warn; + its question once the tick asked the owner: reopen, park or drop); pr-ask S4 (DEC-a-706): with GitHub auto-merge on,
 *            PR #n open: merges when its checks pass (nothing waits on the owner); refused: its words and "merge it on GitHub" (warn); a draft says so;
 *            look-pr S2: the merge queue's look skip at this tip (auto-merge off) - PR #n open: waits for the look verdict (<its why>), skip 'look';
 *            look-pr S4: held by Norn with no look skip (merge.review = controller) - PR #n open: waits for <the hold's why> (else auto-merge held (<its why>))
 *   merging  merging now as RUN-n (a landing run of the lane is running)
 *   queued   merge queued as RUN-n (#k) (k = its place in the fill order), and the merge queue's skip that queued it
 *   mq       the merge queue's (or a follower's PR step's) skip at this tip, in words: not pushed, slop BLOCK, a conflict or red
 *            check and its MERGE, busy, door work (land-push, mqwhy.mjs) - a done lane never sits with no reason
 *   stopped  merge stopped by RUN-n: <the STOPPED line of its MERGE-NOTES> (the newest landing run since the DONE ended STOPPED)
 *   build    waits for build RUN-n on the same lane (a build run of the lane is live: the DONE is not its last word yet)
 *   outside  not a Norn lane: branch made outside Norn - land it by hand, or adopt it (no LANE record, no run of Norn's made it)
 *   none     no merge queued (warn)
 * o: { items (loadState items), queue (queueorder.mjs queueOf rows: position), readNotes (file) -> text | null, mq (mqwhy.mjs loadMqWhy) }
 */
// pr-ask S4 (DEC-a-706): an open PR by its GitHub auto-merge - on: GitHub merges it when its checks pass; refused: the owner merges it (warn).
// look-pr S2: a look item's PR waits for the controller's look verdict, not the owner - its look skip (m) wins over refused (the tick took
// the arm back because of that hold) and over "awaiting approval". look-pr S4: a hold with no look skip (merge.review = controller) says
// what it waits for, in the hold's own words ("waits for the controller's verdict at <tip>"; a hold that waits for no verdict, a refused
// tip's, reads as the held auto-merge it is): nothing for the owner to do
const openPr = (p, m) => { const n = `PR #${p.number ?? '?'}`, d = p.draft ? ' (draft)' : '';
  if (!p.auto && m?.kind === 'look') return { kind: 'pr', skip: 'look', text: `${n} open${d}: waits for the look verdict (${m.why})`, warn: false, url: p.url };
  if (!p.auto && p.held) return { kind: 'pr', text: `${n} open${d}: ${/^waits for /.test(p.held) ? p.held : `auto-merge held (${p.held})`}`, warn: false, url: p.url };
  return { kind: 'pr', text: p.auto ? `${n} open: merges when its checks pass` : p.refused ? `${n} open: auto-merge refused (${p.refused}) - merge it on GitHub` : `${n} open${d}, awaiting approval`, warn: !p.auto && !!p.refused, url: p.url }; };
export function whyNotMerged(row, { items = {}, queue = [], readNotes = () => null, mq = {}, fill = {} } = {}) {
  if (!row || row.state !== 'done' || row.superseded || row.dropped || row.record_state === 'parked') return null;
  if (row.pr?.url && row.pr.state === 'closed') return { kind: 'pr', text: `PR #${row.pr.number ?? '?'} closed without a merge${row.asked ? ` (asked ${row.asked})` : ''}`, warn: true, url: row.pr.url };
  if (row.pr?.url) return openPr(row.pr, mqWhyOf(mq, row));
  const all = Object.values(items), lane = row.lane;
  const runs = lane ? all.filter(r => r.kind === 'run' && r.data?.lane === lane && r.data?.kind !== 'checkin').sort((a, b) => idNum(b.id) - idNum(a.id)) : [];
  const done = Date.parse(row.done_utc ?? '') || 0;
  const landing = runs.filter(r => isLandingStage(r.data.stage));
  const run = landing.find(r => r.state === 'running');
  if (run) return { kind: 'merging', text: `merging now as ${run.id}`, warn: false, run: run.id };
  const q = landing.find(r => r.state === 'queued' || r.state === 'claimed'), m = mqWhyOf(mq, row);
  if (q) { const pos = queue.find(x => x.id === q.id)?.position ?? null, w = fill[q.id]?.why; return { kind: 'queued', text: `merge queued as ${q.id}${pos ? ` (#${pos})` : ''}${w ? `, waits: ${w}` : ''}${m ? ` - ${m.why}` : ''}`, warn: false, run: q.id, position: pos }; }   // merge-slot: the fill's why (mqwhy.mjs loadFillWhy)
  const last = landing.find(r => r.state === 'exited' && Date.parse(r.created) >= done);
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
