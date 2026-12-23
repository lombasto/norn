// META-GTP-MERGEQ (GT-PARITY-PLAN sec. 2.4; Bors / the GitHub merge queue; Gas Town refinery - cited, not ported): the merge
// queue of DONE-not-merged deliverables. Code only, no LLM: the tick runs it after the fill.
//  1. MR score (Gas Town internal/refinery/score.go:43-51, 81-87, with every row at the default priority P2): 1200
//     - min(retries*50, 300) + dlv_hours; retries = its resolve / fix rounds, dlv_hours = the DLV's age since DONE. lane-collide S1b (SPEC 4A.1, landing the holder early): + min(waiters*100, 300),
//     waiters = the queued runs a collision holds on the DLV's lane (<state>/collide-holds.json; derived each pass, so it ends with the wait).
import fs from 'node:fs';
import path from 'node:path';
import { mkScratch } from './scratch.mjs';
import { fold, readEvents, recordsFile } from './records.mjs';
import { idNum } from './nid.mjs';
import { deliverablesView, rehearsalWord, verdictHold, afterHold, droppedIn } from './deliverables.mjs';
import { fwd } from './dlvmerge.mjs';
import { spawn } from 'node:child_process';
import { makeGit, globToRe, branchWorktree } from './dlvgit.mjs';
import { ensureMergeWorktree, refsOf, mainNames, firstOf, mainTip } from './mergewt.mjs';
import { pathKey } from './config.mjs';
import { liveIn } from './capacity.mjs';
import { readCollideHolds } from './runio.mjs';
import { acquireLock } from './wtlock.mjs';
import { killTree } from './killtree.mjs';
import { isMergeStage } from './usageguard.mjs';
import { suiteMode, briefMarker } from './mergebrief.mjs';
import { spawnOutside } from './jobguard.mjs';
import { acquireGate } from './gatelock.mjs';
import { storedCheck } from './slop/host.mjs';
import { rulesHash } from './slop/check.mjs';
import { projectSlop } from './slop/runend.mjs';
import { slopOn } from './policy.mjs';
import { inDir, gateText } from './monorepo.mjs';
import { lookInputs, dlvLookRow, rowLookHold } from './look.mjs';
import { landPass, laneHolds, heldWhy } from './landing.mjs';
import { mergeConfig } from './mergecfg.mjs';
import { noteMqWhy } from './mqwhy.mjs';
import { sizeOnly } from './gitfacts.mjs';
import { readJunit } from './junit.mjs';
import { appendCases } from './testcache.mjs';

const H = 3600e3;
const pad = (s, n) => String(s ?? '').padEnd(n);

/** the gate kind of a queue row: door (native: the install path, landed by the controller) | stage (landed by code: landing.mjs) */
export const gateKind = row => (row.native ? 'door' : 'stage');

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
 * merge is the owner's call (reopen, park or drop: the tick asks) - in held, never updated or landed again. hand-landing H1b: so is
 * a row with an outstanding refusal, and (policy.merge.review = controller) one not accepted at its DONE tip (deliverables.mjs verdictHold).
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
  const waitOn = waitersOf(stateDir, runs);
  const dropped = droppedIn(dlvs, cfg, git);
  const look = lookInputs(stateDir);
  const rows = [], held = [];
  for (const r of v.rows) {
    if (r.state !== 'done' || r.record_state !== 'open' || r.superseded || r.dropped || r.branch_exists === false) continue;
    if (r.pr?.state === 'closed') { held.push({ id: r.id, branch: r.branch, why: `PR #${r.pr.number ?? '?'} closed without a merge: the owner is asked${r.asked ? ` (asked ${r.asked})` : ''}` }); continue; }
    // Neither a lane release nor a new DONE lifts a refusal.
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
      dlv_hours: +dlv_hours.toFixed(1), retries, waiters, gate: gateKind(r), word: rehearsalWord(r) || '?',
      slop: slop ? storedSlop(stateDir, r, hash, v.mains, git) : 0 };   // RM-44 D1: the stored check of its tip (null = unchecked; the landing's door checks it) - not while off (META-BETA-PREP)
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
    r.slop === null ? 'SLOP ?' : r.slop ? `SLOP ${r.slop}` : '', pad(r.branch, 30), String(r.delivers || '').slice(0, 70)].filter(x => x !== '').join(' ').trimEnd();
}

// ---------- 2. auto-UPDATE (not rebase; GitHub merge queue "update branch" / Gas Town done_rebase.go:28-46 aborts on conflict) ----------
/** the scratch worktree (detached) a branch checked out nowhere is updated in: made on first use, and again once git has dropped its entry (Norn's own stood
 *  dead for a month: every git call in it failed). merge.scratch may be set by hand: a folder there that is no worktree is refused, never deleted */
export function ensureScratch(cfg, git = makeGit()) {
  const { repo, scratch: wt, main, remote } = cfg;
  if (fs.existsSync(wt) && fs.readdirSync(wt).length && !fs.lstatSync(path.join(wt, '.git'), { throwIfNoEntry: false })?.isFile()) throw new Error(`merge.scratch ${wt} is a folder with files and no worktree: move it, or set another path`);
  return ensureMergeWorktree({ repo, wt, main, remote, git }).wt;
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
  if (!row.behind) return res('skip', 'current with main');
  if (row.rehearsal && !row.rehearsal.clean) return res('skip', `${rehearsalWord(row)}: the resolve path (norn deliverables resolve ${row.id})`);
  if (!row.rehearsal) return res('skip', 'no merge rehearsal');
  // native code is door work (the controller lands it; resolveDeliverable's rule): no update of a native branch, nor one that would pull main's native
  // changes into a lane worktree (its built extension would no longer match its source)
  if (row.native) return res('skip', `native-touching (${row.native_files.join(', ')}): its update is door work (the controller lands it)`);
  if (cfg.native?.length) {
    const nre = cfg.native.map(globToRe), mainSha = mainTip(row.repo, { ...cfg, git });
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
    // ENGINE-GIT (DEC-88): the pushed tip and main (mergewt.mjs mainNames: the remote main just fetched, else the local one) in one
    // for-each-ref. wt shares row.repo's refs when it is the branch's worktree or the scratch of the same repo; a scratch of another repo asks row.repo for main as before.
    const mains = mainNames(cfg), shared = !!where || pathKey(cfg.repo) === pathKey(row.repo);
    const at = refsOf(wt, [`refs/remotes/${R}/${B}`, ...(shared ? mains : [])], git);
    const remoteTip = at.get(`refs/remotes/${R}/${B}`) || '';
    if (!remoteTip) return res('skip', `${R}/${B} does not exist (not pushed)`);
    const mainSha = shared ? firstOf(at, mains) : mainTip(row.repo, { ...cfg, git });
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
 * (land: landPass skips, by branch), else the update's conflict / failure or its "not pushed"; a look item's hold (q.held) too.
 * -> { branch: { tip, kind, why } | null (judged: nothing holds it) }
 */
export function queueSkips(q, { updates = [], land = {} } = {}) {
  const out = {}, s7 = s => String(s || '').slice(0, 7);
  for (const h of q.held || []) out[h.branch] = { tip: h.tip ?? null, kind: h.kind ?? 'held', why: h.why };
  for (const r of q.rows) {
    const u = updates.find(x => x.id === r.id);
    const uw = ['conflict', 'failed'].includes(u?.action) ? { tip: r.tip, kind: u.action, why: `update: ${u.why}` }
      : u?.action === 'skip' && /not pushed/.test(u.why) ? { tip: r.tip, kind: 'unpushed', why: `not pushed at ${s7(r.tip)}: the tick's path to main pushes it` } : null;
    if (r.branch in land) out[r.branch] = land[r.branch]; else if (uw) out[r.branch] = uw;
  }
  return out;
}

/** the live MERGE run testing a row's branch (its lane's, or one whose merge brief names the branch / lane), or null */
export function mergingRun(stateDir, row) {
  const mark = r => { try { return briefMarker(fs.readFileSync(r.data.brief, 'utf8')); } catch { return null; /* its brief is gone: the lane alone tells */ } };
  return liveIn(stateDir).find(r => isMergeStage(r.data.stage)
    && ((row.lane && r.data.lane === row.lane) || (m => m && (m.branch === row.branch || (row.lane && m.lane === row.lane)))(mark(r))))?.id ?? null;
}
/** one update pass over the queue (score order): autoUpdate per row; the rows of a fresh view. Returns [{ id, branch, action, why }] */
export function updatePass({ stateDir, project = {}, locksDir, git = makeGit(), now = Date.now(), acquire } = {}) {
  const { rows, cfg } = mergeQueue({ stateDir, project, now, git }), hold = laneHolds(stateDir, now);
  return rows.map(r => autoUpdate(r, { cfg, locksDir: locksDir || path.join(path.dirname(path.resolve(stateDir)), 'locks'), git, ...(acquire ? { acquire } : {}), merging: row => mergingRun(stateDir, row), held: row => hold(row.lane) }));
}

// ---------- 3. the gate runner (the landing's check, the Done check's jobs) and one pass of the queue ----------
const mqDir = stateDir => path.join(stateDir, 'mq');
const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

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
// any wrapper), so runGate appends `--junitxml=<temp>/norn/junit--*/junit.xml -o junit_family=xunit1` to it - never a repo file, never
// a rewritten command - and after exit reads the file (junit.mjs) into cases.jsonl (testcache.mjs appendCases), then removes the folder.
// A command that is not pytest writes no file: no row, no line. A junit option already there gets nothing (DEC-b-138, RM-b-76: pytest
// takes the last one, so Norn's would override the project's own, or an outer gate's; one line says which): on the gate command, or in
// `addopts`, the PYTEST_ADDOPTS the child gets (gate.env's, else the inherited one). Every step is caught: the gate's result is the same whatever the junit holds.
function gateJunit(gate, addopts, say) {
  const own = /--junit-?xml\b/;
  if (own.test(String(gate.cmd))) { say('the gate command passes its own --junitxml: Norn adds no junit of its own, so no pytest case times from this run'); return null; }
  if (own.test(addopts ?? '')) { say('the environment\'s PYTEST_ADDOPTS already holds a junit option, and it wins: Norn adds no junit of its own, so no pytest case times from this run'); return null; }
  let tmp;
  try { tmp = mkScratch('junit-'); } catch (e) { say(`no temp folder for the pytest junit (${e.message}): no pytest case times from this run`); return null; }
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

/**
 * One merge-queue pass (the tick runs it after the fill; code only): merge main into every idle branch behind it, then land by code (landing.mjs:
 * its pull request; a failure queues its MERGE run). Returns { updates, land (landPass: { landed, fallback, why, skips }) | null, why }.
 * o: { stateDir, project, locksDir, git, now, acquire (runs.acquireLock), gateRunner (runGate), cli, gh, hbMs }
 */
export async function mergeqRun(o = {}) {
  const run = takeRunLock(o.stateDir);   // one pass per state dir (the tick may fire again while a gate runs)
  if (!run) { const l = mqRunning(o.stateDir); return { updates: [], land: null, why: `a mergeq pass is running (pid ${l?.pid ?? '?'})` }; }
  const hb = setInterval(run.refresh, o.hbMs ?? 30000);
  try {
    const r = await mergeqPass(o);
    try { fs.appendFileSync(path.join(mqDir(o.stateDir), 'run.log'), `${new Date().toISOString()} ${r.updates.filter(u => u.action !== 'skip').map(u => `${u.id} ${u.action}; `).join('')}${r.why}
`); } catch { /* log only */ }
    return r;
  } finally { clearInterval(hb); run.release(); }
}
async function mergeqPass({ stateDir, project = {}, locksDir, git = makeGit(), now = Date.now(), acquire = acquireLock, gateRunner = runGate, hbMs = 30000, cli = null, gh = null } = {}) {
  suiteMode(project);   // DIR-24: a bad policy.merge.suite is refused here, before a branch moves (landing.mjs landGate reads it)
  locksDir ||= path.join(path.dirname(path.resolve(stateDir)), 'locks');
  // auto-update pushes main into idle lane branches: only where the project opted into the merge queue (deliverables / merge set)
  const updates = project.deliverables || project.merge ? updatePass({ stateDir, project, locksDir, git, now, acquire }) : [];
  const q = mergeQueue({ stateDir, project, now, git });
  // MERGE-FIRST (3): each stage-gated row lands by code. look-pr S1: a row held only by its look hold lands too - its PR's checks run while the
  // controller looks; openPrs holds its auto-merge
  const land = await landPass({ stateDir, project, locksDir, rows: [...q.rows, ...q.held.filter(h => h.kind === 'look').map(h => h.row)], cfg: q.cfg, git, gateRunner, cli, gh, now, hbMs });
  noteMqWhy(stateDir, queueSkips(q, { updates, land: land.skips }), { now });
  return { updates, land, why: `land: ${land.why}` };
}

// ---------- 4. the tick: `norn mergeq --run` right after the fill, detached (code only, no LLM); one pass per state dir at a time ----------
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
