// Lane state (RM-a-87, notes/lane-state/PLAN.md section 2): ONE answer to "what is this lane doing, why, and who moves it next", for
// every page and act. Eleven readers each picked "the lane's run" by their own rule and each read a store all the lane's stages share,
// so one row showed facts of three runs (the ci-fix row of 3 December). Here the subject run is chosen once (2.2), every source answers
// only for the run it is about and only when it was read after that run ended (2.3), and an unread source is "not checked", never a
// state (2.5 rule 8). The answer is pure: the caller builds the world (2.1) and laneSnap / laneState / lanesState never read - no fs,
// no git, no clock but world.now. laneWorld is the one reader: the world from a state dir's files, for the CLI and the tick.
//   laneWorld(state, extra)    -> the world, each file read once, no git
//   laneSnap(world, lane)      -> the slice of the world for one lane
//   laneState(snap)            -> { lane, home, state, reason, who, run, stage, group, since, as_of, facts[], acts[], valid_until }
//   lanesState(world, { all }) -> one laneState per lane, kept until an input or a time rule changes it (PLAN 5)
//   factWords(fact, state)     -> a fact's words as a page prints them: another run's fact leads with its run and stage (2.3 rule 2)
import fs from 'node:fs';
import path from 'node:path';
import { isMergeStage } from './usageguard.mjs';
import { firstReason } from './waitwords.mjs';
import { STALE_MS, hbPath } from './runs.mjs';
import { says as plural } from './collide.mjs';
import { handoffOf } from './lanes.mjs';
import { IDLE_H, lanePathsFile, laneRulesFile } from './lifecycle.mjs';
import { holdsStarts, readPause, pauseFiles } from './pausemode.mjs';
import { briefPlan, statedTicks } from './progress.mjs';
import { loadDeliverables } from './deliverables.mjs';
import { readBranches } from './branches.mjs';
import { readJsonS } from './fsnap.mjs';
import { fwd } from './config.mjs';
import { loadRoadmap } from './roadmap.mjs';
import { idNum, laneNameIn, homeOfId, holdOf, holdWho, hhmm, loadState, homeOf } from './records.mjs';

const LIVE = ['queued', 'claimed', 'running'], QUEUED = ['queued', 'claimed'], BOOKKEEPING = ['withdrawn', 'filled'], SETTLED = ['landed', 'dropped', 'none'];
const D = 864e5, H = 3600e3, MIN = 60000;
const hm = t => String(t ?? '').slice(11, 16);
const ts = t => Date.parse(t ?? '') || 0;
const key = p => fwd(p ?? '').toLowerCase();   // one path, however a record or the scan spelled it
const lastEv = (it, evs) => it?.history?.findLast(h => evs.includes(h.ev)) ?? null;
const endOf = r => lastEv(r, ['end', 'lost', 'kill'])?.ts ?? r.updated;
/** what the calls since the last reset cost: laneState calls, records the index visited, whereOf answers (tests/lane-state-speed.test.mjs) */
export const laneStateCounts = { calls: 0, scans: 0, work: 0 };

// The owner's rulings on the words, in this one map. DEC-b-224 (Q-b-106): "parked" is never said of work Norn holds - a queued run reads
// "Queued: ..." with its reason; planned work not queued yet reads "Awaiting queue assignment by the controller" with the stage it waits
// to queue; every pause or park names who, how long (indefinitely, or until a named condition), why, and the follow-up when there is
// one. DEC-b-225 (Q-b-107 = b): an idle lane sits in Waiting until its next stage is queued or it finishes. The group ids are boardOf's.
export const LANE_WORDS = {
  queued: (r, why) => `Queued: ${r.id} (stage ${stageOf(r)}), ${why}`,
  set: (verb, who, until, why, then = null) => `${verb} by ${who}${until ? ` until ${until}` : ', indefinitely'}: ${why}${then ? `; ${then}` : ''}`,
  unqueued: (next, what) => `Awaiting queue assignment by the controller: ${next}; ${what}`,
  idle: what => `Idle: ${what}`,
  finished: what => `Finished: ${what}`,
  group: { archived: 'archived', away: 'away', running: 'running', failed: 'stopped', paused: 'waiting', landing: 'land', held: 'waiting', starting: 'waiting',
    'waits-you': 'needs', applying: 'parked', parked: 'parked', stopped: 'stopped', 'off-main': 'stopped', idle: 'waiting', finished: 'today', new: 'waiting' },
};
const stageOf = r => r?.data?.stage ?? 'no stage';
const whoRan = r => [r.data?.executor, r.data?.model, r.data?.effort].filter(Boolean).join(' ');
// who set a pause or a park, as the owner reads it (DEC-b-224: the owner is "you"; the controller is not a person; Norn acts automatically)
const BY = { owner: 'you', dashboard: 'you', controller: 'the controller', chat: 'the controller', checkin: 'the check-in', tick: 'Norn automatically', launcher: 'Norn automatically' };
const byWho = by => (by == null ? 'no one named' : BY[by] ?? by), mover = who => (who === 'Norn automatically' ? 'Norn' : who);
// the roadmap's first entry left for the lane, as the stage it waits to queue (an item id names the item, not a stage)
const nextOf = left => `${/^[A-Z]+-/.test(left[0]) ? `the next stage of ${left[0]}` : `stage ${left[0]}`}${left.length > 1 ? ` (+ ${left.length - 1} more)` : ''}`;
// the queue's first hold in the row's words, and who clears it (waitwords firstReason: only an answer or a login waits for a person).
// DEC-b-224: a slot wait reads "waits for a free slot", another lane's "waits for lane y's claim on <files>"; #407's words for the usage guard
const SLOTS = ['kept', 'ceiling', 'reserved', 'share', 'cap'];
function queueHold(row) {
  const f = firstReason(row), q = f.code === 'after' && /^waits for your answer \((\S+)\)/.exec(f.text)?.[1], lane = f.code === 'collide' && /^collide: \w+(?: \(([^)]*)\))?.*\blane (\S+)/.exec(f.term);
  if (q) return { why: `waits for your answer to ${q}`, who: 'you' };
  if (f.code === 'login') return { why: f.text, who: 'you' };
  if (['ruling', 'refused', 'unknown'].includes(f.code)) return { why: f.text, who: 'the controller' };
  if (SLOTS.includes(f.code)) return { why: 'waits for a free slot', who: 'Norn' };
  if (f.code === 'merge') return { why: 'waits for a free merge slot', who: 'Norn' };
  if (f.code === 'usage') return { why: /RATE_OK=0/.test(f.term) ? 'held by the usage rate cap' : `held by the usage guard (${f.text.replace(/^held: /, '')})`, who: 'Norn' };
  if (lane) return { why: `waits for lane ${lane[2]}'s claim${lane[1] ? ` on ${lane[1]}` : ''}`, who: 'Norn' };
  return { why: f.text, who: 'Norn' };
}

// one pass over the records: each lane's record, its runs and deliverables (oldest first), its questions, the worktrees by path.
// lanesState asks it once per world: a filter of every record per lane was lanes x records
function indexOf(world) {
  const here = world.home?.id ?? null, ix = { here, lanes: new Map(), runs: new Map(), qs: new Map(), dlvs: new Map(), wts: new Map() };
  const put = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const i of Object.values(world.items || {})) {
    laneStateCounts.scans++;
    if (i.kind === 'lane') ix.lanes.set(laneNameIn(i.id, here), i);
    else if (i.kind === 'run' && i.data?.lane) put(ix.runs, i.data.lane, i);
    else if (i.kind === 'question' && i.data?.lane) put(ix.qs, i.data.lane, i);
  }
  for (const d of Object.values(world.dlvs || {})) { laneStateCounts.scans++; if (d.data?.lane) put(ix.dlvs, d.data.lane, d); }
  for (const m of [ix.runs, ix.dlvs]) for (const a of m.values()) a.sort((x, y) => idNum(x.id) - idNum(y.id));
  for (const w of world.git?.worktrees || []) ix.wts.set(key(w.path), w);
  return ix;
}

/** world (PLAN 2.1), lane name -> the one lane's slice: its record, runs oldest first, deliverables, the git / queue / live facts of its
 *  runs, the PR rows of its deliverables, its questions; a source the caller did not read stays null. ix: the world's index, when the
 *  caller asks for many lanes */
export function laneSnap(world, lane, ix = indexOf(world)) {
  const here = ix.here, record = ix.lanes.get(lane) ?? null, runs = ix.runs.get(lane) ?? [], dlvs = ix.dlvs.get(lane) ?? [];
  const pick = (o, ids) => Object.fromEntries(ids.filter(k => o && k in o).map(k => [k, o[k]])), ids = runs.map(r => r.id);
  const wts = [...new Set(runs.map(r => key(r.data?.worktree)).filter(Boolean))].map(k => ix.wts.get(k)).filter(Boolean);
  return { now: world.now, lane, here, home: record ? homeOfId(record.id, here) : here, record, runs, dlvs,
    maker: record?.run ? world.items[record.run] ?? null : null, questions: ix.qs.get(lane) ?? [],
    git: world.git ? { at: world.git.at, runs: pick(world.git.runs, ids), worktrees: wts } : null,
    queue: world.queue ? { at: world.queue.at, rows: pick(world.queue.rows, ids) } : null,
    dlv_rows: world.dlv_rows ? { at: world.dlv_rows.at, rows: pick(world.dlv_rows.rows, dlvs.map(d => d.id)) } : null,
    live: pick(world.live, ids), pause: world.pause ?? null, needs: world.needs?.[lane] ?? [],
    roadmap: world.roadmap ? world.roadmap[lane] ?? [] : null, notes: world.notes ?? {}, briefs: world.briefs ?? {} };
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

// 2.3 rule 3 + 2.5 rules 3-5: where run r's work is, from the one source allowed to speak for it -> { where, what (the words, no run or
// stage in them), tail (what its full line adds after the run id), key + src + at (the fact: at = the source's time), since, tone }
//   where: dropped | landed | pr | dlv | reverted | off | gone | none | nocommit | review | unchecked
const gitAge = (s, end) => (!s.git ? 'no git facts read' : ts(s.git.at) < ts(end) ? `git facts from ${hm(s.git.at)}, the run ended ${hm(end)}` : 'the scan has no answer for this run');
function whereOf(r, s) {
  laneStateCounts.work++;
  const end = endOf(r), at = s.git?.at ?? null, g = s.git && ts(at) >= ts(end) ? s.git.runs[r.id] ?? null : null, own = g?.own ?? null, done = r.end?.outcome === 'done', branch = r.end?.branch ?? r.data?.branch ?? null;
  const from = (key, src) => (where, what, at, o = {}) => ({ where, what, key, src, at, since: at, ...o }), rec = from('work', 'records'), dlv = from('delivery', 'records');
  if (r.drop) return rec('dropped', `dropped - ${r.drop.why}${branch ? ` (kept on branch ${branch})` : ''}`, lastEv(r, ['drop']).ts, { tone: 'muted' });
  if (r.landed) return rec('landed', 'landed on main', lastEv(r, ['landed']).ts, { tail: `; ruled: ${r.landed.why}` });
  // a deliverable answers for r only after a create / done that names r or a later run (claim-orphan's guard, here once), and only up to
  // the next stage's done after a merge: a PR opened before r's done, or merged for a later stage, is another stage's
  for (const d of [...s.dlvs].reverse()) {
    const hist = d.history, di = hist.findIndex(h => ['create', 'done'].includes(h.ev) && h.data?.run && idNum(h.data.run) >= idNum(r.id));
    if (di < 0) continue;
    const rest = hist.slice(di + 1), mi = rest.findIndex(h => h.ev === 'merged'), cut = mi < 0 ? -1 : rest.findIndex((h, i) => i > mi && h.ev === 'done'), after = cut < 0 ? rest : rest.slice(0, cut);
    const m = after.findLast(h => h.ev === 'merged'), rv = after.findLast(h => h.ev === 'revert'), pr = after.findLast(h => h.ev === 'pr'), n = m?.data?.pr ?? pr?.data?.number ?? null;
    if (m && rv && ts(rv.ts) > ts(m.ts)) return dlv('reverted', `PR #${n} merged, then reverted on main (${String(rv.data.commit ?? '?').slice(0, 7)})`, rv.ts, { tone: 'red' });
    if (m) return dlv('landed', `landed as PR #${n}`, m.ts, { by: 'dlv', tail: g?.on_main === 'gone' ? '; its branch was rewritten before the merge' : '' });
    if (d.state === 'dropped') return dlv('dropped', `dropped - ${lastEv(d, ['drop'])?.data?.why ?? 'no reason given'}`, lastEv(d, ['drop']).ts, { tone: 'muted' });
    if (n == null) return dlv('dlv', 'awaits its merge', end);
    // GitHub's PR state only when read (2.5 rule 6): undefined = the rows not read, null = no answer for this one
    const row = s.dlv_rows ? s.dlv_rows.rows[d.id] ?? null : undefined, gh = (what, need = null) => ({ where: 'pr', pr: n, what, need, key: 'delivery', src: 'github', at: s.dlv_rows?.at ?? null, since: end });
    if (!row) return gh(row === undefined ? `PR #${n}: state not read from GitHub yet` : `PR #${n}: no answer from GitHub for it yet`);
    return row.auto || row.approved ? gh(`PR #${n} merges when its checks pass`) : gh(`PR #${n} open, awaits your approval`, 'approve');
  }
  // git answers only for the run it scanned, after that run ended (g is null before that)
  const git = (where, what, o = {}) => ({ where, what, key: 'work', src: 'git', at, since: end, ...o });
  if (!g) return git('unchecked', `not checked against git yet (${gitAge(s, end)})`, { tone: 'amber' });
  const review = r.review ? (r.review.refs || []).find(x => /^DEC-/.test(x)) ?? null : null;
  if (g.on_main === 'yes' && !done && !review) return git('review', `its ${plural(own, 'commit')} are on main (${g.how ?? 'on main'}); waits for the check-in's review`);
  if (g.on_main === 'yes') return git('landed', 'landed on main', { since: lastEv(r, ['review'])?.ts ?? end, tail: `${done ? '' : `, ${r.end?.outcome ?? r.state}`}${review ? `; ${review}` : ''}` });
  if (g.on_main === 'none') return done ? git('none', 'no commit') : git('nocommit', "it made no commit; waits for the controller's ruling");
  if (g.on_main === 'gone') return git('gone', `${plural(own, 'commit')} on no branch (reset or deleted)`, { tone: 'red' });
  if (g.on_main === 'no') return git('off', `${plural(own, 'commit')} not on main: no pull request, no run - open a pull request, or drop them`, { tone: 'red' });
  return git('unchecked', 'not checked against git yet (git could not tell)', { tone: 'amber' });
}
// a where as the reason's full line (its stage and run named), and as a fact's words (the fact carries its run)
const fullOf = (r, w) => (w.where === 'landed' ? `${stageOf(r)} ${w.what} (${r.id}${w.tail ?? ''})` : w.where === 'none' ? `${stageOf(r)} done (${r.id}), no commit` : w.what);
const shortOf = w => `${w.what}${w.tail ? ` (${w.tail.replace(/^[;,] /, '')})` : ''}`;
const endWord = r => (r.end?.outcome === 'done' ? 'done,' : `${r.end?.outcome ?? r.state}${r.end?.why ? `: ${r.end.why}` : ''};`);

// 2.3 rule 3: the notes speak for run x only when written at or after x started and, once it ended, by the time it ended (a later
// stage's lines in the lane's one notes file are not x's); the count is the brief's items the notes state done. Never for a queued run
function progressOf(c, x) {
  const find = (map, rel) => { const k = key(rel); return Object.entries(map).find(([p]) => key(p) === k || key(p).endsWith(`/${k}`))?.[1] ?? null; };
  const n = find(c.s.notes, x.data?.notes ?? `notes/${c.s.lane}/NOTES.md`), b = x.data?.brief ? find(c.s.briefs, x.data.brief) : null, at = ts(n?.mtime);
  if (!n || b == null || at < ts(lastEv(x, ['start'])?.ts ?? x.created) || (!LIVE.includes(x.state) && at > ts(endOf(x)) + 5 * MIN)) return;
  const items = briefPlan(b).items, { ticks } = statedTicks(n.text);
  if (items.length) c.F('progress', x, n.mtime, 'notes', `${items.filter(i => ticks.get(i.n)?.[0] === 'done').length} of ${items.length}`);
}

// the facts beside the state, each named as what it is (2.3 rules 1-2): a withdrawn run newer than the subject (never the subject, 2.2),
// the stage before (one, muted; the build a merge subject lands is its own work, not a stage before), the lane record's park when a run
// or its work is the state (2.5 rule 2), the lane's open questions
function beside(c) {
  const { s, r, work, build, park } = c, wd = s.runs.findLast(x => x.state === 'withdrawn' && (!r || idNum(x.id) > idNum(r.id))), we = wd ? lastEv(wd, ['withdraw']) : null;
  if (wd) c.F('withdrawn', wd, we?.ts ?? wd.updated, 'records', we?.data?.why ?? 'no reason given', 'muted');
  const bf = r ? work.findLast(x => x.id !== r.id && x.id !== build?.id && !LIVE.includes(x.state) && x.data?.stage !== r.data?.stage) : null;
  if (bf) { const w = whereOf(bf, s); c.F('before', bf, w.at, w.src, `${endWord(bf)} ${shortOf(w)}`, 'muted'); }
  if (park && !c.parkSaid) c.F('record', null, park.ts, 'records', `the lane record says parked: ${park.data?.why ?? 'no reason given'}`, 'muted');
  for (const q of s.questions) if (q.state === 'open') c.F('ask', null, q.created, 'records', `the lane asks you ${q.id} "${q.data?.title ?? ''}"`);
}

/** a fact's words as a page prints them: a fact of another run than the subject's leads with its run and stage (2.3 rule 2), so no cell
 *  of an older run reads as the row's own; no page prints fact.words of another run without it */
export const factWords = (f, st) => (f.key === 'withdrawn' ? `then ${f.run} withdrawn: ${f.words}` : f.run && f.run !== st.run ? `${f.run} (${f.stage ?? 'no stage'}): ${f.words}` : f.words);

/** snap (laneSnap) -> { lane, home, state, reason, who, run, stage, group, since, as_of, facts[], acts[], valid_until }: the table of
 *  PLAN 2.4, first match wins. facts: { key, run, stage, at, src, words, tone } (2.3); as_of: the oldest source time the state rests
 *  on; acts: archive | answer | open-pr | resume; valid_until: the next moment a time rule can change the answer | null */
export function laneState(s) {
  laneStateCounts.calls++;
  const { now, record: l } = s, byId = Object.fromEntries(s.runs.map(r => [r.id, r])), work = workOf(s.runs), r = subjectOf(work, byId);
  const c = { s, now, l, r, work, byId, facts: [], rest: [], until: [], acts: [], parkSaid: false,
    build: r && isMergeStage(r.data?.stage) ? work.findLast(x => !isMergeStage(x.data?.stage)) ?? null : null, park: l?.state === 'parked' ? lastEv(l, ['park']) : null };
  c.F = (key, run, at, src, words, tone = null) => { c.facts.push({ key, run: run?.id ?? null, stage: run?.data?.stage ?? null, at: at ?? null, src, words, tone }); };
  c.out = (state, reason, who, since = null, group = LANE_WORDS.group[state]) => {
    if (!['archived', 'away'].includes(state)) beside(c);
    const read = c.rest.filter(Boolean), as_of = read.length ? read.reduce((a, b) => (ts(b) < ts(a) ? b : a)) : since, due = c.until.filter(t => t > now);
    // 2.5 rule 9: an act on the lane only on an answer no older than its subject's end
    if (state === 'finished' && ts(as_of) >= ts(endOf(r))) c.acts.push('archive');
    if (s.questions.some(q => q.state === 'open')) c.acts.push('answer');
    return { lane: s.lane, home: s.home, state, reason, who, run: r?.id ?? null, stage: r?.data?.stage ?? null, group: s.needs.length && state !== 'archived' ? 'needs' : group,
      since, as_of, facts: c.facts, acts: c.acts, valid_until: due.length ? new Date(Math.min(...due)).toISOString() : null };
  };
  if (l?.state === 'archived') { const a = lastEv(l, ['archive']); return c.out('archived', `Archived ${a.ts.slice(0, 10)} by ${a.by}: ${a.data?.why ?? 'no reason given'}`, 'nobody', a.ts); }
  return !r ? noRun(c) : r.state === 'running' ? running(c) : QUEUED.includes(r.state) ? queued(c) : ended(c);
}

// no run of `work` at all: another home's lane, a check-in's orphan, a new lane, a lane idle by its rule
function noRun(c) {
  const { s, l, now } = c, age = now - ts(l?.created);
  if (s.home !== s.here) return c.out('away', `At home ${s.home}: no run of it known here`, `home ${s.home}`, l?.created);
  if (s.maker?.data?.kind === 'checkin' && s.maker.state !== 'running') {
    c.F('rule', null, l.created, 'records', 'the lane archives at the next tick: its check-in dispatched nothing');
    return c.out('new', 'No run: its check-in dispatched nothing - archives at the next tick', 'Norn', l.created);
  }
  // the words count whole hours: the answer changes at the rule's hour, then once an hour
  c.until.push(ts(l?.created) + Math.max(IDLE_H, Math.floor(age / H) + 1) * H);
  if (age > IDLE_H * H) return c.out('new', `Idle: no run for ${Math.floor(age / H)} h - start it, park it or archive it`, 'the controller', l?.created, 'old');
  return c.out('new', s.roadmap?.length ? LANE_WORDS.unqueued(nextOf(s.roadmap), 'no run yet') : 'No run yet', 'the controller', l?.created);
}

// a live run is the state; the lane record's park is only a fact beside it (2.5 rule 2)
function running(c) {
  const { s, r, now, byId } = c, lv = s.live[r.id] ?? {}, age = lv.hb_age_ms ?? 0;
  // the sweep's evidence (runs.hbLate: CPU, or output moving) is what tells a late beat from a dead run; the lost line counts minutes
  if (age > STALE_MS && !lv.late) { c.until.push(now + MIN); return c.out('failed', `${r.id} lost: no heartbeat for ${Math.round(age / MIN)} min`, 'the controller', r.updated); }
  c.until.push(lv.late ? now + 1 : now - age + STALE_MS);   // a late line counts seconds; a fresh beat is stale at this moment if none follows
  progressOf(c, r);
  const late = lv.late ? ` - heartbeat late (${Math.round(age / 1000)} s, ${lv.late.cpu != null ? `CPU ${lv.late.cpu} %` : `output ${Math.round(lv.late.output_age / 1000)} s ago`})` : '';
  const ho = handoffOf(r, byId, { talked: () => lv.talked ?? true, now });
  return c.out('running', ho?.step === 'starting' ? `Hand-off in progress - session ${ho.session} starting${late}` : `${r.id} running stage ${stageOf(r)} (${whoRan(r)})${late}`, 'nobody', r.created);
}

// a queued subject: paused by a person, the merge of a done build, held by the fill walk's first reason, or ready
function queued(c) {
  const { s, r, now, byId, build } = c, at = r.created;
  if (holdsStarts(s.pause)) {
    const who = byWho(s.pause.by);
    c.acts.push('resume');
    c.F('hold', null, s.pause.at, 'queue', `the lane's queued run waits behind the PAUSED file (mode ${s.pause.mode})`);
    return c.out('paused', LANE_WORDS.set('Paused', who, `${who === 'you' ? 'you resume' : 'resumed'} (norn resume)`, s.pause.why ?? 'no reason given', `then ${r.id} (stage ${stageOf(r)}) starts at a fill`), mover(who), s.pause.at ?? at);
  }
  if (build?.end?.outcome === 'done') {
    const w = whereOf(build, s);
    progressOf(c, build);
    if (w.where !== 'unchecked') c.F(w.key, build, w.at, w.src, shortOf(w), w.tone);
    return c.out('landing', `${build.id} done (${stageOf(build)}); its merge ${r.id} is queued`, 'Norn', at);
  }
  const row = s.queue?.rows?.[r.id], ho = handoffOf(r, byId, { now });
  c.rest.push(s.queue?.at);
  if (!row) return c.out('held', LANE_WORDS.queued(r, s.queue ? 'not in the fill walk yet' : 'the fill walk is not read yet'), 'Norn', at);
  if (row.ready) return c.out('starting', ho?.step === 'queued' ? `Hand-off in progress - session ${ho.session} queued` : LANE_WORDS.queued(r, 'starts at the next fill'), 'Norn', at);
  const h = queueHold(row);
  c.F('hold', r, s.queue.at, 'queue', h.why);
  return c.out('held', LANE_WORDS.queued(r, h.why), h.who, at);
}

// the subject ended: where its work is decides, the records' rulings first (2.5). A park outranks landing, waits-you, stopped and
// off-main, and loses to work on main (NOTES S1a: scenarios 7 and 8)
function ended(c) {
  const { s, l, r, now, park } = c, o = r.end?.outcome ?? null, done = o === 'done', w = whereOf(r, s), at = w.since ?? r.updated;
  const head = done ? `${r.id} done (${stageOf(r)})` : `${r.id} ${o ?? r.state}${r.end?.why ? `: ${r.end.why}` : ''}`;
  const who = park ? byWho(park.by) : null, pq = park?.data?.q ? s.questions.find(q => q.id === park.data.q) : null;
  progressOf(c, r);
  c.F(w.key, r, w.at, w.src, shortOf(w), w.tone ?? null);
  c.rest.push(w.at);
  if (pq?.state === 'open') { c.parkSaid = true; return c.out('waits-you', `Waits for you: ${pq.id} "${pq.data.title}"; parked by ${who} until you answer, then the next check-in applies it`, 'you', park.ts); }
  if (pq?.state === 'answered') { c.parkSaid = true;
    return c.out('applying', `Your ruling is being applied: you chose ${pq.answer?.choice ?? pq.answer?.text ?? '?'} on ${pq.id}; parked by ${who} until the next check-in applies it`, 'the check-in', lastEv(pq, ['answer']).ts); }
  if (SETTLED.includes(w.where)) return settled(c, w, at);
  const oq = s.questions.filter(q => q.state === 'open').at(-1), kill = lastEv(r, ['kill']), red = r.end?.dod?.ok === false;
  if (oq) return c.out('waits-you', `Waits for you: ${oq.id} "${oq.data.title}"`, 'you', oq.created);
  if (park) { c.parkSaid = true; return c.out('parked', LANE_WORDS.set('Parked', who, null, park.data?.why ?? 'no reason given'), mover(who), park.ts); }
  if (r.state === 'lost') return c.out('failed', `${r.id} lost: no heartbeat`, 'the controller', at);
  if (r.state === 'killed') return c.out('failed', `${r.id} failed: killed${kill?.by ? ` by ${byWho(kill.by)}` : ''}`, 'the controller', at);
  if (red || !['done', 'stopped', 'handoff'].includes(o)) return c.out('failed', `${r.id} failed: ${red ? r.end.why ?? 'its Done check is red' : `ended without a result (${o ?? 'no outcome'})`}`, 'the controller', at);
  if (done && w.where === 'pr') return w.need === 'approve' ? c.out('waits-you', `Waits for you: approve PR #${w.pr} (${r.id}, ${stageOf(r)})`, 'you', at) : c.out('landing', `${head}: ${w.what}`, 'Norn', at);
  // a lane held (norn lane claim) for a check: its holder moves it next (MAIL-b-388, solve-shack view3d-wgpu-plan S4)
  const hold = holdOf(l, now);
  if (done && w.where === 'dlv' && hold) {
    const words = `held by ${holdWho(hold)} until ${hhmm(hold.until)}${hold.why ? ` (${hold.why})` : ''}`;
    c.until.push(ts(hold.until));
    c.F('hold', null, hold.ts, 'records', `the lane is ${words}`);
    return c.out('landing', `${head}: awaits its merge - ${words}`, holdWho(hold), hold.ts);
  }
  if (done && w.where === 'dlv') return c.out('landing', `${head}: awaits its merge`, 'Norn', at);
  if (w.where === 'reverted') return c.out('off-main', `${head}: ${w.what}`, 'the controller', at, 'land');
  if (w.where === 'off') c.acts.push('open-pr');
  if (['off', 'gone'].includes(w.where)) return c.out('off-main', `${head}; ${w.what}`, 'the controller', at, done ? 'land' : 'stopped');
  if (done && w.where === 'unchecked') return c.out('idle', LANE_WORDS.idle(`${stageOf(r)} done (${r.id}); ${w.what}`), 'Norn (the next scan)', at);
  if (o === 'handoff' && !r.resume) c.acts.push('resume');
  return c.out('stopped', `${head}; ${w.what}`, 'the controller', at);
}

// the subject's work is on main, ruled dropped, or it made no commit: idle or finished. 2.5 rule 8, unknown never upgrades: finished
// needs evidence for every piece - no uncommitted file (git read after the end), the roadmap read and no stage left, nothing live, every
// other ended run of `work` closed or dropped by the same rules - and the first piece missing is named, the lane staying idle
function settled(c, w, at) {
  const { s, r, now, work } = c, full = fullOf(r, w), wt = r.data?.worktree, end = endOf(r), scanned = !!s.git && ts(s.git.at) >= ts(end);
  const dirty = scanned ? s.git.worktrees.find(x => key(x.path) === key(wt) && x.dirty > 0) : null, idle = (what, who = 'the controller') => c.out('idle', what, who, at);
  if (dirty && !s.runs.some(x => LIVE.includes(x.state) && x.data?.worktree === wt)) {
    const words = `${plural(dirty.dirty, 'uncommitted file')} in ${wt}, no run uses it`;
    c.F('work', r, s.git.at, 'git', words, 'amber');
    c.rest.push(s.git.at);
    return c.out('off-main', `${full}; ${words}`, 'the controller', at, 'stopped');
  }
  if (s.roadmap === null) return idle(LANE_WORDS.idle(`${full}; next stage unknown (the roadmap is not read yet)`));
  if (s.roadmap.length) return idle(LANE_WORDS.unqueued(nextOf(s.roadmap), full));
  if (!scanned) return idle(LANE_WORDS.idle(`${full}; its worktree is not checked yet (${gitAge(s, end)})`), 'Norn (the next scan)');
  c.rest.push(s.git.at);
  const live = s.runs.find(x => LIVE.includes(x.state));
  if (live) return idle(LANE_WORDS.idle(`${full}; ${live.id} (${live.data?.role ?? live.data?.kind ?? 'run'}) is ${live.state}`), 'nobody');
  for (const x of work) if (x.id !== r.id) { const wx = whereOf(x, s); if (!SETTLED.includes(wx.where)) return idle(LANE_WORDS.idle(`${full}; ${x.id} (${stageOf(x)}) is not closed: ${wx.what}`)); }
  // finished: the tick archives landed work by its shipped rule; a dropped lane, or one landed with no deliverable, waits for your Archive
  if (w.by === 'dlv') c.F('rule', null, at, 'records', 'the lane archives at the next tick');
  c.until.push(ts(at) + D);
  return c.out('finished', LANE_WORDS.finished(full), w.by === 'dlv' ? 'Norn' : 'you', at, now - ts(at) < D ? 'today' : 'old');
}

// ---------- computed once per change (PLAN 5) ----------
// Per fold (the items object): the last world's input identities, the index and each lane's answer. A request with no input changed
// and no time rule due returns the kept rows - 0 laneState calls; a time rule due recomputes its lane only. live joins by what the
// words read (late or not, talked, stale or not), never by its ages: a heartbeat ticking recomputes nothing
const MEMO = new WeakMap();
const sigOf = w => [w.dlvs, w.git, w.dlv_rows, w.roadmap, w.notes, w.briefs, w.queue?.at ?? null, w.paths?.at ?? null, w.probe?.at ?? null, w.home?.id ?? null,
  JSON.stringify([w.pause ?? null, w.needs ?? null, Object.entries(w.live || {}).map(([id, v]) => [id, !!v.late, v.talked ?? null, (v.hb_age_ms ?? 0) > STALE_MS])])];
/** world -> one laneState per lane, in the records' order (an archived lane only with all: its state is one line, asked for with the
 *  Archived group); the same array back while nothing changed */
export function lanesState(world, { all = false } = {}) {
  const now = world.now, sig = [all, ...sigOf(world)], m = MEMO.get(world.items), same = !!m && sig.every((x, i) => x === m.sig[i]);
  if (same && !(m.until <= now)) return m.rows;
  const ix = same ? m.ix : indexOf(world), names = same ? m.names : [...new Set([...ix.lanes.keys(), ...ix.runs.keys()])].filter(n => all || ix.lanes.get(n)?.state !== 'archived');
  const rows = names.map((n, i) => { const old = same ? m.rows[i] : null; return old && !(old.valid_until && ts(old.valid_until) <= now) ? old : laneState(laneSnap(world, n, ix)); });
  MEMO.set(world.items, { sig, ix, names, rows, until: rows.reduce((a, x) => (x.valid_until ? Math.min(a, ts(x.valid_until)) : a), Infinity) });
  return rows;
}

// ---------- the one reader ----------
/** the derived roadmap items (roadmap.mjs itemsOf(buildTree): [{ id, links, status }]) -> world.roadmap, { lane: [the ids of its items
 *  still open] }: a lane with a link and nothing open gets []. For a caller that built the tree - it asks git, so laneWorld does not */
export function roadmapLeft(items, here = null) {
  const out = {};
  for (const i of items || []) for (const x of i.links || []) if (String(x).startsWith('lane:')) { const a = out[laneNameIn(`L:${String(x).slice(5)}`, here)] ??= []; if (!['shipped', 'dropped'].includes(i.status)) a.push(i.id); }
  return out;
}
/** state dir -> the world (PLAN 2.1) from its files: each read once, no git, no process, no network. A source no file holds is null
 *  (not read), never a guess: the PR rows (GitHub), the fill walk's rows (the digest keeps them in memory) and the roadmap's lanes when
 *  it has items (an item's status is derived through git: roadmap.mjs buildTree; a roadmap with no item is {}: nothing left on any
 *  lane). extra, spread last, is what a live caller already probed (dlv_rows, queue, roadmap: roadmapLeft, live, needs, now). needs
 *  here = the lane's open questions (the Inbox's other rows are the dashboard's). live = each running run's heartbeat age as the sweep
 *  reads it (the .hb mtime; none yet = since its start); notes / briefs = the files a running run names, relative to the state dir */
export function laneWorld(state, extra = {}) {
  const now = extra.now ?? Date.now(), items = loadState(state).items, all = Object.values(items), at = p => path.resolve(state, p);
  // a file that is missing or does not parse is "not read": null here, and the state says "not checked" for it (2.5 rule 8)
  const quiet = f => { try { return f(); } catch { return null; } };
  const read = p => quiet(() => fs.readFileSync(at(p), 'utf8')), mtime = p => quiet(() => fs.statSync(at(p)).mtimeMs);
  const br = readBranches(state), running = all.filter(r => r.kind === 'run' && r.state === 'running'), needs = {}, notes = {}, briefs = {};
  const road = quiet(() => (Object.keys(loadRoadmap(state).items).length ? null : {}));
  for (const q of all) if (q.kind === 'question' && q.state === 'open' && q.data?.lane) (needs[q.data.lane] ??= []).push(q.id);
  for (const { data: d } of running) {
    const n = d?.notes ? read(d.notes) : null, b = d?.brief ? read(d.brief) : null;
    if (n !== null) notes[at(d.notes)] = { text: n, mtime: new Date(mtime(d.notes)).toISOString() };
    if (b !== null) briefs[at(d.brief)] = b;
  }
  return { now, home: homeOf(state), items, dlvs: loadDeliverables(state), dlv_rows: null,
    git: br?.at ? { at: br.at, runs: br.runs ?? {}, branches: br.refs ?? [], worktrees: br.worktrees ?? [] } : null,
    paths: readJsonS(lanePathsFile(state)), probe: readJsonS(laneRulesFile(state)), queue: null,
    pause: quiet(() => readPause(pauseFiles(state))), roadmap: road, needs, holds: {}, conflicts: {},
    live: Object.fromEntries(running.map(r => [r.id, { hb_age_ms: now - (mtime(hbPath(state, r.id)) ?? Date.parse(r.created)), late: null, talked: true }])),
    notes, briefs, away: {}, ...extra };
}
