// run-closure S1 (SPEC-run-closure 2.2): the closure of an ended run and of a lane, from the records and the cached git facts only.
// Pure: no fs, no git. The git half is branches.json's `runs` section (branches.mjs scanRuns, run by the detached refresh), keyed by
// run id: { own, on_main: none | yes | no | gone | unknown, how, took, reachable }. The run's own commits are the ones it made (gitfacts
// ownRevs, counted by scanRuns): past data.base and past main as it was when the run ended, merges left out - main fast-forwarded or
// merged in during the run is not its work. A run with no recorded base (data.base) reads unknown, never green, and nothing infers one.
// The state, first match wins:
//   dirty             its worktree has uncommitted files, no live run uses it, it is the worktree's newest ended run   square, amber
//   lost              own commits exist and are on no branch (a reset, a deleted branch)                                 triangle, red
//   off-main          own commits not on main, no PR / run / deliverable has them, no drop ruling                               triangle, red
//   carried           own commits not on main, something carries them (a live run on the lane / worktree, an open PR,   arrow in a ring, blue
//                     a deliverable awaiting merge, a later run whose start chains from this run's end commit)
//   waits-for-review  ended without DONE, no acted review                                                               words only
//   dropped           a drop ruling (the run event `drop`)                                                               ring, muted
//   closed            made no commit (of its own), or all own commits on main; reviewed or DONE; no dirt                 check in a ring, green
//   unknown           no start commit recorded (or no git facts for it yet): what closed would be, never green          words only
// Green needs `own` (the run's recorded range), never the branch's ahead count: a run stopped before it did anything reads
// "made no commit", work removed by a reset reads lost.
// reviewKind / actedOn: the one copy (the digest imports them).
// S3 (SPEC 2.4): unclosedWork(view) - the standing check over branchesView: every branch and worktree whose work nothing carries, and
// every far-behind branch with unmerged work; `norn branches --unclosed` and the digest read the one function.
import { normRepo, homeOfId, laneIdIn, laneNameIn } from './records.mjs';
import { says as plural } from './collide.mjs';
import { firstReason } from './waitwords.mjs';
import { holdsStarts } from './pausemode.mjs';

const ENDED = ['exited', 'killed', 'lost'];
const LIVE = ['running', 'queued', 'claimed'];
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

const lastEv = (r, evs) => [...(r.history || [])].reverse().find(h => evs.includes(h.ev)) || null;
const isLive = (r, live) => !!r && (LIVE.includes(r.state) || !!live?.has(r.id));
// the end reason as the Runs row says it today (agents.mjs stopOf): the last end / lost / kill event
const whyOf = r => { const h = lastEv(r, ['end', 'lost', 'kill']); return h ? { ev: h.ev, by: h.by ?? null, outcome: h.data?.outcome ?? null, why: h.data?.why ?? null } : null; };

// dash-speed S1a: the records indexed once per items object, so a closure per lane and per run is a few Map lookups, not a scan of every
// record (O(lanes x items) made /api/lanes take seconds). Keyed by the object itself: the records fold makes a new one on every change.
// Each list keeps the order its old filter + stable sort gave: the original order inside one id number.
const INDEX = new WeakMap(), FACTS = new WeakMap(), ROWS = new WeakMap();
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
    lanes: firstBy(all, i => (i.kind === 'lane' ? i.data?.name : undefined)), cited: null };
  if (memo) INDEX.set(items, ix);
  return ix;
}
const numOf = (ix, r) => (ix.num.has(r) ? ix.num.get(r) : idNum(r.id));
const wkOf = (ix, r) => (ix.wk.has(r) ? ix.wk.get(r) : key(r.data?.worktree));
const citedOf = (ix, ctx) => ctx.cited || (ix.cited ??= actedOn(ix.all));
/** facts.worktrees by path key: the first of each, as a find gives */
const wtsOf = facts => { const ws = facts?.worktrees || []; if (!FACTS.has(ws)) FACTS.set(ws, firstBy(ws, w => key(w.path))); return FACTS.get(ws); };
/** the branch rows by name and by lane name: [index, row] of the first of each */
const rowsOf = rows => {
  const rs = rows || []; if (!ROWS.has(rs)) ROWS.set(rs, { name: firstBy(rs, x => (x.kind === 'branch' ? x.name : undefined)), lane: firstBy(rs, x => (x.kind === 'branch' ? x.lane?.name : undefined)) });
  return ROWS.get(rs);
};

function followedOf(r, ix) {
  const nx = r.resume?.next && ix.byId.get(r.resume.next);
  if (nx) return { kind: 'resumed', id: nx.id, outcome: nx.end?.outcome ?? nx.state, words: `resumed by ${nx.id} (${nx.end?.outcome ?? nx.state})` };
  const n = numOf(ix, r), later = r.data?.lane ? (ix.byLaneStage.get(r.data.lane)?.get(r.data?.stage) || []).find(x => ix.num.get(x) > n) : null;
  if (later) return { kind: 'later', id: later.id, outcome: later.end?.outcome ?? later.state, words: `followed by ${later.id} (${later.end?.outcome ?? later.state})` };
  const h = lastEv(r, ['review']), ruling = (r.review?.refs || []).find(x => /^(DEC|DIR|Q)-/.test(x));
  if (ruling) return { kind: 'ruling', id: ruling, outcome: null, words: `ruled in ${ruling}${h?.run ? ` (review by ${h.run})` : ''}` };
  if (r.landed) return { kind: 'landed', id: null, outcome: null, words: `ruled landed: ${r.landed.why ?? ''}`.trim() };
  if (r.drop) return { kind: 'drop', id: null, outcome: null, words: `dropped: ${r.drop.why ?? ''}`.trim() };
  return { kind: 'nothing', id: null, outcome: null, words: 'nothing followed' };
}

function ownOf(r, facts) {
  const f = r.data?.base ? facts?.runs?.[r.id] : null;
  if (!f || f.on_main === 'unknown') return { n: null, on_main: 'unknown', how: null, took: null, reachable: null };
  return { n: f.own ?? null, on_main: f.on_main, how: f.how ?? null, took: f.took ?? null, reachable: f.reachable ?? null };
}

// what carries own commits that are not on main: a live run on the lane / worktree; an open PR; a deliverable awaiting merge; a
// later run whose start commit chains from this run's end commit (the records' base -> end.head chain: no git here)
function carrierOf(r, { ix, branch, dlvs, live }) {
  const lane = r.data?.lane, wt = wkOf(ix, r), rn = numOf(ix, r);
  // the newest live run on its lane or worktree (both lists newest first; a tie in id number goes to the earlier record)
  const lv = [...(lane ? ix.byLane.get(lane) || [] : []), ...(wt ? ix.byWt.get(wt) || [] : [])].filter(x => x.id !== r.id && isLive(x, live))
    .reduce((a, x) => (!a || ix.num.get(x) > ix.num.get(a) || (ix.num.get(x) === ix.num.get(a) && ix.pos.get(x) < ix.pos.get(a)) ? x : a), null);
  if (lv) return { kind: 'run', id: lv.id, words: `${lv.id} (${lv.state}) works on them` };
  if (branch?.pr?.state === 'open') return { kind: 'pr', id: branch.pr.number, words: `pull request #${branch.pr.number} is open for them` };
  const b = r.end?.branch, d = (dlvs || []).filter(x => x.kind === 'deliverable' && ['open', 'parked'].includes(x.state) && !x.merged && ((b && x.data?.branch === b) || (lane && x.data?.lane === lane)))
    .sort((a, b2) => idNum(b2.id) - idNum(a.id))[0];
  if (d) return { kind: 'deliverable', id: d.id, words: `${d.id} waits for its merge` };
  let head = r.end?.head, by = null;
  for (const x of ix.endedAsc) if (ix.num.get(x) > rn && head && x.data?.base === head && x.end?.head) { by = x; head = x.end.head; }
  return by ? { kind: 'later', id: by.id, words: `${by.id} built on them (its end commit contains them)` } : null;
}

/**
 * runClosure(run, { items (loadState().items, object or array), facts (branches.json), rows (branchesView rows), dlvs (deliverable records),
 * now, live (Set of live run ids, optional: a running / queued record counts as live anyway), cited (actedOn(items), optional) }) ->
 * { state, mark, words, why, reviewed, followed, own, branch, worktree, carried_by, checked_at } | null (the run has not ended).
 */
const NO_CARRIER = 'no pull request, no run - open a pull request, or drop them';
export function runClosure(run, { items = {}, facts = null, rows = [], dlvs = [], now = Date.now(), live = null, cited = null } = {}) {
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
  const offMain = own.n > 0 && own.on_main === 'no', carried_by = offMain ? carrierOf(run, { ix, branch: row, dlvs, live }) : null;
  const done = run.end?.outcome === 'done', drop = run.drop || null;
  const out = (state, words) => ({ state, mark: MARKS[state], words, why: whyOf(run), reviewed, followed: followedOf(run, ix), own, branch, worktree, carried_by, checked_at });
  if (worktree?.exists && worktree.dirty > 0 && !liveIn && newestEnded?.id === run.id) return out('dirty', `${plural(worktree.dirty, 'uncommitted file')} in ${worktree.path}, no run uses it`);
  if (own.on_main === 'gone' && own.n !== 0) return out('lost', `${own.n == null ? 'its end commit is' : plural(own.n, 'commit')} on no branch (reset or deleted)`);   // n null: the commit itself is gone
  // owner 2026-12-02 (MAIL-a-558): plain words - what is missing and the act, never "nothing carries them"
  if (offMain && !carried_by && !drop) return out('off-main', `${plural(own.n, 'commit')} not on main: ${NO_CARRIER}`);
  if (offMain && carried_by) return out('carried', `${plural(own.n, 'commit')} not on main: ${carried_by.words}`);
  if (!done && rk !== 'acted' && !drop) return out('waits-for-review', 'waits for review');   // S3: a drop ruling is the act on it
  if (drop) return out('dropped', `dropped: ${drop.why ?? 'no reason given'}${bname ? `, kept on branch ${bname}` : ''}`);
  if (own.on_main === 'none') return out('closed', run.data.base === run.end?.head ? 'made no commit' : 'made no commit of its own');   // its only commits merged main in
  if (own.on_main === 'yes') return out('closed', `${plural(own.n ?? 0, 'commit')} on main${own.took?.pr ? `, taken by PR #${own.took.pr}` : own.took?.sha ? `, taken by ${own.took.sha.slice(0, 8)}` : own.how ? ` (${own.how})` : ''}`);
  return out('unknown', own.on_main === 'unknown' && !run.data?.base ? 'start commit not recorded' : 'not checked against git yet');
}

/**
 * laneClosure(lane (a LANE record or its name), { items, facts, rows, dlvs, now, live }) -> { lane, branch (its branchesView row) | null,
 * worktree, run (the closure of its newest ended run) | null, runs (each ended run's state), live (a live run id | null), ready, why, state,
 * only_review, mark, words, cell_state (S4: the Lanes row's cell) }. ready (archive) = branch merged or 0 ahead, no uncommitted files, every ended run closed or dropped, nothing live (SPEC 2.3).
 * state = closed (ready) | dropped (its newest run or its branch tip ruled dropped, no dirt, nothing live) | open. only_review = the one
 * thing between it and ready is the review of runs that left nothing off main (the tick waits for that review, lifecycle.mjs laneRules).
 * ctx.home ({ id, bare_home }: records.mjs homeOf of this state dir; none = a solo dir): a lane of another home is never ready here.
 */
export function laneClosure(lane, ctx = {}) {
  const ix = indexOf(ctx.items), me = ctx.home?.id ? ctx.home : null;
  // RM-b-87 S7: a lane of another home (its id names that home, as the Lanes page's "on a" chip tells it) runs there: its runs, worktree and
  // branch are that home's, so finding no reason against it here proves nothing - and archiving it is that home's act
  const at = me ? homeOfId(typeof lane === 'string' ? laneIdIn(lane, me.id) : lane?.id, me.bare_home) : null, away = !!at && at !== me.id;
  const name = typeof lane === 'string' ? lane : away ? laneNameIn(lane.id, me.id) : lane?.data?.name ?? String(lane?.id || '').replace(/^L:(?:[^/]+\/)?/, '');
  if (away) return awayClosure(name, at, ix.byLane.get(name) || [], ctx.live);
  const rec = typeof lane === 'string' ? ix.lanes.get(name)?.[1] || null : lane;
  const mine = ix.byLane.get(name) || [];   // newest first
  const cited = citedOf(ix, ctx), c = { ...ctx, cited };
  const ended = mine.filter(r => ENDED.includes(r.state)), closures = ended.map(r => ({ id: r.id, ...runClosure(r, c) }));
  const liveRun = mine.find(r => isLive(r, ctx.live)) || null;
  const bname = rec?.data?.branch || ended.find(r => r.end?.branch && r.end.branch !== 'HEAD')?.end.branch || null;
  const rs = rowsOf(ctx.rows), byLane = rs.lane.get(name), byName = bname ? rs.name.get(bname) : null;   // the first row of either
  const branch = (byLane && byName ? (byLane[0] < byName[0] ? byLane : byName) : byLane || byName)?.[1] || null;
  const wt = rec?.data?.worktree || mine.find(r => r.data?.worktree)?.data.worktree || null, wf = wt ? wtsOf(ctx.facts).get(key(wt))?.[1] : null;
  const worktree = wt ? { path: wt, exists: !!wf && !wf.missing, dirty: wf?.dirty ?? null } : null;
  const why = [], other = [];
  const ahead = branch && !(branch.merged || branch.ahead === 0), dirt = worktree?.exists && worktree.dirty !== 0;
  if (ahead) why.push(`branch ${branch.name} is ${branch.ahead ?? '?'} ahead of main and not merged`);
  if (dirt) why.push(worktree.dirty == null ? `worktree ${wt} not checked` : `${plural(worktree.dirty, 'uncommitted file')} in ${wt}`);
  for (const x of closures) if (!['closed', 'dropped'].includes(x.state)) (x.state === 'waits-for-review' && ['none', 'yes'].includes(x.own?.on_main) ? other : why).push(`${x.id} is ${x.state}`);
  if (liveRun) why.push(`${liveRun.id} is ${liveRun.state}`);
  const ready = !why.length && !other.length, dropped = !ready && !dirt && !liveRun && (closures[0]?.state === 'dropped' || !!branch?.dropped);
  const run = closures[0] ? runClosure(ended[0], c) : null;
  // S4: the Lanes row's cell (mark + words): ready = the check; uncommitted files = the square, never the check; work off main that
  // no live run, no open PR, no drop ruling has (the plain words: what is missing, the act) = the triangle; else its newest ended run's
  const cell = dirt && worktree.dirty > 0 ? { state: 'dirty', mark: MARKS.dirty, words: `${branch ? `${branch.ahead ?? '?'} ahead, ` : ''}${plural(worktree.dirty, 'uncommitted file')}` }
    : ahead && !liveRun && branch.pr?.state !== 'open' && !branch.dropped ? { state: 'off-main', mark: MARKS['off-main'], words: `${branch.ahead == null ? 'commits' : plural(branch.ahead, 'commit')} not on main: ${NO_CARRIER}` }
    : dropped ? { state: 'dropped', mark: MARKS.dropped, words: run?.state === 'dropped' ? run.words : `dropped${branch?.dropped?.why ? `: ${branch.dropped.why}` : ''}` }
    : run ? { state: run.state, mark: run.mark, words: run.words } : null;
  return { lane: name, branch, worktree, run, runs: closures.map(x => ({ id: x.id, state: x.state })), live: liveRun?.id ?? null,
    nothing_lost: ready, why: [...why, ...other], state: ready ? 'closed' : dropped ? 'dropped' : 'open', only_review: !why.length && other.length > 0, mark: cell?.mark ?? null, words: cell?.words ?? null, cell_state: cell?.state ?? null };
}

// ---------- lane-words S1 (owner 2026-12-02): the lane's one line - is it running; if not, why, and who moves it next ----------
// From the records only (+ the fill walk's rows and the pause in force, when the caller read them); first match wins:
//   running   a live run                                               RUN-n running (stage S)                                nobody
//   paused    queued, held by a PAUSED file                            paused by <by>: RUN-n queued                           that person
//   parked    queued, held by Norn (usage, slots, after, collide ...)  parked: RUN-n queued, held by <what> | waits for <what>  Norn
//             (a hold only a ruling or your answer clears names that: the controller / you)
//   failed    the newest ended run lost, killed, red on its Done check or without a result   RUN-n failed: <reason>     the controller
//   stopped   it stopped / handed off, no ruling took it to main      RUN-n stopped: <why>; waits for the controller's ruling | for YOU: Q-n
//   idle      its stage is on main, a next one known (roadmap item open, a brief not queued)  idle: S landed as <sha>, DEC-n; next stage not queued
//   finished  the roadmap item done or the lane dropped, nothing off main: the one state that offers Archive (an act, never advice)   owner
// A newest ended run whose commits are on main adds "S landed as <sha>, DEC-n" (`landed`: the ruling's sha, else the git facts').
const SLOT_CODES = ['kept', 'ceiling', 'reserved', 'share', 'cap', 'busy'];
const WHO = { nobody: '', norn: 'Norn resumes it by itself', controller: 'the controller moves it next', owner: 'you move it next', unrecorded: 'whoever set the PAUSED file resumes it' };
/** a laneSays answer as one line: the words, then who moves it next */
export const saysLine = s => (!s ? '' : `${s.words}${s.who === 'nobody' ? '' : ` - ${WHO[s.who] ?? `${s.who} resumes it`}`}`);
const RULING = /\b(?:DEC|DIR)-(?:[a-z][a-z0-9]{0,15}-)?\d+\b/;
const firstLine = s => String(s ?? '').split(/\r?\n/)[0].replace(/\s+/g, ' ').trim();
const short = (s, n = 100) => { const t = firstLine(s); return t.length > n ? `${t.slice(0, n - 3)}...` : t; };
// the fill walk's first reason for a queued run (waitwords.mjs firstReason: what only you can clear first) -> { words, who } | { paused }
// no row (the walk not read yet, or not for this run): a PAUSED file that holds starts still names its setter; else the hold is unread
function holdOf(row, pause) {
  if (!row) return holdsStarts(pause) ? { paused: true, by: pause.by ?? null } : { words: 'its hold not read yet', who: 'norn' };
  const f = row.ready ? null : firstReason(row);
  if (!f) return { words: row.ready ? 'starts at the next fill' : null, who: 'norn' };
  if (f.code === 'paused') return { paused: true, by: pause?.by ?? null };
  if (f.code === 'usage') return { words: /RATE_OK=0/.test(f.term) ? 'held by the usage rate cap' : `held by the usage guard (${f.text.replace(/^held: /, '')})`, who: 'norn' };
  if (SLOT_CODES.includes(f.code)) return { words: 'held by the slots', who: 'norn' };
  const who = f.code === 'ruling' || f.code === 'refused' || f.code === 'unknown' ? 'controller' : f.code === 'login' || /\banswer\b/.test(f.fix ?? '') ? 'owner' : 'norn';
  return { words: f.text, who };
}
function landedOf(r, cl) {
  const own = cl?.own, git = own?.on_main === 'yes' ? (own.took?.sha ? own.took.sha.slice(0, 8) : own.took?.pr ? `PR #${own.took.pr}` : 'main') : null;
  if (!r.landed && !git) return null;
  const ruling = String(r.landed?.why ?? '').match(RULING)?.[0] ?? (r.review?.refs || []).find(x => RULING.test(x)) ?? null;
  return { run: r.id, stage: r.data?.stage ?? null, sha: r.landed?.sha ?? (git === 'main' ? null : git), ruling };
}
const landedWords = l => `${l.stage ?? l.run} landed ${l.sha ? `as ${l.sha}` : 'on main'}${l.ruling ? `, ${l.ruling}` : ''}`;
const linksLane = (i, name) => (i.links || []).some(x => x === `lane:${name}` || String(x).endsWith(`/${name}`) && String(x).startsWith('lane:'));
const ROAD_DONE = ['shipped', 'dropped'];   // roadmap.mjs derive: the item's work is out (or given up); any other status = still open
/**
 * laneSays(lane, { ...laneClosure's ctx, queue (the fill walk's rows: runs.mjs readiness [{ id, ready, terms }]) | null, pause (pausemode.mjs
 * readPause) | null, roadmap (the derived items, roadmap.mjs itemsOf(buildTree): [{ id, links, status }]; [] = the project has none; null = not
 * read: never finished then) }) -> { lane, state, words, who, run, landed, archive }. who: nobody | norn | controller | owner | the person who
 * paused | unrecorded; archive: true only when finished.
 */
export function laneSays(lane, ctx = {}) {
  const ix = indexOf(ctx.items), c = laneClosure(lane, ctx), name = c.lane, mine = (ix.byLane.get(name) || []).filter(r => r.data?.role !== 'helper' && r.data?.kind !== 'checkin');
  const ended = mine.filter(r => ENDED.includes(r.state)), last = ended[0] || null, cl = last ? runClosure(last, { ...ctx, cited: citedOf(ix, ctx) }) : null;
  const landed = last ? landedOf(last, cl) : null, tail = landed ? `; ${landedWords(landed)}` : '';
  const out = (state, words, who, run = null) => ({ lane: name, state, words, who, run, landed, archive: state === 'finished' });
  const live = mine.find(r => r.state === 'running' || r.state === 'claimed');
  if (live) return out('running', `${live.id} running${live.data?.stage ? ` (stage ${live.data.stage})` : ''}`, 'nobody', live.id);
  const qs = mine.filter(r => r.state === 'queued'), q = qs.find(r => (ctx.queue || []).some(x => x.id === r.id)) ?? qs[0];
  if (q) {
    const h = holdOf((ctx.queue || []).find(x => x.id === q.id) ?? null, ctx.pause);
    if (h.paused) return out('paused', `paused ${h.by ? `by ${h.by}` : '(the PAUSED file names no one)'}: ${q.id} queued${tail}`, h.by ?? 'unrecorded', q.id);
    return out('parked', `parked: ${q.id} queued${h.words ? `, ${h.words}` : ''}${tail}`, h.who, q.id);
  }
  const qn = ix.all.filter(i => i.kind === 'question' && i.state === 'open' && i.data?.lane === name);
  const ownerQ = qn.find(i => i.data?.owner_only), notQueued = qn.some(i => i.data?.ask?.kind === 'not-queued');
  const road = Array.isArray(ctx.roadmap) ? ctx.roadmap.filter(i => linksLane(i, name)) : null;
  const nextKnown = notQueued || !!road?.some(i => !ROAD_DONE.includes(i.status)), atRisk = ['dirty', 'off-main', 'lost'].includes(c.cell_state);
  if (!last) return out('idle', `idle: no run yet${nextKnown ? '; next stage not queued' : ''}`, 'controller');
  const kill = lastEv(last, ['kill']), oc = last.end?.outcome;
  const failed = last.state === 'lost' ? 'lost (no heartbeat)' : last.state === 'killed' ? `killed${kill?.by ? ` by ${kill.by}` : ''}`
    : last.end?.dod?.ok === false ? short(last.end.why ?? 'Done check failed') : !['done', 'stopped', 'handoff'].includes(oc) ? `ended without a result (${oc ?? 'no outcome'})` : null;
  if (failed) return out('failed', `${last.id} failed: ${failed}`, 'controller', last.id);
  const dropped = !!last.drop || c.state === 'dropped', word = oc === 'handoff' ? 'handed off' : oc;
  const ruled = !!last.landed || (cl?.reviewed?.refs || []).some(x => RULING.test(x)) || cl?.reviewed?.kind === 'acted', onMain = !!landed || cl?.own?.on_main === 'none';
  if (oc !== 'done' && !dropped && !(ruled && onMain)) {
    const wait = ownerQ ? { w: `waits for YOU: ${ownerQ.id}`, who: 'owner' } : { w: "waits for the controller's ruling", who: 'controller' };
    return out('stopped', `${last.id} ${word}: ${short(last.end?.why ?? 'no reason given')}; ${wait.w}${tail}`, wait.who, last.id);
  }
  if (atRisk || (oc === 'done' && !onMain && !dropped)) return out('stopped', `${last.id} ${word}: ${c.words ?? cl?.words ?? 'not checked against git yet'}`, cl?.state === 'carried' ? 'norn' : 'controller', last.id);
  const done = landed ? landedWords(landed) : `${last.data?.stage ?? last.id} made no commit`;
  if (!dropped && nextKnown) return out('idle', `idle: ${done}; next stage not queued`, 'controller', last.id);
  if (!dropped && !road) return out('idle', `idle: ${done}; next stage unknown (the roadmap is not read yet)`, 'controller', last.id);
  return out('finished', 'finished', 'owner', last.id);
}

// another home's lane (laneClosure): never nothing_lost here; its words say where it is and the runs this home knows of it (typed a/x here)
function awayClosure(name, home, runs, live) {
  const n = {}; for (const r of runs) { const k = isLive(r, live) ? (r.state === 'running' ? 'running' : 'queued') : ENDED.includes(r.state) ? 'ended' : null; if (k) n[k] = (n[k] || 0) + 1; }
  const known = ['running', 'queued', 'ended'].filter(k => n[k]).map(k => `${plural(n[k], 'run')} ${k}`).join(', ');
  return { lane: name, branch: null, worktree: null, run: null, runs: [], live: runs.find(r => isLive(r, live))?.id ?? null, nothing_lost: false,
    why: [`a lane of home ${home}: it runs there, and archiving it is that home's act`], state: 'open', only_review: false, mark: null, words: `at home ${home}${known ? `: ${known}` : ''}`, cell_state: 'away' };
}

// ---------- S3: the standing check (SPEC 2.4) ----------
export const RESOLVE_BEHIND = 100;   // deliverables.mjs DEFAULTS.resolve_behind: the callers pass the project's deliverableConfig().resolve_behind
const RANK = { dirty: 0, lost: 1, 'far-behind': 2, 'off-main': 3, detached: 3 };
/**
 * unclosedWork(view (branchesView), { items, behind (deliverables.resolve_behind), now }) -> rows, worst first: uncommitted files with no
 * run, then lost, then far behind, then the rest by age (oldest first). Listed: a branch whose work is not on main, or a worktree with
 * uncommitted files or a detached HEAD, where no run is queued or running on it, no open PR carries it and no drop ruling covers its tip;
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
    const carried = !!x.live || x.pr?.state === 'open', far = off && Number.isFinite(x.behind) && x.behind > behind;
    const kinds = [];
    if (!x.live && wt?.dirty > 0) kinds.push('dirty');
    if (!carried && off && x.state === 'lost') kinds.push('lost');
    if (far) kinds.push('far-behind');
    if (!carried && off && x.state !== 'lost') kinds.push('off-main');
    if (!x.live && x.kind === 'worktree' && wt) kinds.push('detached');
    if (!kinds.length) continue;
    const acts = x.kind !== 'branch' ? [] : [...(off && x.lane ? ['merge'] : []), ...(off && !x.pr ? ['pr'] : []), ...(!x.lane ? ['adopt'] : []), 'drop'];
    const words = [wt?.dirty > 0 ? plural(wt.dirty, 'uncommitted file') : null, off ? `+${x.ahead ?? '?'} / -${x.behind ?? '?'} off main` : null,
      far ? `more than ${behind} behind` : null, kinds.includes('lost') ? x.why : null, kinds.includes('detached') ? 'detached HEAD' : null].filter(Boolean).join(', ');
    out.push({ name: x.name, kind: x.kind, path: wt?.path ?? null, ahead: x.ahead ?? null, behind: x.behind ?? null, dirty: wt?.dirty ?? null, age_ms: Number.isFinite(x.last) ? now - x.last : null,
      lane: x.lane?.name ?? null, run: lastRun(x), kinds, rule: far && kinds.length === 1 ? 'far-behind' : 'unclosed-work', acts, why: `${words}; nothing carries it` });
  }
  const rank = r => Math.min(...r.kinds.map(k => RANK[k]));
  return out.sort((a, b) => rank(a) - rank(b) || (b.age_ms ?? -1) - (a.age_ms ?? -1) || String(a.name).localeCompare(String(b.name)));
}
/** a row's act as the command that does it (the digest line, CHECKIN.md) */
export const unclosedActs = r => r.acts.map(a => ({ merge: `queue its merge (lane ${r.lane})`, pr: 'open its PR', adopt: `META branches adopt ${r.name} [--lane L]`,
  drop: `META branches drop ${r.name} --why W` }[a]));
