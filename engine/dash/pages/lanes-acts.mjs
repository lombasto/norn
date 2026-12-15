// The Lanes page's handlers (stage NAV moved them from index.html): data-act -> fn(el, c); index.html dispatches every click on a
// [data-act] through one registry (pages/*-acts.mjs `acts`), c = { S, render, get, post, $, go, act, err, tabUrl, lanesRepaint, runsRepaint, feedGo }.
import { laneKey, planKey } from './lanes.mjs';
// ui-pass S3: a link keeps the place - the open lane row (&lane=) or a jumped-to record (&rec=); a question is the window's (#q=Q-n). S.place = { tab, id } is
// the one place of the page it was found on: tabUrl writes it, the start and Back / Forward read it back (index.html placeSet)
const PLACE = { lanes: 'lane', records: 'rec' }, PLACE_EL = { lanes: 'lane-', records: 'rec-' };
export const placeOf = (tab, q) => { const id = PLACE[tab] && q.get(PLACE[tab]); return id ? { tab, id } : null; };
export const placeQs = (tab, at) => (at?.tab === tab && PLACE[tab] ? `&${PLACE[tab]}=${encodeURIComponent(at.id)}` : '');
/** the element a place points at: a lane's row, a record's row */
export const placeEl = at => (at ? PLACE_EL[at.tab] + at.id : null);
/** a linked lane in the rows: its group shown, no type filter hiding it, its row open; true when the board must repaint */
export function laneAt(S, lanes) {
  const l = S.place?.tab === 'lanes' && lanes.find(x => x.name === S.place.id); if (!l) return false;
  const k = laneKey(l.project, l.name), hidden = !S.laneShow.has(l.st.group) || (S.laneType && S.laneType !== (l.lane_type?.type ?? 'no type'));
  if (!hidden && S.laneOpen.has(k)) return false;
  S.laneShow.add(l.st.group); if (hidden) S.laneType = null; S.laneOpen.add(k); return true;
}
/** a row opened or closed: the last opened row is the place (&lane=); closing it drops the place */
const laneMark = (S, lane, on, tabUrl) => { if (on) S.place = { tab: 'lanes', id: lane }; else if (S.place?.tab === 'lanes' && S.place.id === lane) S.place = null; history.replaceState(null, '', tabUrl()); };
const P = f => (b, c) => f(b.dataset, b.dataset.project, c, b);
// stage LANES: a row opens in place (S.laneOpen keeps it open through a stream repaint); the chevron and Esc close it
// ui-pass S4: an opened row loads its story's details (GET /api/lane: rulings, PRs, findings, outputs) into S.laneDetail / S.laneDet - the
// last opened row's, rendered inside that row (pages/lanes.mjs story); a row already loaded asks nothing again. S5: that row also holds its
// latest run's feed slot, so the load always repaints (the paint mounts the one feed there, index.html paintMain -> mountFeed)
function laneLoad(S, p, lane, { get, lanesRepaint }) {
  const k = laneKey(p, lane); if (S.laneDetail === k && S.laneDet && !S.laneDet.error) { lanesRepaint(); return; }
  S.laneDetail = k; S.laneDet = null; S.laneFile = null; lanesRepaint();
  get(`/api/lane?project=${encodeURIComponent(p)}&lane=${encodeURIComponent(lane)}`).then(v => { if (S.laneDetail === k) { S.laneDet = v; lanesRepaint(); } }, e => { if (S.laneDetail === k) { S.laneDet = { error: e.message }; lanesRepaint(); } });
}
const setOpen = (b, on) => { const r = b.closest('.lrow'); b.setAttribute('aria-expanded', on); b.setAttribute('aria-label', `${on ? 'Close' : 'Open'} ${b.dataset.lane}`); r.querySelector('.lexp').hidden = !on; };
export const acts = {
  'plan-hz': planHz,
  prio: (b, { act, post }) => act(() => post('/api/requeue', { project: b.dataset.project, run: b.dataset.run, priority: b.value })),
  // ui-pass S5 (owner, RM-b-38: "Lanes row opens the lane's story with the feed inside"): a row's Feed opens that row in place - its story
  // and its latest run's feed - never a page change; an open row stays open. Closing the row that holds the feed repaints, so the feed stops
  'lane-feed': P((d, p, c) => { const { S, tabUrl } = c; S.laneOpen.add(laneKey(p, d.lane)); laneMark(S, d.lane, true, tabUrl); laneLoad(S, p, d.lane, c);
    globalThis.document?.getElementById('run-feed')?.scrollIntoView({ block: 'nearest' }); }),
  'lane-open': P((d, p, c, b) => { const { S, tabUrl } = c, k = laneKey(p, d.lane), on = !S.laneOpen.has(k); if (on) S.laneOpen.add(k); else S.laneOpen.delete(k); setOpen(b, on); laneMark(S, d.lane, on, tabUrl);
    if (on) laneLoad(S, p, d.lane, c); else if (S.laneDetail === k) c.lanesRepaint(); }),
  // a row opened by a link or a reload (no click) offers Details in its Decided line: it loads that row's story the same way; a file in the
  // details opens in place through the Docs reader's path route (the one path guard)
  'lane-detail': P((d, p, c) => { laneLoad(c.S, p, d.lane, c); }),
  'lane-file': P((d, p, { S, get, $, lanesRepaint }) => { const k = S.laneDetail, proj = S.laneDet?.project ?? S.project; S.laneFile = { name: d.path.split('/').pop(), path: d.path, text: 'loading ...', code: 'text' }; lanesRepaint();
    get(`/api/docs?project=${encodeURIComponent(proj)}&part=file&file=${encodeURIComponent('path:' + d.path)}`).then(v => { if (S.laneDetail === k && S.laneFile?.path === d.path) { S.laneFile = v.doc; lanesRepaint(); $('#main .fileview')?.scrollIntoView({ block: 'nearest' }); } },
      e => { if (S.laneDetail === k) { S.laneFile = { path: d.path, error: e.message }; lanesRepaint(); } }); }),
  'lane-file-close': P((d, p, { S, lanesRepaint }) => { S.laneFile = null; lanesRepaint(); }),
  // RM-19 S1: Archive acts on the tap - the row leaves at once (S.archiving), then an Undo bar (S.laneUndo, the chat's Undo without a
  // confirm); a refusal (409: an unmerged deliverable) puts the row back with the reason kept in S.laneRefused, which a re-render keeps
  archive: P((d, p, { S, render, post, lanesRepaint }) => { const k = laneKey(p, d.lane); S.archiving.add(k); delete S.laneRefused[k]; S.laneUndo = null; lanesRepaint();
    post('/api/lane/archive', { project: p, lane: d.lane }).then(() => { S.archiving.delete(k); S.laneUndo = { project: p, lane: d.lane }; render(); },
      e => { S.archiving.delete(k); S.laneRefused[k] = e.message; lanesRepaint(); }); }),
  'lane-undo': P((d, p, { S, post, act }) => { S.laneUndo = null; act(() => post('/api/lane/archive', { project: p, lane: d.lane, unarchive: true })); }),
  'lane-type': P((d, p, { S, tabUrl, lanesRepaint }) => { S.laneType = S.laneType === d.type ? null : d.type; history.replaceState(null, '', tabUrl()); lanesRepaint(); }),
  // dash-speed S13: Archived turned on with its rows not loaded yet fetches them (render -> loadTab); every other toggle repaints
  'lane-show': P((d, p, { S, render, tabUrl, lanesRepaint }) => { const on = !S.laneShow.has(d.show); if (on) S.laneShow.add(d.show); else S.laneShow.delete(d.show); history.replaceState(null, '', tabUrl());
    if (on && d.show === 'archived' && S.last?.archived_loaded !== true) render(); else lanesRepaint(); }),
  // the Lanes page's Branches / Worktrees sub-views: filters repaint in place; a row action answers with its Undo (S.brUndo, the
  // Archive bar's pattern); Scan now starts the detached refresh the tick would start
  'br-state': P((d, p, { S, lanesRepaint }) => { const s = S.br.states, all = S.last?.states || []; if (!s.size) for (const k of all) s.add(k); if (s.has(d.state)) s.delete(d.state); else s.add(d.state); if (s.size === all.length) s.clear(); lanesRepaint(); }),
  'br-where': P((d, p, { S, lanesRepaint }) => { S.br.where = d.where; lanesRepaint(); }),
  'br-scan': P((d, p, { S, post, act, err }) => { act(async () => { await post('/api/branches/refresh', { project: p }); S.brUndo = null; err(''); }); }),
  'br-delete': P((d, p, c) => brAct('delete', d, p, c)),
  'br-rmwt': P((d, p, c) => brAct('rmwt', d, p, c)),
  'br-adopt': P((d, p, c) => brAct('adopt', d, p, c)),
  'br-undo': P((d, p, { S, post, act }) => { const u = S.brUndo; S.brUndo = null; if (u) act(() => (u.verb === 'adopt' ? post('/api/lane/archive', { project: u.project, lane: u.undo.lane, override: 'Undo of Adopt into a lane: the branch stays as it was' }) : post('/api/branches/act', { project: u.project, act: 'undo', undo: u.undo }))); }),
};
/** a Branches row action (delete / rmwt / adopt): `norn branches <verb>` through the server, then its Undo bar */
function brAct(verb, d, p, { S, post, act }) {
  const what = verb === 'rmwt' ? d.path : d.branch;
  act(async () => { const r = await post('/api/branches/act', { project: p, act: verb, ...(verb === 'rmwt' ? { path: d.path } : { branch: d.branch }) });
    S.brUndo = { project: p, verb, undo: r.undo, text: verb === 'delete' ? `Deleted ${what}.` : verb === 'rmwt' ? `Removed the worktree ${what}.` : `Adopted ${what} into lane ${r.lane}.` }; });
}
// lanes-planned S4 (PLAN 5.4, DEC-b-345): a planned row's horizon select (index.html posts it on change, never on click). One POST per row at a
// time (planBusy outlives a stream repaint); the reply's tree gives every planned row of that project its horizon and rev, and the rows take
// the roadmap's order again (planned.mjs plannedRows: horizon now, next, none, later, each in tree order) - the row moves with no reload. A
// refusal (a 409: the item changed elsewhere) is said on the row (S.laneRefused, as Archive's) and the rows reload with the fresh revs
const planBusy = new Set(), HZ_RANK = { now: 0, next: 1, later: 3 }, hzRank = h => HZ_RANK[h] ?? 2;
/** planned (GET /api/lanes) with project's rows re-read from a roadmap tree: horizon and rev of each item, then the roadmap's order and places */
export function planFromTree(planned, project, tree) {
  const at = new Map(), walk = n => { if (n.kind === 'item') at.set(n.id, { n, i: at.size }); (n.children || []).forEach(walk); }; (tree?.themes || []).forEach(walk);
  const mine = planned.filter(r => r.project === project && at.has(r.item)).map(r => { const { n, i } = at.get(r.item); return { ...r, horizon: n.horizon ?? null, rev: n.rev ?? null, i }; })
    .sort((a, b) => hzRank(a.horizon) - hzRank(b.horizon) || a.i - b.i), first = mine.findIndex(r => r.startable);
  return [...planned.filter(r => r.project !== project), ...mine.map(({ i, ...r }, n) => ({ ...r, place: n + 1, next: n === first }))];
}
export async function planHz(el, { S, post, render, lanesRepaint }) {
  const { project, item, rev } = el.dataset, k = planKey(project, item), row = S.last?.planned?.find(r => r.project === project && r.item === item);
  if (planBusy.has(k) || (row && (row.horizon ?? '') === el.value)) return;
  planBusy.add(k);
  try { const r = await post('/api/roadmap/edit', { project, id: item, rev: Number(rev), horizon: el.value }); delete S.laneRefused[k];
    if (S.last?.planned && r?.tree) { S.last.planned = planFromTree(S.last.planned, project, r.tree); lanesRepaint(); } else await render(); }
  catch (e) { S.laneRefused[k] = e.message; await render(); }
  finally { planBusy.delete(k); }
}
/** Esc inside an open lane row closes it and gives the focus back to its chevron; true when it did */
export function laneEsc(e, { S, tabUrl, lanesRepaint }) {
  const r = e.target.closest?.('.lrow'), b = r?.querySelector('.lopen');
  if (!b || b.getAttribute('aria-expanded') !== 'true') return false;
  const k = laneKey(b.dataset.project, b.dataset.lane); S.laneOpen.delete(k); setOpen(b, false); laneMark(S, b.dataset.lane, false, tabUrl); b.focus();
  if (S.laneDetail === k) lanesRepaint();   // S5: the row held the feed - the repaint stops it (paintMain keeps the chevron's focus)
  return true;
}
