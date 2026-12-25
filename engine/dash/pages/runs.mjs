// The Runs page (stage RUNS; owner 2026-11-20 "all the runs in tabular format"): one table of every run - state, run, agent, priority,
// lane · stage, model, age, tools / words / commits, pace - under one filter-chip row (state with "need a look", kind, window, project,
// lane box). A row opens the run's document in the drawer (&run=RUN-n) on Summary; a count opens it on Feed with that kind alone, and so
// does the row's Feed cue (ui-pass S5, owner on RM-b-38: "Runs row opens the feed, visible cue").
// The drawer has 4 views (owner list 2026-11-23 item 4): Summary (pace or result, the folded checklist), Activity and Feed (the one
// live section pages/runs-feed.mjs mounts into the slot: the view only hides parts, the stream never reconnects) and Facts. The
// table's view lives in the URL (index.html: S.runsView, runsViewOf / runsViewQs); the drawer's view is module state (runView).
// runs-look S1 (DIR-a-112): a run carries every status it has (runShowsOf: "running" and "need a look" both), and the drawer explains
// each reason it needs a look (lookCard).
// readable-text S4 (RM-b-30): a run's own texts - its summary and why, the closure line, the alarm cards, a refusal's why - go through the
// one renderer (prose.mjs) with the run's project's keys (pageProse): ids, paths and values marked as on the Inbox.
import { esc, fin, dash, int, mTok, fmtMin, fmtTime, runWho, chip, exChip, projTag, homeChip, ctxMeter, pauseAct, speedLine, laneCard, findingsChip, filterChips, closureCell, aheadCell, plural } from '../cells.mjs';
import { dodChips, critiqueChip, hoChip, ageBar, ageAxis, fmtShort } from '../widgets.mjs';
import { LANE_SHOW, prioSelect, prioChip, laneUndoBar } from './lanes.mjs';
import { closeBtn } from '../norn/assets.mjs';
import { renderProse, pageProse, proseLine } from '../prose.mjs';

// A lane link inside a run-open row owns its click (the shell's rid action); a check-in shows no lane.
const LANES_ALL = LANE_SHOW.map(([k]) => k).join(',');
export const runLane = n => n.kind === 'checkin' ? 'check-in' : !n.lane ? dash
  : `<a class="lanelink" data-act="rid" data-rid="L:${esc(n.lane)}" href="?project=${encodeURIComponent(n.project ?? '')}&tab=lanes&show=${LANES_ALL}">${esc(n.lane)}</a>${n.stage ? ` · ${esc(n.stage)}` : ''}`;
// the state chips: "need a look" is a status beside the primary one - a run that needs a look counts under both (runShowsOf)
export const RUNS_STATES = [['running', 'running'], ['look', 'need a look'], ['queued', 'queued'], ['finished', 'finished'], ['failed', 'failed']];
export const RUNS_KINDS = [['worker', 'worker'], ['checkin', 'check-in'], ['helper', 'helper']];
export const RUNS_WINDOWS = [['2h', '2 h'], ['12h', '12 h'], ['24h', '24 h'], ['today', 'all today']];   // the server's RUN_WINDOWS
const endedIn = k => `ended ${k === 'today' ? 'today' : `in the last ${RUNS_WINDOWS.find(w => w[0] === k)[1]}`}`;
const RUN_FAILED = ['crash', 'stopped', 'no-result', 'limit', 'auth'];   // an end outcome that did not finish the work
// what became of a run that ended badly, by its closure (closure.mjs; a helper, a check-in, an audit or another home's run has none): a run that went on from it, a
// ruling, its stopper's own word, its work landed or dropped. 198 of 202 "failed" runs had one (22 December); the outcome chip still says how it ended
const settled = c => !!c && (['closed', 'dropped'].includes(c.state) || !['nothing', undefined].includes(c.followed?.kind));
/** a tree root's (or a queue entry's) state: running / queued / failed (lost, killed or a failed outcome, and nothing came of it) / finished */
export const runStateOf = n => n.state === 'queued' ? 'queued' : n.state === 'running' ? 'running'
  : (n.state === 'lost' || n.state === 'killed' || RUN_FAILED.includes(n.outcome)) && !settled(n.closure) ? 'failed' : 'finished';
/** its kind: a helper (norn delegate), a check-in, else a worker (any executor) */
export const runKindOf = n => n.kind === 'helper' || n.role === 'helper' ? 'helper' : n.kind === 'checkin' ? 'checkin' : 'worker';
const isoMs = x => { const v = Date.parse(x ?? ''); return Number.isFinite(v) ? v : null; };
/**
 * A node's times in minutes: ran = start to end (start to now while running), ended = now minus its end (null while running),
 * queued = now minus its queue time (queue entries only). An ended node with no end time has no ran either.
 */
export function runTimes(n, now) {
  if (n.state === 'queued') { const q = isoMs(n.queued); return { ran_min: null, ended_min: null, queued_min: q === null ? null : Math.max(0, (now - q) / 60000) }; }
  const live = runStateOf(n) === 'running', s = isoMs(n.started ?? n.first), e = live ? null : isoMs(n.ended ?? n.last);
  return { ran_min: s === null || (!live && e === null) ? null : Math.max(0, ((e ?? now) - s) / 60000), ended_min: e === null ? null : Math.max(0, (now - e) / 60000), queued_min: null };
}
// attention among the live runs: a stalled run first, then a slow one, then the rest (the run's pace, progress.mjs)
const paceOf = n => n.progress?.pace?.state ?? null;
const URGENT = { stalled: 0, slow: 1 };
// run-closure S4 (SPEC 2.3): an ended run whose work is dirty, lost or off main needs a look too (the server lists it past the window)
const LOOK = ['dirty', 'lost', 'off-main'], LOOK_WORD = { dirty: 'dirty work', lost: 'lost work', 'off-main': 'work off main' };
/** why a root needs a look, in short words: a live run's stalled / slow pace and its alarms' classes; an ended run's LOOK closure. [] = none */
export const lookOf = n => runStateOf(n) === 'running' ? [URGENT[paceOf(n)] != null ? paceOf(n) : null, ...(n.progress?.alarms || []).map(a => a.cls)].filter(Boolean)
  : LOOK.includes(n.closure?.state) ? [LOOK_WORD[n.closure.state]] : [];
/** runs-look S1 (DIR-a-112): every status a root carries, the primary (its runStateOf) first, then 'look' when it needs one: a running run
 *  that needs a look is both, and counts under (and matches) both state chips */
export const runShowsOf = n => [runStateOf(n), ...(lookOf(n).length ? ['look'] : [])];
/** the order: live (stalled, slow, the rest; newest start first in each), then queued (as the server sends them, queueorder.mjs's fill order: the sort is stable), then ended (latest end first) */
export function runsOrder(roots) {
  const g = n => ({ running: 0, queued: 1 })[runStateOf(n)] ?? 2, t = x => isoMs(x) ?? 0, u = n => g(n) === 0 ? URGENT[paceOf(n)] ?? 2 : 0;
  const key = n => g(n) === 0 ? -t(n.started ?? n.first) : g(n) === 1 ? 0 : -t(n.ended ?? n.last ?? n.started);
  return [...roots].sort((a, b) => g(a) - g(b) || u(a) - u(b) || key(a) - key(b));
}
const RUN_ID = /^RUN-(?:[a-z][a-z0-9]{0,15}-)?\d+$/;
const feedable = n => RUN_ID.test(n.id) && n.state !== 'queued' && !n.readonly;
const allOf = l => new Set(l.map(x => x[0]));
/** the page's view from the URL: &state= &kind= (a missing key = every chip on), &proj= (none = every project), &lane=, &window=;
 * ck = the folded check-ins shown (the page's own, never in the URL) */
export function runsViewOf(qs) {
  const set = (k, l) => { const v = qs.get(k); return v == null ? allOf(l) : new Set(v.split(',').filter(x => l.some(c => c[0] === x))); };
  return { state: set('state', RUNS_STATES), kind: set('kind', RUNS_KINDS), proj: new Set((qs.get('proj') ?? '').split(',').filter(Boolean)), lane: qs.get('lane') ?? '',
    window: RUNS_WINDOWS.some(w => w[0] === qs.get('window')) ? qs.get('window') : '2h', ck: false };
}
const full = (x, l) => x.size === l.length && l.every(c => x.has(c[0]));
/** the view as URL params ('&state=running,queued...'): only what differs from the default, so a plain Runs link stays plain */
export function runsViewQs(v) {
  const p = [];
  if (!full(v.state, RUNS_STATES)) p.push(['state', [...v.state].join(',')]);
  if (!full(v.kind, RUNS_KINDS)) p.push(['kind', [...v.kind].join(',')]);
  if (v.proj.size) p.push(['proj', [...v.proj].join(',')]);
  if (v.lane) p.push(['lane', v.lane]);
  if (v.window !== '2h') p.push(['window', v.window]);
  return p.map(([k, x]) => `&${k}=${encodeURIComponent(x)}`).join('');
}
/** the roots the view shows (children travel with their root) */
export const runsFilter = (roots, v) => roots.filter(n => runShowsOf(n).some(s => v.state.has(s)) &&v.kind.has(runKindOf(n)) && (!v.proj.size || v.proj.has(n.project))
  && (!v.lane || String(n.lane ?? '').toLowerCase().includes(v.lane.toLowerCase())));
const queueNode = q => ({ id: q.id, dwarf: q.dwarf ?? null, agent: q.agent ?? null, priority: q.priority ?? null, kind: q.kind, role: q.role, state: 'queued', lane: q.lane, stage: q.stage, executor: q.executor, model: q.model, effort: q.effort, queued: q.queued, project: q.project, children: [] });

// ---------- the cells of a row and of the document ----------
// A-05c: one shape, one meaning - "on track" is a word on a neutral chip, never the done check; testing reads as work in progress
// a run waiting on its foreground subagents is working, not stalled: delegating is a live colour; the words are the pace's label
const PACE = { stalled: 'bad', slow: 'warn', testing: 'running', delegating: 'running', 'on track': 'idle' };
const paceChip = n => paceOf(n) ? chip(PACE[paceOf(n)] ?? 'idle', n.progress.pace.label) : '';
// the run's own subagents (its children also hold helper runs, which are runs of their own)
const subsOf = n => (n.children || []).filter(k => k.kind === 'subagent');
const SUB = { running: 'running', finished: 'ok', ended: 'idle' };
/** an ended run's outcome chip: lost by its state, else its end outcome. A run stopped from outside (its kill, Norn's own stop: n.stop.says,
 *  server.mjs stopSaid) reads "stopped" and its line says what is meant by the stop, as its lane's line does - never a bare "killed",
 *  which the owner read as work discarded (lane-state S5, RM-a-134). A paused run the sweep recorded lost (n.stop.ev pause) reads
 *  "paused": it waits for its resume, as its lane does (S7, Q-b-127 a) */
const OUTCOME = { done: ['done', 'done'], handoff: ['handoff', 'hand-off'], stopped: ['stopped', 'stopped'], paused: ['parked', 'paused'], 'no-result': ['no-result', 'no result'], crash: ['bad', 'crash'], limit: ['bad', 'limit'], auth: ['bad', 'auth'] };
const outcomeOf = n => n.stop?.ev === 'pause' ? OUTCOME.paused : n.stop?.says || n.state === 'killed' ? OUTCOME.stopped : n.state === 'lost' ? ['lost', 'lost'] : OUTCOME[n.outcome] ?? ['idle', n.outcome ?? n.state ?? 'ended'];
const stateChip = n => { const s = runStateOf(n); return s === 'running' ? chip('running', 'running') : s === 'queued' ? chip('idle', 'queued') : chip(...outcomeOf(n)); };
// the row's state cell: the primary chip, then "need a look" beneath it (its reasons on hover; the drawer's Summary says each in full)
const lookChip = n => lookOf(n).length ? `<span class="chip warn rlook" title="${esc(`needs a look: ${lookOf(n).join(', ')}`)}">need a look</span>` : '';
// the minutes a run ran and its budget, in words: "1 h 40 / 1 h 30". A run's age is its own (lane-state S4a, PLAN 2.3 rule 6): its own
// start to now, or to its end - never the pace's count, which sums the sessions its chain resumed (the hover says the hand-offs)
const ranMin = (n, now) => runTimes(n, now).ran_min;
const rtime = (n, now) => { const b = n.progress?.pace?.budget_min; return `<span class="rtime">${fmtMin(ranMin(n, now))}${fin(b) ? ` / ${fmtMin(b)}` : ''}</span>`; };
const budgetOf = n => { const b = n.progress?.pace?.budget_min; return fin(b) && b > 0 ? b : null; };
// the hover text: state, time against the budget, hand-offs, the run's status line ("running (slow) - 1 h 40 of 1 h 30 - 1 hand-off - ...")
const ageTip = (n, now) => { const p = n.progress?.pace, s = runStateOf(n), h = p?.handoffs;
  return [s === 'running' && paceOf(n) ? `running (${p.label})` : s === 'running' ? 'running' : outcomeOf(n)[1], `${fmtMin(ranMin(n, now))} of ${fmtMin(budgetOf(n))}`,
    h > 0 ? `${h} hand-off${h === 1 ? '' : 's'}` : null, n.progress?.line].filter(Boolean).join(' - '); };
/** time against the budget as one bar (widgets ageBar) on the shared axis's scale (top); '' with no budget */
const timeBar = (n, now, top = null, cls = '') => budgetOf(n) ? ageBar({ ran: ranMin(n, now), budget: budgetOf(n), top, tip: ageTip(n, now), cls }) : '';
/** the checklist as at most 5 segments + its count: a live run's "n of m"; an ended run's line (progress.mjs runProgress: "4 of 5 · 1 not
 * done", "stopped at 2 of 5"), "not done" in the warn tone, "not stated" muted. '' with no declared checklist */
function count(n) {
  const g = n.progress;
  if (!fin(g?.total) || !g.total) return '';
  const k = Math.min(5, g.total), done = Math.round(k * g.done / g.total), live = runStateOf(n) === 'running';
  const words = live || !g.line ? esc(`${g.done} of ${g.total}`) : g.line.split(' · ').map(w => / not done$/.test(w) ? `<span class="warn">${esc(w)}</span>` : / not stated$/.test(w) ? `<span class="mute">${esc(w)}</span>` : esc(w)).join(' · ');
  return `<span class="ritems small"><span class="segs" aria-hidden="true">${Array.from({ length: k }, (_, i) => `<i${i < done ? ' class="on"' : ''}></i>`).join('')}</span>${words}</span>`;
}
/** the row's checklist: a live worker with no declared checklist says so; an ended run leads with its Done check (run-closure S2) */
function items(n) {
  const s = runStateOf(n);
  if (s === 'running') return count(n) || (runKindOf(n) === 'worker' ? '<span class="ritems small mute">no checklist</span>' : '');
  return s === 'queued' ? '' : `${n.dod_ready || n.dod ? dodChips(n.dod_ready, n.dod) : ''}${count(n)}`;
}
// why it ended, in words: what a stop from outside means ("stopped: paused until RUN-7 ends - the audit goes first"; with no intent on
// its record "(no intent recorded)"), a pause in its lane's words (they name who), a lost heartbeat, else its own why; then who (the
// launcher is the default: not named). A hand-off and what came next follow
const stopWords = s => !s ? '' : s.ev === 'pause' ? s.says : s.ev === 'lost' && !s.says ? `lost: ${s.why ?? 'no heartbeat'}` : [s.says ?? s.why, s.by && s.by !== 'launcher' ? `by ${s.by}` : null].filter(Boolean).join(' · ');
const whyEnded = (n, px) => [stopWords(n.stop) && `<span>${proseLine(stopWords(n.stop), px)}</span>`, n.handoff ? hoChip(n.handoff, n.id) : ''].filter(Boolean).join(' ');
// run-closure S4: an ended worker's closure line (closure.mjs): why it ended · who reviewed it (or "waits for review") · what followed. The ids alone read as
// what the run reviewed: "reviewed RUN-2079" stood on RUN-2079. The launcher closes a routine end by Norn's own rule (checkins.mjs handleRoutineEnds)
const REVIEWER = { launcher: "Norn's rule", controller: 'the controller', checkin: 'a check-in' };
function reviewWords({ id, closure: { state, reviewed: { kind, by, refs }, followed } }) {
  if (kind === 'none') return state === 'waits-for-review' ? 'waits for review' : '';
  const names = refs.filter(x => ![id, by, followed.id].includes(x));   // what followed is named beside it
  return `reviewed${by ? ` by ${REVIEWER[by] ?? by}` : ''}${names.length ? ` (names ${names.join(', ')})` : ''}`;
}
const runBtn = (id, n) => `<button class="lnk" data-act="run-open" data-run="${esc(id)}" data-project="${esc(n.project)}" title="Open ${esc(id)}">${esc(id)}</button>`;
const followedHtml = (c, n) => { const w = c.followed.words, id = c.followed.id; if (!id || !RUN_ID.test(id) || !w.includes(id)) return esc(w); const [a, ...b] = w.split(id); return `${esc(a)}${runBtn(id, n)}${esc(b.join(id))}`; };
const closureLine = (n, px) => { const c = n.closure;
  return [stopWords(n.stop) && `<span>${proseLine(stopWords(n.stop), px)}</span>`, reviewWords(n) && `<span class="mute">${proseLine(reviewWords(n), px)}</span>`, c.followed.words && `<span class="mute">${followedHtml(c, n)}</span>`].filter(Boolean).join(' · ')
    + (n.handoff && c.followed.kind !== 'resumed' ? ` ${hoChip(n.handoff, n.id)}` : ''); };
// look C (Q-a-117): the branch's ahead / behind main, and the verdict - the mark and its words; a ready lane's run offers Archive lane
const aheadTd = n => `<td class="rahead" data-label="ahead / behind">${n.closure ? aheadCell(n.closure.branch) : ''}</td>`;
const workTd = n => `<td class="rwork small" data-label="work">${n.closure ? closureCell(n.closure) : ''}${n.closure && n.lane_acts?.includes('archive') ? ` <button class="lnk" data-act="run-lane-archive" data-project="${esc(n.project)}" data-lane="${esc(n.lane)}" title="Archive lane ${esc(n.lane)}: it moves to Archived on the Lanes page (asks first; Undo on the bar that follows)">Archive lane</button>` : ''}</td>`;
// a live run's one line: why slow or stalled, else what it does now (a delegating run's line says it waits on its subagents)
const nowLine = n => { const g = n.progress, s = paceOf(n), why = (s === 'slow' || s === 'stalled') && (g?.slow?.line ?? g?.pace?.words);
  return why ? `<div class="rline small ${PACE[s]}">${esc(why)}</div>` : g?.line ? `<div class="rline small">${esc(g.line)}</div>` : ''; };
// the usage alarms' chips, and one for the run's findings: a finding that holds its branch, a call the scope hook refused (lib/pagechips.mjs).
// The drawer's Summary lists them
const foundOf = (n, d) => (d.chips || []).filter(c => c.run === n.id);
const warnChips = (n, d) => `${(n.guard || []).map(g => `<span class="guard-chip" title="${esc(`${g.id}: ${g.why}`)}">${chip(g.state === 'ruled' ? 'idle' : g.cls === 'runaway' ? 'bad' : 'warn', `${g.cls}${g.action ? ': ' + g.action : ''}`)}</span>`).join('')}${findingsChip(foundOf(n, d))}`;
const foundList = (n, d, px) => { const xs = foundOf(n, d); return xs.length ? `<section class="rd-sec" id="run-findings"><h3>Findings</h3><ul class="small rd-found">${xs.map(c => `<li>${c.severity === 'high' ? chip('bad', 'holds its merge') + ' ' : ''}${proseLine(c.why, px)}</li>`).join('')}</ul></section>` : ''; };
// the row's run cell is the id; the agent cell names who runs it (the dwarf, else the kind word) and its agent file
const agentCell = n => `<td class="ragent" data-label="agent">${runKindOf(n) === 'helper' ? '<span class="small mute">helper</span>' : runWho(n.dwarf, n.kind_word)}${n.agent ? `<div class="small mono">${esc(n.agent)}</div>` : ''}</td>`;
const who = n => `<span class="id">${esc(n.id)}</span>${runKindOf(n) === 'helper' ? ' <span class="small mute">helper</span>' : runWho(n.dwarf, n.kind_word)}`;
const kids = n => subsOf(n).length ? `<span class="small mute">${plural(subsOf(n).length, 'subagent')}</span>` : '';

// ---------- the table ----------
// the counts of what the run did (lib/agents.mjs acts: a Claude transcript's tool calls, words written, git commits); none read = a dash
// a count is one tap to the drawer's Feed with that kind alone (runs-acts.mjs run-feed)
const actCell = (n, k) => `<td class="rnum mono" data-label="${k}">${fin(n.acts?.[k]) ? (feedable(n) ? `<button class="lnk rfeed" data-act="run-feed" data-run="${esc(n.id)}" data-project="${esc(n.project)}" data-kind="${k}" title="${esc(`Open the ${k} of ${n.id}`)}">${int(n.acts[k])}</button>` : int(n.acts[k])) : dash}</td>`;
// the priority: a queued run's select (Plan's Up next: re-queue at another), else the run's priority chip (none = the default P2, faded)
function prioCell(n, d) {
  const { part, u } = planOf(n, d);
  return `<td class="rprio" data-label="priority">${u ? prioSelect(n.project ?? part.project, n.id, u.priority, part.priorities) || prioChip({ priority: { p: u.priority ?? 'P2', dflt: !u.priority } }) : prioChip({ priority: { p: n.priority ?? 'P2', dflt: !n.priority } })}</td>`;
}
// age: a run with a budget = its bar on the column's shared axis + the short "1h40 / 1h30" (a phone has no hover), else its run time;
// an ended run's how long ago it ended; a queued run's wait
function ageCell(n, ctx) {
  const now = ctx.now, s = runStateOf(n), t = runTimes(n, now), b = budgetOf(n);
  const ran = b && fin(ranMin(n, now)) ? `<div class="rage-bar"><span class="atrack">${timeBar(n, now, ctx.ageTop)}</span><span class="rtime short mute">${fmtShort(ranMin(n, now))} / ${fmtShort(b)}</span></div>` : rtime(n, now);
  const v = s === 'queued' ? (fin(t.queued_min) ? `waited ${fmtMin(t.queued_min)}` : dash) : `${ran}${s !== 'running' && fin(t.ended_min) ? `<div class="small mute">ended ${fmtMin(t.ended_min)} ago</div>` : ''}`;
  return `<td class="rage" data-label="age">${v}</td>`;
}
// pace: a live run's pace chip, time bar, checklist and why slow (or what it does now); an ended run's Done check, its stated checklist and why it ended;
// a queued run's estimate, start, hold-ups and the priority control (Plan's Up next, now here and on Lanes)
function paceCell(n, d, px) {
  const s = runStateOf(n);
  if (s === 'queued') return `<td class="rpace" data-label="pace">${queuedCell(n, d)}</td>`;
  if (s === 'running') return `<td class="rpace" data-label="pace"><div class="rtimes small">${paceChip(n)}${items(n)}</div>${n.handoff ? `<div class="rline small rho">${hoChip(n.handoff, n.id)}</div>` : ''}${nowLine(n)}${speedLine(n.speed)}</td>`;
  const line = n.closure ? closureLine(n, px) : whyEnded(n, px);
  return `<td class="rpace" data-label="pace"><div class="rtimes small">${items(n)}</div>${line ? `<div class="rline small">${line}</div>` : ''}</td>`;
}
// ui-pass S5: the visible cue that a row opens its run's feed - the drawer straight on Feed (a queued run has none yet)
const feedCue = n => (feedable(n) ? ` <button class="lnk rcue" data-act="run-feed" data-run="${esc(n.id)}" data-project="${esc(n.project)}" data-kind="tools" title="Open ${esc(n.id)}'s live feed">Feed ›</button>` : '');
function row(n, d, ctx, sel) {
  const s = runStateOf(n), band = s === 'running' ? 'live' : s === 'queued' ? 'queued' : 'ended';
  const at = feedable(n) ? ` data-act="run-open" data-run="${esc(n.id)}" data-project="${esc(n.project)}" tabindex="0" title="Open ${esc(n.id)}"` : '';
  return `<tr class="rrow ${band}${sel ? ' sel' : ''}" id="node-${esc(n.id)}"${at}${sel ? ' aria-current="true"' : ''}>
    <td class="rstate" data-label="state">${stateChip(n)}${lookChip(n)}</td>
    <td class="rwho" data-label="run">${projTag(ctx, n.project)}<span class="id">${esc(n.id)}</span>${feedCue(n)} ${homeChip(n)}${warnChips(n, d)}${kids(n) ? `<div>${kids(n)}</div>` : ''}</td>
    ${agentCell(n)}${prioCell(n, d)}<td class="rlane" data-label="lane">${laneCard(n.lane_card, runLane(n), n.progress)}</td>${aheadTd(n)}${workTd(n)}
    <td class="rmodel small" data-label="model">${exChip(n.executor, n.model, n.effort)}</td>
    ${ageCell(n, ctx)}${actCell(n, 'tools')}${actCell(n, 'words')}${actCell(n, 'commits')}${paceCell(n, d, pageProse(ctx, n.project))}</tr><!--/row-->`;
}
// a queued run's Up next entry in Plan (its project's part)
function planOf(n, d) {
  if (runStateOf(n) !== 'queued') return {};
  const part = (d.plan?.parts || []).find(p => p.project === n.project) ?? (d.plan?.parts || [])[0];
  return { part, u: (part?.upnext || []).find(x => x.id === n.id) };
}
// a queued row's pace cell: what it waits for (Plan's holds, in words), its estimate and start
function queuedCell(n, d) {
  const { u } = planOf(n, d);
  const holds = (u?.holds || []).map((h, i) => (u.holdAt?.[i] ? `not before ${fmtTime(u.holdAt[i])}` : h));
  const start = u?.start ? (u.start.at && u.start.word !== 'now' ? `start ~${fmtTime(u.start.at)}` : `start ${u.start.word}`) : '';
  return `<div class="rtimes small">${u?.estimate?.word ? `<span>${esc(u.estimate.word)}</span>` : ''}${start && !holds.includes(u.start.word) ? `<span>${esc(start)}</span>` : ''}</div>
    ${holds.length ? `<div class="rline small">${holds.map(esc).join(' · ')}</div>` : ''}`;
}
const COLS = ['state', 'run', 'agent', 'priority', 'lane · stage', 'ahead / behind', 'work', 'model', 'age', 'tools', 'words', 'commits', 'pace'];
// check-ins (ended, more than one) collapse to one row: how many, the last one, how they went; "show them" opens them in place
function checkinFold(cks, ctx) {
  const e = runTimes(cks[0], ctx.now).ended_min, bad = cks.filter(n => runStateOf(n) === 'failed').length;
  return `<tr class="rfoldrow"><td colspan="${COLS.length}"><button class="rfold small" data-act="runs-checkins" aria-expanded="false">${cks.length} check-ins · last ${fmtMin(e)} ago · ${bad ? `${bad} failed` : 'all done'} · show them</button></td></tr>`;
}

// ---------- the run document: the drawer a row opens (&run=); Close or Esc drops the &run= ----------
const CLOSE = closeBtn('data-act="runs-close"');
/** the drawer's views, switched on its head (one section shows; Activity and Feed share the live section, CSS hides the other part) */
export const RUN_VIEWS = [['summary', 'Summary'], ['activity', 'Activity'], ['feed', 'Feed'], ['facts', 'Facts']];
/** the drawer's view (module state, never in the URL): run = the run it was chosen for (any other run opens on Feed: a &run= load,
 * another page's feed link), kind = the event kind the feed starts with, seq = a seed: a new one re-presses that kind (no reconnect) */
export const runView = { run: null, view: 'feed', kind: 'tools', seq: 0 };
export function openRunView(run, view, kind = 'tools') { Object.assign(runView, { run, view, kind, seq: runView.seq + 1 }); }
const viewOf = id => runView.run === id ? runView : { view: 'feed', kind: 'tools', seq: runView.seq };
const viewBar = v => `<div class="rd-views fchips" role="group" aria-label="View">${RUN_VIEWS.map(([k, t]) => `<button class="hf" data-act="run-view" data-view="${k}" aria-pressed="${k === v}">${t}</button>`).join('')}</div>`;
const viewSec = (k, on, html) => `<div class="rd-view" data-view="${k}"${on ? '' : ' hidden'}>${html}</div>`;
const FOLD = 3;   // the Summary's checklist: the first 3 items, the rest behind "n more"
// a skipped item (the worker stated "N. not done - <why>") shows its why
const itemLi = i => `<li class="it-${esc(i.state)}"><span class="small mute">${esc(i.state === 'done' ? 'done' : i.state === 'doing' ? 'now' : i.state === 'skipped' ? 'not done' : '')}</span> ${esc(i.title)}${i.state === 'skipped' && i.evidence ? ` <span class="small">- ${esc(i.evidence)}</span>` : ''}</li>`;
// run-closure S4: the closure's facts in the drawer's Result block (closure.mjs runClosure)
const ON_MAIN = { yes: 'on main', no: 'not on main', gone: 'on no branch', none: 'on main', unknown: 'not known' };
const ownWords = (o, now) => o.n == null ? ON_MAIN[o.on_main] ?? o.on_main : o.n === 0 ? 'none of its own'
  : `${plural(o.n, 'commit')}, ${ON_MAIN[o.on_main] ?? o.on_main}${o.took?.pr ? `, taken by PR #${o.took.pr}` : o.took?.sha ? `, taken by ${o.took.sha.slice(0, 8)}` : ''}${o.took?.at ? ` ${fmtTime(o.took.at, now)}` : ''}`;
const branchWords = b => `${b.name} · ${b.exists ? `+${b.ahead ?? '?'} / -${b.behind ?? '?'}` : 'gone'}${b.pr ? ` · PR #${b.pr.number} (${b.pr.state ?? 'state not read'})` : ''}`;
const wtWords = w => `${w.path} · ${!w.exists ? 'gone' : w.dirty == null ? 'not checked' : w.dirty ? plural(w.dirty, 'uncommitted file') : 'clean'}${w.live ? ` · used by ${w.live}` : ''}`;
// runs-size S2b: the row's closure is cut to what the closed row paints (work, reviewed, followed); own commits, branch, worktree and the
// check time come from the loaded details only (dc, runDoc) - while they load or failed to, S2a's line stands where they go
function closureKv(n, dc) {
  const c = n.closure, kv = (k, v) => v ? `<span class="mute">${k}</span><span>${v}</span>` : '';
  return kv('work', closureCell(c)) + kv('reviewed', esc(reviewWords(n) || 'not reviewed')) + kv('followed', followedHtml(c, n)) + (!dc ? '' : kv('own commits', esc(ownWords(dc.own)))
    + kv('branch', dc.branch ? `<span class="mono">${esc(branchWords(dc.branch))}</span>` : dc.detached ? 'none' : 'not recorded') + kv('worktree', dc.worktree ? `<span class="mono">${esc(wtWords(dc.worktree))}</span>` : 'none')
    + kv('checked', dc.checked_at?.stale ? esc(`checked ${fmtMin(dc.checked_at.age_ms / 60000)} ago`) : ''));
}
// runs-look S1 (DIR-a-112): each reason a run needs a look is one card - what was measured, compared with what, why it may be fine, the
// fixes and the owner's moves (progress.mjs alarmWords / paceLook; an ended run's closure here); a tool-spam card adds its breakdown, so
// the owner tells the work from a habit to fix without opening the transcript
const CLOSURE_LOOK = {
  dirty: { against: 'its worktree: a run that ends leaves its work committed', fine: 'scratch files (a log, a probe) are harmless; real work there is lost to its lane until it is committed',
    act: ['open the worktree and commit or drop the files', 'resume its lane: the next run commits them'] },
  lost: { against: 'its own commits against every branch', fine: 'a rebase or squash may have carried the work under new commits', act: ['find the commit (git reflog) and push a branch', 'drop it if it was a probe'] },
  'off-main': { against: 'main, and every PR, run and deliverable that could carry it', fine: 'the work may be dropped on purpose, or a probe', act: ['open a PR from its branch (norn merge-land)', 'archive the lane if the work is dropped'] } };
// the branch's name is a detail (dc): the card names the branch once the details are in
function closureLook(n, dc) {
  const c = n.closure, w = CLOSURE_LOOK[c?.state];
  if (!w || runStateOf(n) === 'running') return null;
  return { cls: LOOK_WORD[c.state], words: c.state === 'dirty' ? 'it ended with uncommitted work' : c.state === 'lost' ? 'its commits are on no branch' : 'its work is not on main',
    numbers: [c.words, dc?.branch ? `branch ${branchWords(dc.branch)}` : null].filter(Boolean).join(' · '), against: w.against, fine: w.fine, fixes: [], act: w.act };
}
const pctOf = x => (fin(x) ? `${Math.round(x * 100)} %` : dash);
const tab = (cap, rows) => rows.length ? `<table class="rd-tab small"><caption>${cap}</caption>${rows.map(r => `<tr>${r.join('')}</tr>`).join('')}</table>` : '';
const td = (v, cls = '') => `<td${cls ? ` class="${cls}"` : ''}>${v}</td>`;
/** a tool-spam alarm's breakdown (guard.mjs: the GRD's detail): by tool, the commands, the files read, the largest results */
const spamTables = d => !d ? '' : `<div class="rd-break">${tab('by tool', (d.classes || []).map(x => [td(esc(x.key)), td(esc(plural(x.calls, 'call'))), td(`~${mTok(x.tokens)}`), td(pctOf(x.share))]))}
  ${tab('commands', (d.commands || []).map(x => [td(esc(x.cmd), 'mono'), td(esc(plural(x.calls, 'call'))), td(`~${mTok(x.tokens)}`), td(pctOf(x.share))]))}
  ${tab('files read', (d.files || []).map(x => [td(esc(x.file), 'mono'), td(esc(`${plural(x.reads, 'read')} (${x.whole} whole)`)), td(`~${mTok(x.tokens)}`), td(pctOf(x.share))]))}
  ${tab('largest results', (d.largest || []).map(x => [td(esc(x.what ? `${x.tool}: ${x.what}` : x.tool), 'mono'), td(`call ${esc(x.at)}`), td(`~${mTok(x.tokens)}`)]))}</div>`;
const LOOK_TONE = { runaway: 'bad', stalled: 'bad', 'lost work': 'bad', 'work off main': 'bad' };
// the moves name the run itself (an alarm's mail move says --to <id>)
function lookCard(a, now, id, px) {
  const kv = (k, v) => v ? `<span class="mute">${k}</span><span>${v}</span>` : '', at = Date.parse(a.at ?? '');
  return `<div class="rd-alarm" role="alert">${chip(a.ruled ? 'idle' : LOOK_TONE[a.cls] ?? 'warn', a.cls)} <b>${esc(a.words)}</b>
    <div class="kv small rd-why">${kv('measured', proseLine(a.numbers ?? '', px))}${kv('compared with', proseLine(a.against ?? '', px))}${kv('may be fine', esc(a.fine ?? ''))}
    ${kv('fixes', (a.fixes || []).length ? `<ul class="rd-fixes">${a.fixes.map(x => `<li>${proseLine(x, px)}</li>`).join('')}</ul>` : '')}</div>
    ${a.cls === 'tool-spam' ? spamTables(a.detail) : ''}${Number.isFinite(at) ? `<div class="small mute">measured when raised, ${esc(fmtMin(Math.max(0, now - at) / 60000))} ago</div>` : ''}
    <div class="small">${a.ruled ? `${esc(a.ruled)}. ` : ''}You can: ${esc((a.act || []).map(x => x.split('<id>').join(id)).join(' / '))}</div></div><!--/look-->`;
}
// runs-size S2a (PLAN-S2 3.1): an ended run's drawer loads the run whole (GET /api/run; pages/runs-acts.mjs runLoad keeps ctx.runDet =
// { key: project|run, v }), as Lanes loads an opened row's details. v undefined = not asked: the drawer carries data-need and index.html's
// paint asks, so a row tap, a &run= URL, a reload, Back / Forward and a feed link all load it through one place; null = loading; { error }
// = failed, with Retry; else the answer. A running or queued run's row is whole (the live part repaints it): it asks nothing
const detOf = (ctx, project, id) => (ctx.runDet?.key === `${project}|${id}` ? ctx.runDet.v : undefined);
const asksDet = n => feedable(n) && !['running', 'queued'].includes(runStateOf(n));
// the row's keys come fresh with each history part; the details fill the rest (speed, saved, the Facts keys). The row's children are cut to
// { id, kind, state }: the details' carry each subagent's type, description and last line (Facts). The closure's loaded facts: runDoc's dc
const withDet = (row, full) => ({ ...full, ...row, children: full.children });
const unreadLine = (n, dv) => (dv === undefined || dv === null ? '<p class="small mute rd-loading">loading its details ...</p>' : dv.error ? `<p class="small">${unreadWords(dv.error, n.id, n.project)}</p>` : '');
const unreadWords = (e, id, project) => `${chip('bad', 'not loaded')} <span class="small">${esc(e)}</span> <button class="lnk" data-act="run-detail" data-run="${esc(id)}" data-project="${esc(project)}">Retry</button>`;
function runDoc(n, d, ctx) {
  const v = viewOf(n.id), sec = v.view === 'activity' || v.view === 'feed' ? 'live' : v.view, now = ctx.now, s = runStateOf(n), live = s === 'running', g = n.progress, p = g?.pace, at = `data-project="${esc(n.project)}" data-run="${esc(n.id)}"`, px = pageProse(ctx, n.project);
  const asks = asksDet(n), dv = asks ? detOf(ctx, n.project, n.id) : null, unread = asks ? unreadLine(n, dv) : '', need = asks && dv === undefined;
  const dc = asks ? dv?.run?.closure ?? null : n.closure;   // the closure's loaded facts: a run that asks nothing has its row whole
  const follow = n.handoff?.run && n.handoff.run !== n.id ? `<button data-act="run-open" data-run="${esc(n.handoff.run)}">Follow ${esc(n.handoff.run)}</button>` : '';
  const acts = [live ? (n.pause ? pauseAct(n.pause, n.project, n.id) : `<button class="ghost" data-act="run-pause" ${at} title="Ask ${esc(n.id)} to stop at a clean point and hand off">Pause</button>`) : '',
    live && RUN_ID.test(n.id) ? `<button class="danger" data-act="stop" ${at} title="Stop ${esc(n.id)} now (asks what is meant by it)">Stop</button>` : '',
    !live && n.pause ? pauseAct(n.pause, n.project, n.id) : '', follow,
    `<button class="ghost" data-act="run-link" data-run="${esc(n.id)}">Copy link</button>`].filter(Boolean).join('');
  const head = `<header class="rd-head"><div class="rd-title"><h2>${projTag(ctx, n.project)}${who(n)}</h2>${stateChip(n)}${live ? paceChip(n) : ''}${homeChip(n)}${n.dod_ready || n.dod ? dodChips(n.dod_ready, n.dod) : ''}${critiqueChip(n.critique)}${warnChips(n, d)}<span class="spacer"></span>${CLOSE}</div>
    ${viewBar(v.view)}<div class="small rd-sub">${laneCard(n.lane_card, runLane(n), n.progress)} ·${exChip(n.executor, n.model, n.effort)}${n.agent ? ` · <span class="mono">${esc(n.agent)}</span>` : ''}</div><div class="rd-acts">${acts}</div></header>`;
  const alarms = [live ? g?.look : null, ...(g?.alarms || []), closureLook(n, dc)].filter(Boolean).map(a => lookCard(a, now, n.id, px)).join('');
  // C's session beads: one per session of the stage, the hand-offs between them; the last one is this session
  const beads = fin(p?.sessions) && p.sessions > 0 ? `<span class="beads" role="img" aria-label="${esc(`session ${p.sessions}${p.handoffs ? `, ${p.handoffs} hand-off${p.handoffs === 1 ? '' : 's'}` : ''}`)}">${Array.from({ length: Math.min(8, p.sessions) }, (_, i) => `<i${i === Math.min(8, p.sessions) - 1 ? ' class="now"' : ''}></i>`).join('')}</span><span class="small mute">session ${p.sessions}</span>` : '';
  // its subagents, counted, and the way into their feeds: the drawer's Feed view, whose subagent bar switches the stream (runs-feed.mjs)
  const subs = subsOf(n), subLine = subs.length ? `<p class="small">${esc(`${plural(subs.length, 'subagent')}, ${subs.filter(k => k.state === 'running').length} running`)}${feedable(n) ? ` <button class="lnk rcue" data-act="run-feed" ${at} data-kind="tools" title="Watch what ${esc(n.id)}'s subagents do">Subagent feeds ›</button>` : ''}</p>` : '';
  const paceBand = live && p ? `<section class="rd-sec rd-pace"><div class="rd-tline">${timeBar(n, now, null, 'wide')}${rtime(n, now)}</div>
    ${p.words ? `<p class="small">${esc(p.words)}</p>` : ''}${g.slow?.line ? `<p class="small ${PACE[paceOf(n)] ?? ''}">${esc(g.slow.line)}</p>` : ''}${subLine}${beads ? `<div class="rd-beads">${beads}</div>` : ''}</section>` : '';
  // readable-text S4: the run's own summary line and its why, each a block as wide as the drawer (a 565-character why in a grid cell read
  // as a column of words), clamped to 3 lines and "more" on the phone as on the Inbox
  const text = (k, t) => t ? `<div class="rd-text"><span class="mute">${k}</span>${renderProse(t, { ...px, clamp: true, key: `${n.project}:${n.id}:${k}` })}</div><!--/text-->` : '';
  const said = text('summary', n.summary) + text('why', n.stop && stopWords(n.stop));
  const result = !live ? `<section class="rd-sec" id="run-result"><h3>Result</h3>${said ? `<div class="rd-said small">${said}</div>` : ''}<div class="kv small">
    <span class="mute">outcome</span><span>${stateChip(n)}${n.outcome && outcomeOf(n)[1] !== (OUTCOME[n.outcome]?.[1] ?? n.outcome) ? ` <span class="mono">${esc(n.outcome)}</span>` : ''}</span>
    <span class="mute">ran</span><span>${rtime(n, now)}${fin(runTimes(n, now).ended_min) ? ` · ended ${fmtMin(runTimes(n, now).ended_min)} ago` : ''}</span>
    ${n.saved ? `<span class="mute">saved</span><span class="rd-saved">${esc(n.saved)}</span>` : ''}
    ${g?.total ? `<span class="mute">items</span><span>${count(n)}</span>` : ''}${n.dod_ready || n.dod ? `<span class="mute">tests</span><span>${dodChips(n.dod_ready, n.dod)}</span>` : ''}
    ${n.handoff ? `<span class="mute">next</span><span>${hoChip(n.handoff, n.id)}</span>` : ''}${n.closure ? closureKv(n, dc) : ''}</div>${unread}</section>` : '';
  const list = (g?.items || []).length ? `<section class="rd-sec"><h3>Checklist <span class="small mute">${esc(`${g.done ?? 0} of ${g.total ?? g.items.length}`)}</span></h3>
    ${live && g.line ? `<p class="small rd-now"><b>Now</b> ${esc(g.line)}</p>` : ''}<ol class="rd-items">${g.items.slice(0, FOLD).map(itemLi).join('')}</ol>
    ${g.items.length > FOLD ? `<details class="rd-more"><summary class="small">${g.items.length - FOLD} more</summary><ol class="rd-items rd-rest" start="${FOLD + 1}">${g.items.slice(FOLD).map(itemLi).join('')}</ol></details>` : ''}
    ${n.commit ? `<p class="small mute">last commit <span class="mono">${esc(typeof n.commit === 'string' ? n.commit : `${n.commit.sha ?? ''} ${n.commit.subject ?? ''}`)}</span></p>` : ''}</section>` : '';
  const tok = n.tokens === '-' ? '-' : fin(n.tokens) ? `${int(n.tokens)}${n.tokens_src ? ` (${esc(n.tokens_src)})` : ''}` : String(n.executor ?? '').startsWith('codex') ? 'at end' : '-';
  const facts = [['context', fin(n.ctx) ? ctxMeter(n) : null], ['tokens', tok], ['cache read', fin(n.cacheR) ? mTok(n.cacheR) : null],
    ['burn', fin(n.burn30) && n.burn30 > 0 ? `${mTok(n.burn30)} / 30 min` : null], ['speed', n.speed ? speedLine(n.speed) : null],
    ['helpers', n.helpers ? esc(`${n.helpers.n}${n.helpers.running ? ` (${n.helpers.running} running)` : ''}, ${int(n.helpers.tokens)} tok`) : null],
    ['subagents', subs.length ? `<ul class="rd-kids">${subs.map(k => `<li><b>${esc(k.agentType ?? 'subagent')}</b> <span class="mute">${esc(k.description ?? '')}</span> ${chip(SUB[k.state] ?? 'idle', k.state)} <span class="mute">${esc(fmtTime(k.last, now))}</span></li>`).join('')}</ul>` : null],
    ['refused', (n.refused || []).length ? n.refused.map(x => `<div>${chip('refused', `refused: ${x.words}`)} <span class="mute">${esc(fmtTime(x.ts, now))} - ${proseLine(x.why ?? '', px)}</span></div>`).join('') : null]]
    .filter(([, v]) => v != null).map(([k, v]) => `<span class="mute">${k}</span><span>${v}</span>`).join('');
  const feed = feedable(n) ? `<section id="run-feed-slot" ${at} data-kind="${esc(v.kind)}" data-seed="${v.seq}"></section>` : '<p class="small mute">No live feed for this run.</p>';
  return `<article class="rdoc drawer" id="run-doc" data-run="${esc(n.id)}" data-project="${esc(n.project ?? '')}" data-view="${v.view}" aria-label="${esc(n.id)}"${need ? ' data-need="1"' : ''}>${head}
    ${viewSec('summary', sec === 'summary', `${alarms ? `<section class="rd-sec rd-alarms"><h3>Needs a look</h3>${alarms}</section>` : ''}${foundList(n, d, px)}${paceBand}${result}${list}`)}
    ${viewSec('live', sec === 'live', feed)}${viewSec('facts', sec === 'facts', `<section class="rd-sec"><h3>Facts</h3>${unread}<div class="kv small rd-facts">${facts}</div></section>`)}</article>`;
}
// a run the URL names that the tree does not hold (it ended before the window, or the ended runs are still loading): asked of GET /api/run
// in its project, and drawn from that answer alone once it lands (runs). The server's 404 words name no such run
function missingDoc(id, ctx) {
  const pj = ctx.project && ctx.project !== 'all' && RUN_ID.test(id) ? ctx.project : null, dv = pj ? detOf(ctx, pj, id) : undefined;
  const said = !pj ? `Pick ${esc(id)}'s project to open it.` : dv === undefined || dv === null ? `Loading ${esc(id)} ...` : dv.error === `No run ${id}` ? `No run ${esc(id)} in ${esc(pj)}.` : unreadWords(dv.error, id, pj);
  return `<article class="rdoc drawer" id="run-doc" data-run="${esc(id)}" data-project="${esc(ctx.project ?? '')}" data-view="feed" aria-label="${esc(id)}"${pj && dv === undefined ? ' data-need="1"' : ''}><header class="rd-head"><div class="rd-title"><h2><span class="id">${esc(id)}</span></h2><span class="spacer"></span>${CLOSE}</div></header>
  <p class="mute">${said}</p>
  ${pj ? `<section id="run-feed-slot" data-project="${esc(pj)}" data-run="${esc(id)}" data-kind="${esc(viewOf(id).kind)}" data-seed="${viewOf(id).seq}"></section>` : ''}</article>`;
}
// the drawer's run: its row merged with its loaded details (an ended run), or the details alone (a run the window does not hold); placed
// puts the answer's dwarf back as runs() does the rows'
function drawerRun(pick, all, ctx, placed) {
  const row = all.find(n => n.id === pick), dv = detOf(ctx, row?.project ?? ctx.project, pick), full = dv?.run ? placed(dv.dwarves)(dv.run) : null;
  return row && full && asksDet(row) ? withDet(row, full) : row ?? full;
}

export function runs(d, ctx) {
  const v = ctx.runsView ?? runsViewOf(new URLSearchParams());
  // runs-size S1: each part names a node's dwarf by id and its dwarves once (the live part's dwarves, the history part's ended_dwarves);
  // the dwarves are put back in place once, before anything is drawn (as Lanes' rowOf)
  const placed = m => { const on = n => ({ ...n, dwarf: n.dwarf ? m?.[n.dwarf] ?? null : null, ...(n.children ? { children: n.children.map(on) } : {}) }); return on; };
  // runs-size S2c: each part says a lane's card once (lane_cards by project and lane; the history part's as ended_lane_cards). A row on a
  // lane gets it back with its own stage, as cardOf made it: the rows the server carded (not a check-in, a look row or another home's)
  // A row's own lane_card is no answer's shape: dropped. No key on a row without one, so an opened look row keeps GET /api/run's (withDet)
  const carded = cs => ({ lane_card: _, ...n }) => { const c = n.lane && n.kind !== 'checkin' && !n.look && !n.readonly ? cs?.[n.project]?.[n.lane] : null;
    return c ? { ...n, lane_card: { ...c, stage: n.progress ? [n.stage, n.id].filter(Boolean).join(' · ') : null } } : n; };
  // the live part (running + queue) and the history part (the ended runs in the window) may both name a run: history wins
  const seen = new Map(); for (const n of [...(d.tree || []).map(placed(d.dwarves)).map(carded(d.lane_cards)), ...(d.ended || []).map(placed(d.ended_dwarves)).map(carded(d.ended_lane_cards))]) seen.set(`${n.project}|${n.id}`, n);
  const all = [...seen.values(), ...(d.queue || []).map(placed(d.dwarves)).map(queueNode)], win = endedIn(d.window ?? v.window);
  const shown = runsOrder(runsFilter(all, v)), loading = !!d.parts_loading, pick = ctx.run ?? null, picked = pick ? drawerRun(pick, all, ctx, placed) : null;
  const cks = shown.filter(n => runKindOf(n) === 'checkin' && !['running', 'queued'].includes(runStateOf(n))), fold = cks.length > 1 && !v.ck;
  // the age column's one shared axis: 0 .. the widest track (2x the largest budget shown); every bar is drawn on its scale
  const ageTop = Math.max(0, ...shown.map(n => 2 * (budgetOf(n) ?? 0))) || null, rctx = { ...ctx, ageTop };
  const rows = shown.map(n => (fold && cks.includes(n) ? (n === cks[0] ? checkinFold(cks, rctx) : '') : row(n, d, rctx, n.id === pick))).join('');
  // the one filter row: the state chips (with their counts: a run counts under each status it carries), the kinds, the window, the
  // projects (when the tree spans more than one), the lane box
  const chips = (group, l, of) => filterChips(group, l.map(([k, t]) => ({ act: 'runs-show', data: { group, show: k }, text: t, n: all.filter(n => [of(n)].flat().includes(k)).length, on: v[group].has(k) })));
  const projs = [...new Set(all.map(n => n.project).filter(Boolean))].sort();
  const help = `<details class="lhelp"><summary aria-label="About this table">?</summary><div class="small">Live runs first (stalled, then slow, then on track), then the queue in fill order${projs.length > 1 ? ', project by project' : ''}, then the runs that ${esc(win)}. A row opens the run on its summary (Activity, Feed and Facts on the drawer's head). Tools / words / commits count the run's tool calls, the words it wrote and its git commits (Claude and Antigravity runs); a count opens the feed of that kind.${d.counts ? `<p id="runs-counts">${esc(d.counts.scope)}: ${esc(d.counts.text)}</p>` : ''}</div></details>`;
  const bar = `<div class="filters runs-filters">${chips('state', RUNS_STATES, runShowsOf)}${chips('kind', RUNS_KINDS, runKindOf)}
    ${filterChips('window', RUNS_WINDOWS.map(([k, t]) => ({ act: 'runs-window', data: { window: k }, text: t, on: k === v.window, title: `the runs that ${endedIn(k)}` })))}
    ${projs.length > 1 ? chips('proj', projs.map(p => [p, p]), n => n.project) : ''}<input type="search" data-runs-lane aria-label="Filter by lane" placeholder="lane" value="${esc(v.lane)}">${help}</div>`;
  const msg = t => `<tr class="rnone"><td colspan="${COLS.length}" class="small mute">${esc(t)}</td></tr>`;
  const empty = shown.length || (loading && !d.ended) ? '' : msg(all.length ? 'No runs under these filters.' : `No run is running or queued, and none ${win}.`);
  const more = Math.max(0, ...all.map(n => n.look_more ?? 0)), lookMore = more ? msg(`${more} more ended runs need a look (older)`) : '';
  const wait = loading ? msg(d.ended ? 'refreshing the ended runs ...' : 'loading the ended runs ...') : '';
  // the shared axis: a second head row, the axis under the age head (the head names stay plain text)
  const ai = COLS.indexOf('age'), axis = ageTop ? `<tr class="raxis"><td colspan="${ai}"></td><td><div class="rage-bar"><span class="atrack">${ageAxis(ageTop)}</span></div></td><td colspan="${COLS.length - ai - 1}"></td></tr>` : '';
  const table = `<div class="tablecard runs-table"><table class="runtab" data-rows="runs"><thead><tr>${COLS.map(c => `<th>${esc(c)}</th>`).join('')}</tr>${axis}</thead><tbody>${rows}${lookMore}${empty}${wait}</tbody></table></div>`;
  const doc = picked ? runDoc(picked, d, ctx) : pick ? missingDoc(pick, ctx) : '';
  return `<div class="phead pagehead" id="runs-head"><h2 class="ptitle">Runs</h2></div>${laneUndoBar(ctx.laneUndo)}${bar}${table}${doc}`;
}
