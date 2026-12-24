// MERGE-FIRST (3): mechanical landing - a DONE deliverable lands with no LLM. The merge queue pass (mergeq.mjs) takes the top
// stage-gated row whose branch is pushed and idle, merges its tip into main in its own merge worktree
// (mergewt.mjs, under a merge slot like a MERGE run), runs the quick check there (quick-check.mjs: syntax + the changed
// test files; never the full suite) and opens the lane branch's PR with merge-land's openProjectPrs (it records the PR and runs the
// slop door). Only a failed one asks for a run (askRun): a conflict for the branch's resolve run, a red check or a refused PR (a slop block) for
// an LLM MERGE - the staged merge brief with the failure attached. One check per pass; <state>/mq/land/<DLV>.json remembers the tip tried, so a failed tip is never retried, a new tip is
// (an ask for its run that was refused, but not for good, is made again).
import fs from 'node:fs';
import path from 'node:path';
import { fold, readEvents, recordsFile, record, loadShared, holdOf, holdWho, hhmm, laneId, noteRed } from './records.mjs';
import { makeGit } from './dlvgit.mjs';
import { laneWriter, permanent } from './runs.mjs';
import { acquireLock } from './wtlock.mjs';
import { isLandingStage } from './usageguard.mjs';
import { mergeWtPath, slotKey, mergeParallel, ensureMergeWorktree, removeWorktreeDir } from './mergewt.mjs';
import { renderMergeBrief, suiteMode } from './mergebrief.mjs';
import { openProjectPrs, fwd, s7 } from './mergeland.mjs';
import { checkinPolicy, isMergeRun, dispatchRun } from './checkins.mjs';
import { isWork } from './gate.mjs';
import { landableRun } from './deliverables.mjs';
import { triedMerges } from './dlvwhy.mjs';
import { RESULT_OUTCOMES } from './result.mjs';
import { gateText, subdirOf } from './monorepo.mjs';
import { fileURLToPath } from 'node:url';
import { landedMerge } from './intents.mjs';
import { LIVE } from './runchain.mjs';

// Sappers DEC-99 (fault 5): a held lane (norn lane claim; the chat's MCP acts) is the controller's to gate and land - the merge queue
// neither updates nor lands its branch. laneHolds(stateDir, now) -> lane name -> its live hold | null (the lane records of every home)
export function laneHolds(stateDir, now = Date.now()) {
  if (!stateDir) return () => null;
  let items = {};
  try { items = loadShared(stateDir, 'lane').items; } catch { /* no lane records yet */ }
  return lane => (lane ? holdOf(items[laneId(lane, stateDir)], now) : null);
}
export const heldWhy = h => `lane ${h.lane} is held by ${holdWho(h)} until ${hhmm(h.until)} (it gates and lands it)`;

export const landDir = stateDir => path.join(stateDir, 'mq', 'land');
const landFile = (stateDir, id) => path.join(landDir(stateDir), `${id}.json`);
export const loadLand = (stateDir, id) => { try { return JSON.parse(fs.readFileSync(landFile(stateDir, id), 'utf8')); } catch { return null; } };
// a conflict is kept when a later tip is saved (lane-collide S3: the outcome asks whether the landing took the conflict path, not how the last try went)
const saveLand = (stateDir, id, o) => {
  const was = loadLand(stateDir, id), conflicts = [...(was?.conflicts || []), ...(was?.status === 'conflict' && was.tip !== o.tip ? [{ tip: was.tip, at: was.at, queued: was.queued ?? null }] : [])];
  fs.mkdirSync(landDir(stateDir), { recursive: true }); fs.writeFileSync(landFile(stateDir, id), JSON.stringify({ ...o, ...(conflicts.length ? { conflicts } : {}) }, null, 1));
};
/** lane-collide S3 (SPEC 4A.6 merge, resolve_runs): how a deliverable's landing went -> { merge, queued }. merge: conflict (a mechanical try met
 *  one, or git shows a resolved conflict in its landing: intents landedMerge) | clean (it merged with no conflict; or a mechanical try merged
 *  cleanly before a red check / a refused PR) | unknown (it merged, git cannot tell how) | none (never landed nor tried). queued: the MERGE /
 *  resolve runs its conflicts queued, and the lane's landing runs between the deliverable's creation and its merge */
export function landOutcome(stateDir, id) {
  const l = id ? loadLand(stateDir, id) : null, cs = [...(l?.conflicts || []), ...(l?.status === 'conflict' ? [l] : [])];
  const x = id ? fold(readEvents(recordsFile(stateDir, 'deliverable'))).items[id] : null, m = (x?.history || []).filter(h => h.ev === 'merged').at(-1);
  const g = m ? landedMerge(x.data?.repo, { tip: m.data?.tip ?? x.data?.tip, merge_commit: m.data?.merge_commit }).merge : null;
  const merge = cs.length || g === 'conflict' ? 'conflict' : l || g === 'clean' ? 'clean' : m ? 'unknown' : 'none';
  const t0 = Date.parse(x?.history?.[0]?.ts ?? ''), t1 = m ? Date.parse(m.ts) : Infinity;
  const lands = x ? Object.values(fold(readEvents(recordsFile(stateDir, 'run'))).items).filter(r => r.kind === 'run' && r.data?.lane === x.data?.lane && isLandingStage(r.data?.stage)
    && Date.parse(r.created) >= t0 && Date.parse(r.created) <= t1).map(r => r.id) : [];
  return { merge, queued: [...new Set([...cs.map(c => c.queued).filter(Boolean), ...lands])] };
}
// a failed landing's status (<state>/mq/land/<DLV>.json) in the words and the kind of its skip (mqwhy.mjs)
const LAND_WORDS = { conflict: 'merge conflict', red: 'quick check red', slop: 'slop BLOCK', pr: 'PR refused', 'no-check': 'no check' };
const LAND_KIND = { conflict: 'conflict', red: 'gate', slop: 'slop', pr: 'failed', 'no-check': 'no-check' };
export const NO_CHECK = 'no check exists for this repo: the controller lands it';
export const QUICK_CHECK = fwd(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'quick-check.mjs'));
const QUICK_MIN = 30;

/**
 * The gate a mechanical landing runs in the merge worktree: { cmd, timeout_min } | { skip: why }. Owner ruling 2026-11-19 (MAIL-50):
 * a quick check, never the full suite - quick-check.mjs: the syntax of the files changed since base and their own test files, one at
 * a time. A pytest merge gate (solve-shack) lends its python: the changed .py compile and their test_*.py run in the project's
 * folder. The full suite runs in CI and on main after the backlog lands. policy.merge.suite = skip -> no check at all.
 * Sappers fault 7: a quick check that counts 0 checks (a Rust repo) is no check, never green - the project's declared merge.gate.cmd
 * (`declared`) runs then; with none the row is left to the controller (no-check).
 */
export function landGate(project, { base, cfg }) {
  if (suiteMode(project) === 'skip') return { skip: 'policy merge.suite = skip: a clean merge runs no check' };
  const py = (String(cfg.gate?.cmd || '').match(/^\s*("[^"]+"|\S+)\s+-m\s+pytest\b/) || [])[1]?.replace(/^"|"$/g, '');
  const dir = cfg.gate?.dir ?? subdirOf(project) ?? '';
  const declared = cfg.gate?.cmd ? { cmd: cfg.gate.cmd, ...(cfg.gate.dir ? { dir: cfg.gate.dir } : {}), ...(cfg.gate.env ? { env: cfg.gate.env } : {}), timeout_min: cfg.gate.timeout_min ?? QUICK_MIN } : null;
  return { cmd: `node "${QUICK_CHECK}" --base ${base}${py ? ` --python "${fwd(py)}"` : ''}${py && dir ? ` --dir "${dir}"` : ''}`, timeout_min: QUICK_MIN, declared };
}

// the MERGE brief of a failed landing: the staged merge of the tip, with what failed put before the meta-merge marker
export function fallbackBrief(project, { row, run, failure }) {
  const notesDir = run?.data?.notes ? path.dirname(run.data.notes) : path.join(project.briefs_dir || project.root || '.', row.lane);
  const text = renderMergeBrief(project, { lane: row.lane, branch: row.branch, worktree: run?.data?.worktree || undefined, notes: fwd(path.join(notesDir, 'MERGE-NOTES.md')), sha: row.tip });
  const block = `\n## Mechanical landing failed (norn mergeq, ${row.id} at ${s7(row.tip)})\n${failure.what}: ${failure.why}${failure.log ? `\nGate log: ${fwd(failure.log)}` : ''}\n`
    + 'Fix that first: it is why this merge needs you. The rest of the steps are unchanged.\n';
  const i = text.lastIndexOf('\n<!-- meta-merge ');
  return text.slice(0, i) + block + text.slice(i);
}

/**
 * One landing step of the mergeq pass. o: { stateDir, project, locksDir, rows (mergeQueue rows), cfg, git, gateRunner (runGate),
 * cli (args -> { code, stdout, out }: the norn CLI, for the run a failed landing asks for and the notice), gh (merge-land's; tests fake it), now, hbMs }.
 * Returns { landed: [DLV], fallback: [{ id, kind, queued }], why }.
 */
export async function landPass(o) {
  const { stateDir, project, locksDir, rows, cfg, git = makeGit(), gateRunner, cli, gh, now = Date.now() } = o, hold = laneHolds(stateDir, now);
  // skips: { branch: { tip, kind, why } | null } - each row's reason it did not land this pass, for mqwhy.mjs (the Lanes row, the deliverable)
  const out = { landed: [], fallback: [], why: '', skips: {} }, said = [];
  const skip = (r, kind, why) => { out.skips[r.branch] = { tip: r.tip, kind, why }; said.push(`${r.id}: ${why}`); };
  const runs = Object.values(fold(readEvents(recordsFile(stateDir, 'run'))).items).filter(r => r.kind === 'run');
  let decs = null;   // the decision records, read once and only when a row asks landableRun (a ruling counting a stopped run done)
  const decisions = () => (decs ??= Object.values(loadShared(stateDir, 'decision').items).filter(d => d.kind === 'decision'));
  const landing = lane => runs.filter(r => r.data?.lane === lane && isLandingStage(r.data?.stage) && LIVE.includes(r.state));
  git(cfg.repo, ['fetch', '--quiet', '--prune', cfg.remote], { allowFail: true });
  for (const r of rows) {
    if (r.pr || r.branch_exists === false || !r.lane || !r.tip) continue;
    const h = hold(r.lane);   // hand-landing H1b: the holder's accept at the done tip is its word to land it; the hold keeps the check-ins off
    if (h && r.verdict?.ev !== 'accept') { skip(r, 'held', `${heldWhy(h)}: not landed (norn deliverables accept ${r.id} --tip <sha> lands it)`); continue; }
    if (r.gate === 'door') { out.skips[r.branch] = { tip: r.tip, kind: 'door', why: `native-touching (${(r.native_files || []).join(', ')}): the controller lands it (door work)` }; continue; }
    // MAIL-a-357 fault 7: the tip lands only as the work of a DONE run - its own commits, a close-out started at them, or a ruling counting them done (deliverables.mjs landableRun); a lane with no ended run on record (a row no run made) has no run to ask, and a resolve run that left no commit is none
    const laneRuns = runs.filter(x => x.data?.lane === r.lane && isWork(x.data) && !isMergeRun(x.data)), made = laneRuns.some(x => x.end?.head && !(isLandingStage(x.data.stage) && x.end.head === x.data.base));
    const landable = made ? landableRun(laneRuns, decisions()) : null;
    if (landable?.why) { skip(r, 'not-done', `not landed: ${landable.why}`); continue; }
    const last = loadLand(stateDir, r.id), same = last?.tip === r.tip;
    const lr = landing(r.lane);
    if (same && !(last.due && !lr.length)) {   // tried at this tip: the run it asked for (or a no-gate note) is the answer until the tip moves; only an ask that is due goes on, and is made again below
      const next = lr.find(x => x.state === 'running') ?? lr[0] ?? triedMerges(runs.filter(x => x.data?.lane === r.lane), r.done_utc)[0];
      if (last.status !== 'landed') out.skips[r.branch] = failSkip(r, last.status, last.why, next ? runWords(next) : last.words ?? NO_RUN);
      continue;
    }
    if (git(cfg.repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${cfg.remote}/${r.branch}`], { allowFail: true })?.trim() !== r.tip) { skip(r, 'unpushed', `not pushed at ${s7(r.tip)}: the tick's path to main pushes it`); continue; }
    const live = laneWriter({ state: stateDir, locksDir, lane: r.lane, worktree: null });
    if (live) { skip(r, 'busy', live); continue; }
    if (lr.some(x => x.state !== 'queued')) { skip(r, 'busy', `landing run ${lr.find(x => x.state !== 'queued').id} is live`); continue; }
    const base = git(cfg.repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${cfg.remote}/${cfg.main}^{commit}`], { allowFail: true })?.trim()
      || git(cfg.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${cfg.main}^{commit}`], { allowFail: true })?.trim();
    if (!base) { skip(r, 'failed', `no ${cfg.remote}/${cfg.main} nor ${cfg.main} to land on`); continue; }
    const gate = landGate(project, { base, cfg });
    if (r.word !== 'clean' && lr.length) { skip(r, 'conflict', `${r.word}: its queued ${lr[0].id} lands it`); continue; }
    // the run a failed landing needs is asked for once landOne has let its merge worktree and its slot go: `norn run --queue` starts a run at once when a slot is free, and a MERGE takes
    // both itself. Under the landing's own locks it was refused ("worktree ... is held by mergeq land DLV-n"), 26 times from 20 November to 21 December, and the work waited for somebody
    // to see it, once for 11 hours
    const o1 = { ...o, row: r, gate, base, queuedMerges: lr, runs, held: h, git, gateRunner, cli, gh, now }, tried = same ? { failed: { ...last, kind: last.status } } : await landOne(o1);
    const res = tried.failed ? askRun(o1, tried.failed, !!tried.gated) : tried;
    if (res.landed) out.landed.push(r.id);
    if (res.fallback) out.fallback.push(res.fallback);
    out.skips[r.branch] = res.landed ? null : res.skip ? { tip: r.tip, ...res.skip } : null;
    said.push(res.why);
    if (res.gated) break;   // one gate per pass
  }
  out.why = said.length ? said.join('; ') : 'nothing to land';
  return out;
}

// the run a failed landing waits for, or the one that could not bring it in, in the words of its skip
const runWords = r => `its ${r.data.stage} ${r.id} ${LIVE.includes(r.state) ? `is ${r.state}` : `ended ${r.end?.outcome ?? r.state}`}`, NO_RUN = 'no run is queued for it';
const failSkip = (r, status, why, words) => ({ tip: r.tip, kind: LAND_KIND[status] ?? status, why: `${LAND_WORDS[status] ?? status} at ${s7(r.tip)}: ${why}; ${words}` });
// one deliverable's landing by code -> { landed, gated, skip, why }, or { failed: { kind, what, why, log }, gated }
async function landOne({ stateDir, project, locksDir, cfg, row: r, gate, base, queuedMerges, git, gateRunner, cli, gh, now, hbMs = 30000 }) {
  const ts = new Date(now).toISOString(), tag = `mergeq land ${r.id}`;
  let slot = null;
  for (let i = 0; i < mergeParallel(project) && !slot; i++) { try { slot = acquireLock(locksDir, slotKey(cfg.repo, i), { run: tag }); } catch { /* slot busy */ } }
  if (!slot) return { why: `${r.id}: the ${mergeParallel(project)} merge slot(s) are busy`, skip: { kind: 'busy', why: `the ${mergeParallel(project)} merge slot(s) are busy` } };
  const wt = mergeWtPath(stateDir, r.lane, r.tip);
  let wlock = null;
  const hb = setInterval(() => { slot.refresh(); wlock?.refresh(); }, hbMs);   // a gate may run an hour: both locks stay fresh
  try {
    try { wlock = acquireLock(locksDir, wt, { run: tag }); } catch (e) { return { why: `${r.id}: merge worktree ${fwd(wt)}: ${e.message}`, skip: { kind: 'busy', why: `merge worktree ${fwd(wt)}: ${e.message}` } }; }
    // the queued landing run of the lane would merge the same work: withdrawn (a failure below asks for a run again, with the failure)
    for (const q of queuedMerges.filter(x => x.state === 'queued')) { try { record(stateDir, { kind: 'run', ev: 'withdraw', id: q.id, by: 'launcher', data: { intent: { kind: 'withdrawn' }, why: `mergeq lands ${r.id} mechanically` } }); } catch { /* started or gone meanwhile */ } }
    removeWorktreeDir({ repo: cfg.repo, wt, git, waitMs: 1000, force: true });
    ensureMergeWorktree({ repo: cfg.repo, wt, main: cfg.main, remote: cfg.remote, git });
    const msg = `merge: ${r.branch} (${r.lane}) [mergeq land ${r.id}]`;
    const m = git(wt, ['merge', '--no-ff', '--no-edit', '-m', msg, r.tip], { status: true });
    if (m.code !== 0) {
      const files = (git(wt, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true }) || '').split(/\r?\n/).filter(Boolean);
      git(wt, ['merge', '--abort'], { allowFail: true });
      return { failed: { kind: 'conflict', why: `merging ${r.branch} ${s7(r.tip)} into ${cfg.main} conflicts in ${files.join(', ') || '(git named no file)'}` } };
    }
    let g = null, ran = null;
    if (!gate.skip) {
      const log = path.join(stateDir, 'mq', 'land', `${r.id}-gate.log`);
      const root = path.join(landDir(stateDir), 'emptyroot');   // the suite's META_ROOT: an empty folder, never this machine's live state
      fs.mkdirSync(root, { recursive: true });
      const { declared, ...quick } = gate;
      ran = quick;
      g = await gateRunner({ ...quick, env: { META_ROOT: fwd(root) } }, { cwd: wt, log });
      if (g.ok && /, 0 check\(s\)\s*$/m.test(fs.readFileSync(log, 'utf8'))) {   // the quick check had nothing to check: the declared gate runs, or none does
        if (!declared) { saveLand(stateDir, r.id, { tip: r.tip, at: ts, status: 'no-check', why: NO_CHECK, log: g.log }); return { gated: true, skip: { kind: 'no-check', why: NO_CHECK }, why: `${r.id}: ${NO_CHECK}` }; }
        ran = declared;
        g = await gateRunner({ ...declared, env: { ...declared.env, META_ROOT: fwd(root) } }, { cwd: wt, log: path.join(landDir(stateDir), `${r.id}-declared-gate.log`) });
      }
      if (!g.ok) {   // DWARVES S2 R7: the red is the run's that made the deliverable; a record that fails leaves mq/land/<DLV>.json as its trace
        try { noteRed(stateDir, r.run, { dlv: r.id, gate: gateText(ran), sha: r.tip }); } catch { /* the landing goes on to its MERGE */ }
        return { gated: true, failed: { kind: 'red', what: ran === quick ? 'Quick check red' : 'Merge gate red', why: `\`${gateText(ran)}\` ${g.timedOut ? `timed out after ${ran.timeout_min} min` : `exit ${g.code}`} on the merge of ${s7(r.tip)} into ${cfg.main} ${s7(base)}`, log: g.log } };
      }
    }
    const pr = openProjectPrs(project, { wt, branches: [r.branch], git, ...(gh ? { gh } : {}) })[0];
    if (!pr || pr.status === 'refused') {
      const slop = pr?.kind === 'slop';
      return { gated: !gate.skip, failed: { kind: slop ? 'slop' : 'pr', what: slop ? 'Slop block' : 'PR refused', why: pr?.why || 'merge-land returned nothing' } };
    }
    saveLand(stateDir, r.id, { tip: r.tip, at: ts, status: 'landed', pr: pr.url, gate: gate.skip ? gate.skip : gateText(ran), log: g?.log ?? null });
    // the PR is open, nothing is on main yet: an FYI. The merge has its own notice, at the merge (deliverables.mjs mergeNotices)
    cli?.(['notify', '--class', 'fyi', '--title', `PR opened: ${r.branch}`, '--body', `${r.id} (${r.lane}): it merges clean on ${cfg.main} ${s7(base)}, gate ${gate.skip ? 'skipped' : 'green'}: ${pr.url}`, '--project', fwd(project.file)]);
    return { landed: true, gated: !gate.skip, why: `${r.id}: PR opened by code: ${pr.url} (gate ${gate.skip ? 'skipped' : 'green'})` };
  } finally {
    clearInterval(hb);
    try {
      if (wlock) {   // the slot alone never grants ownership of this lane/tip
        try { removeWorktreeDir({ repo: cfg.repo, wt, git, waitMs: 5000, force: true }); }
        finally { wlock.release(); }
      }
    } finally { slot.release(); }
  }
}
/** The run that can bring a failed landing's work to main, asked for through the CLI -> { stage, words (for the skip), note (for the pass's log), run, brief, due }. A conflict takes the resolve
 *  run: main merged into the lane branch, settled and pushed, and the queue lands that tip. A MERGE would settle it in its merge worktree, which nobody pushes, and open the pull
 *  request of a branch that conflicts as before. A red check, a slop block or a refused PR takes the MERGE run with the failure in its brief.
 *  One run for each DONE of the work: the queue's own update moves a waiting branch's tip whenever main moves, and a slop block that only the owner can waive got a new MERGE each time. One that a
 *  usage limit, a login, a crash or a lost PC cut off said nothing of the work and does not count; a killed one does. A run that waited in the queue, withdrawn by this very try (landOne), has its
 *  successor in any case. None on a held lane, whose holder may be at work in the folder a resolve run works in. An ask that waits for that, or was refused but not for good, is due: the next pass
 *  makes it again (f.at: when it was made; the runs before it were weighed then) */
function askFor({ stateDir, project, row: r, runs, queuedMerges, held, cli }, f) {
  const ran = !queuedMerges.length && triedMerges(runs.filter(x => x.data?.lane === r.lane), [r.done_utc, f.at].filter(Boolean).sort().at(-1)).find(x => x.state === 'killed' || RESULT_OUTCOMES.includes(x.end?.outcome));
  if (ran) return { words: runWords(ran) };
  let stage = f.kind === 'conflict' ? 'resolve' : 'MERGE', brief, q;
  if (held) return { words: `its ${stage} run waits for the end of the hold on its lane (${holdWho(held)}, until ${hhmm(held.until)})`, due: true };
  if (!cli || !project.file) return { words: NO_RUN, note: 'no norn CLI / project file to ask for its run' };
  const file = fwd(project.file), resolve = () => dispatchRun(cli, ['deliverables', 'resolve', r.id, '--project', file, '--as', 'launcher'], { state: stateDir, lane: r.lane, stage: 'resolve' });
  if (stage === 'resolve') q = resolve();
  else {
    brief = fwd(path.join(project.briefs_dir || project.root || '.', `task-${String(r.lane).toUpperCase()}-MERGE-brief.md`));
    let text;
    try { text = fallbackBrief(project, { row: r, run: runs.find(x => x.id === r.run) || null, failure: f }); } catch (e) { return { words: `its MERGE brief failed: ${e.message}` }; }
    fs.mkdirSync(path.dirname(brief), { recursive: true });
    fs.writeFileSync(brief, text);
    const cp = checkinPolicy(project.policy);
    q = dispatchRun(cli, ['run', '--queue', '--project', file, '--lane', r.lane, '--stage', 'MERGE', '--brief', brief, '--executor', 'claude',
      ...(cp.merge_agent ? ['--agent', cp.merge_agent] : []), '--model', cp.merge_model, '--effort', cp.merge_effort, '--as', 'launcher'], { state: stateDir });
    // merge-slot: a home that is not the merge leader never queues a MERGE (it could never start). A branch more than resolve_behind commits behind main has its resolve run there
    // (the tick then opens its PR); a red check or a slop block has none
    if (q.reason?.kind === 'leader' && permanent(q.reason)) { stage = 'resolve'; q = resolve(); }
  }
  if (q.run) return { stage, brief, run: q.run, words: `its ${stage} ${q.run} is ${q.started ? 'running' : 'queued'}`, note: `${stage} ${q.run} ${q.started ? 'started' : 'queued'}` };
  const no = String(q.reason?.text ?? q.out ?? '').slice(0, 300), due = !permanent(q.reason);
  return { stage, brief, due, words: `its ${stage} run was refused: ${no}${due ? ' (asked again at the next pass)' : ''}`, note: `${stage === 'MERGE' ? 'norn run --queue' : 'norn deliverables resolve'} failed: ${no}` };
}
// a failed landing f: its run is asked for, and what came of that is kept with the tip it was tried at. words of a queued run are not: the run may leave the queue
function askRun(o, f, gated) {
  const { stateDir, row: r, now } = o, { stage, words, note = words, run: queued = null, brief, due } = askFor(o, f);
  saveLand(stateDir, r.id, { tip: r.tip, at: new Date(now).toISOString(), status: f.kind, what: f.what, why: f.why, log: f.log ?? null, brief, queued, ...(queued ? {} : { words, due }) });
  return { gated, skip: failSkip(r, f.kind, f.why, words), why: `${r.id} ${f.kind}: ${f.why}; ${note}`, ...(stage ? { fallback: { id: r.id, kind: f.kind, queued, stage } } : {}) };
}
