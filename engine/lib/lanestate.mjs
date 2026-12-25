// Lane state (RM-a-87, notes/lane-state/PLAN.md section 2): ONE answer to "what is this lane doing, why, and who moves it next", for
// every page and act. Eleven readers each picked "the lane's run" by their own rule and each read a store all the lane's stages share,
// so one row showed facts of three runs (the ci-fix row of 3 December). Here the subject run is chosen once (2.2), every source answers
// only for the run it is about and only when it was read after that run ended (2.3), and an unread source is "not checked", never a
// state (2.5 rule 8). The answer is pure: the caller builds the world (2.1) and laneSnap / laneState / lanesState never read - no fs,
// no git, no clock but world.now. laneWorld is the one reader: the world from a state dir's files, for the CLI and the tick.
//   laneWorld(state, extra)    -> the world, each file read once, no git
//   laneSnap(world, lane)      -> the slice of the world for one lane
//   laneState(snap)            -> { lane, home, state, reason, who, run, stage, group, since, as_of, facts[], acts[], valid_until, halt? }
//   lanesState(world, { all }) -> one laneState per lane, kept until an input or a time rule changes it (PLAN 5)
//   factWords(fact, state)     -> a fact's words as a page prints them: another run's fact leads with its run and stage (2.3 rule 2)
// S2b: the row's fact cells are these facts and nothing else - the work fact's tone is its mark (green: on main, blue: on its way,
// red: off main or lost, amber: not checked or uncommitted, muted: dropped), the delivery fact carries the PR track's step.
//   stateLine(state)           -> the reason and who moves it next, one line: what the Lanes row and STATUS.md print
// S4b (RM-a-134): a run stopped from outside says how it ended, then what its stopper meant by it (the intent on its kill, pause or
// Norn's lost: stopintent.mjs stopIntent), then the free why. paused and blocked wait for what clears them; superseded, withdrawn and
// discarded are no failure; no intent recorded is said, never guessed. Norn says the condition and does not act on it.
// S2a: lane-words' rules (PR #407) live here - the fill walk's hold, the rulings, the questions, the words - and lanes.mjs laneRows
// carries the answer to the Lanes row; no other module says what state a lane is in (tests/lane-state-guard.test.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { isMergeStage } from './usageguard.mjs';
import { firstReason } from './waitwords.mjs';
import { STALE_MS, hbPath } from './heartbeat.mjs';
import { intentWords, untilWords } from './stopintent.mjs';
import { says as plural } from './collide.mjs';
import { handoffOf, deciding, sessionOf, relaunchable, HANDOFF_WAIT_MS, LOST_RESUME_MAX_AGE_MS } from './handoffs.mjs';
import { loginCommand, authClassOf, readAuth } from './authguard.mjs';
import { holdsStarts, stopsTick, readPause, pauseFiles } from './pausemode.mjs';
import { briefPlan, laneStages, notesFiles, stageNotes, statedTicks } from './progress.mjs';
import { loadDeliverables, prRows } from './deliverables.mjs';
import { readBranches, runOnMain, builtThere } from './branches.mjs';
import { readJsonS } from './fsnap.mjs';
import { fwd } from './config.mjs';
import { endWords, loadRoadmap, shownWord } from './roadmap.mjs';
import { stageLanes, linkedLanes } from './planned.mjs';
import { actedOn, madeNone, reviewKind, uncarried } from './closure.mjs';
import { shapeWaits } from './runasks.mjs';
import { asksOwner } from './qshown.mjs';
import { ofPlan, planHold } from './proposals.mjs';
import { laneNameIn, laneIdIn, laneHere, homeOfId, holdOf, holdOnLane, holdWho, hhmm, loadState, homeOf, copyItems, archiveReads } from './records.mjs';
import { unanswered } from './qthread.mjs';
import { localDay, localTime, localMidnight, dayWord } from './clock.mjs';
import { NID, idNum } from './nid.mjs';
import { answerOf, mergeRounds, landedRuns, carries, wontLand, verdictOf, ownSays, prWaits, DELIVERY_MS } from './dlvmerge.mjs';
import { loadMqWhy } from './mqwhy.mjs';
import { follow as tipOf } from './after.mjs';
import { CONTINUES, LIVE, endMs, runEnd, stopOf } from './runchain.mjs';
import { workOf, workSince } from './runcount.mjs';

const BOOKKEEPING = ['withdrawn', 'filled'], SETTLED = ['landed', 'dropped', 'none'];
const D = 864e5, H = 3600e3, MIN = 60000;
// the lane rules' defaults (lifecycle.mjs lanePolicy reads a project's): idle after IDLE_H hours with no run, a done lane archived ARCHIVE_DAYS after its end
export const IDLE_H = 6, ARCHIVE_DAYS = 7;
// the tick's two caches of git answers: the path to main of each lane's finished work (lanepaths.mjs tickPaths), the lanes its archive probe found work of that main lacks (lifecycle.mjs tickLanes)
export const lanePathsFile = state => path.join(state, 'lane-paths.json'), laneRulesFile = state => path.join(state, 'lane-rules.json');
// the names a lane's branch may have: its LANE record's, its deliverables', norn/<lane> and the multi-home form norn/<home>/<lane>
export const laneBranchNames = (l, { home = null, lane = null, dlvs = [] } = {}) =>
  [...new Set([lane?.data?.branch, ...dlvs.map(d => d.data?.branch), `norn/${l}`, home ? `norn/${home}/${l}` : null].filter(Boolean))];
export const ts = t => Date.parse(t ?? '') || 0;
const key = p => fwd(p ?? '').toLowerCase();   // one path, however a record or the scan spelled it
const lastEv = (it, evs) => it?.history?.findLast(h => evs.includes(h.ev)) ?? null;
const endOf = r => runEnd(r)?.ts ?? r.updated;
// a why is one line of at most 100 characters: the row has one line, a record's why may be a paragraph (lane-words). Not the why of a hold (LANE_WORDS.set): what it waits for often stands at its
// end ("... go back to the owner after a week of nor..." hid a date ten days past, 22 December). The closed row clips it, its title and the opened row hold all of it
const oneLine = s => String(s).replace(/\s+/g, ' ').trim(), short = (s, n = 100) => { const t = oneLine(String(s).split(/\r?\n/)[0]); return t.length > n ? `${t.slice(0, n - 3)}...` : t; };
const NO_WHY = 'no reason given', whyOf = why => short(why ?? NO_WHY);
// a ruling's id: a decision or a directive, with or without a home letter (DEC-b-9, DIR-12)
const RULING = /\b(?:DEC|DIR)-(?:[a-z][a-z0-9]{0,15}-)?\d+\b/;
/** what the calls since the last reset cost: laneState calls, records the index visited, whereOf answers (tests/lane-state-speed.test.mjs) */
export const laneStateCounts = { calls: 0, scans: 0, work: 0 };

// The owner's rulings on the words, in this one map. DEC-b-224 (Q-b-106): "parked" is never said of work Norn holds - a queued run reads
// "Queued: ..." with its reason; planned work not queued yet reads "Awaiting queue assignment by the controller" with the stage it waits
// to queue; every pause or park names who, until when (a named condition; a record that holds none says nothing of an end: "indefinitely" stood over parks whose own reason
// names one), the whole why, and the follow-up when there is one. DEC-b-225 (Q-b-107 = b): an idle lane sits in Waiting until its next stage is queued or it finishes. The group ids are the
// Lanes page's (LANE_SHOW).
export const LANE_WORDS = {
  queued: (r, why) => `Queued: ${r.id}${tag(r, 'stage ')}, ${why}`,
  set: (verb, who, until, why, then = null) => `${verb}${who ? ` by ${who}` : ''}${until ? ` until ${until}` : ''}: ${oneLine(why ?? NO_WHY)}${then ? `; ${then}` : ''}`,
  unqueued: (next, what) => `Awaiting queue assignment by the controller: ${next}; ${what}`,
  idle: what => `Idle: ${what}`,
  halt: q => `nothing runs or is queued, and ${q.id} is open`,
  finished: what => `Finished: ${what}`,
  group: { archived: 'archived', away: 'away', running: 'running', failed: 'stopped', paused: 'waiting', landing: 'land', held: 'waiting', starting: 'waiting', handoff: 'waiting',
    'waits-you': 'needs', applying: 'parked', parked: 'parked', blocked: 'waiting', stopped: 'stopped', 'off-main': 'stopped', idle: 'waiting', finished: 'today', new: 'waiting' },
};
// a run is named with its stage when it has one; one with none by its id alone - no bracket, no "stage" word (C1 F3: "(stage no stage)")
const tag = (r, pre = '') => (r?.data?.stage ? ` (${pre}${r.data.stage})` : '');
const did = (r, verb, tail = '') => (r.data?.stage ? `${r.data.stage} ${verb} (${r.id}${tail})` : `${r.id} ${verb}${tail ? ` (${tail.replace(/^[;,] /, '')})` : ''}`);
const whoRan = r => [r.data?.executor, r.data?.model, r.data?.effort].filter(Boolean).join(' ');
// who set a pause or a park, as the owner reads it (DEC-b-224: the owner is "you"; the controller is not a person; Norn acts automatically)
const BY = { owner: 'you', dashboard: 'you', controller: 'the controller', chat: 'the controller', checkin: 'the check-in', tick: 'Norn automatically', launcher: 'Norn automatically' };
// mover: who lifts what `who` set. A check-in is over once it wrote its park or stop: the controller's to-do (mcp.mjs controllerTodo) and the digest's lane rows hold it
const byWho = by => (by == null ? 'no one named' : BY[by] ?? by), byNorn = who => (who === 'Norn automatically' ? 'Norn' : who), mover = who => (who === 'the check-in' ? 'the controller' : byNorn(who));
// what the roadmap leaves the lane (roadmapLeft: { item, stage } per stage), as what it waits to queue; only an item that names no stage is named itself (DEC-b-224 (1):
// "with the stage it waits to queue"). Of several, which one starts next is the controller's pick: the first declared was said, and another one ran in 7 of 12 cases (22 December)
const nextOf = left => {
  const { item } = left[0], ks = left.filter(x => x.item === item).map(x => x.stage), more = new Set(left.map(x => x.item)).size - 1, of = item ? ` of ${item}` : '';
  return `${ks[0] == null ? `the next stage${of}` : ks.length === 1 ? `stage ${ks[0]}${of}` : `one of the ${ks.length} stages left${of} (${ks.slice(0, 3).join(', ')}${ks.length > 3 ? ', ...' : ''})`}${more ? ` (+ ${plural(more, 'more item')})` : ''}`;
};
// whose move an open question is: yours alone when it is marked owner_only; the controller's while it has no options to pick from (runasks.mjs
// shapeWaits); any other is in your Inbox and a check-in may rule it (DIR-47), so it is either's. "the lane asks the controller" stood over all
// 76 such questions answered since 8 December, and you answered every one (22 December)
const asksYou = (q, now) => !!q.data?.owner_only && !shapeWaits(q, now), whoAnswers = (q, now) => (shapeWaits(q, now) ? 'the controller' : q.data?.owner_only ? 'you' : 'you or the controller');
// the queue's first hold (f: waitwords firstReason of the walk's row) in the row's words, and who clears it: a hold whose fix is your
// answer, or a login, waits for you. DEC-b-224: a slot wait reads "waits for a free slot" (the machine's CPU / memory gate, code busy,
// is one too), another lane's "waits for lane y's claim on <files>"; #407's words for the usage guard
// waits (waitsOf): what the ids in its terms are now. A stage that waits for a merge nobody makes - parked by hand, or refused - says so and names
// who lets it go: it read "waits for RUN-1916 to merge - Norn resumes it by itself" for 226 min in 8 cases (17 to 21 December). A question is
// yours only while it is open: answered, the check-in applies it
const SLOTS = ['kept', 'ceiling', 'reserved', 'share', 'cap', 'busy'];
// a question the walk's term names, answered since: it holds nothing any more, and what is left of the row does ("Q-1 is answered: it starts at the next fill" stood over a second question)
const metSince = (t, waits) => { const [, id, state] = /^after q:(\S+?):(\w+)/.exec(t) ?? [], q = waits[id]?.q; return !!q && q.state !== 'open' && !q.sent && !(state === 'applied' && q.state === 'answered'); };
// a question as it stands here: one answered here asks nobody any more, though it stays open in the fold until its home has written the answer (world.waits; sent: that home)
const asHere = (world, q) => { const w = q.state === 'open' ? world.waits?.[q.id] : null; return w ? { ...q, state: 'answered', sent: w.home, answer: { choice: w.choice }, history: [...q.history, { ev: 'answer', by: 'owner', ts: w.ts, data: { choice: w.choice } }] } : q; };
function queueHold(f, waits, now) {
  const [, id, state] = (['after', 'order'].includes(f.code) && /\b(?:run|dlv|q):(\S+?):(\w+)\b/.exec(f.term)) || [], on = waits[id] ?? {}, lane = f.code === 'collide' && /^collide: \w+(?: \(([^)]*)\))?.*\blane (\S+)/.exec(f.term);
  if (on.kept && state === 'merged') return { why: `${f.text}; ${on.kept.words}`, who: on.kept.who };
  if (on.q?.state === 'open') return { why: `waits for ${asksYou(on.q, now) ? 'your' : 'the'} answer to ${id}`, who: whoAnswers(on.q, now) };
  if (on.q?.sent) return { why: `waits for home ${on.q.sent} to write your answer to ${id}`, who: `home ${on.q.sent}` };
  if (on.q) return state === 'applied' && on.q.state === 'answered' ? { why: `waits for the check-in to apply your answer to ${id}`, who: 'the check-in' } : { why: `${id} is ${on.q.state}: it starts at the next fill`, who: 'Norn' };   // answered since the walk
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
  const here = world.home?.id ?? null, ix = { here, lanes: new Map(), runs: new Map(), qs: new Map(), dlvs: new Map(), wts: new Map(), away: new Map(), next: new Map(), copied: new Map(), waits: new Map(), halt: null, refs: new Map((world.git?.branches || []).map(b => [b.name, b])) };
  const put = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); }, rulings = [], live = [], asked = [];
  let ended = 0;
  for (const i of Object.values(world.items || {})) {
    laneStateCounts.scans++;
    if (i.kind === 'lane') ix.lanes.set(laneNameIn(i.id, here), i);
    else if (i.kind === 'run' && i.data?.lane) {
      put(ix.runs, i.data.lane, i);
      if (i.data.role === 'helper' || i.data.kind === 'checkin' || BOOKKEEPING.includes(i.state)) continue;
      if (LIVE.includes(i.state)) live.push(i); else ended = Math.max(ended, ts(endOf(i)));
    } else if (i.kind === 'question') {
      const q = asHere(world, i);
      if (i.data?.lane) put(ix.qs, laneHere(i, world.home, world.items), q);
      if (q.state === 'open' && i.history?.[0]?.by === 'controller' && (homeOfId(i.id, world.home?.bare_home) ?? here) === here) asked.push(i);   // this home's controller alone moves its lanes
    }
    else if (i.kind === 'decision' || i.kind === 'directive') rulings.push(i);
  }
  // The controller has asked something since the last run ended, and nothing runs or is queued: every idle lane waits for that answer. One project stood so for two days behind "What runs
  // next", and 7 of its 17 rows said "the controller moves it next" (22 December). A question on an open lane is about that lane, which shows it, and holds no
  // other: one on the wording of a file list stood on four lanes that had nothing to do with it
  const own = q => (ix.lanes.get(laneHere(q, world.home, world.items))?.state ?? 'archived') !== 'archived';
  if (!live.length) ix.halt = asked.filter(q => ts(q.created) >= ended && !own(q)).sort((a, b) => ts(a.created) - ts(b.created)).at(-1) ?? null;
  ix.cited = actedOn(rulings);   // the runs a decision or a directive names: acted on, whatever their review says (closure.mjs)
  for (const d of Object.values(world.dlvs || {})) { laneStateCounts.scans++; if (d.data?.lane) put(ix.dlvs, d.data.lane, d); }
  for (const m of [ix.runs, ix.dlvs]) for (const a of m.values()) a.sort((x, y) => idNum(x.id) - idNum(y.id));
  // the live runs of other lanes behind a run of this one: each by the runs it continues (carries: the work itself goes on there) or waits for (its gates and
  // inputs, a deliverable by the run that made it: an order between two lanes, no stage of this one) - each as the run it is now (after.mjs follow)
  const run = id => (id && world.items[id]?.kind === 'run' ? tipOf(world.items, world.items[id]).id : null), made = id => madeBy(world.dlvs?.[id]);
  for (const x of live) {
    const from = new Set(CONTINUES.map(k => world.items[x.data[k]]).filter(p => p?.kind === 'run' && p.data?.lane !== x.data.lane).map(p => p.id)), after = x.data.after ?? [];
    const gates = new Set([...after.filter(g => g.kind === 'run').map(g => run(g.id)), ...[...after.filter(g => g.kind === 'dlv').map(g => g.id), ...(x.data.inputs ?? [])].map(d => run(made(d)))].filter(id => id && !from.has(id) && world.items[id].data?.lane !== x.data.lane));
    for (const [ids, carries] of [[from, true], [gates, false]]) for (const id of ids) put(ix.next, id, { run: x, carries });
  }
  for (const w of world.git?.worktrees || []) ix.wts.set(key(w.path), w);
  // the other homes' copies by lane (records.mjs copyItems has put each one's lane in this home's form: a/x)
  for (const [h, a] of Object.entries(world.away || {})) for (const k of ['runs', 'dlvs']) for (const x of a[k] || []) {
    laneStateCounts.scans++;
    ix.copied.set(h, Math.max(ix.copied.get(h) ?? 0, ts(x.updated)));   // the newest change of a run or a deliverable of that home this machine holds
    if (x.data?.lane) (ix.away.get(x.data.lane) ?? ix.away.set(x.data.lane, { runs: [], dlvs: [] }).get(x.data.lane))[k].push(x);
  }
  return ix;
}

// the PR an intent names, by the records: merged (and not reverted since) when a deliverable's `merged` carries its number
const prOf = (world, n) => {
  const d = Object.values(world.dlvs || {}).find(x => x.history?.some(h => (h.ev === 'pr' && h.data?.number === n) || (h.ev === 'merged' && h.data?.pr === n)));
  const m = d ? lastEv(d, ['merged']) : null, rv = d ? lastEv(d, ['revert']) : null;
  return { merged: m?.data?.pr === n && !(rv && ts(rv.ts) > ts(m.ts)) ? m.ts : null };
};
// a deliverable nothing merges now - parked by hand with a reason (DELIVERABLES-SPEC 5), or refused by the controller at its done tip (dlvmerge.mjs
// wontLand) -> { words, who (moves it), at, parked } | null; n = its PR's number. Dropped work is no landing to wait for
function keptOf(d, n = null) {
  const no = wontLand(d);
  if (!no || no.kind === 'dropped') return null;
  const parked = no.kind === 'parked', e = lastEv(d, [parked ? 'park' : 'refuse']), by = byWho(e.by);
  return { words: LANE_WORDS.set(`${n == null ? 'its merge' : `PR #${n}`} is ${no.kind}`, by, parked ? 'it is unparked' : 'a newer done commit is accepted', no.why), who: parked ? mover(by) : 'the controller', at: e.ts, parked };
}
// what the merge queue found in the way of deliverable d (mqwhy.mjs, the words of its Deliverables row) -> { words, who } | null. "awaits its merge - Norn merges it by itself" stood for
// 656 min over a conflict no run was queued for (2 December). A look from before the deliverable's last event, or before a run of the lane was queued or ended, saw another moment; and a hold is
// said from the lane's record, which knows when it ends: while it lasts no other work is in the way, unless the holder accepted this. A landing that failed is (the accept lets Norn try it),
// and the holder moves that. A branch not pushed yet is not held up: the tick that found it so pushes it a moment later, and what keeps it from that has words of its own (whereOf's path). Work that lands after
// other work: whoever clears the way of that moves both, and once all of that has landed nothing is in the way. A list of slop findings has 1,100 characters: the line holds its head
const skipOf = (d, s) => {
  const e = s.mq?.[d.data?.branch], hold = holdOf(s.record, s.now), ahead = ['busy', 'after'].includes(e?.kind), ids = e?.kind === 'after' ? idsIn(e.why).filter(id => s.waits[id]) : [];
  if (!e || ['held', 'unpushed'].includes(e.kind) || (hold && ahead && verdictOf(d)?.ev !== 'accept') || ts(e.at) < Math.max(ts(d.updated), ...workOf(s.runs).map(r => ts(endOf(r)))) || (ids.length && ids.every(id => s.waits[id].over))) return null;
  const words = `its merge is held up: ${short(e.why, 300)}`, on = ids.find(id => s.waits[id].kept);
  return on ? { words: `${words}; ${on}: ${s.waits[on].kept.words}`, who: s.waits[on].kept.who } : { words, who: ahead ? 'Norn' : hold ? holdWho(hold) : 'the controller' };
};
const WAIT_IDS = new RegExp(`\\b(?:${['RUN', 'DLV', 'Q'].map(NID).join('|')})\\b`, 'g'), idsIn = t => t.match(WAIT_IDS) ?? [];
// the run that finished a deliverable's work, the last of its rounds
const madeBy = d => d?.history.findLast(h => ['create', 'done'].includes(h.ev) && h.data?.run)?.data.run;
// what keeps finished work from main that Norn does not clear by itself (w: whereOf's answer for it, runs: its lane's, hold: on its lane) -> { words, who, until (the hold's end) } | null:
// parked, refused, left by the merge queue, its PR closed, red or yours to approve, or its lane held with no word from the holder to land it. A run there that brings it in clears all but the first two
// and the hold, which outlasts it
const keptBy = (w, runs, hold) => {
  const until = hold ? { until: ts(hold.until) } : {};
  if (hold && w.where === 'dlv' && !w.mover && !w.accepted) return { words: `its lane is held by ${holdWho(hold)} until ${hhmm(hold.until)}`, who: holdWho(hold), ...until };
  if (!['pr', 'dlv'].includes(w.where) || (w.parked === undefined && runs.some(x => LIVE.includes(x.state) && carries(x.data?.stage)))) return null;
  return [undefined, 'Norn', 'unknown'].includes(w.mover) ? null : { words: w.what, who: w.mover, ...until };
};
// what the lane's queued runs wait for, by each id their walk rows name, and its finished work, by each one it lands after (mqwhy.mjs) -> { id: { run: the run it is now (after.mjs follow: a queue
// entry starts under a new id, a hand-off goes on in another), kept: who clears the way of its work to main (keptBy), as its own lane's line has it, over: its work is on main or dropped, q: the question (asHere) } }
function waitsOf(world, ix, runs, dlvs) {
  const terms = runs.filter(r => r.state === 'queued').flatMap(r => world.queue?.rows?.[r.id]?.terms ?? []), after = dlvs.map(d => world.mq?.[d.data?.branch]).filter(e => e?.kind === 'after').map(e => e.why);
  return Object.fromEntries([...terms, ...after].flatMap(idsIn).map(id => [id, ix.waits.get(id) ?? waitOn(world, ix, id)]));
}
// one such id. What its finished work lands after may wait in turn, so its lane is asked the same: a conflict two steps on was the controller's, and the first line said Norn (16 December)
function waitOn(world, ix, id) {
  const i = world.items[id], run = i?.kind === 'run' ? tipOf(world.items, i) : null, by = run ?? world.items[madeBy(world.dlvs?.[id])], it = { run, q: i?.kind === 'question' ? asHere(world, i) : null, kept: null, over: false };
  ix.waits.set(id, it);   // kept before the next step is read: a ring of waits ends here
  if (by?.end?.outcome === 'done') {
    const at = laneSnap(world, by.data?.lane, ix, false), w = whereOf(by, at);
    Object.assign(it, { kept: keptBy(w, at.runs, holdOf(at.record, world.now)), over: SETTLED.includes(w.where) });
  }
  return it;
}
/** world (PLAN 2.1), lane name -> the one lane's slice: its record, runs oldest first, deliverables, the git / queue / live facts of its
 *  runs, the PR rows of its deliverables, the merge queue's word on their branches (mq), its questions, another home's copies of its runs and deliverables (away, their git lines too; mine: this home's runs on the lane
 *  of the same name; copied: the newest change of its runs and deliverables here), the tick's archive
 *  days (world.policy: lifecycle.mjs lanePolicy; its default when the caller names none), the auth episodes (world.auth: authguard.mjs
 *  readAuth - LC2: an open one words a run that ended auth); a source the caller did not read stays null.
 *  ix: the world's index, when the caller asks for many lanes; waits: what its queued runs and its finished work wait for (waitsOf), of a lane that is only waited for (queued false) its finished work alone */
export function laneSnap(world, lane, ix = indexOf(world), queued = true) {
  const here = ix.here, record = ix.lanes.get(lane) ?? null, runs = ix.runs.get(lane) ?? [], dlvs = ix.dlvs.get(lane) ?? [];
  const pick = (o, ids) => Object.fromEntries(ids.filter(k => o && k in o).map(k => [k, o[k]])), ids = runs.map(r => r.id);
  const wts = [...new Set(runs.map(r => key(r.data?.worktree)).filter(Boolean))].map(k => ix.wts.get(k)).filter(Boolean), home = record ? homeOfId(record.id, here) : here, away = ix.away.get(lane) ?? null;
  // the scan's rows of the lane's branches, by every name it may have (another home's lane: norn/a/x)
  const branches = laneBranchNames(record ? laneNameIn(record.id, home) : lane, { home, lane: record, dlvs: [...dlvs, ...(away?.dlvs ?? [])] }).map(b => ix.refs.get(b)).filter(Boolean);
  // S4b: what the stops of the lane's runs name - the run or the question an intent waits for or was replaced by, wherever in the world
  // it lives (an audit on another lane), and a PR by the deliverable that carries its number: { merged: when | null }
  const refs = {};
  for (const r of runs) for (const h of r.history ?? []) {
    const i = h.data?.intent;
    for (const id of [i?.run, i?.q]) if (id && world.items?.[id]) refs[id] = world.items[id];
    if (i?.pr != null) refs[`PR #${i.pr}`] = prOf(world, i.pr);
  }
  return { now: world.now, lane, here, home, record, runs, dlvs, cited: ix.cited, refs, next: Object.fromEntries(ids.filter(id => ix.next.has(id)).map(id => [id, ix.next.get(id)])),
    maker: record?.run ? world.items[record.run] ?? null : null, questions: ix.qs.get(lane) ?? [], halt: ix.halt,
    git: world.git ? { at: world.git.at, runs: pick(world.git.runs, [...ids, ...(away?.runs ?? []).map(r => r.id)]), worktrees: wts, branches } : null,
    queue: world.queue ? { at: world.queue.at, rows: pick(world.queue.rows, ids) } : null, waits: waitsOf(world, ix, queued ? runs : [], dlvs),
    dlv_rows: world.dlv_rows ? { rows: pick(world.dlv_rows.rows, dlvs.map(d => d.id)) } : null, mq: pick(world.mq, dlvs.map(d => d.data.branch)),
    // the tick's last look at the way of the lane's work to main (lanepaths.mjs tickPaths); a run queued since is the step after it, and that look says nothing of it
    path: runs.some(r => ts(r.created) > ts(world.paths?.at)) ? null : world.paths?.paths?.[lane] ?? null, looked: world.paths?.at ?? null,
    live: pick(world.live, ids), pause: world.pause ?? null, needs: world.needs?.[lane] ?? [], away, mine: home === here ? [] : ix.runs.get(laneNameIn(lane, home)) ?? [], copied: ix.copied.get(home) ?? null, archive_days: world.policy?.archiveDays ?? ARCHIVE_DAYS, idle_h: world.policy?.idleH ?? IDLE_H, auto_merge: world.policy?.autoMerge ?? true,
    roadmap: world.roadmap ? world.roadmap[lane] ?? [] : null, notes: world.notes ?? {}, briefs: world.briefs ?? {}, auth: world.auth ?? null };
}

// 2.2: the work runs - no helper, no check-in, no queue bookkeeping; the subject = what the lane does now: the run that runs (the newest of
// two), else the one that just handed off (its supervisor starts the next session: handoffs.mjs deciding), else the queued one that starts
// next, else the newest run, followed to the tip of its hand-off chain.
// The newest live run by id was the subject: a stage queued behind the running one hid it (jobctl-now, 21 December: "Queued: RUN-2030" for
// the 31 min RUN-2027 ran). The chain stops at bookkeeping: a resume withdrawn before it started, or a filled queue entry, is never the
// subject (C1 F11)
// the queued run that starts next: none that waits for another live run of the lane (its after: names it, or the run it went on as: after.mjs
// follow), then the walk's order (its rows' position), else the oldest
function startsNext(queued, live, byId, rows) {
  const behind = x => (x.data?.after ?? []).some(c => c.kind === 'run' && live.some(y => y !== x && y.id === tipOf(byId, byId[c.id])?.id)), free = queued.filter(x => !behind(x)), at = x => rows[x.id]?.position ?? Infinity;
  return (free.length ? free : queued).sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)))[0] ?? null;   // a stable sort: the oldest first where the walk says nothing
}
function subjectOf(work, byId, rows = {}, now = Date.now()) {
  const live = work.filter(r => LIVE.includes(r.state)), of = state => live.filter(r => r.state === state);
  const s = of('running').at(-1) ?? work.findLast(r => deciding(r, now)) ?? startsNext(of('queued'), live, byId, rows) ?? work.at(-1) ?? null;
  let tip = s;
  for (const seen = new Set(); tip?.end?.outcome === 'handoff' && byId[tip.resume?.next] && !BOOKKEEPING.includes(byId[tip.resume.next].state) && !seen.has(tip.id); seen.add(tip.id)) tip = byId[tip.resume.next];
  return tip;
}

/** what brought merged work to main -> { pr, words (what a line says when no PR is known; '' = nothing) }: the PR of its `merged` event m, else what the scan knows of the run it landed (r, its line g).
 *  A merge the tick found through git names no PR and holds the branch's own last commit: "landed on main (merge 6d08b1b)" stood for PR #553, and on eleven more lanes (23 December). One with no tip
 *  is a revert reverted (deliverables.mjs scanReverts): it holds the commit on main that brought the work back */
function tookBy(m, g, r) {
  const t = g?.on_main === 'yes' ? g.took : null, d = m?.data?.how === 'git' ? m.data : null, own = d?.tip, merge = d && !own ? d.merge_commit : t?.sha && t.sha !== r?.end?.head ? t.sha : null;
  return { pr: m?.data?.pr ?? t?.pr ?? null, words: merge ? `merge ${String(merge).slice(0, 7)}` : own ? `its last commit ${String(own).slice(0, 7)}` : '' };
}
// 2.3 rule 3 + 2.5 rules 3-5: where run r's work is, from the one source allowed to speak for it -> { where, what (the words, no run or
// stage in them), tail (what its full line adds after the run id), key + src + at (the fact: at = the source's time), since, tone }
//   where: dropped | landed | pr | dlv | reverted | off | gone | none | nocommit | review | unchecked
// a delivery also says where it is on the PR track (S2b: the Lanes row's pips are this, never a second read of the deliverable):
// track { step: done | pr | merged | installed | dropped | superseded | reverted, pr, url, install (the project's target is an install: a fourth pip) }
// self: asked of the run itself (the stage before, a plan's stage), a run that made no commit has none (closure.mjs madeNone), unless one before it on its stage made some: that one's answer then,
// and made_by names it. A stage handed off after its commits and its next session only checked them, or the second run of a stopped stage accepted its commit: 37 stages by 24 December.
// Asked for its lane, the deliverable goes on to answer for such a run: the branch still waits for its merge, or landed with the runs before it - "B2 landed as PR #352" stood on four open
// lanes whose newest run was a resolve or an accepted commit
const gitAge = (s, end) => (!s.git ? 'no git facts read' : ts(s.git.at) < ts(end) ? `git facts from ${localTime(s.git.at)}, the run ended ${localTime(end)}` : 'the scan has no answer for this run');
function whereOf(r, s, self = false) {
  laneStateCounts.work++;
  const end = endOf(r), at = s.git?.at ?? null, g = s.git && ts(at) >= ts(end) ? s.git.runs[r.id] ?? null : null, own = g?.own ?? null, done = r.end?.outcome === 'done', branch = r.end?.branch ?? r.data?.branch ?? null;
  const from = (key, src) => (where, what, at, o = {}) => ({ where, what, key, src, at, since: at, ...o }), rec = from('work', 'records'), dlv = from('delivery', 'records');
  // a run is ruled when its review cites a decision or a directive, or acted at all - it cites more than the run and its reviewer, or a
  // decision / directive names the run (closure.mjs reviewKind, the one copy); the ruling's id is said where there is one
  const ruling = (r.review?.refs || []).find(x => RULING.test(x)) ?? null, ruled = !!ruling || reviewKind(r, s.cited) === 'acted', none = madeNone(r, g, ruled);
  if (r.drop) return rec('dropped', `dropped - ${whyOf(r.drop.why)}${branch ? ` (kept on branch ${branch})` : ''}`, lastEv(r, ['drop']).ts, { tone: 'muted' });
  if (r.landed) return rec('landed', 'landed on main', lastEv(r, ['landed']).ts, { tone: 'green', tail: `; ruled: ${whyOf(r.landed.why)}` });
  const maker = self && none && r.data?.stage && !carries(r.data.stage) ? s.runs.findLast(x => x.data?.stage === r.data.stage && idNum(x.id) < idNum(r.id) && s.git.runs[x.id]?.own) : null;
  if (maker) return { ...whereOf(maker, s, true), made_by: maker.id };
  // then the deliverable that answers for it (dlvmerge.mjs answerOf, the one rule: the Runs page's closure asks it too)
  const a = self && none ? null : answerOf(r, s.dlvs, { scan: g, runs: s.runs, rows: s.dlv_rows?.rows });
  if (a) {
    const { d, merged: m, reverted: rv } = a;
    // GitHub's PR state only when read (2.5 rule 6): a row with no state = no answer for this PR (deliverables.mjs prRows). The row also
    // says whether the project installs and the install has this work (the deliverables child's receipts): the track's fourth pip
    const row = s.dlv_rows?.rows[d.id] ?? null;
    // no PR since r's done, yet the deliverable's row names an open one: opened before it (the next stage ended while the lane's PR waited, or a run
    // opened it before its own done), it takes r along. "awaits its merge" stood there for 179 of 1,004 done runs, 20 to 29 min each (22 December)
    const riding = !m && a.pr.n == null && row?.number != null ? d.history.findLast(h => h.ev === 'pr' && h.data?.number === row.number)?.data : null, { n, url } = riding ? { n: riding.number, url: riding.url ?? null } : a.pr;
    // a merge no event names yet (roundPr), or one the scan saw first and names for the last run of the pull request only: it took along what had ended by then (a squash has no time: what
    // ended before that run), and the commits of its first stage are on main under no name git knows: the scan's "no" about them counts only beside a merge commit. "S1 is not closed: PR #7
    // merges when its checks pass - the controller moves it next" stood beside "S2 landed as PR #7"
    const tookAt = x => { const t = s.git.runs[x.id]; return t?.on_main === 'yes' && t.took?.pr === n && (g.on_main !== 'no' || !t.took.sha) ? t.took.at ?? endOf(x) : null; };
    const late = a.late ?? (!m && n != null && ['yes', 'none', 'no'].includes(g?.on_main) ? s.runs.map(tookAt).filter(t => t && ts(t) >= ts(end)).map(at => ({ at }))[0] : null);
    const track = step => ({ track: { step, pr: n, url: /^https:\/\//.test(url ?? '') ? url : null, install: !!row?.install } });
    if ((m || late) && !rv && self && g?.on_main === 'none') return dlv('none', `made no commit; its lane landed ${n != null ? `as PR #${n}` : 'on main'}`, late?.at ?? m.ts, { tone: 'green' });   // stopped, not reviewed yet: the Runs page's words
    if (late) return { ...dlv('landed', `landed as PR #${n}`, late.at, { by: 'dlv', tone: 'green', ...track('merged') }), src: 'github' };
    if (rv) return dlv('reverted', `${n != null ? `PR #${n} merged` : 'merged on main'}, then reverted on main (${String(rv.data.commit ?? '?').slice(0, 7)})`, rv.ts, { tone: 'red', ...track('reverted') });
    const by = m && n == null ? tookBy(m, g, r).words : '';
    if (m) return dlv('landed', n != null ? `landed as PR #${n}` : 'landed on main', m.ts, { by: 'dlv', tone: 'green', round: { d, seq: m.seq }, ...track(row?.install && row.installed ? 'installed' : 'merged'), tail: `${by && `; ${by}`}${g?.on_main === 'gone' ? '; its branch was rewritten before the merge' : ''}` });
    if (d.state === 'dropped') return dlv('dropped', `dropped - ${whyOf(a.dropped?.data?.why)}${d.data?.branch ? ` (kept on branch ${d.data.branch})` : ''}`, a.dropped?.ts ?? end, { tone: 'muted', ...track('dropped') });
    // superseded is its own place off the track: other work carries it, so "dropped" (it will not land) and "merged" (this run landed,
    // scenario 34's never) are both false of it - the words say what carries it
    if (d.state === 'superseded') return dlv('dropped', `superseded by ${a.dropped?.data?.by ?? 'other work'}: ${whyOf(a.dropped?.data?.why)}`, a.dropped?.ts ?? end, { tone: 'muted', ...track('superseded') });
    // held back, parked or refused: still not on main, and Norn merges neither. It read "awaits its merge - Norn" for 1,621 min over 108 parks.
    // A park alone holds nothing of the lane's archive (archiveHeld)
    const kept = keptOf(d, n);
    if (kept) return dlv('dlv', kept.words, kept.at, { tone: 'amber', parked: kept.parked, mover: kept.who, ...track(n == null ? 'done' : 'pr') });
    // the tick found its branch cannot go on to main: a file nobody committed lies beside it, or a rule holds it back. Somebody has to clear that; only a push it tries again is Norn's
    const held = n == null && s.path?.run === r.id && ['at_risk', 'stuck'].includes(s.path.state) ? s.path : null;
    if (held) return dlv('dlv', `its merge is held up: ${held.why}${held.again ? '; Norn tries again at its next tick' : ''}`, end, { tone: 'amber', mover: held.again ? 'Norn' : 'the controller', ...track('done') });
    const skip = n == null ? skipOf(d, s) : null;
    if (skip) return dlv('dlv', skip.words, end, { tone: skip.who === 'Norn' ? 'blue' : 'amber', mover: skip.who, skip: true, ...track('done') });
    if (n == null) return dlv('dlv', 'awaits its merge', end, { tone: 'blue', accepted: verdictOf(d)?.ev === 'accept', ...track('done') });   // accepted: Norn lands it under a hold too
    // what the open PR waits for and who moves it (dlvmerge.mjs prWaits). The fact's time is when GitHub gave the answer (the tick's ask), never when a reader
    // rebuilt its rows: an answer read 5 min after the PR merged is as old as it is (C3 3.1, PR #501)
    const p = prWaits(row, s.auto_merge);
    return { where: 'pr', pr: n, what: `PR #${n}${p.what}`, mover: { norn: 'Norn', controller: 'the controller', you: 'you' }[p.who] ?? 'unknown', ask: p.ask, auto: !!row?.auto, key: 'delivery', src: 'github', at: row?.at ?? null, since: end, tone: 'blue', ...track('pr') };
  }
  // git answers only for the run it scanned, after that run ended (g is null before that)
  const git = (where, what, o = {}) => ({ where, what, key: 'work', src: 'git', at, since: end, ...o });
  // the run's own end speaks until a scan has read it (dlvmerge.mjs ownSays): nothing changed = nothing to land; else its delivery is on its way
  const own1 = g ? null : ownSays(r, s.now);
  if (own1 === 'none') return rec('none', 'no commit', end, { tone: 'green' });
  if (own1 === 'due') return dlv('dlv', 'its delivery is being recorded', end, { tone: 'blue', until: ts(end) + DELIVERY_MS });
  if (!g) return git('unchecked', `not checked against git yet (${gitAge(s, end)})`, { tone: 'amber' });
  const how = `, ${outcomeWord(r)}${ruling ? `; ${ruling}` : ''}`;
  // merge-credit MC1: a no-result run left no words to review - its work on main (branches.mjs runOnMain) is all there is: landed
  if (g.on_main === 'yes' && !done && !ruled && !(r.end?.outcome === 'no-result' && runOnMain(g, r))) return git('review', `its ${plural(own, 'commit')} are on main (${g.how ?? 'on main'}); waits for the check-in's review`);
  // a git landing names what took it: the PR, else the commit on main (8 characters)
  const took = g.took?.pr != null ? `PR #${g.took.pr}` : g.took?.sha ? String(g.took.sha).slice(0, 8) : null;
  if (g.on_main === 'yes') return git('landed', took ? `landed as ${took}` : 'landed on main', { tone: 'green', since: lastEv(r, ['review'])?.ts ?? end, tail: done ? (ruling ? `; ${ruling}` : '') : how });
  // a run that ended without DONE before it made a commit is closed once ruled: nothing of it is off main (rate-override, RUN-b-1505)
  if (none) return done ? git('none', 'no commit', { tone: 'green' }) : git('none', 'made no commit', { tone: 'green', since: lastEv(r, ['review'])?.ts ?? end, tail: how, ruled: true });
  // S4b: a run stopped from outside before it made a commit. "killed" alone read as work at risk (Sappers RUN-1062: killed 18 s in).
  // Its worktree, read by the same scan after its end, says what is left: clean or gone = nothing lost (nothing: no commit and no
  // file is positive evidence); uncommitted files are named, with the scan's time. A worktree the scan has no row for says neither
  const wt = g.on_main === 'none' && stopOf(r) ? s.git.worktrees.find(x => key(x.path) === key(r.data?.worktree)) : null;
  if (wt && (wt.missing || wt.dirty === 0)) return git('nocommit', 'stopped before it did anything; nothing lost', { tone: 'green', nothing: true });
  if (wt?.dirty > 0) return git('nocommit', `it made no commit; ${dirtyWords(wt, r.data.worktree, at)}`, { tone: 'amber' });
  if (g.on_main === 'none') return git('nocommit', "it made no commit; waits for the controller's ruling");
  // Q-b-126 (a, DEC-b-328): a stop whose intent is "discarded by DEC-n" is the drop ruling for the run's commits off main - the ruling
  // already said it, a second `norn runs drop` would ask the same thing twice (row 50c)
  const dis = ['no', 'gone'].includes(g.on_main) ? stopOf(r) : null;
  if (dis?.data?.intent?.kind === 'discarded') return rec('dropped', `dropped - ${intentWords(dis.data.intent)} (${plural(own, 'commit')} off main${g.on_main === 'no' && branch ? `, kept on branch ${branch}` : ''})`, dis.ts, { tone: 'muted' });
  if (g.on_main === 'gone') return git('gone', `${plural(own, 'commit')} on no branch (reset or deleted)`, { tone: 'red' });
  if (g.on_main === 'no') return git('off', uncarried(r, own), { tone: r.end?.outcome === 'handoff' ? 'amber' : 'red' });
  // no scan will ever answer for a run whose start or end commit no record holds: the controller rules on it, nobody waits for a scan
  const lacks = !r.data?.base ? 'start' : !r.end?.head && !g.left ? 'end' : null;
  if (lacks) return git('unchecked', `its ${lacks} commit is not on record, so git cannot tell: norn runs drop or landed rules it`, { tone: 'amber', never: true });
  return git('unchecked', 'not checked against git yet (git could not tell)', { tone: 'amber' });
}
// S4b: "dirty" names the files and the scan that saw them - the scan keeps the first names per worktree (branches.mjs DIRTY_NAMES),
// and a page cannot ask git itself (0 process starts), so the words carry the time of what they know
const dirtyWords = (wt, name, at) => `${plural(wt.dirty, 'uncommitted file')} in ${name}${wt.files?.length ? ` (${wt.files.join(', ')}${wt.dirty > wt.files.length ? ', ...' : ''})` : ''} at the ${hhmm(at)} scan`;
/** 2.5 rules 3 and 4 alone: where a run's work is by the records (a ruling on the run, the deliverable that answers for it), no scan
 *  asked - lanepaths.mjs tickPaths reads it for the work it must never push (where: dropped) */
export const workByRecords = (r, dlvs) => whereOf(r, { dlvs, git: null, dlv_rows: null });
/** run -> where its own work is, over the world its lane's state reads (a plan's stage rows: laneout.mjs stageWhere) */
export const workOn = world => { const ix = indexOf(world); return r => whereOf(r, laneSnap(world, r.data?.lane, ix), true); };
// a where as the reason's full line (its stage and run named), and as a fact's words (the fact carries its run)
const fullOf = (r, w) => (w.where === 'landed' || w.ruled ? did(r, w.what, w.tail ?? '') : w.where === 'none' ? `${did(r, 'done')}, no commit` : w.what);
/** the same of a landed lane, by the work the merge brought (dlvmerge.mjs landedRuns: the merge's round, without the runs that only carried it to main, and without one that made no commit
 *  where another did), the last three runs of it by name: "resolve landed as PR #352 (RUN-2072)" stood for stage B2 on 19 of 93 archived lanes (November and December) */
function landedLine(c, r, w) {
  if (!w.round) return fullOf(r, w);
  const ids = mergeRounds(w.round.d, c.s.dlv_rows?.rows[w.round.d.id]?.late).find(x => x.seq === w.round.seq)?.runs ?? [], all = ids.includes(r.id) ? ids : [...ids, r.id], work = landedRuns(all, id => c.byId[id]?.data?.stage).map(id => c.byId[id]).filter(x => x?.data?.stage);
  const made = work.filter(x => { const y = whereOf(x, c.s, true); return y.where !== 'none' && !y.made_by; }), of = made.length ? made : work;
  c.told = all.map(id => c.byId[id]).filter(x => x && (of.includes(x) || !work.includes(x)));
  const last = of.slice(-3), names = xs => [...new Set(xs.map(x => x.data.stage))], more = names(of).length - names(last).length;
  return last.length ? `${names(last).join(', ')}${more ? ` and ${more} earlier` : ''} ${w.what} (${last.map(x => x.id).join(', ')}${w.tail ?? ''})` : fullOf(r, w);
}
const shortOf = w => `${w.what}${w.tail ? ` (${w.tail.replace(/^[;,] /, '')})` : ''}`;
// 2.3 rule 7 (DEC-b-224 (3)): a run's end word comes from the reason its record holds - who paused or stopped it and why, from its
// `pause`, `kill` or `lost` event - never the sweep's "crash" or a bare "lost" over a recorded reason (C1 F9 RUN-b-1471, F15 RUN-b-1438).
// A `lost` with no cause is Norn's own stop (the tick, tick.mjs stopForClaim: its claim taken over); one with a cause is a death the
// sweep found. pausedOf: the pause order of a run that handed off under it, or that was recorded lost before its hand-off was
const stamp = why => String(why).replace(/(?: on)? (\d{4}-\d\d-\d\dT[\d:.]+Z)/g, (_, t) => ` (${hhmm(t)})`);
const pausedOf = r => (r.pause && (r.state === 'lost' || (r.end?.outcome === 'handoff' && r.end.paused)) ? lastEv(r, ['pause']) : null);
// the lane's own words of a paused run - "paused by the controller: why". Exported for the Runs row (S7, Q-b-127 a: server.mjs stopSaid),
// so a paused run the sweep recorded lost says its pause there too, never "lost: heartbeat n s old"
export const pauseSays = r => { const p = pausedOf(r); return p ? `paused by ${byWho(p.by)}: ${whyOf(p.data?.why)}` : null; };
// a run's outcome as a word: a hand-off is said "handed off" (lane-words)
const outcomeWord = r => (r.end?.outcome === 'handoff' ? 'handed off' : r.end?.outcome ?? r.state);
// what an intent names, as the reader knows it: the run with its stage (an audit has none: its kind), the question with its title
const refTag = (i, s) => { const x = s.refs?.[i.run ?? i.q]; return !x ? '' : i.run ? ` (${x.data?.stage ?? x.data?.kind ?? 'run'})` : ` "${x.data?.title ?? ''}"`; };
const intentSays = (i, s) => intentWords(i, refTag(i, s));
// has what a paused or blocked run waits for come about, by the records - that run ended, that question is answered, that PR merged,
// that time passed -> the words of it | null (still waiting; "by hand" and a lane's claim are nothing a record shows)
function metOf(i, s) {
  const x = s.refs?.[i.run ?? i.q ?? `PR #${i.pr}`];
  if (i.run) return x && !LIVE.includes(x.state) ? `${x.id} ended ${hhmm(endOf(x))} (${x.end?.outcome ?? (x.state === 'killed' ? 'stopped' : x.state)})` : null;
  if (i.q) return x && x.state !== 'open' ? `${x.id} is ${x.state}` : null;
  if (i.pr != null) return x?.merged ? `PR #${i.pr} merged ${hhmm(x.merged)}` : null;
  return i.at && ts(i.at) <= s.now ? 'that time has passed' : null;
}
// how a run was stopped from outside: who, then what is meant by it, then the free why - "stopped by the controller: paused until
// RUN-7 (audit) ends - the audit goes first". Never a bare "killed": to the owner it read as work discarded. A record older than S4b
// has no intent and says so, never a guessed one
function stopSays(ev, s) {
  const i = ev.data?.intent, why = ev.data?.why ? short(stamp(ev.data.why)) : null, who = `stopped by ${byNorn(byWho(ev.by))}`;
  return i ? `${who}: ${intentSays(i, s)}${why && why !== intentWords(i) ? ` - ${why}` : ''}` : `${who}${why ? `: ${why}` : ''} (no intent recorded)`;
}
// a withdrawn queue entry's intent and why, as what follows "RUN-n withdrawn:" - "for good - fixed by #424", "superseded by RUN-9 (S2)"
const wdSays = (we, s) => { const i = we?.data?.intent, why = whyOf(we?.data?.why); return i ? `${intentSays(i, s).replace(/^withdrawn /, '')}${why === intentWords(i) ? '' : ` - ${why}`}` : `${why} (no intent recorded)`; };
// what a pause order waits for, as LANE_WORDS.set's "until": the condition its pauser named and the command that resumes it then
// (Norn does not), else resumed by hand as every pause is (pause.mjs)
const pauseUntil = (pz, r, who, s) => { const i = pz.data?.intent; return i && !i.hand ? `${untilWords(i, refTag(i, s))} (then norn resume ${r.id})` : `${who === 'you' ? 'you resume' : 'resumed'} (norn resume ${r.id})`; };
function endSays(r, s) {
  const p = pauseSays(r), lost = lastEv(r, ['lost']), sv = stopOf(r);
  if (p) return p;
  if (sv) return stopSays(sv, s);
  if (r.state === 'killed') return 'stopped (no intent recorded)';   // a kill whose event the history no longer holds
  if (r.state === 'lost' || r.end?.outcome_source === 'sweep') return !lost?.data?.why ? 'lost: no heartbeat' : `lost: ${short(stamp(lost.data.why))}`;
  return `${outcomeWord(r)}${r.end?.why ? `: ${short(r.end.why)}` : ''}`;
}
// what follows a run that was stopped, from its record: its requeue, or nothing
const follow = r => (r.resume?.next ? `requeued as ${r.resume.next}` : `${r.resume?.refused ? `not relaunched (${whyOf(r.resume.refused)})` : 'nothing queued'}: the controller decides`);
const endWord = (r, s) => (r.end?.outcome === 'done' ? 'done,' : `${endSays(r, s)};`);

// 2.3 rules 3 to 5 (S4a): a run's progress is its own. An ended run's is its record's - the count `norn done` wrote into its result and
// its end keeps (end.stated); one that ended with none has no progress fact, the notes are never asked for it (the lane's stages
// share the file: the 3 December row). A running run's is the brief's items its notes state done, only when the notes were written
// at or after it started. Never for a queued run: it has not started
function progressOf(c, x) {
  if (!LIVE.includes(x.state)) { const k = x.end?.stated; if (k?.total) c.F('progress', x, lastEv(x, ['end'])?.ts ?? x.updated, 'records', `${k.done} of ${k.total}`); return; }
  if (x.state !== 'running') return;
  const find = (map, rel) => { const k = key(rel); return Object.entries(map).find(([p]) => key(p) === k || key(p).endsWith(`/${k}`))?.[1] ?? null; };
  const o = stageNotes(x.data?.notes ?? `notes/${c.s.lane}/NOTES.md`, x.data?.stage, f => find(c.s.notes, f)?.text ?? null), n = find(c.s.notes, o.file), b = x.data?.brief ? find(c.s.briefs, x.data.brief) : null;
  if (!n || b == null || ts(n.mtime) < ts(lastEv(x, ['start'])?.ts ?? x.created)) return;
  const items = briefPlan(b).items, { ticks } = statedTicks(o.notes, o.stage, laneStages(c.s.runs, c.s.lane));
  if (items.length) c.F('progress', x, n.mtime, 'notes', `${items.filter(i => ticks.get(i.n)?.[0] === 'done').length} of ${items.length}`);
}

// the facts beside the state, each named as what it is (2.3 rules 1-2): a withdrawn run newer than the subject (never the subject, 2.2;
// with no subject the reason says it, noRun), the lane's other live runs (C1 6.9, dash-speed: S13 running, S5 queued since 17:52Z),
// the stage before (one, muted: a run that was over when the first run the line speaks of began, and no run that only carried work to main), the lane record's park when a run
// or its work is the state (2.5 rule 2; who and how long, DEC-b-224 (3)), the lane's open questions, the live runs of other lanes behind this one (next: it goes on with this one's work;
// after: it only had to wait for it)
function beside(c) {
  const { s, r, work, build, park } = c, wd = r ? s.runs.findLast(x => x.state === 'withdrawn' && idNum(x.id) > idNum(r.id)) : null, we = wd ? lastEv(wd, ['withdraw']) : null;
  if (wd) c.F('withdrawn', wd, we?.ts ?? wd.updated, 'records', wdSays(we, s), 'muted');
  for (const x of work) if (r && x.id !== r.id && LIVE.includes(x.state)) { const on = x.state === 'running', at = on ? lastEv(x, ['start'])?.ts ?? x.created : x.created; c.F(on ? 'running' : 'queued', x, at, 'records', `since ${hhmm(at)}`, 'muted'); }
  // "before that: RUN-2064 (MERGE)" stood for a run that came after the one the line names, "before that: RUN-1112 (S1)" for the named one itself: 4 of 14 lanes (23 December)
  const told = [r, build, ...c.told].filter(Boolean), from = Math.min(...told.map(x => (x.state === 'queued' ? Infinity : ts(lastEv(x, ['start'])?.ts ?? x.created))));
  const bf = r ? work.findLast(x => !LIVE.includes(x.state) && ts(endOf(x)) <= from && !carries(x.data?.stage) && !told.some(t => t.data?.stage === x.data?.stage)) : null;
  if (bf) { const w = whereOf(bf, s, true); c.F('before', bf, w.at, w.src, `${endWord(bf, s)} ${shortOf(w)}`, 'muted'); }
  for (const n of c.next) { const x = n.run, on = x.state === 'running', at = on ? lastEv(x, ['start'])?.ts ?? x.created : x.created; c.F(n.carries ? 'next' : 'after', x, at, 'records', `in lane ${x.data.lane}, ${x.state} since ${hhmm(at)}`, 'muted'); }
  if (park && !c.parkSaid) c.F('record', null, park.ts, 'records', `the lane record says ${LANE_WORDS.set('parked', byWho(park.by), null, park.data?.why)}`, 'muted');
  for (const q of s.questions) if (q.state === 'open') c.F('ask', null, q.created, 'records', `the lane asks ${whoAnswers(q, s.now)} ${q.id} "${q.data?.title ?? ''}"`);
}

/** a fact's words as a page prints them: a fact of another run than the subject's leads with its run, and its stage when it has one
 *  (2.3 rule 2), so no cell of an older run reads as the row's own; no page prints fact.words of another run without it */
const runOf = f => `${f.run}${f.stage ? ` (${f.stage})` : ''}`;
export const factWords = (f, st) => (f.key === 'withdrawn' ? `then ${f.run} withdrawn: ${f.words}` : ['running', 'queued'].includes(f.key) ? `also ${f.key}: ${runOf(f)} ${f.words}` : f.key === 'next' ? `next: ${runOf(f)} ${f.words}` : f.key === 'after' ? `after it: ${runOf(f)} ${f.words}` : f.key === 'before' ? `before that: ${runOf(f)} ${f.words}` : f.run && f.run !== st.run ? `${runOf(f)}: ${f.words}` : f.words);
/** PLAN 2.5 rule 9, the tick's reading of a lane's answer: it archives the lane now only when `acts` holds archive (finished on probes
 *  read after its run's end, or a check-in's orphan) and a rule fact says Norn does - with no condition left (after: a review) and no
 *  day still ahead (due). A finished lane with no rule fact waits for your Archive; the tick never archives on anything else */
export const tickArchives = (st, now) => st.acts.includes('archive') && st.facts.some(f => f.key === 'rule' && !f.after && !(ts(f.due) > now));
/** who moves the lane next, as words ('' = nobody: it runs, or the reason names Norn's act already; unknown: an answer not read yet decides it); a paused lane says who
 *  resumes it, one Norn's rule archives says when (the rule fact's day); a run stopped until another run ends or a PR merges (S4b) waits for that - who is then the run or
 *  the PR; a parked lane names none: who parked it and why is the reason, and only that says what it waits for ("the controller moves it next" stood over a lane that waits for a red
 *  test to come back). Norn's act is the state's: "awaits its merge - Norn resumes it by itself" named the wrong one */
const MOVES = { 'Norn (the next scan)': 'Norn checks it at the next scan', you: 'you move it next' }, NORN = { landing: 'merges', held: 'starts', starting: 'starts' };
const nornMoves = st => { const rule = st.facts?.find(f => f.key === 'rule'); return rule ? rule.words.replace(/^the lane archives/, 'Norn archives it') : st.state === 'finished' ? 'Norn archives it by itself' : /\bNorn \w+s\b/.test(st.reason) ? '' : `Norn ${NORN[st.state] ?? 'resumes'} it by itself`; };
export const whoWords = st => (st.state === 'parked' || ['nobody', 'unknown'].includes(st.who) ? '' : /^(?:RUN-|PR #)/.test(st.who) ? `it waits for ${st.who}` : st.who === 'Norn' ? nornMoves(st)
  : st.state === 'paused' ? `${st.who} resume${st.who === 'you' ? '' : 's'} it` : MOVES[st.who] ?? `${st.who} moves it next`);
/** a lane state as one line: the reason, then who moves it next - the Lanes row and STATUS.md print this (lane-words' line) */
export const stateLine = st => { const w = whoWords(st); return w ? `${st.reason} - ${w}` : st.reason; };

/** the open question every idle lane waits for (s.halt), where it holds this one: a lane the controller would start work on; null = it does not */
const haltOn = (s, state, who, group) => (who === 'the controller' && (state === 'idle' || (state === 'new' && group !== 'old')) ? s.halt : null);

/** snap (laneSnap) -> { lane, home, state, reason, who, run, stage, group, since, as_of, facts[], acts[], valid_until, halt? }: the table of
 *  PLAN 2.4, first match wins (S4b adds state blocked beside paused: a run stopped to wait, group Waiting). facts: { key, run, stage, at, src, words, tone } (2.3; a rule fact with a date also carries due, the
 *  moment the tick acts; a work or delivery fact where (whereOf's: landed, off, ... - what a reader asks, never the words; tick.mjs
 *  claimFree) and a delivery fact track { step, pr, url, install }: where it is on the PR track); as_of: the oldest source time the
 *  state rests on; acts: archive | answer | open-pr | resume; valid_until:
 *  the next moment a time rule can change the answer | null; halt: the open question every idle lane waits for { id, title }, only on a lane it holds */
export function laneState(s) {
  laneStateCounts.calls++;
  const { now, record: l } = s, byId = Object.fromEntries(s.runs.map(r => [r.id, r])), work = workOf(s.runs), r = subjectOf(work, byId, s.queue?.rows, now);
  const c = { s, now, l, r, work, byId, facts: [], rest: [], probed: [], acts: [], parkSaid: false, told: [],   // told: the runs of the merge the line names (landedLine)
    until: Object.values(s.waits).flatMap(x => x.kept?.until ?? []),   // a hold on the lane of work that this one waits for ends by itself
    build: r && isMergeStage(r.data?.stage) ? work.findLast(x => !isMergeStage(x.data?.stage)) ?? null : null, park: l?.state === 'parked' ? lastEv(l, ['park']) : null };
  c.next = r && !LIVE.includes(r.state) ? [...new Map([r, c.build].flatMap(x => s.next[x?.id] ?? []).map(n => [n.run.id, n])).values()] : [];
  c.F = (key, run, at, src, words, tone = null, more = null) => { c.facts.push({ key, run: run?.id ?? null, stage: run?.data?.stage ?? null, at: at ?? null, src, words, tone, ...more }); };
  // a source the state rests on, with its time: a probe (git, GitHub) is as old as its read; a record is read whole at every world build
  c.read = (at, src) => { c.rest.push(at); if (src === 'git' || src === 'github') c.probed.push(at); };
  c.out = (state, reason, who, since = null, group = LANE_WORDS.group[state]) => {
    const halt = haltOn(s, state, who, group);
    if (halt) { reason += `; ${LANE_WORDS.halt(halt)}`; who = whoAnswers(halt, now); }
    if (!['archived', 'away'].includes(state)) beside(c);
    const read = c.rest.filter(Boolean), as_of = read.length ? read.reduce((a, b) => (ts(b) < ts(a) ? b : a)) : since, due = c.until.filter(t => t > now);
    // 2.5 rule 9: an act on the lane only when every probe it rests on was read at or after its subject's end. A record's event time is
    // when it was ruled, not when it was read, and never holds the act back (C1 round 3 F18, stuck-rule: its drop is stamped 23 min
    // before its MERGE run's end, and the lane read Finished, "you", with no Archive)
    if (state === 'finished' && c.probed.every(t => ts(t) >= ts(endOf(r)))) c.acts.push('archive');
    if (s.questions.some(q => q.state === 'open')) c.acts.push('answer');
    // under Needs you the line says what is asked, whatever else it says: "Finished: ... - Norn archives it" and "waits for a free slot" stood there with no word of the lane's question,
    // which only a fact beside it named (4,110 of the sampled minutes, one project, 17 to 22 December). A running lane's line is its run's
    const needs = s.needs.length > 0 && state !== 'archived', ask = needs && !['running', 'away'].includes(state) && !s.needs.some(id => reason.includes(id)) ? s.questions.findLast(q => q.state === 'open' && s.needs.includes(q.id)) : null;
    return { lane: s.lane, home: s.home, state, reason: ask ? `${reason}; ${ask.id} "${ask.data?.title ?? ''}" is open` : reason, who, run: r?.id ?? null, stage: r?.data?.stage ?? null, group: needs ? 'needs' : group,
      since, as_of, facts: c.facts, acts: c.acts, valid_until: due.length ? new Date(Math.min(...due)).toISOString() : null, ...(halt ? { halt: { id: halt.id, title: halt.data?.title ?? '' } } : {}) };
  };
  if (l?.state === 'archived') { const a = lastEv(l, ['archive']); return c.out('archived', LANE_WORDS.set(`Archived ${localDay(a.ts)}`, byNorn(byWho(a.by)), null, a.data?.why), 'nobody', a.ts); }
  return !r ? noRun(c) : r.state === 'running' ? running(c) : r.state === 'queued' ? queued(c) : ended(c);
}

/** this home's run that took over the stage of run r of another home (a copy: records.mjs copyItems, its lane as a/x), which waits there or was withdrawn:
 *  the newest work run of the same stage on the lane of the same name, created after it (runs: this home's, oldest first) | null */
export const takenOver = (r, runs) => (([...LIVE, 'withdrawn'].includes(r.state) && r.data?.stage) ? workOf(runs).findLast(x => x.data?.lane === laneNameIn(r.data.lane, r.home) && x.data.stage === r.data.stage && ts(x.created) > ts(r.created)) ?? null : null);
// away, 1: its work went on here - this home ran the stage that waits there, or ran on the lane of that name after that home parked it (22 December: home a, paused for 10 days, read "1 run
// queued there - home a moves it next" for four stages merged here a week before). A run that still waits there would do that work twice once that home runs again, and only that home can
// withdraw it. last: its newest run there -> the lane's answer | null
function wentOnHere(c, last) {
  const { s, park } = c, took = (last && takenOver(last, s.mine)) ?? (park ? workSince(s.mine, park.ts) : null), twice = last?.state === 'queued' ? last.id : null;
  return took ? c.out('away', `Taken over here: lane ${took.data.lane}, ${took.id}${tag(took)}${twice ? `; ${twice} still waits in home ${s.home}'s queue: withdraw it there before that home runs again` : ''}`, 'nobody', took.created, twice ? 'away' : 'old') : null;
}
// away, 4: its work landed there -> { what, since } | null. Its newest merged deliverable, not reverted since, unless a stage was built there after that merge; where no copy says it, the scan:
// its newest run that built is on main (branches.mjs builtThere: eleven lanes of November had no deliverable and read "home a moves it next" over merged work, 23 December), or its branch is
// (C1 round 2 F10, a/hand-landing)
function landedThere({ runs, dlvs }, git) {
  const merged = x => { const m = lastEv(x, ['merged']), rv = lastEv(x, ['revert']); return m && !(rv && ts(rv.ts) > ts(m.ts)) ? m : null; }, last = dlvs.map(merged).findLast(Boolean), stage = builtThere(runs.filter(x => !carries(x.data.stage))), m = last && stage && ts(endOf(stage)) > ts(last.ts) ? null : last;
  const scan = dlvs.some(x => lastEv(x, ['revert'])) ? null : git;   // a reverted deliverable is off main though git ancestry still reads it merged (road-hardening S5)
  const r = builtThere(runs), g = scan?.runs[r?.id], by = tookBy(m, g, r), b = scan?.branches.find(x => x.merged && !x.trunk), tip = (b?.local ?? b?.remote)?.last;
  if (m || g?.on_main === 'yes') return { what: by.pr != null ? `landed there as PR #${by.pr}` : `landed there on main${by.words ? ` (${by.words})` : ''}`, since: m?.ts ?? g.took?.at ?? git.at };
  return b ? { what: `its branch ${b.name} is on main`, since: tip ? new Date(tip).toISOString() : git.at } : null;
}
// a lane of another home with no run here: what this machine's copies of that home say (C1 F10; PLAN 2.4 row 2), first match wins: 1. its work went on here, and nothing else runs or waits
// there; 2. a run live there; 3. the lane's park; 4. its work landed there (Old, as today's row has it); 5. its newest run there. Only a run that waits, or work nobody says landed, is that
// home's to move; a line that rests on an old copy says its age
function away(c) {
  const { s, l, now, park } = c, h = s.home, a = s.away ?? { runs: [], dlvs: [] }, there = a.runs.filter(x => x.state !== 'filled').sort((x, y) => ts(x.created) - ts(y.created)), last = there.at(-1) ?? null;
  const said = (what, since = l?.created, { who = 'nobody', group } = {}) => c.out('away', `At home ${h}: ${what}`, who, since, group), home = { who: `home ${h}` };
  const live = there.filter(x => LIVE.includes(x.state) && !takenOver(x, s.mine)), here = live.length ? null : wentOnHere(c, last);
  if (here) return here;
  // what that home is to move rests on this machine's copy of its runs and deliverables: when none of them has changed for a day, the line says since when
  const age = () => { const old = !!s.copied && now - s.copied > D; if (s.copied && !old) c.until.push(s.copied + D); return old ? ` (no run or delivery from there later than ${dayWord(s.copied)} is known here)` : ''; };
  for (const st of ['running', 'queued']) { const n = live.filter(x => x.state === st); if (n.length) return said(`${plural(n.length, 'run')} ${st} there${age()}`, n.at(-1).created, home); }
  if (park) return said(LANE_WORDS.set('parked', byWho(park.by), null, park.data?.why), park.ts);
  const on = landedThere(a, s.git);
  if (on) return said(on.what, on.since, { group: 'old' });
  return last ? said(`its newest run there, ${last.id}${tag(last)}, ${endWords(shownWord(last))} on ${dayWord(endOf(last))}${age()}`, last.updated, home) : said(`no run of it known here${age()}`, undefined, home);
}

// when the tick looks next: Pause everything ends it before its sweep, its archives and its merges
const nextLook = s => (stopsTick(s.pause) ? 'once the pause ends' : 'at the next tick');
// the tick's rule in words: when it archives the lane - by the calendar the date is read on ("in 1 day (21 Dec)" stood there on 21 December) - and the next moment these words change
const archivesOn = (s, due) => { const { now } = s, left = Math.round((localMidnight(due) - localMidnight(now)) / D); return `the lane archives ${due <= now ? nextLook(s) : left > 0 ? `in ${plural(left, 'day')} (${dayWord(due)})` : `today at ${localTime(due)}`}`; };
const rollOver = (now, due) => Math.min(localMidnight(now, 1), due);
// no run of `work` at all: another home's lane, a parked lane (by its park, PLAN 2.4 row 11 before row 16), a check-in's orphan, a lane whose runs were all withdrawn before they started (the
// reason names the newest and its why - C1 F8, worker-mcp-servers RUN-b-1446), a new lane, a lane idle by its rule
function noRun(c) {
  const { s, l, now } = c, wd = s.runs.findLast(x => x.state === 'withdrawn'), we = wd ? lastEv(wd, ['withdraw']) : null, from = we?.ts ?? l?.created, age = now - ts(from);
  if (s.home !== s.here) return away(c);
  if (c.park) return byPark(c);
  // a day to start its first run: workers-box-colors was archived 15 min after its check-in made it, and its first run was dispatched 9 min later (5 December)
  if (!s.runs.length && s.maker?.data?.kind === 'checkin' && s.maker.state !== 'running') {
    const due = ts(l.created) + D;
    c.F('rule', null, l.created, 'records', archivesOn(s, due), null, { due: new Date(due).toISOString() });
    if (due > now) c.until.push(rollOver(now, due));
    c.acts.push('archive');
    return c.out('new', 'No run: its check-in dispatched nothing', 'Norn', l.created);
  }
  const gone = wd ? `${wd.id} withdrawn: ${wdSays(we, s)}` : null, next = nextKnown(s);
  // the words count whole hours: the answer changes at the rule's hour, then once an hour
  // policy.idle_lanes.hours (lifecycle.mjs lanePolicy): the hours a lane may sit with no run before the controller is asked
  c.until.push(ts(from) + Math.max(s.idle_h, Math.floor(age / H) + 1) * H);
  if (age > s.idle_h * H) return c.out('new', gone ? `No run: ${gone}` : `Idle: no run for ${Math.floor(age / H)} h - start it, park it or archive it`, 'the controller', from, 'old');
  return c.out('new', next ? LANE_WORDS.unqueued(next, gone ?? 'no run yet') : gone ? `No run: ${gone}` : 'No run yet', 'the controller', from);
}
// the lane's open question that decides - the newest that is yours, else the newest - with how many more there are; a brief written and not queued is
// the next stage (nextKnown), no question
function openAsk(c) {
  const qs = c.s.questions.filter(q => q.state === 'open' && q.data?.ask?.kind !== 'not-queued'), q = qs.findLast(x => asksYou(x, c.now)) ?? qs.at(-1);
  return q ? { q, yours: asksYou(q, c.now), words: `${q.id} "${q.data?.title ?? ''}"${qs.length > 1 ? ` (+ ${qs.length - 1} more)` : ''}` } : null;
}
// the next stage known for the lane, as the stage it waits to queue: a brief its run wrote and nobody queued (an open question of ask
// kind not-queued: laneout.mjs ownerAsks, posted by runasks.mjs), else the roadmap's first entry left; null = none known
function nextKnown(s) {
  const q = s.questions.find(x => x.state === 'open' && x.data?.ask?.kind === 'not-queued');
  return q ? `${(q.data.ask.briefs || []).join(', ') || 'a next stage'} (${q.id}: written, not queued)` : s.roadmap?.length ? nextOf(s.roadmap) : null;
}

// a live run is the state; the lane record's park is only a fact beside it (2.5 rule 2). Its age is its own (2.3 rule 6, C1 F14):
// since = its start event, never a queue entry's or an earlier round's
function running(c) {
  const { s, r, now, byId } = c, lv = s.live[r.id] ?? {}, age = lv.hb_age_ms ?? 0, since = lastEv(r, ['start'])?.ts ?? r.created, pz = r.pause ? lastEv(r, ['pause']) : null;
  // the sweep's evidence (runs.hbLate: CPU, or output moving) is what tells a late beat from a silent one. A silent run is no lost one before the sweep has judged it
  // at the tick: "lost: no heartbeat for 2 min - the controller moves it next" stood over runs of which 15 of 19 beat again (one project, December), while the Runs page
  // and the header said running. Its line counts the minutes
  const silent = !pz && age > STALE_MS && !lv.late;
  if (!pz) c.until.push(silent ? now + MIN : lv.late ? now + 1 : now - age + STALE_MS);   // a late line counts seconds; a fresh beat is stale at this moment if none follows
  progressOf(c, r);
  // a run asked to pause (pause.mjs: it hands off at a clean point, and that hand-off is never auto-resumed) says who, how long, why and
  // what follows (DEC-b-224 (3), C1 F9) - also once its beat goes quiet over the hand-off: the sweep's `lost` is the record's word, not ours
  if (pz) { const who = byWho(pz.by);
    return c.out('running', LANE_WORDS.set('Paused', who, pauseUntil(pz, r, who, s), pz.data?.why, `${r.id} hands off, then resumes at the front`), 'nobody', since); }
  const late = silent ? ` - no heartbeat for ${Math.round(age / MIN)} min; Norn's sweep judges it ${nextLook(s)}` : lv.late ? ` - heartbeat late (${Math.round(age / 1000)} s, ${lv.late.cpu != null ? `CPU ${lv.late.cpu} %` : `output ${Math.round(lv.late.output_age / 1000)} s ago`})` : '';
  const ho = handoffOf(r, byId, { talked: () => lv.talked ?? true, now });
  return c.out('running', ho?.step === 'starting' ? `Hand-off in progress - session ${ho.session} starting${late}` : `${r.id} running${r.data?.stage ? ` stage ${r.data.stage}` : ''} (${whoRan(r)})${late}`, 'nobody', since);
}

// what the PAUSED file holds (then: what follows its end); one that names no one says so, and whoever set it resumes it
function heldByPause(c, then, at) {
  const { pause } = c.s, who = pause?.by == null ? null : byWho(pause.by);
  c.acts.push('resume');
  return c.out('paused', LANE_WORDS.set(who ? 'Paused' : 'Paused (the PAUSED file names no one)', who, `${who === 'you' ? 'you resume' : 'resumed'} (norn resume)`, pause?.why, then), who ? mover(who) : 'whoever set the PAUSED file', pause?.at ?? at);
}
// a queued subject (the run that starts next: 2.2): paused by a person, the merge of a done build, held by the fill walk's first reason,
// or ready
function queued(c) {
  const { s, r, now, byId, build } = c, at = r.created, row = s.queue?.rows[r.id] ?? null, label = id => { const t = s.waits[id]?.run; return t ? `${t.id}${tag(t)}${t.data?.lane && t.data.lane !== s.lane ? ` of lane ${t.data.lane}` : ''}` : id; };
  const left = (row?.terms ?? []).filter(t => !metSince(t, s.waits)), f = row && !row.ready ? firstReason(left.length ? { ...row, terms: left } : row, { label }) : null;
  // a PAUSED file holds every start: read by the caller, or said by the walk's row (its first reason `paused`) when the file was not
  if (holdsStarts(s.pause) || f?.code === 'paused') {
    c.F('hold', null, s.pause?.at ?? s.queue?.at ?? null, 'queue', `the lane's queued run waits behind the PAUSED file${s.pause ? ` (mode ${s.pause.mode})` : ''}`);
    return heldByPause(c, `then ${r.id}${tag(r, 'stage ')} starts at a fill`, at);
  }
  // what holds its start, and who clears it: the walk's first reason. OOTB-R2 N-5 (the rule lanesView's run text had): a run re-queued after an auth exit waits
  // for that login until the walk says it is ready or names the login itself. The walk asks the login gate last, of a run nothing else holds (runs.mjs walkQueue), so its row
  // for a run another term holds never names it. A vendor outage clears by itself (PLAN 2.4 row 4); the open episode's class wins (LC2)
  const prev = byId[r.data?.requeue_of], vendor = !!prev && authClassOf(prev, s.auth) === 'vendor';
  const h = prev?.end?.outcome === 'auth' && !row?.ready && f?.code !== 'login' ? { why: vendor ? `held for a vendor outage (${prev.id} exited: auth), no login needed` : `held for login (${prev.id} exited: auth) - run \`${loginCommand(r.data?.executor)}\``, who: vendor ? 'Norn' : 'you', at: lastEv(prev, ['end'])?.ts, src: 'records' }
    : f ? { ...queueHold(f, s.waits, now), at: s.queue.at, src: 'queue' } : null, held = () => { c.read(s.queue?.at, 'queue'); c.F('hold', r, h.at, h.src, h.why); };
  if (build?.end?.outcome === 'done') {
    const w = whereOf(build, s), over = SETTLED.includes(w.where);
    progressOf(c, build);
    if (w.until) c.until.push(w.until);
    if (w.where !== 'unchecked') c.F(w.key, build, w.at, w.src, shortOf(w), w.tone ?? null, { where: w.where, ...(w.track ? { track: w.track } : {}), ...(w.parked ? { parked: true } : {}) });
    // parked by hand, or refused: nothing merges it, whatever is queued for it, and whoever holds it moves it. What the merge queue met (skip) is this merge's to clear.
    // Its work on main already (a PR merged by hand, RUN-b-387's for 37 min): nothing is left to merge, and the run waits as any other does
    const kept = w.where === 'dlv' && w.mover && !w.skip ? w : null;
    if (h && !kept) held();
    return c.out(over ? 'held' : 'landing', `${build.id} done${tag(build)}${over ? `, ${w.what}` : ''}; its merge ${r.id} is queued${kept ? `; ${kept.what}` : h ? `, ${h.why}` : ''}`, kept?.mover ?? h?.who ?? 'Norn', at);
  }
  if (h) { held(); return c.out('held', LANE_WORDS.queued(r, h.why), h.who, at); }
  const ho = handoffOf(r, byId, { now });
  c.read(s.queue?.at, 'queue');
  // no row yet of the next session: the walk is minutes old, and the hand-off goes on
  if (!row && ho?.step === 'queued') return c.out('starting', `Hand-off in progress - session ${ho.session} queued`, 'Norn', at);
  if (!row) return c.out('held', LANE_WORDS.queued(r, s.queue ? 'queued after the last look at the queue' : 'nobody has looked at the queue yet'), 'Norn', at);
  return c.out('starting', ho?.step === 'queued' ? `Hand-off in progress - session ${ho.session} queued` : LANE_WORDS.queued(r, 'starts at the next fill'), 'Norn', at);
}

// the lane's park as the state (PLAN 2.4 row 11): on its question still open, on your answer the next check-in applies, else Parked with
// who and why - one rule for a lane with an ended run and for one with none (C1 round 2 F17, speed-inbox: parked with no run read "Idle")
const parkQ = c => (c.park?.data?.q ? c.s.questions.find(q => q.id === c.park.data.q) ?? null : null);
// lane-pr-wait S2 (ctx-1m, 9 Dec: "waits on the owner's Q-b-135 ... and Q-b-136", both ruled on 5 Dec): a park with no data.q may name
// its questions in its why only. The lane's questions it names (an id the lane has none of changes nothing), when every one is answered
// or applied: "Q-1 and Q-2 are ruled (DEC-1, DEC-2)" - each one's ruling the record its apply cites, else the one its answer came from
const Q_IDS = new RegExp(`\\b${NID('Q')}\\b`, 'g');
const ruledOf = c => {
  const ids = [...new Set(String(c.park.data?.why ?? '').match(Q_IDS) ?? [])], qs = ids.map(id => c.s.questions.find(q => q.id === id)).filter(Boolean);
  if (!qs.length || !qs.every(q => ['answered', 'applied'].includes(q.state))) return null;
  const by = qs.map(q => lastEv(q, ['apply'])?.data?.refs?.find(x => RULING.test(x)) ?? lastEv(q, ['answer'])?.data?.from).filter(Boolean);
  return `${qs.length > 1 ? `${qs.slice(0, -1).map(q => q.id).join(', ')} and ${qs.at(-1).id} are` : `${qs[0].id} is`} ruled${by.length ? ` (${by.join(', ')})` : ''}`;
};
function byPark(c) {
  const { park } = c, who = byWho(park.by), pq = parkQ(c);
  c.parkSaid = true;
  // only a question marked owner_only waits for you; a check-in rules any other (DIR-47): parked until it is ruled, the controller's move.
  // AS4 (RM-b-122): an unshaped one (runasks.mjs shapeWaits) is the controller's too, until it has options
  if (pq?.state === 'open' && (!pq.data?.owner_only || shapeWaits(pq, c.now))) return c.out('parked', LANE_WORDS.set('Parked', who, `${pq.id} is ruled`, `"${pq.data.title}"`, 'then the next check-in applies it'), 'the controller', park.ts);
  if (pq?.state === 'open') return c.out('waits-you', `Waits for you: ${pq.id} "${pq.data.title}"; parked by ${who} until you answer, then the next check-in applies it`, 'you', park.ts);
  const pick = pq?.answer?.choice ?? pq?.answer?.text, home = pq?.sent ? `home ${pq.sent}` : null;
  if (pq?.state === 'answered') return c.out('applying', `Your ruling is being applied: you ${pick ? `chose ${pick} on` : 'answered'} ${pq.id}; parked by ${who} until ${home ? `${home} writes it and ` : ''}the next check-in applies it`, home ?? 'the check-in', lastEv(pq, ['answer']).ts);
  // LANE-TRUTH (the owner, 20 November; Q-b-122 b, DEC-b-328): a lane its check-in or the controller parked whose work fact reads landed
  // asks nothing - Norn has it, so no to-do lists its park (mcp.mjs controllerTodo asks only of the controller's and the check-in's)
  const landed = ['the check-in', 'the controller'].includes(who) && c.facts.some(f => f.where === 'landed');
  // its questions ruled, the park waits on nothing of yours: its parker un-parks or archives it (lane-pr-wait S2)
  const then = [park.data?.q ? null : ruledOf(c), landed ? 'its work is on main' : null].filter(Boolean).join('; ') || null;
  return c.out('parked', LANE_WORDS.set('Parked', who, null, park.data?.why, then), landed ? 'Norn' : mover(who), park.ts);
}

// the subject ended: where its work is decides, the records' rulings first (2.5). A park outranks landing, waits-you, stopped and
// off-main, and loses to work on main (NOTES S1a: scenarios 7 and 8). An ended merge subject has no work of its own: no event names it
// and its branch's commits are the build's, so the build's work answers and the head names both (C1 F4, stuck-rule: RUN-b-1214 MERGE
// read "no pull request" over the deliverable of RUN-b-1203, PR #363, ruled dropped)
function ended(c) {
  const { s, l, r, now, park } = c, o = r.end?.outcome ?? null, done = o === 'done', wr = c.build ?? r, w = whereOf(wr, s), at = w.since ?? r.updated;
  const said = x => (x.end?.outcome === 'done' ? `${x.id} done${tag(x)}` : `${x.id} ${endSays(x, s)}`), head = wr === r ? said(r) : `${said(wr)}; its merge ${r.id} ${done ? 'done' : endSays(r, s)}`;
  // S4b: the intent of whoever stopped it from outside - waits: paused or blocked; closes: superseded, withdrawn or discarded
  const pq = parkQ(c), sv = stopOf(r), it = sv?.data?.intent ?? null, waits = ['paused', 'blocked'].includes(it?.kind), closes = !!it && !waits;
  progressOf(c, wr);
  c.F(w.key, wr, w.at, w.src, shortOf(w), w.tone ?? null, { where: w.where, ...(w.track ? { track: w.track } : {}), ...(w.parked ? { parked: true } : {}) });
  c.read(w.at, w.src);
  if (w.until) c.until.push(w.until);
  // the next session is on its way, whatever the lane's record or a question says: the hand-off is said, never the stop it looks like
  const ho = handoffOf(r, c.byId, { now });
  if (ho?.step === 'ending') { c.until.push(endMs(r) + HANDOFF_WAIT_MS + 1); return c.out('starting', `Hand-off in progress - session ${ho.session} next`, 'Norn', at, 'running'); }
  if (['open', 'answered'].includes(pq?.state)) return byPark(c);
  // a park set after the work reached main stands (C1 round 2 F16, rate-override: reviewed, then parked to wait for lane-words); a
  // landing after the park still finishes the lane (scenarios 7 and 8)
  if (SETTLED.includes(w.where) && !(park && ts(park.ts) > ts(at))) return settled(c, w, at, wr);
  // only a question marked owner_only waits for you alone: any other open question is a fact beside the run's own state
  const ask = openAsk(c), red = r.end?.dod?.ok === false, pz = r.resume?.next ? null : pausedOf(r);
  if (ask?.yours) return c.out('waits-you', `Waits for you: ${ask.words}`, 'you', ask.q.created);
  if (park) return byPark(c);
  // a run a person paused waits, it did not fail (DEC-b-224 (3), C1 F9): who, how long, why, and what follows - its hand-off is never
  // auto-resumed (pause.mjs: norn resume RUN-n queues it at the front); recorded lost before the hand-off was, nothing can resume from it
  if (pz) {
    const by = byWho(pz.by), lost = r.state === 'lost' ? lastEv(r, ['lost']) : null, file = String(r.end?.handoff ?? '').split(/[\\/]/).pop();
    c.acts.push('resume');
    return c.out('paused', LANE_WORDS.set(`${r.id} paused`, by, lost ? null : pauseUntil(pz, r, by, s), pz.data?.why,
      lost ? `its hand-off was not recorded (its heartbeat stopped at ${hhmm(lost.ts)}); ${follow(r)}` : `nothing queued: it resumes${file ? ` from ${file}` : ''} at the front`), lost ? 'the controller' : mover(by), at);
  }
  // its work goes on in another lane: that run moves it, whatever word this one ended on
  const on = done ? null : c.next.find(n => n.carries)?.run;
  if (on) return c.out('idle', LANE_WORDS.idle(`${head}; its work goes on in lane ${on.data.lane} (${on.id})`), on.id, at);
  // a hand-off with no next session: Norn refused to start one (its limit, the policy, the usage guard), or no supervisor decided. The
  // stage waits for the controller to queue it - no failure, and nothing to open a pull request for or to drop
  if (o === 'handoff' && !r.resume?.next) {
    if (!r.resume) c.acts.push('resume');
    return c.out('handoff', LANE_WORDS.unqueued(`session ${sessionOf(r) + 1}${r.data?.stage ? ` of ${r.data.stage}` : ''}`, r.resume ? `${r.id} handed off, not resumed by itself (${short(r.resume.refused)})` : `${r.id} handed off at ${hhmm(endOf(r))} and nothing started it (norn resume ${r.id})`), 'the controller', at);
  }
  // stopped from outside: the record's own reason and what follows (C1 F15) - never "crash" for a run Norn stopped. S4b: the state
  // follows the intent. paused and blocked wait for what clears them (waiting). superseded, withdrawn and discarded are no failure and
  // the stop asks nothing: where the run's work is decides below, as for a run that ended by itself. No intent - a record older than
  // S4b, or a death the sweep found - is failed, and the controller decides
  if (waits) return waiting(c, sv, it, w, at);
  // died (its supervisor gone, a reboot): Norn's next tick relaunches it, or its verdict says why not - "nothing queued: the controller decides" was said
  // of 8 such runs for up to 14 min each. Under Pause everything the tick ends before it looks
  if (relaunchable(r, now) && stopsTick(s.pause)) return heldByPause(c, `then Norn relaunches ${r.id} (${endSays(r, s)}), or says why not`, at);
  if (relaunchable(r, now)) { c.until.push(endMs(r) + LOST_RESUME_MAX_AGE_MS + 1); return c.out('starting', `${r.id} ${endSays(r, s)}; Norn relaunches it at its next tick, or says why not`, 'Norn', at); }
  if (!closes && (['lost', 'killed'].includes(r.state) || r.end?.outcome_source === 'sweep')) return c.out('failed', `${r.id} ${endSays(r, s)}${w.nothing ? `; ${w.what}` : ''}; ${follow(r)}`, 'the controller', at);
  // PLAN 2.4 row 4 (C1 F12): a login only you can renew; a vendor outage clears by itself (authguard.mjs: the held runs resume)
  if (o === 'auth') return authClassOf(r, s.auth) === 'vendor' ? c.out('failed', `${r.id} failed: a vendor outage, no login needed`, 'Norn', at) : c.out('failed', `${r.id} failed: login needed - run \`${loginCommand(r.data?.executor)}\``, 'you', at);
  if (!closes && (red || !['done', 'stopped', 'handoff'].includes(o))) return c.out('failed', `${r.id} failed: ${red ? short(r.end.why ?? 'its Done check is red') : `ended without a result (${o ?? 'no outcome'})`}`, 'the controller', at);
  // its way to main, moved by whom its own answer names (you; the controller; Norn; unknown: a PR GitHub has not answered for may wait for you or merge by itself, C3 3). A lane
  // held (norn lane claim) for a check says so: its holder moves a merge nobody else holds (MAIL-b-388); an open PR, and work the holder accepted, merge under the hold
  if (done && ['pr', 'dlv'].includes(w.where)) {
    const hold = holdOf(l, now), words = hold ? `held by ${holdWho(hold)} until ${hhmm(hold.until)}${hold.why ? ` (${hold.why})` : ''}` : null;
    if (hold) { c.until.push(ts(hold.until)); c.F('hold', null, hold.ts, 'records', `the lane is ${words}`); }
    if (w.ask) return c.out('waits-you', `Waits for you: ${w.ask} PR #${w.pr} (${wr.id}${wr.data?.stage ? `, ${wr.data.stage}` : ''})`, 'you', at);
    const theirs = hold && !w.mover && !w.accepted;
    if (!theirs && !w.auto && (w.mover ?? 'Norn') === 'Norn' && stopsTick(s.pause)) return heldByPause(c, `then Norn merges ${wr.id}${tag(wr)}`, at);   // a PR with auto-merge on is merged by GitHub
    return c.out('landing', `${head}: ${w.what}${hold ? ` - ${theirs ? '' : 'the lane is '}${words}` : ''}`, w.mover ?? (theirs ? holdWho(hold) : 'Norn'), w.where === 'dlv' && w.mover ? w.at : theirs ? hold.ts : at);
  }
  if (w.where === 'reverted') return c.out('off-main', `${head}: ${w.what}`, 'the controller', at, 'land');
  if (w.where === 'off') c.acts.push('open-pr');
  if (['off', 'gone'].includes(w.where)) return c.out('off-main', `${head}; ${w.what}`, 'the controller', at, done ? 'land' : 'stopped');
  // not read by a scan yet: "not checked", never "nothing lost" (2.5 rule 8) - also of a run stopped for good
  if ((done || closes) && w.where === 'unchecked') return c.out('idle', LANE_WORDS.idle(`${done && wr.end?.outcome === 'done' ? did(wr, 'done') : head}; ${w.what}`), w.never ? 'the controller' : 'Norn (the next scan)', at);
  // S4b: stopped for good before it did anything - no commit and a clean worktree, both read after its end: nothing is off main
  if (closes && w.nothing) return settled(c, w, at, wr);
  return c.out('stopped', `${head}; ${w.what}`, 'the controller', at);
}

// S4b: a run stopped to wait - paused until, or blocked on, what its stopper named. While the records do not show that it came about,
// the lane waits (Waiting) and who clears it is named: the run it waits for, the PR, whoever answers the question (you only when it is
// owner_only), else its stopper - a time, "by hand" and a lane's claim are nothing a record shows (Norn's own stop: the controller).
// Once the records show it the line says so and the lane is its stopper's to move, in Stopped: Norn says the condition, it does not
// act on it (the owner's ruling for this stage: words only)
function waiting(c, sv, it, w, at) {
  const { s, r } = c, own = `${r.id} ${endSays(r, s)}`, met = metOf(it, s), by = mover(byWho(sv.by)), mine = by === 'Norn' ? 'the controller' : by, q = it.q ? s.refs[it.q] : null;
  if (it.at && !met) c.until.push(ts(it.at));
  if (met) return c.out('stopped', `${own}; ${met}; ${w.what}`, mine, at);
  return c.out(it.kind, `${own}; ${w.what}`, it.run ?? (it.pr != null ? `PR #${it.pr}` : q ? (q.data?.owner_only ? 'you' : 'the controller') : mine), at);
}

// the subject's work is on main, ruled dropped, or it made no commit: idle or finished. 2.5 rule 8, unknown never upgrades: finished
// needs evidence for every piece - no uncommitted file (git read after the end), the roadmap read and no stage left, nothing live, every
// other ended run of `work` closed or dropped by the same rules - and the first piece missing is named, the lane staying idle
function settled(c, w, at, wr) {
  const { s, l, r, now, work } = c, full = w.nothing ? `${wr.id} ${endSays(wr, s)}; ${w.what}` : landedLine(c, wr, w), wt = r.data?.worktree, end = endOf(r), scanned = !!s.git && ts(s.git.at) >= ts(end);
  const dirty = scanned ? s.git.worktrees.find(x => key(x.path) === key(wt) && x.dirty > 0) : null, idle = (what, who = 'the controller') => c.out('idle', what, who, at);
  if (dirty && !s.runs.some(x => LIVE.includes(x.state) && x.data?.worktree === wt)) {
    const words = `${dirtyWords(dirty, wt, s.git.at)}, no run uses it`;
    c.F('work', r, s.git.at, 'git', words, 'amber');
    c.read(s.git.at, 'git');
    return c.out('off-main', `${full}; ${words}`, 'the controller', at, 'stopped');
  }
  // an open question keeps the lane, whatever became of its work: the answer may name the next stage, and a finished lane is archived. files-view read
  // "Finished: S11e landed ... - Norn archives it by itself" for 34.6 h under three open questions; the next stage ran once they were answered (20 December)
  const ask = openAsk(c);
  if (ask?.yours) return c.out('waits-you', `Waits for you: ${ask.words}; ${full}`, 'you', ask.q.created);
  // a finished plan goes on inside its lane: the tick queues its next open stage by itself (proposals.mjs tickProposals), right after it wrote what it found on the way to main (looked). Until
  // then "Finished: S3, S4 landed ... - Norn archives it in 7 days" stood over a lane whose S5 it queued 4 min later (2 December)
  if (!planHold(null, l, {}, now) && !stopsTick(s.pause) && ts(s.looked) < ts(end) && !s.runs.some(x => LIVE.includes(x.state)) && ofPlan(wr, s.runs))
    return idle(LANE_WORDS.idle(`${full}; Norn queues the plan's next stage at its next tick, if one is left`), 'Norn');
  // a dropped work is finished whatever the roadmap says: the ruling closed the lane's part (lane-words; C1 round 2 R4.1, stuck-rule).
  // Else a next stage known - a brief written and not queued, or the roadmap's - keeps the lane idle, and so does a roadmap not read
  const next = w.where === 'dropped' ? null : nextKnown(s);
  if (next) return idle(LANE_WORDS.unqueued(next, `${full}${ask ? `; ${ask.words} is open` : ''}`));
  if (ask) return idle(LANE_WORDS.idle(`${full}; ${ask.words} is open`), whoAnswers(ask.q, now));
  const on = c.next.find(n => n.carries)?.run;
  if (w.where !== 'dropped' && s.roadmap === null) return on ? idle(LANE_WORDS.idle(`${full}; the next stage is in lane ${on.data.lane} (${on.id})`), on.id) : idle(LANE_WORDS.idle(`${full}; next stage unknown (the roadmap is not read yet)`));
  if (!scanned) return idle(LANE_WORDS.idle(`${full}; its worktree is not checked yet (${gitAge(s, end)})`), 'Norn (the next scan)');
  c.read(s.git.at, 'git');
  const live = s.runs.find(x => LIVE.includes(x.state));
  if (live) return idle(LANE_WORDS.idle(`${full}; ${live.id} (${live.data?.role ?? live.data?.kind ?? 'run'}) is ${live.state}`), 'nobody');
  // an older run stopped before it did anything left nothing off main: it is closed (S4b)
  for (const x of work) if (x.id !== r.id && x.id !== wr.id) { const wx = whereOf(x, s); if (!SETTLED.includes(wx.where) && !wx.nothing) return idle(LANE_WORDS.idle(`${full}; ${x.id}${tag(x)} is not closed: ${wx.what}`)); }
  // finished. The rule fact is the tick's rule (lifecycle.mjs tickLanes acts on it; C1 F7), one for every finished lane: it archives archive_days after its run's end - the fact says that day
  // and carries it (due), and the answer changes when the day count drops. A parked lane went at the next tick, its worktree with it: 7 of 10 such archives were taken back. A dropped lane, and one
  // landed with no deliverable, had no rule: "you move it next" stood in a group nobody opens for up to 168 h (22 December). A policy with no archive days leaves them to your Archive
  const due = ts(end) + s.archive_days * D, rule = s.archive_days > 0;
  // DEC-99 (Sappers RUN-87): a run that ended without DONE is the check-in's to review before the tick archives its lane - the archive
  // removes the worktree a resume of it needs. The rule fact says so (after), and the tick waits for the review. A ruling on the run (dropped, landed), or a stop for good, says no resume comes
  const review = rule && r.end?.outcome !== 'done' && !r.review && !r.drop && !r.landed && w.where !== 'dropped' && !w.nothing;
  if (rule) c.F('rule', null, at, 'records', review ? `the lane archives once ${r.id} is reviewed` : archivesOn(s, due), null, review ? { after: 'review' } : { due: new Date(due).toISOString() });
  if (rule && !review && due > now) c.until.push(rollOver(now, due));
  c.until.push(ts(at) + D);
  return c.out('finished', LANE_WORDS.finished(full), review ? 'the check-in' : rule ? 'Norn' : 'you', at, now - ts(at) < D ? 'today' : 'old');
}

/** what holds a lane's archive, or null (PLAN 3.1, the archive guard: records.mjs asks it before every lane archive event the owner
 *  did not override). Nothing holds it when `acts` has archive; nor when the one landing rule (whereOf) finds no ended run of the lane
 *  with work off main and none it cannot tell - a new, a parked or an idle lane archives as it did. Else the words of what is not on
 *  main: the off-main state's reason, or the first such run and where its work is. A deliverable the owner parked holds nothing.
 *  onMain: the worktrees a live caller read from git at this moment with no commit that main lacks (lifecycle.mjs applyFold: the fold
 *  asks git itself, and the tick applies a pending fold as soon as the lane's run ended - before any scan has read that run). Its
 *  read is the newer git answer for a run of such a worktree the scan cannot tell of: that run holds nothing. Nor does a merge step whose
 *  commits no record holds (it crashed at its start): it has no work of its own, its build's answers (ended). Every other hold stays -
 *  work the scan or a record finds off main, a run of another worktree not checked */
export function archiveHeld(s, onMain = []) {
  const st = laneState(s), read = new Set(onMain.filter(Boolean).map(key));
  if (st.acts.includes('archive')) return null;
  if (st.state === 'off-main') return st.reason;
  const runs = workOf(s.runs), built = runs.some(x => !isMergeStage(x.data?.stage));
  for (const x of runs) if (!LIVE.includes(x.state)) {
    const w = whereOf(x, s), empty = w.never && built && isMergeStage(x.data?.stage);
    if (![...SETTLED, 'review', 'nocommit'].includes(w.where) && !w.parked && !empty && !(w.where === 'unchecked' && read.has(key(x.data?.worktree)))) return `${x.id}${tag(x)}: ${w.what}`;
  }
  return null;
}

// ---------- computed once per change (PLAN 5) ----------
// Per fold (the items object): the last world's input identities, the index and each lane's answer. A request with no input changed
// and no time rule due returns the kept rows - 0 laneState calls; a time rule due recomputes its lane only. live joins by what the
// words read (late or not, talked, stale or not), never by its ages: a heartbeat ticking recomputes nothing
const MEMO = new WeakMap();
const sigOf = w => [w.dlvs, w.git, w.dlv_rows, w.mq, w.roadmap, w.notes, w.briefs, w.away, w.auth, w.queue?.at ?? null, w.paths?.at ?? null, w.probe?.at ?? null, w.home?.id ?? null, w.policy?.archiveDays ?? null, w.policy?.idleH ?? null, w.policy?.autoMerge ?? null,
  JSON.stringify([w.pause ?? null, w.needs ?? null, Object.entries(w.live || {}).map(([id, v]) => [id, !!v.late, v.talked ?? null, (v.hb_age_ms ?? 0) > STALE_MS])])];
/** world -> one laneState per lane record, in the records' order (an archived lane only with all: its state is one line, asked for
 *  with the Archived group); the same array back while nothing changed. A lane name only runs carry is no lane and gets no row (C1 F1:
 *  19 rows for slop-audit-*, w1-*, checkin, ...) */
export function lanesState(world, { all = false } = {}) {
  // one kept answer per `all`: the dashboard asks for both (the board without the archived lanes, the Runs page's lane cards with
  // them), and one slot would compute every lane anew each time the two took turns
  const now = world.now, sig = sigOf(world), slots = MEMO.get(world.items) ?? MEMO.set(world.items, {}).get(world.items), m = slots[all], same = !!m && sig.every((x, i) => x === m.sig[i]);
  if (same && !(m.until <= now)) return m.rows;
  const ix = same ? m.ix : indexOf(world), names = same ? m.names : [...ix.lanes.keys()].filter(n => all || ix.lanes.get(n).state !== 'archived');
  const rows = names.map((n, i) => { const old = same ? m.rows[i] : null; return old && !(old.valid_until && ts(old.valid_until) <= now) ? old : laneState(laneSnap(world, n, ix)); });
  slots[all] = { sig, ix, names, rows, until: rows.reduce((a, x) => (x.valid_until ? Math.min(a, ts(x.valid_until)) : a), Infinity) };
  return rows;
}

/** the last moment an answer kept for these records (a fold's items) ran out by the clock, ms (0 = none did): no file changes then, so an open
 *  page is told by this (routes/lanes.mjs) */
export const lanesLapse = (items, now) => Math.max(0, ...Object.values(MEMO.get(items) ?? {}).map(m => m.until).filter(t => t <= now));

// ---------- the one reader ----------
/** the fill walk's rows as world.queue, { at, rows: { RUN-n: { ready, terms, position } } }: from the walk itself, the digest's queued rows or
 *  the plan's Up next - each a list in fill order, which is the position; a row with no terms was not walked and says nothing */
export const queueOfWalk = (at, rows) => ({ at: new Date(at).toISOString(), rows: Object.fromEntries(rows.map((r, i) => [r.id, r.terms && { ready: r.ready, terms: r.terms, position: i + 1 }]).filter(([, r]) => r)) });
/** the derived roadmap items (roadmap.mjs itemsOf(buildTree): [{ id, links, status, stages }]) -> world.roadmap, { lane: [{ item, stage }] }:
 *  what is left to queue on each lane ([] = nothing, for a linked lane too). Only a stage of state `planned` (declared, no run yet) is work left: a
 *  stage that ran and did not land is its own lane's state (C1 round 2 R4: stuck-rule was handed a/meta-catch's stopped S1, speed-inbox
 *  dash-speed's S13 in hand-off). Whose a stage is: planned.mjs stageLanes, the one rule the Planned rows read too. For a caller that built
 *  the tree - it asks git, so laneWorld does not */
export function roadmapLeft(items, here = null) {
  const out = {};
  for (const i of items || []) {
    for (const l of linkedLanes(i, here)) out[l] ??= [];
    for (const [l, stages] of stageLanes(i, here)) for (const stage of stages) (out[l] ??= []).push({ item: i.id, stage });
  }
  return out;
}
/** the lanes' open questions by lane (laneHere), { lane: [ids] }, but an unshaped one and one answered here that its home has not written yet (the Inbox's skips; v: the view): laneWorld's needs, and the dashboard's before its first Inbox read */
export const laneNeedsOf = (all, now, v, home) => { const n = {}; for (const q of all) if (q.kind === 'question' && asksOwner(v, q) && q.data?.lane && !shapeWaits(q, now)) (n[laneHere(q, home, v.items)] ??= []).push(q.id); return n; };
/** held-reply S1: every open question whose owner's typed words wait while its lane is held - a check-in skips a held lane, so only its holder answers:
 *  { id, lane, who, until, since = the oldest waiting message, min = minutes it waits }, oldest first */
export const heldReplies = (items, now = Date.now(), home = null) => Object.values(items).filter(i => i.kind === 'question' && i.state === 'open')
  .map(q => { const w = unanswered(q), h = w.length ? holdOnLane(items, q, now, home) : null;
    return h && { id: q.id, lane: laneHere(q, home, items), who: holdWho(h), until: h.until, since: w[0].ts, min: Math.max(0, Math.floor((now - Date.parse(w[0].ts)) / 60000)) }; })
  .filter(Boolean).sort((a, b) => a.since.localeCompare(b.since));
/** the line of one held reply for its holder (STATUS.md, the digest): question id, lane, who holds it, minutes waiting, the command */
export const heldReplyLine = r => `- ${r.id} HELD REPLY ${r.lane}: held by ${r.who} until ${hhmm(r.until)}; the owner's words wait ${r.min} min - a check-in skips a held lane, so the holder replies: norn rec reply ${r.id} --text T`;
/** the notes ({ path: { text, mtime } }) and briefs ({ path: text }) of the running runs. at: a path as the run names it -> absolute; read(path) -> text | null; mtime(path) -> ms | null */
export function runFiles(running, at, read, mtime) {
  const notes = {}, briefs = {};
  for (const { data: d } of running) {
    const b = d.brief ? read(at(d.brief)) : null;
    for (const f of notesFiles(d.notes, d.stage).map(at)) { const n = read(f); if (n !== null) notes[f] = { text: n, mtime: new Date(mtime(f) ?? 0).toISOString() }; }
    if (b !== null) briefs[at(d.brief)] = b;
  }
  return { notes, briefs };
}
/** state dir -> the world (PLAN 2.1) from its files: each read once, no git, no process, no network. The PR rows are the GitHub answers
 *  the tick stored (deliverables.mjs prRows, as the dashboard reads them: S6). A source no file holds is null (not read), never a
 *  guess: the fill walk's rows (the digest keeps them in memory) and the roadmap's lanes when it has items (an item's status is derived
 *  through git: roadmap.mjs buildTree; a roadmap with no item is {}: nothing left on any lane). extra, spread last, is what a live
 *  caller already probed (dlv_rows, queue, roadmap: roadmapLeft, live, needs, now) and the project's lane rules (policy:
 *  lifecycle.mjs lanePolicy - every caller passes its project's; none = the defaults). needs here = the lane's open questions but an unshaped one (runasks.mjs shapeWaits; the Inbox's other rows are the dashboard's). live = each running
 *  run's heartbeat age as the sweep reads it (the .hb mtime; none yet = since its start); notes / briefs = the files a running run
 *  names, relative to the state dir; away = the other homes' copies of their runs and deliverables (records.mjs copyItems):
 *  { home: { runs, dlvs } }, {} in a solo dir */
export function laneWorld(state, extra = {}) {
  const now = extra.now ?? Date.now(), st = loadState(state), home = homeOf(state), items = st.items, all = Object.values(items), at = p => path.resolve(state, p);
  // a file that is missing or does not parse is "not read": null here, and the state says "not checked" for it (2.5 rule 8)
  const quiet = f => { try { return f(); } catch { return null; } };
  const read = p => quiet(() => fs.readFileSync(at(p), 'utf8')), mtime = p => quiet(() => fs.statSync(at(p)).mtimeMs);
  const br = readBranches(state), running = all.filter(r => r.kind === 'run' && r.state === 'running'), { notes, briefs } = runFiles(running, at, read, mtime);
  const road = quiet(() => (Object.keys(loadRoadmap(state).items).length ? null : {}));
  const needs = laneNeedsOf(all, now, st, home);
  const away = {};
  for (const [k, kind] of [['runs', 'run'], ['dlvs', 'deliverable']]) for (const x of copyItems(state, kind)) (away[x.home] ??= { runs: [], dlvs: [] })[k].push(x);
  const dlvs = loadDeliverables(state);
  return { now, home, items, waits: st.waits, dlvs, dlv_rows: { rows: prRows(state, dlvs) }, mq: loadMqWhy(state),
    git: br?.at ? { at: br.at, runs: br.runs ?? {}, branches: br.refs ?? [], worktrees: br.worktrees ?? [] } : null,
    paths: readJsonS(lanePathsFile(state)), probe: readJsonS(laneRulesFile(state)), queue: null,
    pause: quiet(() => readPause(pauseFiles(state))), roadmap: road, needs, holds: {}, conflicts: {}, auth: readAuth(state),
    live: Object.fromEntries(running.map(r => [r.id, { hb_age_ms: now - (mtime(hbPath(state, r.id)) ?? Date.parse(r.created)), late: null, talked: true }])),
    notes, briefs, away, ...extra };
}
// the archive guard's reader: records.mjs cannot import this module (it reads the records: a K10 cycle), so it is handed in at load
archiveReads((state, lane, onMain) => archiveHeld(laneSnap(laneWorld(state), lane), onMain));
