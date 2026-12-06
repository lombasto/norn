// The Roadmap page's routes (PLAN-W9 3.4, stage D1: the first route module). server.mjs loads every module of this folder and calls its
// default export once per dashboard with the core's context cx; the module returns its route table, its refresher step, its step after a
// store poll, its part of the state stream's sig, and its share (the tree other pages read: cx.use('roadmap').treeOf). It imports neither
// server.mjs nor another route module: what another page has comes through cx.use, so no import ring forms.
import { loadRoadmap, linkForm, refTerm, writeRoadmapViewAsync, roadmapViewPath, RoadmapError } from '../../lib/roadmap.mjs';
import { recordAsync, RecordError, homeOf as homeIdOf } from '../../lib/records.mjs';
import { syncWork } from '../syncwork.mjs';

export default cx => {
  // cx.projects is read through its getter, never copied: reloadProjects replaces the list (Add a project)
  const { o, kid, fail, hash, track, asRefresher, rmSig, gitSig, META_CLI, RECORD_FILES } = cx;
  // The roadmap tree = `norn road show --json` in a child process (its derive asks git; git never blocks a poll), cached on the
  // records files' mtime + size, built by the refresher once a page asked (dash-latency: the child takes 3 s idle, 4-13 s with workers
  // running). An item append starts its build (as the refresher's) from the poll that saw it, a GET's included, and the GET AWAITS
  // that build (as the first one), so the fetch a `rec` event triggers shows the append; a change to the other record files (they
  // churn while workers run) serves the last tree and rebuilds behind it once the last build is done, a git move at most every
  // o.deliverablesTtlMs. A changed tree reaches the page as the stream's `derived` event (its
  // hash is in the stream sig). A roadmap write builds at once (rmBuild): it answers with the tree of its own append.
  const rm = new Map();
  const rmOwn = sig => sig?.split('|')[RECORD_FILES.indexOf('roadmap')];   // the item records' own file in a sig
  const rmEntry = p => { let c = rm.get(p.name); if (!c) { c = { sig: null, at: 0, val: null, busy: null, want: null, git: null }; c.first = new Promise(r => { c.land = r; }); rm.set(p.name, c); } return c; };
  // lane-state S2a (R4.7): every project's tree is wanted from the start - a lane's next stage is the roadmap's (worldOf), and until the
  // first tree is in a landed lane reads idle, "the roadmap is not read yet"; asked for by the first Lanes GET that was minutes of it
  for (const p of cx.projects) rmEntry(p);
  /** a GET: the last tree, else the build of the first tree / of an item append (started by the refresher, never here) */
  function roadmapOf(p) {
    const c = rmEntry(p);
    if (!c.val) return c.busy ?? c.first;
    return c.busy && rmOwn(c.want) !== rmOwn(c.sig) ? c.busy : c.val;
  }
  /** the refresher's test (s, g: the sigs now): an item append at once; another records change once the last build is done (the
   *  last tree serves meanwhile); a git move at most every deliverablesTtlMs */
  function rmDue(c, s, g) {
    if (rmOwn(s) !== rmOwn(c.busy ? c.want : c.sig)) return true;
    return !c.busy && (s !== c.sig || (g !== c.git && Date.now() - c.at >= (o.deliverablesTtlMs ?? 60000)));
  }
  const sigsOf = p => Promise.all([rmSig(p), gitSig(p)]);
  /** a build on the sigs s, g taken just before (sync from here: c.busy is set when it returns, so a GET right after awaits it) */
  function rmBuild(p, s, g) {
    const c = rmEntry(p);
    if (c.busy && c.want === s) return c.busy;
    c.want = s;
    c.busy = (c.busy || Promise.resolve()).then(() => kid(process.execPath, [META_CLI, 'road', 'show', '--json', ...(p.file ? ['--project', p.file] : []), '--state', p.state], { timeout: 120000 }))
        .then(out => JSON.parse(out), e => ({ project: p.name, themes: [], unplaced: [], counts: { items: 0, past: 0, present: 0, future: 0, live: 0, drift: 0, claimed: 0, idle: 0, gone: 0, unplaced: 0 }, error: 'roadmap: ' + String(e.message).slice(0, 300) }))
        .then(v => { c.val = { ...v, project: p.name }; c.sig = s; c.git = g; c.at = Date.now(); c.hash = hash(JSON.stringify({ ...v, generated: null })); if (c.want === s) c.busy = null; c.land(c.val); return c.val; });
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
    if (tree && !tree.error) await writeRoadmapViewAsync(p.state, tree, roadmapViewPath(p.state, p));   // a hand-edited view stays refused (norn road warns)
    return { ok: true, id: r.id, seq: r.seq, tree };
  }

  return {
    routes: {
      'GET /api/roadmap': async ({ url }) => {   // road-hardening S4: "All projects" = every project's tree, asked side by side (a failed one keeps its error)
        const ps = cx.pick(url, { all: true });
        await Promise.all(ps.map(rmAppended));   // an item append this GET's poll saw: its build starts now (as the refresher's), the answer awaits it
        if (url.searchParams.get('project') !== 'all') return roadmapOf(ps[0]);
        return { all: true, projects: await Promise.all(ps.map(p => Promise.resolve().then(() => roadmapOf(p)).catch(e => ({ project: p.name, themes: [], unplaced: [], counts: {}, error: 'roadmap: ' + String(e.message).slice(0, 300) })))) };
      },
      'POST /api/roadmap/*': ({ data, rest }) => roadEdit(cx.projectOf(data), rest, data),   // META-ROADMAP S3: rest = the op
    },
    refresh: async p => { const r = rm.get(p.name), sg = r && await sigsOf(p); if (r && rmDue(r, ...sg)) rmBuild(p, ...sg); },
    polled: rmAppended,
    sig: p => rm.get(p.name)?.hash ?? '-',   // the tree's content hash: a changed tree is the stream's `derived` event
    share: { treeOf: p => rmEntry(p).val },   // the last tree, never a wait (worldOf: a lane's next stage)
  };
};
