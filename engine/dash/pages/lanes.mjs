// The Lanes page (stage LANES, SPEC 4.2: "the attention board"): one list grouped by what the owner must do. Each row: a state
// tile, name, the now line (lanestate.mjs's one answer, joined by the server as row.st and row.line), its facts as the row says them
// (row.said: the work mark and words, the progress line, the PR track, the run before and the other fact lines - S2b: no cell reads
// a second source), a running run's pace, the run strip (the retired Map's lane band as beads) and at most 3
// actions; the chevron (or Feed) opens the lane's story, brief and latest run's live feed in place (S.laneOpen keeps it open through a stream repaint). No timer:
// the elapsed bar is a CSS animation, rows redraw on stream events only. Waiting holds the queued lanes in fill order with the
// retired Plan page's Up next (priority control, estimate, start, hold-ups; /api/plan). Its Branches / Worktrees sub-views list
// every branch and worktree.
// readable-text S4 (RM-b-30): a lane's texts - the row's line, the story's rulings, the run's status line, its Findings - go through the one
// renderer (prose.mjs) with the lane's project's keys (pageProse); the story's id chips are its idChip.
import { closeBtn } from '../norn/assets.mjs';
import { esc, fin, dash, chip, exClass, exChip, projTag, homeChip, pendingChips, pauseAct, progDetail, backlogLine, runWho, int, plural, noCost, fmtTime, fmtMin, filterChips, factCell } from '../cells.mjs';
import { renderMarkdown } from '../docs.mjs';
import { renderProse, idChip, pageProse, proseLine } from '../prose.mjs';
import { SUB_CAP, subviewPage, subMore } from '../subviews.mjs';

// GAP-12: a running lane whose changed files overlap upstream work (a remote branch or an open PR; overlap.mjs) - one small chip each,
// a PR one links to the PR; the shared files are its tooltip
const overlapWords = o => `overlaps upstream: ${o.kind === 'pr' ? `PR #${o.number}` : o.ref} (${o.n} file${o.n === 1 ? '' : 's'})`;
const overlapChip = o => {
  const files = o.files || [], tip = esc([...(o.kind === 'pr' ? [`${o.ref}: ${o.title ?? ''}`] : []), ...files, ...(o.n > files.length ? [`+${o.n - files.length} more`] : [])].join('\n'));
  return o.kind === 'pr' && /^https:\/\//.test(o.url || '') ? `<a class="chip warn" href="${esc(o.url)}" target="_blank" rel="noopener" title="${tip}">${esc(overlapWords(o))}</a>`
    : `<span class="chip warn" title="${tip}">${esc(overlapWords(o))}</span>`; };
// owner 2026-11-18: two or more overlaps become ONE summary chip that opens (a native <details>) to the per-branch chips
const overlapChips = os => !(os || []).length ? '' : os.length === 1 ? `<div class="lane-overlap">${overlapChip(os[0])}</div>`
  : `<details class="lane-overlap"><summary class="chip warn" title="this lane's changed files overlap ${os.length === 1 ? 'another branch / PR' : `${os.length} other branches / PRs`}">overlaps ${os.length} upstream: ${plural(os.reduce((n, o) => n + (o.n || 0), 0), 'file')}</summary><div class="lane-overlap-list">${os.map(overlapChip).join(' ')}</div></details>`;
// NORN-UI-SYNC (S6b follow-up #2): a lane whose branch is predicted to conflict with another home's open branch (overlap.mjs: git
// merge-tree on the two tips) carries one "conflicts with <home>" chip per home in its row; the branches and files are its tooltip
export const conflictChips = cs => [...new Set((cs || []).map(c => c.home))].map(h => {
  const mine = cs.filter(c => c.home === h), tip = mine.flatMap(c => [`${c.ref}: ${c.n} file${c.n === 1 ? '' : 's'}`, ...(c.files || []).map(x => '  ' + x)]).join('\n');
  return ` <span class="chip bad lane-conflict" title="${esc(tip)}">conflicts with ${esc(h)}</span>`; }).join('');
// RM-a-50 S3: an open collision case of this home (the tick's collide.json, joined by the route as row.collide on both its lanes) is one
// chip naming the other lane, bad when it holds or refuses a run; its title is the case as the digest has it (the head of collide.mjs
// hitLines, the why, at most 8 files) and SloppaChoppa's pick as `norn collide` shows it. Past two cases one +N chip names the rest, so
// a lane in many cases keeps its head on one line
const colBad = c => c.verdict === 'hold' || c.verdict === 'refuse';
const colHead = c => `${c.col}: ${c.kind}${c.grade ? ` (${c.grade})` : ''}, ${c.verdict} - lane ${c.other}`;
const colTip = c => { const fl = (c.files || []).slice(0, 8), more = (c.files_n ?? fl.length) - fl.length;
  return [colHead(c), c.why, ...fl, ...(more > 0 ? [`+${more} more`] : []), ...(c.pick?.remedy ? [`SloppaChoppa: ${c.pick.remedy} (${c.pick.why})`] : [])].filter(Boolean).join('\n'); };
export const collideChips = cs => { const a = cs || [], shown = a.slice(0, 2), rest = a.slice(2);
  return [...shown.map(c => ` <span class="chip ${colBad(c) ? 'bad' : 'warn'} lane-collide" title="${esc(colTip(c))}">collides with ${esc(c.other)}</span>`),
    ...(rest.length ? [` <span class="chip ${rest.some(colBad) ? 'bad' : 'warn'} lane-collide-more" title="${esc(rest.map(colHead).join('\n'))}">+${rest.length}</span>`] : [])].join(''); };
// The board groups in page order (lanestate.mjs's group splits the rows: row.st.group). The group buttons are the filter,
// kept in S.laneShow and the URL as &show=; At another home (another home's lane whose work is not over there), Parked and
// Done, last 24 h (finished less than a day ago) start collapsed, Old and Archived are links with counts. Planned (lanes-planned S3) is the one group of roadmap items, not lanes.
export const LANE_SHOW = [['needs', 'Needs you'], ['running', 'Running'], ['stopped', 'Stopped'], ['waiting', 'Waiting'], ['planned', 'Planned'], ['land', 'To land'],
  ['away', 'At another home'], ['parked', 'Parked'], ['today', 'Done, last 24 h'], ['old', 'Old'], ['archived', 'Archived']];
export const LANE_SHOW_DEFAULT = ['needs', 'running', 'stopped', 'waiting', 'planned', 'land'];
const LINKS = ['old', 'archived'];
export const laneKey = (project, lane) => `${project}:${lane}`;
// RM-34: why the lane exists (purpose.mjs laneDriver): the objective, its sources as small links (RM / DIR / DEC / Q open the record,
// a brief or doc the Docs reader); no source = the finding as a chip. Shown in the open row, from its details (GET /api/lane).
const SRC_WORD = { brief: 'brief', doc: 'doc' };
export const laneSrcLink = s => s.doc ? `<button class="lnk lane-src" data-go="docs" data-goins="${esc(s.doc)}" title="${esc(`${s.id}: ${s.title}`)}">${esc(SRC_WORD[s.kind])}</button>`
  : `<a class="lane-src" data-rid="${esc(s.id)}" href="${esc(s.href)}" title="${esc(s.title)}">${esc(s.id)}</a>`;
export const laneWhy = d => !d ? '' : !d.sources.length ? `<div class="lane-why">${chip('warn', d.finding)}</div>`
  : `<details class="lane-why"><summary title="${esc(d.objective)}">${esc(d.objective)}</summary><ul class="small">${d.sources.map(s => `<li>${laneSrcLink(s)} ${esc(s.title)}</li>`).join('')}</ul></details>
    <div class="lane-srcs small">${d.sources.map(laneSrcLink).join(' ')}</div>`;
// lanes-planned S2 (owner, DIR-b-35: "take you to the roadmap tab exactly with that roadmap piece"): the row's head, closed or open, carries
// the lane's roadmap item as the id chip - its driver's first roadmap source (row.rm, resolved by rowOf), "+n" for the others (their ids and
// titles in its title); no item, no chip. A tap goes through index.html's ridGo (the one jump), keeping this lane as the page's place so Back returns to its row
const rmHead = l => { const rm = l.rm || [], more = rm.slice(1); if (!rm.length) return '';
  return ` <a class="rid r-rm lane-rm" data-rid="${esc(rm[0].id)}" data-project="${esc(l.project)}" data-lane="${esc(l.name)}" href="?project=${esc(encodeURIComponent(l.project))}&amp;tab=roadmap#rm-${esc(rm[0].id)}" title="${esc(rm[0].title)}">${esc(rm[0].id)}</a>${
    more.length ? `<span class="lane-rm-more small mute" title="${esc(more.map(s => `${s.id}: ${s.title}`).join('\n'))}">+${more.length}</span>` : ''}`; };
export const laneAge = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };

// ---------- the state shapes (DESIGN.md: play / check / arrows / stop / pause / ! / ring), drawn in currentColor ----------
const SHAPE = {
  running: '<path d="M5 3l8 5-8 5z"/>', done: '<path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2.2"/>',
  handoff: '<path d="M2 5.5h10M9 2.5l3 3-3 3M14 10.5H4M7 7.5l-3 3 3 3" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  stopped: '<rect x="3.5" y="3.5" width="9" height="9"/>', parked: '<rect x="3.5" y="3" width="3" height="10"/><rect x="9.5" y="3" width="3" height="10"/>',
  needs: '<rect x="6.75" y="2" width="2.5" height="8"/><rect x="6.75" y="11.5" width="2.5" height="2.5"/>',
  idle: '<circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="2"/>',
};
const shape = t => `<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">${SHAPE[t] ?? SHAPE.idle}</svg>`;
// run class (lib/map.mjs runWord) -> token; the tile's token comes from the board group (pace is never a shape)
const RUN_TOKEN = { running: 'running', done: 'done', handoff: 'handoff', stopped: 'stopped', lost: 'stopped', bad: 'stopped', 'no-result': 'stopped', idle: 'idle' };
const BOARD_TOKEN = { needs: 'needs', running: 'running', stopped: 'stopped', waiting: 'idle', land: 'done', away: 'idle', parked: 'parked', today: 'done', archived: 'idle' };
const tileToken = l => l.st.group === 'old' ? (l.st.state === 'finished' ? 'done' : 'stopped') : BOARD_TOKEN[l.st.group] ?? 'idle';
const groupWord = id => LANE_SHOW.find(g => g[0] === id)?.[1] ?? id;

// what the row says of its facts (lanes.mjs laneRows said: { key, tone, words, in_line, track }), by key; the delivery fact's track
const saidOf = (l, ...keys) => (l.said || []).filter(f => keys.includes(f.key));
const trackOf = l => saidOf(l, 'delivery')[0]?.track ?? null;
// progress and pace: the progress fact (what the run's notes state done of its brief, named with its run when it is not the subject's)
// and, of a running run, what it is doing, its pace as a word on a tint (never a shape) and the elapsed-vs-budget bar drawn by CSS
// from the run's start (its width grows from elapsed / budget to 100 % over the remaining minutes; static under QUIET / reduced
// motion). An ended or queued run has no pace and no line of its own: l.progress (runProgress) is a running run's only
// motion). A run waiting on its foreground subagents is delegating (a calm word, its label counts them; g.now is null then, so the
// line names no stale verb); one with live background subagents shows their count beside the pace, the open row after its line
const PACE = { 'on track': 'ok', testing: 'ok', delegating: 'ok', slow: 'warn', stalled: 'bad' };
const progLine = l => { const g = l.progress; return [saidOf(l, 'progress')[0]?.words, g?.now ? `${g.now.verb}${g.now.item ? ` item ${g.now.item}` : ''}` : ''].filter(Boolean).join(', '); };
const subsWord = g => g?.subagents?.live > 0 && g.pace?.state !== 'delegating' ? plural(g.subagents.live, 'subagent') : '';
function progress(l, now) {
  const g = l.progress, line = progLine(l), subs = subsWord(g), pace = g?.pace?.state ? `<span class="pace p-${PACE[g.pace.state] ?? 'idle'}" title="${esc(g.slow?.line ?? g.pace.words ?? '')}">${esc(g.pace.label)}</span>${subs ? ` <span class="mute">${esc(subs)}</span>` : ''}` : '';
  const el = l.run_state === 'running' && l.started ? Math.max(0, (now - Date.parse(l.started)) / 60000) : null, b = Number(l.budget_min) || 0;
  const bar = el != null && b ? `<span class="ebar" role="img" aria-label="${Math.round(el)} of ${b} min"><i style="--from:${Math.min(100, el / b * 100).toFixed(1)}%;--dur:${Math.max(0, Math.round((b - el) * 60))}s"></i></span>` : '';
  return !line && !pace && !bar ? '' : `<div class="lprog small">${pace}${line ? `<span class="pline">${esc(line)}</span>` : ''}${bar}</div>`;
}
// ---------- the run strip: up to 6 beads of the lane's run chain (lanes.mjs stripsOf: by stage, each stage oldest left), a bead joined
// to the one before it when it is that run's next session after a hand-off, "!" for an open question, helpers on the bead ----------
// what a run continues, in words: the session that handed off to it, or which round of its stage it is; '' = a fresh start
const linkWords = r => (r.link === 'handoff' ? `the next session of ${r.of}` : r.link === 'round' ? `round ${r.round} of ${r.of}` : '');
const ranWords = r => `${r.word}${r.min != null ? ` · ${r.min} min` : ''}`;
const joined = (r, i, rs) => r.link === 'handoff' && r.of === rs[i - 1]?.id;
const beadTip = r => `${r.id}${r.stage ? ` (${r.stage})` : ''}${r.dwarf || r.kind_word ? ` ${r.dwarf?.name ?? r.kind_word}` : ''}: ${ranWords(r).replace(' · ', ', ')}${linkWords(r) ? `, ${linkWords(r)}` : ''}${r.helpers ? `, ${r.helpers} helper${r.helpers === 1 ? '' : 's'}` : ''}`;
const moreRuns = l => { const n = (l.runs || []).length; return (l.runs_total ?? n) - n; };   // the lane's runs older than the ones the row holds
export function strip(l) {
  const rs = l.runs || [];
  if (!rs.length && !l.ask) return `<span class="lstrip none small mute">${l.home && l.runs_total ? `${plural(l.runs_total, 'run')} at home ${esc(l.home)}` : 'no runs'}</span>`;
  const more = moreRuns(l);
  return `<ol class="lstrip" aria-label="${esc(`Runs of ${l.name}, by stage, oldest first`)}">${more > 0 ? `<li class="bmore small mute" title="${more} more run${more === 1 ? '' : 's'} before these">+${more}</li>` : ''}${rs.map((r, i) =>
    `<li class="bd t-${RUN_TOKEN[r.cls] ?? 'idle'}${joined(r, i, rs) ? ' cont' : ''}" title="${esc(beadTip(r))}"><span class="sr">${esc(beadTip(r))}</span>${shape(RUN_TOKEN[r.cls] ?? 'idle')}${r.helpers ? `<b class="hc">${r.helpers}</b>` : ''}</li>`).join('')}${
    l.ask ? `<li class="bd t-needs ask" title="${esc(`${l.ask}: open question`)}"><span class="sr">${esc(`${l.ask}: open question`)}</span>${shape('needs')}</li>` : ''}</ol>`;
}
// ---------- the PR track: done -> PR -> merged (-> installed, only when the project's target is an install), with the PR number.
// d = the track of the state's delivery fact (lanestate.mjs: { step, pr, url, install }): the delivery of the state's own run, so a
// lane whose newer run is queued or running lights no pip of the stage before - that stage is the row's `before` line ----------
const MAIN_STEPS = [['done', 'done'], ['pr', 'PR'], ['merged', 'merged']], INSTALL_STEPS = [...MAIN_STEPS, ['installed', 'installed']];
// off the track (no pip fills): the word, muted, as a closed PR is shown. RM-b-69 S3: dropped; a merge reverted on main is off main
// again; superseded = other work carries it (the fact's words name it): neither given up nor merged by this delivery
const OFF_TRACK = { dropped: 'dropped: this work was given up - it will not land', superseded: 'superseded: other work carries it - this delivery itself will not merge',
  reverted: 'reverted: merged, then reverted on main - it is off main again' };
export function track(d) {
  if (!d) return '<span class="ltrack none"></span>';
  if (OFF_TRACK[d.step]) return `<span class="ltrack" role="img" aria-label="PR track: ${d.step}" title="${OFF_TRACK[d.step]}"><span class="small mute">${d.step}</span></span>`;
  const STEPS = d.install ? INSTALL_STEPS : MAIN_STEPS;   // a main-target lane ends at merged: no fourth pip that can never fill
  const k = STEPS.findIndex(s => s[0] === d.step), num = d.pr != null ? `#${d.pr}` : '';
  return `<span class="ltrack" role="img" aria-label="${esc(`PR track: ${STEPS[k][1]}${num ? ` (PR ${num})` : ''}`)}" title="${esc(`${STEPS.map(s => s[1]).join(' → ')}: ${STEPS[k][1]}`)}">${STEPS.map((s, i) => `<i class="${i <= k ? 'on' : ''}${i === k ? ' at' : ''}"></i>`).join('')}<span class="small">${
    d.url && num ? `<a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(num)}</a>` : esc(num || STEPS[k][1])}</span></span>`;
}
// ---------- the row's actions: at most 3, the first the way out of its group (in the accent where it answers the owner) ----------
/** the Undo bar after an Archive (S.laneUndo), on Lanes and on Runs (Archive lane on a run's row) alike */
export const laneUndoBar = undo => undo ? `<div class="banner lane-undo" id="lane-undo">Archived ${esc(undo.lane)}. <button data-act="lane-undo" data-project="${esc(undo.project)}" data-lane="${esc(undo.lane)}">Undo</button></div>` : '';
const btn = (act, l, word, cls = '', extra = '') => `<button${cls ? ` class="${cls}"` : ''} data-act="${act}" data-project="${esc(l.project)}" ${act === 'archive' || act === 'lane-undo' ? `data-lane="${esc(l.name)}"` : `data-run="${esc(l.run)}"`}${extra}>${word}</button>`;
// X2d: the controller window's inbox panel, on that row
const inboxBtn = (word, id) => `<button class="primary" data-act="cw-panel" data-id="${esc(id)}">${word}</button>`;
function actions(l) {
  const feed = l.run ? `<button data-act="lane-feed" data-project="${esc(l.project)}" data-lane="${esc(l.name)}" data-run="${esc(l.run)}" title="Open ${esc(l.run)}'s live feed in this row">Feed</button>` : '';   // S5: opens this row, the feed inside
  const pa = pauseAct(l.pause, l.project, l.run).replace('data-act="run-resume"', 'class="primary" data-act="run-resume"');   // RM-37: Pause / pausing / Resume
  const arch = btn('archive', l, 'Archive', 'ghost');
  const url = trackOf(l)?.url, pr = url ? `<a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">Open PR</a>` : '';
  // lane-pr-wait (owner, 8 Dec: "says open inbox but no message in inbox"): Needs you and Parked lead where the owner's part is - the
  // lane's question, else its Inbox row (lanes.mjs laneRows inbox), else the PR that waits for approval; no Open Inbox onto nothing of
  // it. One act for both groups, so they cannot drift apart again (S2: parked rows still led with Open Inbox onto nothing)
  const owner = l.ask ? inboxBtn('Answer', l.ask) : l.inbox ? inboxBtn('Open Inbox', l.inbox) : pr;
  const a = { needs: [owner, feed], running: [pa, feed, l.run ? btn('stop', l, 'Stop', '', ` title="${esc(`Stop ${l.run} now: it ends where it is (asks what is meant by it; can't be undone)`)}"`) : ''], stopped: [pa, feed, arch],
    waiting: [feed, arch], away: [feed, arch], land: [pr, feed, arch], parked: [owner, feed, arch], archived: [feed, btn('lane-undo', l, 'Unarchive', 'ghost')] }[l.st.group] ?? [feed, arch];
  // only a lane whose acts (lanestate.mjs) hold archive leads with Archive, the primary act - an act, never advice
  const ready = l.st.acts.includes('archive') ? [btn('archive', l, 'Archive', 'primary')] : [];
  return [...ready, ...a.filter(x => x && !(ready.length && x === arch))].slice(0, 3);
}
// where the lane's work is: the work and delivery facts of its state, each with the mark of its tone. The now line says the same in
// its sentence and is cut to one line on a narrow row; this cell wraps, so work off main or lost is always readable
const work = l => saidOf(l, 'work', 'delivery').map(f => `<div class="lwork small">${factCell(f)}</div>`).join('');
// the other facts beside the state, one muted line each in the state's order: the run before the subject's and where its work is, a
// run withdrawn since, a second queued run, the lane record's park, Norn's rule, an open question, the lane's hold. A fact the line
// already says in the same words (the subject's own hold) is not said twice; the cells above print progress, work and delivery
const CELLS = ['progress', 'work', 'delivery'];
const factLines = l => (l.said || []).filter(f => !CELLS.includes(f.key) && !f.in_line).map(f => `<div class="lfact small mute" data-fact="${esc(f.key)}">${esc(f.words)}</div>`).join('');
// the open row's path-to-main chip: the same work and delivery facts, as chips in the tone's colour
const TONE_CHIP = { green: 'ok', blue: 'running', red: 'bad', amber: 'warn', muted: 'idle' };
const pathChips = l => { const fs = saidOf(l, 'work', 'delivery'); return fs.length ? `<div class="lpath small">${fs.map(f => chip(TONE_CHIP[f.tone] ?? 'idle', f.words)).join(' ')}</div>` : ''; };
// ---------- the open row: the lane's story (Asked · Ran · Cost · Landed · Decided · Open), the brief checklist with evidence, why slow,
// the goal with its links, the facts the closed row leaves out, and the details (GET /api/lane) ----------
// the run chain left to right, one line per stage (the Ran line; S4a, C1 8.4): before each run what it continues - "⇢ hand-off" from the
// session that handed off to it, "round n of RUN-x" for a later round of its stage, "fresh start" for a run that continues none: the
// first of its stage, or the merge of the lane's next pull request. A run's own mark (how it ended) sits at its end, after its words: at its left a hand-off's mark read as a hand-off
// into the run (context-breakdown RUN-b-1453, the lane's first run). Then helpers, and the check-in that started the newest run
const runNo = id => Number(/(\d+)$/.exec(id)?.[1] ?? 0);
const START = { handoff: ['⇢ hand-off', ' cont'], round: ['· round', ''] };
function flow(l) {
  const rs = l.runs || [], last = rs.reduce((a, r) => (!a || runNo(r.id) > runNo(a.id) ? r : a), null), stages = [];
  for (const r of rs) if (stages.length && stages.at(-1)[0].stage === r.stage && (r.stage || r.link)) stages.at(-1).push(r); else stages.push([r]);   // a run with no stage has no key (lanes-size): one that continues nothing begins its line
  const start = r => { const [word, cls] = START[r.link] ?? ['· fresh start', '']; return `<span class="fl-j${cls}" title="${esc(linkWords(r) || 'a fresh start: it continues no run before it')}">${word}${r.link === 'round' ? esc(` ${r.round} of ${r.of}`) : ''}</span>`; };
  const run = r => `${start(r)}<span class="fl-run t-${RUN_TOKEN[r.cls] ?? 'idle'}"><b>${esc(r.id)}</b>${runWho(r.dwarf, r.kind_word)} <span class="mute">${esc(ranWords(r))}</span>${r.helpers ? ` <span class="fl-h">+${r.helpers} helper${r.helpers === 1 ? '' : 's'}</span>` : ''}${shape(RUN_TOKEN[r.cls] ?? 'idle')}</span>`;
  const by = last?.by ? `<span class="small mute">${esc(last.id)} started by <b>${esc(last.by)}</b></span>` : '', more = moreRuns(l);
  return `${more > 0 ? `<div class="small mute">${plural(more, 'earlier run')} not shown</div>` : ''}${stages.map(st => `<div class="lflow" aria-label="${esc(`Lane flow${st[0].stage ? `, stage ${st[0].stage}` : ''}`)}">${st[0].stage ? `<b class="small mute">${esc(st[0].stage)}</b>` : ''}${st.map(run).join('')}</div>`).join('') || '<div class="lflow" aria-label="Lane flow"><span class="mute small">no runs yet</span></div>'}${by}`;
}
// ui-pass S4 (PLAN 2b, A LANE'S WHOLE STORY): the open row tells the lane in one block, one line each - what was Asked (the brief and its
// first line), what Ran, what it Cost, what Landed (the PR said once: its track, its merge, the lane's other PRs), what was Decided (the
// rulings) and what is Open. Decided and the PRs come from GET /api/lane: the last opened row loads it (S.laneDetail / S.laneDet); a row
// opened another way (a link, a reload) offers Details to load it.
const detailBtn = l => `<button class="ghost" data-act="lane-detail" data-project="${esc(l.project)}" data-lane="${esc(l.name)}" title="Load the rulings, findings, outputs and PRs of ${esc(l.name)}">Details</button>`;
const prLink = p => (/^https:\/\//.test(p.url || '') ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">#${esc(p.number ?? '?')}</a>` : `#${esc(p.number ?? '?')}`);
// fair-slots item 2: the figure sums every run of the lane, and says so - or how many it leaves out. No usd at all: a plan, whose dollars the server does not count (routes/lanes.mjs lanesWithSpend)
const laneUsd = l => { const u = l.usd; return u?.runs || u?.no_cost ? `<span class="mono lane-usd" title="every run of the lane on this Claude account; ~ = part of it is an estimate: a run at work, or one that was cut off">${
  u.runs ? `${u.est ? '~' : ''}$${u.total.toFixed(2)} to date, ${noCost(u.no_cost) || 'all Claude runs'}` : `not known: ${plural(u.no_cost, 'run')} recorded no cost`}</span>` : ''; };
// savings S3b (SAVINGS.md 7.2): the lane's savings line under the $ figure - GET /api/lane's saved, worded by the route (savings.mjs laneLine);
// none (no reading, an old one, a lane at another home) and before the details load: nothing
const laneSaved = (s, now) => (s ? `<div class="ls-saved small mute" title="${esc(`the hand-off savings, from the tick's hourly reading: read ${fmtMin((now - Date.parse(s.at)) / 60e3)} ago`)}">${esc(s.line)}</div>` : '');
// Landed = the track of the state's delivery fact (lanestate.mjs: read from the records, so it needs no child's answer), else the folder of
// a design or audit lane that holds documents (where a code lane's work would go is not what landed: a lane stopped before its first commit
// read "code → PR to" its repository); then the lane's other PRs, and what is on main with no PR known: it may have had none (GET /api/lane: a list, not state). A lane with no run says so; "committed by hand"
// only once its PRs are loaded and there is one. With none of these the line says what the loaded list says, "no pull request on record", and
// before it is loaded only that: "nothing landed" was a claim no source made, beside a `before` fact that reads "landed as PR #8"
function story(l, ctx) {
  const d = ctx.laneDetail === laneKey(l.project, l.name) ? ctx.laneDet : undefined, det = d && !d.error ? d : null, now = ctx.now, px = pageProse(ctx, l.project);
  const brief = (det?.driver?.sources || []).find(s => s.kind === 'brief'), unread = d === null ? 'loading ...' : 'not loaded';   // lanes-size S1: the driver and the output come with the details
  // another home's lane: its runs, cost, pull requests and notes are that home's. This PC does not hold them, which is not the same as none ("no Claude spend" stood on lanes that cost money there)
  const there = l.home ? what => `<span class="mute">at home ${esc(l.home)}, ${what}</span>` : null;
  const asked = brief ? `${laneSrcLink(brief)} ${esc(brief.title)}` : there?.('not read here') ?? `<span class="mute">${det ? 'no brief' : unread}</span>`;
  // the owner's case (slop-waiver-b9): a lane with no run says why in words, never a bare "no runs"
  const prs = det?.prs || [], ran = (l.runs || []).length || l.run ? flow(l) : l.home ? `<span class="mute">${l.runs_total ? `${plural(l.runs_total, 'run')} at home ${esc(l.home)}, none here` : `no run here: a lane of home ${esc(l.home)}`}</span>`
    : prs.length ? '<span>no run: committed by hand</span>' : `<span class="mute">${det ? 'nothing built yet' : 'no run'}</span>`;
  const dv = trackOf(l), mine = dv && prs.find(p => p.number === dv.pr), more = prs.filter(p => p !== mine);
  const landed = [dv ? `${track(dv)}${mine?.merged_at ? ` <span class="small mute">merged ${esc(fmtTime(mine.merged_at, now))}</span>` : ''}` : det?.output?.kind === 'documents' && det.outputs.length ? `<span class="lane-out">${esc(det.output.text)}</span>` : '',
    ...more.map(p => p.on_main ? `${idChip(p.dlv, px)} on main, no pull request known` : `${prLink(p)} ${chip(PR_CLS[p.state] ?? 'idle', p.state)}${p.merged_at ? ` <span class="small mute">${p.state === 'merged' ? '' : 'merged '}${esc(fmtTime(p.merged_at, now))}</span>` : ''}`)].filter(Boolean).join(' · ') || (there?.('not listed here') ?? `<span class="mute">${det ? 'no pull request on record' : unread}</span>`);   // another PR's chip already says merged: the time alone
  const ruled = (det?.asks || []).filter(a => !a.open && a.answer), answer = a => [a.answer.choice && `(${a.answer.choice})`, a.answer.text].filter(Boolean).join(' ');
  const decided = d === undefined ? `<span class="mute">not loaded</span> ${detailBtn(l)}` : d === null ? '<span class="mute">loading ...</span>' : d.error ? `${chip('bad', 'not loaded')} <span class="small">${esc(d.error)}</span>`
    : ruled.map(a => `<span class="ls-item">${idChip(a.id, px, { title: `${a.answer.by}, ${fmtTime(a.answer.at, now)}` })} ${proseLine(a.title, px)} <span class="mute">→ ${proseLine(answer(a), px)}</span></span>`).join(' ') || '<span class="mute">nothing ruled</span>';
  // the questions beside the one the line names first (l.ask): "Q-81 open question · 1 open ruling" read as two
  const beside = x => !l.ask || !new RegExp(`\\b${l.ask}\\b`).test(x), asks = (det ? det.asks.filter(a => a.open).map(a => a.id) : saidOf(l, 'ask').map(f => f.words)).filter(beside).length, left = det?.plan?.open ?? 0;
  const h = l.st.halt, open = [l.ask ? `${idChip(l.ask, px)} open question` : '', h && h.id !== l.ask ? `${idChip(h.id, px, { title: h.title })} open question: every idle lane waits for it` : '', asks ? `<button class="lnk" data-act="cw-panel" title="questions on this lane waiting for an answer, in the controller window's inbox">${plural(asks, `${l.ask ? 'more ' : ''}open question`)}</button>` : '',
    left ? `${plural(left, 'plan stage')} not queued yet` : ''].filter(Boolean).join(' · ') || '<span class="mute">nothing open</span>';
  const line = (k, v) => `<div class="ls-${k.toLowerCase()}"><dt>${k}</dt><dd>${v}</dd></div>`;
  return `<dl class="lstory" aria-label="${esc(`The story of ${l.name}`)}">${line('Asked', asked)}${line('Ran', ran)}${line('Cost', (laneUsd(l) || there?.('not counted here') || `<span class="mute">${l.usd ? 'no Claude spend' : 'not counted in dollars on a plan'}</span>`) + laneSaved(det?.saved, now ?? Date.now()))}${line('Landed', landed)}${line('Decided', decided)}${line('Open', open)}</dl>`;
}
// ui-pass S5 (owner, RM-b-38): the open row whose story is loaded (S.laneDetail: the last opened) holds its latest run's live feed - the
// slot pages/runs-feed.mjs mountFeed moves its one detached section into (the Runs drawer's slot too: one #main, so one slot, one stream).
// A fixed seed: a stream repaint keeps the kinds the owner pressed. A lane at another home runs there: no run files here, no feed
const feedSlot = (l, ctx, open) => open && l.run && l.st.group !== 'away' && ctx.laneDetail === laneKey(l.project, l.name)
  ? `<section id="run-feed-slot" data-project="${esc(l.project)}" data-run="${esc(l.run)}" data-kind="tools" data-seed="lane"></section>` : '';
function expand(l, ctx, open) {
  const g = l.progress, k = laneKey(l.project, l.name), det = ctx.laneDetail === k && ctx.laneDet && !ctx.laneDet.error ? ctx.laneDet : null, line = [progLine(l), subsWord(g)].filter(Boolean).join(', ');
  const ex = l.executor && exClass(l.executor) !== 'claude' ? '' : l.executor ? `<span>${esc(l.executor)}</span>` : '';
  const facts = [`<span class="mono">${esc(l.id)}</span>`, l.run ? `<span class="mono">${esc(l.run)}</span>${runWho(l.dwarf, l.kind_word)}` : '', ex, `<span class="mute">${esc(l.st.reason)}</span>`].filter(Boolean).join(' · ');
  return `<div class="lexp" id="lx-${esc(l.name)}"${open ? '' : ' hidden'}>${story(l, ctx)}${feedSlot(l, ctx, open)}
    <div class="lexp-cols"><div>${line ? `<div class="small"><b>${esc(l.st.stage ?? 'Brief')}</b>: ${esc(line)}</div>` : ''}${g ? progDetail(g) : l.run_state === 'running' ? '<p class="small mute">No brief checklist for this run.</p>' : ''}</div>
    <div>${laneWhy(det?.driver)}${overlapChips(l.overlap)}${pathChips(l)}<div class="small lfacts">${facts}</div>${l.st.group !== 'archived' ? `<div class="rowacts">${btn('archive', l, 'Archive', 'ghost')}</div>` : ''}</div></div>
    ${det ? laneDetail(det, ctx, ctx.laneFile) : ''}</div>`;
}
// owner 2026-11-23: who runs the lane - its latest run's dwarf (or kind word) · the agent file · the executor and model (Claude too)
const whoLine = l => !l.run ? '' : `<div class="lwho small">${[runWho(l.dwarf, l.kind_word), l.agent ? `<span class="mono">${esc(l.agent)}</span>` : '', l.executor || l.model ? exChip(l.executor, l.model, l.effort) : ''].filter(Boolean).join(' · ')}</div>`;
// the retired Plan page's Up next on a queued lane (owner 2026-11-20: "set on queued lanes in the lane tab"): its run's entry in the
// project's /api/plan part - the priority control with its place in the fill order, and the estimate, start and hold-ups in words
const upOf = (d, l) => { const part = (d.plan?.parts || []).find(p => p.project === l.project), u = l.run && (part?.upnext || []).find(x => x.id === l.run); return u ? { u, priorities: part.priorities } : null; };
const prioCtl = (l, up) => !up?.priorities?.length ? prioChip(l) : `${prioSelect(l.project, l.run, up.u.priority ?? l.priority?.p, up.priorities)}${l.position ? ` <span class="small mute" title="its place in this project's fill order">#${l.position}</span>` : ''}`;
function upLine(up, now) {
  if (!up) return '';
  const u = up.u, holds = (u.holds || []).map((h, i) => (u.holdAt?.[i] ? `not before ${fmtTime(u.holdAt[i], now)}` : h));
  const start = u.start ? (u.start.at && u.start.word !== 'now' ? `start ~${fmtTime(u.start.at, now)}` : `start ${u.start.word}`) : '';
  const words = [u.estimate?.word, start && !holds.includes(u.start.word) ? start : '', ...holds].filter(Boolean);
  return words.length ? `<div class="lane-up small mute">${words.map(esc).join(' · ')}</div>` : '';
}
function row(l, ctx, up = null) {
  const k = laneKey(l.project, l.name), open = ctx.laneOpen?.has(k), why = ctx.laneRefused?.[k], tok = tileToken(l), late = /heartbeat late|no heartbeat/.exec(l.st.reason)?.[0];
  const word = `${groupWord(l.st.group)}${late ? `, ${late}` : ''}`;
  return `<article class="lrow b-${esc(l.st.group)}" id="lane-${esc(l.name)}" data-type="${esc(l.lane_type?.type ?? '')}">
    <span class="ltile t-${tok}" role="img" aria-label="${esc(word)}" title="${esc(word)}">${shape(tok)}</span>
    <div class="lmain"><div class="lhead"><b class="lname">${projTag(ctx, l.project)}${esc(l.name)}</b>${rmHead(l)}${l.lane_type?.type ? ` <span class="ltype small mute" title="${esc(`type from ${l.lane_type.signal ?? '-'}`)}">${esc(l.lane_type.type)}</span>` : ''} ${homeChip(l)}${pendingChips(l)}${conflictChips(l.conflicts)}${collideChips(l.collide)}${l.priority ? ` ${l.priority.live && up ? prioCtl(l, up) : prioChip(l)}` : ''}</div>
      <div class="lnow small" title="${esc(l.line)}">${proseLine(l.line ?? '', pageProse(ctx, l.project))}</div>${factLines(l)}${whoLine(l)}${upLine(up, ctx.now)}${work(l)}${why ? `<div class="lane-refused small">${esc(why)}</div>` : ''}</div>
    ${progress(l, ctx.now) || '<span class="lprog"></span>'}${strip(l)}${track(trackOf(l))}
    <div class="rowacts">${actions(l).join(' ')}</div>
    <button class="lopen" data-act="lane-open" data-project="${esc(l.project)}" data-lane="${esc(l.name)}" aria-expanded="${!!open}" aria-controls="lx-${esc(l.name)}" aria-label="${esc(`${open ? 'Close' : 'Open'} ${l.name}`)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>
    ${expand(l, ctx, open)}</article>`;
}
// the open question every idle lane waits for (st.halt), one row under Needs you. It names no lane it holds, so no Inbox row put them there: "Needs you 0" stood beside the header's
// "2 need you" while one question held eleven lanes (23 December). A lane that asks it and stands in the group already is its row
const haltsOf = all => { const asked = new Set(all.filter(l => l.st.group === 'needs').flatMap(l => [l.ask, l.inbox].map(q => laneKey(l.project, q)))), by = new Map();
  for (const l of all) { const h = l.st.halt, k = h && laneKey(l.project, h.id); if (!h || asked.has(k)) continue; const x = by.get(k); if (x) x.n++; else by.set(k, { ...h, project: l.project, n: 1 }); }
  return [...by.values()]; };
const haltRow = (h, ctx) => `<article class="lrow lhalt" id="halt-${esc(h.project)}.${esc(h.id)}"><span class="ltile t-needs" role="img" aria-label="Needs you" title="Needs you">${shape('needs')}</span>
    <div class="lmain"><div class="lhead">${projTag(ctx, h.project)}${idChip(h.id, pageProse(ctx, h.project))} <b class="lname">${esc(h.title)}</b></div>
      <div class="lnow small">${plural(h.n, 'lane')} ${h.n === 1 ? 'waits' : 'wait'} for this answer: nothing runs or is queued</div></div>
    <div class="rowacts">${inboxBtn('Answer', h.id)}</div></article>`;
// lanes-planned S3 (PLAN 5.1 and 5.3 step 1, DEC-b-345): the Planned group after Waiting - roadmap items with work left and no run queued
// or running (GET /api/lanes planned: planned.mjs plannedRows), never a LANE record, so no strip, track or action. Horizon now is drawn;
// next, no horizon and later each fold under one line with its count, in the roadmap's order (plannedRows); under All projects each
// horizon by project, then place. Each row: S2's item chip (the generic id chip's jump: a planned row is no lane to come back to), the
// title, its lanes as L: chips (group in the title), its next stage and why it has not started. S6 (5.3 step 2): the launcher binds the
// order (a first run past place 3 needs --why), so it is the start order and its first startable row (plannedRows next, one per
// project) is marked next
const PLAN_HZ = [['now', 'now'], ['next', 'next'], ['none', 'no horizon'], ['later', 'later']], hzOf = r => (PLAN_HZ.some(h => h[0] === r.horizon) ? r.horizon : 'none');
const PLAN_ORDER = 'in start order: horizon now first, then the roadmap\'s order. Not queued: Norn queues the next stage of a finished plan; the controller or a check-in starts any other, unless it waits on a person or another home; a first run past place 3 needs a why';
// what decides the order of the group under it. A queued lane of Waiting stands at its place in the fill order, any other where the answer has it
// (lanes.mjs sortLanes): eleven lanes with nothing queued stood under "in fill order" for two days (23 December)
const orderLine = w => `<p class="lorder small mute">${esc(w)}</p>`, FILL_ORDER = 'in fill order: a fix for a red main, then priority (landing first), then oldest';
const waitOrder = rs => { const n = rs.filter(l => l.position).length; return !n ? 'none is queued: newest activity first' : n === rs.length ? FILL_ORDER : `the queued ones first, ${FILL_ORDER}; then the others, newest activity first`; };
const planStage = r => (r.stage ? `${r.says} next${r.left > 1 ? `, ${plural(r.left, 'stage')} left` : ''}` : 'no stage named');
// lanes-planned S4 (PLAN 5.4, DEC-b-345): the horizon select (lanes-acts.mjs planHz posts it); only for one project, as the Roadmap draws no
// edit under All projects (pages/roadmap.mjs rmEditOf). "none" is the empty value: the route stores an empty horizon as null
export const PLAN_SET = [['now', 'now'], ['next', 'next'], ['later', 'later'], ['', 'none']], planKey = (project, item) => `${project}#${item}`;
const planSel = (r, ctx) => (!ctx.project || ctx.project === 'all' ? '' : `<label class="lplan-hz small">horizon <select class="plan-hz" data-act="plan-hz" data-project="${esc(r.project)}" data-item="${esc(r.item)}" data-rev="${esc(r.rev ?? '')}" aria-label="horizon of ${esc(r.item)}" title="the item's horizon in the roadmap (one roadmap edit)">${PLAN_SET.map(([v, w]) => `<option value="${v}"${(r.horizon ?? '') === v ? ' selected' : ''}>${w}</option>`).join('')}</select></label>`);
function planRow(r, ctx) {
  const lanesOf = r.lanes.map(l => ` ${idChip(`L:${l.lane}`, { project: r.project }, { title: `lane ${l.lane}: ${l.group}` })}`).join(''), line = `${planStage(r)} - ${r.reason}`, hz = r.horizon ? `Planned, horizon ${r.horizon}` : 'Planned, no horizon', why = ctx.laneRefused?.[planKey(r.project, r.item)];
  return `<article class="lrow lplan" id="plan-${esc(r.project)}.${esc(r.item)}"><span class="ltile t-idle" role="img" aria-label="${esc(hz)}" title="${esc(hz)}">${shape('idle')}</span>
    <div class="lmain"><div class="lhead">${projTag(ctx, r.project)}<a class="rid r-rm plan-rm" data-rid="${esc(r.item)}" data-project="${esc(r.project)}" href="?project=${esc(encodeURIComponent(r.project))}&amp;tab=roadmap#rm-${esc(r.item)}" title="${esc(r.title)}">${esc(r.item)}</a> <b class="lname">${esc(r.title)}</b>${r.next ? ' <span class="chip ok plan-next" title="the first row in the start order (norn road next marks it)">next</span>' : ''}${lanesOf}</div>
      <div class="lnow small" title="${esc(line)}">${esc(line)}</div>${planSel(r, ctx)}${why ? `<div class="lane-refused small">${esc(why)}</div>` : ''}</div></article>`;
}
/** the Planned group: null = the roadmap tree is not in yet (the server's planned), [] = no section */
function plannedGroup(pl, ctx) {
  const head = n => `<h2 class="lgh" id="lg-planned">Planned <b>${n}</b></h2>${orderLine(PLAN_ORDER)}`;
  if (pl === null) return `<section class="lgroup g-planned" aria-labelledby="lg-planned">${head('?')}<p class="small mute lplan-none">The roadmap is not read yet.</p></section>`;
  if (!pl?.length) return '';
  const by = PLAN_HZ.map(([h, w]) => [h, w, pl.filter(r => hzOf(r) === h).sort((a, b) => a.project.localeCompare(b.project) || a.place - b.place)]), rows = rs => rs.map(r => planRow(r, ctx)).join('');
  return `<section class="lgroup g-planned" aria-labelledby="lg-planned">${head(pl.length)}${rows(by[0][2])}${by.slice(1).filter(x => x[2].length).map(([h, w, rs]) =>
    `<details class="lplan-fold" data-hz="${h}"><summary class="small">${esc(w)} <b>${rs.length}</b></summary>${rows(rs)}</details>`).join('')}</section>`;
}
/** the priority control of a queued run (index.html: a change posts /api/requeue; Runs and Lanes): re-queued at that priority, its conditions kept */
export const prioSelect = (project, run, p, priorities) => !(priorities || []).length ? '' : `<select class="pl-prio" data-act="prio" data-project="${esc(project)}" data-run="${esc(run)}" aria-label="priority of ${esc(run)}" title="re-queue at this priority (its conditions are kept)">${priorities.map(x => `<option${x === (p ?? 'P2') ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
// fair-slots item 3 + owner 2026-11-23: the lane run's priority (+ its place in the fill order while queued), one short chip in the row
// head on every lane with a run; a run with no priority shows the default P2, faded and said so in its title
export const prioChip = l => !l.priority ? '' : `<span class="chip idle prio${l.priority.dflt ? ' dflt' : ''}" title="${esc(`priority ${l.priority.p}${l.priority.dflt ? ' (default: the run has no priority)' : ''}${l.position ? ` · #${l.position} in this project's fill order` : ''}`)}">${esc(l.priority.p)}${l.position ? ` #${l.position}` : ''}</span>`;
const kb = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
/**
 * lane-outputs item 2: one file shown in place, read-only - an image as itself, Markdown rendered (headings, tables, code), any other
 * text with its line numbers. f = a Docs reader file (GET /api/docs?part=file&file=path:<abs>: the one path guard, pathDoc); the Tests
 * tab's code viewer can show its files through the same function.
 */
export function fileViewer(f, ctx = {}) {
  if (!f) return '';
  if (f.error) return `<div class="fileview card small">${chip('bad', 'not shown')} ${esc(f.error)}</div>`;
  const head = `<div class="fileview-head"><b>${esc(f.name)}</b> <span class="small mute inspath">${esc(f.path)}</span> ${closeBtn('data-act="lane-file-close"')}</div>`;
  if (f.image) return `<div class="fileview card">${head}<img class="fileview-img" alt="${esc(f.name)}" src="${esc(`/api/file?project=${encodeURIComponent(ctx.project ?? '')}&path=${encodeURIComponent(f.path)}`)}"></div>`;
  if (!f.code && /\.(?:md|markdown)$/i.test(f.path ?? '')) return `<div class="fileview card">${head}<article class="md">${renderMarkdown(f.text ?? '', { sanitize: ctx.sanitize }).html}</article></div>`;
  const lines = String(f.text ?? '').split(/\r?\n/);
  return `<div class="fileview card">${head}<div class="docsrc fileview-src"><table><tbody>${lines.map((t, i) => `<tr><td class="ln mute">${i + 1}</td><td class="lt"><code>${esc(t)}</code></td></tr>`).join('')}</tbody></table></div></div>`;
}
const PR_CLS = { open: 'needs', approved: 'running', merged: 'ok', closed: 'idle' };
/**
 * lane-outputs: a lane's details (GET /api/lane), inside its open row under the story (ui-pass S4: never above the board; the rulings are
 * the story's Decided line, the PRs its Landed line, what happens next the row's now line) - Findings (the lane's newest 'Summary for the
 * owner', verbatim, under the file, its time and the run that wrote it, below the subject run's own last summary line and the background work its CLI cut off) on top, the follow-up (the lane's plan: where each stage is now, what holds the next one, who picked one and when), and the Outputs:
 * the files its runs wrote to the notes folder (outputs_cut: said when it holds more), grouped, with size, time and the run that wrote it; a tap opens it in place (fileViewer).
 * `file` = the open file.
 */
export function laneDetail(d, ctx = {}, file = null) {
  const t = iso => (iso ? esc(fmtTime(iso, ctx.now)) : '?'), px = pageProse(ctx, d.project ?? ctx.project);
  const find = d.home ? `<p class="small mute">The lane's notes and outputs are at home ${esc(d.home)}, not on this PC.</p>` : d.findings ? `<p class="small mute">${esc(d.findings.file)} · ${t(d.findings.at)} · ${esc(d.findings.run ?? 'no run')}</p><div class="lane-find">${renderProse(d.findings.text, px)}</div>` : `<p class="small mute">No 'Summary for the owner' in the lane's notes.</p>`;
  const plan = !d.plan ? '' : `<h4>${esc(d.plan.title)} <span class="small mute">(${esc(d.plan.run)}${d.plan.open ? `, ${plural(d.plan.open, 'stage')} not queued yet` : ''})</span></h4><ul class="small lane-stages">${d.plan.stages.map(s => `<li><b>${esc(s.key)}</b> ${esc(s.title || '')} - ${esc(s.where)}${s.by ? ` <span class="mute">(picked by ${esc(s.by)}, ${t(s.at)})</span>` : ''}</li>`).join('')}</ul>`;
  const open = file?.path;
  const outs = !d.outputs?.length ? `<p class="small mute">Nothing in ${esc(d.dir)}.</p>` : d.outputs.map(g => `<h4>${esc(g.label)} <span class="small mute">${int(g.files.length)}</span></h4><ul class="small lane-files">${g.files.map(f => `<li${f.path === open ? ' class="on"' : ''}><button class="lnk" data-act="lane-file" data-path="${esc(f.path)}">${esc(f.rel)}</button> <span class="mute">${kb(f.size)} · ${t(f.mtime)} · ${esc(f.run ?? 'no run')}</span></li>`).join('')}</ul>`).join('');
  const nr = d.written?.length ? `<div class="small">${chip('warn', 'written by the run that ended without a result')} ${esc(d.written.join(', '))}</div>` : '';
  const said = `${d.status_line ? `<div class="lane-status small mute" title="the run's own last summary line">${proseLine(d.status_line, px)}</div>` : ''}${d.cutoff?.length ? `<div class="lane-cut small">${chip('warn', 'background work cut off: ' + d.cutoff.join(', '))}</div>` : ''}`;
  return `<section class="lane-det" id="lane-det"><div class="lane-det-sec" id="lane-findings"><h4>Findings</h4>${said}${find}</div>
    ${plan ? `<div class="lane-det-sec" id="lane-follow"><h4>Follow-up</h4>${plan}</div>` : ''}
    ${d.home ? '' : `<div class="lane-det-sec" id="lane-outputs"><h4>Outputs <span class="small mute inspath">${esc(d.dir)}</span></h4>${nr}${d.outputs_cut ? `<p class="small mute">${esc(d.outputs_cut)}</p>` : ''}${outs}</div>`}${fileViewer(file, ctx)}</section>`;
}
// lanes-size S1: an answer's row names its dwarves (its subject run's and each bead's) and its roadmap items by id, the answer once each
// (dwarves, rm_titles: routes/lanes.mjs answerOf); the row is drawn with them in place
const rowOf = (l, d) => { const dw = id => d.dwarves?.[id] ?? null;
  return { ...l, dwarf: dw(l.dwarf), runs: (l.runs || []).map(r => ({ ...r, dwarf: dw(r.dwarf) })), rm: (l.rm || []).map(id => ({ id, title: d.rm_titles?.[id] ?? id })) }; };
export function lanes(d, ctx) {
  const show = new Set(ctx.laneShow ?? LANE_SHOW_DEFAULT), hide = ctx.archiving ?? new Set(), undo = ctx.laneUndo;
  // dash-speed S13: the archived rows load only when shown (ui.mjs loadTab); not loaded, the answer's archived_n keeps their count true
  const left = d.archived_loaded ? 0 : d.archived_n ?? 0;
  const all = (d.lanes || []).filter(l => !hide.has(laneKey(l.project, l.name))).map(l => rowOf(l, d)), halts = haltsOf(all), n = k => (k === 'planned' ? (d.planned || []).length : all.filter(l => l.st.group === k).length + (k === 'archived' ? left : k === 'needs' ? halts.length : 0));
  // MAIL-29: the type filter - one type at a time (none = all); its chips count the types of the rows the groups show ("no type" once, here)
  const kind = ctx.laneType ?? null, typeOf = l => l.lane_type?.type ?? 'no type', shown = all.filter(l => show.has(l.st.group));
  const kinds = [...new Set([...shown.map(typeOf), ...(kind ? [kind] : [])])].sort();
  const rows = shown.filter(l => !kind || typeOf(l) === kind);
  // Waiting: the queued lanes in the order they will start (their place in the fill order), then the others (waitOrder says so)
  const fill = (a, b) => (a.position ?? Infinity) - (b.position ?? Infinity);
  const groups = LANE_SHOW.filter(([k]) => show.has(k)).map(([k, w]) => { if (k === 'planned') return plannedGroup(d.planned, ctx); const rs = rows.filter(l => l.st.group === k), hs = k === 'needs' ? halts : []; if (k === 'waiting') rs.sort(fill);
    return !rs.length && !hs.length ? '' : `<section class="lgroup g-${k}" aria-labelledby="lg-${k}"><h2 class="lgh" id="lg-${k}">${esc(w)} <b>${rs.length + hs.length}</b></h2>${k === 'waiting' ? orderLine(waitOrder(rs)) : ''}${hs.map(h => haltRow(h, ctx)).join('')}${rs.map(l => row(l, ctx, k === 'waiting' ? upOf(d, l) : null)).join('')}</section>`; }).join('');
  const link = ([k, w]) => `<button class="lnk" data-act="lane-show" data-show="${k}" aria-pressed="${show.has(k)}">${esc(w)} <b>${n(k)}</b></button>`;
  const help = `<details class="lhelp"><summary aria-label="About this list">?</summary><div class="small">Lanes come from LANE records only (no folder scan). A lane's line says what it is doing, why, and who moves it next, whatever executor owns its runs. <b>Needs you</b> holds only the lanes an Inbox row names, and a question every idle lane waits for; <b>Old</b> = finished more than 24 h ago, or idle too long. <b>Waiting</b> = the lanes that wait to start or go on, the queued ones in the order they start. <b>Planned</b> = roadmap items, not lanes, with work left and no run queued or running; a row names the lanes its item has. <b>At another home</b> = another home's lanes whose work is not on main yet, or that still have a run waiting there for work this home took over: only that home can move them (landed there, or taken over with nothing left there: under Old). The beads are the lane's newest runs, six at most, by stage, each stage oldest first (joined = the next session after a hand-off, a gap = another round or a fresh start, "!" = an open question); the pips are done → PR → merged (→ installed, for a project that installs). Dropped work (given up) reads dropped and sits under Done, last 24 h, then Old, never To land. Hover any of them for its words.</div></details>`;
  return `${backlogLine(d.backlog)}
   ${laneUndoBar(undo)}
   <div class="filters lfilters">${filterChips('Show lane groups', LANE_SHOW.filter(g => !LINKS.includes(g[0])).map(([k, w]) => ({ act: 'lane-show', data: { show: k }, text: w, n: n(k), on: show.has(k) })))}
    <input type="search" data-filter="lanes" placeholder="filter lanes" aria-label="Filter lanes"><span class="fchips lane-links">${LANE_SHOW.filter(g => LINKS.includes(g[0])).map(link).join(' · ')}</span>${help}
    ${kinds.length > 1 || kind ? filterChips('Lane type', kinds.map(k => ({ act: 'lane-type', data: { type: k }, text: k, n: shown.filter(l => typeOf(l) === k).length, on: k === kind })), 'lane-types') : ''}</div>
   <div class="lboard" data-rows="lanes">${groups || `<p class="mute">${all.length + left ? 'No lanes under these filters.' : 'No LANE records.'}</p>`}</div>`;
}

// owner ask 2026-11-19 ("see what lane they belong to, if it's stale or in progress, merged, lost, unknown, not part of a lane"): the
// Lanes page has 3 sub-views (subviews.mjs): Lanes (the lane table above), Branches (every local / origin branch of the repo, one row each)
// and Worktrees (every worktree, detached merge worktrees too). The rows and their state come from branches.mjs (the tick's cached scan +
// the records now); filters (state chips, local / origin, lane) are the page's own (index.html S.br). Row actions only on a click, with Undo.
export const LANES_SUBS = [['lanes', 'Lanes'], ['branches', 'Branches'], ['worktrees', 'Worktrees']];
export const BRANCH_CHIP = { 'in progress': 'running', 'awaiting merge': 'needs', unknown: 'warn', lost: 'lost', stale: 'idle', merged: 'done' };
export const BR_WHERE = [['all', 'All'], ['local', 'Local only'], ['remote', 'Origin only'], ['both', 'Both']];
const brOf = (d, sub) => (d.rows || []).filter(r => (sub === 'worktrees' ? !!r.worktree : r.kind === 'branch'));
export function lanesPage(d, ctx) {
  const sub = d.sub ?? 'lanes', left = d.archived_loaded ? 0 : d.archived_n ?? 0, n = k => (sub === 'lanes' ? (k === 'lanes' ? (d.lanes || []).length + left : undefined) : k === 'lanes' ? undefined : brOf(d, k).length);
  return subviewPage('lanes', { title: 'Lanes', views: LANES_SUBS.map(([k, l]) => [k, l, n(k)]), active: sub, body: sub === 'lanes' ? lanes(d, ctx) : branchesPart(d, ctx, sub) });
}
const brAge = (ms, now) => (fin(ms) ? laneAge(now - ms) : '-');
function branchesPart(d, ctx, sub) {
  const now = ctx.now ?? Date.now(), f = ctx.br ?? {}, states = f.states?.size ? f.states : null, where = f.where ?? 'all', lane = f.lane ?? '', limit = d.limit || SUB_CAP, undo = ctx.brUndo;
  const scans = (d.scans || []).map(x => `${projTag(ctx, x.project)}${x.at ? `scanned ${esc(fmtTime(x.at, now))}` : 'not scanned yet'}${x.error ? ' ' + chip('bad', x.error) : ''}`).join(' · ');
  const one = ctx.project && ctx.project !== 'all';
  const base = brOf(d, sub), lanesIn = [...new Set(base.map(r => r.lane?.name).filter(Boolean))].sort();
  const pass = r => (!states || states.has(r.state)) && (where === 'all' || r.where === where) && (!lane || (lane === '-' ? !r.lane : r.lane?.name === lane));
  const shown = base.filter(pass), rows = shown.slice(0, limit);
  const stChips = filterChips('States', (d.states || []).map(k => ({ act: 'br-state', data: { state: k }, text: k, n: base.filter(r => r.state === k).length, on: !states || states.has(k) })));
  const whChips = sub === 'worktrees' ? '' : filterChips('Local or origin', BR_WHERE.map(([k, t]) => ({ act: 'br-where', data: { where: k }, text: t, on: where === k })));
  const laneSel = `<select data-br="lane" aria-label="Lane"><option value="">every lane</option><option value="-"${lane === '-' ? ' selected' : ''}>not part of a lane</option>${lanesIn.map(l => `<option value="${esc(l)}"${lane === l ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const P = r => `data-project="${esc(r.project)}"`;
  const acts = r => [r.acts?.includes('delete') ? `<button class="ghost" data-act="br-delete" ${P(r)} data-branch="${esc(r.name)}" title="delete ${r.where === 'both' ? 'the local and origin copies' : r.where === 'remote' ? 'the origin copy' : 'the local branch'} (main has everything that is on it; Undo puts it back)">Delete branch</button>` : '',
    r.acts?.includes('rmwt') ? `<button class="ghost" data-act="br-rmwt" ${P(r)} data-path="${esc(r.worktree.path)}" title="git worktree remove (clean: nothing uncommitted; the branch stays; Undo adds it back)">Remove worktree</button>` : '',
    r.pr_new ? `<a class="btn ghost" href="${esc(r.pr_new)}" target="_blank" rel="noopener" title="GitHub's new pull request page for this branch">Open PR</a>` : '',
    r.acts?.includes('adopt') ? `<button class="ghost" data-act="br-adopt" ${P(r)} data-branch="${esc(r.name)}" title="a LANE record for this branch (Undo archives it)">Adopt into a lane</button>` : ''].filter(Boolean).join(' ');
  const wt = r => !r.worktree ? dash : `<span class="mono small brpath" title="${esc(r.worktree.path)}">${esc(r.worktree.path.split('/').slice(-2).join('/'))}</span> ${r.worktree.missing ? chip('bad', 'missing') : r.worktree.dirty ? chip('warn', `${r.worktree.dirty} uncommitted`) : r.worktree.dirty === 0 ? chip('ok', 'clean') : ''}${r.worktree.primary ? ' ' + chip('idle', 'main checkout') : ''}`;
  const pr = r => !r.pr ? (r.pr_unread ? '<span class="mute" title="not read from GitHub yet: a later scan asks for it">not read</span>' : dash) : r.pr.url ? `<a href="${esc(r.pr.url)}" target="_blank" rel="noopener">#${esc(r.pr.number ?? '?')}</a> ${chip(r.pr.state === 'open' ? 'needs' : r.pr.state === 'merged' ? 'done' : 'idle', r.pr.state ?? 'state not read')}` : chip('idle', r.pr.state ?? 'state not read');
  const dlv = r => (r.dlv ? `<div class="small"><span class="id">${esc(r.dlv.id)}</span>${r.dlv.via !== 'branch' ? ` <span class="mute">tracked as ${esc(r.dlv.branch)}</span>` : ''}</div>` : '');
  const run = r => (r.run ? `<div class="small"><span class="id">${esc(r.run.id)}</span> <span class="mute">${esc(r.run.outcome ? String(r.run.outcome).toUpperCase() : r.run.state)}</span></div>` : '');
  const tr = r => `<tr id="br-${esc(r.project)}-${esc(r.name.replace(/[^\w.-]/g, '_'))}" data-state="${esc(r.state)}"><td data-label="branch" class="brname"><b>${projTag(ctx, r.project)}${esc(r.name)}</b>${r.subject ? `<div class="small mute brsubj">${esc(r.subject)}</div>` : ''}${dlv(r)}</td>
    <td data-label="state">${chip(BRANCH_CHIP[r.state] ?? 'idle', r.state)}<div class="small mute brwhy">${esc(r.why)}</div></td>
    <td data-label="where">${r.kind === 'worktree' ? chip('idle', 'detached') : esc(r.where === 'remote' ? 'origin' : r.where)}${r.diverged ? ' ' + chip('warn', 'local and origin differ') : ''}</td>
    <td data-label="lane">${r.lane ? `${esc(r.lane.name)} ${chip(r.lane.state === 'gone' ? 'lost' : r.lane.state, r.lane.state)}` : '<span class="mute">not part of a lane</span>'}${run(r)}</td>
    <td data-label="worktree">${wt(r)}</td>
    <td data-label="ahead / behind" class="mono">${r.ahead === null || r.ahead === undefined ? dash : `+${int(r.ahead)} / -${int(r.behind)}`}${r.how === 'patches on main' ? '<div class="small mute">patches on main</div>' : ''}</td>
    <td data-label="last commit" class="small">${esc(brAge(r.last, now))}${r.author ? ` · ${esc(r.author)}` : ''}</td>
    <td data-label="PR">${pr(r)}</td><td><div class="rowacts">${acts(r)}</div></td></tr>`;
  const scanned = (d.scans || []).some(x => x.at);
  const empty = !scanned ? `Not scanned yet: the next tick scans${one ? ', or press Scan now' : ''}.` : base.length ? 'Nothing under these filters.' : sub === 'worktrees' ? 'No worktree.' : 'No branch besides main.';
  return `${undo ? `<div class="banner" id="br-undo">${esc(undo.text)} <button data-act="br-undo" data-project="${esc(undo.project)}">Undo</button></div>` : ''}
   <div class="filters brfilters"><span class="small mute">${scans || 'not scanned yet'}</span>${one ? ` <button class="ghost" data-act="br-scan" data-project="${esc(ctx.project)}">Scan now</button>` : ''}</div>
   <div class="filters brfilters">${stChips}${whChips}${laneSel}</div>
   <div class="tablecard"><table class="brtab" data-rows="branches"><thead><tr><th>${sub === 'worktrees' ? 'worktree / branch' : 'branch'}</th><th>state</th><th>where</th><th>lane</th><th>worktree</th><th>ahead / behind</th><th>last commit</th><th>PR</th><th></th></tr></thead>
   <tbody>${rows.map(tr).join('') || `<tr><td colspan="9" class="mute">${esc(empty)}</td></tr>`}</tbody></table>${subMore(rows.length, shown.length)}</div>`;
}
