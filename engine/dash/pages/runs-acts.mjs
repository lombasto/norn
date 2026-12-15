// The Runs page's handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c).
// The chips and the folded check-ins repaint from the last data; Close shuts the run drawer (the focus back on its row); a row (or
// Follow) opens a run on its Summary, a count on its Feed with that kind alone; the view buttons switch the drawer's view (a repaint:
// the feed section is remounted, never reopened); Copy link copies the run URL.
import { runView, openRunView } from './runs.mjs';
import { confirmAct } from '../confirm.mjs';
const P = f => (b, c) => f(b.dataset, c);
// a tap on a control inside a run-open row (a link, a button, the lane card) is that control's, not the row's
const inner = b => { const x = b.tagName === 'TR' && globalThis.event?.target?.closest?.('a,button,input,select,.lcard,details'); return !!x && x !== b && b.contains(x); };
// Enter / Space on a focused row opens it (index.html's key path covers data-feed rows only)
globalThis.document?.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('tr.rrow[data-act="run-open"]')) { e.preventDefault(); e.target.click(); } });
/** close the run drawer: drop the &run= (a URL step, so Back reopens it) and give the focus back to the run's row; its details go with it */
export async function runsClose({ S, render, tabUrl }) {
  const run = S.run; S.run = null; S.runDet = null; runView.run = null; history.pushState(null, '', tabUrl()); await render(); document.getElementById(`node-${run}`)?.focus();
}
// runs-size S2a: the drawer's run whole (GET /api/run) into S.runDet = { key: project|run, v }, as Lanes' laneLoad: v null while it loads,
// { error } when it failed, else the answer. index.html's paint asks for a drawer marked data-need; a run asked, loaded or failed is not
// asked again while the drawer stays on it (Retry forgets it first). An answer for a run the drawer has left is dropped
export function runLoad(S, project, run, { get, runsRepaint }) {
  const key = `${project}|${run}`; if (S.runDet?.key === key) return;
  S.runDet = { key, v: null }; runsRepaint();
  const put = v => { if (S.runDet?.key === key) { S.runDet = { key, v }; runsRepaint(); } };
  get(`/api/run?project=${encodeURIComponent(project)}&run=${encodeURIComponent(run)}`).then(put, e => put({ error: e.message }));
}
export const acts = {
  'run-pause': ({ dataset: d }, { act, post }) => { if (confirmAct({ does: `Pause ${d.run}: it finishes the step in progress, saves its work, hands off and waits.`, undo: 'Resume on its row' })) return act(() => post('/api/pause', { project: d.project, runs: [d.run] })); },
  'run-resume': ({ dataset: d }, { act, post }) => act(() => post('/api/pause', { project: d.project, resume: d.run })),
  'stop': ({ dataset: d }, { act, post }) => { const t = prompt(`Stop ${d.run} now: it ends where it is. What is meant by it? withdrawn | paused-until RUN-n, Q-n, PR #n, a time or hand | blocked-on RUN-n, Q-n or lane NAME | superseded-by RUN-n | discarded-by DEC-n`);
    if (t?.trim()) act(() => post('/api/stop', { project: d.project, run: d.run, confirm: true, intent: t.trim() })); },
  'feed-doc': ({ dataset: d }, { S, F, openStream, go }) => { if (F.project && F.project !== S.project) { S.project = F.project; openStream(); } go({ tab: 'docs', path: d.path }); },
  'runs-show': P((d, { S, runsRepaint }) => { const s = S.runsView[d.group]; if (s.has(d.show)) s.delete(d.show); else s.add(d.show); runsRepaint(); }),
  'runs-window': P((d, { S, render, tabUrl }) => { S.runsView.window = d.window; history.replaceState(null, '', tabUrl()); render(); }),
  'runs-checkins': P((d, { S, runsRepaint }) => { S.runsView.ck = !S.runsView.ck; runsRepaint(); }),
  'runs-close': (b, c) => runsClose(c),
  'run-open': (b, c) => { if (inner(b)) return; openRunView(b.dataset.run, 'summary'); c.feedGo(b.dataset.project, b.dataset.run); },
  'run-feed': P((d, c) => { openRunView(d.run, 'feed', d.kind); c.feedGo(d.project, d.run); }),
  'run-detail': P((d, c) => { c.S.runDet = null; runLoad(c.S, d.project, d.run, c); }),   // Retry: the failed load forgotten, asked again
  'run-view': P((d, { S, runsRepaint }) => { if (runView.run !== S.run) Object.assign(runView, { run: S.run, kind: 'tools' }); runView.view = d.view; runsRepaint(); }),
  // lane-words S1: a run row whose lane's acts (lanestate.mjs) hold archive archives the lane (the one route Lanes' Archive posts); ui-pass S6: it asks
  // first (owner Q-b-82) and leaves the Undo bar Lanes' Archive leaves (S.laneUndo, shown on both pages)
  'run-lane-archive': P((d, { S, post, act }) => { if (!confirmAct({ does: `Archive lane ${d.lane}: it moves to Archived on the Lanes page.`, undo: 'Undo on the bar at the top of this page, or Unarchive on the Lanes page' })) return;
    S.laneUndo = null; return act(async () => { await post('/api/lane/archive', { project: d.project, lane: d.lane }); S.laneUndo = { project: d.project, lane: d.lane }; }); }),
  'run-link':(b, { S, tabUrl }) => { const run = S.run; S.run = b.dataset.run; const u = new URL(tabUrl(), location.href).href; S.run = run;
    Promise.resolve(navigator.clipboard?.writeText(u)).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = 'Copy failed'; }); },
};
