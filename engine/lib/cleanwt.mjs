// The worktrees of finished lanes, and their temp folders (the `worktrees` and `lane-temp` steps of clean.mjs). Until 22 December 2026 only the tick's own archive removed one, in the same
// breath: a lane archived by the controller, a check-in, the owner or the dashboard kept its folder for good (99 of the 101 leftovers on one PC, 22 to
// 184 MB each), and a removal that stopped half-way was never taken up again. So this step starts at the folders - all of <state>/wt, and the places lane_defaults.worktree gives the
// lanes when they lie elsewhere - whoever archived the lane.
// A folder goes when all of this holds, the cheap questions first:
//   the records  every lane of this home that names it (by its name, its worktree, a run that worked there) is archived for policy.clean.worktree_days, and no
//                run of theirs is live (a start on an archived lane reopens it, a moment later)
//   git          lists it, not locked, no merge or rebase under way, nothing uncommitted, no change it was told not to look at, its HEAD on main
//   its files    every ignored file sits under a name that is made again (DERIVED), and no repository in it has work of its own: they go with the worktree, and git says nothing of them
// Work ruled dropped keeps its folder (CHECKIN.md 2j). Every other folder stays, with its why; `risk` marks one that holds work nobody else has: the
// digest lists it (digest.mjs). A folder git does not list stays too: nothing says whether its files are saved.
// No folder is taken apart where it is. It is moved aside first, whole (_gone-<name>-<pid> beside it): one that a program works in does not move and stays as it was, and what came into it
// since the look is seen when it is judged again there, where nobody finds it any more. A why puts it back. Its .git goes first: a folder without one was judged, and the next pass
// finishes what a killed one began.
// A temp folder (scratch.mjs runTemp) holds what a run may lose, so the records alone decide. One thing in it can be more: a git worktree somebody made there.
import fs from 'node:fs';
import path from 'node:path';
import { loadState, homeOf, homeOfId, laneNameIn } from './records.mjs';
import { LIVE, endMs } from './runchain.mjs';
import { lanePaths } from './lanenew.mjs';
import { lanesTemp } from './scratch.mjs';
import { pathKey, fwd } from './config.mjs';
import { deliverableConfig, loadDeliverables } from './deliverables.mjs';
import { mergeConfig } from './mergecfg.mjs';
import { landedTip } from './dlvgit.mjs';
import { mergeLatch, doneTipOf } from './dlvmerge.mjs';
import { droppedTips } from './lifecycle.mjs';
import { readBranches } from './branches.mjs';
import { dirtyLines, gitDirs, headOf } from './gitfacts.mjs';
import { removeDir, worktreesOf, dropEntries, gitWords } from './mergewt.mjs';
import { acquireLock } from './wtlock.mjs';
import { renameRetry } from './atomic.mjs';
import { listProcs, norm } from './strays.mjs';

const HOUR = 3600e3, DAY = 24 * HOUR;
const NAMED = 5;        // a why names this many files, then counts
const UNKNOWN_DAYS = 14;   // a temp folder no record names: this long after its newest file
const GONE = /^_gone-(.+)-\d+$/, asideOf = f => path.join(path.dirname(f), `_gone-${path.basename(f)}-${process.pid}`);   // a folder on its way out; no lane's name begins so (lanenew.mjs LANE_RE)
// what a build, a test run or an install makes again
const DERIVED = /^(node_modules|target|\.venv|venv|__pycache__|\.pytest_cache|\.ruff_cache|\.mypy_cache|\.hypothesis|\.tox|\.nox|dist|build|coverage|htmlcov|\.coverage|.+\.egg-info|.+\.py[co])$/i;
// what Norn's own engine leaves in a worktree of Norn itself
const NORN_OWN = /^(state\/(tools|testcache|locks)|state\/[^/]+\/(code|slop)|local\/cpu\.jsonl|AGENTS\.md)(\/|$)/;

const first = (xs, fn) => { for (const v of xs) { const r = fn(v); if (r) return r; } return null; };
const some = xs => `${xs.slice(0, NAMED).join(', ')}${xs.length > NAMED ? ` and ${xs.length - NAMED} more` : ''}`;
const ago = ms => (ms < 2 * DAY ? `${Math.floor(ms / HOUR)} h` : `${Math.floor(ms / DAY)} days`);
const subdirs = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(dir, e.name)) : []);   // no link: that is somebody's own
// a folder that cannot be read stays, and the step goes on to the next one
const readable = judge => { try { return judge(); } catch (e) { if (!e.syscall) throw e; return { why: `cannot be read: ${e.code} ${fwd(e.path ?? '')}`, risk: true }; } };

const lanesOf = (all, hm) => all.filter(i => i.kind === 'lane' && homeOfId(i.id, hm?.bare_home ?? null) === (hm?.id ?? null)).map(l => ({ l, n: laneNameIn(l.id, hm?.id) }));
const archivedAt = l => Date.parse(l.history.findLast(h => h.ev === 'archive')?.ts ?? '');
// the lanes of this home that name the folder and the runs that worked there or for them. A run whose lane has no record here is `stray`: nothing says it is over
function namedBy(items, hm, wt) {
  const name = path.basename(wt), low = name.toLowerCase(), k = pathKey(wt), all = Object.values(items);
  const here = w => !!w && path.posix.basename(fwd(w)).toLowerCase() === low && pathKey(w) === k;   // the name first: pathKey reads the disk
  const runs = all.filter(i => i.kind === 'run'), there = runs.filter(r => here(r.data?.worktree)), ran = new Set(there.map(r => r.data.lane));
  const lanes = lanesOf(all, hm).filter(({ l, n }) => n === name || ran.has(n) || here(l.data?.worktree)), names = new Set(lanes.map(x => x.n));
  return { lanes, runs: runs.filter(r => there.includes(r) || names.has(r.data?.lane)), stray: there.find(r => !names.has(r.data?.lane)) ?? null };
}
// the records' word on the folder, read now: { lane, at (its archive), why it stays | null, inUse (nothing to look at: the lane works or has just ended) }. A worktree made after the
// archive has its own days: `norn lane new` on an archived lane leaves the lane archived until a run starts there
function recordsSay(x, hm, wt) {
  const { lanes, runs, stray } = namedBy(loadState(x.state).items, hm, wt), t = x.now(), days = x.policy.clean.worktree_days;
  if (!lanes.length && !stray) return { lane: null, why: 'no lane record names it' };
  const lane = lanes[0]?.n ?? stray.data.lane ?? null, stays = (why, inUse = true) => ({ lane, why, inUse }), young = ms => !(t - ms >= days * DAY), under = `under the ${days} d of policy.clean.worktree_days`;
  if (stray) return stays(`${stray.id} worked in it for lane ${stray.data.lane ?? '-'}, which has no record here`, false);
  const open = lanes.find(({ l }) => l.state !== 'archived'), fresh = open ? null : lanes.find(({ l }) => young(archivedAt(l))), live = runs.find(r => LIVE.includes(r.state));
  if (open) return stays(`lane ${open.n} is ${open.l.state}`);
  if (fresh) return stays(`lane ${fresh.n} was archived ${ago(t - archivedAt(fresh.l))} ago, ${under}`);
  if (live) return stays(`its run ${live.id} is ${live.state}`);
  const made = fs.lstatSync(path.join(wt, '.git'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  return young(made) ? stays(`lane ${lane} is archived, but its worktree was made ${ago(t - made)} ago, ${under}`) : { lane, at: Math.max(...lanes.map(({ l }) => archivedAt(l))), why: null };
}

// a merge, rebase, cherry-pick, revert or bisect somebody began in it: git status can be clean in the middle of one
const UNDER_WAY = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'];
const STATUS = ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'];   // said here: a person's git settings can hide either
/** what a worktree's removal deletes and git status hides: { files (ignored, and nothing makes them again), repos (repositories and worktrees in it: { rel, made: in a made-again folder }) },
 *  relative paths; null = git gave no answer. pip and CMake put clones into made-again folders, and somebody may have patched one: those are searched for repositories, node_modules is not */
export function onlyCopies(wt, { git, buildDirs = [] }) {
  const raw = git(wt, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], { allowFail: true }), files = [], repos = [], seen = new Set();
  if (raw === null) return null;
  const norn = fs.existsSync(path.join(wt, 'engine', 'bin', 'norn.mjs')), again = rel => DERIVED.test(path.posix.basename(rel)) || buildDirs.includes(rel) || (norn && NORN_OWN.test(rel));
  const walk = (rel, inMade) => {
    if (seen.has(rel)) return;   // git names a wholly ignored folder, and then the folders in it too
    seen.add(rel);
    const at = path.join(wt, rel), st = fs.lstatSync(at, { throwIfNoEntry: false }), made = inMade || again(rel);
    if (!st || st.isSymbolicLink() || path.posix.basename(rel) === 'node_modules') return;   // a link: what it points to is not in the worktree
    if (!st.isDirectory()) { if (!made) files.push(rel); return; }
    const names = fs.readdirSync(at);
    if (names.includes('.git')) repos.push({ rel, made }); else for (const n of names) walk(`${rel}/${n}`, made);
  };
  for (const rel of raw.split('\0').filter(Boolean)) walk(rel.replace(/\/$/, ''), false);
  return { files, repos };
}
// what a repository inside the worktree has that is nowhere else | null: a clone that a build fetched has nothing of its own
function repoSays(git, dir, made) {
  const ask = args => git(dir, args, { allowFail: true }), st = headOf(dir) && ask(STATUS), own = st === null ? null : ask(['log', '-1', '--format=%h', '--all', '--not', '--remotes', '--tags']);
  if (own === null) return 'git gave no answer';   // no HEAD: git would answer for the repository around it
  if (st.trim() || own.trim()) return st.trim() ? 'uncommitted changes' : `commit ${own.trim()} is on no remote`;
  const files = made ? [] : onlyCopies(dir, { git })?.files;
  return !files ? 'git did not list its ignored files' : files.length ? `ignored files that may be the only copy: ${some(files)}` : null;
}
// `git ls-files -v -s -z`: the changed files git was told not to look at (update-index --assume-unchanged, --skip-worktree), and the submodules whose folder is not empty
function hiddenIn(git, wt, raw) {
  const all = raw.split('\0').map(l => /^(\S) (\d+) (\S+) \d\t(.*)$/s.exec(l)).filter(Boolean).map(([, tag, mode, sha, rel]) => ({ tag, mode, sha, rel, at: path.join(wt, rel) }));
  const told = all.filter(f => (f.tag === 'S' || f.tag !== f.tag.toUpperCase()) && fs.existsSync(f.at));
  const now = told.length ? (git(wt, ['hash-object', '--stdin-paths'], { allowFail: true, input: told.map(f => `${f.rel}\n`).join('') }) ?? '').split('\n') : [];
  return { edits: told.filter((f, i) => now[i]?.trim() !== f.sha).map(f => f.rel), subs: all.filter(f => f.mode === '160000' && fs.existsSync(f.at) && fs.readdirSync(f.at).length).map(f => f.rel) };
}
// what git and the files say of a worktree git lists: { why it stays | null, risk }
function folderSays(x, wt, facts) {
  const git = (dir, args, o) => x.git(dir, ['-c', 'core.longpaths=true', ...args], o), risk = why => ({ why, risk: true }), dir = gitDirs(wt)?.dir, head = headOf(wt);
  if (dir && fs.existsSync(path.join(dir, 'locked'))) return { why: 'locked by git worktree lock' };
  const st = head?.sha ? git(wt, STATUS, { allowFail: true }) : null, index = st === null ? null : git(wt, ['ls-files', '-v', '-s', '-z'], { allowFail: true });
  if (index === null) return { why: 'git status gave no answer' };
  const dirty = dirtyLines(st.split('\n').filter(l => l.trim()), args => git(wt, args, { allowFail: true })), { edits, subs } = hiddenIn(git, wt, index), empty = subs.filter(f => !fs.existsSync(path.join(wt, f, '.git')));
  const inner = ({ rel, made }) => {
    const at = path.join(wt, rel), ours = pathKey(gitDirs(at)?.common ?? at) === pathKey(head.common), why = ours ? folderSays(x, at, facts).why : repoSays(git, at, made);   // ours: one more worktree of this repository
    return why && risk(`a repository in it, ${rel}: ${why}`);
  };
  // before the changes: git status shows a repository in a new folder as that folder, and whoever commits it saves a pointer to a commit nobody else has. ls-files names it, with a slash
  const others = dirty.some(l => l.startsWith('??')) ? git(wt, ['ls-files', '--others', '--exclude-standard', '-z'], { allowFail: true }) : '';
  if (others === null) return risk('git did not list its new files');
  const nested = others.split('\0').filter(f => f.endsWith('/')).map(f => f.slice(0, -1)), held = first([...nested, ...subs.filter(f => !empty.includes(f))], rel => inner({ rel })) ?? (nested.length ? risk(`a repository in it, ${nested[0]}: git neither tracks nor ignores it`) : null);
  if (held) return held;
  if (dirty.length) return risk(`uncommitted changes: ${some(dirty.map(l => l.slice(3)))}`);
  if (edits.length) return risk(`changes git was told not to look at: ${some(edits)}`);
  if (empty.length) return risk(`files in a submodule that was never set up: ${some(empty)}`);
  const mid = UNDER_WAY.find(f => fs.existsSync(path.join(dir, f)));
  if (mid) return risk(`a merge or a rebase is under way in it (${mid})`);
  const landed = facts.merged.has(head.sha) || facts.onMain(head.sha), dropped = !landed && facts.dropped.get(head.sha);
  if (dropped) return { why: `it holds work ruled dropped (${dropped})` };
  if (!landed) return risk(`commits not on main: ${head.branch === 'HEAD' ? 'no branch' : `branch ${head.branch}`} at ${head.sha.slice(0, 7)}`);
  const own = onlyCopies(wt, { git, buildDirs: x.p.build_dirs });
  if (own === null) return { why: 'git did not list its ignored files' };
  if (own.files.length) return risk(`ignored files that may be the only copy: ${some(own.files)}`);
  return first(own.repos, inner) ?? { why: subs.length ? `it has the submodule ${subs[0]}, and git moves no such worktree` : null };
}

// when a folder was last written in (ms), no link followed
const newestIn = dir => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => { const f = path.join(dir, e.name); return Math.max(n, e.isDirectory() ? newestIn(f) : e.isFile() ? fs.lstatSync(f).mtimeMs : 0); }, fs.lstatSync(dir).mtimeMs);
// a program started from the folder, or with a path in it, can keep no file of it open, and the folder would move from under it. By the last two names: a temp folder has two spellings on Windows
function programIn(x, dir) {
  // one listing a pass; one that gave no answer (its 30 s limit, on a PC under load) is asked for again at the next folder, three times in all: 20 folders took the whole pass
  if (!x.running?.length && (x.asked = (x.asked ?? 0) + 1) <= 3) x.running = (x.procs ?? listProcs)();
  const end = norm(dir).split('/').slice(-2).join('/'), p = x.running.find(p => norm(p.cmd).split(end).slice(1).some(rest => !/^[\w.-]/.test(rest)));
  return p ? `the running program ${p.name} (${p.pid}) names it` : x.running.length ? null : 'the running programs could not be listed';
}

// the repo, git's rows of its worktrees and what is known of their commits
function gitSays({ p, state, git }) {
  const { repo, main } = deliverableConfig(p), trees = worktreesOf(repo, git);
  if (!trees) throw new Error('git worktree list gave no answer');
  const dlvs = Object.values(loadDeliverables(state));
  return { repo, trees, facts: { dropped: droppedTips(loadState(state).items, dlvs, readBranches(state)?.runs), merged: new Set(dlvs.filter(d => mergeLatch(d)?.merged).map(doneTipOf)), onMain: tip => landedTip(repo, tip, main, { git }) } };
}
// a folder that was moved from `was` to `aside`, with the git worktrees in it (trees; itself among them when it is one): judged a last time and deleted, or put back. -> null (gone) | why not
function finish(x, { repo, facts, aside, was, trees, says = () => null, back }) {
  const live = trees.filter(t => fs.existsSync(path.join(t, '.git'))), why = live.length ? readable(() => ({ why: says() ?? live.map(t => folderSays(x, t, facts).why).find(Boolean) })).why : null;
  if (why) return !fs.existsSync(was) && back() ? why : `${why} (it is at ${fwd(aside)} now)`;
  for (const t of live) fs.rmSync(path.join(t, '.git'), { force: true });
  const left = removeDir(aside);
  if (!left) dropEntries(repo, [aside, was], x.git);
  return left;
}
const REST = { why: null, note: 'the rest of a removal that was cut (back to its place when work came into it)' };

// the lanes' folders, and git's entries of ones that are gone: { k (its pathKey), at, was (its lane's place: another path for a folder that was moved aside), w (git's row) | undefined }
function* lanePlaces(x, hm, trees) {
  const wt = path.join(x.state, 'wt'), place = n => { try { return [lanePaths(x.p, n).worktree]; } catch { return []; /* no lane_defaults.worktree, or the odd name of an old record */ } };
  const others = lanesOf(Object.values(loadState(x.state).items), hm).flatMap(({ n }) => place(n)).filter(f => path.dirname(f) !== wt), mine = new Set(others.map(pathKey)), listed = new Map(trees.map(w => [pathKey(w.path), w]));
  const folders = [wt, ...new Set(others.map(f => path.dirname(f)))].flatMap(subdirs), gone = trees.map(w => w.path).filter(f => !fs.existsSync(f) && fs.existsSync(path.dirname(f)));   // its parent is there: the drive is
  for (const [k, at] of new Map([...folders, ...gone].map(f => [pathKey(f), fwd(f)]))) {
    const was = fwd(path.join(path.dirname(at), GONE.exec(path.basename(at))?.[1] ?? path.basename(at)));
    if (path.dirname(k) === pathKey(wt) || mine.has(pathKey(was))) yield { k, at, was, w: listed.get(k) };
  }
}
/** the step: a row per lane folder, judged just before it is handed out (clean.mjs has the row's shape). x: { p, state, root, policy, git, now, procs (a test's list of running programs) } */
export function* worktreeRows(x) {
  const { p, state, git } = x;
  if (!(x.policy.clean.worktree_days > 0)) return;
  const { repo, trees, facts } = gitSays(x), hm = homeOf(state), own = new Set([p.root, repo, mergeConfig(p).scratch].filter(Boolean).map(pathKey));
  const move = (from, to) => { const r = git(repo, ['worktree', 'move', from, to], { status: true, allowFail: true }); return r?.code === 0 ? null : `git does not move it: ${gitWords(r) ?? 'no answer'}`; };
  for (const { k, at, was, w } of lanePlaces(x, hm, trees)) {
    if (own.has(k)) continue;   // the project's checkout and its merge scratch are no lane's
    const moved = at !== was, there = fs.existsSync(at), records = () => recordsSay(x, hm, was), said = moved ? REST : records();
    if (!there && said.why) continue;   // the lane may want its worktree back
    const folder = said.why || moved || !there ? said : w ? readable(() => folderSays(x, at, facts)) : { why: 'git lists no such worktree: nothing says whether its files are saved' };
    yield { path: at, lane: said.lane ?? null, branch: w?.branch ?? null, head: w?.head ?? null, why: folder.why, ...(folder.risk ? { risk: true } : {}), ...(folder.inUse ? { inUse: true } : {}),
      note: folder.why ? null : there ? said.note ?? `lane ${said.lane} archived ${ago(x.now() - said.at)} ago, it holds nothing that main lacks` : 'git\'s entry of a folder that is gone', ...(there ? {} : { size: () => ({ bytes: 0 }) }),
      remove: () => {
        if (!there) { dropEntries(repo, [at], git); return null; }
        let lock;
        try { lock = acquireLock(path.join(x.root, 'locks'), was, { run: 'clean' }); } catch (err) { return err.message; }   // a run takes this lock before it works there
        try {
          const aside = moved ? at : fwd(asideOf(at)), no = moved ? null : records().why ?? programIn(x, at) ?? move(at, aside);
          return no ?? finish(x, { repo, facts, aside, was, trees: [aside], says: () => records().why, back: () => !move(aside, was) });
        } finally { lock.release(); }
      } };
  }
}

// the records' word on the temp folder of the lane, or of the one run, called name: { lane, why it stays | null, inUse, note }. Two names that differ in case alone share one on Windows
function tempSays(x, hm, dir, name) {
  const all = Object.values(loadState(x.state).items), t = x.now(), set = x.policy.clean.worktree_days, days = set > 0 ? set : 1, low = name.toLowerCase(), stays = why => ({ lane: name, why, inUse: true });
  const lanes = lanesOf(all, hm).filter(({ n }) => n.toLowerCase() === low), open = lanes.find(({ l }) => l.state !== 'archived');
  const runs = all.filter(i => i.kind === 'run' && (i.id.toLowerCase() === low || i.data?.lane?.toLowerCase() === low)), live = runs.find(r => LIVE.includes(r.state));
  if (live) return stays(`its run ${live.id} is ${live.state}`);
  if (open) return stays(`lane ${open.n} is ${open.l.state}`);
  if (!lanes.length && !runs.length) {
    const age = t - newestIn(dir);
    return age >= UNKNOWN_DAYS * DAY ? { lane: null, why: null, note: `no lane or run has its name, and nothing was written in it for ${ago(age)}` } : stays('no lane or run has its name, but it was written lately');
  }
  // a queue row that was filled or withdrawn has no end: its last event is the end
  const ends = lanes.length ? lanes.map(({ l, n }) => [archivedAt(l), `lane ${n} was archived`]) : runs.map(r => [endMs(r) || Date.parse(r.history.at(-1).ts), `its last run ${r.id} ended`]);
  const [over, said] = ends.reduce((a, b) => (b[0] > a[0] ? b : a));
  return t - over >= days * DAY ? { lane: lanes[0]?.n ?? null, why: null, note: `${said} ${ago(t - over)} ago` } : stays(`${said} less than ${days} d ago`);
}
// the git worktrees in a folder, where they are now: git's entry keeps the path one had before the folder around it was moved
function treesIn(trees, at, was) {
  const dirs = [at, was].map(d => `${pathKey(d)}/`);
  return trees.flatMap(w => { const k = pathKey(w.path), d = dirs.find(d => k.startsWith(d)); return d ? [path.join(at, k.slice(d.length))] : []; });
}
/** the step: a row per temp folder of this state's lanes. A run that starts meanwhile gets a new one */
export function* laneTempRows(x) {
  const dir = lanesTemp(x.state);
  if (!fs.existsSync(dir)) return;
  const { repo, trees, facts } = gitSays(x), hm = homeOf(x.state), rename = (from, to) => { try { renameRetry(from, to, { tries: 4, keep: true }); return null; } catch (e) { return `${e.code}: a file in it is in use`; } };
  for (const at of subdirs(dir)) {
    const name = path.basename(at), was = path.join(dir, GONE.exec(name)?.[1] ?? name), moved = at !== was, says = () => tempSays(x, hm, at, name), said = moved ? REST : readable(says);
    const kept = said.why || moved ? null : treesIn(trees, at, was).map(t => [path.basename(t), readable(() => folderSays(x, t, facts))]).find(([, f]) => f.why);
    yield { path: fwd(at), lane: said.lane ?? null, note: said.note, ...(said.inUse ? { inUse: true } : {}), why: kept ? `the git worktree ${kept[0]} in it: ${kept[1].why}` : said.why, ...(said.risk || kept?.[1].risk ? { risk: true } : {}),
      remove: () => {
        const aside = moved ? at : asideOf(at), no = moved ? null : says().why ?? programIn(x, at), now = no ? null : worktreesOf(repo, x.git);   // listed again: one made in it since then
        if (!now) return no ?? 'git worktree list gave no answer';
        return (moved ? null : rename(at, aside)) ?? finish(x, { repo, facts, aside, was, trees: treesIn(now, aside, was), back: () => !rename(aside, was) });
      } };
  }
}
