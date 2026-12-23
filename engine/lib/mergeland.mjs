// RM-7: `norn merge-land` - a MERGE run's tested merge goes to main as a pull request, never by a push to main (DIR-3: main only
// takes an approved PR). For each lane branch of the merge it checks the branch is pushed (origin/<branch>) and that the merge
// worktree's tested merge holds the branch's commits, then reuses the open PR of that branch to main or opens one (`gh pr create`),
// and records the PR on the branch's deliverable (a `pr` event; hand-landed S1: a lane committed by hand gets its deliverable here first). pr-ask S4 (DEC-a-706): it then asks GitHub to merge the PR once
// every required check of its head passed - Norn waits for them itself (land-waits-for-checks: autoMerge) - (auto-merge, policy.pr.auto_merge;
// never a draft) - with it off or refused the owner merges it; nobody merges or pushes main by hand.
// Repo = the owner/name of the remote's URL, base = project deliverables.main, title = what the deliverable delivers now (deliversOf: the heading
// of the brief of the stage that last ended DONE on the branch - a reused lane's second PR is titled by its own stage), else the branch: project data, nothing chosen here. RM-44 D1: a branch whose pushed head has open slop BLOCK
// findings (its stored check, or the check run now) gets no PR; RM-44 B: an opened PR's body carries that check's WARN list, and
// SloppaChoppa 2 S4 (SPEC 4.1 a) the branch's size line (net lines by area from its merge base with main, tests apart), and RM-a-68 its
// one-line risk rank (coderisk.mjs: where it stands against the last 100 landings).
import fs from 'node:fs';
import path from 'node:path';
import { mkScratch } from './scratch.mjs';
import { boundedSync } from './bounded.mjs';
import { makeGit } from './dlvgit.mjs';
import { ownRevs, dirtyLines } from './gitfacts.mjs';
import { mergeConfig } from './mergecfg.mjs';
import { readPrs } from './prcache.mjs';
import { loadDeliverables, readAutoTries, noteAutoTry, noteOpenPr, handDeliverable, verdictHold, verdictRow, deliversOf, droppedIn, findDlv } from './deliverables.mjs';
import { sameRepo, rerunOf, mergeLatch, lastEv } from './dlvmerge.mjs';
import { record, loadState, laneNameIn, homeOf } from './records.mjs';
import { idNum as runNum } from './nid.mjs';
import { sleepMs } from './views.mjs';
import { readSync, writeSync } from './claims.mjs';
import { isWork } from './gate.mjs';
import { isMergeRun } from './checkins.mjs';
import { pathGate, pathDrop } from './lanepaths.mjs';
import { slopOn, autoMergeOn, checkWaitMin } from './policy.mjs';
import { doorCheck, doorWhy, doorWarns } from './slop/door.mjs';
import { noteMqWhy } from './mqwhy.mjs';
import { sizeOfNumstat, sizeLine } from './slop/measure.mjs';
import { codeRisk } from './coderisk.mjs';
import { subdirOf } from './monorepo.mjs';
import { lookInputs, dlvLookRow, rowLookHold } from './look.mjs';

export const fwd = p => String(p || '').replace(/\\/g, '/');
export const s7 = s => String(s || '').slice(0, 7);
/** exit codes of norn merge-land: every PR opened (or already open), some branch has no PR */
export const LAND_EXIT = { opened: 0, refused: 3 };

/** gh run synchronously: (args) -> { code, out, err } (tests inject a fake: no network) */
export const makeGh = () => args => {
  const r = boundedSync('gh', args, { timeout: 180000 });   // proc-hygiene: gh starts git; the timeout kills the tree
  return { code: r.error ? -1 : r.status, out: r.stdout || '', err: r.error ? r.error.message : r.stderr || '' };
};
const firstLine = r => (String(r.err || r.out).trim().split(/\r?\n/)[0] || `exit ${r.code}`).slice(0, 300);
// one statusCheckRollup entry as { name, done, word }: a check run (name, status, conclusion) or a commit status (context, state)
const checkOf = c => 'context' in c ? { name: c.context, done: !['PENDING', 'EXPECTED'].includes(c.state), word: c.state }
  : { name: c.name, done: c.status === 'COMPLETED', word: c.status === 'COMPLETED' ? c.conclusion || 'NONE' : c.status };
/**
 * land-waits-for-checks: the required checks of a PR's head judged by Norn. required = the contexts of the branch rules, rollup = GitHub's
 * statusCheckRollup, where one context may have several entries (several workflow runs of the head: solve-shack PR #125, a run the
 * workflow's concurrency cancelled beside one that passed). -> { go } every one has a SUCCESS (or none required) | { fail } one concluded
 * otherwise than SUCCESS or CANCELLED (a failure wins over a sibling's success) | { wait } one pending, or only CANCELLED (a cancelled run
 * never decides: asked again next pass), or absent while another check still runs | { absent: [names] } absent while every check present
 * concluded (it may never come: a paths filter)
 */
export function checksVerdict(required, rollup) {
  const all = (rollup || []).map(checkOf), of = name => all.filter(c => c.name === name);
  const fail = required.flatMap(n => of(n).filter(c => c.done && !['SUCCESS', 'CANCELLED'].includes(c.word)).map(c => `${n} concluded ${c.word}`));
  if (fail.length) return { fail: fail.join(', ') };
  const pend = required.flatMap(n => of(n).filter(c => !c.done).map(c => `${n} (${c.word})`));
  if (pend.length) return { wait: pend.join(', ') };
  const cancelled = required.filter(n => of(n).length && !of(n).some(c => c.word === 'SUCCESS'));
  if (cancelled.length) return { wait: cancelled.map(n => `${n} (CANCELLED)`).join(', ') };
  const absent = required.filter(n => !of(n).length);
  if (!absent.length) return { go: true };
  return all.some(c => !c.done) ? { wait: `${absent.join(', ')} (not reported yet)` } : { absent };
}
/**
 * pr-ask S4 (DEC-a-706), land-waits-for-checks: Norn asks GitHub to merge one PR only once every required check of its head passed, and
 * waits for them itself: GitHub's own wait cannot be relied on, as an account the ruleset exempts (bypass_mode exempt: solve-shack PR #88,
 * merged with a required check IN_PROGRESS) is not subject to the rules and `--auto` merges it at once. It reads the PR (head, base, merge
 * state, and the rollup of its last commit with that commit's sha) and the base branch's rules (type required_status_checks; none required
 * = no wait), then judges (prGate): a rollup of another commit than the head = wait (round 2: right after a push GitHub may still answer the
 * old head's checks; they never count); a required check pending, or absent from the head's rollup = wait; failed = not merged, the why
 * kept; absent after every other check concluded = wait from Norn's first sight of that on this head (absent_since: per head, so never
 * before the head's push, never from the PR's open) for policy.pr.check_wait_min, then "never reported", not merged. All SUCCESS and GitHub
 * can merge it now (MERGEABLE_NOW) = `gh pr merge <url> --auto --merge --match-head-commit <head>`: gh merges such a PR at once (a merge
 * commit, as main's history is; only the head judged). Round 2: never asked when GitHub cannot merge it now (BLOCKED, BEHIND, ...) - that
 * ask would only arm GitHub's auto-merge, which then fires on a later head without Norn's check (solve-shack PR #114: armed on head A,
 * merged by the exempt account the moment head B was pushed, its required check not reported); it waits and is asked again next pass.
 * Never --admin, never a direct merge, never a push. prev = the last try of this PR (AUTO_FILE).
 * -> { on, why (the refusal, one line) | null, head?, wait? (the words of a wait), absent_since? }
 */
const MERGEABLE_NOW = ['CLEAN', 'HAS_HOOKS', 'UNSTABLE'];   // GitHub's mergeStateStatus values of a PR it would merge now (gh merges it at once, arms nothing)
// gh's JSON answer, or null when gh failed or printed no JSON: the caller says it could not read it (a refusal, retried by the tick)
const ghJson = r => { if (r.code !== 0) return null; try { return JSON.parse(r.out || 'null'); } catch { return null; /* not JSON: as unread */ } };
// one GraphQL read of the PR: its head, base, merge state and the rollup of its last commit WITH that commit's sha (gh pr view's
// statusCheckRollup carries no sha, so a rollup of an older head could not be told from the head's)
const GATE_Q = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid baseRefName mergeStateStatus commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){nodes{__typename ...on CheckRun{name status conclusion} ...on StatusContext{context state}}}}}}}}}}';
// the PR's head, base, merge state and the rollup of its last commit (rollup_of: that commit's sha) -> { head, base, merge_state, rollup, rollup_of } | { why }
function readGatePr(gh, owner, name, number) {
  const v = gh(['api', 'graphql', '-f', `query=${GATE_Q}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${number}`]), pr = ghJson(v)?.data?.repository?.pullRequest;
  if (!pr?.headRefOid || !pr.baseRefName) return { why: `the PR's checks could not be read: ${v.code === 0 ? 'no head in the answer' : firstLine(v)}` };
  const last = pr.commits?.nodes?.[0]?.commit;
  return { head: pr.headRefOid, base: pr.baseRefName, merge_state: pr.mergeStateStatus || null, rollup: last?.statusCheckRollup?.contexts?.nodes || [], rollup_of: last?.oid || null };
}
// the PR read (readGatePr) and its base branch's required contexts (the rules, type required_status_checks) -> { ...the PR, required } | { head?, why }
function gateReads(gh, url, expectedHead, pause) {
  const [, slug, owner, name, number] = String(url).match(/github\.com\/(([^/]+)\/([^/]+))\/pull\/(\d+)/) || [];
  if (!slug) return { why: `the PR's checks could not be read: ${url} is no GitHub PR URL` };
  // After a merge into the base, the first read starts GitHub's recomputation. Give it a few seconds (3 pauses of 2 s
  // cap the tick's added sleep at 6 s per PR). Judge only the last snapshot, including its head, rollup and base.
  let pr = readGatePr(gh, owner, name, number);
  for (let i = 0; i < 3 && !pr.why && pr.head === expectedHead && (!pr.merge_state || pr.merge_state === 'UNKNOWN'); i++) {
    pause(2000);
    pr = readGatePr(gh, owner, name, number);
  }
  if (pr.why) return pr;
  const r = gh(['api', `repos/${slug}/rules/branches/${pr.base}`]), rules = ghJson(r);
  if (!Array.isArray(rules)) return { head: pr.head, why: `the rules of ${pr.base} could not be read: ${r.code === 0 ? 'no list' : firstLine(r)}` };
  return { ...pr, required: [...new Set(rules.filter(x => x.type === 'required_status_checks').flatMap(x => (x.parameters?.required_status_checks || []).map(c => c.context)))] };
}
// a required check absent after every other one concluded: a wait from Norn's first sight of it on this head (absent_since), then never reported
function absentWait(names, head, { prev, waitMin, now }) {
  const since = prev?.head === head && prev.absent_since ? prev.absent_since : new Date(now).toISOString();
  return now - Date.parse(since) < waitMin * 60e3 ? { on: false, why: null, head, wait: `waits for required check ${names} (not reported yet)`, absent_since: since }
    : { on: false, head, why: `required check ${names} never reported (${waitMin} min after the other checks concluded): not merged, left open for a person`, absent_since: since };
}
// the gate on one read PR: a refusal or a wait (autoMerge's answer), or null = merge it now
function prGate(g, o) {
  const head = g.head, wait = w => ({ on: false, why: null, head, wait: w });
  if (g.rollup_of !== head) return wait(`waits for the checks of the head ${s7(head)} (GitHub's rollup is of ${g.rollup_of ? s7(g.rollup_of) : 'no commit'})`);
  const j = checksVerdict(g.required, g.rollup);
  if (j.fail) return { on: false, head, why: `required check ${j.fail}: not merged` };
  if (j.wait) return wait(`waits for required check ${j.wait}`);
  if (j.absent) return absentWait(j.absent.join(', '), head, o);
  return MERGEABLE_NOW.includes(g.merge_state) ? null : wait(`waits until GitHub can merge it now (${g.merge_state || 'no merge state'}): no auto-merge armed`);
}
export function autoMerge(gh, url, { expectedHead, prev = null, waitMin = checkWaitMin(), now = Date.now(), pause = sleepMs } = {}) {
  let g;
  try { g = gateReads(gh, url, expectedHead, pause); }
  catch (e) { return { on: false, why: `the PR's checks could not be read: ${firstLine({ err: e?.message || String(e) })}` }; } // a thrown read refuses only this PR; the tick continues
  const head = g.head;
  if (g.why) return { on: false, why: g.why, ...(head ? { head } : {}) };
  // The caller judged the fetched or cached head. A push since then needs a new review decision, even with green checks.
  if (head !== expectedHead) return { on: false, head, why: null, wait: `waits for review of the new head ${s7(head)}` };
  const stop = prGate(g, { prev, waitMin, now });
  if (stop) return stop;
  const m = gh(['pr', 'merge', url, '--auto', '--merge', '--match-head-commit', head]);
  return m.code === 0 ? { on: true, why: null, head } : { on: false, why: firstLine(m), head };
}
// the try kept for a PR (AUTO_FILE): a wait has no why (the row reads no refusal) and is asked again next pass (askAgain)
const tryOf = (a, head, x = {}) => ({ head: a.head || head, on: a.on, why: a.why, ...(a.wait ? { wait: a.wait } : {}), ...(a.absent_since ? { absent_since: a.absent_since } : {}), ...x, at: new Date().toISOString() });
/** hand-landing H1b (critique P1): take a PR's GitHub auto-merge back - `gh pr merge <url> --disable-auto` -> { off, why (GitHub's refusal) | null } */
export function disarmAuto(gh, url) {
  const r = gh(['pr', 'merge', url, '--disable-auto']);
  return r.code === 0 ? { off: true, why: null } : { off: false, why: (String(r.err || r.out).trim().split(/\r?\n/)[0] || `exit ${r.code}`).slice(0, 300) };
}
/** Keep the reason even when the PR is already off. Take back an arm unless GitHub told us there is none. The note says `back` only when
 *  GitHub was asked: the tick asks once per GitHub answer, and a note of a hold on an unarmed PR is no such ask (it may carry the very
 *  millisecond of the next answer, which then says armed). */
export function holdAutoMerge(stateDir, { dlv, url, gh = makeGh(), why, head = null, armed = true }) {
  const d = armed && disarmAuto(gh, url), w = !d || d.off ? why : `${why}; auto-merge not taken back: ${d.why}`;
  if (stateDir) noteAutoTry(stateDir, url, { head, on: false, held: true, ...(d ? { back: true } : {}), why: w, at: new Date().toISOString() });
  return { dlv, url, auto: 'held', why: w };
}
/** land-waits round 2 (solve-shack PR #114): GitHub's auto-merge on a PR whose last try is Norn's own ask (on; armed: a take-back that
 *  failed) was armed by that ask - GitHub could not merge it at once after all. Left armed it fires on a later head without Norn's check
 *  (an exempt account merges at the push), so it is taken back (disarmAuto) and the PR judged again. A refused take-back is kept as an
 *  armed try (asked again next pass) -> { off, why } */
export const ownArm = t => !!(t?.on || t?.armed);
export function takeBackArm(stateDir, gh, url, head) {
  const d = disarmAuto(gh, url);
  if (d.off) return { off: true, why: "GitHub's auto-merge armed by Norn's ask taken back: it would merge a later head without Norn's check" };
  const why = `GitHub's auto-merge armed by Norn's ask not taken back: ${d.why}`;
  if (stateDir) noteAutoTry(stateDir, url, { head, on: false, armed: true, why, at: new Date().toISOString() });
  return { off: false, why };
}
/** what its record says keeps a deliverable off main whatever its PR's checks say: parked, dropped, superseded -> the words | null. GitHub knows none of it: auto-merge that is on
 *  merges the work all the same */
function setAside(it) {
  if (it.state === 'open') return null;
  const d = lastEv(it, ['park', 'drop', 'supersede'])?.data;
  return [it.state + (d?.by ? ` by ${d.by}` : ''), d?.why].filter(Boolean).join(': ');
}
// the PR of work that is not on main. A merged one keeps its state `open`, and a PR nobody asked again since its merge keeps `OPEN` in the cache: git was asked for six of them in every tick
const waitingPr = it => (mergeLatch(it)?.merged ? null : lastPrUrl(it));
// a lane's branch used again: two deliverables name one PR, and the open one speaks for it
const openPrsOf = all => new Set(all.filter(it => it.state === 'open').map(waitingPr));
/** GitHub could merge it before the next tick: the PR of a deliverable just refused or set aside has its auto-merge taken back now -> { url, why } | null: no open PR, or, set aside, one
 *  that is known to be off or an open deliverable's too */
export function holdNow(stateDir, id, { gh = makeGh() } = {}) {
  const all = Object.values(loadDeliverables(stateDir)), it = all.find(x => x.id === id), url = waitingPr(it), c = url ? readPrs(stateDir)[url] : null, aside = setAside(it), t = readAutoTries(stateDir)[url];
  const why = aside ?? verdictHold(verdictRow(it))?.why, off = c?.auto === false && !(ownArm(t) && Date.parse(t.at) >= Date.parse(c.at));
  if (!url || !why || ['MERGED', 'CLOSED'].includes(c?.state) || (aside && (off || openPrsOf(all).has(url)))) return null;
  return holdAutoMerge(stateDir, { dlv: id, url, gh, why });
}
// Q-b-223: judge the same head autoMerge pins. Even equal ids must resolve; a queue update on top of DONE is fine.
function prHold(d, head, { review, look, git, repo = d?.data.repo, main }) {
  const row = d && verdictRow(d), tip = row?.done_tip, hold = verdictHold(row, review);
  const code = tip && head && repo ? git(repo, ['merge-base', '--is-ancestor', tip, head], { status: true, allowFail: true })?.code : null;
  if (code !== 0) {
    const why = !tip ? 'no current DONE tip recorded' : !head ? 'no PR head reported' : code === 1
      ? `PR head ${s7(head)} does not contain the current DONE tip ${s7(tip)}`
      : `cannot verify DONE tip ${s7(tip)} in PR head ${s7(head)}: commit not fetched or git unavailable`;
    return hold ? { ...hold, why: `${hold.why}; ${why}` } : { kind: 'head', why };
  }
  return hold ?? (look && rowLookHold(dlvLookRow(d, head), { ...look, git, repo, main }));
}
export const lastPrUrl = it => it.history.findLast(h => h.ev === 'pr' && h.data?.url)?.data.url ?? null;
/** owner/name of a GitHub remote URL (https or ssh), else null */
export const ghSlug = url => (String(url || '').trim().match(/github\.com[:/]+([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/) || [])[1] || null;

/**
 * Open (or reuse) the PR of each lane branch of the tested merge in wt. o: { repo, wt, branches, main, remote, stateDir, run, git, gh,
 * door ((branch, tip) -> the slop door's check of that head (doorCheck); door null = SloppaChoppa is off), riskDir (the project's folder in
 * wt, where the risk rank reads git: its paths are the signals'; default wt), auto (pr-ask S4: turn GitHub auto-merge on, policy.pr.auto_merge),
 * waitMin (policy.pr.check_wait_min: autoMerge's wait for a required check that never reports), review (hand-landing H1b: policy.merge.review -
 * the controller's verdict holds auto-merge), briefsDir (the project's briefs_dir: a hand deliverable's delivers line) }. look-pr S1: a look item's
 * deliverable without its pass verdict newer than its work commit (look.mjs rowLookHold) is held like a verdict: its PR opens, its auto-merge does not.
 * Returns [{ branch, status: opened | open | refused, url?, number?, ahead?, why, dlv?, auto?: on | wait | refused | draft | off | held (the verdict, the look), auto_why?, kind? (the refusal or auto-merge hold's kind) }].
 */
export function openPrs(o) {
  const { repo, wt, branches, main = 'main', remote = 'origin', stateDir = null, run = null, git = makeGit(), gh = makeGh(), door = null, riskDir = wt, auto = true, waitMin = checkWaitMin(), review = 'none', briefsDir } = o;
  const all = why => branches.map(branch => ({ branch, status: 'refused', kind: 'failed', why }));
  if (!branches?.length) return [{ branch: '', status: 'refused', kind: 'failed', why: 'no lane branch named (--branch)' }];
  // stat-dirty S3: a size-only line (its stored size stale, its content the index's) has nothing to commit; the status is split untrimmed (its first ` M`)
  const st = git(wt, ['status', '--porcelain', '--untracked-files=no'], { allowFail: true });
  if (st == null || dirtyLines(st.split(/\r?\n/).filter(s => s.trim()), args => git(wt, args, { allowFail: true })).length) return all(`the merge worktree ${fwd(wt)} has uncommitted changes (or is no git worktree): commit the merge first`);
  if (git(wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allowFail: true })) return all(`a merge is in progress in ${fwd(wt)}: commit or abort it first`);
  const slug = ghSlug(git(repo, ['remote', 'get-url', remote], { allowFail: true }));
  if (!slug) return all(`the ${remote} remote of ${fwd(repo)} is no GitHub repo: no PR can be opened`);
  const head = git(wt, ['rev-parse', 'HEAD']).trim();
  const dlvs = stateDir ? Object.values(loadDeliverables(stateDir)) : [], look = stateDir ? lookInputs(stateDir) : null;
  // The fetched branch may differ from the worktree the run judged. Only an explicit hand landing can reopen dropped work.
  const dropped = run && droppedIn(dlvs, { repo, main, remote }, git);
  return branches.map(branch => {
    const res = (status, why, x = {}) => ({ branch, status, why, ...x });
    git(wt, ['fetch', '--quiet', remote, `+refs/heads/${main}:refs/remotes/${remote}/${main}`, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`], { allowFail: true });
    const tip = git(wt, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${branch}`], { allowFail: true })?.trim();
    if (!tip) return res('refused', `${branch} is not on ${remote}: push the lane branch first`, { kind: 'unpushed' });
    const drop = dropped && dropped({ branch, tip });
    if (drop) return res('refused', drop, { kind: 'dropped' });
    // judged by the lane's own commits (non-merge, past main), never by a merge base: once the merge queue merged main into the branch
    // (mergeq autoUpdate) during the MERGE run, the tested merge and the tip have two merge bases and git may name the one on main
    // (solve-shack RUN-128). A merge commit brings main (or another branch's commits, which count on their own): never lane work itself
    const revs = (...not) => (git(wt, ['rev-list', ...ownRevs(tip, `refs/remotes/${remote}/${main}`, ...not)], { allowFail: true }) || '').split(/\r?\n/).filter(Boolean);
    const own = revs(), untested = revs(head);   // gitfacts ownRevs: the one definition of a lane's own commits
    if (!own.length) return res('refused', `${branch} has no commits past ${main}: nothing to land`, { kind: 'failed' });
    if (untested.length === own.length) return res('refused', `the tested merge ${s7(head)} holds none of ${branch}'s commits past ${main}`, { kind: 'failed' });
    if (untested.length) return res('refused', `${branch} has ${untested.length} commit(s) the tested merge ${s7(head)} does not hold (${untested.slice(0, 3).map(s7).join(', ')}${untested.length > 3 ? ', ...' : ''}): test them in a new MERGE run`, { kind: 'failed' });
    let slop = null;   // the PR body's SloppaChoppa line(s): the size line, the risk rank (with the project's state: its signals), the stored check's WARN list
    const risk = () => { if (!stateDir) return ''; try { return `Risk rank: ${codeRisk({ dir: riskDir, state: stateDir, base: `refs/remotes/${remote}/${main}`, head: tip }).line}.`; } catch (e) { return `Risk rank: n/a (${String(e.stderr || e.message).trim().split(/\r?\n/)[0]}).`; } };
    if (door) { let why; try { const d = door(branch, tip); why = doorWhy(d); slop = [sizeLine(sizeOfNumstat(git(wt, ['diff', '--numstat', '-z', '-M', `refs/remotes/${remote}/${main}...${tip}`]))), risk(), doorWarns(d)].filter(Boolean).join('\n\n'); } catch (e) { why = `slop check could not run: ${e.message.split(/\r?\n/)[0]}`; } if (why) return res('refused', why, { kind: 'slop' }); }
    const ahead = Number(git(wt, ['rev-list', '--count', `${head}..${tip}`], { allowFail: true }) || 0);   // merges of main only (the checks above)
    let dlv = findDlv(dlvs, repo, branch);   // RM-b-69, pr-title S1: a dropped or superseded one ended: its branch's PR is the live one's (else new work's)
    const list = gh(['pr', 'list', '--repo', slug, '--head', branch, '--base', main, '--state', 'open', '--json', 'url,number,isDraft,autoMergeRequest,title']);
    if (list.code !== 0) return res('refused', `gh pr list failed: ${list.err.trim() || 'exit ' + list.code}`, { kind: 'failed' });
    let pr = (() => { try { return JSON.parse(list.out || '[]')[0] || null; } catch { return null; } })(), status = 'open';
    // hand-landed S1 (DIR-b-35): a lane committed by hand had no run's end to create its deliverable: it gets it here, before its PR is recorded
    if (!dlv && stateDir) dlv = handDeliverable(stateDir, { repo, branch, tip, title: pr?.title || null, ...(briefsDir ? { briefsDir } : {}) });
    if (!pr) {
      const title = deliversOf(dlv) || branch;
      const body = [`Lane branch \`${branch}\`${dlv ? ` (${dlv.id}${dlv.data.lane ? `, lane ${dlv.data.lane}` : ''})` : ''}.`,
        `Norn tested it merged on ${main}: merge ${s7(head)}${run ? `, run ${run}` : ''}.`, ahead ? `The branch is ${ahead} commit(s) past that merge: merges of ${main} only.` : '', slop].filter(Boolean).join('\n\n');
      const bf = path.join(mkScratch('pr-'), 'body.md');
      fs.writeFileSync(bf, body + '\n');
      const c = gh(['pr', 'create', '--repo', slug, '--base', main, '--head', branch, '--title', title, '--body-file', bf]);
      fs.rmSync(path.dirname(bf), { recursive: true, force: true });
      if (c.code !== 0) return res('refused', `gh pr create failed: ${c.err.trim() || 'exit ' + c.code}`, { kind: 'failed' });
      const url = (c.out.match(/https:\/\/\S+\/pull\/\d+/) || [])[0];
      if (!url) return res('refused', `gh pr create printed no PR URL: ${c.out.trim()}`, { kind: 'failed' });
      pr = { url, number: Number(url.split('/').pop()) };
      status = 'opened';
    }
    if (dlv && stateDir && dlv.history.findLast?.(h => h.ev === 'pr')?.data?.url !== pr.url)
      record(stateDir, { kind: 'deliverable', ev: 'pr', id: dlv.id, by: 'launcher', data: { url: pr.url, number: pr.number, repo: slug, head: branch, base: main, merge: head, ...(run ? { run } : {}) } }, { views: false });
    if (dlv && stateDir) noteOpenPr(stateDir, pr, tip);
    // pr-ask S4: merged once its required checks passed (autoMerge); a wait or a refusal never fails merge-land (the PR is open either way) and is kept for this head.
    const vh = prHold(dlv, tip, { review, look, git, repo, main: `refs/remotes/${remote}/${main}` });
    // land-waits round 2: GitHub's auto-merge armed by Norn's own last ask is taken back first (takeBackArm); one a person armed is left on
    const prev = stateDir ? readAutoTries(stateDir)[pr.url] : null, armed = !!pr.autoMergeRequest && ownArm(prev);
    const am = vh ? { auto: 'held', auto_why: holdAutoMerge(stateDir, { dlv: dlv?.id, url: pr.url, gh, why: vh.why, head: tip, armed: !!pr.autoMergeRequest }).why } : !auto ? { auto: 'off' } : pr.isDraft ? { auto: 'draft' } : pr.autoMergeRequest && !armed ? { auto: 'on' } : (() => {
      const back = armed ? takeBackArm(stateDir, gh, pr.url, tip) : null;
      if (back && !back.off) return { auto: 'refused', auto_why: back.why };
      const a = autoMerge(gh, pr.url, { expectedHead: tip, prev, waitMin });
      if (stateDir) noteAutoTry(stateDir, pr.url, tryOf(a, tip));
      return a.on ? { auto: 'on' } : a.wait ? { auto: 'wait', auto_why: a.wait } : { auto: 'refused', auto_why: a.why }; })();
    return res(status, `${branch} -> ${slug} ${main}${ahead ? `; the branch is past the tested merge by ${main} updates only (${ahead} commit(s))` : ''}`, { url: pr.url, number: pr.number, ahead, dlv: dlv?.id ?? null, ...am, ...(vh ? { kind: vh.kind } : {}) });
  });
}

/** the words of one branch's result (the CLI's line; the brief tells the worker what each first word means) */
const AUTO_WORDS = { on: 'auto-merge on', draft: 'draft: left alone', off: 'auto-merge off (policy.pr.auto_merge)' };
export const prLine = r => r.status === 'refused' ? `NOT OPENED ${r.branch}: ${r.why}` : `PR ${r.status === 'opened' ? 'OPENED' : 'ALREADY OPEN'} ${r.url}: ${r.why}${r.dlv ? ` (recorded on ${r.dlv})` : ''}${r.auto ? `; ${r.auto === 'refused' ? `auto-merge refused: ${r.auto_why}` : r.auto === 'held' ? `auto-merge off: ${r.auto_why}` : r.auto === 'wait' ? `merge ${r.auto_why}` : AUTO_WORDS[r.auto]}` : ''}`;

/** openPrs with a project's settings (project.json deliverables), its slop door (on unless the project's switch is off; tests pass `door`) and policy.pr.auto_merge */
export function openProjectPrs(p, { wt, branches, run, git, gh, door: d } = {}) {
  const cfg = mergeConfig(p);
  const door = d !== undefined ? d : slopOn(p.policy) ? (branch, tip) => doorCheck({ state: p.state, repo: cfg.repo, branch, head: tip, projectDir: p.project_dir, main: cfg.main, remote: cfg.remote }) : null;
  return openPrs({ repo: cfg.repo, wt, branches, main: cfg.main, remote: cfg.remote, stateDir: p.state || null, run, door, riskDir: path.join(wt, subdirOf(p)), auto: autoMergeOn(p.policy), waitMin: checkWaitMin(p.policy), review: cfg.review, ...(p.briefs_dir ? { briefsDir: path.resolve(p.briefs_dir) } : {}), ...(git ? { git } : {}), ...(gh ? { gh } : {}) });
}

/**
 * pr-ask S4 (DEC-a-706): the tick's auto-merge step, after the PR questions - each open deliverable's last PR whose cached GitHub answer
 * (latchMerged, deliverables-pr.json) is OPEN with the draft / auto-merge fields, no draft (a draft is the author's "not yet": one marked ready
 * later is taken then), no auto-merge yet, and not asked for its head yet: autoMerge. b86-gaps S1: a refusal (AUTO_FILE) is asked again on
 * a new head, by merge-land, on the same head once GitHub can merge it now (MERGEABLE_NOW, a state the try was not made at: with the repository's
 * auto-merge setting off, the same `--auto` ask merges a clean PR), once its failed check was run again (rerunOf), or AUTO_RETRY_MS after it. land-waits-for-checks: a PR that waits for its
 * required checks (autoMerge's wait) is asked again every pass, so it merges on the first tick after they passed; the waits are not returned
 * (nothing happened). Policy off or a dry tick: nothing.
 * A PR missing the DONE tip or held by a refusal (or no accept under policy.merge.review = controller)
 * is never turned on, nor is one parked, dropped or superseded (setAside); one GitHub says is on is taken back (holdAutoMerge) - with
 * the policy off too - once per GitHub answer newer than the last take-back. A held try is asked again as soon as the verdict lets it.
 * look-pr S1: the same for a look item's PR without its pass verdict newer than the work commit of the head GitHub answered (look.mjs
 * rowLookHold): a new head after the verdict (a fix run, or main merged in with a change to one of the lane's own files) takes Norn's arm
 * back; a merge of main that brings none of them does not (look-pr S3); the pass after a newer pass verdict arms it.
 * land-waits round 2: an auto-merge Norn's own ask armed is taken back (ownArm, takeBackArm) and the PR judged again in the same pass.
 * -> [{ dlv, url, auto: on | refused | held (taken back: the verdict's hold, or Norn's own arm), why }]
 */
const AUTO_RETRY_MS = 60 * 60e3;   // the repository's auto-merge setting may have changed: one `gh pr merge` per refused PR per hour at most
const askAgain = (t, c, now) => !t || t.held || t.head !== c.head || !!t.wait || (!t.on && (rerunOf(c, t) || (MERGEABLE_NOW.includes(c.merge_state) && c.merge_state !== t.merge_state) || now - Date.parse(t.at) > AUTO_RETRY_MS));
export function autoMergeOpen(stateDir, { project = {}, gh = makeGh(), git = makeGit(), dry = false, pause } = {}) {
  if (dry) return [];
  const on = autoMergeOn(project.policy), { review, main, remote } = mergeConfig(project), cache = readPrs(stateDir), tries = readAutoTries(stateDir), waitMin = checkWaitMin(project.policy), out = [];
  const look = lookInputs(stateDir), all = Object.values(loadDeliverables(stateDir)), spoken = openPrsOf(all);
  for (const it of all) {
    const url = waitingPr(it), c = url ? cache[url] : null, t = tries[url], aside = setAside(it);
    if (!c || c.state !== 'OPEN' || (aside && (!c.auto || spoken.has(url)))) continue;
    spoken.add(url);
    const vh = aside ? { why: aside } : prHold(it, c.head, { review, look, git, main: `refs/remotes/${remote}/${main}` });
    if (vh) {
      const armed = !!c.auto;
      if (armed ? !(t?.back && Date.parse(t.at) >= Date.parse(c.at)) : !t?.held || t.why !== vh.why || t.head !== c.head) {
        const h = holdAutoMerge(stateDir, { dlv: it.id, url, gh, why: vh.why, head: c.head, armed });
        if (armed) out.push(h);
      }
      continue;
    }
    if (!on || typeof c.draft !== 'boolean' || c.draft) continue;
    // land-waits round 2: GitHub says auto-merge is on in an answer not older than Norn's own ask (ownArm): that ask armed it - taken back
    // and judged again now; one a person armed (or an answer from before the ask) is left alone
    const armed = c.auto && ownArm(t) && Date.parse(c.at) >= Date.parse(t.at);
    if (armed) { const back = takeBackArm(stateDir, gh, url, c.head); out.push({ dlv: it.id, url, auto: back.off ? 'held' : 'refused', why: back.why }); if (!back.off) continue; }
    else if (c.auto || !askAgain(t, c, Date.now())) continue;
    const a = autoMerge(gh, url, { expectedHead: c.head, prev: t, waitMin, pause });
    noteAutoTry(stateDir, url, tryOf(a, c.head, { merge_state: c.merge_state ?? null }));
    if (!a.wait) out.push({ dlv: it.id, url, auto: a.on ? 'on' : 'refused', why: a.why });
  }
  return out;
}

// RM-46 S6a (multi-home SPEC 4.8): a home that is not the merge leader runs no merge queue and no MERGE stage - its tick hands each lane
// whose last work run ended DONE on a pushed branch to openPrs, with the lane's own worktree as the "tested merge" (SPEC F21: its HEAD
// holds the branch's commits). The PR's GitHub CI is the test; the slop door still applies. An opened (or open) PR is noted per branch
// tip in <state>/sync/leader-prs.json, so it costs no gh call again until the lane moves; a refusal is retried and said again only when its why changes.
// land-push: a refusal is the branch's skip in mqwhy.mjs too (the deliverable and the Lanes row say it); an opened PR clears it.
// work-order W5: the run's end opens its own lane's PR with no tick (lane: that lane only; lanes.mjs landLane); the tick's pass is the sweep.
// controller-window H1b (D8): what the merge queue holds (mergeq.mjs mergeQueue: the controller's verdict at the done tip, a tip that holds dropped
// work) gets no PR here either, by the same rules and with the same kind in mq/why.json - a PR's auto-merge would land what the queue keeps out.
// look-pr S1: a look item's hold is the one hold that opens the PR (openPrs holds its auto-merge): its skip says kind look until the verdict.
// ruling-lands S1: a lane whose stopped work an in-force ruling counts done at the worktree's HEAD takes the same pass (lanepaths.mjs pathGate)
/** followerPrs(p, state, { git, gh, door, lane }) -> [{ branch, status, why, url?, lane, run, ruling? }] of the branches it tried this pass (new words only) */
export function followerPrs(p, state, { git = makeGit(), gh, door, lane = null } = {}) {
  const items = loadState(state).items, cfg = mergeConfig(p), main = cfg.main, memo = readSync(state, 'prs'), out = [], skips = {};
  const dlvs = Object.values(loadDeliverables(state)), dropped = droppedIn(dlvs, cfg, git);
  const runs = Object.values(items).filter(r => r.kind === 'run' && r.data?.lane && isWork(r.data) && !isMergeRun(r.data)).sort((a, b) => runNum(a.id) - runNum(b.id));
  const decisions = Object.values(items).filter(i => i.kind === 'decision');
  // the lane's worktree HEAD is its tested merge (SPEC F21), so it is also the tip a ruling must name
  const at = x => { const branch = x.end?.branch || x.data.branch, wt = x.data.worktree && fs.existsSync(x.data.worktree) ? x.data.worktree : null;
    return { branch, wt, tip: branch && branch !== main && wt ? git(wt, ['rev-parse', 'HEAD'], { allowFail: true })?.trim() : null }; };
  const home = homeOf(state)?.id;
  for (const l of Object.values(items)) {
    const name = l.kind === 'lane' ? laneNameIn(l.id, home) : null;
    if (!name || (lane && name !== lane)) continue;
    const gate = pathGate(l, runs.filter(r => r.data.lane === name), decisions, at);   // lanepaths.mjs: archived lanes, a ruled stopped run
    if (!gate?.tip) continue;
    const { run: r, branch, wt, tip, ruling } = gate, was = memo[branch], ruled = ruling ? { ruling } : {};
    if (was?.tip === tip && was.status !== 'refused') continue;
    const d = dlvs.findLast(x => x.state === 'open' && x.data.branch === branch && sameRepo(x.data.repo, cfg.repo));
    const vh = d && verdictHold(verdictRow(d), cfg.review), dw = !vh && pathDrop(gate, dlvs, dropped), hold = vh || (dw && { kind: 'dropped', why: dw });
    if (hold) { if (!(was?.tip === tip && was.why === hold.why)) out.push({ branch, status: 'refused', why: hold.why, lane: name, run: r.id, ...ruled }); memo[branch] = { tip, status: 'refused', why: hold.why }; skips[branch] = { tip, kind: hold.kind, why: hold.why }; continue; }
    const [x] = openProjectPrs(p, { wt, branches: [branch], run: r.id, git, ...(gh ? { gh } : {}), ...(door !== undefined ? { door } : {}) });
    if (!(was?.tip === tip && was.why === x.why)) out.push({ ...x, lane: name, run: r.id, ...ruled });
    memo[branch] = { tip, status: x.status, why: x.why, ...(x.url ? { url: x.url } : {}) };
    if (x.status === 'refused') skips[branch] = { tip, kind: x.kind, why: x.kind === 'unpushed' ? `not pushed at ${tip.slice(0, 7)}: the tick's path to main pushes it, then its PR opens` : `PR not opened: ${x.why}` };
    else skips[branch] = x.kind === 'look' ? { tip, kind: 'look', why: x.auto_why } : null;
  }
  writeSync(state, 'prs', memo);
  noteMqWhy(state, skips, { by: 'pr' });
  return out;
}
