// Lane state (RM-a-87, notes/lane-state/PLAN.md section 2): ONE answer to "what is this lane doing, why, and who moves it next", for
// every page and act. Eleven readers each picked "the lane's run" by their own rule and each read a store all the lane's stages share,
// so one row showed facts of three runs (the ci-fix row of 3 December). Here the subject run is chosen once (2.2), every source answers
// only for the run it is about and only when it was read after that run ended (2.3), and an unread source is "not checked", never a
// state (2.5 rule 8). Pure: the caller builds the world (2.1) and the function never reads - no fs, no git, no clock but world.now.
//   laneSnap(world, lane) -> the slice of the world for one lane
//   laneState(snap)       -> { lane, home, state, reason, who, run, stage, group, since }
// S1a: the spine (subject, state, reason, who, group, since); facts, acts, as_of and the memo are S1b's.
import { isMergeStage } from './usageguard.mjs';
import { firstReason } from './waitwords.mjs';
import { STALE_MS } from './runs.mjs';
import { IDLE_H } from './lifecycle.mjs';
import { idNum, laneNameIn, homeOfId, holdOf, holdWho, hhmm } from './records.mjs';

const LIVE = ['queued', 'claimed', 'running'], QUEUED = ['queued', 'claimed'], ENDED = ['exited', 'lost', 'killed'], BOOKKEEPING = ['withdrawn', 'filled'];
const D = 864e5, H = 3600e3;
const hm = t => String(t ?? '').slice(11, 16);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const ts = t => Date.parse(t ?? '') || 0;
const lastEv = (it, evs) => it?.history?.findLast(h => evs.includes(h.ev)) ?? null;

// The owner's open questions Q-b-106..109 (PLAN 8) are ruled in this one map: the words of a held run (Q1 "parked by Norn"), the group of
// an idle lane (Q2: Done today, then Old) and of every other state. A ruling changes this map only. The group ids are boardOf's.
export const LANE_WORDS = {
  held: (r, why) => `Parked by Norn: ${r.id} queued (stage ${stageOf(r)}), ${why}`,
  parked: (who, why) => `Parked by ${who}: ${why}`,
  idle: what => `Idle: ${what}`,
  finished: what => `Finished: ${what}`,
  group: { archived: 'archived', away: 'away', running: 'running', failed: 'stopped', paused: 'waiting', landing: 'land', held: 'waiting', starting: 'waiting',
    'waits-you': 'needs', applying: 'parked', parked: 'parked', stopped: 'stopped', 'off-main': 'stopped', idle: 'today', finished: 'today', new: 'waiting' },
};
const stageOf = r => r?.data?.stage ?? 'no stage';
const whoRan = r => [r.data?.executor, r.data?.model, r.data?.effort].filter(Boolean).join(' ');
// the queue's first hold, in the row's words; who clears it (waitwords firstReason: only an answer or a login waits for a person)
const HOLD = { cap: () => 'held by the slots', merge: () => 'held by the merge slots', busy: () => 'held by the CPU / memory gate' };
function queueHold(row) {
  const f = firstReason(row);
  const q = f.code === 'after' && /^waits for your answer \((\S+)\)/.exec(f.text)?.[1];
  if (q) return { why: `waits for your answer to ${q}`, who: 'you' };
  if (f.code === 'login') return { why: f.text, who: 'you' };
  if (f.code === 'ruling') return { why: f.text, who: 'the controller' };
  return { why: HOLD[f.code]?.() ?? f.text, who: 'Norn' };
}

/** world (PLAN 2.1), lane name -> the one lane's slice: its record, runs oldest first, deliverables, the git / queue / live facts of its
 *  runs, the PR rows of its deliverables, its questions; a source the caller did not read stays null */
export function laneSnap(world, lane) {
  const here = world.home?.id ?? null, items = Object.values(world.items || {});
  const record = items.find(l => l.kind === 'lane' && laneNameIn(l.id, here) === lane) ?? null;
  const runs = items.filter(r => r.kind === 'run' && r.data?.lane === lane).sort((a, b) => idNum(a.id) - idNum(b.id)), ids = new Set(runs.map(r => r.id));
  const dlvs = Object.values(world.dlvs || {}).filter(d => d.data?.lane === lane).sort((a, b) => idNum(a.id) - idNum(b.id));
  const pick = (o, keys) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => keys.has(k)));
  const wts = new Set(runs.map(r => r.data?.worktree).filter(Boolean));
  return { now: world.now, lane, here, home: record ? homeOfId(record.id, here) : here, record, runs, dlvs,
    maker: record?.run ? world.items[record.run] ?? null : null,
    questions: items.filter(q => q.kind === 'question' && q.data?.lane === lane),
    git: world.git ? { at: world.git.at, runs: pick(world.git.runs, ids), worktrees: (world.git.worktrees || []).filter(w => wts.has(w.path)) } : null,
    queue: world.queue ? { at: world.queue.at, rows: pick(world.queue.rows, ids) } : null,
    dlv_rows: world.dlv_rows ? { at: world.dlv_rows.at, rows: pick(world.dlv_rows.rows, new Set(dlvs.map(d => d.id))) } : null,
    live: pick(world.live, ids), pause: world.pause ?? null, needs: world.needs?.[lane] ?? [],
    roadmap: world.roadmap ? world.roadmap[lane] ?? [] : null };
}

// 2.2: the work runs - no helper, no check-in, no queue bookkeeping; the subject = the newest live one followed to the tip of its
// hand-off chain, else the newest one
const workOf = runs => runs.filter(r => r.data?.role !== 'helper' && r.data?.kind !== 'checkin' && !BOOKKEEPING.includes(r.state));
function subjectOf(work, byId) {
  const live = work.filter(r => LIVE.includes(r.state)).at(-1), s = live ?? work.at(-1) ?? null;
  let tip = s;
  for (const seen = new Set(); tip?.end?.outcome === 'handoff' && byId[tip.resume?.next] && !seen.has(tip.id); seen.add(tip.id)) tip = byId[tip.resume.next];
  return tip;
}
const handoffResume = (r, byId) => { const p = byId[r?.data?.resume_of]; return !!p && p.end?.outcome === 'handoff' && (p.resume?.next ?? r.id) === r.id; };
const sessionOf = r => (Number(r?.data?.resumes) || 0) + 1;

// 2.3 rule 3 + 2.5 rules 3-5: where the subject's work is, from the one source allowed to speak for it -> { where, words, since, ... }
//   where: dropped | landed | pr | dlv | reverted | off | gone | none | review | unchecked
function workOf1(r, s) {
  const end = lastEv(r, ['end', 'lost', 'kill'])?.ts ?? r.updated, g = s.git?.runs?.[r.id] ?? null, own = g?.own ?? null;
  const branch = r.end?.branch ?? r.data?.branch ?? null, done = r.end?.outcome === 'done';
  if (r.drop) return { where: 'dropped', words: `dropped - ${r.drop.why}${branch ? ` (kept on branch ${branch})` : ''}`, since: lastEv(r, ['drop']).ts };
  if (r.landed) return { where: 'landed', words: `${stageOf(r)} landed on main (${r.id}; ruled: ${r.landed.why})`, since: lastEv(r, ['landed']).ts };
  // a deliverable answers for r only after a `done` that names r or a later run (claim-orphan's guard, here once)
  for (const d of [...s.dlvs].reverse()) {
    const hist = d.history, di = hist.findLastIndex(h => ['create', 'done'].includes(h.ev) && h.data?.run && idNum(h.data.run) >= idNum(r.id));
    if (di < 0) continue;
    const after = hist.slice(di + 1), m = after.findLast(h => h.ev === 'merged'), rv = after.findLast(h => h.ev === 'revert'), pr = after.findLast(h => h.ev === 'pr');   // a PR opened before this done was an earlier stage's
    const n = m?.data?.pr ?? pr?.data?.number ?? null;
    if (m && rv && ts(rv.ts) > ts(m.ts)) return { where: 'reverted', words: `PR #${n} merged, then reverted on main (${String(rv.data.commit ?? '?').slice(0, 7)})`, since: rv.ts };
    if (m) return { where: 'landed', words: `${stageOf(r)} landed as PR #${n} (${r.id}${g?.on_main === 'gone' ? '; its branch was rewritten before the merge' : ''})`, since: m.ts, by: 'dlv' };
    if (d.state === 'dropped') return { where: 'dropped', words: `dropped - ${lastEv(d, ['drop'])?.data?.why ?? 'no reason given'}`, since: lastEv(d, ['drop']).ts };
    if (n != null) return { where: 'pr', pr: n, row: s.dlv_rows ? s.dlv_rows.rows[d.id] ?? null : undefined, since: end };
    return { where: 'dlv', dlv: d.id, since: end };
  }
  // git answers only for the run it scanned, after that run ended
  if (!g || ts(s.git?.at) < ts(end)) return { where: 'unchecked', words: s.git ? `not checked against git yet (git facts from ${hm(s.git.at)}, the run ended ${hm(end)})` : 'not checked against git yet (no git facts read)', since: end };
  const review = r.review ? (r.review.refs || []).find(x => /^DEC-/.test(x)) ?? null : null;
  if (g.on_main === 'yes' && !done && !review) return { where: 'review', words: `its ${plural(own, 'commit')} are on main (${g.how ?? 'on main'}); waits for the check-in's review`, since: end };
  if (g.on_main === 'yes') return { where: 'landed', words: `${stageOf(r)} landed on main (${r.id}${done ? '' : `, ${r.end?.outcome ?? r.state}`}${review ? `; ${review}` : ''})`, since: lastEv(r, ['review'])?.ts ?? end };
  if (g.on_main === 'none') return done ? { where: 'none', words: `${stageOf(r)} done (${r.id}), no commit`, since: end } : { where: 'nocommit', words: "it made no commit; waits for the controller's ruling", since: end };
  if (g.on_main === 'gone') return { where: 'gone', words: `${plural(own, 'commit')} on no branch (reset or deleted)`, since: end };
  if (g.on_main === 'no') return { where: 'off', words: `${plural(own, 'commit')} not on main: no pull request, no run - open a pull request, or drop them`, since: end };
  return { where: 'unchecked', words: 'not checked against git yet (git could not tell)', since: end };
}

/** snap (laneSnap) -> { lane, home, state, reason, who, run, stage, group, since }; the table of PLAN 2.4, first match wins */
export function laneState(s) {
  const { now, record: l } = s, byId = Object.fromEntries(s.runs.map(r => [r.id, r]));
  const work = workOf(s.runs), r = subjectOf(work, byId);
  const out = (state, reason, who, since, group = LANE_WORDS.group[state]) => ({ lane: s.lane, home: s.home, state, reason, who, run: r?.id ?? null, stage: r?.data?.stage ?? null,
    group: s.needs.length && state !== 'archived' ? 'needs' : group, since: since ?? null });
  if (l?.state === 'archived') { const a = lastEv(l, ['archive']); return out('archived', `Archived ${a.ts.slice(0, 10)} by ${a.by}: ${a.data?.why ?? 'no reason given'}`, 'nobody', a.ts); }
  if (!r && s.home !== s.here) return out('away', `At home ${s.home}: no run of it known here`, `home ${s.home}`, l?.created);
  if (!r) {
    if (s.maker?.data?.kind === 'checkin' && s.maker.state !== 'running') return out('new', 'No run: its check-in dispatched nothing - archives at the next tick', 'Norn', l.created);
    const age = now - ts(l?.created);
    return age > IDLE_H * H ? out('new', `Idle: no run for ${Math.floor(age / H)} h - start it, park it or archive it`, 'the controller', l.created, 'old') : out('new', 'No run yet', 'the controller', l?.created);
  }
  const since = r.updated;
  // a live run is the state; the lane record's park is only a fact beside it (2.5 rule 2)
  if (r.state === 'running') {
    const lv = s.live[r.id] ?? {}, age = lv.hb_age_ms ?? 0;
    // the sweep's evidence (runs.hbLate: CPU, or output moving) is what tells a late beat from a dead run
    if (age > STALE_MS && !lv.late) return out('failed', `${r.id} lost: no heartbeat for ${Math.round(age / 60000)} min`, 'the controller', since);
    const late = lv.late ? ` - heartbeat late (${Math.round(age / 1000)} s, ${lv.late.cpu != null ? `CPU ${lv.late.cpu} %` : `output ${Math.round(lv.late.output_age / 1000)} s ago`})` : '';
    if (handoffResume(r, byId) && !lv.talked) return out('running', `Hand-off in progress - session ${sessionOf(r)} starting${late}`, 'nobody', r.created);
    return out('running', `${r.id} running stage ${stageOf(r)} (${whoRan(r)})${late}`, 'nobody', r.created);
  }
  if (QUEUED.includes(r.state)) {
    if (s.pause) return out('paused', `Paused by ${s.pause.by}: ${r.id} queued (stage ${stageOf(r)})`, s.pause.by, s.pause.at);
    const build = work.filter(x => !isMergeStage(x.data?.stage)).at(-1);
    if (isMergeStage(r.data?.stage) && build?.end?.outcome === 'done') return out('landing', `${build.id} done (${stageOf(build)}); its merge ${r.id} is queued`, 'Norn', r.created);
    const row = s.queue?.rows?.[r.id];
    if (!row) return out('held', LANE_WORDS.held(r, s.queue ? 'not in the fill walk yet' : 'the fill walk is not read yet'), 'Norn', r.created);
    if (row.ready) return out('starting', handoffResume(r, byId) ? `Hand-off in progress - session ${sessionOf(r)} queued` : `${r.id} queued (stage ${stageOf(r)}): starts at the next fill`, 'Norn', r.created);
    const h = queueHold(row);
    return out('held', LANE_WORDS.held(r, h.why), h.who, r.created);
  }
  // the subject ended: where its work is decides, the records' rulings first (2.5)
  const o = r.end?.outcome ?? null, done = o === 'done', w = workOf1(r, s), at = w.since ?? since;
  const head = done ? `${r.id} done (${stageOf(r)})` : `${r.id} ${o ?? r.state}${r.end?.why ? `: ${r.end.why}` : ''}`;
  const park = l?.state === 'parked' ? lastEv(l, ['park']) : null, pq = park?.data?.q ? s.questions.find(q => q.id === park.data.q) : null;
  if (pq?.state === 'open') return out('waits-you', `Waits for you: ${pq.id} "${pq.data.title}"`, 'you', park.ts);
  if (pq?.state === 'answered') return out('applying', `Your ruling is being applied: you chose ${pq.answer?.choice ?? pq.answer?.text ?? '?'} on ${pq.id}; the next check-in applies it`, 'the check-in', lastEv(pq, ['answer']).ts);
  if (['landed', 'dropped', 'none'].includes(w.where)) {
    const wt = r.data?.worktree, dirty = s.git?.worktrees?.find(x => x.path === wt && x.dirty > 0);
    if (dirty && !s.runs.some(x => LIVE.includes(x.state) && x.data?.worktree === wt)) return out('off-main', `${w.words}; ${plural(dirty.dirty, 'uncommitted file')} in ${wt}, no run uses it`, 'the controller', at, 'stopped');
    const group = now - ts(at) < D ? 'today' : 'old';
    if (s.roadmap === null) return out('idle', LANE_WORDS.idle(`${w.words}; next stage unknown (the roadmap is not read yet)`), 'the controller', at, group);
    if (s.roadmap.length) return out('idle', LANE_WORDS.idle(`${w.words}; nothing queued`), 'the controller', at, group);
    // finished: the tick archives landed work by its shipped rule; a dropped lane waits for your Archive
    return out('finished', LANE_WORDS.finished(w.words), w.by === 'dlv' ? 'Norn' : 'you', at, group);
  }
  const oq = s.questions.filter(q => q.state === 'open').at(-1);
  if (oq) return out('waits-you', `Waits for you: ${oq.id} "${oq.data.title}"`, 'you', oq.created);
  if (park) return out('parked', LANE_WORDS.parked(park.by === 'owner' ? 'you' : `the ${park.by}`, park.data?.why ?? 'no reason given'), park.by === 'owner' ? 'you' : `the ${park.by}`, park.ts);
  if (['lost', 'killed'].includes(r.state) || (r.state === 'exited' && !['done', 'stopped', 'handoff'].includes(o)))
    return out('failed', `${r.id} ${r.state === 'killed' ? 'failed: killed' : r.state === 'lost' ? 'lost' : `failed: ${o ?? 'no result'}`}`, 'the controller', at);
  if (done && w.where === 'pr') {
    if (w.row === undefined) return out('landing', `${head}: PR #${w.pr}: state not read from GitHub yet`, 'Norn', at);
    if (!w.row) return out('landing', `${head}: PR #${w.pr}: no answer from GitHub for it yet`, 'Norn', at);
    if (w.row.auto || w.row.approved) return out('landing', `${head}: PR #${w.pr} merges when its checks pass`, 'Norn', at);
    return out('waits-you', `Waits for you: approve PR #${w.pr} (${r.id}, ${stageOf(r)})`, 'you', at);
  }
  // a lane held (norn lane claim) for a check: its holder moves it next (MAIL-b-388, solve-shack view3d-wgpu-plan S4)
  const hold = holdOf(l, now);
  if (done && w.where === 'dlv') return hold ? out('landing', `${head}: awaits its merge - held by ${holdWho(hold)} until ${hhmm(hold.until)}${hold.why ? ` (${hold.why})` : ''}`, holdWho(hold), hold.ts)
    : out('landing', `${head}: awaits its merge`, 'Norn', at);
  if (w.where === 'reverted') return out('off-main', `${head}: ${w.words}`, 'the controller', at, 'land');
  if (['off', 'gone'].includes(w.where)) return out('off-main', `${head}; ${w.words}`, 'the controller', at, done ? 'land' : 'stopped');
  if (w.where === 'unchecked') return done ? out('idle', LANE_WORDS.idle(`${stageOf(r)} done (${r.id}); ${w.words}`), 'Norn (the next scan)', at, now - ts(at) < D ? 'today' : 'old')
    : out('stopped', `${head}; ${w.words}`, 'the controller', at);
  return out('stopped', `${head}; ${w.words}`, 'the controller', at);
}
