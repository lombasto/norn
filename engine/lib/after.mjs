// NORN-WATCH S4: triggers as records. A queued run's `after: [{kind, id, state}]` conditions and `inputs: [DLV ids]`, parsed at
// queue time and evaluated by fillPass (fill.mjs) on every fill, by the digest (sec. 2) and the META-QUEUE view. Conditions name
// records of the SAME state dir (ids are per state). Level-triggered: a condition is evaluated from the records every time.
import { loadState, fold, readEvents, recordsFile } from './records.mjs';
import { condText } from './queuewords.mjs';
import { NID, idNum } from './nid.mjs';
import { CONTINUES } from './runchain.mjs';
import { deciding, relaunchable } from './handoffs.mjs';
import fs from 'node:fs';
import { makeGit, workOnMain } from './dlvgit.mjs';
import { dlvMerged, lastEv } from './dlvmerge.mjs';
import { gitDirs, refSha, memo } from './gitfacts.mjs';

// git-perf S1: the landing rule (workOnMain, dlvMerged) asks ~16 git questions, and a queued run waiting on RUN-x:merged / dlv:DLV-n
// asked them again in every walk. The answer is memoized (gitfacts memo: per process and in <common>/norn-memo.json) under every
// input it reads - the head, main's and origin main's shas, the extra key (a DLV's branch shas and history) - so any move asks again.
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
const landed = git => (repo, main, extra, fn) => {
  const known = () => { const f = git.failed, v = fn(); return v || git.failed === f ? v : undefined; }, k = landKey(repo, main, extra);   // undefined: not memoized
  return !!(k ? memo(k.common, `land ${k.key}`, known) : known());
};

// kind -> { prefix, default state, allowed states }
export const AFTER_KINDS = {
  q: { prefix: 'Q-', def: 'answered', states: ['answered', 'applied'] },
  dlv: { prefix: 'DLV-', def: 'merged', states: ['merged'] },
  run: { prefix: 'RUN-', def: 'done', states: ['done', 'ended', 'merged', 'reviewed'] },   // merged: META-GTP-DAG piece 1; reviewed: META-DOD 3
  dir: { prefix: 'DIR-', def: 'done', states: ['done'] },
};
export class AfterError extends Error {}

/** "q:Q-50:answered,dlv:DLV-19" -> [{kind, id, state}] (the state defaults per kind); throws AfterError on a bad term. */
export function parseAfter(s) {
  if (s === undefined || s === null || s === '') return [];
  return String(s).split(',').map(t => t.trim()).filter(Boolean).map(t => {
    const [kind, id, state, ...more] = t.split(':');
    const k = AFTER_KINDS[kind];
    if (!k || more.length) throw new AfterError(`--after ${JSON.stringify(t)}: want kind:id[:state], kind ${Object.keys(AFTER_KINDS).join(' | ')}`);
    if (!new RegExp(`^${NID(k.prefix.slice(0, -1))}$`).test(id || '')) throw new AfterError(`--after ${JSON.stringify(t)}: ${kind} needs a ${k.prefix}n id`);
    const st = state || k.def;
    if (!k.states.includes(st)) throw new AfterError(`--after ${JSON.stringify(t)}: ${kind} state is ${k.states.join(' | ')}`);
    return { kind, id, state: st };
  });
}
/** "DLV-19,DLV-20" -> ['DLV-19', 'DLV-20'] */
export function parseInputs(s) {
  if (s === undefined || s === null || s === '') return [];
  const ids = String(s).split(',').map(t => t.trim()).filter(Boolean);
  for (const id of ids) if (!new RegExp(`^${NID('DLV')}$`).test(id)) throw new AfterError(`--inputs ${JSON.stringify(id)}: want DLV-n ids`);
  return ids;
}

/** Every named record must exist in the state dir now (a typo would otherwise wait forever), and a run condition other than ended must not
 *  name a run withdrawn with nothing that continues it (after-chain S1: it could never be met - the dependant would only be held); throws
 *  AfterError. */
export function checkRefs(stateDir, after = [], inputs = []) {
  const items = loadState(stateDir).items;
  const dlv = fold(readEvents(recordsFile(stateDir, 'deliverable'))).items;
  for (const c of after) if (!(c.kind === 'dlv' ? dlv : items)[c.id]) throw new AfterError(`--after ${condText(c)}: ${c.id} does not exist in ${stateDir}`);
  for (const c of after.filter(x => x.kind === 'run' && x.state !== 'ended')) {
    const seen = new Set(), tip = follow(items, items[c.id], seen);
    if (tip.state === 'withdrawn' && !successorOf(items, tip, seen)) throw new AfterError(`--after ${condText(c)}: ${c.id} ${tip.id === c.id ? '' : `(via ${tip.id}) `}was withdrawn`
      + `${tip.withdraw?.why ? ` (${tip.withdraw.why})` : ''} and no run continues it: it can never be met - name the run that does the work`);
  }
  for (const id of inputs) if (!dlv[id]) throw new AfterError(`--inputs ${id}: does not exist in ${stateDir}`);
}

// after-chain S1 (MAIL-a-684: 17 Sappers runs queued for days behind a run whose work went on under another id): THE successor walk of a
// run, every reader's (makeEval, plan.mjs). A live run or one that ended DONE is the end; else its forward link - its fill (fill.next),
// its re-queue (withdraw.next, norn requeue), its resume (resume.next: a HANDOFF's auto-resume, a lost run's relaunch, a nudge) - else the
// newest run that names it as the run it continues (runchain.mjs CONTINUES, the one list of those fields - a hand resume with --parent after a refused
// auto-resume, a limit re-queue, a fallback, a resume whose forward event was never written), followed to the end.
const LIVE = ['queued', 'running', 'claimed'];   // claimed: a node runs it (META-GTP-FED)
// RUN-n -> the newest run naming it, built once per records map (a fold is a new object on every change; buildPlan follows every run of a
// group): a helper / check-in naming it as parent is its work, not its continuation
const BACK_IX = new WeakMap();
function backIndex(runs) {
  const ix = new Map(), put = (p, x) => { if (!ix.has(p) || idNum(x.id) > idNum(ix.get(p).id)) ix.set(p, x); };
  for (const x of Object.values(runs).filter(x => x.kind === 'run' && x.data?.role !== 'helper' && x.data?.kind !== 'checkin')) new Set(CONTINUES.map(k => x.data?.[k]).filter(p => p && p !== x.id)).forEach(p => put(p, x));
  return ix;
}
const backOf = (runs, r) => { if (!BACK_IX.has(runs)) BACK_IX.set(runs, backIndex(runs)); return BACK_IX.get(runs).get(r.id) ?? null; };
// road-match S2: the walk as a list - r and each run after it, in order (the road fold reads every run of the chain as the item's work)
/** chain(runs { RUN-n: run }, r, seen) -> [r, ..., the run r became]; [] when r is none or seen */
export function chain(runs, r, seen = new Set()) {
  const out = [];
  while (r && !seen.has(r.id)) {
    seen.add(r.id); out.push(r);
    if (LIVE.includes(r.state) || (r.state === 'exited' && r.end?.outcome === 'done')) break;
    let n = null;
    if (r.state === 'filled' && r.fill?.next) {
      n = runs[r.fill.next];   // META-GTP-FED: filled by a node's done claim = its run ended there with the claim's outcome + head
      if (!n && r.fill.node) { out.push({ ...r, id: r.fill.next, state: 'exited', end: { outcome: r.fill.outcome ?? 'crash', head: r.fill.head }, node: r.fill.node }); break; }
    } else if (r.state === 'withdrawn' && r.withdraw?.next) n = runs[r.withdraw.next];
    else if (r.resume?.next) n = runs[r.resume.next];
    r = n ?? backOf(runs, r);
  }
  return out;
}
export function follow(runs, r, seen) { return chain(runs, r, seen).at(-1) ?? r; }
// look-pr S5 (RM-b-99 / PR #825: norn run --queue --item linked run:RUN-b-2801, its fill started RUN-b-2806 and no reader matched the DONE
// run to the link, so a look item's PR merged unheld): the run a run: link stands for, by the one walk above - the id itself when it has no record
/** linkTip(runs { RUN-n: run }, id) -> the id of the run the linked run became (follow) */
export const linkTip = (runs, id) => (runs?.[id] ? follow(runs, runs[id]).id : id);

/**
 * makeEval(stateDir, { git, items }) -> (cond, self) => { met: bool, gone: why | null }. gone = the condition can no longer be met (Q withdrawn /
 * superseded, run killed / lost / withdrawn / ended not DONE, DLV dropped, DIR revoked / superseded). self: the queued run that waits, never the run its
 * own condition waits for: a stage queued again after the run it replaces waited for itself for 66 min, "waits for RUN-b-3271 to finish" (16 December). Records are read once per evaluator.
 * The real git's landing answers are memoized (landKey); an injected one (a test's) is asked every time.
 */
export function makeEval(stateDir, { git = makeGit(), items = null } = {}) {
  const ask = git.real ? landed(git) : (repo, main, extra, fn) => fn();
  let dlv = null;
  const recs = () => (items ??= loadState(stateDir).items);
  const dlvs = () => (dlv ??= fold(readEvents(recordsFile(stateDir, 'deliverable'))).items);
  // META-GTP-DAG piece 1 + META-AUTONOMY R1: a DONE run is merged once its WORK is on the project's main (workOnMain: ancestry, else
  // patch-id equivalence - robust to a rebase / squash / merge-queue rebase), or its deliverable was superseded (the work landed another
  // way). The repo = the run's DLV (its common dir: the worktree may be removed after the merge), else the worktree. after-chain S1: else
  // its deliverable's own rule (dlvLanded: latched by its PR, landed by git or its history, its change on main as content) - a run is
  // merged whenever its deliverable is, however the work got there (an outside merge, a merge that resolved a conflict)
  const dlvLanded = d => {
    const dd = d.data, gd = gitDirs(dd.repo || ''), br = r => (gd ? refSha(gd.common, r) : null);
    const extra = `dlv ${d.id} ${lastEv(d, ['done'])?.data?.tip || dd.tip} ${br(`refs/heads/${dd.branch}`)} ${br(`refs/remotes/origin/${dd.branch}`)} ${d.history.length}`;
    return ask(dd.repo || '', 'main', extra, () => dlvMerged(d, { git }).merged);   // DLV-MERGED-TRUTH: the one rule (dlvmerge.mjs)
  };
  const merged = r => {
    const d = Object.values(dlvs()).find(x => x.data.run === r.id || x.history.some(h => h.ev === 'done' && h.data?.run === r.id));
    if (d?.state === 'superseded') return { met: true, gone: null };
    if (d?.state === 'dropped') return { met: false, gone: `${d.id} dropped` };   // RM-b-69: ended, its work never lands
    const head = r.end?.head;
    if (!head) return { met: false, gone: `${r.id} ended done with no head sha evidence` };
    const repo = [d?.data.repo, r.data.worktree].find(p => p && fs.existsSync(p));
    if (!repo) return { met: false, gone: `${r.id}: no repo to check (DLV / worktree gone)` };
    const main = d?.data.main || 'main';
    return { met: ask(repo, main, `wom ${head}`, () => workOnMain(repo, head, main, { git })) || (!!d && dlvLanded(d)), gone: null };
  };
  return (c, self = null) => {
    if (c.kind === 'dlv') {
      const d = dlvs()[c.id];
      if (!d) return { met: false, gone: `${c.id} does not exist` };
      if (d.state === 'superseded') return { met: true, gone: null };
      if (d.state === 'dropped') return { met: false, gone: `${c.id} dropped` };
      return { met: dlvLanded(d), gone: null };
    }
    const all = recs(), it = all[c.id];
    if (!it) return { met: false, gone: `${c.id} does not exist` };
    if (c.kind === 'q') {
      if (['withdrawn', 'superseded'].includes(it.state)) return { met: false, gone: `${c.id} ${it.state}` };
      return { met: c.state === 'applied' ? it.state === 'applied' : ['answered', 'applied'].includes(it.state), gone: null };
    }
    if (c.kind === 'dir') {
      if (['revoked', 'superseded'].includes(it.state)) return { met: false, gone: `${c.id} ${it.state}` };
      return { met: it.state === 'done', gone: null };
    }
    // run (META-AUTONOMY R1: the run FAMILY - fills, resumes, re-queues, then the newest later run of the same lane + stage)
    const seen = new Set(self ? [self] : []);
    let r = follow(all, it, seen);
    // a run that just handed off goes on as soon as its supervisor starts the next session, a dead one at Norn's next tick: live, never "ended handoff"
    // or "lost", which asked for a ruling (RUN-b-1408 was held 6 min for one behind a run Norn relaunched by itself)
    const live = x => LIVE.includes(x.state) || deciding(x) || relaunchable(x);
    const landed = () => [...seen].some(id => all[id]?.landed);   // a check-in's ruling "counted merged" (norn runs landed)
    if (landed()) return { met: true, gone: null };
    if (live(r)) return { met: false, gone: null };
    if (c.state === 'ended') return { met: true, gone: null };
    // META-DOD 3: a plan review is settled once it ended and the check-in reviewed it, or it ended DONE with no findings (critique.mjs)
    if (c.state === 'reviewed') return { met: !!r.review || (r.end?.outcome === 'done' && r.end?.critique?.findings === 0), gone: null };
    const first = r;
    for (let succ; !(r.state === 'exited' && r.end?.outcome === 'done') && !live(r) && (succ = successorOf(all, r, seen));) {
      r = follow(all, succ, seen);
      if (landed()) return { met: true, gone: null };
    }
    if (live(r)) return { met: false, gone: null };
    if (r.state === 'exited' && r.end?.outcome === 'done') return c.state === 'merged' ? merged(r) : { met: true, gone: null };
    r = first;
    const how = r.state === 'exited' ? `ended ${r.end?.outcome}` : r.state;
    return { met: false, gone: `${c.id} ${r.id === c.id ? '' : `(via ${r.id}) `}${how}` };
  };
}

// META-AUTONOMY R1 cause 2/3: a run that ended without its work (stopped / killed / withdrawn ...) is continued by the NEWEST later run of
// the same lane + stage (a re-dispatch, another round) in this state dir; a run with no stage has no such successor. -> run item | null
export function successorOf(runs, r, seen = new Set()) {
  const { lane, stage } = r.data ?? {};
  if (!lane || !stage) return null;
  return Object.values(runs).filter(x => x.kind === 'run' && !seen.has(x.id) && idNum(x.id) > idNum(r.id) && x.data.lane === lane && x.data.stage === stage
    && x.data.kind !== 'checkin' && x.data.role !== 'helper' && !(x.state === 'withdrawn' && !x.withdraw?.next)).sort((a, b) => idNum(b.id) - idNum(a.id))[0] ?? null;
}
