// RM-28 S1: a finished design proposal. A planner run that ended DONE leaves its notes, its plan file and one brief-S<n>.md per
// proposed stage in its notes folder; this module turns that folder into ONE proposal (its 10-line summary, the plan path, the stages).
// UI redesign 2026-11-20: the plan goes ahead inside its lane - the tick queues each open stage in turn (tickProposals), no owner card;
// the Lanes drawer shows where each stage is. A stage is open until a run was launched for it or a pick was recorded on it. A run
// launches a stage two ways: its brief is the stage's brief-S<k>.md, or it carries data.plan_stage `<planner run>:S<k>` (norn run
// --plan-stage: the controller runs a copy of the brief from another path, often in its own lane; queueArgv passes it too).
// `norn proposal rule` stays for the controller or the owner to steer one stage - queue (launch the brief now, --item = the planner's
// roadmap item), later (a child roadmap item, horizon next, linking the brief) or drop - each a decision record (data.proposal = the
// planner run, data.stage = the stage key). Pure over folded items + the snapshot-aware file readers (fsnap.mjs: the dash primes them
// with primeProposals, never a sync read on a GET), except tickProposals, which acts through the CLI. stalled-plan S1 (DEC-a-679):
// stalledPlans reports an open stage nobody queued past policy.plans.stall_hours (digest sec. 16; plansProbe = a MAJOR gate fact once
// per stage) - read by the tick and the digest only, never by a dash GET. Node built-ins.
import path from 'node:path';
import { readText, readTextA, readdirS, readdirA } from './fsnap.mjs';
import { laneId, laneIdIn, heldLanes, holdOf, holdWho, hhmm } from './records.mjs';
import { dispatchRun } from './checkins.mjs';
import { linkTip } from './after.mjs';
import { LIVE, endAt } from './runchain.mjs';

export const PICKS = ['queue', 'later', 'drop'];
const BRIEF_RE = /^brief-(S\d+)\.md$/i;
const fwd = p => String(p ?? '').replace(/\\/g, '/');
const same = (a, b) => fwd(a).toLowerCase() === fwd(b).toLowerCase();
const stageNum = k => Number(String(k).slice(1));
const listOr = d => readdirS(d).filter(e => e.isFile()).map(e => e.name);

/** is this run a planner run that ended DONE? (the role agent planner, any *-planner variant) */
export const isPlannerDone = r => r?.kind === 'run' && /(^|-)planner$/.test(r.data?.agent ?? '') && r.state === 'exited' && r.end?.outcome === 'done';
/** does the plan of its lane go on after run r? r is the planner run, or it launched one of the plan's stages (runs: the lane's). Which stage is left is in the plan's folder: only the tick reads it */
export const ofPlan = (r, runs) => runs.some(p => isPlannerDone(p) && p.data.notes && (p.id === r.id || !!r.data?.plan_stage?.startsWith(`${p.id}:`)
  || (BRIEF_RE.test(path.basename(fwd(r.data?.brief))) && same(path.dirname(fwd(r.data.brief)), path.dirname(fwd(p.data.notes))))));

/** the owner summary of a planner NOTES text: the lines under the first heading that says "summary", at most 10, blank lines dropped */
export function summaryOf(text) {
  const ls = String(text ?? '').split(/\r?\n/), at = ls.findIndex(l => /^#{1,6}\s.*summary/i.test(l));
  if (at < 0) return [];
  const out = [];
  for (const l of ls.slice(at + 1)) { if (/^#{1,6}\s/.test(l)) break; if (l.trim()) out.push(l.trim()); if (out.length === 10) break; }
  return out;
}
/** a brief's one-line title: its first heading, after "S<n>:" when it names the stage ("# lane / S3: what" -> "what") */
export function briefTitle(text) {
  const h = String(text ?? '').split(/\r?\n/).find(l => /^#\s/.test(l));
  if (!h) return '';
  const t = h.replace(/^#\s+/, '').trim(), m = t.match(/\bS\d+\s*:\s*(.+)$/);
  return (m ? m[1] : t).trim();
}

/** the open roadmap item a planner run belongs to: one linking run:<id> or a run it was filled / resumed from (linkTip over runs, look-pr S5:
 *  a queued planner run starts under a new id), else one linking lane:<its lane>; null = none */
export function itemOf(R, run, runs = {}) {
  const open = Object.values(R?.items ?? {}).filter(n => n.kind === 'item' && n.state === 'open');
  return (open.find(n => n.links.some(l => l === 'run:' + run.id || (l.startsWith('run:') && linkTip(runs, l.slice(4)) === run.id))) ?? open.find(n => n.links.includes('lane:' + run.data?.lane)))?.id ?? null;
}

/** the picks recorded on a proposal (on any planner run of its notes folder: ids): Map stage -> the decision (the newest in force) */
function picksOf(all, ids) {
  const m = new Map();
  for (const d of all.filter(i => i.kind === 'decision' && ids.includes(i.data?.proposal) && i.state === 'in-force').sort((a, b) => String(a.created).localeCompare(String(b.created)))) m.set(d.data.stage, d);
  return m;
}

/** every planner DONE with its proposal -> [{ run, lane, executor, worktree, notes, dir, item, summary [lines], plans [paths], ended,
 *  stages [{ key, brief, title, state open | queue | later | drop | launched, dec?, ref? }], open (count) }], newest first.
 *  One per notes folder: a refresh planner rewrites the same briefs, so the newest planner run of the folder is the proposal and the
 *  picks on its older runs still count. o.all = also the proposals with no open stage left. o.read / o.list = file readers (tests). */
export function proposalsOf(items, R, { read = readText, list = listOr, all = false } = {}) {
  const xs = Object.values(items), out = [], byDir = new Map();
  for (const r of xs.filter(x => isPlannerDone(x) && x.data.notes)) { const k = fwd(path.dirname(r.data.notes)).toLowerCase(); (byDir.get(k) ?? byDir.set(k, []).get(k)).push(r); }
  for (const rs of byDir.values()) {
    rs.sort((a, b) => String(endAt(b)).localeCompare(String(endAt(a))) || String(b.id).localeCompare(String(a.id), undefined, { numeric: true }));
    const r = rs[0], dir = path.dirname(r.data.notes), files = list(dir), briefs = files.filter(f => BRIEF_RE.test(f)).sort((a, b) => stageNum(a.match(BRIEF_RE)[1]) - stageNum(b.match(BRIEF_RE)[1]));
    if (!briefs.length) continue;
    const notes = read(r.data.notes) ?? '', picks = picksOf(xs, rs.map(x => x.id));
    const plans = files.filter(f => /\.md$/i.test(f) && !BRIEF_RE.test(f) && !/^NOTES/i.test(f)).sort((a, b) => Number(!notes.includes(b)) - Number(!notes.includes(a)) || a.localeCompare(b)).map(f => fwd(path.join(dir, f)));
    const stages = briefs.map(f => {
      const key = f.match(BRIEF_RE)[1].toUpperCase(), brief = path.join(dir, f), d = picks.get(key);
      const tags = rs.map(x => `${x.id}:${key}`);   // b86 gap 4A: norn run --plan-stage, any lane, any brief path
      const launched = !d && xs.find(i => i.kind === 'run' && !rs.includes(i) && i.state !== 'withdrawn' && ((i.data?.brief && same(i.data.brief, brief)) || tags.includes(i.data?.plan_stage)));
      return { key, brief: fwd(brief), title: briefTitle(read(brief)), state: d ? d.data.pick : launched ? 'launched' : 'open', ...(d ? { dec: d.id, ref: d.data.run ?? d.data.item ?? null } : launched ? { ref: launched.id } : {}) };
    });
    const open = stages.filter(s => s.state === 'open').length;
    if (!open && !all) continue;
    out.push({ run: r.id, lane: r.data.lane ?? null, executor: r.data.executor ?? null, worktree: r.data.worktree ?? null, notes: fwd(r.data.notes), dir: fwd(dir),
      item: itemOf(R, r, items), summary: summaryOf(notes), plans, ended: endAt(r) ?? r.updated, stages, open });
  }
  return out.sort((a, b) => String(b.ended).localeCompare(String(a.ended)));
}

/** the dash (META-DASH-ASYNC): every planner DONE's notes folder, NOTES file and briefs into the request snapshot on fs.promises */
export async function primeProposals(items) {
  await Promise.all(Object.values(items).filter(r => isPlannerDone(r) && r.data.notes).map(async r => {
    const dir = path.dirname(r.data.notes), es = await readdirA(dir);
    await Promise.all([r.data.notes, ...es.filter(e => e.isFile() && BRIEF_RE.test(e.name)).map(e => path.join(dir, e.name))].map(readTextA));
  }));
}

/** the one open stage `key` of proposal `run`, or why not (a RuleError message) */
export function openStage(props, run, key) {
  const p = props.find(x => x.run === run);
  if (!p) return { why: `${run} is not a planner run that ended DONE with stage briefs in its notes folder (norn proposal list)` };
  const s = p.stages.find(x => x.key === String(key).toUpperCase());
  if (!s) return { why: `${run} proposes no stage ${key} (stages: ${p.stages.map(x => x.key).join(', ')})` };
  if (s.state !== 'open') return { why: `${run} ${s.key} is decided already: ${s.state}${s.dec ? ` (${s.dec})` : ''}${s.ref ? ` -> ${s.ref}` : ''}` };
  return { p, s };
}

/** the `norn run` argv that queues stage s of proposal p (its lane, worktree and executor; notes NOTES-<S>.md beside the planner's) */
export const queueArgv = (p, s) => ['run', '--queue', '--executor', p.executor || 'claude', '--lane', p.lane, '--stage', s.key, '--brief', s.brief,
  '--notes', fwd(path.join(p.dir, `NOTES-${s.key}.md`)), '--plan-stage', `${p.run}:${s.key}`, ...(p.worktree ? ['--worktree', p.worktree] : []), ...(p.item ? ['--item', p.item] : [])];

/** what holds the first open stage of plan p on its lane record, as the tick has it and the opened lane row says it; null = nothing: the tick queues it once no run is live on the
 *  lane. The owner approved an ACTIVE lane; a parked or archived one waits, and so does one held by `norn lane claim` until the hold ends or is released: the holder works the lane
 *  by hand. A stage whose run was withdrawn holds the plan: someone stopped it on purpose, so the rest waits for a ruling (norn proposal rule). p null: the lane alone is asked (lanestate.mjs) */
export function planHold(p, lane, items, now = Date.now()) {
  if (lane?.state !== 'active') return `the lane is ${lane?.state ?? 'not on record'}`;
  const h = holdOf(lane, now), brief = p?.stages.find(x => x.state === 'open')?.brief, w = brief && Object.values(items).find(i => i.kind === 'run' && i.state === 'withdrawn' && i.data?.brief && same(i.data.brief, brief));
  return h ? `${holdWho(h)} holds the lane until ${hhmm(h.until)}` : w ? `${w.id} was withdrawn, the controller decides` : null;
}

/**
 * The tick's step (UI redesign 2026-11-20, owner: "the agent plans, then executes"): a lane's plan goes ahead inside its lane, no owner
 * card. Per proposal that nothing holds (planHold), of a lane with nothing live on it, its first
 * open stage is queued (queueArgv: `norn run --queue`); the run's brief marks the stage launched, so the next stage goes when the lane
 * is idle again - one stage at a time, in number order. o: { cli (args) -> { code, stdout, out } (none = nothing is queued), loc (the CLI's
 * --project / --state args; default --state <state>), dry, read, list }.
 * -> [{ lane, run, stage, act: queued | refused, note }]
 */
export function tickProposals(state, items, R, { cli = null, loc = ['--state', state], dry = false, ...o } = {}) {
  const xs = Object.values(items), out = [], busy = lane => xs.some(i => i.kind === 'run' && i.data?.lane === lane && LIVE.includes(i.state));
  for (const p of proposalsOf(items, R, o)) {
    const s = p.stages.find(x => x.state === 'open');
    if (!s || !p.lane || planHold(p, items[laneId(p.lane, state)], items) || busy(p.lane)) continue;
    if (dry || !cli) { out.push({ lane: p.lane, run: p.run, stage: s.key, act: 'queued', note: `would queue ${s.key} (dry)` }); continue; }
    const r = dispatchRun(cli, [...queueArgv(p, s), ...loc], { state });
    out.push(r.run ? { lane: p.lane, run: p.run, stage: s.key, act: 'queued', note: `${r.run} launches ${path.basename(s.brief)} (plan of ${p.run})` }
      : { lane: p.lane, run: p.run, stage: s.key, act: 'refused', note: `norn run --queue exit ${r.code}: ${r.out.split('\n')[0].slice(0, 160)}` });
  }
  return out;
}

/** policy.plans.stall_hours: an open plan stage nobody queued this long stalls (default 24) */
export const stallHours = policy => (Number.isFinite(policy?.plans?.stall_hours) ? policy.plans.stall_hours : 24);
const H = 3600e3, newest = xs => xs.sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] ?? null;

/**
 * stalled-plan S1 (DEC-a-679, NOTES R1): the first open stage of each proposal whose lane is active, not held by the controller, has
 * no run queued or running, and saw nothing for stallH hours - since = the newest of the lane's last run end (the planner's
 * included) and a withdraw of a run on the stage's brief (tickProposals holds the plan on that withdraw: the row says so in held).
 * Report only: it queues nothing; a pick (norn proposal rule), a run, a park or a hold takes the row away.
 * items: folded items by id, or their list (the gate's facts). o: { now (ms), stallH, home (a lane id's home; default the state dir's), read, list } ->
 * [{ id RUN-n/S<k>, run, lane, stage, title, plan, last { run, at }, held { run, why } | null, since, hours, cmd }]
 */
export function stalledPlans(state, items, R, { now = Date.now(), stallH = stallHours(), home, ...o } = {}) {
  const xs = Object.values(items), lid = n => (home !== undefined ? laneIdIn(n, home) : laneId(n, state)), held = new Set(heldLanes(items, now).map(h => h.id)), out = [];
  for (const p of proposalsOf(items, R, o)) {
    const s = p.stages.find(x => x.state === 'open'), L = p.lane ? xs.find(i => i.id === lid(p.lane)) : null;
    if (!s || L?.state !== 'active' || held.has(L.id)) continue;
    const runs = xs.filter(i => i.kind === 'run' && i.data?.lane === p.lane);
    if (runs.some(i => LIVE.includes(i.state))) continue;
    const last = newest(runs.filter(endAt).map(i => ({ run: i.id, at: endAt(i) }))) ?? { run: p.run, at: p.ended };
    const w = newest(xs.filter(i => i.kind === 'run' && i.state === 'withdrawn' && i.data?.brief && same(i.data.brief, s.brief))
      .map(i => { const h = [...i.history].reverse().find(x => x.ev === 'withdraw'); return { run: i.id, why: h?.data?.why ?? null, at: h?.ts ?? i.updated }; }));
    const since = w && String(w.at) > String(last.at) ? w.at : last.at, age = now - Date.parse(since);
    if (!(age > stallH * H)) continue;
    out.push({ id: `${p.run}/${s.key}`, run: p.run, lane: p.lane, stage: s.key, title: s.title, plan: p.plans[0] ?? null, last, held: w ? { run: w.run, why: w.why } : null,
      since, hours: Math.floor(age / H), cmd: `norn proposal rule ${p.run} ${s.key} queue` });
  }
  return out;
}

/** the gate probe: a stalled plan stage (from the facts the gate folded at that time) = `plans:stall:RUN-n:S<k>`, a MAJOR wake once */
export const plansProbe = (policy, home = null) => ({ at, items, runs }) =>
  stalledPlans(null, [...(items || []), ...(runs || [])], { items: {} }, { now: at, stallH: stallHours(policy), home }).map(r => `plans:stall:${r.run}:${r.stage}`);

/** the roadmap create event of a Later pick: a child item of the planner's item, horizon next, linking the brief (doc:) */
export const laterItem = (p, s, by) => ({ kind: 'item', ev: 'create', by, data: { kind: 'item', title: `${p.lane} ${s.key}: ${s.title || path.basename(s.brief)}`.slice(0, 200),
  parent: p.item, horizon: 'next', note: `Proposed by ${p.run} (planner, lane ${p.lane}); brief ${s.brief}`, links: ['doc:' + s.brief] } });

/** the decision record of a pick (ref = the queued run / the roadmap item it made) */
export function pickDecision(p, s, pick, by, ref = null) {
  const choice = pick === 'queue' ? `queue now: ${ref} launches ${path.basename(s.brief)}${p.item ? ` (--item ${p.item})` : ''}`
    : pick === 'later' ? `later: roadmap item ${ref} under ${p.item}, horizon next` : 'drop: the stage is not built';
  return { kind: 'decision', ev: 'create', by, data: { lane: p.lane, proposal: p.run, stage: s.key, pick, ...(pick === 'queue' && ref ? { run: ref } : {}), ...(pick === 'later' && ref ? { item: ref } : {}),
    question: `Proposal ${p.run} (${p.lane}) ${s.key}: ${s.title || path.basename(s.brief)}`, choice, why: `${by}'s pick on stage ${s.key} of planner run ${p.run} (norn proposal rule).` } };
}

/** one line per proposal for the CLI */
export function renderProposals(props) {
  if (!props.length) return 'no open proposal';
  return props.map(p => [`${p.run}  lane ${p.lane}${p.item ? `  ${p.item}` : ''}  ${p.open} open of ${p.stages.length}`, ...(p.plans.length ? [`  plan ${p.plans.join(', ')}`] : []),
    ...p.summary.map(l => '  | ' + l), ...p.stages.map(s => `  ${s.key.padEnd(4)} ${s.state.padEnd(8)} ${s.title}${s.dec ? `  (${s.dec}${s.ref ? ` -> ${s.ref}` : ''})` : s.ref ? `  (${s.ref})` : ''}`)].join('\n')).join('\n\n');
}
