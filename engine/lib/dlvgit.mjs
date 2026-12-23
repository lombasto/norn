// Git facts for deliverables (the Norn project's design/DELIVERABLES-SPEC.md 1): branch tips, merged / installed sets, commits behind main,
// native-touching paths. Read-only git, batched: a warm scan is ONE `for-each-ref`; everything else is cached by commit ids
// (merged sets by main sha, behind counts by tip + main, native paths by tip). Node built-ins only; no records import.
import { boundedSync } from './bounded.mjs';
import { ownRevs, gitDirs, refSha, memo, scratchObjects, worktreeList } from './gitfacts.mjs';
import { pathKey } from './config.mjs';
import fs from 'node:fs';

// proc-hygiene: every call is bounded (GIT_TIMEOUT_MS) and its timeout kills the whole tree (bounded.mjs boundedSync), never a lone
// git.exe orphaned under Git's cmd launcher
export const GIT_TIMEOUT_MS = 120000;
// exec wrapper that counts calls (the cost gate); null on a non-zero exit when allowFail; status: { code, out, err } whatever the exit
// (merge-tree exits 1 on a conflict with its answer on stdout); env: extra variables for this call; input: stdin for this call; timeout: its own limit.
// failed counts the calls that gave no answer at all (no exit code: a timeout, a kill, git did not start): a caller whose "no" rests
// on one cannot tell it from a real no (after.mjs keeps such a landing answer out of the memo)
export function makeGit(exec = null) {
  const run = exec || ((repo, args, env, input, timeout = GIT_TIMEOUT_MS) => {
    // a folder that is gone (a worktree removed since) gets git's own answer without its process: 29 such calls took 14 s of every tick of one project
    if (!fs.existsSync(repo)) throw Object.assign(new Error(`git ${args[0]}: no folder ${repo}`), { status: 128, stdout: '', stderr: '' });
    const r = boundedSync('git', ['-C', repo, ...args], { timeout, input, maxBuffer: 64 << 20, ...(env ? { env: { ...process.env, ...env } } : {}) });
    if (r.error || r.status !== 0) throw Object.assign(r.error || new Error(`git ${args[0]} exited ${r.status}: ${String(r.stderr || '').trim().slice(0, 200)}`), { status: r.status, stdout: r.stdout, stderr: r.stderr });
    return r.stdout;
  });
  const git = (repo, args, { allowFail = false, status = false, env = null, input = undefined, timeout = undefined } = {}) => {
    git.calls++;
    try { const out = input === undefined && !timeout ? run(repo, args, env) : run(repo, args, env, input, timeout); return status ? { code: 0, out, err: '' } : out; } catch (e) {
      if (typeof e.status !== 'number') git.failed++;
      if (status && typeof e.status === 'number') return { code: e.status, out: String(e.stdout ?? ''), err: String(e.stderr ?? '') };
      if (allowFail) return null;
      throw e;
    }
  };
  git.calls = 0; git.failed = 0;
  git.real = !exec;   // real git: an answer about commit ids may be memoized (landAsk); an injected exec is asked every time
  return git;
}

/** the worktree that has a branch checked out: { path } | { inMain: true } (the main checkout) | null (checked out nowhere) */
export function branchWorktree(repo, branch, git = makeGit()) {
  const w = worktreeList(git(repo, ['worktree', 'list', '--porcelain'], { allowFail: true })).find(x => x.branch === branch);
  return !w ? null : pathKey(w.path) === pathKey(repo) ? { inMain: true } : { path: w.path };
}

// repo-relative path globs: ** = any number of directories, * = inside one segment, ? = one character
export function globToRe(glob) {
  let re = '';
  const s = String(glob).replace(/\\/g, '/');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '*' && s[i + 1] === '*') { i++; if (s[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*'; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
const branchRe = globs => globs.map(globToRe);

/**
 * scanRepo(repo, { main, remote, cache, git, native, installed, history }) -> { mainSha, refs, branches(globs), tipOf(branch), info(branch, fallbackTip, doneMs), onBase(commit, base),
 *   rehearse(tip), rehearseMany(tips) (one merge-tree for every uncached tip; then rehearse() reads the cache), installed, history }
 * cache: a plain object (persisted by the caller), mutated in place. native: path globs (null = unknown). installed: commit ids.
 * history: commit-ish of EARLIER main lines (a repo whose main was restarted, e.g. moved to a new repo without its old history): a
 * tip on one of them counts as merged, as on main.
 */
export function scanRepo(repo, { main = 'main', remote = 'origin', cache = {}, git = makeGit(), native = null, installed = [], history = [] } = {}) {
  // ENGINE-GIT (DEC-88): the one listing also carries every ref's ahead / behind against main (`%(ahead-behind:<main>)`, git 2.41;
  // one commit walk for all refs): merged-on-main is ahead == 0 and the behind counts need no rev-list per branch. main is the remote's
  // main, else the local branch: a checkout that was not pulled is behind the PRs GitHub merged, and counting against it hides how
  // far a branch is behind (mergewt.mjs mainTip has the same rule). A repo with neither lists without the counts (asked per tip below).
  const list = mainRef => git(repo, ['for-each-ref', `--format=%(objectname)%09%(refname)%09%(committerdate:unix)%09${mainRef ? `%(ahead-behind:${mainRef})` : '-'}%09%(subject)`,
    'refs/heads', `refs/remotes/${remote}`], { allowFail: !!mainRef });
  // The local main is listed first only for the cost: a repo with no remote main, or one whose remote main is the local one, stays ONE
  // call (no failed listing against a missing ref); a remote main that points elsewhere is listed again against it.
  const parse = (raw, mainRef) => {
    const refs = new Map(), ab = new Map();
    for (const l of raw.split('\n')) {
      if (!l) continue;
      const [sha, ref, date, abs, ...subj] = l.split('\t');
      refs.set(ref, { sha, date: Number(date) * 1000, subject: subj.join('\t') });
      if (mainRef) { const [ahead, behind] = abs.split(' ').map(Number); ab.set(sha, [behind, ahead]); }
    }
    return { refs, ab };
  };
  const localRef = 'refs/heads/' + main, remoteRef = `refs/remotes/${remote}/${main}`;
  let mainRef = localRef, raw = list(mainRef);
  if (raw === null) { mainRef = remoteRef; raw = list(mainRef); }
  if (raw === null) { mainRef = null; raw = list(null) || ''; }
  let { refs, ab } = parse(raw, mainRef);
  const remoteSha = refs.get(remoteRef)?.sha;
  if (remoteSha && mainRef !== remoteRef && remoteSha !== refs.get(localRef)?.sha) {
    const again = list(remoteRef);
    if (again !== null) { mainRef = remoteRef; ({ refs, ab } = parse(again, mainRef)); }
  }
  const mainSha = refs.get(remoteRef)?.sha || refs.get(localRef)?.sha || null;
  const c = cache;
  c.merged ||= {}; c.counts ||= {}; c.native ||= {}; c.anc ||= {}; c.full ||= {}; c.rehearse ||= {};
  const allShas = [...new Set([...refs.values()].map(r => r.sha))];
  if (mainRef && mainSha) {
    c.merged[mainSha] = { seen: allShas, on: allShas.filter(s => ab.get(s)[1] === 0) };
    for (const [s, n] of ab) if (n[1] > 0) c.counts[`${s}:${mainSha}`] = n;
  }
  // one batched `for-each-ref --merged=<base>` answers "is this ref's tip on <base>" for every ref; re-run only when a tip is new
  const mergedSet = base => {
    let e = c.merged[base];
    if (!e || allShas.some(s => !e.seen.includes(s))) {
      const out = git(repo, ['for-each-ref', `--merged=${base}`, '--format=%(objectname)', 'refs/heads', `refs/remotes/${remote}`], { allowFail: true });
      e = c.merged[base] = { seen: allShas, on: out === null ? [] : [...new Set(out.split('\n').filter(Boolean))] };
    }
    return e;
  };
  // git-perf S1: the tips that are no ref (a deleted branch, a tip recorded at DONE on another home) are asked about in batches:
  // present(tips, bases) = ONE `cat-file --batch-check` (a tip this repo lacks is gone: every question about it fails, so none is asked)
  // and ONE `rev-list ^<base> <tips>` per base for their ancestry (a tip it lists is not on that base; one it leaves out is)
  const gone = new Set(), checked = new Set(), FULL = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
  const present = (tips, bases = []) => {
    const todo = [...new Set(tips.filter(t => t && !allShas.includes(t) && !checked.has(t)))];
    const out = todo.length ? git(repo, ['cat-file', '--batch-check'], { allowFail: true, input: todo.join('\n') + '\n' }) : null;
    if (out !== null) { const ls = out.split('\n'); todo.forEach((t, i) => { checked.add(t); if (/ missing\s*$/.test(ls[i] || '')) gone.add(t); }); }
    for (const b of [...new Set(bases.filter(Boolean))]) {
      const ask = [...new Set(tips.filter(t => FULL.test(t || '') && !allShas.includes(t) && !gone.has(t) && !(`${t}:${b}` in c.anc)))];
      if (ask.length < 2) continue;   // one tip: onBase's own is-ancestor is the same one spawn
      const off = git(repo, ['rev-list', `^${b}`, ...ask], { allowFail: true });
      if (off === null) continue;
      const not = new Set(off.split('\n').map(l => l.trim()));
      for (const t of ask) c.anc[`${t}:${b}`] = !not.has(t);
    }
  };
  const isGone = tip => gone.has(tip);
  // one is-ancestor of two commit ids, cached (a fact that never changes); a gone side is no ancestry; a failure (no exit 0 / 1) is asked again
  const pair = (tip, base) => {
    if (!tip || !base || gone.has(tip) || gone.has(base)) return false;
    const k = `${tip}:${base}`;
    if (!(k in c.anc)) { const r = git(repo, ['merge-base', '--is-ancestor', tip, base], { status: true, allowFail: true }); if (r?.code !== 0 && r?.code !== 1) return false; c.anc[k] = r.code === 0; }
    return c.anc[k];
  };
  // a ref's tip against a base: the batched merged set of that base; a tip that is no ref any more (branch deleted): pair
  const onBase = (tip, base) => (tip && base && allShas.includes(tip) && !gone.has(tip) ? mergedSet(base).on.includes(tip) : pair(tip, base));
  // receipts carry short ids: resolve once (immutable), cache; exit 1 = no such commit, any other failure is no answer and asked again
  const full = id => {
    if (!id) return null;
    if (!(id in c.full)) { const r = git(repo, ['rev-parse', '--verify', '--quiet', id + '^{commit}'], { status: true, allowFail: true }); if (r?.code !== 0 && r?.code !== 1) return null; c.full[id] = (r.code === 0 && r.out.trim()) || null; }
    return c.full[id];
  };
  const inst = installed.map(full).filter(Boolean), hist = history.map(full).filter(Boolean);
  const tipOf = branch => refs.get(`refs/remotes/${remote}/${branch}`)?.sha || refs.get('refs/heads/' + branch)?.sha || null;
  const nativeRe = native ? native.map(globToRe) : null;
  // LANE-TRUTH: the multi-home cut renamed norn/x to norn/<home>/x (synccut.mjs) and rewrote the records of the branches it renamed;
  // a record naming the old form whose branch is gone under it is read under the renamed one (remote first, as below): it exists, and
  // with no tip recorded at DONE its tip is the renamed branch's (a recorded tip stays the work the deliverable delivered)
  const renamed = branch => { const i = String(branch ?? '').indexOf('/'); if (i < 0) return null;
    const pre = branch.slice(0, i + 1), rest = branch.slice(i + 1), hit = base => [...refs.keys()].find(k => { if (!k.startsWith(base + pre)) return false;
      const t = k.slice(base.length + pre.length), j = t.indexOf('/'); return j > 0 && /^[a-z][a-z0-9]{0,7}$/.test(t.slice(0, j)) && t.slice(j + 1) === rest; });
    const k = hit(`refs/remotes/${remote}/`) || hit('refs/heads/'); return k ? refs.get(k) : null; };
  // DLV-b-107 (DEC-a-682): a lane restarted on its old branch name left the remote copy at an old commit already on main; read first,
  // it latched the deliverable merged while its DONE work sat off main. With a tip recorded at DONE a branch ref (remote, then local) is
  // this deliverable's when it holds that work (it IS the tip, or the tip is its ancestor: later commits), or when it was rewritten after
  // the DONE (diverged from the tip and committed after the DONE time: a hand landing rebases with edits and pushes). Any other ref is a
  // stale copy of older work - an ancestor of the tip, or a diverged commit older than the DONE (an earlier round of a reused name,
  // squashed onto main: its patches would read the new work merged) - and the tip is the DONE tip itself.
  // road-hang S1: asked as pairs (never a merged set of the ref or the DONE tip: one for-each-ref per base, re-run whenever any ref
  // moves), kept by pruneCache while both ids are live: every road / deliverables read re-asked them, ~0.5 s of git each
  const ownsWork = (r, doneTip, doneMs) => r.sha === doneTip || pair(doneTip, r.sha) || (r.date > doneMs && !pair(r.sha, doneTip));
  const holding = (branch, doneTip, doneMs) => [refs.get(`refs/remotes/${remote}/${branch}`), refs.get('refs/heads/' + branch)].find(r => r && ownsWork(r, doneTip, doneMs)) || null;
  const info = (branch, fallbackTip = null, doneMs = NaN) => {
    const named = refs.get(`refs/remotes/${remote}/${branch}`) || refs.get('refs/heads/' + branch) || null, ren = named ? null : renamed(branch);
    const ref = fallbackTip ? holding(branch, fallbackTip, doneMs) : named || ren, tip = ref?.sha || fallbackTip || null;
    const merged = onBase(tip, mainSha) || hist.some(h => onBase(tip, h));
    const installedHit = inst.some(s => onBase(tip, s));
    const r = { branch, tip, ref_date: ref?.date ?? null, subject: ref?.subject ?? null, exists: !!(named || ren), merged, installed: installedHit, behind: null, ahead: null, native: null, native_files: [] };
    if (tip && mainSha && !merged && !gone.has(tip)) {   // a gone tip has no counts (git cannot count it); a failed count is not kept
      const k = `${tip}:${mainSha}`;
      if (!c.counts[k]) {
        const out = git(repo, ['rev-list', '--left-right', '--count', `${mainSha}...${tip}`], { allowFail: true });
        if (out) c.counts[k] = out.trim().split(/\s+/).map(Number);
      }
      [r.behind, r.ahead] = c.counts[k] || [null, null];
    } else if (merged) { r.ahead = 0; }
    if (nativeRe && tip && mainSha && !gone.has(tip)) {
      if (!(tip in c.native)) {   // merged: no native paths; a failed diff is not kept
        const out = merged ? null : git(repo, ['diff', '--name-only', `${mainSha}...${tip}`], { allowFail: true });
        if (merged || out !== null) c.native[tip] = out === null ? null : out.split('\n').filter(Boolean);
      }
      const files = c.native[tip] ?? null;
      if (files) { r.native_files = files.filter(f => nativeRe.some(re => re.test(f))).slice(0, 5); r.native = r.native_files.length > 0; }
    }
    return r;
  };
  // merge rehearsal (META-DLV-R2): `git merge-tree --write-tree main <tip>` -> { clean, files (the conflicting paths) } | null (git
  // failed). Cached by the (tip, main) pair. -z: the conflicting paths come NUL-separated and unquoted (the real path, also for names core.quotePath would quote).
  const scratchEnv = fn => { const s = scratchObjects(repo); try { return fn(s.env); } finally { s.done(); } };
  const rehearse = tip => {
    if (!tip || !mainSha) return null;
    const k = `${tip}:${mainSha}`;
    if (!(k in c.rehearse)) {
      let r;   // git failed (no exit 0 / 1): null, not kept, asked again
      try { r = scratchEnv(env => git(repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', mainSha, tip], { status: true, env })); } catch { return null; }
      if (r.code !== 0 && r.code !== 1) return null;
      c.rehearse[k] = r.code === 0 ? { clean: true, files: [] } : { clean: false, files: [...new Set(r.out.split('\0').slice(1).filter(Boolean))] };
    }
    return c.rehearse[k];
  };
  // ENGINE-GIT (DEC-88): every uncached (main, tip) pair in ONE `merge-tree --stdin` (git 2.40): per merge "<1 clean | 0 conflict>\0<tree>\0
  // [<path>\0...]\0". A pair git cannot merge (a tip that is gone) fails the whole run: nothing is cached and rehearse() asks each alone.
  const rehearseMany = tips => {
    if (!mainSha) return;
    const todo = [...new Set(tips.filter(t => t && !(`${t}:${mainSha}` in c.rehearse)))];
    if (todo.length < 2) return;   // one pair: rehearse() is the same one spawn
    let r;
    try { r = scratchEnv(env => git(repo, ['merge-tree', '--stdin', '--write-tree', '--name-only', '--no-messages'], { status: true, env, input: todo.map(t => `${mainSha} ${t}\n`).join('') })); } catch { return; }
    if (r.code !== 0) return;
    const parts = r.out.split('\0'), got = {};
    let i = 0;
    for (const t of todo) {
      const st = parts[i++], tree = parts[i++], files = [];
      if ((st !== '0' && st !== '1') || !tree) return;   // not the documented shape: cache nothing
      while (i < parts.length && parts[i] !== '') files.push(parts[i++]);
      i++;
      got[`${t}:${mainSha}`] = st === '1' ? { clean: true, files: [] } : { clean: false, files: [...new Set(files)] };
    }
    Object.assign(c.rehearse, got);
  };
  const branches = globs => {
    const res = branchRe(globs), pre = `refs/remotes/${remote}/`;
    return [...refs.keys()].filter(k => k.startsWith(pre)).map(k => k.slice(pre.length)).filter(b => res.some(re => re.test(b))).sort();
  };
  return { mainSha, refs, branches, tipOf, info, onBase, present, isGone, rehearse, rehearseMany, installed: inst, history: hist };
}

// keep the cache small: merged sets of the current main + installed / history bases, behind counts of the current main, native by live tips
export function pruneCache(c, { mainSha, keepBases = [], tips = [] }) {
  const keep = new Set([mainSha, ...keepBases].filter(Boolean));
  for (const k of Object.keys(c.merged || {})) if (!keep.has(k)) delete c.merged[k];
  for (const k of Object.keys(c.counts || {})) if (!k.endsWith(':' + mainSha)) delete c.counts[k];
  for (const k of Object.keys(c.rehearse || {})) if (!k.endsWith(':' + mainSha)) delete c.rehearse[k];
  const live = new Set(tips);
  for (const k of Object.keys(c.work || {})) if (!live.has(k)) delete c.work[k];   // META-DLV-LANDED workOnMain answers, per tip (git-perf S1: they outlive a main move)
  for (const k of Object.keys(c.equivMain || {})) if (!live.has(k)) delete c.equivMain[k];   // contentOnMain answers against main, per tip
  for (const k of Object.keys(c.native || {})) if (!live.has(k)) delete c.native[k];
  for (const k of Object.keys(c.hist || {})) if (!live.has(k.split(':')[0])) delete c.hist[k];   // workOnMain answers against deliverables.history lines
  for (const k of Object.keys(c.anc || {})) { const [t, b] = k.split(':'); if (!keep.has(b) && !(live.has(t) && live.has(b))) delete c.anc[k]; }   // road-hang S1: + ownsWork's pairs (a DONE tip and a ref)
  for (const k of Object.keys(c.equiv || {})) if (!keep.has(k.split(':')[1]) || !live.has(k.split(':')[0])) delete c.equiv[k];   // contentOnMain answers
  return c;
}

export function isAncestor(repo, tip, base, git = makeGit()) {
  return git(repo, ['merge-base', '--is-ancestor', tip, base], { allowFail: true }) !== null;
}
export function refTip(repo, branch, { remote = 'origin', git = makeGit() } = {}) {
  for (const r of [`refs/remotes/${remote}/${branch}`, `refs/heads/${branch}`]) {
    const out = git(repo, ['rev-parse', '--verify', '--quiet', r], { allowFail: true });
    if (out && out.trim()) return out.trim();
  }
  return null;
}

/**
 * META-AUTONOMY R1 cause 1: is the WORK of `head` on main (local main, else origin's)? The one home of "merged" for run conditions.
 * Industry standard, as git itself decides it (git rebase / `git cherry` / `git log --cherry-pick` skip a commit whose patch is already
 * upstream; squash detection as git-trim / git-delete-merged-branches do it):
 *  1. head is an ancestor of main (a fast-forward or a merge commit);
 *  2. else every commit of merge-base..head has a patch-id equal to a commit on main (`git cherry`: all '-') - a rebase, a merge-queue
 *     rebase, a cherry-pick, a rebase + --no-ff merge;
 *  3. else the branch's WHOLE diff (one synthetic commit: head's tree on the merge-base, `git commit-tree`) has the patch-id of a commit
 *     on main - a squash merge;
 *  4. (META-DLV-LANDED) else head's tree IS its merge-base's tree: the branch adds nothing to main - merged, then the merge queue's update
 *     step merged main into it (a merge commit that no patch-id matches; DLV-45 11-13);
 *  5. else every commit of main..head is a merge and each one is CLEAN (its tree = git's own merge of its parents: no edits of its
 *     own) - the branch landed, then the merge queue merged main into it, and main has moved on since (so 4's trees differ).
 * A rebase that resolved a conflict changes that commit's patch: git cannot see it, so the condition is held for a ruling (norn runs
 * landed). Not used: "a merge commit naming the branch" (a branch name is reused across rounds - R1 / R2 of meta-plan - so it would
 * count an older round's merge).
 */
// rule 5: head has no own commit past main (gitfacts ownRevs), only merge commits, each with exactly the tree git's merge of its two parents gives (no conflict, no edit)
function onlyCleanMerges(repo, head, base, git, env) {
  const own = git(repo, ['rev-list', '--count', ...ownRevs(head, base)], { allowFail: true });
  if (own === null || Number(own.trim()) !== 0) return false;
  const merges = String(git(repo, ['rev-list', '--merges', '--parents', `${base}..${head}`], { allowFail: true }) ?? '').split('\n').filter(Boolean);
  if (!merges.length) return false;
  return merges.every(l => {
    const [m, ...ps] = l.trim().split(/\s+/);
    if (ps.length !== 2) return false;   // an octopus: not judged
    const r = git(repo, ['merge-tree', '--write-tree', ps[0], ps[1]], { status: true, env });
    return r.code === 0 && r.out.split('\n')[0].trim() === git(repo, ['rev-parse', `${m}^{tree}`], { allowFail: true })?.trim();
  });
}

export function workOnMain(repo, head, main = 'main', { git = makeGit() } = {}) {
  const bases = [main, `refs/remotes/origin/${main}`];
  if (bases.some(b => isAncestor(repo, head, b, git))) return true;
  const s = scratchObjects(repo);
  try { return sameWork(repo, head, bases, git, s.env); } finally { s.done(); }
}
// rules 2 to 5
function sameWork(repo, head, bases, git, env) {
  const lines = out => String(out ?? '').split('\n').map(l => l.trim()).filter(Boolean);
  // git-perf S1: the two bases mostly share their merge-base: a tree id and the squash commit of one (tree, merge-base) are asked once
  const seen = new Map(), once = (k, fn) => { if (!seen.has(k)) seen.set(k, fn()); return seen.get(k); };
  const treeOf = rev => once(`tree ${rev}`, () => git(repo, ['rev-parse', `${rev}^{tree}`], { allowFail: true })?.trim());
  for (const base of bases) {
    if (onlyCleanMerges(repo, head, base, git, env)) return true;
    const mb = git(repo, ['merge-base', base, head], { allowFail: true })?.trim();
    if (!mb) continue;
    const tree = treeOf(head);
    if (tree && tree === treeOf(mb)) return true;
    const own = lines(git(repo, ['cherry', base, head, mb], { allowFail: true }));
    if (own.length && own.every(l => l.startsWith('-'))) return true;
    const synth = tree && once(`synth ${mb}`, () => git(repo, ['commit-tree', tree, '-p', mb, '-m', 'norn: the branch as one patch (squash check)'], { allowFail: true,
      env: { ...env, GIT_AUTHOR_NAME: 'norn', GIT_AUTHOR_EMAIL: 'norn@localhost', GIT_COMMITTER_NAME: 'norn', GIT_COMMITTER_EMAIL: 'norn@localhost' } })?.trim());
    const sq = synth ? lines(git(repo, ['cherry', base, synth, mb], { allowFail: true, env })) : [];
    if (sq.length === 1 && sq[0].startsWith('-')) return true;
  }
  return false;
}

// git-perf S1: the landing rule (workOnMain, dlvmerge.mjs dlvMerged) asks ~16 git questions, and a queued run waiting on RUN-x:merged / dlv:DLV-n
// asked them again in every walk, the tick for every quiet lane. The answer is memoized (gitfacts memo: per process and in <common>/norn-memo.json)
// under every input it reads - the head, main's and origin main's shas, the extra key (a DLV's branch shas and history) - so any move asks again.
// null = the refs cannot be read from files (no checkout, reftable): not memoized.
// after-memo S1: only a real yes / no is memoized. A "no" that rests on a git call with no answer (a timeout, a kill: git.failed moved)
// is "not known yet" - not met, not gone - and asked again at the next evaluation; memoized, one slow git on a loaded machine held a
// queued run until main next moved.
function landKey(repo, main, extra) {
  const d = gitDirs(repo);
  if (!d) return null;
  const m = refSha(d.common, `refs/heads/${main}`), o = refSha(d.common, `refs/remotes/origin/${main}`);
  return m === undefined || o === undefined ? null : { common: d.common, key: `${main} ${m} ${o} ${extra}` };
}
/** git -> ask(repo, main, extra, fn): fn's landing answer, remembered. A stand-in for git (tests) is asked every time */
export const landAsk = git => (git.real ? (repo, main, extra, fn) => {
  const known = () => { const f = git.failed, v = fn(); return v || git.failed === f ? v : undefined; }, k = landKey(repo, main, extra);   // undefined: not memoized
  return !!(k ? memo(k.common, `land ${k.key}`, known) : known());
} : (repo, main, extra, fn) => !!fn());
/** workOnMain, remembered */
export const landedTip = (repo, tip, main, { git }) => landAsk(git)(repo, main, `wom ${tip}`, () => workOnMain(repo, tip, main, { git }));

/**
 * DLV-MERGED-TRUTH: is the deliverable's own CHANGE on main, whatever happened to its commits? For a landing git's rules above cannot
 * see: a rebase that resolved a conflict (new patch-ids), a squash of a branch that later took more commits, a hand landing.
 * The change = the diff merge-base(main, tip)..tip. It is on main when, for every file it touched, main's file equals the tip's, or
 * (a text file) every line it added is on main at least as many times as it added it (blank lines aside; line ends ignored). A file
 * the branch deleted must be gone from main; a binary file must equal main's.
 * -> { on: true | false, why } | { on: null, why } (cannot tell: the tip is gone from the repo, or git diff failed)
 */
/** the content check's answer for a tip the repo does not have (also scanRepo present()'s gone tips: no git asked) */
export const goneTip = tip => ({ on: null, why: `the tip ${String(tip).slice(0, 9)} recorded at DONE is gone from the repo` });
export function contentOnMain(repo, tip, main = 'main', { git = makeGit(), maxFiles = 200 } = {}) {
  if (git(repo, ['cat-file', '-e', `${tip}^{commit}`], { allowFail: true }) === null) return goneTip(tip);
  const show = (rev, f) => git(repo, ['show', `${rev}:${f}`], { allowFail: true });
  const count = text => { const m = new Map(); for (const l of String(text).split('\n')) { const k = l.trimEnd(); if (k.trim()) m.set(k, (m.get(k) || 0) + 1); } return m; };
  let seen = false, failed = null;
  // a diff git could not give (timeout, maxBuffer) says nothing: it is never read as an empty change
  const diff = (base, args) => { const out = git(repo, ['diff', '--no-renames', ...args], { allowFail: true }); if (out === null) failed = `git diff failed (against ${base})`; return out === null ? null : out.split('\0').filter(Boolean); };
  for (const base of [main, `refs/remotes/origin/${main}`]) {
    const b = git(repo, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`], { allowFail: true })?.trim();
    const mb = b && git(repo, ['merge-base', b, tip], { allowFail: true })?.trim();
    if (!mb) continue;
    seen = true;
    const st = diff(base, ['--name-status', '-z', mb, tip]);
    if (!st) continue;
    const touched = new Map();
    for (let i = 0; i + 1 < st.length; i += 2) touched.set(st[i + 1], st[i][0]);
    if (!touched.size) return { on: true, why: 'the branch changes nothing against main' };
    const differ = diff(base, ['--name-only', '-z', b, tip, '--', ...touched.keys()]);
    if (!differ || differ.length > maxFiles) continue;
    const numstat = diff(base, ['--numstat', '-z', mb, tip]);
    if (!numstat) continue;
    const bin = new Set(numstat.filter(l => /^-\t-\t/.test(l)).map(l => l.slice(4)));
    const fileOn = f => {
      if (touched.get(f) === 'D' || bin.has(f)) return false;   // differs from main: the deletion / the binary is not there
      const onMain = show(b, f), atTip = show(tip, f);
      if (onMain === null || atTip === null) return false;
      const was = count(show(mb, f) ?? ''), now = count(atTip), have = count(onMain);
      for (const [l, n] of now) { const added = n - (was.get(l) || 0); if (added > 0 && (have.get(l) || 0) < added) return false; }
      return true;
    };
    if (differ.every(fileOn)) return { on: true, why: differ.length ? `every line it added is on ${base}` : `its files equal ${base}'s` };
  }
  if (failed) return { on: null, why: failed };
  return { on: false, why: seen ? 'its change is not on main' : 'it shares no history with main' };
}
