// run-closure S1 (SPEC-run-closure 2.2): the closure of an ended run, from the records and the cached git facts only.
// Pure: no fs, no git. The git half is branches.json's `runs` section (branches.mjs scanRuns, run by the detached refresh), keyed by
// run id: { own, on_main: none | yes | no | gone | unknown, how, took, reachable }. The run's own commits are the ones it made (gitfacts
// ownRevs, counted by scanRuns): past data.base and past main as it was when the run ended, merges left out - main fast-forwarded or
// merged in during the run is not its work. A run with no recorded base (data.base) reads unknown, never green, and nothing infers one.
// The records speak before the scan, as on the lane row (lanestate.mjs whereOf): a ruling on the run (drop, landed), then the deliverable that
// answers for it (dlvmerge.mjs answerOf). The scan knows commits only: a branch squashed or rewritten before its merge is "on no branch" to it.
// The state, first match wins:
//   dirty             its worktree has uncommitted files, no live run uses it, it is the worktree's newest ended run   square, amber
//   dropped           a drop ruling (the run event `drop`), or its deliverable dropped or superseded                    ring, muted
//   closed            ruled landed, its deliverable merged (not reverted since), or closed by the scan (below)           check in a ring, green
//   lost              own commits exist and are on no branch (a reset, a deleted branch)                                 triangle, red
//   off-main          own commits not on main, no open PR / run / pushed deliverable has them, no drop ruling; or reverted there   triangle, red
//   carried           own commits not on main, something carries them (a live run on the lane / worktree, an open PR,   arrow in a ring, blue
//                     a deliverable whose branch origin has: awaiting its merge, or held back - then the words say it is parked or refused, and why -
//                     a later run whose start chains from this run's end commit)
//   waits-for-review  ended without DONE, no acted review, its lane not archived, its work not on main (branches.mjs runOnMain)   words only
//   closed            made no commit (of its own), or all own commits on main; reviewed, DONE or landed; no dirt         check in a ring, green
//   unknown           no start commit recorded (or no git facts for it yet): what closed would be, never green          words only
// Green by the scan needs `own` (the run's recorded range), never the branch's ahead count: a run stopped before it did anything reads
// "made no commit", work removed by a reset reads lost.
// reviewKind / actedOn: the one copy (the digest and lanestate.mjs import them). The lane's one line (state, why, who moves it next)
// is lanestate.mjs laneState, not a closure.
// S3 (SPEC 2.4): unclosedWork(view) - the standing check over branchesView: every branch and worktree whose work nothing carries, and
// every far-behind branch with unmerged work; `norn branches --unclosed` and the digest read the one function.
import { normRepo, laneIdIn } from './records.mjs';
import { says as plural } from './collide.mjs';
import { runOnMain } from './branches.mjs';
import { LIVE, endEv } from './runchain.mjs';
import { answerOf, carries, landedBetween, lastEv, mergeLatch, ownSays, prWaits, wontLand } from './dlvmerge.mjs';
import { BOOKKEEPING } from './runcount.mjs';
import { isWork } from './gate.mjs';
import { intentWords } from './stopintent.mjs';

const ENDED = ['exited', 'killed', 'lost'];
const CHECK_STALE_MS = 20 * 60000;
// the calls of the two per-record helpers, read by tests/dash-hotloops.test.mjs: they stay linear in the records (dash-speed S1a)
export const closureCounts = { key: 0, idNum: 0 };
const key = p => (closureCounts.key++, normRepo(p));   // a worktree path compared the way a repo path is
const idNum = id => (closureCounts.idNum++, Number(/(\d+)$/.exec(String(id || ''))?.[1] ?? 0));
export const MARKS = { dirty: { shape: 'square', tone: 'amber' }, lost: { shape: 'triangle', tone: 'red' }, 'off-main': { shape: 'triangle', tone: 'red' },
  carried: { shape: 'arrow-ring', tone: 'blue' }, 'waits-for-review': null, dropped: { shape: 'ring', tone: 'muted' }, closed: { shape: 'check-ring', tone: 'green' }, unknown: null };

// "acknowledged, not acted": a review whose refs are only the run itself and / or the reviewing run. S5: a DEC / DIR that names the
// run - on_runs, refs, or its text (any event; the live DECs cite runs in question / choice / why, the sec. 5 rule) = acted, whatever
// its review says (cited = actedOn(items))
export const actedOn = items => {
  const s = new Set();
  for (const i of items) {
    if (i.kind !== 'decision' && i.kind !== 'directive') continue;
    for (const d of [i.data, ...i.history.map(h => h.data)]) {
      for (const x of [...(d?.on_runs || []), ...(d?.refs || [])]) s.add(x);
      for (const m of JSON.stringify(d ?? null).matchAll(/\bRUN-(?:[a-z][a-z0-9]{0,15}-)?\d+(?!\d)/g)) s.add(m[0]);   // + a node run (META-GTP-FED)
    }
  }
  return s;
};
export const reviewKind = (r, cited = new Set()) => {
  if (cited.has(r.id)) return 'acted';
  if (!r.review) return 'none';
  const h = [...r.history].reverse().find(x => x.ev === 'review');
  const own = new Set([r.id, h?.run].filter(Boolean));
  return (r.review.refs || []).every(x => own.has(x)) ? 'empty' : 'acted';
};

/** the scan (g: its line of run r) counted no commit of r's own, and nobody has to look at r: it ended DONE, or its review acted. Its lane's deliverable does not answer for it then, asked of the
 *  run itself, here or by the lane rule (lanestate.mjs whereOf): a probe stage read "landed on main (its last commit 6d08b1b)", the next stage's commit, beside "made no commit" here (23 December) */
export const madeNone = (r, g, acted) => g?.on_main === 'none' && (r.end?.outcome === 'done' || acted);

const isLive = (r, live) => !!r && (LIVE.includes(r.state) || !!live?.has(r.id));
// the end reason as the Runs row says it today (agents.mjs stopOf): the last end / lost / kill event
const whyOf = r => { const h = endEv(r); return h ? { ev: h.ev, by: h.by ?? null, outcome: h.data?.outcome ?? null, why: h.data?.why ?? null } : null; };

// dash-speed S1a: the records indexed once per items object, so a closure per lane and per run is a few Map lookups, not a scan of every
// record (O(lanes x items) made /api/lanes take seconds). Keyed by the object itself: the records fold makes a new one on every change.
// Each list keeps the order its old filter + stable sort gave: the original order inside one id number.
const INDEX = new WeakMap(), FACTS = new WeakMap(), ROWS = new WeakMap(), DLVS = new WeakMap(), REVERTS = new WeakMap();
const push = (m, k, r) => (m.get(k) || m.set(k, []).get(k)).push(r);
const firstBy = (xs, f) => { const m = new Map(); xs.forEach((x, i) => { const k = f(x); if (k !== undefined && !m.has(k)) m.set(k, [i, x]); }); return m; };
function indexOf(items) {
  const memo = items && typeof items === 'object';
  if (memo && INDEX.has(items)) return INDEX.get(items);
  const all = Array.isArray(items) ? items : Object.values(items || {}), runs = all.filter(i => i.kind === 'run');
  const num = new Map(runs.map(r => [r, idNum(r.id)])), pos = new Map(runs.map((r, i) => [r, i])), wk = new Map(runs.map(r => [r, key(r.data?.worktree)]));
  const byId = new Map(), byLane = new Map(), byWt = new Map(), byLaneStage = new Map();
  for (const r of runs) {
    if (!byId.has(r.id)) byId.set(r.id, r);
    push(byLane, r.data?.lane, r); if (wk.get(r)) push(byWt, wk.get(r), r);
    if (r.data?.lane) push(byLaneStage.get(r.data.lane) || byLaneStage.set(r.data.lane, new Map()).get(r.data.lane), r.data?.stage, r);
  }
  const desc = xs => xs.sort((a, b) => num.get(b) - num.get(a)), asc = xs => xs.sort((a, b) => num.get(a) - num.get(b));
  byLane.forEach(desc); byWt.forEach(desc); byLaneStage.forEach(m => m.forEach(asc));
  const ix = { all, num, pos, wk, byId, byLane, byWt, byLaneStage, endedAsc: asc(runs.filter(r => ENDED.includes(r.state))),
    lanes: new Map(all.filter(i => i.kind === 'lane').map(l => [l.id, l])), cited: null };
  if (memo) INDEX.set(items, ix);
  return ix;
}
const numOf = (ix, r) => (ix.num.has(r) ? ix.num.get(r) : idNum(r.id));
const wkOf = (ix, r) => (ix.wk.has(r) ? ix.wk.get(r) : key(r.data?.worktree));
const citedOf = (ix, ctx) => ctx.cited || (ix.cited ??= actedOn(ix.all));
/** facts.worktrees by path key: the first of each, as a find gives */
const wtsOf = facts => { const ws = facts?.worktrees || []; if (!FACTS.has(ws)) FACTS.set(ws, firstBy(ws, w => key(w.path))); return FACTS.get(ws); };
/** the deliverables of a lane, oldest first (answerOf's order) */
const dlvsOf = (dlvs, lane) => { const ds = dlvs || []; if (!DLVS.has(ds)) { const m = new Map(); for (const d of ds) if (d.data?.lane) push(m, d.data.lane, d); m.forEach(xs => xs.sort((a, b) => idNum(a.id) - idNum(b.id))); DLVS.set(ds, m); } return DLVS.get(ds).get(lane) ?? []; };
/** a merge of the lane was reverted: there alone may commits that git finds on main (its ancestry says yes after a revert too) be off it again */
const reverts = (dlvs, lane) => { const ds = dlvs || []; if (!REVERTS.has(ds)) REVERTS.set(ds, new Set(ds.filter(d => d.history.some(h => h.ev === 'revert')).map(d => d.data?.lane))); return REVERTS.get(ds).has(lane); };
/** the deliverable that answers for run r (dlvmerge.mjs answerOf), asked with its lane's runs as the lane row asks */
const answerIn = (r, { ix, dlvs, scan, rows }) => answerOf(r, dlvsOf(dlvs, r.data?.lane), { scan, runs: ix.byLane.get(r.data?.lane) ?? [], rows });
/** the branch rows by name and by lane name: [index, row] of the first of each */
const rowsOf = rows => {
  const rs = rows || []; if (!ROWS.has(rs)) ROWS.set(rs, { name: firstBy(rs, x => (x.kind === 'branch' ? x.name : undefined)), lane: firstBy(rs, x => (x.kind === 'branch' ? x.lane?.name : undefined)) });
  return ROWS.get(rs);
};

// the run a queue entry became (filled by one, or withdrawn for one), itself when it is no entry; null: withdrawn for good, no run came of it.
// "resumed by RUN-2058 (filled)" named the entry of 149 runs, never the run that went on (22 December)
function became(x, ix) {
  for (const seen = new Set(); x && BOOKKEEPING.includes(x.state); x = ix.byId.get((x.fill ?? x.withdraw)?.next)) { if (seen.has(x.id)) return null; seen.add(x.id); }
  return x ?? null;
}
// the run that took r's place: the one that resumed it, or the one its stopper named (stopintent.mjs), often a run of another lane or stage -> { kind, x } | null
function heirOf(r, ix) {
  const nx = r.resume?.next && became(ix.byId.get(r.resume.next), ix); if (nx) return { kind: 'resumed', x: nx };
  const by = endEv(r)?.data?.intent, rep = by?.kind === 'superseded' ? became(ix.byId.get(by.run), ix) : null;
  return rep ? { kind: 'replaced', x: rep } : null;
}
// the later work run of its lane that its review names: the one that went on, of another stage (RUN-1152 stopped, the check-in queued RUN-1154 and cited it)
const namedOf = (r, ix, fits = Boolean) => (r.review?.refs || []).map(id => ix.byId.get(id)).filter(x => x?.kind === 'run' && x.data?.lane === r.data?.lane && ix.num.get(x) > numOf(ix, r) && isWork(x.data)).map(x => became(x, ix)).find(x => x && fits(x)) ?? null;
/** run r's n commits off main that nothing carries, in the words of the lane row (lanestate.mjs whereOf) and the Runs page. Owner 2026-12-02 (MAIL-a-558): plain words - what is missing and
 *  the act, never "nothing carries them". Half a stage waits for its next session: a hand-off its limit stopped read "open a pull request, or drop them" */
export const uncarried = (r, n) => (r.end?.outcome === 'handoff' ? `${plural(n, 'commit')} on its branch, not on main yet: its next session goes on from them` : `${plural(n, 'commit')} not on main: no pull request, no run - open a pull request, or drop them`);
/** the run that went on with r's work: the one that took its place, or the one its review names that fits (fits: run -> bool; null: none may, as when r left commits behind); null: none */
export const wentOnAs = (r, items, fits = null) => { const ix = indexOf(items); return heirOf(r, ix)?.x ?? (fits && namedOf(r, ix, fits)); };
function followedOf(r, ix, dlvs, now) {
  const goesOn = (kind, how, x) => ({ kind, id: x.id, outcome: x.end?.outcome ?? x.state, words: `${how} by ${x.id} (${x.end?.outcome ?? x.state})` });
  const heir = heirOf(r, ix), by = endEv(r)?.data?.intent;
  if (heir) return goesOn(heir.kind, heir.kind, heir.x);
  // a run that names no stage is followed by one of its own brief only: two such runs of a lane may do two things
  const n = numOf(ix, r), same = x => r.data.stage || (r.data.brief && x.data.brief === r.data.brief);
  const later = r.data?.lane ? (ix.byLaneStage.get(r.data.lane)?.get(r.data.stage) || []).filter(x => ix.num.get(x) > n && isWork(x.data) && same(x)).map(x => became(x, ix)).find(Boolean) : null;
  // every merge run of a lane has one stage name: RUN-1922 took PR #321 to main and read "followed by RUN-1949", the merge of #328
  if (later && !(carries(r.data.stage) && landedBetween(dlvsOf(dlvs, r.data.lane), r, later, { now }))) return goesOn('later', 'followed', later);
  const ruling = (r.review?.refs || []).find(x => /^(DEC|DIR|Q)-/.test(x));
  if (ruling) return { kind: 'ruling', id: ruling, outcome: null, words: `ruled in ${ruling}` };
  if (r.landed) return { kind: 'landed', id: null, outcome: null, words: `ruled landed: ${r.landed.why ?? ''}`.trim() };
  if (r.drop) return { kind: 'drop', id: null, outcome: null, words: `dropped: ${r.drop.why ?? ''}`.trim() };
  if (by) return { kind: 'meant', id: by.ruling ?? null, outcome: null, words: intentWords(by) };   // it waits, or it is over: its stopper said which
  const named = namedOf(r, ix);
  if (named) return goesOn('later', 'followed', named);
  return { kind: 'nothing', id: null, outcome: null, words: 'nothing followed' };
}

function ownOf(r, facts) {
  const f = r.data?.base ? facts?.runs?.[r.id] : null;
  if (!f || f.on_main === 'unknown') return { n: null, on_main: 'unknown', how: null, took: null, reachable: null };
  return { n: f.own ?? null, on_main: f.on_main, how: f.how ?? null, took: f.took ?? null, reachable: f.reachable ?? null };
}

// the newest open / parked deliverable of the run's branch or lane, not merged since its last DONE. Its `merged` field alone is an earlier round's
// too: from a lane's second round on, work that waited for its merge read "open a pull request, or drop them"
const dlvOf = (r, dlvs) => { const b = r.end?.branch, lane = r.data?.lane; return (dlvs || []).filter(x => x.kind === 'deliverable' && ['open', 'parked'].includes(x.state) && !mergeLatch(x)?.merged && ((b && x.data?.branch === b) || (lane && x.data?.lane === lane))).sort((a, b2) => idNum(b2.id) - idNum(a.id))[0] || null; };
// work-order W5 (PLAN 5.2): a deliverable carries only a branch origin has - the scan's row of it says local when only this machine has
// it (no row, no scan yet: not known as unpushed). Its push is the run's end's step (lanes.mjs landLane), the tick's the sweep
const unpushed = (d, rows) => !!d?.data?.branch && rowsOf(rows).name.get(d.data.branch)?.[1]?.where === 'local';
// the newest live run on r's lane or worktree (both lists newest first; a tie in id number goes to the earlier record)
function liveOn(r, ix, live) {
  const lane = r.data?.lane, wt = wkOf(ix, r), newer = (x, y) => ix.num.get(x) - ix.num.get(y) || ix.pos.get(y) - ix.pos.get(x);
  return [...(lane ? ix.byLane.get(lane) || [] : []), ...(wt ? ix.byWt.get(wt) || [] : [])].filter(x => x.id !== r.id && isLive(x, live)).reduce((y, x) => (!y || newer(x, y) > 0 ? x : y), null);
}
// the last later run whose start commit chains from r's end commit (the records' base -> end.head chain: no git here)
function builtOn(r, ix) {
  let head = r.end?.head, by = null; const rn = numOf(ix, r);
  for (const x of ix.endedAsc) if (ix.num.get(x) > rn && head && x.data?.base === head && x.end?.head) { by = x; head = x.end.head; }
  return by;
}
// what carries own commits that are not on main: a live run on the lane / worktree; the deliverable that has them (a: the one that answers for r, else the lane's newest), as the lane row
// asks it (lanestate.mjs keptOf, prWaits): held back, by its open PR, or awaiting its merge; a later run that built on them.
// A PR closed without a merge carries nothing -> { kind, id, words } | { id: null, words: why nothing does } | null
function carrierOf(r, { ix, a, branch, dlvs, live, rows, pr_rows }) {
  const lv = liveOn(r, ix, live);
  if (lv) return { kind: 'run', id: lv.id, words: `${lv.id} (${lv.state}) works on them` };
  const mine = a && !a.merged && !a.late && !a.dropped ? a : null, d = mine?.d ?? dlvOf(r, dlvs), no = d && wontLand(d);
  if (no) return { kind: 'deliverable', id: d.id, words: `${d.id} is ${no.kind}: ${no.why ?? 'no reason given'}` };
  const p = pr_rows?.[d?.id], shut = p?.state === 'closed' ? p.number : null, pr = [branch?.pr?.state === 'open' ? branch.pr.number : null, mine?.pr.n].find(n => n != null && n !== shut);
  if (pr != null) return { kind: 'pr', id: pr, words: `pull request #${pr} is open for them` };
  if (shut != null) return { id: null, words: `PR #${shut}${prWaits(p).what}` };
  if (d && !unpushed(d, rows)) return { kind: 'deliverable', id: d.id, words: `${d.id} waits for its merge` };
  const by = builtOn(r, ix);
  return by ? { kind: 'later', id: by.id, words: `${by.id} built on them (its end commit contains them)` } : null;
}

/**
 * runClosure(run, { items (loadState().items, object or array), facts (branches.json), rows (branchesView rows), dlvs (deliverable records),
 * pr_rows (GitHub's answers for their PRs: deliverables.mjs prRows), now, live (Set of live run ids, optional: a running / queued record counts as live anyway), cited (actedOn(items),
 * optional), home (homeOf(state); null = a solo dir) }) ->
 * { state, mark, words, why, reviewed, followed, own, branch, detached (its end names a commit and no branch: a merge run's worktree; false
 * beside a null branch: none on record), worktree, carried_by, checked_at } | null (the run has not ended).
 */
export function runClosure(run, { items = {}, facts = null, rows = [], dlvs = [], pr_rows = null, now = Date.now(), live = null, cited = null, home = null } = {}) {
  if (!run || !ENDED.includes(run.state)) return null;
  const ix = indexOf(items), rk = reviewKind(run, citedOf(ix, { cited })), rh = lastEv(run, ['review']);
  const reviewed = { kind: rk, by: rh ? rh.run ?? rh.by ?? null : null, refs: run.review?.refs || [] };
  const own = ownOf(run, facts), bname = run.end?.branch && run.end.branch !== 'HEAD' ? run.end.branch : null, row = bname ? rowsOf(rows).name.get(bname)?.[1] : null;
  const branch = bname ? { name: bname, exists: !!row, ahead: row?.ahead ?? null, behind: row?.behind ?? null, last_age_ms: row?.last ? now - row.last : null, pr: row?.pr ?? null } : null;
  const wk = wkOf(ix, run), wf = wk ? wtsOf(facts).get(wk)?.[1] : null;
  const wtRuns = wk ? ix.byWt.get(wk) || [] : [];   // newest first
  const liveIn = wtRuns.find(x => isLive(x, live)) || null, newestEnded = wtRuns.find(x => ENDED.includes(x.state));
  const worktree = wk ? { path: run.data.worktree, exists: !!wf && !wf.missing, dirty: wf?.dirty ?? null, live: liveIn?.id ?? null } : null;
  const at = Date.parse(facts?.at ?? ''), checked_at = Number.isFinite(at) ? { at: facts.at, age_ms: now - at, stale: now - at > CHECK_STALE_MS } : null;
  const done = run.end?.outcome === 'done', drop = run.drop || null, followed = followedOf(run, ix, dlvs, now);
  // its deliverable's answer, unless the scan's own is final (its commits on main by name and no merge of the lane reverted, or none made and nothing to review)
  const onMain = own.on_main === 'yes', a = (onMain && !reverts(dlvs, run.data?.lane)) || madeNone(run, own, rk === 'acted') ? null
    : answerIn(run, { ix, dlvs, scan: own, rows: pr_rows });
  const offMain = own.n > 0 && own.on_main === 'no', by = offMain ? carrierOf(run, { ix, a, branch: row, dlvs, live, rows, pr_rows }) : null, carried_by = by?.id != null ? by : null;
  // "nothing followed" is a word for work a badly ended run left open. RUN-2059 ended DONE, RUN-2064 merged it, and its row said it too
  const settled = state => done || ['closed', 'dropped', 'carried'].includes(state);
  const out = (state, words) => ({ state, mark: MARKS[state], words, why: whyOf(run), reviewed, followed: followed.kind === 'nothing' && settled(state) ? { ...followed, words: '' } : followed, own, branch, detached: !bname && !!run.end?.head, worktree, carried_by, checked_at });
  if (worktree?.exists && worktree.dirty > 0 && !liveIn && newestEnded?.id === run.id) return out('dirty', `${plural(worktree.dirty, 'uncommitted file')} in ${worktree.path}, no run uses it`);
  if (drop) return out('dropped', `dropped: ${drop.why ?? 'no reason given'}${bname ? `, kept on branch ${bname}` : ''}`);
  if (run.landed) return out('closed', `ruled landed: ${run.landed.why ?? 'no reason given'}`);
  if (a?.reverted) return out('off-main', `${a.pr.n != null ? `PR #${a.pr.n} merged` : 'merged on main'}, then reverted on main (${String(a.reverted.data?.commit ?? '?').slice(0, 7)})`);
  // nothing read of its own commits, and a later run's deliverable: RUN-303, killed 15 s after its start, read "landed as PR #29", the work of RUN-307
  if ((a?.merged || a?.late) && !onMain) return out('closed', `${own.on_main === 'none' ? 'made no commit; its lane ' : own.on_main === 'unknown' && !a.own ? 'its lane ' : ''}landed ${a.pr.n != null ? `as PR #${a.pr.n}` : 'on main'}${own.on_main === 'gone' ? ' (its branch was rewritten before the merge)' : ''}`);
  if (a?.dropped && !onMain) return out('dropped', a.d.state === 'superseded' ? `${a.d.id} superseded by ${a.dropped.data?.by ?? 'other work'}: ${a.dropped.data?.why ?? 'no reason given'}` : `${a.d.id} dropped: ${a.dropped.data?.why ?? 'no reason given'}`);
  if (own.on_main === 'gone' && own.n !== 0) return out('lost', `${own.n == null ? 'its end commit is' : plural(own.n, 'commit')} on no branch (reset or deleted)`);   // n null: the commit itself is gone
  const local = offMain && !by ? dlvOf(run, dlvs) : null, why = by?.words ?? (local ? `${local.id}'s branch ${local.data.branch} is not on origin - the run's end or the tick pushes it` : null);
  if (offMain) return out(carried_by ? 'carried' : 'off-main', why ? `${plural(own.n, 'commit')} not on main: ${why}` : uncarried(run, own.n));
  // merge-credit MC1-r2: work on main (branches.mjs runOnMain, the one answer) landed: nothing to review
  if (!done && rk !== 'acted') {
    const on = runOnMain(facts?.runs?.[run.id], run); if (on) return out('closed', on);
    if (followed.kind === 'resumed') return out('carried', `goes on as ${followed.id}`);   // its next session has the work, and nobody reviews this one (84 hand-offs read "waits for review" till their merge, 82 min at the median)
    if (ix.lanes.get(laneIdIn(run.data?.lane, home?.id))?.state !== 'archived') return out('waits-for-review', 'waits for review');   // nobody comes back to a run of an archived lane
  }
  if (own.on_main === 'none') return out('closed', run.data.base === (run.end?.head ?? facts?.runs?.[run.id]?.left) ? 'made no commit' : 'made no commit of its own');   // its only commits merged main in
  if (own.on_main === 'yes') return out('closed', `${plural(own.n ?? 0, 'commit')} on main${own.took?.pr ? `, taken by PR #${own.took.pr}` : own.took?.sha ? `, taken by ${own.took.sha.slice(0, 8)}` : own.how ? ` (${own.how})` : ''}`);
  // the run's own end speaks until a scan has read it, as on the lane row (dlvmerge.mjs ownSays)
  const says = own.on_main === 'unknown' ? ownSays(run, now) : null;
  if (says) return says === 'none' ? out('closed', 'made no commit') : out('unknown', 'its delivery is being recorded');
  return out('unknown', !run.data?.base ? 'start commit not recorded' : facts?.runs?.[run.id] && !run.end?.head && !facts.runs[run.id].left ? 'end commit not recorded' : 'not checked against git yet');
}

// ---------- S3: the standing check (SPEC 2.4) ----------
export const RESOLVE_BEHIND = 100;   // deliverables.mjs DEFAULTS.resolve_behind: the callers pass the project's deliverableConfig().resolve_behind
const RANK = { dirty: 0, lost: 1, 'far-behind': 2, 'off-main': 3, detached: 3 };
/**
 * unclosedWork(view (branchesView), { items, behind (deliverables.resolve_behind), now }) -> rows, worst first: uncommitted files with no
 * run, then lost, then far behind, then the rest by age (oldest first). Listed: a branch whose work is not on main, or a worktree with
 * uncommitted files or a detached HEAD off main, where no run is queued or running on it, no open PR carries it and no drop ruling covers its tip;
 * plus a branch more than `behind` behind main with unmerged work (a PR or a run does not make that one go; a drop ruling does).
 * A row: { name, kind branch|worktree, path, ahead, behind, dirty, age_ms, lane, run, kinds [dirty | lost | far-behind | off-main | detached],
 * rule unclosed-work | far-behind, acts [merge | pr | adopt | drop], why }.
 */
export function unclosedWork(view, { items = {}, behind = RESOLVE_BEHIND, now = Date.now() } = {}) {
  const runs = (Array.isArray(items) ? items : Object.values(items)).filter(i => i.kind === 'run');
  const lastRun = x => x.run?.id ?? runs.filter(r => x.kind === 'branch' && r.end?.branch === x.name).sort((a, b) => idNum(b.id) - idNum(a.id))[0]?.id ?? null;
  const out = [];
  for (const x of view?.rows || []) {
    if (x.dropped) continue;
    const wt = x.worktree && !x.worktree.missing && !x.worktree.primary ? x.worktree : null, off = x.kind === 'branch' && !x.merged && (x.ahead ?? 1) > 0;
    const carried = !!x.live || x.pr?.state === 'open', far = off && !x.unrelated && Number.isFinite(x.behind) && x.behind > behind;
    const kinds = [];
    if (!x.live && wt?.dirty > 0) kinds.push('dirty');
    if (!carried && off && x.state === 'lost') kinds.push('lost');
    if (far) kinds.push('far-behind');
    if (!carried && off && x.state !== 'lost') kinds.push('off-main');
    if (!x.live && x.kind === 'worktree' && wt && !x.merged) kinds.push('detached');
    if (!kinds.length) continue;
    const acts = x.kind !== 'branch' ? [] : x.unrelated ? ['drop'] : [...(off && x.lane ? ['merge'] : []), ...(off && !x.pr ? ['pr'] : []), ...(!x.lane ? ['adopt'] : []), 'drop'];
    const words = [wt?.dirty > 0 ? plural(wt.dirty, 'uncommitted file') : null, off ? (x.unrelated ? 'shares no commit with main' : `+${x.ahead ?? '?'} / -${x.behind ?? '?'} off main`) : null,
      far ? `more than ${behind} behind` : null, kinds.includes('lost') ? x.why : null, kinds.includes('detached') ? 'detached HEAD' : null].filter(Boolean).join(', ');
    out.push({ name: x.name, kind: x.kind, path: wt?.path ?? null, ahead: x.ahead ?? null, behind: x.behind ?? null, dirty: wt?.dirty ?? null, age_ms: Number.isFinite(x.last) ? now - x.last : null,
      lane: x.lane?.name ?? null, run: lastRun(x), kinds, rule: far && kinds.length === 1 ? 'far-behind' : 'unclosed-work', acts, why: x.unrelated ? `${words}, so no pull request can carry it` : `${words}; ${x.pr ? `PR #${x.pr.number} ${x.pr.state === 'open' ? 'is open for it' : `(${x.pr.state ?? 'state not read'}) does not carry it`}` : x.pr_unread ? 'its pull request is not read' : 'nothing carries it'}` });
  }
  const rank = r => Math.min(...r.kinds.map(k => RANK[k]));
  return out.sort((a, b) => rank(a) - rank(b) || (b.age_ms ?? -1) - (a.age_ms ?? -1) || String(a.name).localeCompare(String(b.name)));
}
/** a row's act as the command that does it (the digest line, CHECKIN.md) */
export const unclosedActs = r => r.acts.map(a => ({ merge: `queue its merge (lane ${r.lane})`, pr: 'open its PR', adopt: `norn branches adopt ${r.name} [--lane L]`,
  drop: `norn branches drop ${r.name} --why W` }[a]));
