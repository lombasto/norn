// The run document's live feed (stage RUNS: it replaces the feed drawer). The module owns one detached <section id="run-feed">: a
// paint of #main drops the document, and mountFeed() puts the same section back into the new document's #run-feed-slot, so the
// stream, the activity view and the event list outlive every re-render (a drawer view switch too: Activity and Feed show parts of
// this one section, runs.css). The slot's data-kind / data-seed: a new seed presses that kind alone, on the open stream. createFeed(c): c = { onFollow(project, run) } (a live run
// that hands off: open the next run); returns { F, mountFeed, stopFeed }. ui-pass S5: an open Lanes row has the slot too (pages/lanes.mjs
// feedSlot): one #main, so one slot and one stream; opening another row, or the Runs drawer, moves the section there. F.sub: the shown
// subagent's feed (null = the main runner), picked in #feed-subs from the head's subagents; the same stream code serves both.
import { esc, fmtMin, renderFeedHead, renderFeedEvent, renderActivity } from '../cells.mjs';
import { activityInit, activityAdd, activityView, fmtDur } from '../activity.mjs';
import { hoChip } from '../widgets.mjs';
import { runView } from './runs.mjs';
// the kind filters of the event list (in place of "All events"): each button shows its kinds; none pressed = the list folds away
export const FEED_KINDS = [['tools', 'tools', ['tool', 'error']], ['words', 'words', ['text', 'step']], ['commits', 'commits', ['marker']]];
// the feed's stream: the main runner's, or (sub) one of its subagents' through the same route and event kinds
export const feedUrl = (project, run, sub = null) => `/api/feed?project=${encodeURIComponent(project)}&run=${encodeURIComponent(run)}&full=1${sub ? `&sub=${encodeURIComponent(sub)}` : ''}`;
// the subagent bar: "main" and one button per subagent of the head (name, description cut, state, last output), the shown one pressed;
// two lines in a button keep each one narrow, so the wrapping chip row never scrolls sideways on a phone. '' with no subagents
const cut = (s, n = 40) => s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
const agoWords = iso => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? `${fmtMin((Date.now() - t) / 60000)} ago` : 'no output yet'; };
export const feedSubs = (subs, sub) => !subs?.length ? '' : `<span class="fchips small" role="group" aria-label="Whose feed">${[{ id: '', name: 'main' }, ...subs].map(a => `<button class="hf" data-feed-sub="${esc(a.id)}" aria-pressed="${(a.id || null) === (sub ?? null)}"${a.description ? ` title="${esc(a.description)}"` : ''}><b>${esc(a.name)}</b>${a.id ? ` · ${esc(a.state)} · ${esc(agoWords(a.last))}${a.description ? `<br><span class="mute">${esc(cut(a.description))}</span>` : ''}` : ''}</button>`).join('')}</span>`;
const FEED_HTML = `<h3>Live feed<span class="spacer"></span>
    <label class="small"><input type="checkbox" id="feed-follow" checked> follow</label></h3>
  <div id="feed-subs" hidden></div>
  <div id="feed-head"></div>
  <div id="feed-now" class="small"></div>
  <div id="feed-status" class="small mute"></div>
  <div id="feed-act" aria-label="What the worker is doing"></div>
  <div id="feed-raw-bar" class="small" role="group" aria-label="Show events">${FEED_KINDS.map(([k, t]) => `<button class="hf" data-feed-kind="${k}" aria-pressed="false" aria-controls="feed-list">${t}</button>`).join('')}<span class="mute" id="feed-raw-n"></span></div>
  <div id="feed-list" class="flist mono" aria-live="polite"></div>`;
/** what the feed of a run that ended does next, from its hand-off (head.handoff): the work went on in another run -> { next: RUN-n }; the next session
 *  is still being decided -> { again: ms until the head is asked once more }; else {} - closed. Only the server ends that wait (handoffs.mjs
 *  HANDOFF_WAIT_MS): the page gave up after 60 s by itself, and 6 of 122 hand-offs started their next session later than that. missed = asks in a row
 *  with no answer: MISSED_MAX of them (5 min) and the page stops, for a server that is gone never says the wait is over */
const MISSED_MAX = 30;
export const feedNext = (ho, run, tries = 0, missed = 0) => (ho?.phase && ho.run !== run ? { next: ho.run } : ho?.phase === 'pending' && missed < MISSED_MAX ? { again: tries < 20 ? 3000 : 10000 } : {});
export function createFeed({ onFollow = () => {} } = {}) {
  const box = document.createElement('section'); box.className = 'rd-sec rd-feed'; box.id = 'run-feed'; box.innerHTML = FEED_HTML;
  const $ = s => box.querySelector(s);
// one EventSource for the shown run (the server keeps one tailer per run, at most 4 feeds). F.act = the activity fold of every event
// of the run (full=1: the whole run, not the last 256 KB), painted at most every 300 ms; the Now duration ticks each second while the
// feed is on screen; <details data-k> keep their open state across paints (closed until the owner opens one: F.keep is the seed)
const F = { es: null, run: null, project: null, sub: null, subsKey: '', seed: null, tools: new Map(), act: null, actT: null, tick: null, keep: new Map(), n: 0, scroll: false };
function paintAct() {
  F.actT = null; if (!F.act || !F.run) return;
  const h = F.head || {}, act = $('#feed-act'), ended = !!F.ended || (h.state && h.state !== 'running');
  act.querySelectorAll('details[data-k]').forEach(d => F.keep.set(d.dataset.k, d.open));
  const v = activityView(F.act, { now: Date.now(), root: h.worktree ?? null, brief: h.brief_items, notesDone: h.notes_done, ended });
  act.innerHTML = renderActivity(v, { ended });
  act.querySelectorAll('details[data-k]').forEach(d => { d.open = F.keep.get(d.dataset.k) ?? false; });
  $('#feed-raw-n').textContent = `${F.n} events`;
}
const actSoon = () => { if (!F.actT) F.actT = setTimeout(paintAct, 300); };
// the Now clock: one text node a second while the section is in the page - it reads nothing (the feed itself is pushed)
function tickDur() { const d = $('#fa-dur'); if (d && box.isConnected) d.textContent = fmtDur((Date.now() - Date.parse(d.dataset.since)) / 1000); F.tick = setTimeout(tickDur, 1000); }
// the kind filters: the list shows the pressed kinds (data-show on the list, CSS hides the rest); none pressed hides it
function kinds(on) {
  box.querySelectorAll('[data-feed-kind]').forEach(b => b.setAttribute('aria-pressed', String(on.includes(b.dataset.feedKind))));
  $('#feed-list').dataset.show = on.join(' '); $('#feed-list').hidden = !on.length;
}
// a subagent button reopens the stream on that feed (the same run), keeping the kinds pressed; openFeed's stopFeed takes the section
// out of the page, so a mark holds its place
box.addEventListener('click', e => { const a = e.target.closest('[data-feed-sub]'); if (a) { const on = [...box.querySelectorAll('[data-feed-kind]')].filter(x => x.getAttribute('aria-pressed') === 'true').map(x => x.dataset.feedKind), mark = document.createComment('');
  box.before(mark); openFeed(F.project, F.run, 'tools', F.seed, a.dataset.feedSub || null); kinds(on); mark.replaceWith(box); return; }
  const b = e.target.closest('[data-feed-kind]'); if (!b) return;
  kinds([...box.querySelectorAll('[data-feed-kind]')].filter(x => (x === b) !== (x.getAttribute('aria-pressed') === 'true')).map(x => x.dataset.feedKind)); });
function stopFeed() { if (F.es) F.es.close(); F.es = null; F.run = null; F.project = null; F.sub = null; F.subsKey = ''; F.tools.clear(); F.act = null; clearTimeout(F.actT); F.actT = null; clearTimeout(F.tick); F.tick = null; box.remove(); }
function addEv(e) {
  const list = $('#feed-list');
  if (F.act) { activityAdd(F.act, e); F.n++; actSoon(); }
  if (e.done) {
    const t = F.tools.get(e.id);
    if (t) { const s = (Date.parse(e.ts) - Date.parse(t.ts)) / 1000; t.el.querySelector('.dur').textContent = Number.isFinite(s) ? `(${s < 10 ? s.toFixed(1) : Math.round(s)} s)` : '';
      if (e.kind === 'error') { t.el.classList.replace('k-tool', 'k-error'); t.el.title = e.summary; } F.tools.delete(e.id); }
    else if (e.kind === 'error') list.insertAdjacentHTML('beforeend', renderFeedEvent(e));
  } else {
    list.insertAdjacentHTML('beforeend', renderFeedEvent(e));
    if (e.kind === 'tool' && e.id) F.tools.set(e.id, { ts: e.ts, el: list.lastElementChild });
  }
  while (list.childElementCount > 600) list.firstElementChild.remove();
  if (F.tools.size > 400) F.tools.delete(F.tools.keys().next().value);
  // a whole-run replay sends thousands of events at once: one scroll per 50 ms, not one layout per event
  if ($('#feed-follow').checked && !F.scroll) { F.scroll = true; setTimeout(() => { F.scroll = false; list.scrollTop = list.scrollHeight; }, 50); }
}
// the live hand-off state (head.handoff, handoffs.mjs handoffOf): while the next session is on its way, or once the chain went on in
// another run, the "now" line is the hand-off, not this session's last words ("I stopped this run with a hand-off ..." read as stopped)
function feedHead(h) {
  if (F.live0 === undefined) F.live0 = h.state === 'running';
  F.head = h; $('#feed-head').innerHTML = renderFeedHead(h); actSoon();
  // the subagent bar: a working subagent's head comes every 2 s (its last write moves), so the bar repaints only when what it shows
  // changed - the list, a state, the minutes since a last output, the shown feed - and a button is never swapped under a click
  const subs = h.subagents, key = JSON.stringify([F.sub, subs.map(a => [a.id, a.name, a.description, a.state, agoWords(a.last)])]);
  if (key !== F.subsKey) { F.subsKey = key; $('#feed-subs').innerHTML = feedSubs(subs, F.sub); $('#feed-subs').hidden = !subs.length; }
  const ho = h.handoff, now = ho && (ho.phase === 'pending' || ho.run !== h.run) ? hoChip(ho, h.run) : '';
  if (now !== (F.hoNow || '')) { F.hoNow = now; if (now) $('#feed-now').innerHTML = `<b>now</b> ${now}`; }
}
// a run that ended in a hand-off while it was on screen: ask for its head again until the supervisor names the next run, then open
// that run (onFollow). A run opened after it ended stays put: the document offers Follow instead of moving under the owner
function feedEnded(project, run, tries = 0, missed = 0) {
  if (F.run !== run) return;
  const { next, again } = feedNext(F.head?.handoff, run, tries, missed);
  // a Lanes row follows on its own: its slot names the lane's latest run, so the next stream repaint opens the next run in place
  if (next) { if (F.live0 && !box.closest('.lexp')) { onFollow(project, next); return; } $('#feed-status').innerHTML = `run ended · handed off to <span class="id">${esc(next)}</span> <button data-act="run-open" data-run="${esc(next)}">Follow ${esc(next)}</button>`; return; }
  if (!again) { $('#feed-status').textContent = 'run ended · feed closed'; return; }
  $('#feed-status').textContent = 'run ended in a hand-off · waiting for the next session ...';
  setTimeout(() => { if (F.run !== run) return;
    const es = new EventSource(`/api/feed?project=${encodeURIComponent(project)}&run=${encodeURIComponent(run)}`);   // head only: its backlog is on screen
    es.addEventListener('head', m => { if (F.run === run) feedHead(JSON.parse(m.data)); });
    es.addEventListener('end', () => { es.close(); feedEnded(project, run, tries + 1); });
    es.onerror = () => { es.close(); feedEnded(project, run, tries + 1, missed + 1); }; }, again);
}
// kind: the kind pressed at the start; sub: a subagent's feed of the run (null = the main runner's)
function openFeed(project, run, kind, seed, sub = null) {
  stopFeed(); F.sub = sub; F.head = null; F.hoNow = ''; F.live0 = undefined; F.run = run; F.project = project; F.act = activityInit(); F.ended = false; F.n = 0; F.keep.clear();
  $('#feed-head').innerHTML = `<span class="id">${esc(run)}</span>`; $('#feed-list').innerHTML = ''; $('#feed-now').textContent = ''; $('#feed-act').innerHTML = '';
  $('#feed-status').textContent = 'connecting ...'; kinds([kind]); F.seed = seed; F.tick = setTimeout(tickDur, 1000);
  const es = F.es = new EventSource(feedUrl(project, run, sub));
  es.onopen = () => { $('#feed-status').textContent = 'live · the server polls the run files every 2 s'; };
  es.addEventListener('head', m => feedHead(JSON.parse(m.data)));
  es.addEventListener('ev', m => addEv(JSON.parse(m.data)));
  // a subagent's feed that ends just stays: the hand-off follow is the main runner's
  es.addEventListener('end', () => { es.close(); F.ended = true; actSoon(); if (sub) $('#feed-status').textContent = 'subagent ended · feed closed'; else feedEnded(project, run); });
  es.onerror = () => { if (F.es !== es) return; $('#feed-status').textContent = es.readyState === EventSource.CLOSED ? 'feed refused or gone (at most 4 live feeds)' : 'reconnecting ...'; };
}
/** after a paint: the document's slot takes the feed (a new run / project opens its main stream; a new seed on the same run presses its
 * kind alone, no reconnect; the slot does not name a subagent, so the open one stays); no slot = the feed stops (no drawer: its view is forgotten too) */
function mountFeed() {
  const slot = document.getElementById('run-feed-slot');
  if (!slot) { if (F.run) stopFeed(); if (!document.getElementById('run-doc')) runView.run = null; return; }
  const { run, project, kind = 'tools', seed } = slot.dataset;
  if (F.run !== run || F.project !== project) openFeed(project, run, kind, seed);
  else if (F.seed !== seed) { kinds([kind]); F.seed = seed; }
  slot.replaceWith(box);
}
  return { F, mountFeed, stopFeed };
}
