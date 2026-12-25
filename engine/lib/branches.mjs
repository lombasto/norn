// Branches (owner ask 2026-11-19): every git worktree, local branch and origin branch of a project's repo, one row per branch, with the
// lane it belongs to and its state in plain words. A VIEW, never an auto-cleaner: nothing here deletes or prunes by itself; the owner's
// row actions (delete a merged branch, remove a clean worktree, open a PR, adopt into a lane) run only on a click, each with an Undo.
// Two halves, so a page poll never runs git:
//   scanBranches  the slow git half (for-each-ref with ahead-behind, then `cherry` / the squash check for tips that are not ancestors of
//                 main, worktree status, gh pr list): written to <state>/branches.json by `norn branches --refresh`, which the tick
//                 spawns detached at most every BRANCHES_TTL_MS. Incremental: a merged tip stays merged (main only grows), an unmerged
//                 answer is kept per (tip, main sha), so a warm refresh asks cherry only for tips that moved.
//   branchesView  the fast half: the cached git facts + the records as they are NOW (lanes, runs, live heartbeats, deliverables) ->
//                 rows with their state from branchState, the one state function. The page and `norn branches` both call it.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { boundedAsync } from './bounded.mjs';
import { atomicWrite } from './atomic.mjs';
import { fileURLToPath } from 'node:url';
import { makeGit, workOnMain } from './dlvgit.mjs';
import { broughtIn, ownRevs, dirtyLinesAsync, scratchObjects, worktreeList } from './gitfacts.mjs';
import { loadState, record, laneNameIn, homeOf, copyItems } from './records.mjs';
import { idNum } from './nid.mjs';
import { liveIn } from './capacity.mjs';
import { deliverableConfig, loadDeliverables, deliverablesView } from './deliverables.mjs';
import { githubRepo } from './overlap.mjs';
import { pathKey, pathKeyA } from './config.mjs';
import { fwd, landedOf } from './dlvmerge.mjs';
import { madeCommit } from './stuck.mjs';
import { isMergeStage } from './usageguard.mjs';
import { endMs } from './runchain.mjs';
import { isWork } from './gate.mjs';
import { removeWorktreeDir } from './mergewt.mjs';

export const BRANCHES_TTL_MS = 10 * 60000;
const PR_LIST = 300;   // how many pull requests one `gh pr list` answers
const PR_ASK = 100;    // how many branches in no list one scan asks for by name
export const STALE_DAYS = 14;
const DAY = 864e5;
const lines = s => String(s ?? '').split(/\r?\n/).filter(Boolean);
// lane-state S4b: "dirty" names what is uncommitted - the first few paths of `git status --porcelain` per dirty worktree (a rename by
// its new name), each cut to 80 characters so that branches.json grows by a line per dirty worktree, never by a file list
export const DIRTY_NAMES = 3;
export const dirtyNames = st => st.slice(0, DIRTY_NAMES).map(l => l.replace(/^[ MADRCU?!T]{1,2} +/, '').split(' -> ').pop().replace(/^"|"$/g, '').slice(0, 80));
export const branchesFile = state => path.join(state, 'branches.json');
const NORN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'norn.mjs');

// ---------- the one state function ----------
/** display order (the page sorts by it): what needs the owner first, what can go last */
export const BRANCH_STATES = ['in progress', 'awaiting merge', 'unknown', 'lost', 'stale', 'merged'];
/**
 * branchState(f, { now, staleDays }) -> { state, why } (plain words). f: { merged, empty (merged, and neither a pull request nor a run says that a commit was made on it), live (a run running / queued on it: true or its words), lane (null |
 * { name, state active|parked|archived }), lost (why the lane is lost: its record or worktree is gone, or its last run is lost; null),
 * landed (its deliverable's record has this very tip merged: dlvmerge.mjs landedOf; null), dropped (a `norn branches drop` ruling on this
 * very tip: { why, dec }; null), done (its lane's last run exited DONE), dlv (a deliverable tracks it, not superseded or dropped), last (ms
 * of its last commit), detached }
 *   in progress     a run is running or queued on it; or its active lane has unfinished work younger than staleDays, or nothing on it yet that main lacks
 *   merged          its work is on main (tip on main, or every commit's patch / the squash on main; or the record says so) and its lane is still open
 *   stale           merged with no open lane (prunable), nothing on it that main lacks, ruled dropped, its lane archived, or no commit in staleDays with no live run
 *   lost            unmerged, and its lane record or worktree is gone, or the lane's last run is lost
 *   awaiting merge  unmerged, DONE (its lane's last run, or a deliverable) - a PR open or none
 *   unknown         unmerged, no lane and no deliverable: someone's hand branch, a CI fixer branch, a backup
 */
export function branchState(f, { now = Date.now(), staleDays = STALE_DAYS } = {}) {
  const days = Number.isFinite(f.last) ? (now - f.last) / DAY : Infinity, old = days >= staleDays, open = f.lane && f.lane.state !== 'archived';
  const ago = Number.isFinite(days) ? `${Math.floor(days)} d` : 'long';
  if (f.live) return { state: 'in progress', why: typeof f.live === 'string' ? f.live : 'a run is running or queued on it' };
  if (f.empty) return emptyState(f.lane);
  if (f.merged) return mergedState(f.lane, { open, old, ago });
  if (f.dropped && !f.landed) return { state: 'stale', why: `ruled dropped (${f.dropped.dec}): ${f.dropped.why}` };
  if (f.lost) return { state: 'lost', why: f.lost };
  if (f.landed) return { state: open ? 'merged' : 'stale', why: `it landed (${f.landed.words}); ${f.dropped ? 'what git still counts off main was ruled dropped' : 'git counts its commits off main (squashed)'}` };
  if (f.lane?.state === 'archived') return { state: 'stale', why: `lane ${f.lane.name} is archived and its work is not on main` };
  if (f.done || f.dlv) return { state: 'awaiting merge', why: f.done ? 'its lane finished DONE; the work is not on main yet' : 'a deliverable tracks it; the work is not on main yet' };
  if (f.detached) return { state: 'unknown', why: 'a detached worktree no run names' };
  if (!f.lane) return { state: 'unknown', why: `not part of a lane${f.unrelated ? `; it ${APART}` : ''}` };
  if (old) return { state: 'stale', why: `no commit in ${ago} and nothing running` };
  return { state: 'in progress', why: `lane ${f.lane.name} is ${f.lane.state}; nothing running now` };
}
/** why a branch with a history of its own is offered no pull request and no lane */
export const APART = 'shares no commit with main, so no pull request can carry it';
// its last commit is one of main's, so its age says nothing of the lane; nor does git say whether main took commits of it by a fast-forward or it never had one
const emptyState = l => (l?.state === 'active' ? { state: 'in progress', why: `nothing on it yet that main lacks; lane ${l.name} is active` }
  : { state: 'stale', why: `nothing on it that main lacks, ${l ? `lane ${l.name} ${l.state}` : 'no open lane'}: prunable` });
// its work is on main: an open lane keeps it while its last commit is young
const mergedState = (l, { open, old, ago }) => (open && !old ? { state: 'merged', why: `its work is on main; lane ${l.name} is still ${l.state}` }
  : { state: 'stale', why: `its work is on main${open ? `, last commit ${ago} ago` : l ? `, lane ${l.name} archived` : ', no open lane'}: prunable` });
const ORDER = Object.fromEntries(BRANCH_STATES.map((s, i) => [s, i]));
/** in progress first, then awaiting merge, unknown, lost, stale, merged; newest commit first inside a state */
export const sortBranches = rows => rows.sort((a, b) => ORDER[a.state] - ORDER[b.state] || (b.last ?? 0) - (a.last ?? 0) || String(a.name).localeCompare(String(b.name)));

// a branch name without its kind prefix, slashes as dashes: feat/solve-shack-unattended-reconnect and norn/solve-shack/unattended-reconnect
// are one work item (a deliverable tracked on one, the work landed from the other)
export const branchSlug = b => String(b || '').replace(/^(norn|feat|feature|fix|bugfix|hotfix)\//, '').replace(/\//g, '-');

// ---------- the slow half: git ----------
// async children, POOL at a time: on a busy Windows machine one `git cherry` takes ~1.3 s and `git status` in a worktree as long; the
// owner's hand cleanup of 190 refs took over 10 min one call after another
const POOL = 4;
// each child bounded (jobguard): a timeout or a killed parent leaves no git.exe behind (git-perf S1: doctor's suspended leaks)
const run = (exe, timeout) => (args, cwd, env = null) => boundedAsync(exe, args, { cwd, timeout, ...(env ? { env: { ...process.env, ...env } } : {}) }).then(r => (r.status === 0 ? String(r.stdout) : null));
export const gitA = run('git', 120000);
const ghA = run('gh', 30000);
async function pool(xs, fn, n = POOL) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const x = xs[i++]; await fn(x); } })); }

/**
 * The pull requests of a repo as GitHub last answered, kept in the scan's memo: prs = the newest PR_LIST whatever their state, and every open one once there are more than that (pr_cut):
 * an older PR may still be open (one repo's #53 was the one open PR and in no list). One that fell out of the newest and is not open keeps its last answer. pr_older { branch: its
 * newest | null } = each branch of `by` (a Map by name) in none of them, asked for by its name once, PR_ASK a scan: 58 read "-" beside a merged one. Those stay out of the list: the
 * controller's wait tells what appears there as news (wake.mjs).
 * -> fn(branch) = { pr } | { pr_unread: true } (GitHub has not answered for it) | {} (the list holds it, or it has none).
 */
async function readPrs(repo, github, by, { gh, memo, mainSha, now, prTtlMs }) {
  const list = async (...of) => { try { return JSON.parse(await gh(['pr', 'list', '--repo', github, ...of, '--json', 'number,state,headRefName,headRefOid,url'], repo))
    .map(p => ({ number: p.number, state: String(p.state || '').toLowerCase(), head: p.headRefName ?? '', sha: p.headRefOid ?? null, url: p.url ?? null })); } catch { return null; /* no answer: what it last said stays */ } };
  const older = memo.pr_older ||= {}; let newest = null;
  if (gh && (memo.pr_main !== mainSha || !(now - (memo.pr_ts ?? -Infinity) < prTtlMs && now >= (memo.pr_ts ?? 0)))) {
    const of = state => list('--state', state, '--limit', String(PR_LIST));
    newest = await of('all'); const cut = newest?.length === PR_LIST, open = cut ? await of('open') : [];
    Object.assign(memo, { pr_ts: now, pr_main: mainSha });
    if (newest) {
      const was = new Map((memo.prs || []).filter(p => !open || p.state !== 'open').map(p => [p.number, p]));
      for (const p of [...open || [], ...newest]) was.set(p.number, p);
      Object.assign(memo, { prs: [...was.values()].sort((a, b) => b.number - a.number), pr_cut: cut });
    }
  }
  const listed = new Set((memo.prs || []).map(p => p.head)), kept = n => n in older && older[n]?.state !== 'open'; let up = !!newest && memo.pr_cut;
  await pool([...by.keys()].filter(n => !listed.has(n) && !kept(n)).slice(0, PR_ASK), async n => { const xs = up ? await list('--head', n, '--state', 'all', '--limit', '1') : null; if (xs) older[n] = xs[0] ?? null; else up = false; });
  for (const n of Object.keys(older)) if (!by.has(n) || listed.has(n)) delete older[n];
  return n => (listed.has(n) ? {} : older[n] ? { pr: older[n] } : !memo.prs || (memo.pr_cut && !(n in older)) ? { pr_unread: true } : {});
}

/**
 * scanBranches(repo, { main, remote, git, gh, memo, now, prTtlMs, progress }) -> facts { at, repo, main, main_sha, refs [{ name, local, remote,
 * ahead, behind, merged, how, trunk (true: it stands at a commit of main's own line, here and at the remote), unrelated (true: it shares no commit with main; never said in a shallow clone), pr / pr_unread (readPrs) }], worktrees [{ path, branch, head, merged (only a detached one's), dirty, files (the first DIRTY_NAMES names, only when dirty), missing, primary }], prs [{ number, state, head, sha, url }] | null, github, ms, calls }.
 * local / remote: { sha, last (ms), author, subject } | null. git / gh: (args, cwd) -> Promise<stdout | null>.
 * Merged, per distinct tip: an ancestor of main (ahead 0, from the one for-each-ref); else a merged PR whose head is this very tip; else
 * every commit's patch on main (`git cherry`: a rebased or cherry-picked branch); else, only merge commits ahead (cherry empty), merging it
 * into main gives main's own tree (`git merge-tree`: 'merge commits only, main unchanged'). A detached worktree's commit: an ancestor of main, or one
 * with the very files main had where it left main's line or since (the merge queue's own merge of main into a branch whose pull request landed). memo (mutated, persisted by the caller): { merged:
 * { sha: how } (main only grows: kept while the tip exists), not: { sha: main sha } (asked again when main moves), prs, pr_ts + pr_main
 * (the list is asked again after prTtlMs, and at once when main moved: a merge is what moved it), pr_cut + pr_older (readPrs) }.
 * progress(): called after each cherry answer, so a long first scan keeps what it learned when it is stopped.
 */
export async function scanBranches(repo, { main = 'main', remote = 'origin', git = gitA, gh = ghA, memo = {}, now = Date.now(), prTtlMs = BRANCHES_TTL_MS, progress = () => {} } = {}) {
  const t0 = Date.now();
  let calls = 0;
  const G = (args, cwd = repo, env = null) => { calls++; return git(args, cwd, env); };
  memo.merged ||= {}; memo.not ||= {};
  const sha = async r => (await G(['rev-parse', '--verify', '--quiet', r]))?.trim() || null;
  const [lm, rm] = await Promise.all([sha(`refs/heads/${main}`), sha(`refs/remotes/${remote}/${main}`)]);
  // main = the further of the local branch and origin's (a checkout whose main is not pulled is 100s of commits behind the PRs merged on GitHub)
  const useRemote = rm && (!lm || (lm !== rm && (await G(['merge-base', '--is-ancestor', lm, rm])) !== null));
  const mainRef = useRemote ? `refs/remotes/${remote}/${main}` : lm ? `refs/heads/${main}` : null, mainSha = useRemote ? rm : lm;
  const fmt = `%(objectname)%09%(refname)%09%(committerdate:unix)%09%(authorname)%09${mainRef ? `%(ahead-behind:${mainRef})` : '-'}%09%(subject)`;
  const [raw, wraw, top, url] = await Promise.all([G(['for-each-ref', `--format=${fmt}`, 'refs/heads', `refs/remotes/${remote}`]), G(['worktree', 'list', '--porcelain']),
    G(['rev-parse', '--show-toplevel']), G(['remote', 'get-url', remote])]);
  const github = githubRepo(url?.trim());
  const by = new Map();
  for (const l of lines(raw)) {
    const [s, ref, ts, author, ab, ...subj] = l.split('\t');
    const loc = ref.startsWith('refs/heads/'), name = loc ? ref.slice(11) : ref.slice(`refs/remotes/${remote}/`.length);
    if (name === main || name === 'HEAD' || !name) continue;
    const [ahead, behind] = String(ab).split(' ').map(Number);
    const row = by.get(name) || { name, local: null, remote: null, ab: {} };
    row[loc ? 'local' : 'remote'] = { sha: s, last: Number(ts) * 1000, author, subject: subj.join('\t') };
    row.ab[s] = { ahead: Number.isFinite(ahead) ? ahead : null, behind: Number.isFinite(behind) ? behind : null };
    by.set(name, row);
  }
  const rows = [...by.values()], how = new Map(), prOf = github ? await readPrs(repo, github, by, { gh, memo, mainSha, now, prTtlMs }) : () => ({});
  const prMerged = new Set((github ? [...memo.prs || [], ...Object.values(memo.pr_older)] : []).filter(p => p?.state === 'merged' && p.sha).map(p => p.sha));
  for (const r of rows) for (const x of [r.local, r.remote].filter(Boolean)) {
    if (!mainSha) how.set(x.sha, null);
    else if (r.ab[x.sha]?.ahead === 0) how.set(x.sha, 'on main');
    else if (memo.merged[x.sha]) how.set(x.sha, memo.merged[x.sha]);
    else if (prMerged.has(x.sha)) how.set(x.sha, memo.merged[x.sha] = 'PR merged');
    else if (memo.not[x.sha] === mainSha) how.set(x.sha, null);
  }
  const ask = [...new Set(rows.flatMap(r => [r.local, r.remote]).filter(x => x && !how.has(x.sha)).map(x => x.sha))];
  let mainTree;   // asked once, only when a tip needs it
  // RM-b-87 S11: cherry leaves merge commits out, so a tip whose only commits ahead are merges (the merge queue's "merge: main into <lane>")
  // answers EMPTY. It is merged only when merging it into main changes nothing (main's own tree); an evil merge carrying a change of its
  // own gives another tree, and a conflict fails merge-tree (null): both stay unmerged
  let trial = null;
  const noChange = async s => (await G(['merge-tree', '--write-tree', mainRef, s], repo, (trial ??= scratchObjects(repo)).env))?.split('\n')[0].trim() === (mainTree ??= (await G(['rev-parse', `${mainRef}^{tree}`]))?.trim() || '-');
  await pool(ask, async s => {
    const out = await G(['cherry', mainRef, s]), own = lines(out);
    const h = out === null ? null : own.length ? (own.every(l => l.startsWith('-')) ? 'patches on main' : null) : (await noChange(s)) ? 'merge commits only, main unchanged' : null;
    if (h) memo.merged[s] = h; else if (out !== null) memo.not[s] = mainSha;
    how.set(s, h);
    progress();
  }).finally(() => trial?.done());
  const copies = r => [r.local, r.remote].filter(Boolean), aheads = r => copies(r).map(x => r.ab[x.sha] || {});
  // a branch that stands on main's own line in every copy: no commit was made on it, main took its commits by a fast-forward, or it moved on to main after its work had landed (branchesView tells
  // the last from the others). A copy further on holds work
  const trunk = new Set(rows.some(r => aheads(r).every(x => x.ahead === 0)) ? lines(await G(['log', '--first-parent', '--format=%H', mainRef])) : []);
  // one that is behind by every commit main has shares none with it; in a shallow clone the shared one may only be missing
  const all = mainRef && [...how.values()].some(h => !h) ? Number(await G(['rev-list', '--count', mainRef])) : null, apart = r => !!all && aheads(r).every(x => x.behind === all);
  const cut = rows.some(apart) && (await G(['rev-parse', '--is-shallow-repository']))?.trim() !== 'false';
  const refs = rows.map(r => {
    const [ab] = aheads(r), hs = copies(r).map(x => how.get(x.sha) ?? null);
    return { name: r.name, local: r.local, remote: r.remote, ahead: ab.ahead ?? null, behind: ab.behind ?? null, merged: hs.every(Boolean), how: hs.find(Boolean) ?? null, ...(copies(r).every(x => trunk.has(x.sha)) ? { trunk: true } : {}), ...(!cut && apart(r) ? { unrelated: true } : {}), ...prOf(r.name) };
  });
  const tips = new Set(refs.flatMap(r => [r.local?.sha, r.remote?.sha]).filter(Boolean));   // a long-lived memo stays small
  for (const k of ['merged', 'not']) for (const s of Object.keys(memo[k])) if (!tips.has(s)) delete memo[k][s];
  const primary = fwd(top?.trim() || repo), worktrees = worktreeList(wraw).filter(w => !w.bare);
  // whether a detached commit off main holds the very files main had where the two parted, or at a commit of main's own line since. The files main had before that are what a revert
  // gives back: such a worktree read "prunable" with its work nowhere else
  const wasMain = async s => { const from = (await G(['merge-base', s, mainRef]))?.trim(), [own, then] = from ? lines(await G(['rev-parse', `${s}^{tree}`, `${from}^{tree}`])) : [];
    return !!own && [then, ...lines(await G(['log', '--first-parent', '--format=%T', `${from}..${mainRef}`]))].includes(own); };
  await pool(worktrees, async w => {
    if (!w.branch && w.head && mainRef) w.merged = (await G(['merge-base', '--is-ancestor', w.head, mainRef])) !== null || await wasMain(w.head);
    w.missing = w.prunable || !(await fs.promises.access(w.path).then(() => true, () => false));
    const st = w.missing ? null : await G(['status', '--porcelain'], w.path);
    // stat-dirty S2: a size-only ` M` (line ends turned back after the commit) is no uncommitted file: not counted, not named
    const d = st === null ? null : await dirtyLinesAsync(lines(st), args => G(args, w.path));
    w.dirty = d === null ? null : d.length;
    if (w.dirty) w.files = dirtyNames(d);
  });
  return { at: new Date(now).toISOString(), repo: fwd(repo), main, remote, main_sha: mainSha, refs,
    worktrees: worktrees.map(w => ({ path: w.path, branch: w.branch, head: w.head, ...(w.merged ? { merged: true } : {}), dirty: w.dirty, ...(w.files ? { files: w.files } : {}), missing: w.missing, primary: pathKey(w.path) === pathKey(primary) })),
    prs: github ? memo.prs ?? null : null, github, ms: Date.now() - t0, calls };
}

// ---------- run-closure S1: each ended run's own commits (gitfacts ownRevs) against main ----------
export const RUNS_DAYS = 30;
const ENDED_RUN = ['exited', 'killed', 'lost'];
/** the runs the scan answers: ended ones of the last RUNS_DAYS days, or whose lane is not archived */
export function runsToScan(items, { now = Date.now(), days = RUNS_DAYS } = {}) {
  const all = Object.values(items || {}), open = new Set(all.filter(i => i.kind === 'lane' && i.state !== 'archived').map(i => i.data?.name).filter(Boolean));
  return all.filter(r => r.kind === 'run' && ENDED_RUN.includes(r.state) && (now - Date.parse(r.updated ?? '') < days * DAY || (r.data?.lane && open.has(r.data.lane))));
}
/** the one of another home's runs on a lane (copies: records.mjs copyItems) that says whether its work landed: the newest ended one that built. A MERGE run's end commit was made in a scratch
 *  folder there and never pushed; a run that ended on the commit it started from built nothing -> the run | null */
export const builtThere = runs => newest(runs.filter(r => ENDED_RUN.includes(r.state) && r.end?.head && isWork(r.data) && !isMergeStage(r.data.stage) && madeCommit(r, null) !== false));
const newest = xs => xs.sort((a, b) => idNum(b.id) - idNum(a.id))[0] || null;
/** A run stopped from outside (a kill, the sweep's end) recorded no end commit, so no scan could ever answer for it: "not checked against git yet" for good, and its lane's
 * archive refused. The commit it left: the start commit of the next run in its worktree, else that worktree's head now. Commits made by hand in
 * between count as its own - the question is whether anything is off main. -> { RUN-n: sha } */
export function leftHeads(items, worktrees = []) {
  const key = p => fwd(p).toLowerCase(), next = new Map(worktrees.filter(w => w.head).map(w => [key(w.path), w.head])), out = {};
  for (const r of Object.values(items || {}).filter(i => i.kind === 'run' && i.data?.worktree).sort((a, b) => idNum(b.id) - idNum(a.id))) {   // newest first: next holds the later run's start
    const k = key(r.data.worktree);
    if (ENDED_RUN.includes(r.state) && !r.end?.head && next.has(k)) out[r.id] = next.get(k);
    if (r.data.base) next.set(k, r.data.base);
  }
  return out;
}
/**
 * scanRuns(repo, runs (run records), { git, main_sha, main_log, prs, memo, left, progress }) -> { RUN-n: { own, on_main: none | yes | no | gone | unknown, how,
 * took: { sha, at, pr } | null, reachable } }. own = the run's own commits (gitfacts ownRevs): reachable from end.head, not from data.base
 * nor from main as it was when the run ended, merges left out. Main then, from the repo with no fetch: a head not on main = main now (a
 * commit of the run landed since by a squash or a rebase is a copy: still counted; main's commits merged in are never the run's); a head
 * on main by a merge commit = that merge's first parent (main just before it took the run); a head main fast-forwarded to (no trace of
 * main before it; GitHub never lands a PR so) = the count of the scan before it landed, else base..head without merges. Main at the run's
 * end is left out too, whichever way the head reached main: main_log (origin's main ref) as its reflog held it at the run's end event
 * (every fetch and pull logs it): a worktree branch fast-forwarded to origin/main during the run brings main's commits, never the run's.
 * Origin's ref only: it moves by a fetch, never by the run (a run pushes no main), while a local main may have taken the run's commits
 * by hand before its end was recorded. No reflog entry by then (a fresh clone, no remote): the rules above alone. none = no own commit (base equals head: no git; or only merges of main). yes = the head is an
 * ancestor of main (how 'on main'; took = the first first-parent commit of main that contains it), or every own commit's patch is on
 * main (`git cherry`, 'patches on main': a merge run's merge commits left out), or a merged PR's head is this tip ('PR merged').
 * no = not on main, and the head is on a branch, or (head on no branch) a branch holds the patches of every own commit not on main
 * (held: its name). gone = neither. lanes: lane name -> its branch (the lane record); refs: scanBranches' refs (the candidates' tips).
 * left (leftHeads) stands in for an end.head no record holds; the answer names it (left). One on main's own line brings main's commits, not the run's: unknown when it
 * brings any. No data.base or neither head: { own: null, on_main: 'unknown' }.
 * A run of another home (r.home: a copy) is yes, none or unknown, never no or gone: its commits may be on a branch that home never pushed. Its early runs have no data.base: one a merge brought
 * in is yes, its commits not counted (own: null); one on main's own line is unknown, it may be main as the run found it.
 * memo.runs (mutated): per "own base head", { v, main, r }: an on-main answer
 * is kept for good (main only grows) under the same RUN_RULES, any other is asked again when main moves or RUN_RULES changes; an answer git failed to give is
 * unknown and never kept. The git children run through the bounded pool.
 */
// RM-b-87 S7: the rules' version in each memo entry: a `gone` an older rule wrote is asked again (the merge-run rules turn some into yes / no).
// S12: 3, main at the run's end left out (a fast-forwarded worktree read main's 164 commits as a run's own, on main: that yes is asked again)
// 4: the commit of main that took the run (gitfacts broughtIn), where a run its branch went on after named its own head
const RUN_RULES = 4, HELD_MAX = 4, UNKNOWN = { own: null, on_main: 'unknown', how: null, took: null, reachable: null };
export async function scanRuns(repo, runs, { git = gitA, main_sha: mainSha = null, main_log: mainLog = null, prs = [], memo = {}, lanes = {}, refs = [], left = {}, progress = () => {} } = {}) {
  memo.runs ||= {};
  const out = {}, keep = new Set(), ask = [];
  const prOf = new Map((prs || []).filter(p => p.state === 'merged' && p.sha).map(p => [p.sha, p.number]));
  for (const r of runs) {
    const base = r.data?.base, head = r.end?.head ?? left[r.id];
    if (!(base || r.home) || !head || !mainSha) { out[r.id] = UNKNOWN; continue; }
    if (base === head) { out[r.id] = { own: 0, on_main: 'none', how: null, took: null, reachable: true }; continue; }
    const k = `own ${base ?? '-'} ${head}`, e = memo.runs[k];
    keep.add(k);
    if (e?.r === RUN_RULES && (e.v.on_main === 'yes' || e.main === mainSha)) out[r.id] = e.v;
    else ask.push({ id: r.id, base, head, k, lane: r.data?.lane ?? null, was: e?.r === RUN_RULES ? e.v.own : null, end: endMs(r) });
  }
  const tipOf = new Map((refs || []).map(x => [x.name, (x.local || x.remote)?.sha]).filter(([, s]) => s));
  // a head on no branch: the lane's own branch first, then at most the branches whose name holds the lane's name (no walk over every ref);
  // the first that holds every commit main lacks (`git cherry` prints none of them '+') is where the work is
  const heldBy = async (lane, base, head, off) => {
    const seg = lane ? String(lane).split('/').pop() : null;
    const cand = [...new Set([lanes[lane], ...(seg ? [...tipOf.keys()].filter(n => n.split('/').includes(seg)) : [])].filter(n => n && tipOf.has(n)))].slice(0, HELD_MAX);
    for (const n of cand) {
      const ch = await git(['cherry', tipOf.get(n), head, base], repo);
      if (ch === null) continue;
      const plus = new Set(lines(ch).filter(l => l.startsWith('+')).map(l => l.slice(2).trim()));
      if (off.every(s => !plus.has(s))) return n;
    }
    return null;
  };
  const answers = new Map(), NONE = { own: 0, on_main: 'none', how: null, took: null, reachable: true };
  // origin's main reflog, read once a scan and only when a run is asked: [[sha, epoch ms], ...] newest first
  let log = null;
  const reflog = () => (log ||= mainLog ? git(['log', '-g', '--date=unix', '--format=%H%x09%gd', mainLog], repo).then(o => lines(o).map(l => { const [s, d] = l.split('\t'); return [s, Number(/@\{(\d+)\}$/.exec(d)?.[1]) * 1000]; })) : Promise.resolve([]));
  // main's own line (gitfacts broughtIn), read once a scan and only when a run on main is asked: [{ sha, p1 (its first parent), ct (epoch s), subj }, ...] oldest first
  let trunk = null;
  const mainLine = () => (trunk ||= git(['log', '--first-parent', '--reverse', '--format=%H%x09%P%x09%ct%x09%s', mainSha], repo).then(o => lines(o).map(l => { const [sha, par, ct, ...s] = l.split('\t'); return { sha, p1: par.split(' ')[0], ct, subj: s.join('\t') }; })));
  // main at the run's end: the newest logged value at or before it (none logged then, or no end time: none)
  const mainAt = async end => (Number.isFinite(end) ? [(await reflog()).find(([, t]) => t <= end)?.[0]].filter(Boolean) : []);
  const count = async (head, base, ...not) => { if (!base) return undefined; const n = await git(['rev-list', '--count', ...ownRevs(head, base, ...not)], repo); return n === null ? null : Number(n.trim()) || 0; };   // undefined: no start commit to count from
  await pool([...new Map(ask.map(a => [a.k, a])).values()], async ({ base, head, k, lane, was, end }) => {
    let v = null;
    const then = await mainAt(end);
    if ((await git(['merge-base', '--is-ancestor', head, mainSha], repo)) !== null) {
      // a fast-forward: the head itself sits on main's own line; else the commit of that line that brought it in
      const line = await mainLine(), ff = line.find(c => c.sha === head), by = ff ?? broughtIn(line, lines(await git(['rev-list', '--ancestry-path', `${head}..${mainSha}`], repo)));
      const pr = Number(/(?:Merge pull request #|\(#)(\d+)/.exec(ff ? '' : by?.subj)?.[1]) || prOf.get(head) || null;
      // main then: the merge's first parent (main just before it took the run) and main at the run's end; a fast-forward left only the
      // latter: with no reflog for it, the last scan's count, else no main
      const own = !by || (!base && ff) ? null : ff && !then.length && was != null ? was : await count(head, base, ff ? null : by.p1, ...then);
      if (own === null) { answers.set(k, UNKNOWN); progress(); return; }   // git gave no answer: the next scan asks again
      v = own === 0 ? NONE : { own: own ?? null, on_main: 'yes', how: 'on main', took: { sha: by.sha, at: new Date(Number(by.ct) * 1000).toISOString(), pr }, reachable: true };
    } else {
      const own = await count(head, base, mainSha);   // main then = main now: what landed since by a squash or a rebase is a copy, still counted
      if (own == null) { answers.set(k, { own: null, on_main: 'gone', how: null, took: null, reachable: false }); progress(); return; }   // the commit itself is gone (gc'd)
      // cherry leaves out merge commits and every commit already an ancestor of main, so an EMPTY answer for this non-empty range is a
      // yes on purpose: a merge run's range (main merged into the lane) whose lane is merged holds only merges and commits main has
      const ch = own ? await git(['cherry', mainSha, head, base], repo) : null, off = lines(ch).filter(l => l.startsWith('+')).map(l => l.slice(2).trim());
      if (!own) v = NONE;   // only merges of main
      else if (ch !== null && !off.length) v = { own, on_main: 'yes', how: 'patches on main', took: null, reachable: null };
      else if (prOf.has(head)) v = { own, on_main: 'yes', how: 'PR merged', took: { sha: null, at: null, pr: prOf.get(head) }, reachable: null };
      else {
        const on = lines(await git(['for-each-ref', '--count=1', '--contains', head, '--format=%(refname)', 'refs/heads', 'refs/remotes'], repo)).length > 0;
        const held = on || ch === null ? null : await heldBy(lane, base, head, off);
        v = { own, on_main: on || held ? 'no' : 'gone', how: null, took: null, reachable: on, ...(held ? { held } : {}) };
      }
    }
    memo.runs[k] = { v, main: mainSha, r: RUN_RULES };
    answers.set(k, v);
    progress();
  });
  for (const a of ask) out[a.id] = answers.get(a.k);
  for (const r of runs) if (r.home && !['yes', 'none'].includes(out[r.id].on_main)) out[r.id] = UNKNOWN;
  // commits counted up to a stand-in on main's own line (took names it) are main's: RUN-b-1187 was killed after 4 min, its worktree's next run started at the merge
  // of another lane, and the drawer read "77 commits, on main"
  for (const r of runs) if (!r.end?.head && left[r.id]) out[r.id] = out[r.id].own && out[r.id].took?.sha === left[r.id] ? UNKNOWN : { ...out[r.id], left: left[r.id] };
  for (const k of Object.keys(memo.runs)) if (!keep.has(k)) delete memo.runs[k];   // a long-lived memo stays small
  return out;
}

// merge-credit MC1 (RM-b-120): THE answer to "this run's work is on main", whoever landed it (a PR, a hand merge, a fast-forward): its
// scanRuns fact (g: branches.json runs[RUN-n], the tick's refresh - no git on a reader's path) has commits of its own and all on main.
// MC1-r2: a run the scan has no line for (another home's, ended past runsToScan's window) is not "not landed": it built (base other than
// head) and its end head is on main by sha (the roadmap world's ancestry batch, sha -> true | false | null; no reader: no answer).
// The roadmap (landed stage, stuck fold), the digest (finished, bad ends), the lane state and `norn runs` read it. -> '<end head> on main' | null
export const runOnMain = (g, r, sha = null) => { const h = r.end?.head ?? g?.left;
  return (g ? g.on_main === 'yes' && g.own : madeCommit(r, null) && sha?.(h) === true) ? `${String(h ?? '').slice(0, 8)} on main` : null; };

// a run whose branch is its lane's: not a check-in's or a helper's, which end on whatever the checkout they read stands on (branch audit-state read lane "checkin")
const onLane = r => !!r.data?.lane && isWork(r.data);
/** `norn branches --refresh` (and the detached spawns of the tick and the beat): scan the project's repo, write <state>/branches.json. Two may run at
 *  once - the beat starts one when main moved while the tick's still runs: the facts of the one that started later stay. Never throws. */
export async function refreshBranches(p, { git = gitA, gh = ghA, now = Date.now(), items = null } = {}) {
  const f = branchesFile(p.state), old = readBranches(p.state), newer = () => { const c = readBranches(p.state); return c && Date.parse(c.at) > now ? c : null; };
  try {
    const { repo, main, remote } = deliverableConfig(p);
    if (!repo) return save(f, { at: new Date(now).toISOString(), error: 'the project has no repo', refs: [], worktrees: [], memo: {} });
    const memo = old?.memo || {};
    let n = 0;   // what a first scan learned survives a stop: the memo is written every 10 answers (the old facts stay until the scan ends)
    const progress = () => { if (++n % 10 === 0 && !newer()) save(f, { ...(old || { refs: [], worktrees: [] }), memo }); };
    const facts = await scanBranches(repo, { main, remote: remote || 'origin', git, gh, memo, now, progress });
    // run-closure S1: the per-run facts (closure.mjs reads them); records unreadable = no runs section this pass, the branch facts still land
    let runs, none = old?.none ?? [];
    try {
      const its = items || loadState(p.state).items, copied = copyItems(p.state, 'run'), h = homeOf(p.state)?.id;   // a lane's branch by the name its runs type (this home's lanes bare)
      // refs[].ran: the lane whose run ended on the branch last, at any home (the copies are 7 MB: read here, never on a page's request) - what names the lane of a
      // branch whose name does not (norn/ci-fix-45272302117 is lane a/ci-fix's)
      const ran = new Map([...Object.values(its), ...copied].filter(r => r.kind === 'run' && r.end?.branch && onLane(r)).sort((a, b) => Date.parse(a.created) - Date.parse(b.created)).map(r => [r.end.branch, r.data.lane]));
      for (const r of facts.refs) if (ran.has(r.name)) r.ran = ran.get(r.name);
      const lanes = Object.fromEntries(Object.values(its).filter(l => l.kind === 'lane' && l.data?.branch).map(l => [laneNameIn(l.id, h), l.data.branch]));
      // + the one run of each open lane of another home that says whether its work landed: that home may be paused, and then nobody there writes down that it did
      const there = Object.values(its).filter(l => l.kind === 'lane' && l.state !== 'archived').map(l => builtThere(copied.filter(r => r.data?.lane === laneNameIn(l.id, h)))).filter(Boolean);
      runs = await scanRuns(repo, [...runsToScan(its, { now }), ...there], { git, main_sha: facts.main_sha, main_log: `refs/remotes/${facts.remote}/${facts.main}`, prs: facts.prs, memo, lanes, refs: facts.refs, left: leftHeads(its, facts.worktrees), progress });
      // a line that leaves the window takes the one answer with it that the record alone gets wrong: no commit of its own though its head moved (it only
      // took main) - its stage read done from then on. Those ids stay (about 170 a month; the roadmap's world reads them)
      none = [...new Set([...none, ...Object.keys(old?.runs ?? {}).filter(id => !(id in runs) && old.runs[id].own === 0 && its[id] && madeCommit(its[id], null))])];
    } catch { runs = old?.runs; }   // records unreadable or a git child threw: the last runs section stays, the next refresh asks again
    const later = newer(); if (later) return later;
    const out = save(f, { ...facts, runs, none, memo });
    // git-perf S1: the slow landing rules of the deliverables (squash / rebase / content) run here, off the tick and the fill: every
    // reader keeps a tip's "not on main" answer across main moves (dlvmerge landedOn), this detached refresh asks them again
    try { deliverablesView({ stateDir: p.state, project: p, now, refresh: true }); } catch { /* the readers keep the last answers */ }
    return out;
  } catch (e) { return newer() ?? save(f, { ...(old || { refs: [], worktrees: [] }), error: `scan failed: ${String(e.message).split('\n')[0]}` }); }
}
function save(f, c) { try { atomicWrite(f, JSON.stringify(c), { dir: true }); } catch { /* the view still answers */ } return c; }
export function readBranches(state) { try { return JSON.parse(fs.readFileSync(branchesFile(state), 'utf8')); } catch { return null; } }

/** the tick: a detached `norn branches --refresh` when the cache is older than ttlMs and none started in the last ttlMs. A message or null. */
export function tickBranches(p, state, { spawnFn, now = Date.now(), ttlMs = BRANCHES_TTL_MS } = {}) {
  if (!p?.file) return null;
  const at = Date.parse(readBranches(state)?.at ?? '');
  if (Number.isFinite(at) && now - at < ttlMs) return null;
  try { if (now - fs.statSync(refreshMark(state)).mtimeMs < ttlMs) return null; } catch { /* never started */ }
  return spawnRefresh(p, state, { spawnFn });
}
// the start mark of the last refresh. The child writes it (markRefresh, first thing in `norn branches --refresh`), never the dashboard's
// thread: a tick that comes in the moment between the spawn and the child's mark starts at most one extra refresh
const refreshMark = state => path.join(state, 'branches.started');
export function markRefresh(state, now = Date.now()) { try { fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(refreshMark(state), String(now)); } catch { /* the refresh still runs */ } }
/** start `norn branches --refresh` detached (the tick, and the page after an owner action); it writes nothing itself */
export function spawnRefresh(p, state, { spawnFn } = {}) {
  const args = [NORN, 'branches', '--refresh', '--project', p.file, '--state', state];
  let r = spawnFn ? spawnFn(process.execPath, args) : null;
  if (!r) { const c = spawn(process.execPath, args, { cwd: p.root || state, detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); r = { pid: c.pid }; }
  return `branches refresh: started pid ${r?.pid ?? '?'}`;
}

// ---------- the fast half: rows from the cached facts + the records now ----------
/**
 * branchesView({ facts, items (loadState().items), live (Set of live run ids), dlvs (loadDeliverables() values), project (name), home (the home id: lane L:b/x is x), now,
 * staleDays, exists (path -> bool), keys (path -> pathKey, from viewKeysA) }) -> { at, error, rows, counts { state: n } }. A row: name, kind branch|worktree, where local|remote|both,
 * diverged, tip, ahead, behind, last, author, subject, merged, how, worktree { path, dirty, missing, primary } | null, lane { name, state } | null,
 * run (the lane's / worktree's newest run) | null, dlv { id, via branch|lane|name } | null, pr { number, state (null: no list and no record says), url } | null (this very
 * branch's, never the one of the lane's other branch; pr_unread: GitHub was not read for it), live (a running / queued
 * run on it: its id) | null, dropped { why, dec } | null (a `norn branches drop` ruling on this tip), state, why, acts.
 */
export function branchesView({ facts, items = {}, live = new Set(), dlvs = [], project = null, home = null, now = Date.now(), staleDays = STALE_DAYS, exists = p => fs.existsSync(p), keys = new Map() } = {}) {
  if (!facts) return { at: null, error: null, rows: [], counts: {} };
  viewCounts.builds++;
  const all = Object.values(items), laneRecs = all.filter(i => i.kind === 'lane'), runs = all.filter(i => i.kind === 'run');
  // dash-speed S1a: each path keyed once per call (pathKey is a sync realpath, and walks up the parents of a missing path). Local to
  // this call: a process-wide memo goes stale when a worktree is made or removed. dash-process P5: the dashboard hands in every key,
  // read on fs.promises beforehand (viewKeysA), so its build realpaths nothing; the CLI's one-shot view keys here
  const keyOf = p => { if (!keys.has(p)) keys.set(p, pathKey(p)); return keys.get(p); };
  const laneByName = new Map(laneRecs.map(l => [laneNameIn(l.id, home), l]));
  const runsOfLane = new Map(), runsOfWt = new Map();
  for (const r of runs) {
    if (r.data?.lane) (runsOfLane.get(r.data.lane) || runsOfLane.set(r.data.lane, []).get(r.data.lane)).push(r);
    if (r.data?.worktree) { const k = keyOf(r.data.worktree); (runsOfWt.get(k) || runsOfWt.set(k, []).get(k)).push(r); }
  }
  const isLive = r => !!r && (live.has(r.id) || r.state === 'queued');
  // the words of the live run among rs (a running one first): "RUN-7 is running" / "RUN-9 is queued"; null when none is live
  const liveOf = rs => { const xs = rs.filter(isLive); return xs.find(x => live.has(x.id)) || xs[0] || null; };
  const liveWords = rs => { const r = liveOf(rs); return r ? `${r.id} is ${live.has(r.id) ? 'running' : 'queued'}` : null; };
  // run-closure S3: `norn branches drop` rulings (a decision naming the branch and its tip): one covers that tip only, a moved tip voids it
  const drops = new Map();
  for (const d of all.filter(i => i.kind === 'decision' && i.state === 'in-force' && i.data?.drop?.branch).sort((a, b) => idNum(a.id) - idNum(b.id))) drops.set(d.data.drop.branch, d);
  const droppedOf = (name, tip) => { const d = drops.get(name); return d && d.data.drop.tip === tip ? { why: d.data.why, dec: d.id } : null; };
  const wtOf = new Map(facts.worktrees.filter(w => w.branch).map(w => [w.branch, w]));
  const prOf = new Map();
  for (const p of facts.prs || []) { const o = prOf.get(p.head); if (!o || (p.state === 'open' && o.state !== 'open') || (o.state !== 'open' && p.number > o.number)) prOf.set(p.head, p); }
  const openDlvs = dlvs.filter(d => d.kind === 'deliverable' && !['superseded', 'dropped'].includes(d.state));
  // a deliverable's PR the list does not hold: merged when the record has its merge, open only when it is newer than the list; else nobody read it.
  // It said "open" for 178 merged PRs, and their branches had no Delete (22 December)
  const newestPr = Math.max(0, ...(facts.prs || []).map(p => p.number));
  const recordPr = d => { const e = d.history.findLast(h => h.ev === 'pr' && h.data?.url)?.data; return e ? { ...e, state: d.history.some(h => h.ev === 'merged' && h.data?.pr === e.number) ? 'merged' : e.number > newestPr ? 'open' : null } : null; };
  const dlvOf = (name, lane) => {
    const pick = (xs, via) => { const d = xs.sort((a, b) => idNum(b.id) - idNum(a.id))[0]; return d ? { d, via } : null; };
    return pick(openDlvs.filter(d => d.data?.branch === name), 'branch') || (lane ? pick(openDlvs.filter(d => d.data?.lane === lane), 'lane') : null)
      || pick(openDlvs.filter(d => branchSlug(d.data?.branch) === branchSlug(name)), 'name');
  };
  // the lane of a branch: a LANE record naming it, the lane of the runs in its worktree, the one its name holds, then the one the scan saw end on it (ran). A name is
  // norn/[<home>/][<project>/]<lane> (lanenew.mjs laneBranchPrefix), and another home's lane is <home>/<lane> here
  const laneByBranch = new Map(), laneByWt = new Map();   // the first lane record of each, as a find over laneRecs gives
  for (const l of laneRecs) {
    if (l.data?.branch != null && !laneByBranch.has(l.data.branch)) laneByBranch.set(l.data.branch, l);
    if (l.data?.worktree) { const k = keyOf(l.data.worktree); if (!laneByWt.has(k)) laneByWt.set(k, l); }
  }
  const known = n => (laneByName.has(n) || runsOfLane.has(n) ? { name: n, rec: laneByName.get(n) ?? null } : null);
  const named = name => { const [top, ...xs] = name.split('/'), lane = xs.pop(); return top === 'norn' && lane ? [...xs.filter(x => x !== home && x !== project), lane].join('/') : null; };
  const laneOf = (r, wt) => {
    const rec = laneByBranch.get(r.name) || (wt && laneByWt.get(keyOf(wt.path)));
    if (rec) return { name: laneNameIn(rec.id, home), rec };
    return known(wt && newest((runsOfWt.get(keyOf(wt.path)) || []).filter(onLane))?.data.lane) ?? known(named(r.name)) ?? (r.ran ? { name: r.ran, rec: laneByName.get(r.ran) ?? null } : null);
  };
  // a merge the record holds for exactly this tip: what git still counts off main is no work that waits - a squash gave it another patch, or a ruling dropped it
  const landedAt = (dv, sha) => (dv?.via === 'branch' && dv.d.data?.tip === sha ? landedOf(dv.d) : null);
  const runBrief = r => (r ? { id: r.id, state: r.state, outcome: r.end?.outcome ?? null } : null);
  const rows = facts.refs.map(r => {
    const tip = r.local || r.remote, wt = r.local ? wtOf.get(r.name) || null : null, l = laneOf(r, wt);
    const lr = l ? newest([...(runsOfLane.get(l.name) || [])]) : null, wr = wt ? newest([...(runsOfWt.get(keyOf(wt.path)) || [])]) : null;
    const lrs = [lr, wr, ...(l ? runsOfLane.get(l.name) || [] : [])], live1 = liveWords(lrs);
    const lane = l ? { name: l.name, state: l.rec?.state ?? 'gone' } : null;
    const wtGone = l?.rec && l.rec.state !== 'archived' && l.rec.data?.worktree && r.local && !exists(l.rec.data.worktree);
    const lost = !l ? null : !l.rec ? `lane ${l.name} has runs but no LANE record` : lr && (lr.state === 'lost' || (lr.state === 'running' && !live.has(lr.id))) ? `lane ${l.name}'s last run ${lr.id} is lost`
      : wtGone ? `lane ${l.name}'s worktree ${fwd(l.rec.data.worktree)} is gone` : null;
    const dv = dlvOf(r.name, l?.name), pr = prOf.get(r.name) || r.pr || (dv?.via === 'branch' && recordPr(dv.d)) || null, landed = landedAt(dv, tip.sha), dropped = droppedOf(r.name, tip.sha);
    // no pull request came from it, and no run is known to have made a commit on it: nobody can say that work of it is on main
    const empty = !!r.trunk && !pr && !r.pr_unread && !lrs.some(x => x && madeCommit(x, facts.runs?.[x.id]?.own ?? null) && (x.end.branch ?? r.name) === r.name);
    const f = { merged: r.merged, empty, live: live1, lane: lane && lane.state !== 'gone' ? lane : null, lost, landed, dropped, done: lr?.end?.outcome === 'done', dlv: !!dv, last: tip.last, unrelated: !!r.unrelated };
    const s = branchState(f, { now, staleDays });
    return { name: r.name, kind: 'branch', where: r.local && r.remote ? 'both' : r.local ? 'local' : 'remote', diverged: !!(r.local && r.remote && r.local.sha !== r.remote.sha),
      tip: tip.sha, ahead: r.ahead, behind: r.behind, last: tip.last, author: tip.author, subject: tip.subject, merged: r.merged, how: r.how, ...(r.unrelated ? { unrelated: true } : {}),
      worktree: wt ? { path: wt.path, dirty: wt.dirty, missing: wt.missing, primary: wt.primary, head: wt.head } : null, lane, run: runBrief(lr || wr),
      dlv: dv ? { id: dv.d.id, via: dv.via, branch: dv.d.data?.branch ?? null } : null, pr: pr ? { number: pr.number ?? null, state: pr.state ?? null, url: pr.url ?? null } : null, pr_unread: !pr && !!r.pr_unread,
      live: liveOf(lrs)?.id ?? null, dropped, ...s };
  });
  // detached worktrees (merge worktrees under state/<p>/mq, a hand checkout): one row each, with the run that used it
  for (const w of facts.worktrees.filter(x => !x.branch)) {
    const r = newest([...(runsOfWt.get(keyOf(w.path)) || [])]);
    const merged = !!w.merged && w.dirty === 0 && !w.primary;   // it holds no work, whatever its run came to
    const lost = !merged && r && (r.state === 'lost' || (r.state === 'running' && !live.has(r.id))) ? `its run ${r.id} is lost` : null;
    const s = branchState({ merged: false, live: liveWords([r]), lane: null, lost, detached: true, last: null }, { now, staleDays });
    const left = [r ? `left by ${r.id} (${r.end?.outcome ?? r.state})` : /\/mq\//.test(w.path) ? 'a merge worktree no run names' : null, merged ? 'its commits hold nothing that main lacks, nothing is uncommitted: prunable' : null].filter(Boolean).join('; ');
    const leftover = !s.state.match(/in progress|lost/) && left ? { state: 'stale', why: left } : null;
    rows.push({ name: `(detached) ${path.basename(w.path)}`, kind: 'worktree', where: 'local', diverged: false, tip: w.head, ahead: null, behind: null, last: null, author: null, subject: null,
      merged, how: null, worktree: { path: w.path, dirty: w.dirty, missing: w.missing, primary: w.primary, head: w.head }, lane: r?.data?.lane ? { name: r.data.lane, state: laneByName.get(r.data.lane)?.state ?? 'gone' } : null,
      run: runBrief(r), dlv: null, pr: null, live: liveOf([r])?.id ?? null, dropped: null, ...(leftover || s) });
  }
  for (const x of rows) x.acts = actsOf(x, facts);
  sortBranches(rows);
  const counts = Object.fromEntries(BRANCH_STATES.map(s => [s, rows.filter(x => x.state === s).length]));
  return { at: facts.at, error: facts.error ?? null, main: facts.main, github: facts.github ?? null, rows, counts };
}

/** the paths a branchesView keys: the runs' and lanes' worktrees, branches.json's worktrees */
export const viewPaths = (facts, items = {}) => new Set([...Object.values(items).filter(i => (i.kind === 'run' || i.kind === 'lane') && i.data?.worktree).map(i => i.data.worktree),
  ...(facts?.worktrees || []).map(w => w.path)]);
/** dash-process P5: viewPaths keyed on fs.promises (path -> pathKey), for branchesView's keys: a request reads them off the loop */
export const viewKeysA = async (facts, items) => new Map(await Promise.all([...viewPaths(facts, items)].map(async p => [p, await pathKeyA(p)])));
/** the branchesView calls that built rows (a fold with no branches.json builds none): the dashboard's memo tests count them */
export const viewCounts = { builds: 0 };

// the owner's row actions: only what cannot lose unmerged work (a merged branch, a clean worktree); none while a run uses the row, and no way on for work ruled dropped
function actsOf(x, facts) {
  const busy = x.state === 'in progress', acts = [];
  if (x.kind === 'branch' && x.merged && !x.worktree && !busy && x.pr?.state !== 'open') acts.push('delete');
  if (x.worktree && !x.worktree.primary && !x.worktree.missing && x.worktree.dirty === 0 && !busy) acts.push('rmwt');
  const joins = x.kind === 'branch' && !x.merged && !x.dropped && !x.unrelated;   // GitHub opens no pull request for a branch that shares no commit with main, and no lane can land it
  if (joins && x.where !== 'local' && !x.pr && facts.github) acts.push('pr');
  if (joins && !x.lane && !x.dlv) acts.push('adopt');
  return acts;
}
/** the GitHub page that opens a PR for a branch (the owner creates it there; Norn sends nothing) */
export const prUrl = (github, main, branch) => `https://github.com/${github}/compare/${encodeURIComponent(main)}...${branch.split('/').map(encodeURIComponent).join('/')}?expand=1`;

/** the view of one loaded project: its cache + its records now */
export function projectBranches(p, { now = Date.now(), items = null, live = null } = {}) {
  const st = items ? { items } : loadState(p.state);
  return branchesView({ facts: readBranches(p.state), items: st.items, live: live ?? new Set(liveIn(p.state).map(r => r.id)), dlvs: Object.values(loadDeliverables(p.state)), project: p.name, home: homeOf(p.state)?.id, now });
}

// ---------- the owner's actions (a click on the page; each returns what its Undo needs) ----------
export class BranchActError extends Error { constructor(msg, code = 409) { super(msg); this.code = code; } }
const okName = b => typeof b === 'string' && /^[\w.\-/]+$/.test(b) && !b.startsWith('-') && !b.includes('..');
/** the row as the cache sees it, re-checked against git now (a stale cache never deletes) */
function rowNow(p, kind, key) {
  const v = projectBranches(p), x = v.rows.find(r => (kind === 'branch' ? r.kind === 'branch' && r.name === key : r.worktree && pathKey(r.worktree.path) === pathKey(key)));
  if (!x) throw new BranchActError(`${key} is not in the branch list (refresh, then try again)`, 404);
  return x;
}
function patch(p, fn) { const c = readBranches(p.state); if (c) { fn(c); save(branchesFile(p.state), c); } }

/** delete a merged branch, local and origin copies; refused unless git agrees it is merged now. -> { branch, local, remote } (the shas) */
export function deleteBranch(p, branch, { git = makeGit() } = {}) {
  if (!okName(branch)) throw new BranchActError('bad branch name', 400);
  const x = rowNow(p, 'branch', branch);
  if (!x.acts.includes('delete')) throw new BranchActError(`${branch} cannot be deleted here: ${x.state} (only a merged branch with no worktree, no open PR and no run)`);
  const { repo, main, remote = 'origin' } = deliverableConfig(p), r = remote || 'origin';
  const sha = ref => git(repo, ['rev-parse', '--verify', '--quiet', ref], { allowFail: true })?.trim() || null;
  const local = sha(`refs/heads/${branch}`), rem = sha(`refs/remotes/${r}/${branch}`);
  for (const t of [local, rem].filter(Boolean)) if (!workOnMain(repo, t, main, { git })) throw new BranchActError(`${branch} at ${t.slice(0, 9)} is not on ${main} now: kept`);
  if (rem) { const o = git(repo, ['push', r, '--delete', branch], { allowFail: true }); if (o === null) throw new BranchActError(`git push ${r} --delete ${branch} failed (offline?): nothing deleted`, 502); }
  if (local) git(repo, ['branch', '-D', branch]);
  patch(p, c => { c.refs = (c.refs || []).filter(f => f.name !== branch); });
  return { branch, local, remote: rem };
}
/** Undo of deleteBranch: the branch back at the same commits */
export function restoreBranch(p, { branch, local, remote }, { git = makeGit() } = {}) {
  if (!okName(branch)) throw new BranchActError('bad branch name', 400);
  const { repo, remote: rn = 'origin' } = deliverableConfig(p), sha = s => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
  if (local && sha(local)) git(repo, ['branch', branch, local]);
  if (remote && sha(remote) && git(repo, ['push', rn || 'origin', `${remote}:refs/heads/${branch}`], { allowFail: true }) === null) throw new BranchActError(`restoring ${rn}/${branch} failed (offline?); the local branch is back`, 502);
  return { branch };
}
/** remove a clean worktree (git refuses a dirty one). -> { path, branch, head } */
export function removeWorktree(p, wtPath, { git = makeGit() } = {}) {
  const x = rowNow(p, 'worktree', String(wtPath));
  if (!x.acts.includes('rmwt')) throw new BranchActError(`${wtPath} cannot be removed here: only a clean worktree no run uses`);
  const { repo } = deliverableConfig(p);
  const why = removeWorktreeDir({ repo, wt: x.worktree.path, git, waitMs: 5000 });
  if (why) throw new BranchActError(`${x.worktree.path} is not removed: ${why}`);
  patch(p, c => { c.worktrees = (c.worktrees || []).filter(w => pathKey(w.path) !== pathKey(x.worktree.path)); });
  return { path: x.worktree.path, branch: x.kind === 'branch' ? x.name : null, head: x.worktree.head };
}
/** Undo of removeWorktree: the worktree back on its branch (or detached at its commit) */
export function restoreWorktree(p, { path: wt, branch, head }, { git = makeGit() } = {}) {
  const { repo } = deliverableConfig(p);
  if (typeof wt !== 'string' || !wt) throw new BranchActError('path is required', 400);
  if (branch && !okName(branch)) throw new BranchActError('bad branch name', 400);
  if (!branch && !/^[0-9a-f]{40}$/.test(String(head))) throw new BranchActError('head is required for a detached worktree', 400);
  if (git(repo, branch ? ['worktree', 'add', wt, branch] : ['worktree', 'add', '--detach', wt, head], { allowFail: true }) === null) throw new BranchActError(`git worktree add ${wt} failed`, 500);
  return { path: wt };
}
/** adopt a branch no lane owns: a LANE record naming it (its worktree when it has one). Undo = archive the lane. -> { lane } */
export function adoptBranch(p, branch, { lane = null, by = 'dashboard' } = {}) {
  if (!okName(branch)) throw new BranchActError('bad branch name', 400);
  const x = rowNow(p, 'branch', branch);
  if (!x.acts.includes('adopt')) throw new BranchActError(`${branch} cannot be adopted: ${x.lane ? `it is lane ${x.lane.name}'s` : x.unrelated ? `it ${APART}` : x.state}`);
  const name = lane || branch.split('/').pop().replace(/[^A-Za-z0-9_.-]/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)) throw new BranchActError(`no lane name from ${branch}: pass one`, 400);
  if (loadState(p.state).items['L:' + name]) throw new BranchActError(`lane ${name} exists already: pick another name`);
  const e = record(p.state, { kind: 'lane', ev: 'create', by, data: { name, branch, ...(x.worktree ? { worktree: x.worktree.path } : {}) } });
  return { lane: name, id: e.id };
}

/** run-closure S3: rule a branch's work given up - a decision naming the branch and its tip now (a new commit voids it). Nothing is deleted.
 * -> { branch, tip, dec } */
export function dropBranch(p, branch, { why, refs = [], by = 'owner' } = {}) {
  if (!okName(branch)) throw new BranchActError('bad branch name', 400);
  if (!why) throw new BranchActError('a drop needs --why', 400);
  const x = rowNow(p, 'branch', branch);
  if (x.merged) throw new BranchActError(`${branch} is merged: nothing to drop`);
  if (x.live) throw new BranchActError(`${branch}: ${x.live} is live on it - stop it first`);
  const e = record(p.state, { kind: 'decision', ev: 'create', by, data: { lane: x.lane?.name ?? branchSlug(branch), question: `drop the work of branch ${branch} at ${x.tip.slice(0, 9)}?`,
    choice: 'drop', why, not_an_answer: true, ...(refs.length ? { refs } : {}), drop: { branch, tip: x.tip } } });
  return { branch, tip: x.tip, dec: e.id };
}

// ---------- the CLI's text ----------
const age = (ms, now) => (Number.isFinite(ms) ? `${Math.max(0, Math.floor((now - ms) / DAY))} d` : '-');
/** one line per row: state, branch, where, lane, ahead/behind, age, author, worktree, PR, deliverable */
export function branchLines(v, { now = Date.now() } = {}) {
  const pad = (s, n) => String(s ?? '-').padEnd(n).slice(0, Math.max(n, String(s ?? '-').length));
  return v.rows.map(x => [pad(x.state, 14), pad(x.name, 44), pad(x.where, 6), pad(x.lane ? `${x.lane.name} (${x.lane.state})` : 'no lane', 28),
    pad(x.ahead === null ? '-' : `+${x.ahead}/-${x.behind}`, 10), pad(age(x.last, now), 5), pad(x.author, 14),
    x.worktree ? `wt ${x.worktree.missing ? 'missing' : `${x.worktree.dirty ?? '?'} dirty`}` : '', x.pr ? `PR #${x.pr.number} ${x.pr.state ?? '(state not read)'}` : x.pr_unread ? 'PR not read' : '', x.dlv ? `${x.dlv.id}${x.dlv.via !== 'branch' ? ` (tracked as ${x.dlv.branch})` : ''}` : '', `- ${x.why}`]
    .filter(Boolean).join(' ').trimEnd());
}
