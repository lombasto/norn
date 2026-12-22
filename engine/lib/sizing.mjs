// WORK-SIZING S1 (RM-25): does a lane stage's context mark fit its work. sizeOfRun measures one claude session from its transcript
// trace (standing.mjs transcriptTrace: tailed + cached, so a dashboard poll never reads a transcript twice): the context of its first
// request (floor), of its first real edit, its peak and end, its requests and its `git commit` calls. stageSizes lists the sessions of
// a lane stage with that size (the end record's ctx, else measured live), the marks recorded on the run at launch (ctx_marks) and the
// orders sent; verdict judges them (WORK-SIZING.md 4.1). Readers: the supervisor's end write (end.ctx), `norn size`; the pages from S2.
// usage-context S4 (RM-a-102): startupNeed reads the context a stage needs before and through its work from its peers, rowFor the smallest
// policy.context row of the role whose no-new-step mark covers it: a mark below the peers' first edit thrashes by construction. A signal
// (norn size, the thrashing words), never a launch change; dyn-effort's picker calls the same two when it lands (one picker).
// usage-context S3 (RM-a-102): hand-off churn - what a hand-off costs beyond the work: the continuation's context before its first work edit
// (startup_cr, re-reading what its predecessor already had) + the predecessor's context at or past the no-new-step mark it ran under (tail_cr:
// requests that may start no new step). churnOf is pure; runChurn sizes both sessions from their transcripts. Readers: norn size, norn usage.
// usage-context S5 (RM-a-102): stage size at queue time - predictTurns reads a brief's peers' turns (S3's end.ctx.requests: the lane's stages of its
// kind, a hand-off chain summed, else the agent + class's runs) as median + p75; splitLine is one line over policy.sizing.split_turns. A line, never a
// refusal. Readers: norn run (the launch line), digest.mjs (the split? row).
import path from 'node:path';
import { loadState, fold, readEvents, recordsFile } from './records.mjs';
import { transcriptTrace, runTranscript } from './standing.mjs';
import { POLICY_DEFAULTS, withDefaults, merged } from './policy.mjs';
import { readJsonS } from './fsnap.mjs';
import { kTok, ctxLimits, ctxRole } from './ctxlimit.mjs';
import { pctOf } from './progress.mjs';
import { median } from './plan.mjs';
import { endEv } from './runchain.mjs';

const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];
const COMMIT = /\bgit\s+(?:-[cC]\s+\S+\s+)*commit\b/;
const norm = p => { const r = path.resolve(String(p)).replace(/\\/g, '/'); return process.platform === 'win32' ? r.toLowerCase() : r; };
const inside = (dir, p) => { const d = norm(dir).replace(/\/$/, '') + '/'; return norm(p).startsWith(d); };
const isCommit = (name, arg) => (name === 'Bash' || name === 'PowerShell') && COMMIT.test(String(arg ?? ''));
/** an edit that is the work itself: not the run's own notes folder, not a hand-off file (writing those is the end of a session, not work) */
const isWorkEdit = (name, arg, notesDir) => EDIT_TOOLS.includes(name) && !!arg && !(notesDir && inside(notesDir, arg)) && !/hand-?off/i.test(path.basename(String(arg)));

const sum = xs => xs.reduce((a, x) => a + x, 0);
/**
 * one transcript -> { floor, first_edit, peak, end, requests, commits, startup_cr, tail_cr? } (tokens; first_edit null = no edit) | null (no request
 * yet). startup_cr: the context summed over the requests before the one that made the first work edit (all of them: no edit). tail_cr, only with
 * mark_k (a no-new-step mark, k): the context summed over the requests at or past it (one after a compaction, back under it, is not)
 */
export function sizeOfRun(transcriptFile, { notesDir = null, cache = new Map(), mark_k = null } = {}) {
  const t = transcriptFile ? transcriptTrace(transcriptFile, cache) : null;
  if (!t?.reqs?.length) return null;
  const ix = t.uses.find(([, n, a]) => isWorkEdit(n, a, notesDir) || isCommit(n, a))?.[0];
  return { floor: t.reqs[0], first_edit: ix === undefined ? null : t.reqs[Math.max(0, ix)], peak: Math.max(...t.reqs), end: t.reqs[t.reqs.length - 1],
    requests: t.reqs.length, commits: t.uses.filter(([, n, a]) => isCommit(n, a)).length, startup_cr: sum(t.reqs.slice(0, ix === undefined ? t.reqs.length : Math.max(0, ix))),
    ...(Number.isFinite(mark_k) ? { tail_cr: sum(t.reqs.filter(c => c >= mark_k * 1000)) } : {}) };
}
const notesDirOf = d => (d.notes ? path.dirname(String(d.notes)) : null);

/**
 * The churn of one session -> { startup_cr, tail_cr, churn } (tokens). run / prev: { size (sizeOfRun; prev's with tail_cr against its own
 * no-new-step mark), marks (ctx_marks) }. No predecessor: 0 (a first session's start-up is the work's own). A part not known (no transcript,
 * marks not recorded) is null and counts 0 in churn
 */
export function churnOf(run, prev) {
  if (!prev) return { startup_cr: 0, tail_cr: 0, churn: 0 };
  const s = run?.size?.startup_cr ?? null, t = prev.marks ? prev.size?.tail_cr ?? null : null;
  return { startup_cr: s, tail_cr: t, churn: (s ?? 0) + (t ?? 0) };
}
/** the churn of run item r whose predecessor (its resume_of) is item prev, read from their transcripts (an end record's ctx carries no tail:
 *  the mark is the predecessor's) -> churnOf. o: { projectsDir, cache } */
export function runChurn(r, prev, o = {}) {
  if (!prev) return churnOf(null, null);
  const cache = o.cache || new Map(), marks = prev.data?.ctx_marks ?? null;
  const size = (x, mark_k) => { const f = runTranscript(x, o); return f ? sizeOfRun(f, { notesDir: notesDirOf(x.data || {}), cache, mark_k }) : null; };
  return churnOf({ size: Number.isFinite(r.end?.ctx?.startup_cr) ? r.end.ctx : size(r) }, { size: marks ? size(prev, marks.no_new_step_k) : null, marks });
}

/**
 * The sessions of lane `lane` stage `stage` of `state` in start order (stage absent = the stage of the lane's last run) -> { lane, stage,
 * sessions: [{ run, created, live, outcome, size, marks, orders, resume_of, churn }] }. size = the end record's ctx, else measured now from the transcript;
 * marks = the run's start record ctx_marks (null for a run started before WORK-SIZING S1: never today's policy); churn = runChurn (null: not
 * measured). o: { projectsDir, cache }
 */
export function stageSizes(state, { lane, stage } = {}, o = {}) {
  const started = r => r.history?.some(h => h.ev === 'start');   // a queue record that was filled is no session (its fill is)
  const items = loadState(state).items, runs = Object.values(items).filter(r => r.kind === 'run' && r.data?.lane === lane && started(r)).sort((a, b) => String(a.created).localeCompare(String(b.created)));
  const st = stage ?? runs.at(-1)?.data.stage ?? null, cache = o.cache || new Map();
  return { lane, stage: st, agent: runs.at(-1)?.data.agent ?? null, role: runs.length ? ctxRole(runs.at(-1).data) : null,
    sessions: runs.filter(r => (r.data.stage ?? null) === st).map(r => sessionOf(state, r, o, cache, items)) };
}
function sessionOf(state, r, o, cache, items = {}) {
  const d = r.data, end = r.end || null, live = r.state === 'running';
  let size = end?.ctx ?? null;
  if (!size && o.measure !== false) { const f = runTranscript(r, o); size = f ? sizeOfRun(f, { notesDir: notesDirOf(d), cache }) : null; }
  return { run: r.id, created: r.created, live, outcome: end?.outcome ?? (live ? 'running' : null), size, marks: d.ctx_marks ?? null,
    orders: readJsonS(path.join(state, 'ctx', `${r.id}.json`))?.sent ?? [], resume_of: d.resume_of ?? null,
    churn: o.measure === false ? null : runChurn(r, items[d.resume_of] ?? null, { ...o, cache }) };
}
/** the hand-off chains among sessions (stageSizes, start order) -> [{ runs (first to last), churn (its continuations' summed) }], 2+ sessions each */
export function chainsOf(sessions) {
  const by = new Map(sessions.map(x => [x.run, x])), root = x => { let y = x; for (const seen = new Set(); y.resume_of && by.has(y.resume_of) && !seen.has(y.run);) { seen.add(y.run); y = by.get(y.resume_of); } return y.run; };
  const g = new Map();
  for (const x of sessions) { const k = root(x); if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
  return [...g.values()].filter(c => c.length > 1).map(c => ({ runs: c.map(x => x.run), churn: sum(c.map(x => x.churn?.churn ?? 0)) }));
}
/** the last `n` ended sessions of agent `agent` in any lane, sized from their end records only (an agent has hundreds of runs: no transcript read) */
export function agentSizes(state, agent, n = 20) {
  if (!agent) return [];
  const runs = Object.values(loadState(state).items).filter(r => r.kind === 'run' && r.data?.agent === agent && r.end?.ctx).sort((a, b) => String(a.created).localeCompare(String(b.created)));
  return runs.slice(-n).map(r => sessionOf(state, r, { measure: false }, null));
}

const p75 = xs => { const s = [...xs].sort((a, b) => a - b), i = 0.75 * (s.length - 1), lo = Math.floor(i); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo); };
const peersOf = ss => ss.filter(s => !s.live && s.outcome && Number.isFinite(s.size?.first_edit));
/**
 * The start-up need of a stage -> { need_k, peers, basis } | null (no peer): its peers' first-edit context p75 + their median growth after the
 * first edit (peak - first edit). Peers: the ended sessions of the stage that edited (basis 'stage'), else `agentSessions` (basis 'agent').
 */
export function startupNeed(sessions, agentSessions = []) {
  const [peers, basis] = peersOf(sessions).length ? [peersOf(sessions), 'stage'] : [peersOf(agentSessions), 'agent'];
  if (!peers.length) return null;
  const need = p75(peers.map(s => s.size.first_edit)) + median(peers.map(s => Math.max(0, s.size.peak - s.size.first_edit)));
  return { need_k: Math.ceil(need / 1000), peers: peers.length, basis };
}
/** the smallest policy.context row of `role`'s kind (the role, then its _1m row) whose no-new-step mark covers `need_k` -> ctxLimits row | null.
 *  Never a row below the role's own (MAIL-a-524: marks are only ever raised); judged on the no-new-step mark, not the hard max (critique, RUN-a-2614) */
export function rowFor(need_k, policy, role) {
  const base = String(role).replace(/_1m$/, ''), own = ctxLimits(policy, role);
  return [base, `${base}_1m`].filter(r => POLICY_DEFAULTS.context[r]).map(r => ctxLimits(policy, r)).filter(r => r.no_new_step_k >= own.no_new_step_k)
    .sort((a, b) => a.no_new_step_k - b.no_new_step_k).find(r => r.no_new_step_k >= need_k) ?? null;
}
/** the words of a start-up need against `role`'s row under `policy` (null: no need measured) */
export function startupLine(need, policy, role) {
  if (!need) return null;
  const own = ctxLimits(policy, role), head = `start-up need ~${need.need_k}k${need.basis === 'agent' ? " (the agent's runs)" : ''}: the ${role} no-new-step mark ${own.no_new_step_k}k`;
  if (need.need_k <= own.no_new_step_k) return `${head} covers it`;
  const row = rowFor(need.need_k, policy, role), base = String(role).replace(/_1m$/, ''), top = POLICY_DEFAULTS.context[`${base}_1m`] ? ctxLimits(policy, `${base}_1m`) : null;
  return `${head} is below it - ${row ? `the ${row.role} row covers it` : `no ${base} row covers it${top ? ` (${top.role} ${top.no_new_step_k}k)` : ''}`}`;
}

/** the sizing thresholds of a project policy (defaults filled in) */
export const sizingThresholds = policy => ({ ...POLICY_DEFAULTS.sizing, ...withDefaults(merged({}, policy || {})).policy.sizing });

// S5: a stage's kind is its name without its number and suffix (S1, S3a, S7crit -> s; MERGE; resolve): a new stage has no run of its own,
// its lane's earlier stages of the kind are its peers
const stageKind = s => { const t = String(s ?? '').toLowerCase(); return t.replace(/\d.*$/, '') || t; };
const endedAt = r => endEv(r)?.ts ?? null;
// one peer per hand-off chain (a stage's sessions are one piece of work): its root run and its sessions' turns summed
function chainTurns(runs) {
  const by = new Map(runs.map(r => [r.id, r])), root = r => { let y = r; for (const seen = new Set(); y.data.resume_of && by.has(y.data.resume_of) && !seen.has(y.id);) { seen.add(y.id); y = by.get(y.data.resume_of); } return y.id; };
  const g = new Map();
  for (const r of runs) { const k = root(r); g.set(k, (g.get(k) ?? 0) + r.end.ctx.requests); }
  return [...g].map(([run, turns]) => ({ run, turns }));
}
/**
 * The predicted turns of a brief at queue time -> { median, p75, peers: [{ run, turns }], basis 'stage' | 'agent', kind } | null (no peer).
 * Peers: the lane's ended runs of the stage's kind, a hand-off chain summed (basis 'stage'); else the last 20 ended runs of the same agent and
 * class in any lane (basis 'agent'; neither given = none). Turns = S3's per-session requests on the end record (end.ctx): no transcript is read on
 * the launch path. o: { before (ISO: only the runs ended before it - a replay at queue time), items (loadState's, when the caller has it; else the
 * run log alone is folded, as runrecords.mjs runsOf: no question or dwarf fold on a launch) }
 */
export function predictTurns(state, { lane, stage, agent = null, cls = null } = {}, o = {}) {
  const ended = Object.values(o.items || fold(readEvents(recordsFile(state, 'run'))).items).filter(r => r.kind === 'run' && Number.isFinite(r.end?.ctx?.requests) && (!o.before || String(endedAt(r) ?? '') < o.before))
    .sort((a, b) => String(a.created).localeCompare(String(b.created)));
  const kind = stageKind(stage), own = ended.filter(r => r.data.lane === lane && stageKind(r.data.stage) === kind);
  const [runs, basis] = own.length ? [own, 'stage'] : agent || cls ? [ended.filter(r => (r.data.agent ?? null) === agent && (r.data.class ?? null) === cls).slice(-20), 'agent'] : [[], null];
  if (!runs.length) return null;
  const peers = chainTurns(runs), t = peers.map(p => p.turns);
  return { median: median(t), p75: p75(t), peers, basis, kind, lane, agent, cls };
}
/** the one split? line of a prediction under `policy` (null: no prediction, or its p75 at or under policy.sizing.split_turns). Never a refusal */
export function splitLine(pred, policy) {
  const max = sizingThresholds(policy).split_turns;
  if (!pred || !(pred.p75 > max)) return null;
  const top = [...pred.peers].sort((a, b) => b.turns - a.turns), named = top.slice(0, 6).map(p => `${p.run} ${p.turns}`).join(', ');
  const whose = pred.basis === 'stage' ? `lane ${pred.lane} ${pred.kind.toUpperCase() || '(no stage)'} stages` : `the agent ${pred.agent ?? '(default)'}'s ${pred.cls ?? 'unclassed'} runs`;
  return `split? predicted ~${Math.round(pred.median)} turns (p75 ${Math.round(pred.p75)}) over policy.sizing.split_turns ${max}, from ${pred.peers.length} peer${pred.peers.length === 1 ? '' : 's'} (${whose}): ${named}${top.length > 6 ? ` +${top.length - 6} more` : ''} - consider splitting the brief`;
}

/**
 * The verdict on the ended sessions of one lane stage (WORK-SIZING.md 4.1; `too-big` is S5's) -> { code, words, numbers }.
 * The start-up share is measured against no_new_step_k (the order that ended the sessions, 2.2), fits / loose against handoff_k; each
 * session against the marks it RAN under; `startup` (startupLine, S4) closes the thrashing words. A hand-off that is not thrashing reads
 * `tight` (the table leaves two early-editing hand-offs and a late single one open: both are work that outgrew one session, not a start-up
 * that ate it).
 */
export function verdict(sessions, thresholds = POLICY_DEFAULTS.sizing, startup = null) {
  const th = { ...POLICY_DEFAULTS.sizing, ...thresholds }, ended = sessions.filter(s => !s.live && s.outcome && s.size);
  if (!ended.length) return { code: 'none', words: 'not measured yet', numbers: { sessions: 0 } };
  const judged = ended.filter(s => s.marks), unmarked = ended.length - judged.length;
  if (!judged.length) return { code: 'none', words: 'marks not recorded', numbers: { sessions: ended.length, unmarked } };
  const hand = judged.filter(s => s.outcome === 'handoff'), base = { sessions: judged.length, unmarked, handoffs: hand.length };
  if (hand.length) {
    const nns = s => s.marks.no_new_step_k * 1000, fe = s => s.size.first_edit ?? s.size.peak;   // no edit at all: its whole context went before one
    const share = median(hand.map(s => fe(s) / nns(s))), floor = median(hand.map(s => s.size.floor)), first = median(hand.map(fe)), mark = median(hand.map(nns));
    const bare = hand.filter(s => !s.size.commits).length;
    if (hand.length >= 2 && (share * 100 >= th.thrash_startup_pct || bare)) {
      return { code: 'thrashing', numbers: { ...base, share, floor, first_edit: first, mark, no_commit: bare },
        words: `thrashing: ${hand.length} hand-offs, ${pctOf(share)} of the no-new-step mark used before the first edit (floor ${kTok(floor)}, first edit ${kTok(first)}, mark ${kTok(mark)})`
          + `${bare ? `, ${bare} without a commit` : ''} - ${startup ?? 'raise the mark or trim the start-up'}` };
    }
    const last = hand.at(-1), commits = hand.reduce((n, s) => n + s.size.commits, 0);
    return { code: 'tight', numbers: { ...base, share, peak: last.size.peak, commits },
      words: `tight: ${hand.length === 1 ? 'one hand-off' : `${hand.length} hand-offs`} at ${kTok(last.size.peak)} after ${commits} commit${commits === 1 ? '' : 's'}` };
  }
  const shares = judged.map(s => s.size.peak / (s.marks.handoff_k * 1000)), top = judged[shares.indexOf(Math.max(...shares))], max = Math.max(...shares);
  if (max * 100 < th.loose_pct) return { code: 'loose', numbers: { ...base, share: max }, words: `never above ${pctOf(max)}: the mark could be lower` };
  return { code: 'fits', numbers: { ...base, share: max, peak: top.size.peak, handoff_k: top.marks.handoff_k }, words: `limit fits: peak ${kTok(top.size.peak)} of ${top.marks.handoff_k}k` };
}
