// git-perf S1: cheap git facts for the hot paths (the queue walk's claim pre-check, the tick's claim renewal, the overlap refresh, the
// collide intents). On a loaded Windows machine one git process costs 0.5-1 s, so the count of calls is the cost:
//   - a worktree's HEAD (branch + sha) and a ref's sha are read from the files (.git, HEAD, loose refs, packed-refs): no process;
//   - a fact about commit ids never changes (a merge-base of two shas, the files and the commit count between two shas): it is
//     memoized per process and in <git common dir>/norn-memo.json across processes (a sha means the same commit in every worktree);
//   - every git child runs through bounded.mjs boundedSync: its timeout kills the whole tree, and the child is born inside a job, so a
//     parent killed while it starts never leaves a suspended git.exe (the leak doctor found: raw spawnSync, no timeout).
// A repo whose refs cannot be read from files (reftable) falls through to git for the same answer.
// stat-dirty S1: `git status` calls a file whose size differs from the index's modified without reading it (a CRLF commit under eol=lf
// turned back to LF: ` M` beside an empty `git diff`); sizeOnly asks `git diff`, which compares after the clean filter. S2: dirtyLines
// (and its async twin) give the status lines less those, for the readers that only judge whether a worktree is dirty.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { atomicWrite } from './atomic.mjs';
import { mkScratch } from './scratch.mjs';
import { boundedSync, boundedAsync } from './bounded.mjs';
import { pathKey, fwd } from './config.mjs';
import { readText as read } from './harness/common.mjs';

// the run's own git in its worktree, 5 s: args -> stdout | null (a non-zero exit, a timeout, no git); gitEvidence's and runDiff's
export const gitOf = (wt, git = 'git') => args => { const r = spawnSync(git, args, { cwd: wt, encoding: 'utf8', timeout: 5000, windowsHide: true }); return r.status !== 0 || r.error ? null : r.stdout; };
// one `git status --porcelain=v2 --branch` (5 s): { dirty: {files, untracked}, branch, head }; any failure = no fields. stat-dirty S1: a
// size-only `1 .M` file (line ends turned back after the commit) is not counted - one `git diff` more only when such a line is there
export function gitEvidence(wt, git) {
  try {
    const g = gitOf(wt, git), st = g(['status', '--porcelain=v2', '--branch', '--untracked-files=normal']);
    if (st == null) return {};
    const lines = st.split(/\r?\n/).filter(Boolean), hdr = k => lines.find(l => l.startsWith(`# branch.${k} `))?.slice(`# branch.${k} `.length);
    const files = lines.filter(l => /^[12u] /.test(l));
    const out = { dirty: { files: files.length - sizeOnly(files, g, { v2: true }).size, untracked: lines.filter(l => l.startsWith('? ')).length } };
    const b = hdr('head'), h = hdr('oid');
    if (b && b !== '(detached)') out.branch = b;
    if (h && /^[0-9a-f]{7,}$/.test(h)) out.head = h;
    return out;
  } catch { return {}; }
}

export const GIT_MS = 60000;
const MEMO_MAX = 4000;   // entries per repo memo file; the oldest go first
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** a name as a lowercase slug (a-z 0-9 -): one rule, so `project new` and the adopt scan name a my_app repo alike */
export const slugOf = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** the facts the adopt scan and setup's `project new` both take: { name (of the project's folder), default_branch, origin (url | null) } */
export function repoFacts(root, sub = '') {
  return { name: slugOf(path.basename(sub || root)), origin: gitOut(root, ['remote', 'get-url', 'origin']),
    default_branch: gitOut(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])?.replace(/^origin\//, '') || gitOut(root, ['symbolic-ref', '--short', 'HEAD']) || 'main' };
}
/** the non-empty trimmed lines of a git output */
export const lines = s => String(s ?? '').split('\n').map(x => x.trim()).filter(Boolean);
/** the rows of `git worktree list --porcelain`, the main checkout first: [{ path (forward slashes), head, branch (no refs/heads/) | null, bare, locked, prunable }] */
export function worktreeList(raw) {
  const out = [];
  let cur = null;
  for (const l of lines(raw)) {
    if (l.startsWith('worktree ')) { cur = { path: fwd(l.slice(9)), head: null, branch: null, bare: false, locked: false, prunable: false }; out.push(cur); }
    else if (!cur) continue;
    else if (l.startsWith('HEAD ')) cur.head = l.slice(5);
    else if (l.startsWith('branch ')) cur.branch = l.slice(7).replace(/^refs\/heads\//, '');
    else for (const k of ['bare', 'locked', 'prunable']) if (l === k || l.startsWith(k + ' ')) cur[k] = true;
  }
  return out;
}

const outOf = (r, trim) => (r.status === 0 ? (s => (trim ? s.trim() : s))(String(r.stdout ?? '')) : null);
/** git in cwd, bounded: stdout (trimmed; trim: false keeps a status's leading ` M`) | null (a non-zero exit, a timeout, no git) */
export const gitOut = (cwd, args, { timeout = GIT_MS, input, trim = true } = {}) => outOf(boundedSync('git', ['-C', cwd, ...args], { timeout, input }), trim);
/** gitOut off the event loop (a dashboard GET): resolves the same answer, never rejects */
export const gitOutA = (cwd, args, { timeout = GIT_MS, trim = true } = {}) => boundedAsync('git', ['-C', cwd, ...args], { timeout }).then(r => outOf(r, trim));

/**
 * scratchObjects(repo) -> { env, done() }: for the git calls whose objects nobody keeps - a trial merge stores its tree and every file with its conflict
 * marks, the squash check a commit. env has them written into a throw-away folder and the repo's own objects only read; done() removes it. Written into
 * the repo they stayed until git's own clean-up: 102 MB of such files and 10,000 such commits lay in one PC's two repos (22 December 2026).
 */
export function scratchObjects(repo) {
  const dir = mkScratch('objects-'), d = gitDirs(repo), own = d ? path.join(d.common, 'objects') : path.resolve(repo, gitOut(repo, ['rev-parse', '--git-path', 'objects']) ?? '.git/objects');
  return { env: { GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: own }, done: () => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* a file of it is held: the folder stays in Norn's temp folder (scratch.mjs) */ } } };
}

// the path a status line asks about (v1 ` M <path>`, v2 `1 .M N... <modes> <shas> <path>`, unquoted) | undefined; the diff that asks
// (its pathspecs literal, from the top; by itself `git diff` leaves out a submodule whose only change is a new file); the asked paths the diff does not name (a failed or no call: none)
const askOf = (l, v2) => { const p = (v2 ? /^1 \.M N\.\.\. (?:\S+ ){5}(.+)$/ : /^ M (.+)$/).exec(l)?.[1]; return p && !p.startsWith('"') ? p : undefined; };
const diffArgs = asked => ['diff', '--name-only', '--ignore-submodules=none', '--', ...asked.map(p => `:(top,literal)${p}`)];
const unchanged = (asked, out) => (out == null ? new Set() : (c => new Set(asked.filter(p => !c.has(p))))(new Set(lines(out))));
/**
 * The paths of `git status --porcelain` lines (st) whose only state is an unstaged change git's content does not show (a size-only entry):
 * the counts of dirty files leave them out. lines: v1 (` M <path>`, also `-z` entries: NUL-split, unquoted) or, with v2, porcelain v2
 * (`1 .M N... <modes> <shas> <path>`); every other entry (staged, deleted, renamed, unmerged, untracked, a quoted path) is never asked about.
 * run(args) -> stdout | null: the caller's own git in the worktree, called once (`git diff --name-only`) only when such a line is there. A
 * failed call drops nothing -> Set
 */
export function sizeOnly(st, run, { v2 = false } = {}) { const asked = st.map(l => askOf(l, v2)).filter(Boolean); return unchanged(asked, asked.length ? run(diffArgs(asked)) : null); }
/** st less its size-only lines: what a reader that only judges "is this worktree dirty" counts and names */
export const dirtyLines = (st, run, { v2 = false } = {}) => (so => st.filter(l => !so.has(askOf(l, v2))))(sizeOnly(st, run, { v2 }));
/** what somebody has open in a worktree: 'uncommitted changes' (untracked files left out; also when git reads no status there) | 'a merge under way' (status can be clean in the middle of one) | null */
export function openWork(run) {
  const st = run(['status', '--porcelain', '--untracked-files=no']);   // split untrimmed: its first line may begin with a space
  if (st == null || dirtyLines(st.split(/\r?\n/).filter(l => l.trim()), run).length) return 'uncommitted changes';
  return run(['rev-parse', '-q', '--verify', 'MERGE_HEAD']) ? 'a merge under way' : null;
}
/** dirtyLines through an async run(args) -> Promise<stdout | null> (the branch scan's git) */
export async function dirtyLinesAsync(st, run, { v2 = false } = {}) {
  const asked = st.map(l => askOf(l, v2)).filter(Boolean), so = unchanged(asked, asked.length ? await run(diffArgs(asked)) : null);
  return st.filter(l => !so.has(askOf(l, v2)));
}

// ---------- refs from files ----------
/** a .git entry (a folder, or a worktree's file) in root or a folder above it */
export function inGitRepo(root) {
  for (let d = path.resolve(root); ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, '.git'))) return true; if (path.dirname(d) === d) return false; }
}
/** a worktree's (or a repo's) git dir and common dir, or null when it is no git checkout */
export function gitDirs(wt) {
  const dot = path.join(wt, '.git');
  let st;
  try { st = fs.statSync(dot); } catch { return null; }
  let dir = dot;
  if (!st.isDirectory()) { const m = /^gitdir:\s*(.+?)\s*$/m.exec(read(dot) || ''); if (!m) return null; dir = path.resolve(wt, m[1]); }
  const c = read(path.join(dir, 'commondir'));
  return { dir, common: c ? path.resolve(dir, c.trim()) : dir };
}
const packed = new Map();   // common dir -> { mtime, refs }
function packedRefs(common) {
  const f = path.join(common, 'packed-refs');
  let m;
  try { m = fs.statSync(f).mtimeMs; } catch { return new Map(); }
  const hit = packed.get(common);
  if (hit?.mtime === m) return hit.refs;
  const refs = new Map();
  for (const l of lines(read(f))) { const [sha, ref] = l.split(' '); if (SHA.test(sha) && ref) refs.set(ref, sha); }
  packed.set(common, { mtime: m, refs });
  return refs;
}
/** the sha of a full ref name (refs/heads/x, refs/remotes/origin/main) in a common dir: loose file, else packed-refs; null = none.
 * undefined = cannot tell from files (a reftable repo): the caller asks git */
export function refSha(common, ref, depth = 0) {
  if (fs.existsSync(path.join(common, 'reftable'))) return undefined;
  const loose = read(path.join(common, ...ref.split('/')))?.trim();
  if (loose && SHA.test(loose)) return loose;
  if (loose?.startsWith('ref: ') && depth < 5) return refSha(common, loose.slice(5).trim(), depth + 1);
  return packedRefs(common).get(ref) ?? null;
}
/** a worktree's HEAD: { branch ('HEAD' when detached, as `rev-parse --abbrev-ref HEAD`), sha (null: unborn), common } | null (no checkout) */
export function headOf(wt) {
  const d = wt && gitDirs(wt);
  const h = d && read(path.join(d.dir, 'HEAD'))?.trim();
  if (!h) return null;
  if (SHA.test(h)) return { branch: 'HEAD', sha: h, common: d.common };
  const ref = /^ref: (\S+)$/.exec(h)?.[1];
  if (!ref) return null;
  let sha = refSha(d.common, ref);
  if (sha === undefined) sha = gitOut(wt, ['rev-parse', '--verify', '--quiet', 'HEAD']) || null;
  return { branch: ref.replace(/^refs\/heads\//, ''), sha, common: d.common };
}
/** a ref's sha in a checkout (any worktree of the repo): from files, else git; null = no such ref */
export function shaOf(wt, ref) {
  const d = gitDirs(wt);
  if (!d) return null;
  const s = refSha(d.common, ref);
  return s === undefined ? gitOut(wt, ['rev-parse', '--verify', '--quiet', ref]) || null : s;
}

// ---------- the sha-keyed memo ----------
const memos = new Map();   // common dir key -> { file, data, dirty }
function memoOf(common) {
  const k = pathKey(common);
  if (!memos.has(k)) {
    let data = {};
    const file = path.join(common, 'norn-memo.json');
    try { data = JSON.parse(read(file) || '{}') || {}; } catch { data = {}; }
    memos.set(k, { file, data, dirty: new Set() });
    if (memos.size === 1) process.once('exit', saveMemos);
  }
  return memos.get(k);
}
// at exit: the entries this process learned, merged into the file as it is now (another process may have written meanwhile)
export function saveMemos() {
  for (const m of memos.values()) {
    if (!m.dirty.size) continue;
    let cur = {};
    try { cur = JSON.parse(read(m.file) || '{}') || {}; } catch { cur = {}; }
    for (const k of m.dirty) cur[k] = m.data[k];
    const keys = Object.keys(cur);
    if (keys.length > MEMO_MAX) for (const k of keys.sort((a, b) => (cur[a].at ?? 0) - (cur[b].at ?? 0)).slice(0, keys.length - MEMO_MAX)) delete cur[k];
    try { atomicWrite(m.file, JSON.stringify(cur)); } catch { /* the memo file stays as it was, the next exit writes again */ }
    m.dirty.clear();
  }
}
/** the memoized answer of key in the repo of wt, computed by fn once (fn -> a JSON value; undefined = not memoized: git failed) */
export function memo(common, key, fn) {
  const m = memoOf(common), e = m.data[key];
  if (e && 'v' in e) return e.v;
  const v = fn();
  if (v !== undefined) { m.data[key] = { v, at: Date.now() }; m.dirty.add(key); }
  return v;
}
const isSha = s => SHA.test(String(s || ''));
/** merge-base of two commit ids (memoized: immutable) -> sha | null */
export function mergeBase(wt, common, a, b) {
  if (!isSha(a) || !isSha(b)) return gitOut(wt, ['merge-base', a, b]) || null;
  const [x, y] = [a, b].sort();
  return memo(common, `mb ${x} ${y}`, () => { const o = gitOut(wt, ['merge-base', x, y]); return o === null ? undefined : o; }) || null;
}
/** the files that differ between two commit ids (memoized) -> [path] | null */
export function diffNames(wt, common, a, b) {
  return memo(common, `diff ${a} ${b}`, () => { const o = gitOut(wt, ['diff', '--name-only', a, b]); return o === null ? undefined : lines(o); }) ?? null;
}
/**
 * run-own-commits: THE one definition of a run's or a lane's own commits, as `git rev-list` arguments: the commits reachable from tip and
 * from none of `not` (its start commit, main as it was when the work ended), merge commits left out. A merge of main brings main's
 * commits (never the work's own); one that resolved a conflict is left out too: its edits are the fitting of main in, not new work, and
 * counting it would give a run that only merged main a commit of its own. Every count of a run's or a lane's commits reads this.
 */
export const ownRevs = (tip, ...not) => ['--no-merges', tip, '--not', ...not.filter(Boolean)];
/**
 * The commit of main's own line (line: main's first parents, oldest first, [{ sha, ... }]) that brought a commit in: the first of them on that
 * commit's way to main (way: `rev-list --ancestry-path <commit>..<main>`); undefined = git gave no answer. Two questions on purpose: git answers
 * `--first-parent --ancestry-path` in one call with nothing once the branch made one more commit before its merge, and that nothing was
 * read as "main took the commit itself" (829 of 834 runs, 23 December). A commit on the line itself is the caller's to see first.
 */
export const broughtIn = (line, way) => { const on = new Set(way); return line.find(c => on.has(c.sha)); };
/**
 * run-own-commits S3: the lines a run's own commits (ownRevs) changed, as its end record stores them -> { files, added, removed } | null (git
 * failed). run = the caller's git (args -> stdout | null), one `log --numstat` call. Each commit's numstat summed, files = the distinct paths
 * named, a binary file (`-`) a file of 0 lines: once main is merged between a run's commits there is no net diff of its commits alone.
 */
export function ownDiff(run, tip, ...not) {
  const o = run(['log', '--numstat', '--format=', ...ownRevs(tip, ...not)]);
  if (o == null) return null;
  const paths = new Set();
  let added = 0, removed = 0;
  for (const l of lines(o)) { const x = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(l); if (x) { paths.add(x[3]); added += Number(x[1]) || 0; removed += Number(x[2]) || 0; } }
  return { files: paths.size, added, removed };
}
/** the own commits of `tip` past `main` (two commit ids, memoized; ownRevs) -> n */
export function countOf(wt, common, main, tip) {
  return memo(common, `own ${main} ${tip}`, () => { const o = gitOut(wt, ['rev-list', '--count', ...ownRevs(tip, main)]); return o === null ? undefined : Number(o) || 0; }) ?? 0;
}
/** is commit a an ancestor of commit b (memoized). after-memo S1: only git's own yes (exit 0) / no (exit 1) is kept; any other end (a
 * timeout, a sha this repo does not have yet: 128) reads false now and is asked again - memoized under two shas it would never be */
export function isAncestorOf(wt, common, a, b) {
  return memo(common, `anc ${a} ${b}`, () => { const s = boundedSync('git', ['-C', wt, 'merge-base', '--is-ancestor', a, b], { timeout: GIT_MS }).status; return s === 0 || s === 1 ? s === 0 : undefined; }) ?? false;
}

/**
 * worktreeFacts(wt, { main ('refs/remotes/origin/main'), ttlMs, commits, ahead }) -> { branch | null, tip, base, touched, commits } | null (no
 * checkout). touched = the files the worktree changes against its merge-base with main: its commits + its uncommitted tracked edits (`git
 * diff --name-only <base>`, the one call that reads the working tree). ttlMs > 0: a touched list read for the same (tip, base) within
 * ttlMs is reused (the queue walk's pre-check: the start itself reads it fresh). commits false: not counted (0). ahead: the commit count
 * (memoized sha facts) comes first and a worktree 0 commits ahead of main is not diffed (touched []): a caller that drops such a lane
 * never reads its touched list, and the diff is the costly call. No main ref = no base: touched [] and commits 0.
 */
export function worktreeFacts(wt, { main = 'refs/remotes/origin/main', ttlMs = 0, now = Date.now(), commits = true, ahead = false } = {}) {
  if (!wt || !fs.existsSync(wt)) return null;
  const h = headOf(wt);
  if (!h) return null;
  const branch = h.branch === 'HEAD' ? null : h.branch, ms = h.sha && shaOf(wt, main), base = ms ? mergeBase(wt, h.common, h.sha, ms) : null;
  if (!base) return { branch, tip: h.sha, base: null, touched: [], commits: 0 };
  const n = ahead || commits ? countOf(wt, h.common, ms, h.sha) : 0;
  if (ahead && !n) return { branch, tip: h.sha, base, touched: [], commits: 0 };
  const m = memoOf(h.common), k = `wt ${pathKey(wt)}`, e = m.data[k];
  let touched;
  if (ttlMs > 0 && e?.tip === h.sha && e.base === base && now - e.at < ttlMs) touched = e.files;
  else {
    const o = gitOut(wt, ['diff', '--name-only', base]);
    touched = o === null ? [] : lines(o);
    if (o !== null) { m.data[k] = { tip: h.sha, base, files: touched, at: now }; m.dirty.add(k); }
  }
  return { branch, tip: h.sha, base, touched, commits: n };
}
