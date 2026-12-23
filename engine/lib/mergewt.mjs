// GAP-6 (merges no longer queue behind each other on the owner's checkout): a MERGE run gets its own temporary worktree of the
// main branch, <state>/mq/merge-<lane>-<key> (detached), merges the lane there, and opens the PR of the lane branch with
// `norn merge-land` (mergeland.mjs: main only takes the owner-approved PR, Norn never pushes it). Up to policy.merge.parallel merges run at once
// (default 2); the owner's checkout is never a merge's. This leaf module holds the paths, the
// slot keys, main's tip and the worktree's make / remove / sweep: git and path only (runs.mjs, mergebrief.mjs and mergeq.mjs import it).
import fs from 'node:fs';
import path from 'node:path';
import { makeGit } from './dlvgit.mjs';
import { worktreeList } from './gitfacts.mjs';
import { pathKey, fwd } from './config.mjs';

export const MERGE_PARALLEL_DEFAULT = 2;

/** policy.merge.parallel: how many MERGE runs of the project may work at once (each in its own merge worktree), 1-16 */
export function mergeParallel(p) {
  const n = p?.policy?.merge?.parallel ?? MERGE_PARALLEL_DEFAULT;
  if (!Number.isInteger(n) || n < 1 || n > 16) throw new Error(`${p?.name ?? 'project'}: policy.merge.parallel must be a whole number 1-16 (got ${JSON.stringify(n)})`);
  return n;
}

const slug = s => String(s).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';
/** the merge worktree of one merge: <state>/mq/merge-<lane>[-<sha7>] (the staged merge of a commit names it; the rebase merge one per lane) */
export const mergeWtPath = (state, lane, sha) => fwd(path.join(path.resolve(state), 'mq', `merge-${slug(lane)}${sha ? '-' + String(sha).slice(0, 7) : ''}`));
const isMergeWtName = n => /^merge-[\w.-]+$/.test(n);

// lock keys (runs.lockPath), never files in the repo: the merge slots of a repo
export const slotKey = (repo, i) => fwd(path.join(repo, `.norn-merge-slot-${i}`));

/** these full ref names -> Map(name -> commit), in ONE for-each-ref (ENGINE-GIT, DEC-88; was a rev-parse each). Its patterns also match the refs below a name
 * (refs/heads/a matches refs/heads/a/b): ask the map for the exact name */
export const refsOf = (repo, names, git) => new Map((git(repo, ['for-each-ref', '--format=%(refname)%09%(objectname)', ...names], { allowFail: true }) || '')
  .split(/\r?\n/).filter(Boolean).map(l => l.split('\t')));
/** main's names in the order that counts: the remote's (what GitHub has; a checkout's local main may be stale), else the local one */
export const mainNames = ({ main = 'main', remote = 'origin' } = {}) => [`refs/remotes/${remote}/${main}`, `refs/heads/${main}`];
/** the commit of the first of these names the map holds, or null */
export const firstOf = (refs, names) => names.map(n => refs.get(n)).find(Boolean) ?? null;
/** the tip main lands on: the commit of the first of mainNames there is, or null */
export function mainTip(repo, { main, remote, git = makeGit() } = {}) {
  const names = mainNames({ main, remote });
  return firstOf(refsOf(repo, names, git), names);
}

/**
 * The merge worktree wt of repo, detached at main's tip: made when missing, kept when it is already a worktree (a HANDOFF's resume
 * goes on in it). A leftover folder that is no worktree is removed first. Returns { wt, made, base }.
 */
export function ensureMergeWorktree({ repo, wt, main = 'main', remote = 'origin', git = makeGit() }) {
  if (fs.existsSync(path.join(wt, '.git')) && git(wt, ['rev-parse', '--is-inside-work-tree'], { allowFail: true })?.trim() === 'true') return { wt, made: false, base: null };
  fs.rmSync(wt, { recursive: true, force: true, maxRetries: 3 });
  dropEntries(repo, [wt], git);
  const base = mainTip(repo, { main, remote, git });
  if (!base) throw new Error(`merge worktree: ${fwd(repo)} has no ${remote}/${main} nor ${main}`);
  fs.mkdirSync(path.dirname(wt), { recursive: true });
  git(repo, ['worktree', 'add', '--detach', '--quiet', wt, base]);
  return { wt, made: true, base };
}

/** git's rows of the repo's worktrees (gitfacts.mjs worktreeList) | null: git gave no answer, which nobody may take for "there are none" */
export const worktreesOf = (repo, git) => { const raw = git(repo, ['worktree', 'list', '--porcelain'], { allowFail: true }); return raw === null ? null : worktreeList(raw); };
/** drop git's entry of every worktree at one of dirs, or inside it, whose folder is gone: the end of a removal. Never `git worktree prune`, which drops the entry of each worktree
 *  whose folder is away at that moment - on a drive that is not plugged in - and what was staged there */
export function dropEntries(repo, dirs, git) {
  const at = dirs.map(d => `${pathKey(d)}/`);
  for (const w of worktreesOf(repo, git) ?? []) if (at.some(d => `${pathKey(w.path)}/`.startsWith(d)) && !fs.existsSync(w.path)) git(repo, ['worktree', 'remove', '--force', '--force', w.path], { allowFail: true });
}

/** delete a folder, or say what keeps it: null (gone) | why. No link is followed. Windows frees a folder some time after the last process in it died (a
 *  reaped tree, a virus scan): tried again up to waitMs. Never throws */
export function removeDir(dir, { waitMs = 15000 } = {}) {
  const end = Date.now() + waitMs;
  for (;;) {
    let why = null;
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { why = `${e.code ?? 'error'}: ${fwd(e.path ?? dir)} is in use or cannot be deleted`; }
    if (!fs.existsSync(dir)) return null;
    if (Date.now() >= end) return why ?? `${fwd(dir)} is still there`;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
}
/** the first line git said when a call failed (dlvgit.mjs status: true) | undefined */
export const gitWords = r => r?.err?.trim().split(/\r?\n/)[0].replace(/^fatal: /, '') || undefined;
/**
 * Remove the worktree wt of repo - git's entry and the whole folder - or say what keeps it: null (gone) | why. Never throws.
 * Once git's own check has passed it drops its entry whatever becomes of the folder, and then no list shows the rest (one held 766 MB): it stops at a
 * junction in an ignored folder (exit 0), at a path over 260 characters without core.longpaths, at a file in use. removeDir goes on from there.
 * force: whatever the worktree holds goes with it, a merge in progress too. Without it git's refusal (a changed or an untracked file, a lock) keeps
 * the folder whole, and a folder git does not list is not touched.
 */
export function removeWorktreeDir({ repo, wt, git = makeGit(), waitMs, force = false }) {
  const listed = () => worktreesOf(repo, git)?.some(w => pathKey(w.path) === pathKey(wt)), before = force || listed();   // undefined: no answer
  if (!before) return before === undefined ? 'git worktree list gave no answer' : 'git lists no such worktree';
  const r = git(repo, ['-c', 'core.longpaths=true', 'worktree', 'remove', ...(force ? ['--force', '--force'] : []), wt], { status: true, allowFail: true });
  if (!force && r?.code !== 0 && listed() !== false) return gitWords(r) ?? 'git worktree remove gave no answer';
  const why = removeDir(wt, { waitMs });
  dropEntries(repo, [wt], git);
  return why;
}

/** the merge worktrees left in <state>/mq: [path] */
export function mergeWorktrees(state) {
  const dir = path.join(path.resolve(state), 'mq');
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && isMergeWtName(e.name)).map(e => e.name); } catch { return []; }
  return names.map(n => fwd(path.join(dir, n)));
}
/** remove every merge worktree of <state>/mq that `keep` (a Set of pathKey) does not name. Returns the removed paths. */
export function sweepMergeWorktrees({ state, repo, keep = new Set(), git = makeGit() }) {
  const out = [];
  for (const wt of mergeWorktrees(state)) if (!keep.has(pathKey(wt)) && !removeWorktreeDir({ repo, wt, git, waitMs: 1000, force: true })) out.push(wt);
  return out;
}
