// The worktrees of finished lanes, and their temp folders (the `worktrees` and `lane-temp` steps of clean.mjs). Until 22 December 2026 only the tick's own archive removed one, in the same
// breath: a lane archived by the controller, a check-in, the owner or the dashboard kept its folder for good (99 of the 101 leftovers on one PC, 22 to
// 184 MB each), and a removal that stopped half-way was never taken up again. So this step starts at the folders under <state>/wt, whoever archived the lane.
// A folder goes when all of this holds, the cheap questions first:
//   the records  every lane of this home that names it (by its name, its worktree, a run that worked there) is archived for policy.clean.worktree_days, and no
//                run of theirs is live (a start on an archived lane reopens it, a moment later)
//   git          lists it, not locked, no merge or rebase under way, nothing uncommitted, its HEAD on main
//   its files    every ignored file sits under a name that is made again (DERIVED); git deletes the others with the worktree and says nothing
// Work ruled dropped keeps its folder (CHECKIN.md 2j). Every other folder stays, with its why; `risk` marks one that holds work nobody else has: the
// digest lists it (digest.mjs). A folder git no longer lists goes only when Norn itself had begun to remove it.
// A temp folder (scratch.mjs runTemp) holds what a run may lose, so the records alone decide. One thing in it can be more: a git worktree somebody made there.
import fs from 'node:fs';
import path from 'node:path';
import { loadState, homeOf, homeOfId, laneNameIn } from './records.mjs';
import { LIVE, endMs } from './runchain.mjs';
import { lanesTemp } from './scratch.mjs';
import { pathKey, fwd } from './config.mjs';
import { deliverableConfig, loadDeliverables } from './deliverables.mjs';
import { mergeConfig } from './mergecfg.mjs';
import { landedTip } from './dlvgit.mjs';
import { mergeLatch, doneTipOf } from './dlvmerge.mjs';
import { droppedTips } from './lifecycle.mjs';
import { readBranches } from './branches.mjs';
import { worktreeList, dirtyLines, gitDirs } from './gitfacts.mjs';
import { removeDir, removeWorktreeDir } from './mergewt.mjs';
import { acquireLock } from './wtlock.mjs';
import { renameRetry } from './atomic.mjs';

const HOUR = 3600e3, DAY = 24 * HOUR;
const NAMED = 5;        // a why names this many files, then counts
const UNKNOWN_DAYS = 14;   // a temp folder no record names: this long after its newest file
const GONE = '_gone-';   // a temp folder on its way out; no lane's name begins so (lanenew.mjs LANE_RE)
// what a build, a test run or an install makes again
const DERIVED = /^(node_modules|target|\.venv|venv|__pycache__|\.pytest_cache|\.ruff_cache|\.mypy_cache|\.hypothesis|\.tox|\.nox|dist|build|coverage|htmlcov|\.coverage|.+\.egg-info|.+\.py[co])$/i;
// what Norn's own engine leaves in a worktree of Norn itself
const NORN_OWN = /^(state\/(tools|testcache|locks)|state\/[^/]+\/(code|slop)|local\/cpu\.jsonl|AGENTS\.md)(\/|$)/;

const some = xs => `${xs.slice(0, NAMED).join(', ')}${xs.length > NAMED ? ` and ${xs.length - NAMED} more` : ''}`;
const ago = ms => (ms < 2 * DAY ? `${Math.floor(ms / HOUR)} h` : `${Math.floor(ms / DAY)} days`);

// the lanes of this home that name the folder and the runs that worked there or for them. A run whose lane has no record here is `stray`: nothing says it is over
function namedBy(items, hm, wt) {
  const name = path.basename(wt), low = name.toLowerCase(), k = pathKey(wt), all = Object.values(items);
  const here = w => !!w && path.posix.basename(fwd(w)).toLowerCase() === low && pathKey(w) === k;   // the name first: pathKey reads the disk
  const runs = all.filter(i => i.kind === 'run'), there = runs.filter(r => here(r.data?.worktree)), ran = new Set(there.map(r => r.data.lane));
  const lanes = all.filter(i => i.kind === 'lane' && homeOfId(i.id, hm?.bare_home ?? null) === (hm?.id ?? null)).map(l => ({ l, n: laneNameIn(l.id, hm?.id) }))
    .filter(({ l, n }) => n === name || ran.has(n) || here(l.data?.worktree)), names = new Set(lanes.map(x => x.n));
  return { lanes, runs: runs.filter(r => there.includes(r) || names.has(r.data?.lane)), stray: there.find(r => !names.has(r.data?.lane)) ?? null };
}
// the records' word on the folder, read now: { lane, at (its archive), why it stays | null, inUse (nothing to look at: the lane works or has just ended) }
function recordsSay(x, hm, wt) {
  const { lanes, runs, stray } = namedBy(loadState(x.state).items, hm, wt), t = x.now(), days = x.policy.clean.worktree_days;
  if (!lanes.length && !stray) return { lane: null, why: 'no lane record names it' };
  const lane = lanes[0]?.n ?? stray.data.lane ?? null, stays = (why, inUse = true) => ({ lane, why, inUse });
  if (stray) return stays(`${stray.id} worked in it for lane ${stray.data.lane ?? '-'}, which has no record here`, false);
  const at = lanes.map(({ l }) => Date.parse(l.history.findLast(h => h.ev === 'archive')?.ts ?? ''));
  for (const [i, { l, n }] of lanes.entries()) {
    if (l.state !== 'archived') return stays(`lane ${n} is ${l.state}`);
    if (!(t - at[i] >= days * DAY)) return stays(`lane ${n} was archived ${ago(t - at[i])} ago, under the ${days} d of policy.clean.worktree_days`);
  }
  const live = runs.find(r => LIVE.includes(r.state));
  if (live) return stays(`its run ${live.id} is ${live.state}`);
  return { lane, at: Math.max(...at), archive: lanes.map(({ l }) => l.history.findLast(h => h.ev === 'archive')), why: null };
}

// a merge, rebase, cherry-pick, revert or bisect somebody began in it: git status can be clean in the middle of one
const UNDER_WAY = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'];
/** the ignored files of a worktree that no build makes again, relative paths: git status hides them and `git worktree remove` deletes them. null = git gave no answer */
export function onlyCopies(wt, { git, buildDirs = [] }) {
  const raw = git(wt, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], { allowFail: true }), out = [];
  if (raw === null) return null;
  const norn = fs.existsSync(path.join(wt, 'engine', 'bin', 'norn.mjs')), made = rel => DERIVED.test(path.posix.basename(rel)) || buildDirs.includes(rel) || (norn && NORN_OWN.test(rel));
  const walk = rel => {   // git names a wholly ignored folder once: the derived ones inside it are found here
    const st = fs.lstatSync(path.join(wt, rel), { throwIfNoEntry: false });
    if (!st || st.isSymbolicLink() || made(rel)) return;   // a link: what it points to is not in the worktree
    if (st.isDirectory()) for (const e of fs.readdirSync(path.join(wt, rel))) walk(`${rel}/${e}`); else out.push(rel);
  };
  for (const rel of raw.split('\0').filter(Boolean)) walk(rel.replace(/\/$/, ''));
  return out;
}
// what git and the files say of a worktree git lists (w: its row): { why it stays | null, risk, force (git calls a size-only file modified and would refuse) }
function folderSays(x, wt, w, facts) {
  const { git } = x, risk = why => ({ why, risk: true });
  if (w.locked) return { why: 'locked by git worktree lock' };
  const st = git(wt, ['status', '--porcelain', '--untracked-files=normal'], { allowFail: true }), dir = gitDirs(wt)?.dir;
  if (st === null || !dir) return { why: 'git status gave no answer' };
  const all = st.split('\n').filter(l => l.trim()), dirty = dirtyLines(all, args => git(wt, args, { allowFail: true }));
  if (dirty.length) return risk(`uncommitted changes: ${some(dirty.map(l => l.slice(3)))}`);
  const mid = UNDER_WAY.find(f => fs.existsSync(path.join(dir, f)));
  if (mid) return risk(`a merge or a rebase is under way in it (${mid})`);
  const landed = facts.merged.has(w.head) || facts.onMain(w.head), dropped = !landed && facts.dropped.get(w.head);
  if (dropped) return { why: `it holds work ruled dropped (${dropped})` };
  if (!landed) return risk(`commits not on main: ${w.branch ? `branch ${w.branch}` : 'no branch'} at ${w.head.slice(0, 7)}`);
  const own = onlyCopies(wt, { git, buildDirs: x.p.build_dirs });
  if (own === null) return { why: 'git did not list its ignored files' };
  return own.length ? risk(`ignored files that may be the only copy: ${some(own)}`) : { why: null, force: all.length > 0 };
}

// the newest file in a folder (ms), no link followed
const newestIn = dir => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => { const f = path.join(dir, e.name); return Math.max(n, e.isDirectory() ? newestIn(f) : e.isFile() ? fs.lstatSync(f).mtimeMs : 0); }, 0);
// git dropped its entry of the folder: the rest goes when a removal of Norn's own began it (the pass's log, or an archive of the time when the archive did
// the removal and wrote `removed` before it) and no file came after
function leftoverSays(x, wt, archive) {
  const begun = Math.max(x.begun(wt) ?? 0, ...(archive ?? []).filter(h => h?.data?.worktree === 'removed').map(h => Date.parse(h.ts)));
  if (!begun) return { why: 'git lists no such worktree, and Norn never began to remove it' };
  return newestIn(wt) > begun + HOUR ? { why: 'git lists no such worktree, and a file in it is newer than its removal', risk: true } : { why: null };
}

// the repo, git's rows of its worktrees and what is known of their commits
function gitSays({ p, state, git }) {
  const { repo, main } = deliverableConfig(p), raw = git(repo, ['worktree', 'list', '--porcelain'], { allowFail: true });
  if (raw === null) throw new Error('git worktree list gave no answer');   // an empty list would read as "git lists none of them"
  const dlvs = Object.values(loadDeliverables(state));
  return { repo, trees: worktreeList(raw), facts: { dropped: droppedTips(loadState(state).items, dlvs, readBranches(state)?.runs), merged: new Set(dlvs.filter(d => mergeLatch(d)?.merged).map(doneTipOf)), onMain: tip => landedTip(repo, tip, main, { git }) } };
}

/** the step: a row per folder under <state>/wt, judged just before it is handed out (clean.mjs has the row's shape). x: { p, state, root, policy, git, now, begun(path) -> ms | null } */
export function* worktreeRows(x) {
  const { p, state, git } = x, dir = path.join(state, 'wt'), days = x.policy.clean.worktree_days;
  if (!days || !fs.existsSync(dir)) return;
  const { repo, trees, facts } = gitSays(x), listed = new Map(trees.map(w => [pathKey(w.path), w])), hm = homeOf(state), own = new Set([p.root, repo, mergeConfig(p).scratch].filter(Boolean).map(pathKey));
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const wt = fwd(path.join(dir, e.name)), k = pathKey(wt), w = listed.get(k);
    if (!e.isDirectory() || own.has(k)) continue;   // a link is somebody's own; the project's checkout and its merge scratch are no lane's
    const said = recordsSay(x, hm, wt), folder = said.why ? said : w ? folderSays(x, wt, w, facts) : leftoverSays(x, wt, said.archive);
    yield { path: wt, lane: said.lane, branch: w?.branch ?? null, head: w?.head ?? null, why: folder.why, ...(folder.risk ? { risk: true } : {}), ...(folder.inUse ? { inUse: true } : {}),
      note: folder.why ? null : w ? `lane ${said.lane} archived ${ago(x.now() - said.at)} ago, its work is on main` : 'the rest of a removal that stopped',
      remove: () => {
        let lock;
        try { lock = acquireLock(path.join(x.root, 'locks'), wt, { run: 'clean' }); } catch (err) { return err.message; }   // a run takes this lock before it works there
        try { return recordsSay(x, hm, wt).why ?? (w ? removeWorktreeDir({ repo, wt, git, force: folder.force }) : removeDir(wt)); } finally { lock.release(); }
      } };
  }
}

// the records' word on the temp folder of the lane, or of the one run, called name: { lane, why it stays | null, inUse, note }
function tempSays(x, hm, dir, name) {
  const all = Object.values(loadState(x.state).items), t = x.now(), days = x.policy.clean.worktree_days || 1, stays = why => ({ lane: name, why, inUse: true });
  const lane = all.find(i => i.kind === 'lane' && homeOfId(i.id, hm?.bare_home ?? null) === (hm?.id ?? null) && laneNameIn(i.id, hm?.id) === name);
  const runs = all.filter(i => i.kind === 'run' && (i.id === name || i.data?.lane === name)), live = runs.find(r => LIVE.includes(r.state));
  if (live) return stays(`its run ${live.id} is ${live.state}`);
  if (lane && lane.state !== 'archived') return stays(`lane ${name} is ${lane.state}`);
  if (!lane && !runs.length) {
    const age = t - newestIn(dir);
    return age >= UNKNOWN_DAYS * DAY ? { lane: null, why: null, note: `no lane or run has its name, and nothing was written in it for ${ago(age)}` } : stays('no lane or run has its name, but it was written lately');
  }
  const over = lane ? Date.parse(lane.history.findLast(h => h.ev === 'archive')?.ts ?? '') : Math.max(...runs.map(endMs)), said = lane ? `lane ${name} was archived` : `its last run ${runs.at(-1).id} ended`;
  return t - over >= days * DAY ? { lane: lane ? name : null, why: null, note: `${said} ${ago(t - over)} ago` } : stays(`${said} less than ${days} d ago`);
}
/** the step: a row per temp folder of this state's lanes. It is renamed before it is deleted: a run that starts meanwhile gets a new one, and a file in use keeps it whole */
export function* laneTempRows(x) {
  const dir = lanesTemp(x.state);
  if (!fs.existsSync(dir)) return;
  const { repo, trees, facts } = gitSays(x), hm = homeOf(x.state);
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const own = path.join(dir, e.name), at = pathKey(own), rest = e.name.startsWith(GONE), said = rest ? { why: null, note: 'the rest of a removal that stopped' } : tempSays(x, hm, own, e.name);
    const inside = said.why ? [] : trees.filter(w => pathKey(w.path).startsWith(at + '/')), kept = inside.map(w => [w, folderSays(x, w.path, w, facts)]).find(([, f]) => f.why);
    yield { path: fwd(own), lane: said.lane ?? null, note: said.note, ...(said.inUse ? { inUse: true } : {}), why: kept ? `the git worktree ${path.basename(kept[0].path)} in it: ${kept[1].why}` : said.why, ...(kept?.[1].risk ? { risk: true } : {}),
      remove: () => {
        const now = rest ? null : tempSays(x, hm, own, e.name).why;
        if (now) return now;
        for (const w of inside) { const why = removeWorktreeDir({ repo, wt: w.path, git: x.git }); if (why) return `the git worktree ${path.basename(w.path)} in it: ${why}`; }
        const out = rest ? own : path.join(dir, `${GONE}${e.name}-${process.pid}`);
        if (!rest) try { renameRetry(own, out, { tries: 4, keep: true }); } catch (err) { return `${err.code}: a file in it is in use`; }
        return removeDir(out);
      } };
  }
}
