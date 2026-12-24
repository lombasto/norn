// META-CATCH S1 piece 2: the stuck-item alarm. One roadmap item can take round after round with no merge and nothing in Norn
// fires; this module folds, per item, the rounds its links reach (roadmap.mjs reach): runs since the last merge, days since the
// first of them, `stopped` ends in a row, the last merge. Policy `stuck` (policy.mjs; 0 switches a threshold off) names when that
// is a flag. A flag = a `stuck:RM-n` gate fact (a MAJOR check-in wake carrying the last three stop reasons), ONE owner notice,
// and `norn run` refuses a further round on the item until an approach review is recorded (a decision with approach_review =
// RM-n, newer than the flag, by the owner or by a run of another executor / model than the stuck rounds). A merge resets it.
// The fold is pure (derive calls it); stuck.json keeps the tick's flags for the run refusal and the one-notice rule.
// The item carries its earlier approach reviews (RM-37 S3b): the tree, road show, the next review's brief in full, the notice and the wake.
// And what it cost (S4a, DEC-b-395 'show'): its ended runs and its episode's rounds, in road show, the Roadmap row, the notice, the wake, the brief.
import fs from 'node:fs';
import path from 'node:path';
import { POLICY_DEFAULTS } from './policy.mjs';
import { isMergeRun } from './checkins.mjs';
import { isLandingStage } from './usageguard.mjs';
import { loadState, authorOf, REVIEW_STAGE } from './records.mjs';
import { dayWord } from './clock.mjs';
import { tokensOf, usdOf, ENDED, kTok } from './runstats.mjs';
import { runEnd } from './runchain.mjs';

const DAY = 864e5;
const OWNER = ['owner', 'dashboard'];
export const stuckPolicy = policy => ({ ...POLICY_DEFAULTS.stuck, ...(policy?.stuck || {}) });
const ms = s => Date.parse(s ?? '') || null;
const startOf = r => ms((r.history || []).find(x => x.ev === 'start')?.ts) ?? ms(r.created);
const endOf = r => ms(runEnd(r)?.ts);
const iso = t => new Date(t).toISOString();
// stage-landed round 2: did a run commit? Its end head against the base it started on; null = either unknown (not proven either way).
// run-own-commits S2 (RM-b-89): a run that merged origin/main first and committed nothing ends on a head other than its base (RUN-b-2555
// stopped on a design question, its head a commit of main: its stage read landed). own = the branches scan's count of the run's own
// commits (branches.json runs[RUN-n].own, gitfacts ownRevs); 0 = none of its own. No line in the scan (null / undefined): the record alone.
// -> true | false | null; the one rule of the road (landed stages, S6 merge times) and of DEC-b-354's rounds below
export const madeCommit = (r, own) => { const b = r.data?.base, h = r.end?.head; return b && h ? !(b.startsWith(h) || h.startsWith(b)) && own !== 0 : null; };
// a run of the alarm's rounds: a started work run, not a merge run or its conflict's resolve, a helper or an approach review (#161: its stop counted its model as stuck)
const isRound = r => !isMergeRun(r.data) && !isLandingStage(r.data?.stage) && r.data?.role !== 'helper' && String(r.data?.stage ?? '').toUpperCase() !== REVIEW_STAGE
  && !['queued', 'withdrawn', 'filled'].includes(r.state);
// DEC-b-534 item 1 (S5): the stopped row counts the stops of ONE problem. A lane that takes a different red each round (ci-fix: a stage
// per CI run) stops on three problems, not one. The key is the stage, its round mark aside (CI-1-r2 / S1r2 / S1 r2 = CI-1 / S1); no stage = null.
// road-match S2: a mark is -r<n> / ' r<n>' at the end, or r<n> straight after a digit - the r823 of the fix key fixci-pr823 names its PR
// (read as a mark, 24 fix keys of different PRs were one key fixci-p); fixci-pr789-r2 = fixci-pr789. The road fold reads it too (one rule)
export const stageKey = r => { const s = r.data?.stage; return s == null || s === '' ? null : String(s).replace(/(?:(?<=.)[- ]|(?<=\d))r\d+$/, ''); };

// a round's sessions: the next one of a hand-off, and a run queued again after a limit, a login or a crash, or started on a fallback model, go on with the
// same round. A run a person resumed (parent) is a new one. Six of the eight "8 runs without a merge" alarms from 3 to 21 December counted
// sessions (a stage that hands off twice was three), and further rounds of a healthy item were refused until an approach review
const SAME_ROUND = ['resume_of', 'requeue_of', 'fallback_of'];
/** firstOf(byId, r) -> the id of the run r's round began with (a run the item does not reach still names it) */
function firstOf(byId, r) {
  let id = r.id;
  for (const seen = new Set(); !seen.has(id); ) { seen.add(id); id = SAME_ROUND.map(k => (id === r.id ? r : byId.get(id))?.data?.[k]).find(Boolean) ?? id; }
  return id;
}

/**
 * runs: the item's reached runs (fold items); merges: [ms] (mergesOf, and what roadmap.mjs reach adds).
 * -> { fires [{ ts, threshold, value }] (every crossing, all episodes - the replay), episode { runs, first, row, reasons, fired } }.
 * A round = a started work run (not a merge run, not a helper, not an approach review) with the sessions that go on with it (firstOf). done breaks the stopped row; a stop on another stage key (stageKey) starts a new row of 1; handoff / lost / killed neither
 * count nor break. Each threshold fires once per episode (an episode ends at a merge) and stays fired until that merge.
 * DEC-a-808: time alone never makes an item stuck - days_without_merge fires at t only while the episode is alive (a round of it
 * started less than d days before t); one old round and nothing since is idle (roadmap D4), not stuck.
 * DEC-b-354 (S3a F4): a round that ended done with no commit (a plan, a review of a plan: it can never merge) is no round of an episode
 * that has no stopped, lost or killed round; with one, every round counts as before. Read over the episode's known rounds, as the replay is.
 * own: RUN-n -> the branches scan's count of its own commits | null (madeCommit; roadmap worldOf's W.own); none given = the records alone.
 */
export function stuckTimeline(runs, merges, pol, now = Date.now(), { own = () => null } = {}) {
  const all = runs.filter(isRound), ms0 = merges.filter(Boolean), epOf = r => ms0.filter(t => t <= startOf(r)).length;
  const rough = new Set(all.filter(r => r.end?.outcome === 'stopped' || ['lost', 'killed'].includes(r.state)).map(epOf));
  const rounds = all.filter(r => !(r.state === 'exited' && r.end?.outcome === 'done' && madeCommit(r, own(r.id)) === false) || rough.has(epOf(r)));
  const evs = [...merges.filter(Boolean).map(t => ({ t, k: 0 })), ...rounds.flatMap(r => [{ t: startOf(r), k: 1, r }, ...(endOf(r) ? [{ t: endOf(r), k: 2, r }] : [])])]
    .filter(e => e.t).sort((a, b) => a.t - b.t || a.k - b.k);
  const fires = [];
  let ep = null, lastMerge = null;
  const byId = new Map(runs.map(r => [r.id, r])), fresh = () => ({ runs: 0, first: null, last: null, row: 0, key: null, reasons: [], rounds: [], started: [], counted: new Set(), fired: {} });
  const fire = (t, threshold, value) => { if (ep.fired[threshold]) return; ep.fired[threshold] = t; fires.push({ ts: iso(t), threshold, value }); };
  // alive on [last, last + d): first + d reached with a later round already started, or a round started after first + d (at its start)
  const days = t => { const d = Number(pol.days_without_merge); if (d > 0 && ep?.first && ep.last > ep.first && ep.first + d * DAY <= t) fire(Math.max(ep.first + d * DAY, ep.last), 'days_without_merge', d); };
  for (const e of evs) {
    days(e.t);
    if (e.k === 0) { ep = null; lastMerge = e.t; continue; }
    ep ||= fresh();
    if (e.k === 1) {
      ep.first ??= e.t; ep.last = e.t; ep.started.push(e.r);
      const first = firstOf(byId, e.r); if (ep.counted.has(first)) continue;   // one more session of a round that counts already
      ep.counted.add(first); ep.runs++;
      if (Number(pol.runs_without_merge) > 0 && ep.runs === Number(pol.runs_without_merge)) fire(e.t, 'runs_without_merge', ep.runs);
      continue;
    }
    const out = e.r.end?.outcome;
    if (out === 'done') ep.row = 0;
    if (out !== 'stopped') continue;
    if (ep.row && stageKey(e.r) !== ep.key) { ep.row = 0; ep.reasons = []; ep.rounds = []; }
    ep.row++; ep.key = stageKey(e.r); ep.reasons.push({ run: e.r.id, ts: iso(e.t), why: e.r.end?.why || '' }); ep.rounds.push({ executor: e.r.data?.executor ?? null, model: e.r.data?.model ?? null });
    if (Number(pol.stopped_rounds) > 0 && ep.row === Number(pol.stopped_rounds)) fire(e.t, 'stopped_rounds', ep.row);
  }
  days(now);
  return { fires, episode: ep, lastMerge };
}

/** the item's stuck fold at now (own: as stuckTimeline): { runs (its rounds), days, stopped_row, first, last (its last round's start), last_merge, reasons (last 3 stops), rounds, cost (costOf every run of the episode), flag { ts, why } | null } */
export function stuckOf(runs, merges, pol, now, { past = false, own } = {}) {
  const { episode: ep, lastMerge } = stuckTimeline(runs, merges, pol, now, { own });
  const fired = Object.entries(ep?.fired || {}).sort((a, b) => a[1] - b[1]);
  const words = { stopped_rounds: `${ep?.row} stopped in a row`, runs_without_merge: `${ep?.runs} rounds without a merge`, days_without_merge: `${pol.days_without_merge} days without a merge` };
  return { runs: ep?.runs ?? 0, days: ep?.first ? Math.round((now - ep.first) / DAY) : 0, stopped_row: ep?.row ?? 0, first: ep?.first ? iso(ep.first) : null, last: ep?.last ? iso(ep.last) : null,
    last_merge: lastMerge ? iso(lastMerge) : null, reasons: (ep?.reasons || []).slice(-3), rounds: ep?.rounds || [], cost: costOf(ep?.started || []),
    flag: !past && fired.length ? { ts: iso(fired[0][1]), why: fired.map(([k]) => words[k]) } : null };
}

/** the merges an item's reach shows: a branch's latched merges, every round's (land-reuse, DEC-b-56: a reused deliverable keeps them
 * after a newer DONE); a branch on main with none latched (git found it, or superseded) at its round's end, else when main got it
 * (DEC-a-808: a branch on main IS a merge of the episode); a MERGE run that ended DONE only for a lane no deliverable answers for (answers: lane -> bool; the lanes from
 * before deliverables, its DONE is all that is left of their merge): since then it opens the PR, and a PR that waits is no merge */
export const mergesOf = (runs, branches, answers = () => false) => [...branches.flatMap(b => b.merges.length ? b.merges : b.on_main ? [b.ts ?? b.on_main_ts] : []),
  ...runs.filter(r => isMergeRun(r.data) && r.state === 'exited' && r.end?.outcome === 'done' && !answers(r.data.lane)).map(endOf)].filter(Boolean);

/** what the fold counted and since when; days are rounded as "ended stopped 2 d ago" is on the line above it. The Roadmap row says the same words */
export const stuckWords = s => `${s.runs} round${s.runs === 1 ? '' : 's'} without a merge${s.runs ? `, the first ${s.days} d ago` : ''}, ${s.stopped_row} stopped in a row`;

// S4a (RM-37, DEC-b-395 'show'): what the runs cost, from their end records. Ended runs only: a live run's figure is in its transcript,
// which a tree build never reads. A run with no figure counts in runs and not in usd_runs / token_runs ("not recorded", never 0).
export const costOf = runs => runs.filter(r => ENDED.includes(r.state)).reduce((c, r) => { const u = usdOf(r.end), t = tokensOf(r.end);
  return { runs: c.runs + 1, usd: c.usd + (u ?? 0), usd_runs: c.usd_runs + (u !== null), tokens: c.tokens + (t ?? 0), token_runs: c.token_runs + (t !== null) }; },
{ runs: 0, usd: 0, usd_runs: 0, tokens: 0, token_runs: 0 });
const usdWords = c => (c.usd_runs ? `$${c.usd.toFixed(0)}` : '$?');
/** road show's line: `cost: $135 over 104 runs (9 not priced); since the last merge $4 over 5`; null = no ended run */
export const costLine = (c, s) => (c?.runs ? `cost: ${usdWords(c)} over ${c.runs} run${c.runs === 1 ? '' : 's'}${c.runs > c.usd_runs ? ` (${c.runs - c.usd_runs} not priced)` : ''}`
  + (s?.runs ? `; since the last merge ${usdWords(s)} over ${s.runs}` : '') : null);
/** the episode's rounds, tokens and $ in a clause (the notice, the wake, the brief); null = no round of it ended */
export const episodeCost = c => (c?.runs ? `since the last merge ${c.runs} ended run${c.runs === 1 ? '' : 's'}, ${kTok(c.token_runs ? c.tokens : null)} tokens, ${usdWords(c)}` : null);
const reasonLines = s => s.reasons.map(x => `  ${x.run} (${x.ts.slice(0, 16)}Z): ${x.why || '(no why)'}`);

// S3b (RM-37, DEC-b-394 'carry'): the item carries its approach reviews; nothing new is recorded. One fold per world (worldOf), not
// one per item: item id -> [{ id, ts, by, verdict }] oldest first, verdict = the choice's first word when it is keep or change, else
// other. A later "data" ruling (S3c) hangs its causes on these same rows.
const VERDICTS = ['keep', 'change'];
const verdictOf = choice => (w => (VERDICTS.includes(w) ? w : 'other'))(String(choice ?? '').trim().split(/[^a-z]/i)[0].toLowerCase());
export function reviewsOf(items) {
  const by = {};
  for (const d of Object.values(items)) if (d.kind === 'decision' && d.data?.approach_review)
    (by[d.data.approach_review] ||= []).push({ id: d.id, ts: d.created, by: authorOf(d), verdict: verdictOf(d.data.choice) });
  for (const xs of Object.values(by)) xs.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts) || a.id.localeCompare(b.id));
  return by;
}
/** one review in a line: `DEC-b-56 keep 24 Nov` (road show, the notice, the wake) */
export const reviewWords = r => `${r.id} ${r.verdict} ${dayWord(r.ts)}`;
// the brief's earlier reviews: each in full as recorded (a reviewer rules on the causes they named, so nothing is shortened)
const earlierLines = ds => ds.flatMap(d => [`${d.id}, ${String(d.created).slice(0, 16).replace('T', ' ')}Z, by ${authorOf(d)}${d.run ? ` (${d.run})` : ''}`,
  `Choice: ${d.data?.choice ?? ''}`, `Why: ${d.data?.why ?? ''}`, '']);

// ---------- the tick: stuck.json, the one notice per flag, the gate fact ----------
export const stuckFile = state => path.join(state, 'stuck.json');
const rowsOf = state => { try { return JSON.parse(fs.readFileSync(stuckFile(state), 'utf8')); } catch { return {}; /* no flag yet, or a torn file: the next sweep writes it whole */ } };
/** the flags now (a cleared one's row is the sweep's own memory of what was told) */
export const readStuck = state => Object.fromEntries(Object.entries(rowsOf(state)).filter(([, x]) => !x.cleared));
const reviewedClause = x => (x.review ? `; reviewed before: ${x.review}` : '');
const costClause = x => (x.cost ? `; ${x.cost}` : '');   // S4a: stuck.json keeps the words (the wake reads them, not the tree)

/** tree items -> the flags now (stuck.json rewritten) + one notice per NEW flag [{ title, body }]. A flag that cleared and came back over the same rounds is
 * not new (a merge seen late, git not read for a tick, a rule changed): seven of the 78 alarms from 18 November to 23 December repeated an earlier one word for word */
export function stuckSweep(state, items, { project = null } = {}) {
  const prev = rowsOf(state), next = {}, notices = [];
  for (const n of items) {
    const s = n.stuck, was = prev[n.id];
    if (!s?.flag) { if (was) next[n.id] = { ts: was.ts, last: was.last, noticed: was.noticed, cleared: true }; continue; }
    const lanes = (n.links || []).filter(t => t.startsWith('lane:')).map(t => t.slice(5));
    const rv = (n.reviews || []).filter(r => Date.parse(r.ts) < Date.parse(s.flag.ts)).at(-1);   // S3b: reviewed before this flag
    next[n.id] = { ts: s.flag.ts, last: s.last, why: s.flag.why, title: n.title, lanes, reasons: s.reasons, rounds: s.rounds, words: stuckWords(s), ...(s.cost?.runs ? { cost: episodeCost(s.cost) } : {}), ...(rv ? { review: reviewWords(rv) } : {}),
      noticed: was && (was.ts === s.flag.ts || !(s.last > (was.last ?? ''))) ? was.noticed : null };
    if (!next[n.id].noticed) {
      next[n.id].noticed = new Date().toISOString();
      notices.push({ title: `Norn${project ? ' ' + project : ''}: ${n.id} stuck - ${s.flag.why.join(', ')}`,
        body: `${n.id} ${n.title}: ${stuckWords(s)}${costClause(next[n.id])}${reviewedClause(next[n.id])}. Further rounds are refused until an approach review (norn stuck brief ${n.id}). Last stops:\n${reasonLines(s).join('\n')}` });
    }
  }
  if (JSON.stringify(prev) !== JSON.stringify(next)) fs.writeFileSync(stuckFile(state), JSON.stringify(next, null, 1) + '\n');
  return { flags: next, notices };
}

/** the approach review of a flag: a decision with approach_review = id, newer than the flag, by the owner or another executor / model */
export function reviewOf(st, id, flag) {
  const pairs = new Set((flag.rounds || []).map(x => `${x.executor}/${x.model}`));
  return Object.values(st.items).find(d => {
    if (d.kind !== 'decision' || d.data?.approach_review !== id || !(Date.parse(d.created) > Date.parse(flag.ts))) return false;
    if (OWNER.includes(authorOf(d))) return true;
    const r = d.run && st.items[d.run];
    return !!r && !pairs.has(`${r.data?.executor ?? null}/${r.data?.model ?? null}`);
  }) || null;
}

const flagsOpen = state => { const f = readStuck(state); if (!Object.keys(f).length) return []; const st = loadState(state);
  return Object.entries(f).filter(([id, x]) => !reviewOf(st, id, x)).map(([id, x]) => ({ id, ...x })); };

/** the gate probe: an open flag (no approach review yet) = `stuck:RM-n`, a MAJOR wake */
export const stuckProbe = state => () => flagsOpen(state).map(x => 'stuck:' + x.id);

/** the wake text's extra lines: per open flag, the last three stop reasons side by side */
export const stuckWake = (state, why) => flagsOpen(state).filter(x => String(why).includes('stuck:' + x.id))
  .map(x => `\n${x.id} stuck (${x.why.join(', ')}; ${x.words}${costClause(x)}${reviewedClause(x)}); last stops:\n${reasonLines(x).join('\n')}`).join('');

// the open flag that holds a further round (lane linked to the stuck item, or the item itself) | null. The review run itself (stage APPROACH-REVIEW on another executor / model than the stuck
// rounds) is the way out, so it goes
const stuckOn = (state, { lane, item, stage, executor, model } = {}) => {
  const other = x => !(x.rounds || []).some(r => r.executor === (executor ?? null) && r.model === (model ?? null));
  return flagsOpen(state).find(x => (x.id === item || (lane && x.lanes.includes(lane))) && !(String(stage || '').toUpperCase() === REVIEW_STAGE && other(x))) ?? null;
};
const owed = x => `approach review owed on ${x.id} (${x.why.join(', ')}; ${x.words})`;
/** what holds a further round on a lane or item, in a few words: the lane's page | null */
export const stuckHold = (state, o) => { const x = stuckOn(state, o); return x && owed(x); };
/** norn run: the refusal of a further round on a stuck item; null = go */
export const stuckRefusal = (state, o) => { const x = stuckOn(state, o); return x && `stuck: ${owed(x)}. The brief: norn stuck brief ${x.id}; record the review: `
  + `norn rec add decision ... --approach-review ${x.id} (by the owner, or a run of another executor / model than the stuck rounds)`; };

/** the generated approach-review brief: the episode's first diagnosis (the first ended round since the last merge) + the item's earlier
 * reviews (reviews: its approach-review decisions, oldest first; S3b) + the stop reasons + the questions */
export function reviewBrief(id, node, runs, reviews = []) {
  const s = node.stuck, since = ms(s.last_merge) ?? -Infinity, first = runs.filter(r => isRound(r) && r.state === 'exited' && startOf(r) >= since).sort((a, b) => startOf(a) - startOf(b))[0];
  const diag = first ? `${first.id} (${first.data?.stage || 'run'}, ${first.end?.outcome}): ${first.end?.summary || first.end?.why || '(no summary)'}${first.data?.notes ? `\nIts notes: ${first.data.notes}` : ''}` : '(no ended run)';
  return [`# ${id} approach review (generated by norn stuck brief)`, '',
    `${id} ${node.title} is stuck: ${(s.flag?.why || []).join(', ') || 'no flag now'}; ${stuckWords(s)}${costClause({ cost: episodeCost(s.cost) })}; last merge ${s.last_merge || 'never'}.`, '',
    '## The first diagnosis', diag, '', ...(reviews.length ? ['## Earlier reviews', ...earlierLines(reviews)] : []), '## The last stop reasons', ...reasonLines(s), '',
    '## Answer', '1. Is the approach wrong? Say what the rounds kept trying and why it did not converge.',
    reviews.length ? '2. For each cause an earlier review named: removed, kept or never touched? Then the new ones.'
      : '2. Which diagnosed cause is still open? Name each cause of the first diagnosis and whether a later round removed, kept or never touched it.',
    '3. If many hand-offs fell on one problem, say whether one large-context run should hold it.', '',
    `Record the answer: norn rec add decision --lane <lane> --question "${id} approach review" --choice "<keep | change: ...>" --why "<...>" --approach-review ${id}`,
    `As this review run (role worker, stage ${REVIEW_STAGE}) you may record exactly this one decision yourself; the owner may record it too.`,
    'It frees the item only from the owner or from a run of another executor or model than the stuck rounds.', '',
    'Scope: none (a review; no code)', 'Tests: none', 'Done: the decision recorded.'].join('\n');
}

/** norn stuck --replay: every crossing of the item's history - the runs and merges reachOf gives (roadmap.mjs reach: derive's own) */
export function replayLines(nodes, W, pol, reachOf) {
  const out = [];
  for (const n of nodes) {
    const { runs, merges } = reachOf(n, W);
    const { fires } = stuckTimeline(runs, merges, pol, W.now, { own: W.own });
    if (!fires.length) { out.push(`${n.id}: no threshold crossed (${runs.length} runs)`); continue; }
    for (const f of fires) out.push(`${n.id}: ${f.ts.slice(0, 16)}Z ${f.threshold} = ${f.value}`);
  }
  return out;
}
