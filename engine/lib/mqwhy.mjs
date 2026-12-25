// land-push (owner 2026-11-21, P0): why the merge queue passed a DONE lane branch by, in words - ui-shell, dwarf-names and ui-runs-lanes
// sat DONE on home b with "not pushed" only in the mergeq command output and nothing on their Lanes rows. One store per state dir,
// <state>/mq/why.json { branch: { tip, kind, why, by, at } }, written by the step that skipped the branch: the merge leader's queue pass
// (mergeq.mjs: the update, the landing) and a follower's PR step (mergeland.mjs followerPrs: its refusals). Read by
// dlvwhy.mjs whyNotMerged - the deliverable's why_not, the words its Deliverables row says - and by the lane's line (lanestate.mjs skipOf).
// On the row an entry counts only at the tip it was written for (mqWhyOf): a moved branch reads nothing until the next pass judges it again. The
// lane's line knows no tip: there it counts until the lane's next record, so after a commit made by hand it stands until that pass (one tick).
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './atomic.mjs';
import { readJsonS } from './fsnap.mjs';

export const mqWhyFile = state => path.join(state, 'mq', 'why.json');
export const loadMqWhy = state => readJsonS(mqWhyFile(state)) ?? {};

/** note what one pass found: edits { branch: { tip, kind, why } | null (judged, nothing holds it) }; branches not named keep their entry.
 *  kind: unpushed | slop | conflict | gate | busy | door | held | failed | no-check (no check for the repo) | not-done (no DONE run's commits)
 *  | refused (the controller refused its done tip) | review (policy.merge.review = controller: no accept at its done tip yet)
 *  | dropped (its tip still holds a dropped deliverable's done tip on its branch: deliverables.mjs droppedIn)
 *  | look (a look item's row without a pass verdict newer than its work commit: look.mjs rowLookHold; its open PR waits for the verdict)
 *  | after (it lands after DONE work its tip conflicts with: deliverables.mjs afterHold) (the words are `why`) */
export function noteMqWhy(state, edits, { by = 'mergeq', now = Date.now() } = {}) {
  const keys = Object.keys(edits || {});
  if (!state || !keys.length) return;
  const cur = loadMqWhy(state), at = new Date(now).toISOString();
  for (const b of keys) { if (edits[b]) cur[b] = { tip: edits[b].tip ?? null, kind: edits[b].kind, why: edits[b].why, by, at }; else delete cur[b]; }
  try { atomicWrite(mqWhyFile(state), JSON.stringify(cur, null, 1), { dir: true }); } catch { /* the next pass writes it */ }
}
/** who pushes a branch GitHub does not hold: the path to main (lanepaths.mjs) at the next tick, unless something holds it - uncommitted files, a hold, a branch
 *  deleted on GitHub, a push that was refused. The lane's line says which */
export const WHO_PUSHES = 'the tick\'s path to main pushes it, or the lane\'s line says why not';
/** the words of a done tip GitHub does not hold (kind unpushed) */
export const unpushedWhy = tip => `not pushed at ${String(tip || '').slice(0, 7)}: ${WHO_PUSHES}`;
/** the skip of a deliverables row (branch + tip) | null */
export const mqWhyOf = (map, row) => { const e = row?.branch ? map?.[row.branch] : null; return e && (!e.tip || !row.tip || e.tip === row.tip) ? e : null; };

// merge-slot (owner 11-21: "things getting done but not merged"): why a QUEUED landing run (MERGE / resolve) has not started, in the
// fill's own words - <state>/mq/fill.json { RUN-n: { why, at } }, rewritten whole by every fill pass (fill.mjs fillQueue) from its dry walk
// (a run that started or left the queue drops out). whyNotMerged adds it to "merge queued as RUN-n", so the Lanes "to land" row says why.
const fillWhyFile = state => path.join(state, 'mq', 'fill.json');
export const loadFillWhy = state => { try { return JSON.parse(fs.readFileSync(fillWhyFile(state), 'utf8')); } catch { return {}; } };
/** rows: the fill walk's rows (runs.mjs readiness); isLanding: stage -> bool */
export function noteFillWhy(state, rows, isLanding, { now = Date.now() } = {}) {
  const at = new Date(now).toISOString(), cur = Object.fromEntries(rows.filter(r => isLanding(r.stage) && !r.ready && r.terms.length).map(r => [r.id, { why: r.terms.join('; '), at }]));
  try { atomicWrite(fillWhyFile(state), JSON.stringify(cur, null, 1), { dir: true }); } catch { /* the next pass writes it */ }
}
