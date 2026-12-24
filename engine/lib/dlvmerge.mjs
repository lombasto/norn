// DLV-MERGED-TRUTH: THE merge state of a deliverable (judge), the per-repo git scanner it reads, and (LANE-TRUTH) the one shipped
// rule of a deliverable record (landedOf), and the verdict facts at its done tip (doneTipOf, verdictOf, wontLand: intents.mjs reads them,
// and runs.mjs imports intents.mjs). Kept apart from deliverables.mjs
// so after.mjs (`--after dlv:`) and records.mjs (the lane archive guard) use the same rule without an import cycle: this module
// imports git helpers, path spelling and the run's end time (runchain.mjs, a leaf) only, never the records.
import { scanRepo, makeGit, pruneCache, workOnMain, contentOnMain, goneTip } from './dlvgit.mjs';
import { pathKey } from './config.mjs';
import { idNum } from './nid.mjs';
import { endMs, runEndMs } from './runchain.mjs';

export const fwd = p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
export const sameRepo = (a, b) => pathKey(a) === pathKey(b);   // the same repo in any spelling (8.3 short name, link, case)
export const lastEv = (it, evs) => [...it.history].reverse().find(h => evs.includes(h.ev)) || null;
/** the tip a deliverable's last DONE left: what the controller reviews (the queue's own update merge moves the branch, never this) */
export const doneTipOf = it => (lastEv(it, ['done']) ?? it).data?.tip || null;
/** Q-b-223: an accept belongs to the reviewed DONE tip. A refusal holds the deliverable until a later DONE at a different tip
 *  is accepted. Replay in record order: a later DONE expires that acceptance without reviving the refusal. */
export function verdictOf(it) {
  let tip = it.data.tip, v = null;
  for (const h of it.history) {
    if (h.ev === 'done') {
      tip = h.data?.tip;
      if (v?.ev === 'accept' && v.data.tip !== tip) v = null;
    } else if (h.ev === 'refuse') v = h;
    else if (h.ev === 'accept' && tip && h.data?.tip === tip && !(v?.ev === 'refuse' && v.data.tip === tip)) v = h;
  }
  return v ? { ev: v.ev, tip: v.data.tip, why: v.data.why ?? null, by: v.by, at: v.ts } : null;
}
/** RM-a-136: why a deliverable will not land at its current tip -> { kind: dropped | parked | refused, why[, tip] } | null. Dropped is
 *  terminal, parked set aside by the owner, refused until a newer tip is accepted. collide.mjs's land-first wait waits for none of them */
export function wontLand(it) {
  if (it.state === 'dropped' || it.state === 'parked') return { kind: it.state, why: lastEv(it, [it.state === 'dropped' ? 'drop' : 'park'])?.data?.why ?? null };
  const v = verdictOf(it);
  return v?.ev === 'refuse' ? { kind: 'refused', tip: v.tip, why: v.why } : null;
}

// the scanner for one repo, cached in cache[repo]; returns the scan + prime(items) (git-perf S1: the tips of every item asked about
// in one batch per repo, before the rows are judged one by one) + a finish() that prunes
export function repoScanner({ cfg, cache, git, install, keep }) {
  const scans = new Map();
  const get = repo => {
    const key = fwd(repo).toLowerCase();
    if (!scans.has(key)) {
      const own = sameRepo(repo, cfg.repo);
      const c = cache[key] ||= {};
      let s = null;
      try { s = scanRepo(repo, { main: own ? cfg.main : 'main', remote: cfg.remote, cache: c, git, native: own ? cfg.native : null, installed: own && install ? install.commits : [], history: own ? cfg.history || [] : [] }); } catch { s = null; }
      scans.set(key, { repo, s, c, tips: [], want: [], keep });
    }
    return scans.get(key);
  };
  const originOf = (s, main) => s.refs.get(`refs/remotes/${cfg.remote || 'origin'}/${main}`)?.sha || null;
  const prime = items => {
    const by = new Map();
    for (const it of items) { const t = lastEv(it, ['done'])?.data?.tip || it.data?.tip; if (t) by.set(it.data.repo, [...(by.get(it.data.repo) || []), t]); }
    for (const [repo, tips] of by) { const sc = get(repo); if (sc.s) sc.s.present(tips, [sc.s.mainSha, originOf(sc.s, mainOf(cfg, repo)), ...sc.s.installed, ...sc.s.history]); }
  };
  const finish = () => { for (const { s, c, tips } of scans.values()) if (s) pruneCache(c, { mainSha: s.mainSha, keepBases: [...s.installed, ...s.history, originOf(s, cfg.main)], tips: [...tips, ...[...s.refs.values()].map(r => r.sha)] }); };
  return { get, prime, finish, scans: () => scans.values() };
}

const mainOf = (cfg, repo) => (sameRepo(repo, cfg.repo) ? cfg.main : 'main');
// META-DLV-LANDED: is the WORK of a tip that is no ancestor of main on main (rebase / squash / merged, then main merged into the branch)?
// The one rule of dlvgit.mjs workOnMain, cached per tip with the (main, origin main) it was asked against.
// git-perf S1: that rule asks ~16 git questions per tip, and main moves with every merge: a "not on main" answer is kept when main moves
// - a fresh ancestry check (cached, batched by prime) still sees a merge at once - and asked again only by the refresh (refresh: the
// detached `norn branches --refresh`, at most every BRANCHES_TTL_MS). A tip never asked is asked now, and its answer is stored at once (keep): the first look at
// three old tips, 4,000 to 6,000 commits behind main, took 370 s on a busy PC, and a reader that is stopped after 120 s never got past them (23 December).
function landedOn(sc, repo, tip, main, remote, git, refresh) {
  const o = sc.s.refs.get(`refs/remotes/${remote}/${main}`)?.sha || '', mk = `${sc.s.mainSha}:${o}`, w = (sc.c.work ||= {}), e = w[tip];
  if (e?.mk === mk) return e.on;
  if (e && !e.on && !refresh) { if (!o || !sc.s.onBase(tip, o)) return false; w[tip] = { mk, on: true }; return true; }
  w[tip] = { mk, on: workOnMain(repo, tip, main, { git }) };
  sc.keep?.();
  return w[tip].on;
}

// the same rule against the EARLIER main lines (deliverables.history, resolved in the scan): a line never moves, so each (tip, line)
// answer is cached until the tip is gone (dlvgit pruneCache), not per main sha
function landedOnHistory(sc, repo, tip, git) {
  const h = (sc.c.hist ||= {});
  return (sc.s.history || []).some(line => { const k = `${tip}:${line}`; if (!(k in h)) h[k] = workOnMain(repo, tip, line, { git }); return h[k]; });
}


// DLV-MERGED-TRUTH: the latch - the newest of create / done / merged / still_open / revert decides: a `merged` after the last DONE =
// merged whatever git says now; a `still_open` ruling = DONE, never 'cannot tell'; a `revert` (road-hardening S1) = DONE although git
// ancestry still says merged. -> { merged: event } | { held: event } | { reverted: event } | null
export function mergeLatch(it) {
  for (const h of [...it.history].reverse()) {
    if (h.ev === 'merged') return { merged: h };
    if (h.ev === 'still_open') return { held: h };
    if (h.ev === 'revert') return { reverted: h };
    if (h.ev === 'done' || h.ev === 'create') return null;
  }
  return null;
}
/** road-hardening S1: the revert that decides a record's latch -> { commit, at, why } | null (the row's `reverted`) */
export const revertOf = it => { const h = it && mergeLatch(it)?.reverted; return h ? { commit: h.data?.commit ?? null, at: h.ts, why: h.data?.why ?? null } : null; };

// ---------- LANE-TRUTH (owner 2026-11-20, P0): ONE answer to "is this work on main", for a deliverable record and for a lane ----------
// Rows said parked + shipped + "awaiting approval" + "to land" at once, because each page asked its own question. A reader of one
// deliverable RECORD (no git) asks landedOf; the deliverables listing (git) adds what judge() finds before the tick latches it
// (deliverables.mjs isLanded, the row form of this rule). For a LANE the answer is its state (lanestate.mjs whereOf, PLAN 2.5 rules 3
// and 4): the Lanes rows, the tick and its claim release, the archive guard, tickPaths, the controller's to-do and the other homes'
// lanes read that (RM-a-87 S3a, S3b); no second rule of a lane lives here.
/** a deliverable record's landing, or null: superseded (its work landed another way), or a merge latched after its last DONE (a merged
 * PR, git ancestry / cherry / squash, the content check, the owner's ruling - the tick latches each) -> { how, pr, words } */
export function landedOf(it) {
  if (!it) return null;
  if (it.state === 'superseded') { const s = lastEv(it, ['supersede'])?.data || {}; return { how: 'superseded', pr: null, words: `landed (superseded by ${s.by ?? '?'})` }; }
  const m = mergeLatch(it)?.merged?.data;
  return !m ? null : { how: m.how ?? 'git', pr: m.pr ?? null, words: m.pr ? `PR #${m.pr}` : m.how === 'ruling' ? 'ruled merged' : 'on main' };
}

/** the deliverable that answers for run r, and where in its history that begins: after the create / done that names r, or at the `pr` event of the PR that r opened (no create / done names a
 *  merge run); else at what took r's commits along first: the create / done of a later run, or a PR opened since r ended - it takes all that its branch has, but r may have made none (on: the
 *  scan's word) -> { d, at (an index of its history), own: it names r itself } | null */
function answering(r, dlvs, on) {
  const first = fits => dlvs.map(d => ({ d, i: (d.history ?? []).findIndex(fits) })).filter(x => x.i >= 0), of = x => x.d.history[x.i], by = h => (['create', 'done'].includes(h.ev) && h.data?.run) || null;
  const end = runEndMs(r), made = on !== 'none' && !(r.end?.head && r.end.head === r.data?.base), own = first(h => by(h) === r.id).at(-1) ?? first(h => h.ev === 'pr' && h.data?.run === r.id).at(-1);
  const x = own ?? first(h => idNum(by(h)) > idNum(r.id) || (h.ev === 'pr' && made && Date.parse(h.ts) >= end)).sort((a, b) => Date.parse(of(a).ts) - Date.parse(of(b).ts))[0];
  return x ? { d: x.d, at: of(x).ev === 'pr' ? x.i : x.i + 1, own: !!own } : null;
}
/** the round a deliverable's history begins with (rest: from `at` on): up to the next stage's done after a merge that stands - one the owner ruled still open does not
 *  -> { evs, merged: its last merge that stands | null, first: evs up to the next done or the first such merge } */
function roundIn(rest) {
  const stands = (h, i) => h.ev === 'merged' && rest.slice(i + 1).find(x => ['merged', 'done', 'still_open'].includes(x.ev))?.ev !== 'still_open';
  const mi = rest.findIndex(stands), cut = mi < 0 ? -1 : rest.findIndex((h, i) => i > mi && h.ev === 'done'), evs = cut < 0 ? rest : rest.slice(0, cut), next = evs.findIndex((h, i) => h.ev === 'done' || i === mi);
  return { evs, merged: evs.findLast(stands) ?? null, first: next < 0 ? evs : evs.slice(0, next) };
}
/** the PR that brought a round's work to main, or will -> { pr: { n, url } (nulls: none known), late: { at } | null: it merged, and no event of the round names that merge }. In this order: the
 *  one git saw take the run's own commits (took), the first one opened for them that GitHub merged (row: its answers), the round's merge, the last one opened - none for work merged by hand
 *  after GitHub closed that one. The round's merge came first: 26 of the 1,575 runs whose PR git names were shown with a later one (24 December) */
function roundPr({ evs, merged, first }, took, row) {
  const prs = xs => xs.filter(h => h.ev === 'pr').map(h => h.data), last = prs(evs).at(-1), m = merged?.data, says = (n, url, late = null) => ({ pr: { n: n ?? null, url: url ?? null }, late });
  if (took?.pr != null && took.pr !== m?.pr) return says(took.pr, prs(evs).find(p => p.number === took.pr)?.url, !m || m.pr != null ? { at: took.at ?? merged?.ts } : null);
  const late = took?.pr == null ? prs(first).find(p => row?.late?.[p.url]) : null;
  if (late) return says(late.number, late.url, row.late[late.url]);
  if (m?.pr != null) return says(m.pr, m.url);
  return m && row?.state === 'closed' && row.number === last?.number ? says() : says(last?.number, last?.url);
}
/** The deliverable that answers for run r, from the records alone: the one whose create / done names r, else the one that took r's commits along
 * (answering) - never a newer deliverable over the one that names r (C1 F5, capacity-ux: RUN-b-633 is
 * DLV-b-7's, superseded, and read "landed as PR #284" from DLV-b-108). It answers from that event on (claim-orphan's guard, here once) and only
 * up to the next stage's done after a merge: a PR opened before r's done, or merged for a later stage, is another stage's.
 * scan: git's line of r (branches.json runs), null = none. Its commits on no branch (gone: reset, or rewritten before the merge): a later run's deliverable then answers only when a later run of
 * r's own stage ended done (runs: the lane's) - another stage's merge does not carry commits somebody threw away; a ruling on it (dropped,
 * superseded) stands for them all. Its commits on main: a later run's deliverable that is not merged has nothing to say of them.
 * A MERGE run is named by no create / done but by the `pr` event of the PR it opened: that deliverable is its own. The nearest later run's answered, the next stage's: 56 of the 65
 * merge runs of one project that opened a PR showed another one, or none (22 December). A stopped stage is named by none at all: "no pull request, no run - open a pull
 * request, or drop them" stood for 230 min over the commits of PR #75, opened after its end and merging by itself (2 December).
 * rows: GitHub's answers by deliverable id (deliverables.mjs prRows), null = not read.
 * The lane rows (lanestate.mjs whereOf) and the Runs page (closure.mjs runClosure) both ask here: each had its own reading, and 446 of 2,180 runs
 * read "landed" on one page and "not checked against git yet" on the other (22 December).
 * -> { d, own: it names r itself, merged, reverted (events | null; reverted: after that merge; a merge the owner ruled still open is none), pr, late (roundPr),
 *  dropped: 'drop' | 'supersede' event | null } | null */
export function answerOf(r, dlvs, { scan = null, runs = [], rows = null } = {}) {
  const on = scan?.on_main, found = answering(r, dlvs, on);
  if (!found) return null;
  const { d, at, own } = found, dropped = { dropped: lastEv(d, ['drop']), superseded: lastEv(d, ['supersede']) }[d.state] ?? null;
  if (on === 'gone' && !own && !dropped && !runs.some(x => idNum(x.id) > idNum(r.id) && x.data?.stage === r.data?.stage && x.end?.outcome === 'done')) return null;
  const round = roundIn(d.history.slice(at)), { merged } = round, rv = round.evs.findLast(h => h.ev === 'revert');
  if (on === 'yes' && !own && !dropped && !merged) return null;
  return { d, own, merged, reverted: merged && rv && Date.parse(rv.ts) > Date.parse(merged.ts) ? rv : null, ...roundPr(round, on === 'yes' ? scan.took : null, rows?.[d.id]), dropped };
}

/** the PRs of a deliverable that GitHub merged and no `merged` event names -> { <url>: { at: its merge, head: the commit it merged } }. The latch is for the newest DONE alone
 *  (deliverables.mjs latchMerged), so a PR that merged once the next stage had ended has none: PR #977's run read "PR #978: checks running" for 49 min after its own merge (17 December).
 *  prs: GitHub's answers by URL (prcache.mjs) */
export function lateMerges(it, prs) {
  const of = ev => it.history.filter(h => h.ev === ev).map(h => h.data?.url), named = of('merged');
  return Object.fromEntries(of('pr').filter(u => prs[u]?.state === 'MERGED' && !named.includes(u)).map(u => [u, { at: prs[u].merged_at, head: prs[u].head ?? null }]));
}
/** a deliverable's rounds, as the statistics count them: each merge with the runs whose work it landed (named by its create / done since the merge before it), then the
 *  round still open. One deliverable lives through a lane's stages and is merged once a stage. The Dwarves page credited none of its runs, norn runstats the first and the
 *  Spend page the last DONE one: "7 % landed" stood where 95 % of the DONE runs were merged (22 December). A revert or a still-open ruling takes the last merge back.
 *  late (lateMerges): such a PR closes its round at the DONE that overtook it, the first after the tip it merged. "STOP1, STOP1b merged as PR #978" credited the next PR with both, and
 *  PR #977 had no row (17 December). Whoever names a PR passes it; a count of merged runs is the same without
 *  -> [{ id: 'DLV-n#1', runs, merged_at (ISO) | null: not merged, dlv, lane, and of its `merged` event, or the late PR's `pr` one (null: none): seq, pr, url }] */
export function mergeRounds(it, late = {}) {
  const out = [], hist = it.history ?? [], done = h => ['create', 'done'].includes(h.ev) && !!h.data?.run; let runs = [], over = null;
  const close = h => { const d = h?.data; out.push({ id: `${it.id}#${out.length + 1}`, runs, merged_at: h ? d?.merged_at ?? h.ts : null, dlv: it.id, lane: it.data?.lane ?? null, seq: h?.seq ?? null, pr: d?.pr ?? null, url: d?.url ?? null }); runs = []; over = null; };
  for (const h of hist) {
    if (done(h)) { if (over && h.seq > over.upto) close(over); if (!runs.includes(h.data.run)) runs.push(h.data.run); }
    else if (h.ev === 'pr' && late[h.data?.url]) {
      const { url, number } = h.data, { at, head } = late[url];
      if (over) close(over);
      over = { seq: h.seq, upto: hist.findLast(x => done(x) && head && x.data.tip === head)?.seq ?? 0, data: { pr: number, url, merged_at: at } };
    }
    else if (h.ev === 'merged') close(h);
    else if (['revert', 'still_open'].includes(h.ev) && !runs.length && out.length) runs = out.pop().runs;
  }
  if (runs.length) close(null);
  return out;
}
/** did work of a lane (ds: its deliverables) land between the starts of its runs a and b? Two merge runs are then of two pieces of work, though every merge run of a lane has one stage name.
 *  Their PR numbers do not tell: a run whose branch has one open opens none. A queued run starts now at the earliest; late: a deliverable -> its late merges */
export function landedBetween(ds, a, b, { late = () => ({}), now = Date.now() } = {}) {
  const startOf = r => (r.state === 'queued' ? now : Date.parse(r.created)), from = startOf(a), to = startOf(b);
  return ds.some(d => mergeRounds(d, late(d)).some(m => Date.parse(m.merged_at) > from && Date.parse(m.merged_at) <= to));
}
// a run that only brings a branch to main - a merge, a resolve, the fix of its PR's red checks: what a merge landed is the work of its round's other runs. Alone in its round it is the
// work (THE fix lane's own builds, a branch made by hand)
export const carries = stage => /^merge|^resolve$|(?:fix-?(?:ci|main)|(?:ci|main)-?fix)/i.test(stage ?? '');
/** a merged round's runs whose work it landed; stageOf: run id -> its stage */
export const landedRuns = (runs, stageOf) => { const own = runs.filter(id => !carries(stageOf(id))); return own.length ? own : runs; };
/** the runs a deliverable that is not merged yet names in its events: their work is not over (collide.mjs dead). A merged one keeps its state `open` */
export const openDlvRuns = dlvs => new Set(Object.values(dlvs).filter(x => x.kind === 'deliverable' && ['open', 'parked'].includes(x.state) && !mergeLatch(x)?.merged).flatMap(x => (x.history || []).map(e => e.data?.run).filter(Boolean)));
/** the merges of a project's rounds (mergeRounds, with its late merges) as people are told of them, by the one event that is a merge: the window's feed (home.mjs homeEvents), the chat's
 *  news (chatevents.mjs) and the notices. All three told a landing at the end of the MERGE run, which only opens the PR: 186 of 197 notices of one project came before the merge, by 28 min
 *  at the median, and the merge itself was told nowhere (1 to 22 December) -> [{ id, seq, dlv, lane, at (ISO), pr, url, stages }] */
export const mergeNews = (rounds, stageOf) => rounds.filter(r => r.merged_at).map(({ id, seq, dlv, lane, merged_at, pr, url, runs }) => ({ id, seq, dlv, lane, at: merged_at, pr, url, stages: [...new Set(landedRuns(runs, stageOf).map(stageOf).filter(Boolean))] }));
/** run id -> the number of the PR that run opened (its deliverable's `pr` event names it): what a MERGE run that ended DONE did */
export const openedPrs = dlvs => new Map(dlvs.flatMap(it => (it.history ?? []).filter(h => h.ev === 'pr' && h.data?.run && h.data.number).map(h => [h.data.run, h.data.number])));
/** one of them in words: "PR #345 merged: lane model-true, S4" */
export const mergeWords = m => `${m.pr ? `PR #${m.pr}` : m.dlv} merged${m.lane ? `: lane ${m.lane}` : ''}${m.stages.length ? `, ${m.stages.join(', ')}` : ''}`;

// who answers a refused merge ask: a setting at GitHub, or a check that never reports, is yours (mergeland.mjs absentWait); a check that failed is the controller's fix run; about any
// other (GitHub not reached, the head moved, the branch behind) Norn asks again by itself, within the hour or at the next push (mergeland.mjs askAgain)
const FAILED_CHECK = /^required check .* concluded /, refusalOf = why => (/left open for a person|\bnot (?:allowed|enabled|configured)\b/i.test(why) ? 'you' : FAILED_CHECK.test(why) ? 'controller' : 'norn');
/** the failed check Norn's ask t was refused for was run again: GitHub's answer c, newer than the ask, has no red check. The refusal is over, and Norn asks again. PR #349 read "refused
 *  (... concluded FAILURE)" for the 28 min of its rerun (21 December); 38 of the 73 PRs refused that way since 8 December merged on the same commit */
export const rerunOf = (c, t) => FAILED_CHECK.test(t?.why ?? '') && Date.parse(c?.at) > Date.parse(t.at) && ['pending', 'green'].includes(c.checks);
/** what a deliverable's PR waits for, and who moves it: the one rule of the lane row (lanestate.mjs whereOf) and of the "not merged" line (dlvwhy.mjs whyNotMerged). Each had its own: a
 *  PR Norn itself waited on read "awaiting approval" in the drawer; a draft, and a refusal Norn asks again about, "Waits for you: approve PR #n" on the lane (22 December).
 *  p: GitHub's answer and Norn's last ask (deliverables.mjs lastPr), at null = GitHub has not answered yet; merges: Norn merges it itself (policy.pr.auto_merge)
 *  -> { what (it follows "PR #n"), who: 'norn' (it, or GitHub, merges it) | 'controller' | 'you' | null (nobody can say), ask: your part of it ('approve' | 'merge') | null } */
export function prWaits(p, merges = true) {
  const says = (what, who = 'norn', ask = null) => ({ what, who, ask }), no = p?.refused ? refusalOf(p.refused) : null;
  if (!p?.at) return says(': state not read from GitHub yet', null);
  if (p.state === 'closed') return says(' closed without a merge: reopen, park or drop it', 'controller');
  // a red check comes first, whoever would merge. GitHub refuses Norn's ask for it as well, and that refusal read "Waits for you: approve PR #921" over a red check for 12.4 h (14 December)
  if (p.checks === 'red' || no === 'controller') return says(': checks red, the controller queues its fix run', 'controller');
  if (p.auto || p.state === 'approved') return says(' merges when its checks pass');
  // look-pr S4: held by Norn for the controller's or the look verdict (deliverables.mjs autoOf): the controller moves it, not you
  if (p.held) return says(` open: ${/^waits for /.test(p.held) ? p.held : `auto-merge held (${p.held})`}`, 'controller');
  // a draft is its author's "not yet", and Norn leaves it alone: the controller opened it, looks at it and marks it ready
  if (p.draft) return says(` is a draft: ${merges ? 'Norn merges it' : 'it waits for your approval'} once it is marked ready`, 'controller');
  if (!merges) return says(' open, awaits your approval', 'you', 'approve');
  if (no === 'you') return says(` open: auto-merge refused (${p.refused}) - merge it on GitHub`, 'you', 'merge');
  if (no) return says(` open: GitHub refused the merge (${p.refused}), Norn asks again within the hour`);
  return says(p.checks === 'pending' ? ': checks running, merges when they pass' : p.checks === 'green' ? ': checks green, Norn merges it on its next tick' : ' merges when its checks pass');
}

export const DELIVERY_MS = 5 * 60000;
/** what a DONE run's own end says of its work while no deliverable and no scan answers for it (supervisor.mjs own_diff: the files it changed against its base):
 *  'none' - it changed nothing, so there is nothing to land; 'due' - its supervisor records its delivery now (10 to 12 s after the end at the median, 166 s at
 *  worst; no run of 366 that changed a file went without one) | null: it says nothing. "not checked against git yet" stood there until the next scan, up to 45 min.
 *  A merge commit changes no file of its own: a resolve run's end counts 0 files at a new head, and it is delivered like any other */
export const ownSays = (r, now) => { const e = r.end?.outcome === 'done' ? r.end : null, n = e?.own_diff?.files, moved = !!e?.head && !!r.data?.base && e.head !== r.data.base;
  return n === 0 && !moved ? 'none' : n >= 0 && now - endMs(r) < DELIVERY_MS ? 'due' : null; };

const noScan = tip =>({ tip, exists: null, merged: false, installed: false, behind: null, ahead: null, native: null, native_files: [], ref_date: null, subject: null });

/**
 * DLV-MERGED-TRUTH: THE merge state of one deliverable. Every reader goes through here: the listing and the Inbox / Overview cards
 * (deliverablesView), the digest, `--after dlv:` (after.mjs), the lane archive guard (records.mjs). In order:
 *  1. a latched `merged` event after its last DONE (a merged PR, an earlier git / content answer, the owner's ruling);
 *  2. git: the tip (the branch's, else the one recorded at DONE) on main, or its patches (dlvgit workOnMain), or on an earlier main line;
 *  3. the content check (dlvgit contentOnMain): its own change is on main - 'merged (equivalent)'.
 * An ended one (dropped, superseded) is judged by its own DONE tip alone: its branch may have started again from main, and DLV-b-140 (dropped, PR closed) read "merged" by the commit of the
 * deliverable that came after it (23 December).
 * Not merged and the branch is gone, the tip is gone or the repo cannot be read: 'cannot tell' with the reason, unless the owner ruled
 * it still open. sc: a repoScanner entry. -> { g (branch info), merge: { how, tip, merge_commit, merged_at, pr, latched } | null,
 * installed, unknown: why | null }
 */
export function judge(it, sc, { cfg, git, refresh = false }) {
  const d = it.data, s = sc.s, main = d.main || (sameRepo(d.repo, cfg.repo) ? cfg.main : 'main');
  const done = lastEv(it, ['done']), tipAtDone = done?.data?.tip || d.tip || null;
  const g = s ? s.info(d.branch, tipAtDone, Date.parse(done?.ts || d.done_utc), ['dropped', 'superseded'].includes(it.state)) : noScan(tipAtDone);   // the DONE time: a ref rewritten after it counts
  const latch = mergeLatch(it);
  if (latch?.merged) {
    const m = latch.merged.data, installed = g.installed || !!(s && m.merge_commit && s.installed.some(b => s.onBase(m.merge_commit, b)));
    Object.assign(g, { ahead: 0, behind: null });
    return { g, unknown: null, installed, merge: { how: m.how, tip: m.tip ?? g.tip, merge_commit: m.merge_commit ?? null, merged_at: m.merged_at ?? latch.merged.ts, pr: m.pr ?? null, latched: true } };
  }
  // road-hardening S1: reverted on main - not merged, before git: the tip is still an ancestor of main (a revert removes no history)
  if (latch?.reverted) { Object.assign(g, { merged: false, installed: false }); return { g, merge: null, installed: false, unknown: null }; }
  const found = (how, installed = g.installed) => ({ g, unknown: null, installed, merge: { how, tip: g.tip, merge_commit: how === 'git' ? g.tip : null, merged_at: null, pr: null, latched: false } });
  if (g.merged) return found('git');
  const gone = !!g.tip && !!s?.isGone(g.tip);   // a tip this repo lacks: every rule below would fail in git (prime asked once)
  if (g.tip && s?.mainSha && !gone && (landedOn(sc, d.repo, g.tip, main, cfg.remote || 'origin', git, refresh) || landedOnHistory(sc, d.repo, g.tip, git))) { Object.assign(g, { merged: true, ahead: 0 }); return found('git'); }
  let why = !s ? `the repo ${fwd(d.repo)} cannot be read` : !g.tip ? `no tip was recorded at DONE and the branch ${d.branch} is gone` : null;
  if (!why && s.mainSha) {
    const c = gone ? goneTip(g.tip) : equivMain(sc, d.repo, g.tip, main, git, refresh);
    if (c.on) { Object.assign(g, { ahead: 0, behind: null }); return found('equivalent', s.installed.some(b => equivOn(sc, d.repo, g.tip, b, b, git).on)); }
    if (c.on === null) why = c.why;
  }
  if (!why && g.exists === false) why = `the branch ${d.branch} is deleted and its change is not on main as it was (rebased with edits, or dropped)`;
  return { g, merge: null, installed: false, unknown: latch?.held ? null : why };
}
// the content check of a tip against main, kept per tip as landedOn's answer is: a negative answer outlives a main move until the refresh
function equivMain(sc, repo, tip, main, git, refresh) {
  const q = (sc.c.equivMain ||= {}), e = q[tip], base = sc.s.mainSha;
  if (e && (e.base === base || (e.on !== true && !refresh))) return e;
  q[tip] = { base, ...contentOnMain(repo, tip, main, { git }) };
  sc.keep?.();
  return q[tip];
}
// the content check of a tip against one install's commit, cached per (tip, base) in the repo's cache
function equivOn(sc, repo, tip, base, ref, git) {
  const q = (sc.c.equiv ||= {}), k = `${tip}:${base}`;
  if (!(k in q)) q[k] = contentOnMain(repo, tip, ref, { git });
  return q[k];
}

/** DLV-MERGED-TRUTH: judge() for one deliverable item outside a listing (after.mjs `--after dlv:`, the lane archive guard): its own scan */
export function dlvMerged(it, { git = makeGit(), cfg = { repo: '', main: 'main', remote: 'origin', native: null, history: [] } } = {}) {
  const j = judge(it, repoScanner({ cfg, cache: {}, git, install: null }).get(it.data.repo), { cfg, git });
  return { merged: !!j.merge, how: j.merge?.how ?? null, unknown: j.unknown };
}

/** DLV-MERGED-TRUTH: a row's state in words: installed | merged | merged (PR #n) | merged (equivalent) | cannot tell if merged: why | done |
 * merged, then reverted on main (sha) */
export const stateWord = r => r.state === 'unknown' ? `cannot tell if merged: ${r.unknown_why}` : r.state === 'done' ? (r.reverted ? `merged, then reverted on main (${String(r.reverted.commit ?? '?').slice(0, 9)})` : 'done')
  : r.merged_how === 'equivalent' ? `${r.state} (equivalent)` : r.merged_how === 'pr' && r.merge_pr ? `${r.state} (PR #${r.merge_pr})` : r.state;
