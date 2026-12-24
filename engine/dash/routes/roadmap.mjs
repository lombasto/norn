// The Roadmap page's routes (PLAN-W9 3.4, stage D1: the first route module). server.mjs loads every module of this folder and calls its
// default export once per dashboard with the core's context cx; the module returns its route table, its refresher step, its step after a
// store poll, its part of the state stream's sig, and its share (the tree other pages read: cx.use('roadmap').treeOf). It imports neither
// server.mjs nor another route module: what another page has comes through cx.use, so no import ring forms.
import { loadRoadmap, linkForm, refTerm, writeRoadmapViewAsync, roadmapViewPath, RoadmapError } from '../../lib/roadmap.mjs';
import { recordAsync, RecordError, homeOf as homeIdOf } from '../../lib/records.mjs';
import { syncWork } from '../syncwork.mjs';
import { sha } from '../../lib/views.mjs';

// roadmap-speed S1 (RM-b-82): the GET carries what the page draws, not the whole derive (live 6 Dec: 689 KB for 236 rows, a stage, a span
// object and a branch's merge times per run). A row keeps the list's fields: a present row (the one drawn in full) its last RM_STAGES run
// stages and the planned ones (stages_cut: how many earlier) and its progress, another row only its planned stages (the time line's
// stub); a span is [run, s after the row's first, s long (null: live), state]; nulls and empty lists are left out (spans stays: every
// row draws a time line). The edit drawer's
// note, dropped and a theme's links come from ?part=row&id=RM-n (the node in full) when it opens.
const RM_STAGES = 7, RM_THEME = ['id', 'kind', 'title', 'state', 'rev', 'home', 'pending', 'counts'];
const RM_ITEM = ['id', 'kind', 'title', 'horizon', 'state', 'rev', 'home', 'pending', 'status', 'phase', 'why', 'live', 'queued', 'links', 'first', 'last', 'last_evidence'];
const pickOf = (n, ks) => Object.fromEntries(ks.filter(k => n?.[k] != null && !(Array.isArray(n[k]) && !n[k].length)).map(k => [k, n[k]]));
/** one node of `norn road show --json` -> the row the list draws (its children too) */
export function rmSlim(n) {
  const children = (n.children || []).map(rmSlim);
  if (n.kind !== 'item') return { ...pickOf(n, RM_THEME), children };
  const full = n.phase === 'present', real = full ? (n.stages || []).filter(s => s.state !== 'planned') : [], cut = Math.max(0, real.length - RM_STAGES);
  const stages = [...real.slice(cut), ...(n.stages || []).filter(s => s.state === 'planned')].map(s => pickOf(s, ['key', 'lane', 'runs', 'state', 'run', 'parts']));
  const t0 = Date.parse(n.first), sec = (a, b) => Math.round((Date.parse(a) - b) / 1e3), fl = pickOf(n.flags, ['claimed', 'drift', 'idle', 'gone']);
  const usd = c => (c?.runs ? pickOf(c, ['runs', 'usd', 'usd_runs']) : null);   // stuck-rule S4a: the row's $ and its split, not the tokens
  const st = n.stuck?.runs || n.stuck?.flag ? { ...pickOf(n.stuck, ['runs', 'days', 'stopped_row']), ...(n.stuck.flag ? { flag: pickOf(n.stuck.flag, ['ts', 'why']) } : {}), ...(usd(n.stuck.cost) ? { cost: usd(n.stuck.cost) } : {}) } : null;
  return { ...pickOf(n, RM_ITEM), ...pickOf({ stages, stages_cut: cut || null, progress: full ? n.progress : null, flags: Object.keys(fl).length ? fl : null, stuck: st, cost: usd(n.cost),
    branches: (n.branches || []).map(b => pickOf(b, ['name', 'dlv', 'state'])) }, ['stages', 'stages_cut', 'progress', 'flags', 'stuck', 'cost', 'branches']), spans: (n.spans || []).map(s => [s.run, sec(s.from, t0), s.to ? sec(s.to, Date.parse(s.from)) : null, s.state]), children };
}
export const rmSlimTree = t => ({ ...t, themes: (t.themes || []).map(rmSlim) });
// dash-speed S11b (RM-b-82): the stream's roadmap part hashes the slim tree the page gets minus its clock words - generated, and an idle
// item's day count (kept as idle: true, so idle set / cleared is a change; the counts carry it too) - plus the hour (Math.floor(ms /
// 3600e3)): a rebuild that only aged the tree sends no `derived`. Pure: the hour is an argument.
const unaged = n => ({ ...n, ...(n.flags?.idle != null ? { flags: { ...n.flags, idle: true } } : {}), ...(n.children ? { children: n.children.map(unaged) } : {}) });
export const treeHash = (slim, hour) => sha(JSON.stringify([{ ...slim, generated: null, themes: (slim.themes || []).map(unaged) }, hour]));
/** the node id of a tree in full (no children): the edit drawer's part */
const rmNode = (t, id) => { const walk = xs => { for (const x of xs || []) { if (x.id === id) return x; const h = walk(x.children); if (h) return h; } return null; }, n = walk(t?.themes);
  return n && Object.fromEntries(Object.entries(n).filter(([k]) => k !== 'children')); };

export default cx => {
  // cx.projects is read through its getter, never copied: reloadProjects replaces the list (Add a project)
  const { o, kid, fail, track, asRefresher, rmSig, gitSig, META_CLI, RECORD_FILES } = cx;
  // The roadmap tree = `norn road show --json` in a child process (its derive asks git; git never blocks a poll), cached on the
  // records files' mtime + size, built by the refresher once a page asked (dash-latency: the child takes 3 s idle, 4-13 s with workers
  // running). An item append starts its build (as the refresher's) from the poll that saw it, a GET's included, and the GET AWAITS
  // that build (as the first one), so the fetch a `rec` event triggers shows the append; a change to the other record files (they
  // churn while workers run) serves the last tree and rebuilds behind it once the last build is done, a git move at most every
  // o.deliverablesTtlMs. A changed tree reaches the page as the stream's `derived` event (its
  // hash is in the stream sig). A roadmap write builds at once (rmBuild): it answers with the tree of its own append.
  const rm = new Map(), slims = new WeakMap();
  const rmOut = t => { let s = slims.get(t); if (!s) slims.set(t, s = rmSlimTree(t)); return s; };   // a tree is slimmed once, not per GET
  const rmOwn = sig => sig?.split('|')[RECORD_FILES.indexOf('roadmap')];   // the item records' own file in a sig
  const rmEntry = p => { let c = rm.get(p.name); if (!c) { c = { sig: null, at: 0, val: null, busy: null, want: null, git: null, fails: 0 }; c.first = new Promise(r => { c.land = r; }); rm.set(p.name, c); } return c; };
  // lane-state S2a (R4.7): every project's tree is wanted from the start - a lane's next stage is the roadmap's (worldOf), and until the
  // first tree is in a landed lane reads idle, "the roadmap is not read yet"; asked for by the first Lanes GET that was minutes of it
  for (const p of cx.projects) rmEntry(p);
  /** a GET: the last tree, else the build of the first tree / of an item append (started by the refresher, never here) */
  function roadmapOf(p) {
    const c = rmEntry(p);
    if (!c.val) return c.busy ?? c.first;
    return c.busy && rmOwn(c.want) !== rmOwn(c.sig) ? c.busy : c.val;
  }
  /** the refresher's test (s, g: the sigs now): an item append at once; after a failed build by the clock alone (cx.retryDue: it was not asked again
   *  until a record or git changed); another records change once the last build is done (the last tree serves meanwhile); a git move at most
   *  every deliverablesTtlMs */
  function rmDue(c, s, g) {
    const ttl = o.deliverablesTtlMs ?? 60000;
    if (rmOwn(s) !== rmOwn(c.busy ? c.want : c.sig)) return true;
    if (c.fails) return !c.busy && cx.retryDue(c.at, c.fails, ttl);
    return !c.busy && (s !== c.sig || (g !== c.git && Date.now() - c.at >= ttl));
  }
  const sigsOf = p => Promise.all([rmSig(p), gitSig(p)]);
  /** a build on the sigs s, g taken just before (sync from here: c.busy is set when it returns, so a GET right after awaits it) */
  function rmBuild(p, s, g) {
    const c = rmEntry(p);
    if (c.busy && c.want === s) return c.busy;
    c.want = s;
    c.busy = (c.busy || Promise.resolve()).then(() => kid(process.execPath, [META_CLI, 'road', 'show', '--json', ...(p.file ? ['--project', p.file] : []), '--state', p.state], { timeout: 120000 }))
        // CI-49230098898: a parse error (a cut-off stdout) is a failed build too: a rejected c.busy served every later GET. A failed one keeps the last
        // tree and says so (failed: why) - an empty tree in its place read "next stage unknown" on every landed lane; with none in yet, the error row
        .then(out => { const t = JSON.parse(out); c.fails = 0; return t; }).catch(e => { const why = 'roadmap: ' + String(e.message).slice(0, 300); c.fails++;
          return c.val && !c.val.error ? { ...c.val, failed: why } : { project: p.name, themes: [], unplaced: [], counts: { items: 0, past: 0, present: 0, future: 0, live: 0, drift: 0, claimed: 0, idle: 0, gone: 0, unplaced: 0 }, error: why }; })
        .then(v => { c.val = { ...v, project: p.name }; c.sig = s; c.git = g; c.at = Date.now(); c.hash = treeHash(rmOut(c.val), Math.floor(Date.now() / 3600e3)); if (c.want === s) c.busy = null; c.land(c.val); return c.val; });
    return c.busy;
  }
  // the stream hub's poll (and the store's own) starts an item append's rebuild before it sends the `rec`: the refetch awaits that build
  const rmAppended = p => track(asRefresher(async () => { const r = rm.get(p.name), sg = r && await sigsOf(p); if (r && rmOwn(sg[0]) !== rmOwn(r.busy ? r.want : r.sig)) rmBuild(p, ...sg); }));

  // META-ROADMAP S3 (SPEC sec. 3): the owner's roadmap edits - ONE item event per POST, by dashboard (the page token, as every
  // dashboard write). An edit of an existing item sends the rev it saw (its last event seq) and a move the order it saw under the
  // target parent: either moved on = 409, nothing written. The reply carries the rebuilt tree; the ROADMAP view follows the edit.
  const RM_OPS = ['add', 'edit', 'move', 'link', 'unlink', 'drop', 'reopen'];
  async function roadEdit(p, op, data) {
    if (!RM_OPS.includes(op)) throw fail(404, 'Not found');
    for (const k of ['status', 'phase', 'progress']) if (k in data) throw fail(400, `${k} is derived from the item's links, never typed`);
    const R = loadRoadmap(p.state), opt = (o, k, v = data[k]) => (v === undefined ? o : { ...o, [k]: v });
    const strs = (v, name) => { if (v === undefined) return []; if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) throw fail(400, `${name} must be a list of strings`); return v; };
    let id, ev, links = [];
    if (op === 'add') {
      links = strs(data.links, 'links');
      const theme = data.kind === 'theme';
      ev = { ev: 'create', data: opt(opt(opt({ title: data.title, kind: theme ? 'theme' : 'item', links }, 'parent', theme ? undefined : data.parent), 'after'), 'horizon', data.horizon || undefined) };
      if (data.note) ev.data.note = data.note;
    } else {
      id = String(data.id ?? '');
      const it = R.items[id];
      if (!it) throw fail(404, `${id} does not exist`);
      if (!Number.isInteger(data.rev)) throw fail(400, 'rev is required: the last event seq of the item the page saw');
      const cur = it.history.at(-1).seq;
      if (data.rev !== cur) throw fail(409, `${id} changed elsewhere (seq ${cur}; the page saw ${data.rev}). Reload and edit again.`);
      if (op === 'edit') ev = { data: ['title', 'note', 'horizon', 'caveat'].reduce((o, k) => opt(o, k, (k === 'horizon' || k === 'caveat') && data[k] === '' ? null : data[k]), {}) };
      if (op === 'move') {
        if (!Array.isArray(data.order)) throw fail(400, 'a move names the order it saw: order = the ids under the target parent');
        const dest = 'parent' in data ? data.parent : it.parent, now = R.kids[dest || ''] || [];
        if (JSON.stringify(now) !== JSON.stringify(data.order)) throw fail(409, `The order changed elsewhere (under ${dest || 'the root'}). Reload and move again.`);
        ev = { data: opt(opt(opt({}, 'parent'), 'after'), 'ref', data.ref || undefined) };
      }
      if (op === 'link' || op === 'unlink') { ev = { data: { links: strs(data.links, 'links') } }; if (op === 'link') links = ev.data.links; else ev.data.links = ev.data.links.map(t => linkForm(t, id, homeIdOf(p.state))); }
      if (op === 'drop') { ev = { data: opt({ why: data.why }, 'ref', data.ref || undefined) }; if (typeof data.ref === 'string' && data.ref) links = refTerm(data.ref); }
      if (op === 'reopen') ev = { data: { why: data.why } };
      ev.ev = op;
    }
    // ROAD-LINK-FORM: a link / add stores the form checkLinks returns (this home's lanes bare on its own items, another home's prefixed).
    // dash-speed S8b2: the check asks the project's repo (a branch / sha link): it runs in syncWork's worker, never on this thread
    try { const st = links.length ? await (o.syncWork ?? syncWork)('links', { stateDir: p.state, links, project: p, item: op === 'add' ? null : id }) : []; if (op === 'add' || op === 'link') ev.data.links = st; } catch (e) { if (e instanceof RoadmapError) throw fail(400, e.message); throw e; }
    let r;
    try { r = await recordAsync(p.state, { kind: 'item', id, by: 'dashboard', ...ev }, { views: false }); }
    catch (e) { if (e instanceof RecordError) throw fail(e.code === 2 ? 400 : 409, e.message); throw e; }
    const tree = await rmBuild(p, ...await sigsOf(p));
    if (tree && !tree.error && !tree.failed) await writeRoadmapViewAsync(p.state, tree, roadmapViewPath(p.state, p));   // a hand-edited view stays refused (norn road warns)
    return { ok: true, id: r.id, seq: r.seq, tree: rmOut(tree), row: rmNode(tree, r.id) };   // row: the drawer's node in full, as part=row
  }

  return {
    routes: {
      'GET /api/roadmap': async ({ url }) => {   // road-hardening S4: "All projects" = every project's tree, asked side by side (a failed one keeps its error)
        const ps = cx.pick(url, { all: true });
        await Promise.all(ps.map(rmAppended));   // an item append this GET's poll saw: its build starts now (as the refresher's), the answer awaits it
        if (url.searchParams.get('part') === 'row') {   // roadmap-speed S1: the edit drawer's node in full
          const id = url.searchParams.get('id'), t = ps.length === 1 && id ? await roadmapOf(ps[0]) : null;
          if (!t) throw fail(400, 'part=row needs one project and an id');
          const row = rmNode(t, id);
          if (!row) throw fail(404, `${id} is not in the roadmap of ${ps[0].name}`);
          return { project: ps[0].name, row };
        }
        if (url.searchParams.get('project') !== 'all') return rmOut(await roadmapOf(ps[0]));
        return { all: true, projects: await Promise.all(ps.map(p => Promise.resolve().then(() => roadmapOf(p)).then(rmOut).catch(e => ({ project: p.name, themes: [], unplaced: [], counts: {}, error: 'roadmap: ' + String(e.message).slice(0, 300) })))) };
      },
      'POST /api/roadmap/*': ({ data, rest }) => roadEdit(cx.projectOf(data), rest, data),   // META-ROADMAP S3: rest = the op
    },
    refresh: async p => { const r = rm.get(p.name), sg = r && await sigsOf(p); if (r && rmDue(r, ...sg)) rmBuild(p, ...sg); },
    polled: rmAppended,
    sig: p => ({ roadmap: rm.get(p.name)?.hash ?? '-' }),   // the tree's content hash: a changed tree is the stream's `derived` part roadmap
    share: { treeOf: p => rmEntry(p).val },   // the last tree, never a wait (worldOf: a lane's next stage)
  };
};
