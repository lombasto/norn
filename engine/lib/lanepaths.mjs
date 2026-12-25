// Path to main (lane norn-lifecycle item 9, MAIL-20): the tick's step that takes a lane's finished work to a PR - its own module, as it
// stages a MERGE through checkins.mjs.
// The rule: lifecycle.mjs ("path to main"); what a page says of such a lane is its state (lanestate.mjs), and so is what the archive guard asks
// (records.mjs); lane-paths.json is this step's own memory (merged stays merged, a finding is said once), and the lane's state reads there what holds a done run's merge up.
import fs from 'node:fs';
import { loadState, loadShared, readEvents, recordsFile, fold, laneNameIn, homeOf, holdOf, holdWho, hhmm } from './records.mjs';
import { idNum as runNum } from './nid.mjs';
import { makeGit, landedTip } from './dlvgit.mjs';
import { readJsonS } from './fsnap.mjs';
import { sizeOnly, gitDirs, refSha } from './gitfacts.mjs';
import { noteMqWhy } from './mqwhy.mjs';
import { stageArgs, isMergeRun, checkinPolicy, dispatchRun } from './checkins.mjs';
import { isWork } from './gate.mjs';
import { says as plural } from './collide.mjs';
import { endTs } from './lifecycle.mjs';
import { LIVE } from './runchain.mjs';
import { BOOKKEEPING } from './runcount.mjs';
import { lanePathsFile, workByRecords } from './lanestate.mjs';
import { landableRun, onRuledDone, droppedIn, deliverableConfig } from './deliverables.mjs';
import { verdictOf } from './dlvmerge.mjs';

// Queued, withdrawn and filled entries never touch the worktree (a filled entry's run has its own record). Withdrawing or re-queuing
// the next stage before a DONE run's push must not hide that run from tickPaths or followerPrs. Only a running run holds the path.
/** pathRun(runs: the lane's work runs, oldest first) -> the run whose end the path to main judges, or null while one is running */
const pathRun = runs => { const on = runs.filter(x => x.state !== 'queued' && !BOOKKEEPING.includes(x.state)); return on.some(x => x.state === 'running') ? null : on.at(-1) ?? null; };

// DLV-a-237 (DEC-a-681, DEC-a-683): ci-fix lanes are reused and a check-in may not unarchive, so a DONE run can end on an archived lane: its
// work newer than the lane's last archive takes the path to main (push, path row, PR); an archive after the run's end is the lane's closing
// word (no git, no gh). The one rule of tickPaths and followerPrs (mergeland.mjs). l: the lane, r: its last work run.
// controller-window H1b (D7, RUN-b-1948): a park stops a lane's new runs, not the landing of its finished work - the check-in parked
// lanes-planned while S1 ran, S1 ended DONE, and nothing pushed it until the controller did by hand.
/** pathLane(l, r) -> true when the lane's last work run r is on the path to main: active / done / parked lanes, an archived one only after its archive */
const pathLane = (l, r) => ['active', 'done', 'parked'].includes(l.state) || (l.state === 'archived' && (r.history.findLast(h => h.ev === 'end')?.ts ?? '') > (l.history.findLast(h => h.ev === 'archive')?.ts ?? ''));

// ruling-lands S1 (RM-a-86): the owner's ruling alone carries the lane. A stopped last run whose tip an in-force decision counts done
// (landableRun's ruling: the one reader of rulings) takes the path to main with no CLOSE or MERGE run after it - DEC-a-778 counted
// inbox-live's stopped S3 done, and nothing moved it until home a ran a no-commit close-out (DEC-a-787). Only while the branch is still
// at the ruled tip: a commit after it is work the ruling never saw. The one gate of tickPaths and followerPrs (mergeland.mjs).
/**
 * pathGate(l, work: the lane's work runs oldest first, decisions, at: run -> { tip, ... } (where the caller reads that run's branch))
 * -> { run, ...at(run), ruling? } when the lane takes the path to main: its last work run ended DONE, or a ruling counts the stopped
 * work done at the branch tip (run: the run that made it, still stopped on its record) | null
 */
export function pathGate(l, work, decisions, at) {
  const r = pathRun(work);
  if (!r || r.state !== 'exited' || !pathLane(l, r)) return null;
  if (r.end?.outcome === 'done') return { run: r, ...at(r) };
  const land = landableRun(work, decisions);
  if (!land.ruling) return null;
  const w = at(land.run);
  return w.tip === land.tip ? { run: land.run, ...w, ruling: land.ruling } : null;
}

// Both the push and the follower PR must respect a run's drop and a branch still carrying dropped work, even with no live row.
export function pathDrop({ run, branch, tip }, dlvs, dropped) {
  // At the run's own tip, use the same ruling as the lane page. A replacement tip still needs the ancestry check.
  if (!run.end?.head || run.end.head === tip) {
    const w = workByRecords(run, dlvs.filter(d => d.data.lane === run.data.lane));
    if (w.where === 'dropped' && w.track?.step !== 'superseded') return w.what;
  }
  return dropped({ branch, tip });
}

/**
 * The tick's step, and the run's end's for its own lane (work-order W5: norn lane land, lanes.mjs landLane). o: { project (file, root,
 * briefs_dir, policy, deliverables.main), now (ms), git, cli (args) -> { code, stdout, out } (the meta CLI; none = nothing can be
 * queued), dry, lane (one lane name: only its row is judged and rewritten, the others kept as they were), stop ((lanes reached, lanes in
 * the walk) -> true: past the tick's limit, tick.mjs phaseClock past) }. Writes lane-paths.json (a lane of dropped work: state dropped,
 * silent; a tip with no commit past main: on-main, carried while the tip stays). tick-limit S2: the walk goes by lane name from the one
 * after the last it reached (the file's cursor) and stops only between two lanes: the row of a lane not reached is the last file's;
 * -> [{ id, act: pushed | staged | held | at_risk | stuck, note }]
 * (held / at_risk / stuck only when new: a lane that stays so with the same why says nothing again).
 */
export function tickPaths(state, { project: p = {}, now = Date.now(), git = makeGit(), cli = null, dry = false, lane = null, stop = () => false } = {}) {
  const st = loadState(state), main = p.deliverables?.main || 'main', cp = checkinPolicy(p.policy);
  const was = readJsonS(lanePathsFile(state)), before = was?.paths || {};
  const readDlvs = () => Object.values(fold(readEvents(recordsFile(state, 'deliverable'))).items).filter(d => d.kind === 'deliverable');
  let dlvs = readDlvs();
  const dropped = droppedIn(dlvs, deliverableConfig(p), git);
  const byLane = {}, holds = (() => { try { return loadShared(state, 'lane').items; } catch { return {}; } })();
  for (const r of Object.values(st.items)) if (r.kind === 'run' && r.data?.lane && isWork(r.data)) (byLane[r.data.lane] ??= []).push(r);
  const paths = lane ? Object.fromEntries(Object.entries(before).filter(([k]) => k !== lane)) : {}, out = [], decisions = Object.values(st.items).filter(i => i.kind === 'decision');
  // by name from the one after the last lane reached, so a walk the limit stops does not spend every tick on the same first lanes
  const home = homeOf(state)?.id, byName = Object.values(st.items).filter(l => l.kind === 'lane').map(l => [laneNameIn(l.id, home), l]).filter(([n]) => !lane || n === lane).sort(([a], [b]) => a.localeCompare(b));
  const k = was?.cursor == null || lane ? -1 : byName.findIndex(([n]) => n.localeCompare(was.cursor) > 0), walk = k > 0 ? [...byName.slice(k), ...byName.slice(0, k)] : byName;
  // tick-limit S3: a branch tip from the ref files (gitfacts.mjs refSha), once per branch a walk - M1 counted 129 `rev-parse` a tick in at()
  // (about 55 s under the tick lock). A repo the files cannot tell (reftable, no checkout) asks git; no such ref is null
  const tips = new Map(), tipKey = (dir, branch) => `${gitDirs(dir)?.common ?? dir}\0${branch}`;
  const tipOf = (dir, branch) => { const k = tipKey(dir, branch); if (!tips.has(k)) { const d = gitDirs(dir), s = d ? refSha(d.common, `refs/heads/${branch}`) : undefined;
    tips.set(k, s === undefined ? git(dir, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { allowFail: true })?.trim() || null : s); } return tips.get(k); };
  let reached = 0;
  for (const [name, l] of walk) {
    // past the limit: only between two lanes (one lane's push, fetch, deliverable and MERGE stage stay whole); the lanes not reached keep
    // their rows - a dropped row reads as new next walk and says its held / stuck / at_risk note again
    if (stop(reached, walk.length)) { for (const [n] of walk.slice(reached)) if (before[n]) paths[n] = before[n]; break; }
    reached++;
    const runs = (byLane[name] || []).sort((a, b) => runNum(a.id) - runNum(b.id));
    const work = runs.filter(x => !isMergeRun(x.data));
    const at = x => { const branch = x.end?.branch || x.data.branch, wt = x.data.worktree && fs.existsSync(x.data.worktree) ? x.data.worktree : null, dir = wt || p.root;
      return { branch, wt, dir, tip: branch && branch !== main && dir ? tipOf(dir, branch) || x.end?.head : null }; };
    const gate = pathGate(l, work, decisions, at);
    if (!gate?.tip) continue;
    const { run: r, branch, wt, dir, tip, ruling } = gate, ruled = ruling ? `, ruled done by ${ruling}` : '';
    if (['merged', 'on-main'].includes(before[name]?.state) && before[name].tip === tip) { paths[name] = before[name]; continue; }   // merged stays merged: no git per tick
    const merges = runs.filter(x => isMergeRun(x.data) && runNum(x.id) > runNum(r.id));
    // this tip of this branch was on GitHub at an earlier look. No row is kept of a lane that runs or is archived: a new run's end and an unarchive start afresh, somebody goes on with it
    let sent = before[name]?.tip === tip && before[name].branch === branch && !!before[name].pushed;
    const set = v => (paths[name] = { lane: name, run: r.id, branch, tip, since: endTs(r), ...(ruling ? { ruling } : {}), ...(sent ? { pushed: true } : {}), ...v });
    const found = a => { const was = before[name], now_ = paths[name]; if (was?.state !== now_.state || was?.why !== now_.why) out.push({ id: l.id, act: a, note: now_.why }); };
    const count = git(dir, ['rev-list', '--count', `${main}..${tip}`], { allowFail: true }), ahead = Number(count?.trim() || 0);
    // tick-limit M1: a tip with no commit past main had no row, so every tick counted it again (82 lanes, 55 s): on-main carries it at that
    // tip. Only on git's answer - a count that failed is no fact
    if (!ahead || landedTip(dir, tip, main, { git })) { if (ahead || merges.some(m => m.end?.outcome === 'done')) set({ state: 'merged', sha: tip.slice(0, 7) }); else if (count != null) set({ state: 'on-main', sha: tip.slice(0, 7) }); continue; }
    const drop = pathDrop(gate, dlvs, dropped);
    if (drop) { set({ state: 'dropped', why: drop }); continue; }
    const live = merges.find(m => LIVE.includes(m.state));
    if (live) { set({ state: 'staged', merge: live.id }); continue; }
    // DEC-99: a held lane's branch is the holder's to gate and merge: no push, no MERGE staged under it. The holder's accept of this tip is its word to land it (landing.mjs), and what is not on
    // GitHub cannot land: 52 of 58 such accepts were followed by a release that only let Norn push (15 to 18 December)
    const openOne = () => dlvs.find(d => d.state === 'open' && d.data.lane === name && (!d.data.branch || d.data.branch === branch)), h = holdOf(holds[l.id], now), word = h && openOne() ? verdictOf(openOne()) : null;
    if (h && !(word?.ev === 'accept' && word.tip === tip)) { set({ state: 'held', why: `lane ${name} is held by ${holdWho(h)} until ${hhmm(h.until)}: no push, no merge step` }); found('held'); continue; }
    // Sappers fault 7: only a DONE run's work takes the path to main - a later STOPPED run's commits under a no-commit DONE started elsewhere are not
    // pushed nor staged; a close-out started at them, or a ruling counting them done, makes them its work (landableRun)
    const landable = landableRun(work, decisions);
    if (landable.why) { set({ state: 'stuck', why: `not landable: ${landable.why}` }); found('stuck'); continue; }
    // stat-dirty S1: a size-only ` M` (line ends turned back after the commit) is no uncommitted work: it held RUN-b-2687's push 36 min
    const st = wt ? String(git(wt, ['status', '--porcelain'], { allowFail: true }) ?? '').split('\n').filter(s => s.trim()) : [];
    const dirty = st.length - sizeOnly(st, args => git(wt, args, { allowFail: true })).size;
    const risk = dirty ? `${plural(dirty, 'uncommitted file')} in ${wt}` : null;
    // land-push: the push comes before the deliverable check - the run end records a deliverable for every DONE branch, so an open one
    // ended this step unpushed, and nothing else pushes a lane branch (ui-shell, dwarf-names, ui-runs-lanes sat on home b, no PR)
    const named = () => !!git(dir, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}`], { allowFail: true })?.trim();
    if (git(dir, ['merge-base', '--is-ancestor', tip, `refs/remotes/origin/${branch}`], { allowFail: true }) !== null) sent = true;
    else {
      // it was there, and its name is gone: somebody deleted the branch, as after a pull request closed without a merge. Pushed again it came back at every tick
      if (sent && !named()) { set({ state: 'stuck', why: `${branch} was deleted on GitHub: Norn does not push it again (push it by hand if it is still to land)` }); found('stuck'); continue; }
      // unpushed commits beside uncommitted files: the worker's end left work behind - the owner's call, never a push or a merge. A refused push is tried again at the next tick
      const ok = !dry && !dirty && git(dir, ['push', 'origin', `${tip}:refs/heads/${branch}`], { allowFail: true }) !== null;
      if (!ok) { set({ state: 'at_risk', why: `${plural(ahead, 'commit')} on ${branch} not pushed${risk ? ` because of ${risk}` : dry ? '' : ' because the push was refused'}`, ...(dirty ? {} : { again: true }) }); found('at_risk'); continue; }
      git(dir, ['fetch', '-q', 'origin', branch], { allowFail: true });
      tips.delete(tipKey(dir, branch));   // the walk's one write of this branch: another lane on it reads the ref again
      noteMqWhy(state, { [branch]: null });   // the merge queue left it as not pushed: the next pass judges it again
      out.push({ id: l.id, act: 'pushed', note: `pushed ${branch} ${tip.slice(0, 7)} (${ahead} commit(s) of ${r.id}${ruled})` });
      sent = named();   // a clone that fetches main only keeps no name of it: there a branch somebody deleted looks like one that is there
    }
    // ruling-lands S1: no DONE end wrote the ruled tip's deliverable `done`, so the tick does, before it reads the open deliverable
    if (ruling && !dry && onRuledDone(state, r.id, { tip, ruling, git })) dlvs = readDlvs();
    const open = openOne();
    if (open) { set({ state: 'pr', dlv: open.id, pr: open.data.pr ?? null, risk }); continue; }
    const tried = merges.at(-1);
    const stuck = why => { set({ state: 'stuck', why, risk }); found('stuck'); };
    if (tried) { stuck(`merge step ${tried.id} ended ${tried.end?.outcome ?? tried.state} without landing it`); continue; }
    if (dry || !cli || !p.file || !wt) { stuck(!wt ? `its worktree ${r.data.worktree ?? '(none)'} is gone` : 'nothing could queue one here (no meta CLI / project file)'); continue; }
    const a = stageArgs(p, r, { branch, sha: tip }, cp), b = cli(a.brief);
    if (b.code !== 0) { stuck(`merge-brief exit ${b.code}: ${b.out.split('\n')[0].slice(0, 160)}`); continue; }
    const q = dispatchRun(cli, [...a.run, '--priority', 'P1'], { state });
    if (!q.run) { stuck(`norn run --queue exit ${q.code}: ${q.out.split('\n')[0].slice(0, 160)}`); continue; }
    set({ state: 'staged', merge: q.run, risk });
    out.push({ id: l.id, act: 'staged', note: `${ahead} commit(s) of ${r.id} on ${branch} not on main -> MERGE ${q.run} (P1)` });
  }
  const cursor = lane || !reached ? was?.cursor ?? null : walk[reached - 1][0];   // one lane's land (lane) leaves the tick's walk where it was
  if (!dry) try { fs.writeFileSync(lanePathsFile(state), JSON.stringify({ at: new Date(now).toISOString(), paths, cursor }) + '\n'); } catch { /* the next tick writes it */ }
  return out;
}
