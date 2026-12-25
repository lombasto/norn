// META-ROADMAP S1 (DIR-11; meta-roadmap SPEC sec. 1-3): the roadmap as records. roadmap.jsonl (records.mjs KINDS.item) holds
// STRUCTURE only - themes and items, their order, horizon, note, links, planned stages, a caveat. Status is NEVER typed or stored:
// derive() computes it at read time from what an item links (runs, lanes, deliverables, git, questions), first matching rule row
// of SPEC sec. 2 wins. audit = the drift detectors D1-D5. The ROADMAP view is generated with the views' hand-edit guard.
// Project-agnostic: every project fact comes from project.json (deliverables target / receipts, root, views.roadmap).
import fs from 'node:fs';
import path from 'node:path';
import { record, readEvents, recordsFile, loadState, loadShared, homeOf, laneIdIn, laneNameIn, homeOfId, copyItems } from './records.mjs';
import { ordersInForce } from './inforce.mjs';
import { deliverablesView, deliverableConfig, lastInstall, mergeTimes, deliversOf, loadDeliverables, ruledDone } from './deliverables.mjs';
import { scanRepo, makeGit } from './dlvgit.mjs';
import { carries, landedOf, landedRuns, lastEv, revertOf } from './dlvmerge.mjs';
import { gitDirs, refSha, memo } from './gitfacts.mjs';
import { writeGuarded, writeGuardedAsync } from './views.mjs';
import { stuckOf, stuckPolicy, mergesOf, stuckWords, madeCommit, reviewsOf, reviewWords, costOf, costLine, stageKey } from './stuck.mjs';
import { POLICY_DEFAULTS } from './policy.mjs';
import { linkTip, chain } from './after.mjs';
import { readBranches, runOnMain } from './branches.mjs';
import { LIVE, runEnd, runEndMs, stopOf } from './runchain.mjs';
import { workSince } from './runcount.mjs';
import { asksOwner } from './qshown.mjs';
import { shapeWaits } from './runasks.mjs';
import { wentOnAs } from './closure.mjs';
import { openStages } from './planned.mjs';
import { classOfRun } from './workclass.mjs';
import { dayWord, localDay } from './clock.mjs';

// the `road show` line of a look item, or null (here, not in look.mjs: look reads roadmap links, so roadmap may not import look - K10)
const lookWords = n => (n.proof ? `proof: ${n.proof}; views ${(n.views || []).join(', ') || '-'}; verdict: ${n.verdict ? `${n.verdict.verdict} by ${n.verdict.by} ${n.verdict.ts} ${n.verdict.image}` : 'none'}` : null);

export class RoadmapError extends Error {}

// ---------- the structure fold (pure) ----------
/** events -> { items: { RM-n: node }, kids: { parentId | '': [ids in order] } }; node = { id, kind, title, note, horizon, stages,
 *  links, parent, caveat {text, by, ts} | null, legacy | null, state open | dropped, dropped {why, ref, by, ts} | null, by, created, updated, history,
 *  proof look | null, views [name], verdict {verdict, image, by, ts} | null (META-CATCH S2: the latest look verdict) } */
export function foldRoadmap(events, { ordered = false } = {}) {   // ordered: the events are in fold order already (foldHomes)
  const items = {}, kids = { '': [] };
  const unplace = id => { const l = kids[items[id].parent || '']; const i = l ? l.indexOf(id) : -1; if (i >= 0) l.splice(i, 1); };
  const place = (id, after) => {
    const l = kids[items[id].parent || ''] ||= [];
    const j = after === undefined ? -1 : after === null ? -2 : l.indexOf(after);
    if (j === -2) l.unshift(id); else if (j < 0) l.push(id); else l.splice(j + 1, 0, id);
  };
  for (const e of ordered ? events : [...events].sort((a, b) => a.seq - b.seq)) {
    if (e.kind !== 'item') continue;
    const d = e.data || {};
    if (e.ev === 'create') {
      items[e.id] = { id: e.id, kind: d.kind, title: d.title, note: d.note ?? '', horizon: d.horizon ?? null, stages: [...(d.stages || [])],
        links: [...(d.links || [])], parent: d.parent ?? null, caveat: null, legacy: d.legacy ?? null, state: 'open', dropped: null,
        proof: null, views: [], verdict: null, by: e.by, created: e.ts, updated: e.ts, history: [] };
      place(e.id, d.after);
    }
    const it = items[e.id];
    if (!it) continue;
    if (e.ev === 'edit') {
      for (const k of ['title', 'note', 'horizon', 'stages']) if (k in d) it[k] = d[k] ?? (k === 'stages' ? [] : k === 'note' ? '' : null);
      if ('caveat' in d) it.caveat = d.caveat ? { text: d.caveat, by: e.by, ts: e.ts } : null;
      if ('views' in d) it.views = [...(d.views || [])];
      if ('proof' in d) { it.proof = d.proof ?? null; if (!it.proof) it.views = []; }   // --proof none clears the views with it
    }
    if (e.ev === 'verdict') it.verdict = { verdict: d.verdict, image: d.image, by: e.by, ts: e.ts };
    if (e.ev === 'move') { unplace(e.id); if ('parent' in d) it.parent = d.parent ?? null; place(e.id, d.after); }
    if (e.ev === 'link') for (const x of d.links || []) { if (!it.links.includes(x)) it.links.push(x); }
    if (e.ev === 'unlink') it.links = it.links.filter(x => !(d.links || []).includes(x));
    if (e.ev === 'drop') { it.state = 'dropped'; it.dropped = { why: d.why, ref: d.ref, by: e.by, ts: e.ts }; }
    if (e.ev === 'reopen') { it.state = 'open'; it.dropped = null; }
    it.updated = e.ts;
    it.history.push({ seq: e.seq, ts: e.ts, ev: e.ev, by: e.by, data: d });
  }
  return { items, kids };
}
// RM-46 S1d: a synced dir folds the own roadmap + the copies (records.mjs foldHomes: one order on every home)
// a synced dir's fold also carries the pending item events (another home's, or this home's on another home's item: SPEC 3.7)
/** the roadmap as stored: each item's lane: links as the item's home typed them. For what compares the items of two homes (reconcile.mjs) or takes a link off (heldLinks); everyone else: loadRoadmap */
export const storedRoadmap = stateDir => (homeOf(stateDir) ? (v => ({ ...foldRoadmap(v.events, { ordered: true }), pending: v.pending }))(loadShared(stateDir, 'item')) : foldRoadmap(readEvents(recordsFile(stateDir, 'item'))));
/** the roadmap as this home reads it: a lane: link names a lane as it is named here (hereLinks), so the two compare */
export const loadRoadmap = stateDir => hereLinks(storedRoadmap(stateDir), homeOf(stateDir));
/** lane-collide S1c (SPEC 4A.1 stale): an item's caveat set by code - the tick adds the fact a stale caveat gains, norn collide undo writes the
 *  old text back; one edit event, so the item's history keeps both */
export const setCaveat = (stateDir, id, text, by) => record(stateDir, { kind: 'item', ev: 'edit', id, by, data: { caveat: text } });
/** lane-collide S2a (SPEC 4A.4 part): one link on an item set (on) or taken off by code - norn collide part links lane:B, its undo unlinks it */
export const setLink = (stateDir, id, link, on, by) => record(stateDir, { kind: 'item', ev: on ? 'link' : 'unlink', id, by, data: { links: on ? [linkForm(link, id, homeOf(stateDir))] : heldLinks(stateDir, id, link) } });
/** ROAD-LINK-FORM: a link as typed here (lane:x or lane:<this home>/x = this home's lane x, lane:b/x = b's) -> the one form stored on item id:
 *  its lanes as the item's home types them (its own bare, another home's b/x; hereLinks reads them back). No id = a new item (this home's) */
export const linkForm = (t, id, home) => (!home || !/^lane:/.test(t) ? t : 'lane:' + laneNameIn(laneIdIn(t.slice(5), home.id), id ? homeOfId(id, home.bare_home) : home.id));
/** a link stored on an item of home h, as this home reads it */
const hereLink = (t, h, home) => (/^lane:/.test(t) ? 'lane:' + laneNameIn(laneIdIn(t.slice(5), h), home.id) : t);
/** the links item id holds that read as t here, to take them off: the one form or, written before it, its twin (lane:b/x on an item of b). None held: the one form, which the record refuses */
export function heldLinks(stateDir, id, t) {
  const home = homeOf(stateDir), one = linkForm(t, id, home), here = l => (home ? hereLink(l, homeOfId(id, home.bare_home), home) : l);
  const held = (storedRoadmap(stateDir).items[id]?.links ?? []).filter(l => here(l) === here(one));
  return held.length ? held : [one];
}
/**
 * RM-46 S3: the fold as this home reads it. Another home's item names its lanes as that home types them (lane:x = its own x): here they
 * read lane:b/x, so derive() finds b's copied runs and DLVs; such a node carries home (its "on b" chip). Every item's lane links are read
 * so, this home's own too: on an own item lane:<this home>/x and lane:x are the same lane x. A pending event on an item =
 * pending [{ ev, home, ts, primary }]. A solo dir: R as is.
 */
export function hereLinks(R, home) {
  if (!home) return R;
  const items = Object.fromEntries(Object.entries(R.items).map(([id, n]) => {
    const h = homeOfId(id, home.bare_home), pd = (R.pending?.[id] || []).map(e => ({ ev: e.ev, home: e.home, ts: e.ts, primary: h }));
    const links = [...new Set((n.links || []).map(t => hereLink(t, h, home)))];   // an item may hold both forms
    const own = { ...n, ...(h === home.id ? {} : { home: h }), links };
    return [id, pd.length ? { ...own, pending: pd } : own];
  }));
  return { ...R, items };
}
/** the ordered child ids of a node (null = the root: the themes) */
export const childrenOf = (R, id) => [...(R.kids[id || ''] || [])];

// ---------- the derived status (SPEC sec. 2) ----------
const DAY = 864e5;
export const PHASE = { shipped: 'past', dropped: 'past', building: 'present', started: 'present', waiting: 'present', parked: 'present', built: 'present', merged: 'present',
  queued: 'future', planned: 'future', idea: 'future' };
export const LINK_KINDS = ['dir', 'dec', 'q', 'lane', 'run', 'dlv', 'branch', 'sha', 'doc'];
export const parseLink = t => { const i = String(t).indexOf(':'); return { kind: t.slice(0, i), id: t.slice(i + 1) }; };
export function linksOf(links = []) {
  const L = Object.fromEntries(LINK_KINDS.map(k => [k, []]));
  for (const t of links) { const { kind, id } = parseLink(t); if (L[kind]) L[kind].push(id); }
  return L;
}
const NOT_STARTED = ['queued', 'withdrawn', 'filled'];
/** when a run stopped, else when it was made. A crash the sweep closed days later stopped when it was lost: by the sweep's time it came after the run that finished the stage, and the stage read crash */
export const runTs = r => runEndMs(r) || Date.parse(r.created);
const runWord = r => r.state === 'running' ? 'live' : r.state === 'exited' ? (r.end?.outcome || 'ended') : r.state;
/** the word a reader sees of run r: one stopped from outside reads stopped, as on the Runs page ("RUN-1 was killed" stood on a run the controller had paused). The rules below read
 * runWord: such a stop says nothing of the stage */
export const shownWord = r => (r.state === 'killed' || stopOf(r) ? 'stopped' : runWord(r));
export const endWords = w => (w === 'handoff' ? 'handed off' : ['lost', 'withdrawn'].includes(w) ? `was ${w}` : `ended ${w}`);   // how a run, or a stage's last one, ended (shownWord)
const SPOKEN = ['live', 'done', 'stopped', 'handoff'];   // a run that is at it, or whose worker said how the stage stands; the others fell over, or were stopped from outside
// one time-line stretch per started run (S2 view): its start event (else created) -> its end / lost / kill event (live: open), the run word
const spanOf = r => ({ run: r.id, from: r.history?.find(x => x.ev === 'start')?.ts ?? r.created, to: r.state === 'running' ? null : runEnd(r)?.ts ?? null, state: shownWord(r) });
// stage-landed S1 (DIR-b-36): a run that ended without DONE (stopped / handoff / no-result: often only because a waiver or the push was the
// controller's) whose work then reached main LANDED - its stage reads done. The world's facts, in order: its work is on main (branches.mjs
// runOnMain: the scan's fact, W.scan, by any route, merge-credit MC1; no scan line: its end head on main, W.sha), else a deliverable of its lane
// merged after it ended (a lane carries stages one after another: an EARLIER merge says nothing of a later stage). ts = the merge
// (the head's: just after the end, its time unknown) for the stuck fold. Round 2: only a stage that BUILT something may land (built:
// one of its runs made a commit, stuck.mjs madeCommit). A run with no commit of its own ends on main when its worktree sat there, or on
// main's commit when it merged origin/main first (RUN-b-2555: base other than head, its head on main) - so the end head alone would read
// a stopped plan, a limit or a no-result done. Head other than base AND the branches scan not saying 0 own commits (W.own); no line in the
// scan = the record alone; unknown base / head = not proven. -> { after, how, ts } | null
// by: the run of the stage that built (stageEnds). With its commits on no branch any more a later merge of the lane brought another stage's work, as the Runs page reads it (dlvmerge.mjs
// answerOf) - unless it merged this very tip (a squash: git does not know the patches again). "Off main" alone denies no merge: the scan says it until it has seen that merge
const landedRun = (r, by, branches, W) => {
  const end = runTs(r), after = shownWord(r), g = W.scan(by.id), on = runOnMain(g, by, W.sha);
  if (on) return { after, how: on, ts: end + 1 };
  for (const b of branches) {
    const d = b.on_main && b.dlv ? W.dlvById[b.dlv] : null, its = d && d.lane === r.data?.lane && (g?.on_main !== 'gone' || (d.done_tip && d.done_tip === by.end?.head));
    const t = its ? [...b.merges, b.on_main_ts].filter(x => x > end).sort((x, y) => x - y)[0] : null;
    if (t) return { after, how: `${b.dlv} merged ${new Date(t).toISOString().slice(0, 16)}Z`, ts: t };
  }
  return null;
};
// the lane a run works in. A read-only helper run stores the word helper there, and no lane has that name: two finished reviews read "lane helper has no record" (23 December)
const laneOf = r => (r?.data?.role === 'helper' ? null : r?.data?.lane ?? null);
// road-match S2 (RM-b-104 read building 7/9 with all its work on main): a further round (S2b-r2, S2b-r3) is a run of its stage, not a
// stage of its own - the row is S2b, so the declared row S2b is carried; the round mark is stuck.mjs stageKey's, the one rule of both folds.
// The runs of a lane that name no stage are one row, "(run)" to a declared line (<lane>/(run)) and shown under the newest one's id: "next: (run)" named no work
const stageOf = r => stageKey(r) ?? '(run)', rowKey = r => `${laneOf(r) || ''}/${stageOf(r)}`;
// the stages (lane / stage) whose last started run ended without DONE. by = the stage's last run that built, whose work may have landed (MC1: a later run
// with no commit of its own leaves that answer standing); null: none of its runs is known to have made a commit, or the last one was lost or killed
const stageEnds = (runs, own) => { const last = new Map();
  for (const r of runs.filter(r => !NOT_STARTED.includes(r.state)).sort((a, b) => runTs(a) - runTs(b))) { const k = rowKey(r), p = last.get(k), made = madeCommit(r, own(r.id));
    last.set(k, { r, built: p?.built || made, by: made === false ? p?.by ?? null : r }); }
  return [...last.values()].filter(({ r }) => r.state !== 'running' && r.end?.outcome !== 'done').map(({ r, built, by }) => ({ r, by: built && r.state === 'exited' ? by : null })); };
// whether done run x can have gone on with the work of a run that stopped before it. A review, a run that only brings work to main and one that made no commit did not: "RUN-a-1733 went on
// and is done" named the approach review of that very stop
const builds = (x, W) => !carries(x.data?.stage) && classOfRun(x.data).class !== 'review' && madeCommit(x, W.own(x.id)) !== false;
/** a stage whose last run r ended without DONE and that is over all the same -> { after, how, ts (ms | null), dropped? } | null: its work was dropped or ruled landed (norn runs
 *  drop / landed), it is on main (landedRun), a decision counts it done at the commit it ended on (ruledDone), or another run took its place and is done (closure.mjs wentOnAs). Of a
 *  stage the item does not declare, that is also the lane's next DONE run that builds when r names no stage, and the one its review names when r left no commit. "next: C" stood on finished
 *  items for 6 to 35 days (23 December). runs: the item's, declared: the words of its declared stages */
const settledBy = (r, by, runs, branches, W, declared) => {
  const o = (how, ts = null) => ({ after: shownWord(r), how, ts });
  if (r.drop) return { ...o(r.drop.why), dropped: true };
  if (r.landed) return o(r.landed.why, Date.parse(lastEv(r, ['landed'])?.ts) || null);
  const on = by && landedRun(r, by, branches, W); if (on) return on;
  const ruling = r.end?.head && ruledDone([r], r.end.head, [...(r.review?.refs || []).map(id => W.items[id]).filter(Boolean), ...W.onRuns]); if (ruling) return o(`${ruling.id} counts it done`);
  const free = !declared.has(firstWord(stageOf(r))), later = !free || stageKey(r) ? [] : runs.filter(x => x.data?.lane === r.data?.lane && runWord(x) === 'done' && runTs(x) > runTs(r) && builds(x, W)).sort((a, b) => runTs(a) - runTs(b));
  const end = later[0] ?? chain(W.items, wentOnAs(r, W.items, free && madeCommit(r, W.own(r.id)) === false ? x => builds(x, W) : null)).at(-1);
  return end?.end?.outcome === 'done' ? o(`${end.id} went on and is done`) : null;
};
// road-match S2 (RM-b-104: S2c queued as RUN-b-2780 ran DONE as RUN-b-2784): a run: link names the queue entry, the work goes on under the
// run that filled it, re-queued it or resumed it - each linked id brings its whole chain (after.mjs, the one walk); nothing stored is rewritten
const linkedRuns = (ids, items) => new Set(ids.flatMap(id => [id, ...chain(items, items[id]).map(r => r.id)]));
const firstWord = s => String(s).trim().split(/\s+/)[0].toUpperCase();
// road-match S1 (RM-b-87 S1): a declared row may name the lane that builds it, <lane>/<stage> <words> (lane = the first word up to its
// last /, so b/x/S1 is home b's lane x). Words alone cannot: lane bg-wait's own S1 hid RM-b-87's declared S1, so the item read shipped
// while that stage was never built. -> { lane (null: any lane carries it), key (the row without its lane), word (the stage word, upper) }
export const declaredStage = row => { const t = String(row).trim(), w = t.split(/\s+/)[0], i = w.lastIndexOf('/');
  return i > 0 && i < w.length - 1 ? { lane: w.slice(0, i), key: t.slice(i + 1), word: w.slice(i + 1).toUpperCase() } : { lane: null, key: t, word: w.toUpperCase() }; };
// whether stage word w is a lettered part of the declared stage `word`: X2a, S8b1 (S10 is no part of S1), and the words that say how the parts that ran stand
const isPart = (word, w) => /\d$/.test(word) && w.startsWith(word) && /^[A-Z]\d*$/.test(w.slice(word.length));
const partWords = ps => { const did = ps.filter(s => s.state === 'done').map(s => s.key);
  return [...(did.length ? [`${did.join(', ')} done`] : []), ...ps.filter(s => s.state !== 'done').map(s => `${s.key} ${s.state === 'live' ? 'live' : endWords(s.state)}`)].join(', '); };
const stageId = (lane, key) => `${lane}/${firstWord(key)}`;   // a lane's stage as W.byStage keys it: L:<lane>/<WORD>
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : w.endsWith('h') ? 'es' : 's'}`;

/**
 * The world derive() reads, from plain parts (pure; world() fills it from the state dir, deliverables and git).
 * parts: { now (ms), items (loadState items: questions, decisions, directives, lanes, runs), dlv (deliverablesView rows),
 *   branches: { name: { exists, merged, installed, ref_date } } | fn(name) -> that | null, shas: { sha: onMain } | fn(sha) -> bool | null (unknown),
 *   own: { RUN-n: count } | fn(RUN-n) -> the branches scan's count of the run's own commits | null (not scanned: stuck.mjs madeCommit reads the record alone),
 *   scan: { RUN-n: fact } | fn(RUN-n) -> the scan's fact of the run (branches.json runs; branches.mjs runOnMain reads it) | null,
 *   docs: [paths] | fn(path) -> bool, hasInstall (the target is an install: deliverables receipts set),
 *   idle: { days (default 7), now (default 3) } (world() fills it from policy.roadmap), waits (loadState waits: the questions answered here whose home has not written it yet) }
 */
// home = the state dir's home id (RM-46 S1a): a lane link x names L:<home>/x there
export function worldOf({ now = Date.now(), items = {}, dlv = [], branches = {}, shas = {}, own = {}, scan = {}, docs = [], hasInstall = false, idle = {}, policy = {}, home = null, waits = null } = {}) {
  const fnOf = (v, miss) => typeof v === 'function' ? v : Array.isArray(v) ? (k => v.includes(k)) : (k => (k in v ? v[k] : miss));
  // OOTB-R2 N-4: a fake-executor run is a rehearsal - never evidence for the derived status (as deliverables' NOT_DELIVERING)
  const runs = Object.values(items).filter(i => i.kind === 'run' && i.data?.kind !== 'checkin' && i.data?.executor !== 'fake');
  const group = key => { const m = {}; for (const d of dlv) if (d[key]) (m[d[key]] ||= []).push(d); return m; };
  const byStage = new Map(); for (const r of runs) if (r.data?.lane) { const k = stageId(laneIdIn(r.data.lane, home), stageOf(r)); (byStage.get(k) ?? byStage.set(k, []).get(k)).push(r); }
  return { now, home, lane: n => laneIdIn(n, home), items, runs, byStage, dlv, dlvById: Object.fromEntries(dlv.map(d => [d.id, d])), dlvByBranch: group('branch'), dlvByLane: group('lane'),
    branch: fnOf(branches, null), sha: fnOf(shas, null), own: fnOf(own, null), scan: fnOf(scan, null), doc: fnOf(docs, false), hasInstall, idle: { days: 7, now: 3, ...idle }, stuck: stuckPolicy(policy),   // META-CATCH S1: policy.stuck
    asks: q => asksOwner({ waits }, q) && !shapeWaits(q, now),   // an open question the Inbox lists for the owner: "needs you" is said of nothing else
    onRuns: Object.values(items).filter(i => i.kind === 'decision' && i.data?.on_runs?.length),   // the decisions that name the runs they rule on (ruledDone)
    reviews: reviewsOf(items) };   // S3b: every item's approach reviews, one pass over the decisions
}
// whether linked lane l holds its item: it is parked, and no lane of another home that this home took over. Home a parked four lanes as it handed them over, home b ran the
// lanes of those names on and merged them, and the finished items read "needs you" for 19 days (23 December; the Lanes page's rule: lanestate.mjs wentOnHere)
const holds = (l, W) => { const lane = W.items[W.lane(l)], h = lane && homeOfId(lane.id, W.home);
  return lane?.state === 'parked' && (h === W.home || !workSince(W.runs.filter(r => r.data?.lane === laneNameIn(lane.id, h)), lastEv(lane, ['park'])?.ts)); };

// DEC-a-808: when main got a deliverable, for the stuck fold's merge of a branch on main with no time of its own (no git call: the
// row's merge, its merged PR's, else the supersede)
const mainTsOf = d => Date.parse(d.merged_at || (d.prs || []).find(p => p.merged_at)?.merged_at || d.superseded?.at || '') || null;
const supOf = d => !!d.superseded || d.record_state === 'superseded', onMainOf = d => supOf(d) || d.state === 'merged' || d.state === 'installed';
// a deliverable that is over without a landing: dropped, or parked at another home and not on main (nothing here merges it: a design prototype parked there as "never merge" held its item at "built, not merged" for 41 days)
const isOff = d => !!d.dropped || d.record_state === 'dropped' || (!!d.readonly && d.record_state === 'parked' && !onMainOf(d));

/** the runs, DLVs and branches an item's links reach (a lane brings its runs + DLVs), its settled stages (last run id -> settledBy) and its merges:
 * mergesOf + every landed stage (a merge of the episode, as a branch on main: DEC-a-808) + a done run's own delivery (S6). S3a F2: one list, read by derive and norn stuck --replay */
export function reach(node, W) {
  const L = linksOf(node.links);
  // look-pr S5 (RM-b-99: B10 queued with --item as RUN-b-2801, filled into RUN-b-2806 - the filled id is dropped below, so the stage had no
  // row): a run: link reaches every run of its chain (linkedRuns); their stage rows, their lane's merges after a done end count
  // a declared <lane>/<stage> is that lane's run of the stage, linked or not (RM-98 read "planned, no run yet" for 6 days with change-notes/D1 on main); a
  // run from before the item was written is another item's: a lane counts its stages anew for each (ci-fix/S1)
  const runIds = linkedRuns(L.run, W.items), from = Date.parse(node.created), named = new Set((node.stages || []).map(declaredStage).filter(d => d.lane)
    .flatMap(d => W.byStage.get(stageId(W.lane(d.lane), d.word)) ?? []).filter(r => !(Date.parse(r.created) < from)));
  const runs = W.runs.filter(r => (L.lane.includes(r.data?.lane) || runIds.has(r.id) || named.has(r)) && !['withdrawn', 'filled'].includes(r.state));
  const dlvs = new Set(L.dlv.map(id => W.dlvById[id]).filter(Boolean));
  for (const b of L.branch) for (const d of W.dlvByBranch[b] || []) dlvs.add(d);
  for (const l of L.lane) for (const d of W.dlvByLane[l] || []) dlvs.add(d);
  const br = new Map();
  for (const d of dlvs) {
    // RM-b-69: dropped = ended, NOT on main: the item reads as if that deliverable were not there (not shipped, not 'waits for its merge')
    if (isOff(d)) continue;
    const sup = supOf(d), onMain = onMainOf(d);   // unknown = cannot tell: not on main
    const tgtInstall = W.hasInstall && d.target !== 'main';
    br.set(d.branch, { name: d.branch, dlv: d.id, state: sup ? 'superseded' : d.state, on_main: onMain, at_target: sup || (tgtInstall ? d.state === 'installed' : onMain),
      days: d.days ?? null, ts: Date.parse(d.done_utc || '') || null, merges: d.merges.map(Date.parse), reverted: d.reverted ?? null, on_main_ts: onMain ? mainTsOf(d) : null });
  }
  for (const b of L.branch) if (!br.has(b)) {
    const g = W.branch(b);
    const state = !g ? 'gone' : g.merged ? (g.installed ? 'installed' : 'merged') : g.exists ? 'unmerged' : 'gone';
    const onMain = state === 'merged' || state === 'installed';
    br.set(b, { name: b, dlv: null, state, on_main: onMain, at_target: W.hasInstall ? state === 'installed' : onMain, days: null, ts: g?.ref_date ?? null, merges: [] });
  }
  const branches = [...br.values()], declared = new Set((node.stages || []).map(x => declaredStage(x).word));
  const settled = new Map(stageEnds(runs, W.own).map(({ r, by }) => [r.id, settledBy(r, by, runs, branches, W, declared)]).filter(x => x[1]));
  // S6 (TRIAGE-P9 N2): `norn run --item` links the RUN, not its lane, so that lane's deliverable is in no list above and its merge never
  // ended the episode. Credit a delivery of this run or its exact tip (including a squash), not a later merge of unrelated lane work.
  // An earlier generation's merge stays on its branch timeline, never as proof for the row's current DONE.
  const seen = new Set(branches.map(b => b.dlv)), byRun = new Set(), open = new Set();
  for (const r of runs.filter(r => r.state === 'exited' && r.end?.outcome === 'done' && madeCommit(r, W.own(r.id)) !== false)) {
    const end = runTs(r), g = W.scan(r.id), own = runOnMain(g, r), mine = d => (d.done_tip && r.end.head ? d.done_tip === r.end.head : d.run === r.id);
    const all = W.dlvByLane[r.data?.lane] || [], lane = all.filter(d => !isOff(d)), rows = lane.filter(mine);
    const delivered = rows.filter(onMainOf);
    // an earlier stage's tip has no row of its own once the branch moved on: its branch's deliverable stands for it until that merges, and that merge is its own then (a scan line
    // is gone after 30 days: 45 shipped items of two projects read 'building' or 'built' by such a tip, and one was called stuck without a merge five weeks after it, 22 December)
    const its = r.end.head ? lane.filter(d => d.done_tip && d.branch === r.end.branch) : [], after = d => d.merges.map(Date.parse).filter(x => x > end);
    const t = delivered.filter(d => !seen.has(d.id)).map(d => Date.parse(d.merged_at || d.merges.at(-1) || d.superseded?.at))
      .concat(own ? [end + 1] : [], g?.on_main === 'no' ? [] : its.filter(d => !seen.has(d.id)).flatMap(after)).filter(x => x > end).sort((a, b) => a - b)[0];
    if (t) byRun.add(t);
    const pending = rows.length || (g?.on_main === 'no' && g.own > 0) || its.some(d => !onMainOf(d) && !after(d).length);
    if (delivered.length || !(rows.some(d => d.reverted) || (!own && pending))) continue;
    const cut = rows.length ? null : all.find(d => isOff(d) && mine(d));   // its own deliverable was dropped (a twin of its fix had landed): it waits for no merge
    if (cut) settled.set(r.id, { after: 'done', how: `${cut.id} ${cut.record_state}`, ts: null, dropped: true }); else open.add(r.id);
  }
  return { L, runs, branches, settled, open, merges: [...mergesOf(runs, branches, lane => !!W.dlvByLane[lane]), ...[...settled.values()].map(s => s.ts).filter(Boolean), ...byRun] };
}

/**
 * THE rule (SPEC sec. 2; first match wins) -> { row, status, phase, why, evidence, live, queued, stages, branches, progress, last, last_evidence }.
 * Row 10 covers every started run set that is not all DONE: the SPEC names the newest-ended-without-DONE case; a stage still planned
 * or an older stall is the same "started, not finished" (D4 idle flags the stall); so is every linked branch on main with a declared
 * stage no run carried (DEC-a-790), started or not - its why adds the branches on main. Row 3 is what holds an item: a question of yours
 * holds it whatever else is done, a parked lane only the work that is left (after rows 4 and 5). Rows 6 and 7 come before all three of them: a queued
 * run starts by itself, a park does not stop it. kids: its derived items (treeOf). Pure.
 */
export function derive(node, W, kids = []) {
  const { L, runs, branches, settled, open, merges } = reach(node, W), now = W.now;
  const live = runs.filter(r => r.state === 'running'), queued = runs.filter(r => r.state === 'queued'), started = runs.filter(r => r.state !== 'queued');
  const last = started.reduce((m, r) => Math.max(m, runTs(r)), 0) || null;
  const sm = new Map();
  for (const r of [...started].sort((a, b) => runTs(a) - runTs(b))) {
    const k = rowKey(r), s = sm.get(k) || { lane: laneOf(r), runs: 0 }, was = W.items[s.run]; s.runs++;
    // one that fell over and added nothing says nothing against the DONE before it (RUN-140 crashed two seconds after RUN-138 had finished the stage, on the same commit)
    if (s.state === 'done' && !SPOKEN.includes(runWord(r)) && (madeCommit(r, W.own(r.id)) === false || (r.end?.head && r.end.head === was?.end?.head))) continue;
    s.key = stageKey(r) ?? r.id; s.state = shownWord(r); s.run = r.id; s.ts = new Date(runTs(r)).toISOString(); sm.set(k, s);
  }
  const ran = [...sm.values()];
  for (const s of ran) { const o = settled.get(s.run); if (o) { s.state = o.dropped ? 'dropped' : 'done'; s.settled = o; } else if (s.state === 'done' && open.has(s.run)) s.on_main = false; }
  // a declared row is carried by a ran stage of its first word - of its own lane when it names one (W.lane: b/x = this home's x); dropped work carries none: the stage is still to do
  const declared = (node.stages || []).map(declaredStage), wordOf = s => firstWord(stageOf(W.items[s.run])), counts = (d, s) => s.state !== 'dropped' && (!d.lane || (!!s.lane && W.lane(s.lane) === W.lane(d.lane)));
  // one that ran in lettered parts only (X2a, X2c of X2; a part the item declares is a stage of its own) names them and stays open: no record says which part is the last. Every part so far
  // was done 24 times in six weeks with one still to come, up to 126 h later, and the parts as the stage's end would have shipped the whole item six times
  const planned = declared.filter(d => !ran.some(s => counts(d, s) && wordOf(s) === d.word)).map(d => {
    const ps = ran.filter(s => counts(d, s) && isPart(d.word, wordOf(s)) && !declared.some(x => x.word === wordOf(s)));
    return { key: d.key, lane: d.lane, runs: ps.reduce((n, s) => n + s.runs, 0), state: 'planned', ...(ps.length ? { parts: partWords(ps) } : {}) };
  });
  // the newest stage whose worker said how it stands: stopped or handed off with nothing merged since, the item is not finished either. A stop with no start on record says nothing once its commit is on main
  const said = ran.filter(s => s.settled || SPOKEN.includes(runWord(W.items[s.run]))).reduce((a, s) => (a && Date.parse(a.ts) >= Date.parse(s.ts) ? a : s), null), by = said && W.items[said.run];
  const halted = ['stopped', 'handoff'].includes(said?.state) && !carries(by.data.stage) && ![...merges, ...branches.map(b => b.on_main_ts)].some(t => t > Date.parse(said.ts)) && !(madeCommit(by, W.own(by.id)) === null && W.sha(by.end?.head) === true);
  // done and left are of the item's own stages: a merge, a resolve and a fix of a red check only brought them to main (landedRuns, as the lane rule), unless its list names one: the count had
  // it before it ran. RM-22 read "3/5 stages DONE" with 2 of 4 done
  const stages = [...ran, ...planned], finished = !planned.length && !halted && !ran.some(s => s.on_main === false), listed = s => !s.run || declared.some(d => counts(d, s) && d.word === wordOf(s));
  const own = landedRuns(stages, s => (listed(s) ? null : W.items[s.run].data.stage)), done = own.filter(s => s.state === 'done'), left = own.filter(s => !['done', 'dropped'].includes(s.state));
  const B = branches.filter(b => b.state !== 'gone'), onMain = B.length > 0 && B.every(b => b.on_main);
  // a superseded deliverable ends its item's wait, but its own branch need not be on main: the work landed another way. Most of them did land, and count as on main
  const sup = B.filter(b => b.state === 'superseded' && W.dlvById[b.dlv]?.superseded?.left).length, on = B.length - sup, onWords = (where = '') => [on ? `${plural(on, 'branch')} on main${where}` : null, sup ? `${on ? sup : plural(sup, 'branch')} superseded` : null].filter(Boolean).join(', ');
  const qOpen = L.q.filter(id => W.items[id]?.state === 'open'), asks = qOpen.filter(id => W.asks(W.items[id]));
  const parked = L.lane.filter(l => holds(l, W)), parkWords = parked.map(l => `${W.lane(l)} parked${W.items[W.lane(l)].park?.why ? ': ' + W.items[W.lane(l)].park.why : ''}`);
  const over = finished && done.length > 0 && !left.length && !B.length;   // row 11's shipped, with nothing behind it for a parked lane to hold
  const shaOk = L.sha.filter(s => W.sha(s) === true);
  const ago = ts => Math.round((now - ts) / DAY);
  const ids = xs => xs.map(r => r.id).join(', ');
  let row, status, why;
  if (node.state === 'dropped' || node.dropped) { row = 1; status = 'dropped'; const d = node.dropped || {}; why = `dropped${d.by ? ' by ' + d.by : ''}: ${d.why ?? ''}${d.ref ? ` (${d.ref})` : ''}`; }
  else if (live.length) { row = 2; status = 'building'; why = `${plural(live.length, 'run')} live: ${ids(live)}`; }
  else if (asks.length) { row = 3; status = 'waiting'; why = [`open ${asks.join(', ')}`, ...parkWords].join('; '); }
  // with its last stage on main and the next one queued an item read shipped, for up to 56 minutes a time (24 December)
  else if (queued.length && !started.length) { row = 6; status = 'queued'; why = `queued: ${ids(queued)}`; }
  else if (queued.length) { row = 7; status = 'building'; why = `queued: ${ids(queued)}; ${plural(started.length, 'earlier run')}`; }
  // DEC-a-790: a branch on main proves what was built, not that the declared stages are finished - a planned stage left reads started (row 10)
  else if (finished && B.length && B.every(b => b.at_target)) { row = 4; status = 'shipped'; why = onWords(W.hasInstall ? ' and installed' : ''); }
  else if (finished && onMain) { row = 5; status = 'merged'; why = onWords(', not installed'); }
  else if (parked.length && !over) { row = 3; status = 'parked'; why = parkWords.join('; '); }
  else if (B.some(b => b.dlv && (b.state === 'done' || b.state === 'unknown'))) {
    const d = B.filter(b => b.dlv && (b.state === 'done' || b.state === 'unknown')); row = 8; status = 'built';
    // road-hardening S1: a reverted DLV (merged, then reverted on main) is named as such, and so is one nobody can tell of (its branch is gone: "not on main" was a guess); the rest keep their DONE words
    const rv = d.filter(b => b.reverted), unread = d.filter(b => b.state === 'unknown'), rest = d.filter(b => !b.reverted && b.state === 'done');
    why = [...rv.map(b => `${b.dlv} reverted on main (${String(b.reverted.commit ?? '?').slice(0, 9)})`),
      ...(rest.length ? [`${rest.map(b => b.dlv).join(', ')} DONE, not on main (${Math.max(...rest.map(b => b.days || 0)).toFixed(0)} d)`] : []),
      ...(unread.length ? [`${unread.map(b => b.dlv).join(', ')}: cannot tell if merged`] : [])].join('; ');
  }
  else if (B.some(b => b.state === 'unmerged')) {
    const fresh = last && now - last < 3 * DAY; row = 9; status = fresh ? 'started' : 'built';
    why = `${B.filter(b => b.state === 'unmerged').map(b => b.name).join(', ')} not on main; ${last ? `last run ${ago(last)} d ago` : 'no run'}`;
  }
  else if ((started.length || onMain) && left.length) {
    row = 10; status = 'started';   // "building" is said of an item with a run live or queued and of nothing else: 22 items read so while nothing ran (23 December)
    const newest = [...started].sort((a, b) => runTs(b) - runTs(a))[0], next = openStages({ stages })[0];
    why = left.some(s => s.run && s.run === newest.id) ? `${newest.id} ${endWords(shownWord(newest))} ${ago(runTs(newest))} d ago`
      : `${[started.length ? `${done.length}/${done.length + left.length} stages DONE` : null, onMain ? onWords() : null].filter(Boolean).join(', ')}; ${next ? `next: ${next.key}${next.parts ? ` (${next.parts})` : ''}` : left.map(s => `${s.key} ${endWords(s.state)}`).join(', ')}`;
  }
  else if (done.length) {   // MC2: a stage DONE whose work is known not on main (reach's open) is built, every such run named
    const op = stages.filter(s => s.on_main === false); row = 11; status = W.hasInstall || op.length ? 'built' : 'shipped';
    why = `all ${plural(done.length, 'stage')} DONE${op.length ? `; ${op.map(s => `${s.run}${s.lane ? ` (${s.lane})` : ''}`).join(', ')} not on main` : ', no branch linked'}`;
  }
  else if (shaOk.length) { row = 12; status = 'shipped'; why = `${shaOk.join(', ')} on main`; }
  else if (node.horizon || (node.stages || []).length || L.doc.length) {
    row = 13; status = 'planned'; why = L.doc.length ? `spec: ${L.doc[0]}` : `${node.horizon ? `horizon ${node.horizon}` : 'stages planned'}, ${started.length ? 'what ran was dropped' : 'no run yet'}`;
  }
  else { row = 14; status = 'idea'; why = started.length ? 'what ran was dropped' : 'no spec, no run, no branch'; }
  // what is filed under an item need not be the whole of it, so it ends no item: of two such parents on 23 December one was finished, the other the owner had just kept as an idea
  if (row > 12 && kids.length && kids.every(k => k.phase === 'past')) why += `; under it: ${['shipped', 'dropped'].map(s => [kids.filter(k => k.status === s).length, s]).filter(x => x[0]).map(x => x.join(' ')).join(', ')}`;
  const evidence = !!(row === 1 || live.length || queued.length || B.length || started.length || shaOk.length || qOpen.length || parked.length);
  const lastEvidence = Math.max(last || 0, ...B.map(b => b.ts || 0)) || null;
  const spans = started.map(spanOf).sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
  // META-CATCH S1: the stuck fold (runs / days / stopped in a row since the last merge; stuck.mjs) over reach's merges; a past item never flags
  const stuck = stuckOf(runs, merges, W.stuck || stuckPolicy(), now, { past: PHASE[status] === 'past', own: W.own });
  return { row, status, phase: PHASE[status], why, evidence, live: live.map(r => r.id), queued: queued.map(r => r.id), stages, branches, spans, first: spans[0]?.from ?? null,
    progress: { done: done.length + B.filter(b => b.at_target).length, total: done.length + left.length + B.length },
    last: last ? new Date(last).toISOString() : null, last_evidence: lastEvidence ? new Date(lastEvidence).toISOString() : null, stuck, reviews: W.reviews[node.id] || [],
    cost: costOf(runs) };   // S4a (RM-37): what the item's ended runs cost; stuck.cost = its episode's rounds
}

// ---------- drift: the detectors D1-D5 (SPEC sec. 2) ----------
// the legacy ladder words (a migrated row's typed status) -> the derived status they claim
export const LEGACY_WORDS = { "REQUESTED": 'idea', "SPEC'D": 'planned', "BUILDING": 'building', "BUILT NOT WIRED": 'built', "MERGED DEFAULT OFF": 'shipped',
  "SHIPPED": 'shipped', "DROPPED": 'dropped',
  // META-ADOPT A1: the generic words a hand-kept ROADMAP / TODO uses (the importer keeps them as legacy.word, a claim)
  "IN PROGRESS": 'building', "WIP": 'building', "PLANNED": 'planned', "DONE": 'shipped' };

/** D5: the links that point at nothing (a record, lane, run, DLV, branch, sha or doc that does not exist; an old ep: link too) */
export function goneLinks(links, W) {
  return (links || []).filter(t => {
    const { kind, id } = parseLink(t);
    if (['dir', 'dec', 'q', 'run'].includes(kind)) return !W.items[id];
    if (kind === 'lane') return !W.items[W.lane(id)] && !W.runs.some(r => r.data?.lane === id);
    if (kind === 'dlv') return !W.dlvById[id];
    if (kind === 'branch') { if (W.dlvByBranch[id]) return false; const g = W.branch(id); return !g || (!g.exists && !g.merged); }
    if (kind === 'sha') return W.sha(id) === null || W.sha(id) === undefined;
    if (kind === 'doc') return !W.doc(id);
    return true;
  });
}

/** D1 claimed, D2 drift, D4 idle (days) and D5 gone links of one item, given its derive() result -> { claimed, drift: [], idle, gone: [] } */
export function detect(node, d, W) {
  const word = node.legacy?.word ? String(node.legacy.word).trim().toUpperCase() : null;
  const claimed = d.evidence || !(word || node.caveat) ? null : `claimed: ${word ?? node.caveat.text}`;
  const drift = [];
  if (d.evidence && word && LEGACY_WORDS[word] && LEGACY_WORDS[word] !== (d.status === 'started' ? 'building' : d.status)) drift.push(`legacy says ${word}; records say ${d.status} (${d.why})`);
  if (d.evidence && node.caveat && d.last_evidence && Date.parse(node.caveat.ts) < Date.parse(d.last_evidence))
    drift.push(`caveat "${node.caveat.text}" is older than the newest evidence (${localDay(d.last_evidence)})`);
  let idle = null;
  if (d.phase === 'present' && !d.live.length && !d.queued.length && d.last_evidence) {
    const days = (W.now - Date.parse(d.last_evidence)) / DAY, max = node.horizon === 'now' ? W.idle.now : W.idle.days;
    if (days > max) idle = Math.round(days);
  }
  return { claimed, drift, idle, gone: goneLinks(node.links, W) };
}

/** D3: this home's live / recent (3 d) / queued lanes, DONE-not-merged DLVs and orders in force that no item (open or dropped) links. Another home's are that home's to place, by its own
 *  check-in: the page counted four queue entries of a paused home as "1 run in 3 d" (none had started) and said 5 where the digest, which reads this home's records, said 1 */
export function unplacedOf(nodes, W) {
  const L = linksOf(nodes.flatMap(n => n.links || []));
  const runIds = linkedRuns(L.run, W.items);
  const lanes = new Set(L.lane);
  for (const r of W.runs) if (runIds.has(r.id) && laneOf(r)) lanes.add(laneOf(r));
  const dlvs = new Set(L.dlv), brs = new Set(L.branch);
  const out = [], byLane = {};
  for (const r of W.runs) {
    if (r.home || r.data?.parent || !laneOf(r) || ['withdrawn', 'filled'].includes(r.state)) continue;   // a child run is its parent's work
    if (LIVE.includes(r.state) || W.now - runTs(r) < 3 * DAY) (byLane[r.data.lane] ||= []).push(r);
  }
  for (const [l, rs] of Object.entries(byLane)) if (!lanes.has(l)) {
    const q = rs.filter(r => r.state === 'queued'), n = rs.length - q.length;
    out.push({ kind: 'lane', id: W.lane(l), why: [...(n ? [`${plural(n, 'run')} in 3 d${rs.some(r => r.state === 'running') ? ', live now' : ''}`] : []),
      ...(q.length ? [`queued since ${dayWord(Math.min(...q.map(r => Date.parse(r.created))))}`] : [])].join('; ') });
  }
  for (const d of W.dlv) if (!d.readonly && (d.state === 'done' || d.state === 'unknown') && !supOf(d) && !isOff(d) && !dlvs.has(d.id) && !brs.has(d.branch) && !(d.lane && lanes.has(d.lane)))
    out.push({ kind: 'dlv', id: d.id, why: d.state === 'unknown' ? `${d.branch}: cannot tell if merged` : `${d.branch} DONE ${Number(d.days ?? 0).toFixed(0)} d, not on main` });
  for (const i of ordersInForce(W.items, W.now)) if (!L.dir.includes(i.id))
    out.push({ kind: 'dir', id: i.id, why: String(i.data?.text ?? '').replace(/\s+/g, ' ').slice(0, 90) });
  return out;
}

// ---------- the world from a state dir + project.json (IO) ----------
/** the install is the target only when the project names install receipts (SPEC sec. 2 "Target"); else main */
export const hasInstallTarget = project => deliverableConfig(project || {}).target === 'install';

/** RM-46 S3 (SPEC 3.3): another home's deliverable (records.mjs copyItems) as a read-only deliverables row. Its git facts are that
 * home's: no git from here, only what its record says - LANE-TRUTH: landed by the one rule (dlvmerge.mjs landedOf: a merge that home
 * latched) = merged and at its target; superseded = ended; else done (the Inbox listed 133 of home a's merged DLVs as DONE, not merged).
 * RM-b-69: a dropped one = done and ended, not landed, with its why. road-hardening S1: a reverted one = done, with its revert. */
export const dlvCopyRow = (it, now = Date.now()) => { const l = landedOf(it), dr = it.state === 'dropped' ? lastEv(it, ['drop']) : null, su = it.state === 'superseded' ? lastEv(it, ['supersede']) : null, rv = revertOf(it), done = lastEv(it, ['done', 'create']), done_utc = done?.data?.done_utc ?? done?.ts ?? it.created; return { id: it.id, home: it.home, readonly: true, record_state: it.state,
  state: l && l.how !== 'superseded' ? 'merged' : 'done', target: 'main', at_target: !!l && !su, ended: !!(dr || su), ...(dr ? { dropped: { why: dr.data.why, by: dr.by, at: dr.ts } } : {}), ...(l && l.how !== 'superseded' ? { merged_how: l.how, merge_pr: l.pr } : {}),
  ...(su ? { superseded: { by: su.data.by, why: su.data.why, at: su.ts } } : {}), ...(rv ? { reverted: rv } : {}), repo: it.data.repo ?? null, branch: it.data.branch ?? null, lane: it.data.lane ?? null, run: done?.data?.run ?? null,
  delivers: deliversOf(it) ?? '', done_utc, days: +((now - Date.parse(done_utc)) / DAY).toFixed(1), merges: mergeTimes(it) }; };
// road-hardening S3: a project's D4 idle thresholds (policy.roadmap, read as stuckPolicy reads policy.stuck) -> worldOf's idle part
const idleOf = policy => { const r = { ...POLICY_DEFAULTS.roadmap, ...(policy?.roadmap || {}) }; return { days: r.idle_days, now: r.idle_now_days }; };
/** worldOf() filled from the state dir, the deliverables view and git (the engine's scanRepo; branch / sha facts asked lazily) */
export function world({ stateDir, project = {}, now = Date.now(), git = makeGit(), shaLinks = [] } = {}) {
  project = project || {};
  const st = loadState(stateDir), away = copyItems(stateDir, 'run');   // RM-46 S3: + the other homes' runs and DLVs (read-only copies)
  // a view that fails is that error: an empty list would read every dlv: link as gone (repoScanner already copes with an unreadable repo)
  let rows = deliverablesView({ stateDir, project, now, git, questions: Object.values(st.items).filter(i => i.kind === 'question') }).rows;
  const cfg = deliverableConfig(project), hasInstall = hasInstallTarget(project);
  // RM-26 S6B-2: commit ids are named in batches, not one git per id. peel = ONE `cat-file --batch-check` of x^{commit} (the name lookup
  // of `rev-parse --verify x^{commit}`), kept for this world only: a short id can turn ambiguous and a pruned commit goes. Its first
  // batch carries the install / history ids the scan resolves (its `full` cache, seeded), every sha link of the roadmap and shaLinks
  // (checkLinks: the links being added, not stored yet); an id not seen then is peeled on its own. No answer (git failed): not kept.
  const fullOf = {};
  let stored;
  const linked = () => (stored ??= (() => { try { return Object.values(loadRoadmap(stateDir).items).flatMap(n => linksOf(n.links).sha); } catch { return []; } })());   // no roadmap to read: each id still peeled on its own
  const peel = xs => {
    const ask = [...new Set(xs)].filter(x => x && typeof x === 'string' && !(x in fullOf) && !/[\r\n]/.test(x));
    const out = ask.length && cfg.repo ? git(cfg.repo, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { allowFail: true, input: ask.map(x => x + '^{commit}').join('\n') + '\n' }) : null;
    if (out !== null) { const ls = out.split('\n'); ask.forEach((x, i) => { const [f, type] = (ls[i] || '').trim().split(' '); fullOf[x] = type === 'commit' ? f : null; }); }
  };
  let scan;
  const sc = () => {
    if (scan === undefined) {
      scan = null;
      const installed = hasInstall ? lastInstall(cfg)?.commits || [] : [], history = cfg.history || [], ids = [...installed, ...history];
      if (cfg.repo) peel([...ids, ...linked(), ...shaLinks]);
      if (cfg.repo) try { scan = scanRepo(cfg.repo, { main: cfg.main, remote: cfg.remote, cache: { full: Object.fromEntries(ids.filter(x => typeof x === 'string' && x in fullOf).map(x => [x, fullOf[x]])) }, git, installed, history }); } catch { scan = null; }
      if (scan && !scan.mainSha) scan = null;
    }
    return scan;
  };
  const branches = b => { const s = sc(); if (!s) return null; const i = s.info(b); return { exists: i.exists, merged: i.merged, installed: i.installed, ref_date: i.ref_date }; };
  // a sha link: its commit (peel), then "on main" for every peeled link at once = ONE `rev-list <fulls> ^main` (a full it prints is no
  // ancestor of main, as `merge-base --is-ancestor`), kept in the repo's sha memo (gitfacts `anc <full> <main>`: a fact about commit
  // ids). A full id the memo has on main needs no git (main reaches it: a commit). main is read from the ref files, else the scan's.
  const shaMemo = {}, FULL40 = /^[0-9a-f]{40}$/;
  let mainSha, firstAsk = true;
  const mainRefs = (main = 'main', remote = 'origin') => ['refs/heads/' + main, `refs/remotes/${remote}/${main}`];   // scanRepo's order and defaults
  const mainOf = () => {
    if (mainSha !== undefined) return mainSha;
    const d = cfg.repo ? gitDirs(cfg.repo) : null, [local, origin] = mainRefs(cfg.main, cfg.remote);
    let m = d ? refSha(d.common, local) : undefined;
    if (m === null) m = refSha(d.common, origin);
    return (mainSha = m === undefined ? sc()?.mainSha ?? null : m);   // no checkout dir / a reftable repo: the scan's main
  };
  const resolve = xs => {
    const todo = [...new Set(xs)].filter(x => !(x in shaMemo)), M = todo.length && cfg.repo ? mainOf() : null;
    if (!M) { for (const x of todo) shaMemo[x] = null; return; }
    const common = git.real ? gitDirs(cfg.repo)?.common : null, known = f => (common ? memo(common, `anc ${f} ${M}`, () => undefined) : undefined);
    const ask = [];
    for (const x of todo) { if (FULL40.test(x) && known(x) === true) shaMemo[x] = true; else ask.push(x); }
    peel(ask);
    const on = {}, walk = [...new Set(ask.map(x => fullOf[x]).filter(Boolean))].filter(f => { const k = known(f); if (k === undefined) return true; on[f] = k; return false; });
    if (walk.length) {
      const off = git(cfg.repo, ['rev-list', '--stdin', '^' + M], { allowFail: true, input: walk.join('\n') + '\n' }), not = new Set((off ?? '').split('\n').map(l => l.trim()));
      for (const f of walk) { on[f] = off !== null && !not.has(f); if (off !== null && common) memo(common, `anc ${f} ${M}`, () => on[f]); }
    }
    for (const x of ask) shaMemo[x] = fullOf[x] ? on[fullOf[x]] : null;
  };
  // run-own-commits S2: a run's scan fact (branches.json, 760 kB here; its own commits, on main: MC1) - read once, on the first ask. Past the scan's
  // 30 days a run has none, but for the ids whose answer was "no commit of its own" (refreshBranches keeps them: none)
  let facts;
  const runFact = id => { if (!facts) { const b = readBranches(stateDir); facts = { ...Object.fromEntries((b?.none ?? []).map(x => [x, { own: 0, on_main: 'none' }])), ...b?.runs }; } return facts[id] ?? null; }, own = id => runFact(id)?.own ?? null;
  // stage-landed S1: + every head landedRun will ask about, a run's the scan has no line for (another home's, ended past its 30 days): one
  // batch, never two gits per stage. By stdin: the ids of a project's past outgrow a command line (about 800 of them on Windows)
  const heads = () => stageEnds([...Object.values(st.items), ...away].filter(r => r.kind === 'run'), own).filter(({ by }) => by?.end?.head && !runFact(by.id)).map(({ by }) => by.end.head);
  const shas = x => {
    if (x in shaMemo) return shaMemo[x];
    if (firstAsk) { firstAsk = false; resolve([...linked(), ...shaLinks, ...heads(), x]); } else resolve([x]);
    return shaMemo[x];
  };
  const docs = p => fs.existsSync(path.isAbsolute(p) ? p : path.join(project.root || path.dirname(path.resolve(stateDir)), p));
  rows = [...rows, ...copyItems(stateDir, 'deliverable').map(it => dlvCopyRow(it, now))];
  const W = worldOf({ now, items: { ...st.items, ...Object.fromEntries(away.map(r => [r.id, r])) }, dlv: rows, branches, shas, own, scan: runFact, docs, hasInstall, idle: idleOf(project.policy), policy: project.policy, home: homeOf(stateDir)?.id, waits: st.waits });
  W.repo = cfg.repo || null;
  return W;
}

/** META-ROADMAP S3: the audit's Unplaced list (D3) for the digest - no git (lanes, DLV rows, directives); null = no roadmap yet */
export function unplacedNow(stateDir, { now = Date.now(), items, dlv = [] } = {}) {
  const nodes = Object.values(loadRoadmap(stateDir).items);
  if (!nodes.length) return null;
  return unplacedOf(nodes, worldOf({ now, items: items ?? loadState(stateDir).items, dlv, home: homeOf(stateDir)?.id }));
}

/** refuse links to what does not exist (SPEC sec. 1); a branch / sha needs the project's repo. A lane is checked as this home reads it
 *  (lane:<this home>/x = x); -> the links in the form to store on item (linkForm; no item = a new one, this home's) */
export function checkLinks(stateDir, links, { project = {}, git, now, item = null } = {}) {
  if (!links?.length) return [];
  const home = homeOf(stateDir);
  const W = world({ stateDir, project, git, now, shaLinks: links.filter(t => /^sha:/.test(t)).map(t => parseLink(t).id) });
  if (!W.repo && links.some(t => /^(branch|sha):/.test(t))) throw new RoadmapError(`a branch / sha link needs the project's repo to check it (pass --project): ${links.filter(t => /^(branch|sha):/.test(t)).join(', ')}`);
  const gone = links.filter(t => goneLinks([linkForm(t, null, home)], W).length);
  if (gone.length) throw new RoadmapError(`link to something that does not exist: ${gone.join(', ')}${gone.some(t => /^lane:/.test(t)) ? ` (a lane: ${home ? `x or ${home.id}/x for this home's, b/x for home b's` : 'x, its name here'})` : ''}`);
  return links.map(t => linkForm(t, item, home));
}

// ---------- the tree (themes -> items -> stages -> runs) ----------
const SIG_KINDS = ['question', 'run', 'deliverable', 'item'];
const sigOf = stateDir => SIG_KINDS.map(k => { try { const s = fs.statSync(recordsFile(stateDir, k)); return `${s.mtimeMs}:${s.size}`; } catch { return '-'; } }).join('|');

/** the tree from a structure fold + a world (pure) */
export function treeOf(R, W, { project = null, title = null } = {}) {
  const all = Object.values(R.items);
  const mk = id => {
    const n = R.items[id], children = childrenOf(R, id).map(mk), d = derive(n, W, children);
    const { history, ...node } = n;   // rev = the last event seq: a dashboard edit sends it back (409 once it moved on; S3)
    return { ...node, rev: history.at(-1)?.seq ?? null, ...d, flags: detect(n, d, W), children };
  };
  const themes = childrenOf(R, null).map(mk);
  const flat = ns => ns.flatMap(n => [...(n.kind === 'item' ? [n] : []), ...flat(n.children)]);
  const phases = ns => ({ past: ns.filter(i => i.phase === 'past').length, present: ns.filter(i => i.phase === 'present').length, future: ns.filter(i => i.phase === 'future').length });
  for (const t of themes) t.counts = phases(flat(t.children));
  const items = flat(themes), unplaced = unplacedOf(all, W);
  return { project, title, generated: new Date(W.now).toISOString(), themes, unplaced,
    counts: { items: items.length, ...phases(items), live: items.filter(i => i.live.length).length, drift: items.filter(i => i.flags.drift.length).length,
      claimed: items.filter(i => i.flags.claimed).length, idle: items.filter(i => i.flags.idle !== null).length, gone: items.filter(i => i.flags.gone.length).length, unplaced: unplaced.length } };
}

/**
 * The tree of a state dir. memo (an object kept by the caller) caches it on the records files' mtime + size: nothing changed and
 * younger than maxAgeMs (git-derived facts refresh at that age, as the dashboard's derived event) = the same tree, 0 work.
 */
export function buildTree({ stateDir, project = {}, now, git, memo = null, maxAgeMs = 60000 } = {}) {
  const sig = memo ? sigOf(stateDir) : null;
  if (memo && memo.sig === sig && Date.now() - memo.at < maxAgeMs) { memo.hits = (memo.hits || 0) + 1; return memo.tree; }
  project = project || {};
  const W = world({ stateDir, project, now: now ?? Date.now(), git });
  const tree = treeOf(loadRoadmap(stateDir), W, { project: project.name ?? path.basename(path.resolve(stateDir)), title: project.title || project.name || path.basename(path.resolve(stateDir)) });
  if (memo) Object.assign(memo, { sig, at: Date.now(), tree });
  return tree;
}

// ---------- rendering ----------
const flagWords = n => [n.flags.claimed, ...n.flags.drift.map(x => 'drift: ' + x), n.flags.idle !== null ? `idle ${n.flags.idle} d` : null,
  n.flags.gone.length ? 'link gone: ' + n.flags.gone.join(', ') : null, n.caveat ? `caveat (${n.caveat.by}, ${localDay(n.caveat.ts)}): ${n.caveat.text}` : null].filter(Boolean);
const head = tr => `${tr.title}: ${tr.counts.items} items - past ${tr.counts.past} / present ${tr.counts.present} / future ${tr.counts.future}; live ${tr.counts.live}; `
  + `drift ${tr.counts.drift}; claimed ${tr.counts.claimed}; idle ${tr.counts.idle}; link gone ${tr.counts.gone}; unplaced ${tr.counts.unplaced}`;

/** one item (and its children) as text lines */
export function renderItem(n, depth = 0) {
  const pad = '  '.repeat(depth), out = [];
  out.push(`${pad}${n.id}  ${n.status.padEnd(8)}  ${n.progress.done}/${n.progress.total}  ${n.title}${n.horizon && n.phase !== 'past' ? ` [${n.horizon}]` : ''}${n.home ? `  (on ${n.home})` : ''}`);
  for (const e of n.pending || []) out.push(`${pad}      pending: ${e.ev} on ${e.home}, not yet committed on ${e.primary}`);   // RM-46 S3
  out.push(`${pad}      ${n.why}`);
  if (n.proof) out.push(`${pad}      ${lookWords(n)}`);   // META-CATCH S2
  if (n.phase !== 'past' && n.stuck?.runs) out.push(`${pad}      ${stuckWords(n.stuck)}${n.stuck.flag ? ` - STUCK since ${n.stuck.flag.ts.slice(0, 16)}Z: ${n.stuck.flag.why.join(', ')}` : ''}`);
  if (n.reviews?.length) out.push(`${pad}      reviews: ${n.reviews.map(reviewWords).join(', ')}`);   // S3b: the item's approach reviews
  const cost = costLine(n.cost, n.stuck?.cost);   // S4a: none without an ended run
  if (cost) out.push(`${pad}      ${cost}`);
  for (const s of n.stages) out.push(`${pad}      - ${s.key}${s.lane ? ` (${s.lane})` : ''}: ${s.parts ?? s.state}${s.settled ? ` (${s.settled.ts ? 'landed ' : ''}after a ${s.settled.after} run: ${s.settled.how})` : ''}${s.run && s.run !== s.key ? ` ${s.run}` : ''}${s.on_main === false ? ', not on main' : ''}`);
  for (const f of flagWords(n)) out.push(`${pad}      ! ${f}`);
  for (const c of n.children) out.push(...renderItem(c, depth + 1));
  return out;
}
/** the plain text tree `norn road show` prints */
export function renderTree(tr) {
  const out = [head(tr)];
  for (const t of tr.themes) {
    out.push('', `${t.id} ${t.title}  (past ${t.counts.past} / present ${t.counts.present} / future ${t.counts.future})${t.state === 'dropped' ? '  DROPPED' : ''}`);
    for (const c of t.children) out.push(...renderItem(c, 1));
  }
  out.push('', `Unplaced (${tr.unplaced.length})`, ...tr.unplaced.map(u => `  ${u.id}  ${u.why}`));
  return out.join('\n');
}
/** every item node of a tree, depth first in order */
export const itemsOf = tr => { const o = []; const walk = n => { if (n.kind === 'item') o.push(n); n.children.forEach(walk); }; tr.themes.forEach(walk); return o; };
export const findNode = (tr, id) => { let hit = null; const walk = n => { if (n.id === id) hit = n; n.children.forEach(walk); }; tr.themes.forEach(walk); return hit; };
/** D1-D5 for `norn road audit` -> { counts, claimed, drift, unplaced, idle, gone } */
export function auditOf(tr) {
  const xs = itemsOf(tr);
  return { counts: tr.counts, claimed: xs.filter(n => n.flags.claimed).map(n => ({ id: n.id, title: n.title, claim: n.flags.claimed })),
    drift: xs.flatMap(n => n.flags.drift.map(d => ({ id: n.id, title: n.title, drift: d }))), unplaced: tr.unplaced,
    idle: xs.filter(n => n.flags.idle !== null).map(n => ({ id: n.id, title: n.title, days: n.flags.idle })),
    gone: xs.filter(n => n.flags.gone.length).map(n => ({ id: n.id, title: n.title, links: n.flags.gone })) };
}
export function renderAudit(tr) {
  const a = auditOf(tr), out = [head(tr)];
  const sec = (name, rows, line) => out.push(`${name} (${rows.length})`, ...rows.map(r => '  ' + line(r)));
  sec('D1 claimed', a.claimed, r => `${r.id}  ${r.title}: ${r.claim}`);
  sec('D2 drift', a.drift, r => `${r.id}  ${r.title}: ${r.drift}`);
  sec('D3 unplaced', a.unplaced, r => `${r.id}  ${r.why}`);
  sec('D4 idle', a.idle, r => `${r.id}  ${r.title}: idle ${r.days} d`);
  sec('D5 link gone', a.gone, r => `${r.id}  ${r.title}: ${r.links.join(', ')}`);
  return out.join('\n');
}

// ---------- norn road apply: a whole plan as ONE batch (one lock) ----------
const SHORT = { lanes: 'lane', dir: 'dir', dec: 'dec', q: 'q', runs: 'run', dlv: 'dlv', branches: 'branch', shas: 'sha', docs: 'doc' };
export const refTerm = ref => (/^DIR-/.test(ref || '') ? ['dir:' + ref] : /^DEC-/.test(ref || '') ? ['dec:' + ref] : []);
/**
 * plan = { themes: [{ title, note?, links?, items: [node] }] }, node = { title, note?, horizon?, stages?, links? (kind:id terms) or the
 * short lists lanes / dir / dec / q / runs / dlv / branches / shas / docs, caveat?, dropped? { why, ref }, items? [node] }
 * -> { events (creates refer to each other as $n), links (to check), counts { theme, item } }. Never a status: the records refuse one.
 * META-ADOPT A1: a theme with an `id` (RM-n) is an existing theme (no create; its items go under it); a node's `legacy` (the
 * importer's claim) is written as is, with legacy_by = o.legacy_by - the records take legacy only from role migration.
 */
export function planEvents(plan, by, o = {}) {
  const events = [], links = [], counts = { theme: 0, item: 0 };
  const add = (x, kind, parent) => {
    if (!x || typeof x.title !== 'string') throw new RoadmapError(`plan: every ${kind} needs a title`);
    const ls = [...(x.links || []), ...Object.entries(SHORT).flatMap(([k, lk]) => (x[k] || []).map(id => `${lk}:${id}`))];
    links.push(...ls);
    if (kind === 'theme' && x.id) { for (const c of x.items || []) add(c, 'item', x.id); return; }
    const data = { title: x.title, kind, ...(parent ? { parent } : {}), ...(x.horizon ? { horizon: x.horizon } : {}), ...(x.note ? { note: x.note } : {}),
      links: ls, ...(x.stages?.length ? { stages: x.stages } : {}), ...(x.status !== undefined ? { status: x.status } : {}),
      ...(x.legacy ? { legacy: x.legacy, ...(o.legacy_by ? { legacy_by: o.legacy_by } : {}) } : {}) };
    const i = events.push({ kind: 'item', ev: 'create', by, data }) - 1;
    counts[kind]++;
    if (x.caveat) events.push({ kind: 'item', ev: 'edit', id: '$' + i, by, data: { caveat: x.caveat } });
    for (const c of x.items || []) add(c, 'item', '$' + i);
    if (x.dropped) { links.push(...refTerm(x.dropped.ref)); events.push({ kind: 'item', ev: 'drop', id: '$' + i, by, data: { why: x.dropped.why, ref: x.dropped.ref } }); }
  };
  for (const t of plan?.themes || []) add(t, 'theme', null);
  if (!events.length) throw new RoadmapError('plan: no themes');
  return { events, links: [...new Set(links)], counts };
}

export const ROADMAP_HEADER = '<!-- GENERATED by norn from roadmap.jsonl + the derived status - edit with "norn road" or the dashboard; hand edits are refused -->';
const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
/** the generated ROADMAP view (markdown); its head says the day (idle days are counted to it) and no time, so an unchanged roadmap renders to the same bytes all day */
export function renderRoadmapView(tr) {
  const out = [ROADMAP_HEADER, `# Roadmap - ${tr.title}`, '',
    `Status is derived from runs, lanes, deliverables, git and questions, as of ${localDay(tr.generated)}; it is never typed. Edit with \`norn road\`.`, '', head(tr)];
  // META-ROADMAP S4 (SPEC sec. 5 step 4): the sections a hand-kept file typed are generated - the present, the work built but not at
  // the project's target, and the horizon order (record order within now / next / later) of what is not over: 145 of the 154 items under "now" had shipped (23 December)
  const xs = itemsOf(tr).filter(n => n.state !== 'dropped'), line = n => `- ${n.id} ${cell(n.title)} - ${n.status}: ${cell(n.why)}`;
  const list = ns => (ns.length ? ns.map(line) : ['- (none)']);
  out.push('', '## Now (present)', '', ...list(xs.filter(n => n.phase === 'present')));
  out.push('', '## Built, not at the target', '', ...list(xs.filter(n => n.status === 'built' || n.status === 'merged')));
  out.push('', '## Order (horizon)', '', ...['now', 'next', 'later'].map(h => `- ${h}: ${xs.filter(n => n.horizon === h && n.phase !== 'past').map(n => `${n.id} ${cell(n.title)}`).join('; ') || '(none)'}`));
  const rows = (n, depth) => [`| ${n.status} | ${'↳ '.repeat(depth)}${n.id} ${cell(n.title)} | ${n.progress.done}/${n.progress.total} | ${cell(n.why)} | ${cell(flagWords(n).join('; '))} |`,
    ...n.children.flatMap(c => rows(c, depth + 1))];
  for (const t of tr.themes) {
    out.push('', `## ${t.id} ${t.title} (past ${t.counts.past} / present ${t.counts.present} / future ${t.counts.future})${t.state === 'dropped' ? ' - dropped' : ''}`);
    if (!t.children.length) { out.push('', '(no items)'); continue; }
    out.push('', '| Status | Item | Progress | Why | Flags |', '|---|---|---|---|---|', ...t.children.flatMap(c => rows(c, 0)));
  }
  out.push('', `## Unplaced (${tr.unplaced.length})`, '', ...(tr.unplaced.length ? tr.unplaced.map(u => `- ${u.id}: ${cell(u.why)}`) : ['- (none)']));
  return out.join('\n') + '\n';
}

/** the view path: project.json views.roadmap, else <state>/views/ROADMAP.md */
export const roadmapViewPath = (stateDir, project = {}) => path.resolve(project?.views?.roadmap || path.join(stateDir, 'views', 'ROADMAP.md'));
/** write the view under the hand-edit guard -> written | unchanged | refused */
export const writeRoadmapView = (stateDir, tree, file = roadmapViewPath(stateDir)) =>
  writeGuarded(path.join(stateDir, 'views', 'roadmap-hashes.json'), file, renderRoadmapView(tree));
// issue #87: the view derives a run's word ("1 run live: RUN-x") at render time, so a linked run's state change (start / end / requeue /
// kill) renders it again. The signature = each item-linked run's state + how many deliverables have landed (a merge ends no run: RM-86 read "not on
// main" for a day after its own); the last rendered one sits beside the view's hashes, so an
// unchanged call costs two folds and no git. -> written | unchanged | refused | fresh (nothing linked changed, or no roadmap: no render)
const RUNSIG_FILE = 'roadmap-runs.json';
export function refreshRoadView(stateDir, project = {}) {
  const road = Object.values(loadRoadmap(stateDir).items), ids = new Set(road.flatMap(it => it.links.filter(l => l.startsWith('run:')).map(l => l.slice(4))));
  if (!road.length) return 'fresh';
  // look-pr S5: a filled run's state never changes again - the run it became (linkTip) signs for it
  const runs = loadState(stateDir).items, sig = [`landed=${Object.values(loadDeliverables(stateDir)).filter(landedOf).length}`,
    ...[...ids].sort().map(id => { const t = linkTip(runs, id); return `${id}=${runs[id]?.state ?? 'gone'}${t !== id ? `>${t}=${runs[t]?.state ?? 'gone'}` : ''}`; })].join(' ');
  const f = path.join(stateDir, 'views', RUNSIG_FILE);
  let last = ''; try { last = JSON.parse(fs.readFileSync(f, 'utf8')).sig ?? ''; } catch { /* never rendered here */ }
  if (sig === last) return 'fresh';
  const r = writeRoadmapView(stateDir, buildTree({ stateDir, project }), roadmapViewPath(stateDir, project));
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ sig }));
  return r;
}
/** issue #87: may a run of `lane` link to item `id`? null = the lane (or an earlier run of it) is linked; else { lanes } = the other
 * lanes the item has (its lane: links + the lanes of its linked runs; [] = none) - the launcher warns, or refuses those without --why */
export function laneFit(stateDir, id, lane) {
  const it = loadRoadmap(stateDir).items[id], runs = loadState(stateDir).items;
  const lanes = new Set((it?.links || []).map(l => l.startsWith('lane:') ? l.slice(5) : l.startsWith('run:') ? laneOf(runs[l.slice(4)]) : null).filter(Boolean));
  return lanes.has(lane) ? null : { lanes: [...lanes].sort() };
}
/** META-DASH-ASYNC R1: the dash server's form (fs.promises); the CLI and adopt keep writeRoadmapView */
export const writeRoadmapViewAsync = (stateDir, tree, file = roadmapViewPath(stateDir)) =>
  writeGuardedAsync(path.join(stateDir, 'views', 'roadmap-hashes.json'), file, renderRoadmapView(tree), { role: 'dashboard' });
