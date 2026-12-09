// META-CATCH S2 (owner 2026-11-17, case b: a LOOK item judged by numeric checks while its picture stood still for 5 days): picture
// proof for look items. A roadmap item with proof form `look` (norn road edit --proof look --views ..) needs (1) a Look: line (the
// before / after sheet) in a brief of round >= policy.look.min_round and in every brief of a policy.look.stages stage (norn run
// refuses, exit 6), (2) a DONE run of the row naming an existing image newer than its start (norn done --look); a later round that
// names none keeps it (look-pr S6: PRs #817, #819, #821), (3) a look verdict
// (pass + image, by controller, check-in or owner) newer than the deliverable's work commit - (2) and (3) are the merge queue's entry
// check. The work commit (look-pr S3) is the head, or under merges of main that bring none of the lane's own files (the queue's update)
// the first commit below them on the first-parent line: such a merge changes nothing of the look. Norn checks existence and order only,
// never the picture: who looks is a role. Rules as data: policy.look over the defaults.
import fs from 'node:fs';
import { POLICY_DEFAULTS } from './policy.mjs';
import { fold, readEvents, recordsFile } from './records.mjs';
import { linksOf, loadRoadmap } from './roadmap.mjs';
import { linkTip } from './after.mjs';

const fwd = p => String(p ?? '').replace(/\\/g, '/');
const ms = s => Date.parse(s ?? '') || null;
const mtimeOf = (f, stat) => { try { return stat(f).mtimeMs; } catch { return null; } };

/** policy.look over the defaults: { stages (first words of the gated stages, any case), min_round } */
export const lookPolicy = policy => ({ ...POLICY_DEFAULTS.look, ...(policy?.look || {}) });

/** a brief's Look: line value (first one; quotes / backticks off), or null when it has none or an empty one */
export function lookLine(text) {
  for (const l of String(text ?? '').split(/\r?\n/)) {
    const m = l.match(/^\s*(?:[-*]\s+)?Look:[ \t]*(.*?)\s*$/);
    if (m) return m[1].replace(/^[`'"]+|[`'"]+$/g, '').trim() || null;
  }
  return null;
}

/** the open look items a run belongs to: its --item, and every item that links its lane */
export function lookItemsFor(R, { item, lane } = {}) {
  return Object.values(R.items).filter(n => n.state === 'open' && n.proof === 'look' && (n.id === item || (lane && linksOf(n.links).lane.includes(lane))));
}

const stageWord = s => String(s ?? '').trim().split(/[\s\-_:]+/)[0].toUpperCase();
/** the Look: gate of norn run -> the refusal text, or null (no look item, not a gated round / stage, or the line is there) */
export function lookBriefRefusal({ items, text, brief, stage, round, policy }) {
  if (!items?.length) return null;
  const p = lookPolicy(policy), gated = p.stages.map(s => String(s).toUpperCase()).includes(stageWord(stage)), r = Number(round ?? 1);
  if (!gated && !(r >= p.min_round)) return null;
  if (lookLine(text)) return null;
  const why = gated ? `a ${stageWord(stage)} brief` : `round ${r}`;
  return `brief ${fwd(brief)} lacks the Look: line (${why} of ${items.map(n => `${n.id} is a look item (views ${(n.views || []).join(', ') || '-'})`).join('; ')}): `
    + 'add Look: <the before / after sheet path> - the picture at the item\'s views the round is judged by';
}

/** the look items whose links reach a deliverable row (its DLV, branch, lane or any of its DONE runs); runs = the run fold { RUN-n: run }: a run:
 *  link reaches the run it became (linkTip: a queued id the fill started under another, look-pr S5 RM-b-99 / PR #825) */
export function rowLookItems(nodes, row, runs = {}) {
  return nodes.filter(n => n.state === 'open' && n.proof === 'look').filter(n => {
    const L = linksOf(n.links);
    return L.dlv.includes(row.id) || (row.branch && L.branch.includes(row.branch)) || (row.lane && L.lane.includes(row.lane)) || (row.runs?.length > 0 && L.run.some(id => row.runs.includes(id) || row.runs.includes(linkTip(runs, id))));
  });
}

const endMs = r => ms((r.history || []).findLast(x => x.ev === 'end')?.ts) ?? ms(r.updated) ?? 0;
/** a row's picture proof over its DONE run records (history order): the newest by end time that ended done naming a picture is judged - its
 *  image exists and is newer than its start -> { ok, run, image } | { ok: false, why }; none named one: the last run's reason. look-pr S6 (PRs
 *  #817, #819, #821): a later round that names no picture (a CSS rule, two test files) changes nothing - the verdict dates the head */
export function doneProof(runs, { stat = fs.statSync } = {}) {
  const named = runs.reduce((b, r) => (r?.end?.outcome === 'done' && r.end.look && (!b || endMs(r) >= endMs(b)) ? r : b), null);
  return endProof(named ?? runs.at(-1), stat);
}
function endProof(run, stat) {
  if (!run) return { ok: false, why: 'no DONE run recorded for it' };
  const out = run.end?.outcome;
  if (out !== 'done') return { ok: false, why: `${run.id} ended ${out ?? run.state}, not done` };
  const img = run.end.look;
  if (!img) return { ok: false, why: `${run.id} ended done without a look image (norn done --look <image>)` };
  const m = mtimeOf(img, stat), start = ms((run.history || []).find(x => x.ev === 'start')?.ts) ?? ms(run.created);
  if (m === null) return { ok: false, why: `${run.id}: look image ${fwd(img)} does not exist` };
  if (start !== null && !(m > start)) return { ok: false, why: `${run.id}: look image ${fwd(img)} is older than the run's start (${new Date(start).toISOString()})` };
  return { ok: true, run: run.id, image: fwd(img) };
}

/**
 * The merge queue's entry check for one row of a look item -> null (it may enter) | the hold reason. item = the folded roadmap node
 * (its latest verdict), runs = the row's DONE run records (doneProof), headMs = the commit time of the row's work commit (whole seconds, as git keeps
 * it), work = { sha, merges } when merges of main above it were passed (workCommit), else the work commit is the head.
 */
export function lookHold(row, { item, runs, headMs, work = null, stat = fs.statSync }) {
  const pre = `${item.id} look: `, p = doneProof(runs, { stat });
  if (!p.ok) return `${pre}unproven done: ${p.why}`;
  const v = item.verdict;
  if (!v) return `${pre}no look verdict (norn road verdict ${item.id} pass|fail --image <sheet>)`;
  if (headMs === null || headMs === undefined) return `${pre}the head of ${row.id} has no commit time`;
  // the head time is whole seconds: a verdict counts as newer only from the next second on
  if (!(ms(v.ts) >= Math.floor(headMs / 1000) * 1000 + 1000)) return `${pre}the verdict (${v.ts}) is older than ${work?.merges ? `${work.sha.slice(0, 7)} (${new Date(headMs).toISOString()}), the newest commit of ${row.id}'s own work under ${work.merges} merge(s) of main` : `the head of ${row.id} (${new Date(headMs).toISOString()})`}: look again`;
  if (v.verdict !== 'pass') return `${pre}the latest verdict is ${v.verdict} (${v.by} ${v.ts})`;
  if (mtimeOf(v.image, stat) === null) return `${pre}the verdict image ${fwd(v.image)} does not exist`;
  return null;
}

// look-pr S1 (RM-b-99: its stages ended DONE and pushed, and Norn opened no PR - the queue kept the row out and only a landing opens one,
// so the controller opened #757 and #765 by hand after its verdict): the look hold of a row in one place for every step that reads it.
// The merge queue keeps the row out of its update and batch (mergeq.mjs, kind look in mq/why.json) yet lands it to its PR; openPrs opens
// that PR with auto-merge held; the tick's auto-merge step never arms it and takes an arm back. The checks run while the controller looks.
/** the inputs of rowLookHold, read once per pass: { looks (the roadmap's look items), runs (the run fold { RUN-n: run }; read only when there is a look item) } */
export function lookInputs(stateDir) {
  const looks = Object.values((() => { try { return loadRoadmap(stateDir).items; } catch { return {}; /* no roadmap to read: no look item, so nothing is held by one */ } })()).filter(n => n.proof === 'look');
  return { looks, runs: looks.length ? fold(readEvents(recordsFile(stateDir, 'run'))).items : {} };
}
/** a deliverable's DONE runs since its last merge: the create's and each done event's run after the last merged event (all of them with
 *  none), in history order; the fold keeps only the last done (look-pr S6) */
export function dlvRuns(d) {
  const h = d.history || [];
  return [...new Set(h.slice(h.findLastIndex(x => x.ev === 'merged') + 1).filter(x => x.ev === 'create' || x.ev === 'done').map(x => x.data?.run).filter(Boolean))];
}
/** a deliverable record as rowLookHold's row at a tip (runs: dlvRuns) */
export const dlvLookRow = (d, tip) => ({ id: d.id, branch: d.data.branch, lane: d.data.lane ?? null, runs: dlvRuns(d), repo: d.data.repo, tip });
// look-pr S3 (DLV-b-271: the queue's update merged 38 files of main a minute after the verdict, none of the lane's 12, and its arm was
// taken back): a merge M = P1 + P2 is passed when it has two parents, P2 is on main, and no file it brought (P1..M) is one of the lane's own
// (merge-base(P1, P2)..P1). Judged by parents and files only, never by the queue's words in its message. A git answer that fails: not passed
export const LOOK_MERGES_MAX = 8;
const names = out => out === null || out === undefined ? null : new Set(String(out).split(/\r?\n/).filter(Boolean));
function mainMergeOf(repo, m, [p1, p2, ...more], { git, main }) {
  if (!p2 || more.length || git(repo, ['merge-base', '--is-ancestor', p2, main], { allowFail: true }) === null) return false;
  const base = git(repo, ['merge-base', p1, p2], { allowFail: true })?.trim(), brought = names(git(repo, ['diff', '--name-only', p1, m], { allowFail: true }));
  const own = base && brought ? names(git(repo, ['diff', '--name-only', base, p1], { allowFail: true })) : null;
  return !!own && ![...brought].some(f => own.has(f));
}
/** the row's work commit from its tip: past at most LOOK_MERGES_MAX merges of main (main = its ref; none passed without it) -> { sha, ct (s), merges }; one git call for a plain head */
export function workCommit(repo, tip, { git, main = null }) {
  for (let sha = tip, merges = 0; ; merges++) {
    const [ct, ...par] = String(git(repo, ['show', '-s', '--format=%ct %P', sha], { allowFail: true }) || '').trim().split(/\s+/);
    if (!main || merges >= LOOK_MERGES_MAX || par.length < 2 || !mainMergeOf(repo, sha, par, { git, main })) return { sha, ct: Number(ct), merges };
    sha = par[0];
  }
}
/** row: { id (DLV), branch, lane, runs (dlvRuns), tip, repo? } -> { kind: 'look', tip, why } | null; dated by the tip's work commit (workCommit; main = the main ref) */
export function rowLookHold(row, { looks, runs, git, repo, main = null }) {
  const lk = looks.length ? rowLookItems(looks, row, runs) : [];
  if (!lk.length) return null;
  const w = row.tip ? workCommit(row.repo || repo, row.tip, { git, main }) : { ct: NaN, merges: 0 };
  const why = lk.map(n => lookHold(row, { item: n, runs: (row.runs || []).map(id => runs[id]), headMs: w.ct > 0 ? w.ct * 1000 : null, work: w })).filter(Boolean);
  return why.length ? { kind: 'look', tip: row.tip ?? null, why: why.join('; ') } : null;
}
