// META-GTP-MERGEQ (GT-PARITY-PLAN sec. 2.4; Bors / the GitHub merge queue; Gas Town refinery - cited, not ported): the merge
// queue of DONE-not-merged deliverables. Code only, no LLM: the tick runs it after the fill.
//  1. MR score (Gas Town internal/refinery/score.go:43-51, 81-87, with every row at the default priority P2): 1200
//     - min(retries*50, 300) + dlv_hours; retries = its resolve / fix rounds, dlv_hours = the DLV's age since DONE. lane-collide S1b (SPEC 4A.1, landing the holder early): + min(waiters*100, 300),
//     waiters = the queued runs a collision holds on the DLV's lane (<state>/collide-holds.json; derived each pass, so it ends with the wait).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fold, readEvents, recordsFile, noteRed } from './records.mjs';
import { idNum } from './nid.mjs';
import { deliverablesView, rehearsalWord, verdictHold, verdictRow, loadDeliverables, afterHold, droppedIn } from './deliverables.mjs';
import { fwd } from './dlvmerge.mjs';
import { spawn } from 'node:child_process';
import { makeGit, globToRe } from './dlvgit.mjs';
import { pathKey } from './config.mjs';
import { laneWriter } from './runs.mjs';
import { liveRuns } from './capacity.mjs';
import { readCollideHolds } from './runio.mjs';
import { acquireLock } from './wtlock.mjs';
import { killTree } from './killtree.mjs';
import { isMergeStage } from './usageguard.mjs';
import { renderBatchBrief, suiteMode, briefMarker } from './mergebrief.mjs';
import { spawnOutside } from './jobguard.mjs';
import { acquireGate } from './gatelock.mjs';
import { findingLine, storedCheck } from './slop/host.mjs';
import { doorCheck } from './slop/door.mjs';
import { rulesHash } from './slop/check.mjs';
import { projectSlop } from './slop/runend.mjs';
import { slopOn } from './policy.mjs';
import { inDir, gateText, subdirOf } from './monorepo.mjs';
import { lookInputs, dlvLookRow, rowLookHold } from './look.mjs';
import { landPass, laneHolds, heldWhy } from './landing.mjs';
import { mergeConfig } from './mergecfg.mjs';
import { noteMqWhy } from './mqwhy.mjs';
import { sizeOnly } from './gitfacts.mjs';
import { readJunit } from './junit.mjs';
import { appendCases, cacheDirOf } from './testcache.mjs';

const H = 3600e3;
const pad = (s, n) => String(s ?? '').padEnd(n);

/** the gate kind of a queue row: door (native: the install path, landed by the controller), batch (a FAST gate is declared: batched + bisected),
 *  stage (one MERGE stage per branch) */
export const gateKind = (row, cfg) => (row.native ? 'door' : cfg.gate?.fast ? 'batch' : 'stage');

/** Gas Town's MR score with our inputs (score.go:43-51); higher merges first */
export function mrScore({ retries = 0, dlvHours = 0, waiters = 0 } = {}) {
  return Math.round(1200 - Math.min(retries * 50, 300) + Math.min(waiters * 100, 300) + dlvHours);
}
// resolve / fix rounds of a deliverable since it was recorded: its resolve runs (brief <state>/resolve/DLV-n-*) + fix-stage runs of its lane
function retriesOf(runs, stateDir, row, since) {
  const pre = fwd(path.join(stateDir, 'resolve', row.id + '-')).toLowerCase();
  return runs.filter(r => r.kind === 'run' && r.state !== 'queued' && r.state !== 'withdrawn' && (fwd(r.data?.brief).toLowerCase().startsWith(pre)
    || (row.lane && r.data?.lane === row.lane && /^fix/i.test(r.data?.stage || '') && Date.parse(r.created) >= since))).length;
}

// lane-collide S1b: per holder lane, the queued runs a collision holds on it (an entry of a run no longer queued counts for nothing)
function waitersOf(stateDir, runs) {
  const queued = new Set(runs.filter(r => r.state === 'queued').map(r => r.id)), out = {};
  for (const [id, h] of Object.entries(readCollideHolds(stateDir))) if (queued.has(id)) for (const l of h.holders || []) out[l] = (out[l] || 0) + 1;
  return out;
}
/**
 * The queue: every DONE-not-merged deliverable that is open (not parked, superseded or dropped) and whose branch exists, in score order.
 * A row whose PR is open stays a row (landPass skips it: the owner merges it on GitHub); RM-b-69 S2: one whose PR was closed without a
 * merge is the owner's call (reopen, park or drop: the tick asks) - in held, never picked, updated or batched again. hand-landing H1b: so is
 * a row the controller refused at its done tip, and (policy.merge.review = controller) one it has not accepted there (deliverables.mjs verdictHold).
 * controller-window H1 (D8): so is a row whose tip still holds a dropped deliverable's done tip on its branch (droppedIn).
 * Returns { rows: [{ ...view row, score, dlv_hours, retries, gate, word (rehearsal) }], cfg,
 *   held: [{ id, branch, why, kind?, tip?, row? }] (META-CATCH S2: a look item's row without its picture proof or a newer pass verdict stays out;
 *   kind refused | review: the verdict's, dropped: droppedIn's, look: rowLookHold's - with its queue row, the one held row landPass opens a PR for; mqwhy.mjs) }
 */
export function mergeQueue({ stateDir, project = {}, now = Date.now(), git = makeGit(), view = null } = {}) {
  const cfg = mergeConfig(project), slop = slopOn(project.policy), hash = slop ? rulesHash(projectSlop({ projectDir: project.project_dir }).rules) : null;
  const v = view || deliverablesView({ stateDir, project, now, git });
  const runs = Object.values(fold(readEvents(recordsFile(stateDir, 'run'))).items);
  const dlvs = Object.values(fold(readEvents(recordsFile(stateDir, 'deliverable'))).items);
  const red = loadMq(stateDir).red || {};   // piece 3: a bisect culprit stays out (no update, no batch) until its tip changes
  const waitOn = waitersOf(stateDir, runs);
  const dropped = droppedIn(dlvs, cfg, git);
  const look = lookInputs(stateDir);
  const rows = [], held = [];
  for (const r of v.rows) {
    if (r.state !== 'done' || r.record_state !== 'open' || r.superseded || r.dropped || r.branch_exists === false) continue;
    if (r.pr?.state === 'closed') { held.push({ id: r.id, branch: r.branch, why: `PR #${r.pr.number ?? '?'} closed without a merge: the owner is asked${r.asked ? ` (asked ${r.asked})` : ''}` }); continue; }
    // hand-landing H1b: the controller's verdict at the done tip - a refused tip stays out with or without a lane hold (after a release, after
    // the hold ran out); with policy.merge.review = controller a tip with no accept waits. Its next DONE (a new tip) is judged again
    const vh = verdictHold(r, cfg.review) ?? afterHold(r);   // work-order W7: a row that lands after DONE work it conflicts with waits for it
    if (vh) { held.push({ id: r.id, branch: r.branch, tip: r.tip, kind: vh.kind, why: vh.why }); continue; }
    const dw = dropped(r);
    if (dw) { held.push({ id: r.id, branch: r.branch, tip: r.tip, kind: 'dropped', why: dw }); continue; }
    // META-CATCH S2: the entry check of a look item's row - a proven DONE (an image newer than its start) and a pass verdict newer than its work
    // commit (look-pr S3: past this queue's update merges of main that bring none of the lane's files). look-pr S1: held ONLY by it (the holds
    // above came first), the row still lands to its PR (mergeqPass: landPass), auto-merge held (openPrs). look-pr S6: the row is the record's
    // (dlvLookRow: every DONE run since its last merge, not the view's last one). A view row can have no record (an injected view, a record
    // file not written yet): it has no runs of its own, so a look item matches it by its id, lane and branch only
    const d = dlvs.find(x => x.id === r.id), tip = r.tip || r.done_tip;
    const lh = rowLookHold(d ? dlvLookRow(d, tip) : { ...r, runs: [], tip }, { ...look, git, repo: cfg.repo, main: `refs/remotes/${cfg.remote}/${cfg.main}` });
    const since = Date.parse(d?.created || r.done_utc);
    const dlv_hours = Math.max(0, (now - Date.parse(r.done_utc)) / H);
    const retries = retriesOf(runs, stateDir, r, since), waiters = (r.lane && waitOn[r.lane]) || 0;
    const row = { ...r, score: mrScore({ retries, dlvHours: dlv_hours, waiters }),
      dlv_hours: +dlv_hours.toFixed(1), retries, waiters, gate: gateKind(r, cfg), word: rehearsalWord(r) || '?',
      red: red[r.id] && (red[r.id] === r.tip || red[r.id] === r.done_tip) ? red[r.id] : null,
      slop: slop ? storedSlop(stateDir, r, hash, v.mains, git) : 0 };   // RM-44 D1: the stored check of its tip (null = unchecked; the pick checks it) - not while off (META-BETA-PREP)
    if (lh) held.push({ id: r.id, branch: r.branch, ...lh, row }); else rows.push(row);
  }
  rows.sort((a, b) => b.score - a.score || idNum(a.id) - idNum(b.id) || a.id.localeCompare(b.id));
  return { rows, cfg, held };
}

// The scan already proves the merge base for rows current with main. An unknown base is unchecked.
function storedSlop(stateDir, r, hash, mains, git) {
  const main = mains?.find(m => pathKey(m.repo) === pathKey(r.repo))?.sha;
  if (!main || !r.tip) return null;
  const base = r.behind === 0 ? main : git(r.repo, ['merge-base', r.tip, main], { allowFail: true })?.trim();
  const c = storedCheck(stateDir, { branch: r.branch, base, head: r.tip, hash });
  return c ? c.findings.filter(f => f.level === 'BLOCK' && !f.shadow).length : null;
}

/** one `norn mergeq` line: id, score, gate kind, rehearsal, behind, branch, what it delivers */
export function formatMq(r) {
  return [r.id, pad(r.score, 5), pad(r.gate, 5), pad(r.word, 18), pad(r.behind === null ? '' : `-${r.behind}`, 5),
    r.red ? 'RED' : '', r.slop === null ? 'SLOP ?' : r.slop ? `SLOP ${r.slop}` : '', pad(r.branch, 30), String(r.delivers || '').slice(0, 70)].filter(x => x !== '').join(' ').trimEnd();
}

// ---------- 2. auto-UPDATE (not rebase; GitHub merge queue "update branch" / Gas Town done_rebase.go:28-46 aborts on conflict) ----------
// the worktree that has a branch checked out: { path } | { inMain } | null (checked out nowhere)
export function branchWorktree(repo, branch, git = makeGit()) {
  const out = git(repo, ['worktree', 'list', '--porcelain'], { allowFail: true }) || '';
  let cur = null;
  for (const l of out.split(/\r?\n/)) {
    if (l.startsWith('worktree ')) cur = fwd(l.slice(9));
    else if (l === 'branch refs/heads/' + branch && cur) return pathKey(cur) === pathKey(repo) ? { inMain: true } : { path: cur };
  }
  return null;
}
// the commit of the first of these full ref names that exists: ONE for-each-ref for all of them (ENGINE-GIT, DEC-88; was a rev-parse
// each). for-each-ref patterns also match the refs below a name (refs/heads/a matches refs/heads/a/b): only exact names count.
const refsOf = (repo, names, git) => new Map((git(repo, ['for-each-ref', '--format=%(refname)%09%(objectname)', ...names], { allowFail: true }) || '')
  .split(/\r?\n/).filter(Boolean).map(l => l.split('\t')));
const first = (got, names) => { for (const n of names) if (got.get(n)) return got.get(n); return null; };
function firstRef(repo, names, git) { return first(refsOf(repo, names, git), names); }
// the main the update merges: the remote's (what GitHub has; a checkout's local main may be stale), else the local one (mergewt mainTip's rule)
export function mainShaOf(repo, { main = 'main', remote = 'origin', git = makeGit() } = {}) {
  return firstRef(repo, [`refs/remotes/${remote}/${main}`, `refs/heads/${main}`], git);
}
// a target branch's tip: the remote's (fresh after the scratch fetch; shared by every worktree of the repo), else the local one
export function intoSha(cfg, into, git = makeGit()) {
  return firstRef(cfg.repo, [`refs/remotes/${cfg.remote}/${into}`, `refs/heads/${into}`], git);
}
// the batch / update scratch worktree (detached), made on first use
export function ensureScratch(cfg, git = makeGit()) {
  if (!fs.existsSync(cfg.scratch)) git(cfg.repo, ['worktree', 'add', '--detach', cfg.scratch, mainShaOf(cfg.repo, { ...cfg, git })]);
  return cfg.scratch;
}

/**
 * Merge main into one queue row's branch and push it - never a rebase, never a force-push (owner rule). Only when the branch is
 * behind, its rehearsal is clean, its worktree is clean, at the pushed tip, and has no live writer lock (the update takes that
 * lock while it works, so no run starts under it). A branch checked out nowhere is updated in the scratch worktree.
 * A held lane (held(row) -> its hold: norn lane claim) is the holder's: no update.
 * A conflict (main moved under the rehearsal) = `git merge --abort` + the existing resolve path (norn deliverables resolve).
 * Returns { id, action: updated | skip | conflict | failed, why, sha? }.
 */
export function autoUpdate(row, { cfg, locksDir, git = makeGit(), acquire = acquireLock, staleMs, merging = () => null, held = () => null } = {}) {
  const R = cfg.remote, B = row.branch, res = (action, why, x = {}) => ({ id: row.id, branch: B, action, why, ...x });
  const m = merging(row);
  if (m) return res('skip', `lane ${row.lane ?? B} has a live MERGE run ${m}: no update under its tested merge (merge-land judges the branch as tested)`);
  const h = held(row);   // DEC-99: the holder gates and merges this branch; a merge of main pushed under it leaves its PR head off main
  if (h) return res('skip', `${heldWhy(h)}: no update`);
  if (row.red) return res('skip', `red in the merge queue at ${row.red.slice(0, 7)}: its fix stage merges main itself`);
  if (!row.behind) return res('skip', 'current with main');
  if (row.rehearsal && !row.rehearsal.clean) return res('skip', `${rehearsalWord(row)}: the resolve path (norn deliverables resolve ${row.id})`);
  if (!row.rehearsal) return res('skip', 'no merge rehearsal');
  // native code is door work (the controller lands it; resolveDeliverable's rule): no update of a native branch, nor one that would pull main's native
  // changes into a lane worktree (its built extension would no longer match its source)
  if (row.native) return res('skip', `native-touching (${row.native_files.join(', ')}): its update is door work (the controller lands it)`);
  if (cfg.native?.length) {
    const nre = cfg.native.map(globToRe), mainSha = mainShaOf(row.repo, { ...cfg, git });
    const nat = (git(row.repo, ['diff', '--name-only', `${row.tip}...${mainSha}`], { allowFail: true }) || '').split(/\r?\n/).filter(f => f && nre.some(re => re.test(f)));
    if (nat.length) return res('skip', `main brings native changes (${nat.slice(0, 3).join(', ')}${nat.length > 3 ? ', ...' : ''}): the update is door work (the controller lands it)`);
  }
  const where = branchWorktree(row.repo, B, git);
  if (where?.inMain) return res('skip', `checked out in the main checkout ${row.repo}`);
  const wt = where ? where.path : ensureScratch(cfg, git);
  let lock;
  try { lock = acquire(locksDir, wt, { run: 'mergeq', ...(staleMs ? { staleMs } : {}) }); } catch (e) { return res('skip', e.message); }
  try {
    const gw = (args, o) => git(wt, args, o);
    gw(['fetch', '--quiet', R]);
    // ENGINE-GIT (DEC-88): the pushed tip and main (mainShaOf's names: the remote main just fetched, else the local one) in one
    // for-each-ref. wt shares row.repo's refs when it is the branch's worktree or the scratch of the same repo; a scratch of another repo asks row.repo for main as before.
    const mainNames = [`refs/remotes/${R}/${cfg.main}`, `refs/heads/${cfg.main}`];
    const shared = !!where || pathKey(cfg.repo) === pathKey(row.repo);
    const at = refsOf(wt, [`refs/remotes/${R}/${B}`, ...(shared ? mainNames : [])], git);
    const remoteTip = at.get(`refs/remotes/${R}/${B}`) || '';
    if (!remoteTip) return res('skip', `${R}/${B} does not exist (not pushed)`);
    const mainSha = shared ? first(at, mainNames) : mainShaOf(row.repo, { ...cfg, git });
    if (where) {
      // one status for the changes (porcelain v2 entry lines, untracked off) and HEAD (its `# branch.oid` header)
      const st = (gw(['status', '--porcelain=v2', '--branch', '--untracked-files=no']) || '').split(/\r?\n/).filter(Boolean);
      const ent = st.filter(l => !l.startsWith('# ')), head = (st.find(l => l.startsWith('# branch.oid ')) || '').slice(13).trim();
      const so = sizeOnly(ent, args => gw(args, { allowFail: true }), { v2: true });   // no entry line: no git call
      if (so.size < ent.length) return res('skip', `worktree ${wt} has uncommitted changes`);
      // stat-dirty S3: every entry is size-only (its stored size stale, its content the index's): nothing to lose, but git's merge refuses
      // ("would be overwritten") when the other side changes such a file, and a refused merge below reads as a conflict. So go on only when
      // neither merge (the pushed tip's fast-forward, main's) changes one; a list that cannot be read keeps the skip. No index write here
      for (const [who, range] of so.size ? [...(head !== remoteTip ? [[`${R}/${B}`, ['HEAD', remoteTip]]] : []), [cfg.main, [`${remoteTip}...${mainSha}`]]] : []) {
        const out = gw(['diff', '--name-only', ...range], { allowFail: true });
        if (out == null) return res('skip', `worktree ${wt} has uncommitted changes`);
        const hit = out.split(/\r?\n/).find(p => so.has(p));
        if (hit) return res('skip', `worktree ${wt} holds ${hit} with a stale stored size and ${who} changes it: git add it there`);
      }
      if (head !== remoteTip) {
        if (gw(['merge-base', '--is-ancestor', head, remoteTip], { allowFail: true }) === null) return res('skip', `worktree ${wt} has commits not on ${R}/${B}`);
        gw(['merge', '--ff-only', '--quiet', remoteTip]);
      }
    } else gw(['checkout', '--quiet', '--detach', remoteTip]);
    const m = gw(['merge', '--no-ff', '--no-edit', '-m', `merge: ${cfg.main} into ${B} (mergeq update ${row.id})`, mainSha], { status: true });
    if (m.code !== 0) {
      gw(['merge', '--abort'], { allowFail: true });
      return res('conflict', `merging ${cfg.main} ${mainSha.slice(0, 7)} conflicts: aborted; the resolve path: norn deliverables resolve ${row.id}`);
    }
    const sha = gw(['rev-parse', 'HEAD']).trim();
    const p = gw(['push', '--quiet', R, `HEAD:refs/heads/${B}`], { status: true });   // a fast-forward push: never --force
    if (p.code !== 0) {
      if (where) gw(['reset', '--quiet', '--keep', remoteTip], { allowFail: true });   // our own unpushed merge commit only
      return res('failed', `push ${R} ${B} refused (exit ${p.code}): left at ${remoteTip.slice(0, 7)}`);
    }
    return res('updated', `merged ${cfg.main} ${mainSha.slice(0, 7)}, pushed ${sha.slice(0, 7)}`, { sha, main: mainSha, worktree: wt });
  } catch (e) {
    return res('failed', String(e.stderr || e.message).trim().split(/\r?\n/)[0]);
  } finally { lock.release(); }
}

/**
 * land-push: each queue row's reason it did not land this pass, for mqwhy.mjs (the deliverable's why_not, the Lanes row): the landing's
 * (land: landPass skips, by branch), else - a batch pass (picked: the batch's ids) - the pick's rule, else the update's conflict / failure
 * or its "not pushed"; a look item's hold (q.held) too. skips: pickBatch's reason for each row it left out. -> { branch: { tip, kind, why } | null
 * (judged: nothing holds it) }
 */
export function queueSkips(q, { updates = [], land = null, picked = null, skips = {} } = {}) {
  const out = {}, s7 = s => String(s || '').slice(0, 7);
  for (const h of q.held || []) out[h.branch] = { tip: h.tip ?? null, kind: h.kind ?? 'held', why: h.why };
  for (const r of q.rows) {
    const u = updates.find(x => x.id === r.id);
    const uw = ['conflict', 'failed'].includes(u?.action) ? { tip: r.tip, kind: u.action, why: `update: ${u.why}` }
      : u?.action === 'skip' && /not pushed/.test(u.why) ? { tip: r.tip, kind: 'unpushed', why: `not pushed at ${s7(r.tip)}: the tick's path to main pushes it` } : null;
    if (land) { if (r.branch in land) out[r.branch] = land[r.branch]; else if (uw) out[r.branch] = uw; continue; }
    if (!picked) continue;
    out[r.branch] = picked.includes(r.id) ? null : r.gate === 'door' ? { tip: r.tip, kind: 'door', why: 'native-touching: the controller lands it (door work)' }
      : r.red ? { tip: r.tip, kind: 'red', why: `red in the merge queue at ${s7(r.red)}: its fix stage merges main itself` }
      : r.word !== 'clean' ? { tip: r.tip, kind: 'conflict', why: `${r.word}: the resolve path (norn deliverables resolve ${r.id})` }
      : r.slop ? { tip: r.tip, kind: 'slop', why: `${r.slop} slop BLOCK finding(s) at ${s7(r.tip)}: fix or waive them` } : skips[r.id] ?? uw;
  }
  return out;
}

/** the live MERGE run testing a row's branch (its lane's, or one whose merge brief names the branch / lane), or null */
export function mergingRun(stateDir, row) {
  const here = path.resolve(stateDir), mark = r => { try { return briefMarker(fs.readFileSync(r.data.brief, 'utf8')); } catch { return null; } };
  return liveRuns(stateDir).find(r => r.state_dir === here && isMergeStage(r.data.stage)
    && ((row.lane && r.data.lane === row.lane) || (m => m && (m.branch === row.branch || (row.lane && m.lane === row.lane)))(mark(r))))?.id ?? null;
}
/** one update pass over the queue (score order): autoUpdate per row; the rows of a fresh view. Returns [{ id, branch, action, why }] */
export function updatePass({ stateDir, project = {}, locksDir, git = makeGit(), now = Date.now(), acquire } = {}) {
  const { rows, cfg } = mergeQueue({ stateDir, project, now, git }), hold = laneHolds(stateDir, now);
  return rows.map(r => autoUpdate(r, { cfg, locksDir: locksDir || path.join(path.dirname(path.resolve(stateDir)), 'locks'), git, ...(acquire ? { acquire } : {}), merging: row => mergingRun(stateDir, row), held: row => hold(row.lane) }));
}

// ---------- 3. batch + bisect (Bors; Gas Town batch.go:11-33 batch max, 202-210 + 485-490 retry once then bisect; engineer.go:74-86,
// 136-143 named gate cmd + timeout). Only where the project declares a FAST gate (merge.gate.fast): a native project's cargo / GPU / capture
// gates stay door work. State: <state>/mq/state.json { n, unpinned, red {DLV-n: sha}, batching {off, why, at} } + batch-<n>.json.
export const mqDir = stateDir => path.join(stateDir, 'mq');
const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJ = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(o, null, 1)); fs.renameSync(t, f); };
export const mqStateFile = stateDir => path.join(mqDir(stateDir), 'state.json');
export const loadMq = stateDir => ({ n: 0, unpinned: 0, red: {}, batching: { off: false }, ...readJ(mqStateFile(stateDir), {}) });
export const batchFile = (stateDir, n) => path.join(mqDir(stateDir), `batch-${n}.json`);
export const loadBatch = (stateDir, n) => readJ(batchFile(stateDir, n), null);
export const UNPIN_LIMIT = 2;   // the kill criterion: a red batch bisect cannot pin, twice in a row = the gate is not deterministic

/** run the gate cmd in cwd (shell; in cwd/<gate.dir> when the gate has a dir), its output to log; the env drops VIRTUAL_ENV and every META_* (a suite must not see live state), then adds gate.env.
 * heavy (default): a project gate takes the machine gate lock first (gatelock.mjs, in locksDir; fair-slots 5a) - its wait lines go to
 * the log, its children run under it (META_GATE_HELD); heavy false = a brief's own test command, no lock. state: the timeout kill's record. acquire: tests.
 * cases { dir (the machine's test cache), state (the project state dir | null), home (the checkout's project folder), run }: record the
 * pytest cases the gate runs in the case log (RM-b-20 S3, gateJunit). Without it the gate runs exactly as it always did. */
export async function runGate(gate, { cwd, log, state, heavy = true, locksDir, acquire = acquireGate, cases = null }) {
  cwd = inDir(cwd, gate.dir);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, '');
  const say = l => { try { fs.appendFileSync(log, `norn: ${l}\n`); } catch { /* log only */ } };
  // the child's env: the process env minus VIRTUAL_ENV and META_*, then gate.env; gateJunit decides on it (RM-b-76), the spawn gets it plus lock.env
  const base = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'VIRTUAL_ENV' && !k.startsWith('META_'))), ...(gate.env || {}) };
  const junit = cases ? gateJunit(gate, base.PYTEST_ADDOPTS, say) : null;   // pytest's variable (not a Norn switch), the one read of it
  const lock = heavy ? await acquire({ what: `gate ${gateText(gate)} in ${fwd(cwd)}`, ...(locksDir ? { locksDir } : {}), say }) : null;
  return new Promise(resolve => {
    const t0 = Date.now();
    const fd = fs.openSync(log, 'a');
    const env = { ...base, ...(junit ? { PYTEST_ADDOPTS: junit.addopts } : {}), ...lock?.env };
    let child, timedOut = false, done = false;
    const end = (code, extra = {}) => { if (done) return; done = true; clearTimeout(timer); lock?.release(); try { fs.closeSync(fd); } catch { /* already closed: resolve the gate's result all the same */ } junit?.harvest({ ...cases, cwd }); resolve({ ok: code === 0 && !timedOut, code, ms: Date.now() - t0, timedOut, log: fwd(log), ...extra }); };
    const timer = setTimeout(() => { timedOut = true; killTree(child?.pid, { state, killer: `merge gate pid ${process.pid}`, reason: `gate past ${gate.timeout_min ?? 30} min: ${gate.cmd} (log ${fwd(log)})` }); }, (gate.timeout_min ?? 30) * 60e3);
    try { child = spawn(gate.cmd, { cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', fd, fd], env }); }
    catch (e) { end(-1, { error: e.message }); return; }
    child.on('error', e => end(-1, { error: e.message }));
    child.on('exit', code => end(code ?? -1));
  });
}

// RM-b-20 S3: a gate that runs pytest leaves its per-case times in the machine's case log. pytest reads PYTEST_ADDOPTS (any interpreter,
// any wrapper), so runGate appends `--junitxml=<os temp>/norn-junit-*/junit.xml -o junit_family=xunit1` to it - never a repo file, never
// a rewritten command - and after exit reads the file (junit.mjs) into cases.jsonl (testcache.mjs appendCases), then removes the folder.
// A command that is not pytest writes no file: no row, no line. A junit option already there gets nothing (DEC-b-138, RM-b-76: pytest
// takes the last one, so Norn's would override the project's own, or an outer gate's; one line says which): on the gate command, or in
// `addopts`, the PYTEST_ADDOPTS the child gets (gate.env's, else the inherited one). Every step is caught: the gate's result is the same whatever the junit holds.
function gateJunit(gate, addopts, say) {
  const own = /--junit-?xml\b/;
  if (own.test(String(gate.cmd))) { say('the gate command passes its own --junitxml: Norn adds no junit of its own, so no pytest case times from this run'); return null; }
  if (own.test(addopts ?? '')) { say('the environment\'s PYTEST_ADDOPTS already holds a junit option, and it wins: Norn adds no junit of its own, so no pytest case times from this run'); return null; }
  let tmp;
  try { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'norn-junit-')); } catch (e) { say(`no temp folder for the pytest junit (${e.message}): no pytest case times from this run`); return null; }
  const file = fwd(path.join(tmp, 'junit.xml'));
  return { addopts: `${addopts ? `${addopts} ` : ''}--junitxml="${file}" -o junit_family=xunit1`, harvest({ dir, state, home, run = null, cwd }) {
    try {
      if (fs.existsSync(file)) {
        const rows = readJunit(fs.readFileSync(file, 'utf8'), { rebase: fwd(path.relative(path.resolve(home), path.resolve(cwd))) });
        if (rows.length) appendCases(dir, rows, { run, state: state ? path.basename(path.resolve(state)) : null });
        else say(`the pytest junit ${file} holds no case to record (every case skipped, or not junit xml): no pytest case times from this run`);
      }
    } catch (e) { say(`the pytest junit ${file} was not recorded: ${e.message}`); }
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* a temp folder: the OS cleans it */ }
  } };
}

// the candidates of the next batch: batch-gated, clean rehearsal, not red at this sha, one target (the top row's), up to batch_max.
// The sha merged = the pushed tip, or the tip recorded at DONE while the lane has a live writer (the staged rule of piece 0).
// RM-44 D1: the door - door(row, sha) -> its open BLOCK count (the stored check of that sha, or the check run now); a door that
// throws (no main, an unreadable sha) leaves the row out. Slop off (META-BETA-PREP): the caller passes () => 0.
// RM-44 A2: the default door checks with the project's rule set (projectDir: built-ins + P- rules + overrides) - the hash the run end
// stored and storedSlop / batchSlop read, so a clean run-end check is read, not re-run, and a P- BLOCK or an override holds the pick too.
// skips: filled with the reason of each batchable row left out (queueSkips: the Lanes "why not"); the row's own fields say the rest.
// held: lane -> its live hold (DEC-99: a held lane's row is the holder's to land, never batched; its MERGE would run on lane mq, past the hold).
export function pickBatch(rows, { cfg, mq, stateDir, locksDir, projectDir = null, writer = laneWriter, door = (r, sha) => doorCheck({ state: stateDir, repo: r.repo || cfg.repo, branch: r.branch, head: sha, main: cfg.main, remote: cfg.remote, projectDir, lane: r.lane }).open.length, skips = {}, held = laneHolds(stateDir) }) {
  const pick = [], s7 = s => String(s || '').slice(0, 7), skip = (r, kind, why) => { skips[r.id] = { tip: r.tip, kind, why }; };
  for (const r of rows) {
    if (r.gate !== 'batch' || r.word !== 'clean') continue;
    const h = held(r.lane);   // hand-landing H1b: the holder's accept at the done tip is its word to land it
    if (h && r.verdict?.ev !== 'accept') { skip(r, 'held', `${heldWhy(h)}: not batched`); continue; }
    if (pick.length >= cfg.batch_max) { skip(r, 'busy', `the batch is full (batch_max ${cfg.batch_max}): the next pass`); continue; }
    const live = writer({ state: stateDir, locksDir, lane: r.lane, worktree: null });
    const sha = live ? r.done_tip : r.tip;
    if (!sha) { skip(r, 'unpushed', live ? 'its lane has a live writer and no tip was recorded at DONE' : 'no pushed tip to merge'); continue; }
    if (mq.red[r.id] === sha) continue;
    let block;
    try { block = door(r, sha); } catch (e) { skip(r, 'slop', `the slop check of ${s7(sha)} failed: ${String(e.message).split(/\r?\n/)[0]}`); continue; }
    if (block) { skip(r, 'slop', `${block} slop BLOCK finding(s) at ${s7(sha)}: fix or waive them`); continue; }
    pick.push({ id: r.id, branch: r.branch, lane: r.lane, run: r.run ?? null, sha, staged: !!live });
  }
  return pick;
}

// MQ-STARVE (DEC-72 b): when main is red under the gate, the rows that fix it go first. The signal (the cheapest honest one): the base
// gate log's failing test files - ci-suite's `NEW RED: <file> :: <name>` lines - and a row fixes main when its diff from the base
// (`git diff --name-only <base>...<sha>`) touches one of those files.
const RED_LINE = /^NEW RED: (.+?) :: (.*)$/;
/** the failing tests a gate log names: [{ file, name }] ([] for no log / no ci-suite lines) */
export function gateReds(log) {
  let text = '';
  try { text = fs.readFileSync(log, 'utf8'); } catch { return []; }
  const out = [];
  for (const l of text.split(/\r?\n/)) { const m = RED_LINE.exec(l.trim()); if (m && !out.some(o => o.file === m[1] && o.name === m[2])) out.push({ file: fwd(m[1]), name: m[2] }); }
  return out;
}
/** main's reds of a main-red batch record: its main_reds, else read from its base gate log (records written before the field) */
export const mainRedsOf = rec => rec.main_reds || gateReds(rec.runs?.find(r => r.label === 'base')?.log);
/** the ids of the rows whose diff from `base` touches one of the files */
export function fixesMain(rows, { files, base, cfg, git = makeGit() }) {
  const want = new Set(files.map(fwd));
  if (!want.size) return [];
  return rows.filter(r => r.tip || r.done_tip).filter(r => {
    const d = git(cfg.repo, ['diff', '--name-only', `${base}...${r.tip || r.done_tip}`], { allowFail: true });
    return (d || '').split(/\r?\n/).some(f => want.has(fwd(f.trim())));
  }).map(r => r.id);
}

/**
 * Build mq/batch-<n> in the scratch worktree: the target's pushed tip + one `--no-ff` merge commit per member (a member that conflicts
 * with the ones before it is dropped from this batch). Returns { base, tip, members [{..., merge}], dropped [{id, why}] }.
 */
export function buildBatch(n, pick, { cfg, git = makeGit() }) {
  const wt = ensureScratch(cfg, git), gw = (a, o) => git(wt, a, o), into = cfg.main;
  gw(['fetch', '--quiet', cfg.remote], { allowFail: true });
  gw(['merge', '--abort'], { allowFail: true });
  const base = intoSha(cfg, into, git);
  gw(['checkout', '--quiet', '--force', '-B', `mq/batch-${n}`, base]);
  const members = [], dropped = [];
  for (const m of pick) {
    const r = gw(['merge', '--no-ff', '--no-edit', '-m', `merge: ${m.branch} (${m.lane ?? '-'}) [mq batch-${n}, ${m.id}]`, m.sha], { status: true });
    if (r.code !== 0) { gw(['merge', '--abort'], { allowFail: true }); dropped.push({ id: m.id, why: `conflicts with the batch members before it` }); continue; }
    members.push({ ...m, merge: gw(['rev-parse', 'HEAD']).trim() });
  }
  return { base, tip: members.length ? members[members.length - 1].merge : base, members, dropped, into };
}

/**
 * The gate on a red batch: Gas Town retries a red gate ONCE (never more); still red = bisect the batch's first-parent merge chain by
 * halves - prefix k = base + the first k members; prefix K is red, the base is taken green: ceil(log2 K) gate runs pin the first
 * member whose merge turns the gate red. When that is member 1 the base itself is probed once (a red main is nobody's branch).
 * gateAt(commit, label) -> Promise<{ ok, ... }>. Returns { status: green | flaky | pinned | main-red, runs, culprit?, green_prefix }.
 */
export async function gateBatch(b, gateAt) {
  const runs = [], at = async (k, label) => { const r = await gateAt(k === 0 ? b.base : b.members[k - 1].merge, label); runs.push({ prefix: k, label, ...r }); return r.ok; };
  const K = b.members.length;
  if (await at(K, 'batch')) return { status: 'green', runs, green_prefix: K };
  if (await at(K, 'retry')) return { status: 'flaky', runs, green_prefix: K };   // red then green on one tree: not deterministic
  let lo = 0, hi = K;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (await at(mid, 'bisect')) lo = mid; else hi = mid;
  }
  if (lo === 0 && !(await at(0, 'base'))) return { status: 'main-red', runs, green_prefix: 0 };
  return { status: 'pinned', runs, culprit: b.members[hi - 1], green_prefix: lo };
}

// the fix-stage ask of a pinned culprit: a ready brief + the `norn run` argv (the check-in dispatches it; DLV-R2's resolve pattern)
function fixAsk(stateDir, rec, res, { cfg, git }) {
  const c = res.culprit, sha7 = String(c.sha).slice(0, 7);
  const brief = fwd(path.join(mqDir(stateDir), `fix-${c.id}-${sha7}.md`)), notes = brief.replace(/\.md$/, '-NOTES.md');
  const wtPath = branchWorktree(cfg.repo, c.branch, git)?.path || null;
  const k = rec.members.findIndex(m => m.id === c.id) + 1;
  const logs = res.runs.filter(r => r.prefix === k || r.prefix === k - 1).map(r => `prefix ${r.prefix} ${r.ok ? 'green' : 'red'}: ${fwd(r.log)}`);
  fs.writeFileSync(brief, [
    `# task FIX ${c.id} - ${c.branch} turns the merge-queue gate red (mq batch-${rec.n} bisect)`, '',
    `The merge gate \`${gateText(cfg.gate)}\` is RED on ${rec.into} ${rec.base.slice(0, 7)} + ${rec.members.slice(0, k).map(m => m.branch).join(' + ')} and GREEN without ${c.branch}`,
    `(bisect over the batch's merge commits; logs: ${logs.join('; ')}).`,
    `Branch ${c.branch} at ${sha7}, lane ${c.lane ?? '-'}. YOUR worktree: ${wtPath || `a worktree with ${c.branch} checked out (none exists: \`git -C ${cfg.repo} worktree add <path> ${c.branch}\`)`} (one writer).`, '',
    'Do:',
    `1. \`git fetch ${cfg.remote}\`; bring the worktree to the pushed tip (\`git merge --ff-only ${cfg.remote}/${c.branch}\`), then \`git merge ${cfg.remote}/${rec.into}\` - a merge, never a rebase.`,
    `2. Run the gate \`${gateText(cfg.gate)}\` and reproduce the red; fix its CAUSE in the branch, red-first (never loosen a test, never a skip by name).`,
    `   ${k > 1 ? `The red may be an interaction with ${rec.members.slice(0, k - 1).map(m => m.branch).join(', ')} (merged before it in the batch): merge those too to reproduce.` : 'It is red on the target with this branch alone.'}`,
    `3. Commit, push \`${cfg.remote} ${c.branch}\` - no force-push. Do not merge to ${rec.into}; the merge queue re-batches the new tip.`,
    `NOTES ${notes}: the red, its cause, the fix, the gate result. End with \`norn done\` (or \`--outcome stopped --why "<why>"\` / \`--outcome handoff --handoff-file F\`).`, ''].join('\n'));
  return { id: c.id, branch: c.branch, sha: c.sha, brief, notes, worktree: wtPath,
    run: ['run', '--executor', 'claude', '--lane', c.lane || c.branch.split('/').pop(), '--stage', 'fix-mq', '--brief', brief, '--notes', notes, '--worktree', wtPath || '<the lane worktree>', '--queue'] };
}

// RM-44 D7: the batch's merged result checked against its base at the door - a cycle, an unused name or a second copy of a helper
// can exist only in the combination of clean branches. -> the open BLOCK findings (a waiver applied) of mq/batch-<n> at merge_tip
export function batchSlop(stateDir, rec, { repo, tool, projectDir = null } = {}) {
  return doorCheck({ state: stateDir, repo, branch: `mq/batch-${rec.n}`, head: rec.merge_tip, base: rec.base, projectDir, ...(tool ? { tool } : {}) }).open;
}

// DEC-99 + hand-landing H1b: a hold or refusal can arrive during ANY gate. Never grow the prefix again in this pass.
function allowedPrefix(stateDir, rec, limit, review) {
  const hold = laneHolds(stateDir), dl = loadDeliverables(stateDir);
  for (const [i, m] of rec.members.entries()) {
    const v = dl[m.id] && verdictRow(dl[m.id]), h = hold(m.lane);
    const why = verdictHold(v, review)?.why || (h && v?.verdict?.ev !== 'accept' ? heldWhy(h) : null);
    if (!why) continue;
    if (!rec.held?.some(x => x.id === m.id)) (rec.held ||= []).push({ id: m.id, lane: m.lane, why });
    limit = Math.min(limit, i);
  }
  return limit;
}

// Include gate.env in the identity without writing its values to the batch file.
const gateHash = gate => createHash('sha256').update(JSON.stringify(gate)).digest('hex');
// a green prefix of k members -> the ONE MERGE stage brief for main
function finish(stateDir, rec, k, proof, { cfg, project, git }) {
  rec.merge_members = rec.members.slice(0, k);
  rec.merge_tip = rec.merge_members[k - 1].merge;
  git(cfg.scratch, ['checkout', '--quiet', '--force', '-B', `mq/batch-${rec.n}`, rec.merge_tip]);   // the scratch stays on the merged tip
  const changed = (git(cfg.repo, ['diff', '--name-only', rec.base, rec.merge_tip], { allowFail: true }) || '').split(/\r?\n/).filter(Boolean);
  const uiRe = cfg.ui.map(globToRe);
  rec.ui = changed.some(f => uiRe.some(re => re.test(f)));
  const held = slopOn(project.policy) ? batchSlop(stateDir, rec, { repo: cfg.repo, projectDir: project.project_dir }) : [];
  if (held.length) { rec.status = 'slop'; rec.slop = held.map(findingLine); return; }   // no MERGE brief: the combination is held
  rec.notes = fwd(path.join(mqDir(stateDir), `batch-${rec.n}-MERGE-NOTES.md`));
  rec.brief = fwd(path.join(mqDir(stateDir), `batch-${rec.n}-MERGE-brief.md`));
  const text = renderBatchBrief(project, { n: rec.n, tip: rec.merge_tip, base: rec.base, gate: rec.gate, gate_log: proof?.log, retried: proof?.label === 'retry',
    scratch: cfg.scratch, notes: rec.notes, ui: rec.ui, members: rec.merge_members });
  fs.writeFileSync(rec.brief, text);
  rec.status = 'green';
  // GAP-6: the batch MERGE works in its own merge worktree (the brief's marker names it) and opens the PRs with norn merge-land
  rec.dispatch = ['run', '--lane', 'mq', '--stage', 'MERGE', '--brief', rec.brief, '--worktree', briefMarker(text).merge_wt, '--notes', rec.notes, '--executor', 'claude', '--queue'];
}

// META-SLOP-A (Fable: Norn's own mess is fixed in Norn): a batch that landed or was abandoned leaves no mq/batch-<n> behind
// (31 were left on 11-14). The scratch worktree is detached first: git refuses to delete a branch a worktree has checked out.
const BATCH_OVER = new Set(['merged', 'stale', 'red', 'main-red', 'empty', 'slop', 'held']);
function dropBatchBranch(stateDir, rec, { cfg, git }) {
  if (!BATCH_OVER.has(rec?.status) || rec.branch_deleted) return;
  git(cfg.scratch, ['checkout', '--quiet', '--force', '--detach'], { allowFail: true });
  if (git(cfg.repo, ['branch', '-D', `mq/batch-${rec.n}`], { allowFail: true }) === null) return;   // already gone or never built: retried next pass
  rec.branch_deleted = true;
  writeJ(batchFile(stateDir, rec.n), rec);
}

const WHY = {
  green: (rec) => `batch-${rec.n} GREEN (${rec.merge_members.length} branches, ${rec.gate_runs} gate run): ${rec.gate_skipped ? 'gate skipped; ' : ''}MERGE brief ${rec.brief}`,
  flaky: (rec, m) => `batch-${rec.n} red, then GREEN on its one retry: merged as green, counted unpinned (${m.unpinned} in a row); MERGE brief ${rec.brief}`,
  pinned: (rec) => `batch-${rec.n} RED: bisect pinned ${rec.culprit.id} in ${rec.bisect_runs} bisect run(s) (fix ask ${rec.culprit.fix}); ${rec.merge_members?.length ?? 0} branch(es) before it go on${rec.brief ? `: MERGE brief ${rec.brief}` : ''}`,
  'main-red': (rec) => `batch-${rec.n} RED and ${rec.into} ${rec.base.slice(0, 7)} itself is red under the gate: nothing pinned, nothing merged`,
};

/**
 * One merge-queue pass (the tick runs it after the fill; code only): auto-update every idle branch, then - where a FAST gate is
 * declared and batching is on - one batch at a time machine-wide (the scratch worktree's lock): build, gate, retry once,
 * bisect, write the batch MERGE brief / the culprit's fix ask, apply the kill criterion. Returns { updates, batch, fix, why }.
 * o: { stateDir, project, locksDir, git, now, acquire (runs.acquireLock), gateRunner (runGate), hbMs }
 */
export async function mergeqRun(o = {}) {
  const run = takeRunLock(o.stateDir);   // one pass per state dir (the tick may fire again while a gate runs)
  if (!run) { const l = mqRunning(o.stateDir); return { updates: [], batch: null, fix: null, why: `a mergeq pass is running (pid ${l?.pid ?? '?'})` }; }
  const hb = setInterval(run.refresh, o.hbMs ?? 30000);
  try {
    const r = await mergeqPass(o);
    try { fs.appendFileSync(path.join(mqDir(o.stateDir), 'run.log'), `${new Date().toISOString()} ${r.updates.filter(u => u.action !== 'skip').map(u => `${u.id} ${u.action}; `).join('')}${r.why}
`); } catch { /* log only */ }
    return r;
  } finally { clearInterval(hb); run.release(); }
}
async function mergeqPass({ stateDir, project = {}, locksDir, git = makeGit(), now = Date.now(), acquire = acquireLock, gateRunner = runGate, hbMs = 30000, cli = null, gh = null } = {}) {
  const skip = suiteMode(project) === 'skip';   // DIR-24: policy.merge.suite = skip -> no gate run (a bad value is refused here)
  locksDir ||= path.join(path.dirname(path.resolve(stateDir)), 'locks');
  // auto-update pushes main into idle lane branches: only where the project opted into the merge queue (deliverables / merge set)
  const out = { updates: project.deliverables || project.merge ? updatePass({ stateDir, project, locksDir, git, now, acquire }) : [], batch: null, fix: null, land: null, why: '' };
  const cfg = mergeConfig(project);
  if (!cfg.gate?.fast) {   // MERGE-FIRST (3): no batch - each stage-gated row lands by code (landing.mjs); a failure queues its MERGE
    const q = mergeQueue({ stateDir, project, now, git });
    // look-pr S1: a row held only by its look hold lands too - its PR's checks run while the controller looks; openPrs holds its auto-merge
    const land = await landPass({ stateDir, project, locksDir, rows: [...q.rows, ...q.held.filter(h => h.kind === 'look').map(h => h.row)], cfg, git, gateRunner, cli, gh, now, hbMs });
    noteMqWhy(stateDir, queueSkips(q, { updates: out.updates, land: land.skips }), { now });
    return { ...out, land, why: `no fast merge gate declared (merge.gate.fast): no batch; land: ${land.why}` };
  }
  const mq = loadMq(stateDir);
  if (mq.batching.off) return { ...out, why: `batching OFF since ${mq.batching.at}: ${mq.batching.why}` };
  const open = mq.n ? loadBatch(stateDir, mq.n) : null;
  if (open?.status === 'green') {   // one batch at a time: the last green batch waits for its MERGE stage
    const head = intoSha(cfg, open.into, git);
    if (head && git(cfg.repo, ['merge-base', '--is-ancestor', open.merge_tip, head], { allowFail: true }) !== null) open.status = 'merged';
    else if (head !== open.base) open.status = 'stale';
    else return { ...out, batch: open, why: `batch-${open.n} green: waiting for its MERGE stage (${open.brief})` };
    open[open.status + '_at'] = new Date(now).toISOString();
    writeJ(batchFile(stateDir, open.n), open);
  }
  let slock;
  try { slock = acquire(locksDir, cfg.scratch, { run: 'mergeq' }); } catch (e) { return { ...out, why: `no batch now: the scratch worktree: ${e.message}` }; }
  try {
    const hb = setInterval(() => { slock.refresh(); }, hbMs);
    try {
      const q = mergeQueue({ stateDir, project, now, git });
      let { rows } = q;
      // MQ-STARVE: the last batch found its target red at a base that is still the target's tip -> the rows that fix it go first
      const last = mq.n ? loadBatch(stateDir, mq.n) : null;
      dropBatchBranch(stateDir, last, { cfg, git });   // a green batch the MERGE stage landed (or main moved past it): its branch goes
      const redBase = last?.status === 'main-red' && intoSha(cfg, last.into, git) === last.base ? last : null;
      let fixers = [];
      if (redBase) {
        fixers = fixesMain(rows, { files: mainRedsOf(redBase).map(t => t.file), base: redBase.base, cfg, git });
        rows = [...rows.filter(r => fixers.includes(r.id)), ...rows.filter(r => !fixers.includes(r.id))];
      }
      const skips = {}, pick = pickBatch(rows, { cfg, mq, stateDir, locksDir, projectDir: project.project_dir, skips, held: laneHolds(stateDir, now), ...(slopOn(project.policy) ? {} : { door: () => 0 }) });
      noteMqWhy(stateDir, queueSkips(q, { updates: out.updates, picked: pick.map(p => p.id), skips }), { now });
      if (!pick.length) return { ...out, why: 'no batchable row (clean, fast-gated, slop-checked clean, not red at its sha)' };
      const key = ms => ms.map(m => `${m.id}@${m.sha}`).sort().join(' ');
      // D7: the same members on the same base whose merged result slop held: not rebuilt (nor re-gated) while the hold stands
      if (last?.status === 'slop' && key(pick) === key(last.members) && intoSha(cfg, last.into, git) === last.base && batchSlop(stateDir, last, { repo: cfg.repo, projectDir: project.project_dir }).length)
        return { ...out, why: `batch-${last.n}'s merged result is held by slop (${last.slop.length} BLOCK): not rebuilt - fix a member or waive each finding (norn rec add waiver)` };
      if (redBase && !pick.some(p => fixers.includes(p.id)) && key(pick) === key(redBase.members)) {
        const files = [...new Set(mainRedsOf(redBase).map(t => t.file))];
        return { ...out, why: `${redBase.into} ${redBase.base.slice(0, 7)} is red under the gate (batch-${redBase.n}: ${files.join(', ') || 'the base gate log names no failing test file'}) and no queued row's diff touches those files: batch-${redBase.n}'s members are not rebuilt at the same base - fix ${redBase.into} or queue the branch that does` };
      }
      const n = mq.n + 1;
      writeJ(mqStateFile(stateDir), { ...mq, n });
      const b = buildBatch(n, pick, { cfg, git });
      const rec = { n, branch: `mq/batch-${n}`, into: b.into, base: b.base, tip: b.tip, members: b.members, dropped: b.dropped, gate: gateText(cfg.gate),
        built: new Date(now).toISOString(), status: 'gating' };
      const fx = b.members.filter(m => fixers.includes(m.id)).map(m => m.id);
      if (fx.length) rec.fixes_main = fx;   // MQ-STARVE: put first because their diff touches main's failing test files
      writeJ(batchFile(stateDir, n), rec);
      if (!b.members.length) { rec.status = 'empty'; writeJ(batchFile(stateDir, n), rec); dropBatchBranch(stateDir, rec, { cfg, git }); return { ...out, batch: rec, why: `batch-${n}: every pick conflicts` }; }
      let k = 0;
      const gateAt = async (commit, label) => {
        git(cfg.scratch, ['checkout', '--quiet', '--force', '--detach', commit]);
        const gate_hash = gateHash(cfg.gate);
        const { ok, code, ms, timedOut, log } = await gateRunner(cfg.gate, { cwd: cfg.scratch, state: stateDir, log: path.join(mqDir(stateDir), `batch-${n}-gate-${++k}-${label}.log`), locksDir, cases: { dir: cacheDirOf(stateDir), state: stateDir, home: path.join(cfg.scratch, subdirOf(project)), run: `mq/batch-${n}` } });   // RM-b-20 S3: the full suite's pytest case times
        return { commit, gate_hash, ok, code, ms, timedOut, log };
      };
      // skip: the members merged clean (buildBatch drops a conflicting pick), so nothing runs; the MERGE stage keeps its smoke
      const res = skip ? { status: 'green', runs: [], green_prefix: b.members.length } : await gateBatch(b, gateAt);
      if (skip) rec.gate_skipped = 'policy merge.suite = skip';
      git(cfg.scratch, ['checkout', '--quiet', '--force', `mq/batch-${n}`]);
      rec.runs = res.runs;
      rec.result = skip ? 'skipped' : res.status;
      rec.bisect_runs = res.runs.filter(r => r.label === 'bisect').length;
      if (res.status === 'main-red') rec.main_reds = mainRedsOf(rec);   // MQ-STARVE: the next pick puts the rows that fix these first
      const m2 = loadMq(stateDir);
      if (res.status === 'flaky') m2.unpinned = (m2.unpinned || 0) + 1;
      else if (res.status !== 'main-red') m2.unpinned = 0;
      if (m2.unpinned >= UNPIN_LIMIT) {
        m2.batching = { off: true, at: new Date(now).toISOString(), why: `the gate is not deterministic: ${m2.unpinned} red batches in a row that bisect could not pin (red, then green on the one retry; last batch-${n}) - back on: norn mergeq --batching on` };
      }
      if (res.status === 'pinned') {
        m2.red = { ...m2.red, [res.culprit.id]: res.culprit.sha };
        out.fix = fixAsk(stateDir, rec, res, { cfg, git });
        rec.culprit = { id: res.culprit.id, branch: res.culprit.branch, sha: res.culprit.sha, run: res.culprit.run, fix: out.fix.brief };
        // DWARVES S2 R7: the pinned red is the culprit's run's (the batch file keeps it too: a record that fails loses only the run's count)
        if (rec.culprit.run) {
          try { noteRed(stateDir, rec.culprit.run, { dlv: rec.culprit.id, gate: rec.gate, sha: rec.culprit.sha }); } catch { /* the batch record holds the culprit */ }
        }
      }
      writeJ(mqStateFile(stateDir), m2);
      let prefix = allowedPrefix(stateDir, rec, res.green_prefix, cfg.review), proof;
      while (prefix && !skip) {
        const tip = b.members[prefix - 1].merge, hash = gateHash(cfg.gate);
        proof = rec.runs.findLast(r => r.ok && r.commit === tip && r.gate_hash === hash);
        if (proof) break;   // including a prefix already proved by the bisect
        const reduced = { prefix, label: 'prefix', ...await gateAt(tip, 'prefix') };
        rec.runs.push(reduced);
        if (!reduced.ok || reduced.gate_hash !== gateHash(cfg.gate)) {
          rec.status = rec.result = 'red';
          rec.why = `batch-${n} reduced prefix ${prefix} at ${tip.slice(0, 7)} did not pass the gate: nothing lands`;
          break;
        }
        prefix = allowedPrefix(stateDir, rec, prefix, cfg.review);
      }
      rec.gate_runs = rec.runs.length;
      if (!prefix) rec.status = res.status === 'main-red' ? 'main-red' : res.green_prefix > 0 ? 'held' : 'red';
      else if (rec.status !== 'red') finish(stateDir, rec, prefix, proof, { cfg, project, git });
      const slopHeld = rec.status === 'slop';
      rec.done_at = new Date().toISOString();   // the gate probe dates its facts by this
      writeJ(batchFile(stateDir, n), rec);
      dropBatchBranch(stateDir, rec, { cfg, git });   // red / main-red with no green prefix, or an integration push: over now
      const cut = rec.held && b.members.findIndex(m => rec.held.some(x => x.id === m.id));
      const heldNote = rec.held ? `; dropped before it lands: ${rec.held.map(x => `${x.id} (${x.why})`).join(', ')}${b.members.length - cut > rec.held.length ? ' and the member(s) after it (the next batch)' : ''}` : '';
      const why = (rec.why || (slopHeld ? `batch-${n} ${skip ? 'gate skipped' : 'gated green'}, its merged result HELD by slop: ${rec.slop.join('; ')}` : rec.status === 'held' ? `batch-${n} ${rec.result}, nothing lands` : WHY[res.status](rec, m2))) + heldNote;
      return { ...out, batch: rec, why: why + (m2.batching.off ? `; batching now OFF: ${m2.batching.why}` : '') };
    } finally { clearInterval(hb); }
  } finally { slock.release(); }
}

/** the kill switch: off (with why) / on (resets the unpinned count). Returns the mq state. */
export function setBatching(stateDir, on, why = '') {
  const m = loadMq(stateDir);
  m.batching = on ? { off: false } : { off: true, at: new Date().toISOString(), why: `by hand: ${why}` };
  if (on) m.unpinned = 0;
  writeJ(mqStateFile(stateDir), m);
  return m;
}
/** the merge queue's own state in words (for `norn mergeq` and the check-in): batching, the last batch, open fix asks */
export function mqSummary(stateDir) {
  const mq = loadMq(stateDir), batch = mq.n ? loadBatch(stateDir, mq.n) : null, lines = [];
  lines.push(mq.batching.off ? `batching OFF since ${mq.batching.at}: ${mq.batching.why}` : `batching on (unpinned in a row: ${mq.unpinned})`);
  if (batch) {
    const what = batch.status === 'green' ? `GREEN, waiting for its MERGE stage: norn ${batch.dispatch.join(' ')}` : batch.status;
    lines.push(`batch-${batch.n} -> ${batch.into}: ${what}${batch.culprit ? `; culprit ${batch.culprit.id} fix ask ${batch.culprit.fix}` : ''}`);
  }
  for (const [id, sha] of Object.entries(mq.red || {})) lines.push(`red: ${id} at ${String(sha).slice(0, 7)} (kept out of batches until its tip changes)`);
  return { mq, batch, lines };
}

// ---------- 5. the tick: `norn mergeq --run` right after the fill, detached (code only, no LLM); one pass per state dir at a time ----------
export const runLockFile = stateDir => path.join(mqDir(stateDir), 'run.lock');
export const RUN_STALE_MS = 10 * 60e3;   // the pass refreshes its lock every hbMs; a lock this old (or of a dead pid) is taken over
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** the live pass of this state dir: { pid, ts } | null */
export function mqRunning(stateDir, now = Date.now()) {
  const l = readJ(runLockFile(stateDir), null);
  return l && Number.isInteger(l.pid) && alive(l.pid) && now - Date.parse(l.ts) < RUN_STALE_MS ? l : null;
}
/** take the pass lock (wx; a stale / dead one is taken over) -> { refresh, release } | null (a live pass holds it) */
export function takeRunLock(stateDir) {
  const f = runLockFile(stateDir);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const body = () => JSON.stringify({ pid: process.pid, ts: new Date().toISOString() });
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(f, body(), { flag: 'wx' }); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (mqRunning(stateDir)) return null;
      try { fs.unlinkSync(f); } catch { /* another breaker */ }
      if (i === 1) return null;
    }
  }
  const mine = () => readJ(f, null)?.pid === process.pid;
  return { refresh: () => { if (mine()) fs.writeFileSync(f, body()); }, release: () => { if (mine()) { try { fs.unlinkSync(f); } catch { /* gone */ } } } };
}

/**
 * The tick's step (tick.mjs, right after the fill): start `norn mergeq --run` detached for every project (MERGE-FIRST: each lands its work), unless a
 * pass of this state dir is live. o: { metaCmd (engine/bin/norn.mjs), spawnFn (tests), leader (tick.mjs claimsPass: a synced home's merge
 * leader state; none = not synced, the queue runs) }. RM-46 S6a: only the merge leader runs the queue. Returns the tick-log words or null.
 */
export const mergeqOn = p => !!p?.file;
export function tickMergeq(p, state, { metaCmd, spawnFn, leader } = {}) {
  if (!mergeqOn(p)) return null;
  if (leader && !leader.leader) return `mergeq: refused - ${leader.why}`;
  const live = mqRunning(state);
  if (live) return `mergeq: pass pid ${live.pid} running`;
  const args = [metaCmd, 'mergeq', '--run', '--project', p.file, '--state', state];
  const r = spawnFn ? spawnFn(process.execPath, args) : spawnDetached(process.execPath, args, p.root);
  return `mergeq: started pid ${r?.pid ?? '?'}`;
}
export function spawnDetached(exe, args, cwd) {
  const away = process.env.META_JOB ? spawnOutside(exe, args, { cwd }) : null;   // from inside a reaped run's job: break away (runs.mjs)
  if (away) return away;
  const c = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: fs.existsSync(cwd || '') ? cwd : undefined });
  c.unref();
  return { pid: c.pid };
}

/** the check-in gate probe (tick.mjs gateProbes): a green batch waiting for its MERGE stage, a culprit's fix ask and batching
 *  turned OFF are MAJOR facts once the pass wrote them (dated by done_at / batching.at, so the gate's baseline lacks them) */
export function mqProbe(stateDir) {
  return ({ at }) => {
    const mq = loadMq(stateDir), b = mq.n ? loadBatch(stateDir, mq.n) : null, F = [];
    const by = t => t && Date.parse(t) <= at;
    if (b?.status === 'green' && by(b.done_at)) F.push(`mq:batch-${b.n}:green`);
    if (b?.culprit && by(b.done_at)) F.push(`mq:fix:${b.culprit.id}:${String(b.culprit.sha).slice(0, 7)}`);
    if (mq.batching.off && by(mq.batching.at)) F.push('mq:batching-off');
    return F;
  };
}
