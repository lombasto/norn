// The Add a project page's routes (PLAN-W9 3.4, stage D8): the repos near (stateless: no snapshot primed), the free scan (outside the
// serial POST queue, as before), project new, the proposal and its steps (POST /api/adopt/*), and the scan cache the Context page's setup
// review reads through cx.use('adopt').factsKnown. server.mjs loads it with every module of the folder; it imports neither server.mjs nor
// another route module.
import path from 'node:path';
import { proposalOf, addRuleAsync, adoptDecideAsync, adoptApplyAsync, adoptCloseAsync, AdoptError, interviewOf, readExecutor, consentLine, ANSWER_KEYS, laneNameOf } from '../../lib/adopt.mjs';
import { readEvents, readEventsAsync, fold, recordsFile, RecordError, laneId } from '../../lib/records.mjs';
import { LaneError, lanePaths } from '../../lib/lanenew.mjs';
import { dwarfOf } from '../../lib/crew.mjs';
import { existsA, existsS, readdirA } from '../../lib/fsnap.mjs';
import { syncWork } from '../syncwork.mjs';

export default cx => {
  const { o, fail, plain, str, line, one, st, runsOf, rec, viewsA, read, home, metaRootDir, platform, projectOf, reloadProjects, settingsState, metaCli, cliFail, fwdP, track } = cx;
  // ---------- META-ADOPT A3 (SPEC meta-adopt sec. 5): the dashboard front end of `norn adopt` ----------
  // Every route is a thin call into what the CLI uses: the slow or git-heavy verbs (scan, project new, draft) run the CLI itself as a
  // child (the server never blocks on a 3 s scan), decide / apply / close call engine/lib/adopt.mjs in-process. Writes carry the page
  // token and are recorded by role dashboard; a decide names the part sha the page saw (stale = 409, nothing written).
  const keyOf = r => path.resolve(String(r)).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const projectAt = root => cx.projects.find(p => p.root && keyOf(p.root) === keyOf(root))?.name ?? null;
  // adopt-speed S1 (RM-b-82): the scan is a CLI child (1-7 s: git over the whole repo), so no GET starts one. The refresher scans each
  // project's repo once at boot (refresh) and whatever a GET asked for (want); a GET answers the kept facts, awaits a scan already running,
  // and with none kept asks the refresher and waits for it. POST /api/adopt/scan (the page's own Scan) still starts its own.
  const SCAN_MS = 600000;   // kept facts older than this are answered and scanned again behind
  const scans = new Map();   // repo root -> { at, facts | error } (+ busy while a scan runs, want: a root the refresher scans next, asked: a GET waiting)
  function scanRoot(root, { fresh = false } = {}) {
    const k = keyOf(root), c = scans.get(k);
    if (c?.busy) return c.busy;
    if (c?.facts && !fresh && Date.now() - c.at < SCAN_MS) return Promise.resolve(c.facts);
    const busy = metaCli(['adopt', 'scan', '--root', root, '--json']).then(r => {
      if (r.code) { const e = cliFail(r); scans.set(k, { at: Date.now(), error: e.message }); throw e; }
      const facts = JSON.parse(r.out); scans.set(k, { at: Date.now(), facts }); return facts;
    });
    scans.set(k, { ...(c || {}), busy, want: null, asked: null });
    c?.asked?.(busy);   // the GET that asked for it follows this scan
    return busy;
  }
  const notGit = root => `${fwdP(path.resolve(root))} is not a git repo`;   // the scan's own refusal, said without starting it
  /** the refresher's scan of a root: a folder with no .git is refused here, as the scan would refuse it (no child for it) */
  const scanStep = async root => {
    if (await existsA(path.join(root, '.git'))) return scanRoot(root);
    const k = keyOf(root), c = scans.get(k); scans.set(k, { at: Date.now(), error: notGit(root) }); c?.asked?.(Promise.reject(new Error(notGit(root))));
  };
  /** a GET's facts of a root: kept, the running scan, or the refresher's next one (asked); never a child of the request */
  async function scanOf(root) {
    const k = keyOf(root), c = scans.get(k);
    if (c?.busy) return c.busy;
    if (c && (c.facts || c.error)) { if (Date.now() - c.at >= SCAN_MS) c.want = root; if (c.error) throw new Error(c.error); return c.facts; }
    if (!(await existsA(path.join(root, '.git')))) { scans.set(k, { at: Date.now(), error: notGit(root) }); throw new Error(notGit(root)); }
    const d = scans.get(k) ?? {}; if (d.busy) return d.busy;   // the boot scan began while the stat ran
    if (!d.wait) { d.wait = new Promise(r => { d.asked = r; }); d.want = root; scans.set(k, d); }
    return d.wait;
  }
  /** a project with a proposal reads the facts its draft saw (factsKnown): no scan of its repo at boot. Read async, off the request */
  async function draftedA(p) {
    const ps = Object.values(fold(await readEventsAsync(recordsFile(p.state, 'proposal'))).items).sort((a, b) => Number(a.id.split('-').pop()) - Number(b.id.split('-').pop()));
    const f = ps.at(-1)?.data.facts; return !!f && existsA(path.join(p.state, f));
  }
  const booted = new Set();   // the projects the refresher looked at once (a project added later is looked at on its next turn)
  function refresh(p) {
    if (cx.closing) return;
    for (const c of scans.values()) if (c.want && !c.busy) { const root = c.want; c.want = null; track(scanStep(root)).catch(() => { /* kept as its error */ }); }
    if (!p.root || booted.has(p.name)) return;
    booted.add(p.name);
    track(draftedA(p).then(d => (d || cx.closing ? null : scanStep(p.root)))).catch(() => { /* the GET asks again */ });
  }
  /** what the latest proposal saw, else a scan already cached; never a new scan (the Overview asks every poll) */
  function factsKnown(p) {
    const P = existsS(p.state) ? proposalOf(p.state) : null;
    if (P?.facts_file) { try { return JSON.parse(read(path.join(p.state, P.facts_file))); } catch { /* moved: the cache */ } }
    return (p.root && scans.get(keyOf(p.root))?.facts) || null;
  }
  /** "Set it": merge.gate.cmd into project.json on the Settings write path (the version the page saw, one atomic write) */
  async function saveGate(p, cmd, version) {
    const s = settingsState(p);
    if (version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and set the gate again.');
    const merge = s.proj.merge || {};
    await cx.writeProject(p.file, JSON.stringify({ ...s.proj, merge: { ...merge, gate: { ...(merge.gate || {}), cmd } } }, null, 2) + '\n');
    reloadProjects(true);
    return { ok: true, gate: cmd, written: [p.file] };
  }
  async function adoptView(p) {
    const P = existsS(p.state) ? proposalOf(p.state) : null;
    let facts = factsKnown(p), scanError = null;
    if (!facts && p.root) { try { facts = await scanOf(p.root); } catch (e) { scanError = e.message; } }
    const pick = readExecutor(p), consent = { ...pick, cap_min: 15 };
    consent.line = consentLine({ executor: pick.executor, model: pick.model, provider: p.executors?.[pick.executor]?.base_url ? p.executors[pick.executor] : undefined }).replace(/\. Choose --read.*$/, '');
    let rd = null;
    if (P) {
      const s = st(p), runs = runsOf(s).filter(r => r.data.lane === 'adopt' && String(r.data.q ?? '').startsWith(P.id + ' read '))
        .sort((a, b) => Number(a.id.split('-').pop()) - Number(b.id.split('-').pop()));
      const r = runs.at(-1), hist = readEvents(recordsFile(p.state, 'proposal')).filter(e => e.id === P.id);
      if (r) rd = { id: r.id, dwarf: dwarfOf(r), state: r.state, executor: r.data.executor ?? null, model: r.data.model ?? null, started: r.created,
        attempt: runs.length, ingested: hist.some(h => h.ev === 'draft' && h.data?.run === r.id), drafted: hist.some(h => h.ev === 'draft' && h.data?.source === r.id) };   // a read that failed is ingested as a draft from the facts
    }
    let lane = null;
    const fp = P?.parts.find(x => x.id === 'first'), fl = fp?.applied && fp.lines.find(l => !l.already && !(fp.decision?.off || []).includes(l.id));
    if (fl) { try { const name = laneNameOf(fl.text), at = lanePaths(p, name); lane = { name, task: fl.text, worktree: fwdP(at.worktree), branch: at.branch, brief: fwdP(at.brief), exists: !!st(p).items[laneId(name, p.state)] }; } catch { /* no lane paths */ } }
    return { project: p.name, title: p.title ?? p.name, root: p.root ?? null, facts, scan_error: scanError, interview: facts ? interviewOf(facts) : [], consent,
      setup: cx.use('context').setupOf(p), proposal: P, read: rd, lane, answer_keys: ANSWER_KEYS };
  }
  /** the git repos beside the registered projects (a browser cannot hand a folder path to a local server); none yet: the home's code folders */
  async function reposNear() {   // META-DASH-ASYNC R1: listed on fs.promises
    const roots = cx.projects.map(p => p.root).filter(Boolean);
    const dirs = roots.length ? [...new Set(roots.map(r => path.dirname(path.resolve(r))))]
      : [home, ...['dev', 'code', 'src', 'projects', 'repos', 'git', 'source/repos'].map(d => path.join(home, d))];
    const out = [];
    for (const d of dirs) {
      const ents = (await readdirA(d)).filter(e => e.isDirectory() && !e.name.startsWith('.'));
      const git = await Promise.all(ents.map(e => existsA(path.join(d, e.name, '.git'))));
      for (const [i, e] of ents.entries()) {
        const r = path.join(d, e.name);
        if (git[i]) out.push({ name: e.name, path: fwdP(r), registered: projectAt(r), note: `in ${fwdP(d)}` });
      }
    }
    return out.sort((a, b) => (a.registered ? 1 : 0) - (b.registered ? 1 : 0) || a.name.localeCompare(b.name)).slice(0, 40);
  }
  const answersOf = v => {
    if (v === undefined) return {};
    if (!plain(v)) throw fail(400, 'answers must be an object');
    const a = {};
    for (const [k, x] of Object.entries(v)) {
      if (!ANSWER_KEYS.includes(k)) throw fail(400, `unknown answer ${k} (answers: ${ANSWER_KEYS.join(', ')})`);
      if (typeof x !== 'string') throw fail(400, `answer ${k} must be text`);
      if (line(x)) a[k] = line(x).slice(0, 1000);
    }
    return a;
  };
  const strList = (v, name) => { if (v === undefined) return []; if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) throw fail(400, `${name} must be a list of line ids`); return v; };
  const adoptCall = fn => {
    const map = e => {
      if (e instanceof AdoptError) return fail(/is (applied|closed)|no proposal yet/.test(e.message) ? 409 : 400, e.message);
      if (e instanceof RecordError) return fail(e.code === 2 ? 400 : 409, e.message);
      if (e instanceof LaneError) return fail(e.code === 1 ? 500 : 400, e.message);
      return e;
    };
    try { const r = fn(); return r && typeof r.then === 'function' ? r.catch(e => { throw map(e); }) : r; } catch (e) { throw map(e); }
  };
  async function adoptPost(route, data) {
    if (route === '/api/project/new') {
      if (!o.metaRoot) throw fail(409, 'this dashboard was started with explicit --project files: add a project with norn project new --root <repo>');
      const root = str(data.root, 'root', 1000);
      const r = await metaCli(['project', 'new', '--root', root, '--non-interactive', ...(data.name ? ['--name', str(data.name, 'name', 80)] : [])]);
      if (r.code) throw cliFail(r);
      reloadProjects(true);
      const name = projectAt(root);
      if (!name) throw fail(500, `project new wrote no registered project for ${fwdP(root)}: ${r.out.trim().split(/\r?\n/).at(-1)}`);
      return { ok: true, project: name, out: r.out.trim().split(/\r?\n/) };
    }
    const p = projectOf(data);
    if (route === '/api/adopt/draft') {
      if (typeof data.read !== 'boolean') throw fail(400, 'read must be true (one read-only agent run, its cost stated) or false (the free facts-only draft)');
      const answers = answersOf(data.answers), args = ['adopt', 'draft', '--project', p.file, '--state', p.state, '--as', 'dashboard',
        ...Object.entries(answers).flatMap(([k, v]) => ['--answer', `${k}=${v}`])];
      if (data.read) {
        if (data.executor !== undefined && !/^[a-z0-9][a-z0-9_.-]*$/i.test(String(data.executor))) throw fail(400, 'executor: a configured executor name');
        const r = await metaCli([...args, '--read', ...(data.executor ? ['--executor', String(data.executor)] : [])]);
        if (r.code) throw cliFail(r);
        const m = /^(ADP-[\w-]+) read (RUN-[\w-]+) started/m.exec(r.out);
        if (!m) throw fail(500, 'the read did not report its run: ' + r.out.trim());
        return { ok: true, id: m[1], run: m[2] };
      }
      const r = await metaCli([...args, '--no-read']);
      if (r.code) throw cliFail(r);
      const m = /^(ADP-[\w-]+) (opened|re-drafted)/m.exec(r.out);
      return { ok: true, id: m?.[1] ?? proposalOf(p.state)?.id ?? null, created: m?.[2] === 'opened' };
    }
    if (route === '/api/adopt/decide') {
      if (!['approve', 'skip'].includes(data.verdict)) throw fail(400, 'verdict must be approve or skip');
      if (typeof data.sha !== 'string' || !data.sha) throw fail(400, 'sha is required: the part sha the page saw');
      const P = proposalOf(p.state);
      if (!P || P.state !== 'open') throw fail(409, P ? `${P.id} is ${P.state}: start a new draft` : 'no proposal yet: draft one first');
      const x = P.parts.find(y => y.id === data.part);
      if (!x) throw fail(400, `${P.id} has no part ${data.part} (${P.parts.map(y => y.id).join(' | ')})`);
      if (x.sha !== data.sha) throw fail(409, `${P.id} ${x.id} changed since the page drew it (a new draft). Reload and review it again.`);
      const pick = data.pick === undefined ? undefined : String(data.pick);
      const r = await adoptCall(() => adoptDecideAsync(p.state, { part: x.id, verdict: data.verdict, off: strList(data.off, 'off'), on: strList(data.on, 'on'), ...(pick !== undefined ? { pick } : {}), ...(data.edits !== undefined ? { edits: data.edits } : {}), by: 'dashboard' }));
      return { ok: true, ...r, proposal: proposalOf(p.state) };
    }
    if (route === '/api/adopt/apply') {
      const r = await adoptCall(() => adoptApplyAsync(p.state, { project: p, by: 'dashboard', metaRoot: metaRootDir, work: o.syncWork ?? syncWork }));   // its link check + tree: a worker
      reloadProjects(true); await viewsA(p);
      return { ok: true, ...r, proposal: proposalOf(p.state) };
    }
    if (route === '/api/adopt/close') {
      const r = await adoptCall(() => adoptCloseAsync(p.state, { why: str(data.why ?? 'not now', 'why', 400), by: 'dashboard' }));
      return { ok: true, ...r };
    }
    if (route === '/api/adopt/rule') {   // "Write one rule": RULES.md beside project.json + rules_read_whole (never the repo)
      const r = await adoptCall(() => addRuleAsync(p, str(data.text, 'Rule', 400)));
      reloadProjects(true);
      return { ok: true, ...r };
    }
    if (route === '/api/adopt/caps') {   // "Keep the starter caps": a choice, recorded like a profile pick (the scheduler stays off)
      return rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'adopt', question: 'caps profile', choice: 'the starter caps (kept)', why: 'kept from the dashboard' } });
    }
    if (route === '/api/adopt/gate') {   // the Overview merge gate step's one click: the proposed command -> merge.gate.cmd
      if (typeof data.version !== 'string' || !data.version) throw fail(400, 'version is required: the settings version the page saw');
      return saveGate(p, str(data.cmd, 'cmd', 1000), data.version);
    }
    if (route === '/api/adopt/rehearse') {   // the first lane on the fake executor: spends nothing, shows the whole path
      const name = String(data.lane ?? ''), at = adoptCall(() => lanePaths(p, name));
      if (!st(p).items[laneId(name, p.state)]) throw fail(404, `lane ${name} does not exist`);
      return { ok: true, ...(await platform.rehearse(p, name, at.brief)) };
    }
    throw fail(404, 'Not found');
  }
  return {
    routes: {
      'GET /api/adopt': ({ url }) => adoptView(one(url)),
      'GET /api/adopt/repos': Object.assign(async () => ({ repos: await reposNear() }), { stateless: true }),
      'POST /api/adopt/scan': Object.assign(async ({ data }) => {   // META-ADOPT A3: the free look (writes nothing): facts + the interview + the project it already is
        const root = str(data.root, 'root', 1000);
        const facts = await scanRoot(root, { fresh: true });
        const pick = readExecutor(null);
        return { facts, interview: interviewOf(facts), registered: projectAt(facts.root ?? root),
          consent: { ...pick, cap_min: 15, line: consentLine(pick).replace(/. Choose --read.*$/, '') } };
      }, { free: true }),   // a 3 s scan child waits on no write: outside the serial queue
      'POST /api/project/new': ({ data }) => adoptPost('/api/project/new', data),
      'POST /api/adopt/*': ({ data, rest }) => adoptPost('/api/adopt/' + rest, data),   // serial, as every POST of the proposal was
    },
    share: { factsKnown },   // the Context page's setup gaps
    refresh,   // the boot scans and the scans a GET asked for: the refresher's children, never a request's
    close: () => { for (const c of scans.values()) c.asked?.(Promise.reject(fail(503, 'The dashboard is closing'))); },   // a GET waiting on a scan no refresher starts now: its connection would hold close()
  };
};
