// Engine dashboard server (META-GENERAL-DESIGN 6, 7, 12-S6). Port of meta/dash/server.mjs onto the engine: every tab is served
// from records / runs / transcripts of the selected project (project switcher; "all" sums the overview), every button goes
// through the records lib (D2), Settings are split machine budget vs project policy (D11). No folder discovery, no Markdown
// question parser, no process probe. Node built-ins only; 127.0.0.1 only. UI = index.html + ui.mjs (S7).
// loads: engine/dash/routes/*.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { resultPath } from '../lib/result.mjs';
import { spawn, execFile } from 'node:child_process';
import { createStore, digestOf } from '../lib/livestate.mjs';
import { withDefaults, merged } from '../lib/policy.mjs';
import { gated, gatedRead, writeProject, projectArg } from './projgate.mjs';
import { recordAsync, loadState, loadStateAsync, RecordError, KINDS, writeOrigin, homeOf as homeIdOf, laneNameIn, laneIdIn, homeOfId, HOME_RE, crewFile } from '../lib/records.mjs';
import { remoteOf, classify, cookieOf, setCookie, createPairing, devicesFile, POSTS_PER_MIN } from '../lib/remote.mjs';
import { writeViewsAsync } from '../lib/views.mjs';
import { hbPath, STALE_MS } from '../lib/runs.mjs';
import { handoffOf } from '../lib/handoffs.mjs';
import { laneIndex } from '../lib/laneindex.mjs';
import { primeAgents, runTalked } from '../lib/agents.mjs';
import { branchesFile } from '../lib/branches.mjs';
import { homeDir } from '../lib/config.mjs';
import { loadMachine, loadProject, ConfigError } from '../lib/config.mjs';
const FIRST_LANE = 'first';   // META-OOTB F-1: the lane the first-task box opens
import { speedwatch, routeKey, countsOf } from './speedwatch.mjs';
import { timingLog } from './routes/speed.mjs';
import { snap, newSnap, readText, readTextA, statS, statA, readdirA, prime, readJsonS } from '../lib/fsnap.mjs';
import { loadFolder } from '../lib/folder.mjs';
import { ledgerConfig } from '../lib/ledger.mjs';
import { loopOf } from '../lib/sync.mjs';
import { loopGitWork } from './syncwork.mjs';
import { refusalsFile } from '../lib/scope.mjs';
import { keep } from '../lib/slop/store.mjs';
import { pauseState } from '../lib/pause.mjs';
import { PAUSE_MODES, parsePause, stopsCheckins, holdsStarts } from '../lib/pausemode.mjs';
import { nornVersion, diskSha, sameSha } from '../lib/version.mjs';

const DASH = path.dirname(fileURLToPath(import.meta.url));
const META_CLI = path.join(DASH, '..', 'bin', 'norn.mjs');
const STREAM_MAX = 16;   // the open state streams (one per tab; the chat rides it: controller-window L2) a dashboard holds
// W9D1 (PLAN-W9 3.4): a page's routes, its refresher step and what it shares live in its module of routes/, loaded by folder (this file
// names none, so two lanes on two pages share no line here). o.routes: a test's list in loadFolder's shape
const ROUTES = await loadFolder(new URL('./routes/', import.meta.url));
/** list: [{ name, file, mod }]; cx: the core's services -> { mods (each module's built table + its file), routeOf(method, route) ->
 *  { run, rest } | null }. A module is built once, on its first cx.use or here; a `path/*` key takes the rest of the path. A key in two
 *  modules, a use of a name no module has, or a ring of uses while building stops the start, naming the files; a stop closes the
 *  modules already built (their timers). */
function routeModules(list, cx) {
  const by = new Map(list.map(m => [m.name, m])), built = new Map(), table = new Map();
  cx.use = name => { const m = by.get(name); if (!m) throw new Error(`cx.use('${name}'): no route module ${name}.mjs`);
    if (!built.has(name)) { built.set(name, null); built.set(name, { ...m.mod.default(cx), file: m.file }); }
    const b = built.get(name); if (!b) throw new Error(`cx.use('${name}'): a ring of uses while building ${m.file}`); return b.share ?? {}; };
  try {
    const mods = list.map(m => (cx.use(m.name), built.get(m.name)));
    for (const m of mods) for (const [k, run] of Object.entries(m.routes ?? {})) { if (table.has(k)) throw new Error(`createDashboard: the route ${k} is in ${table.get(k).file} and in ${m.file}`); table.set(k, { run, file: m.file }); }
    const routeOf = (method, route) => { const k = `${method} ${route}`, x = table.get(k); if (x) return { run: x.run, rest: '' };
      for (const [w, y] of table) if (w.endsWith('/*') && k.startsWith(w.slice(0, -1))) return { run: y.run, rest: k.slice(w.length - 1) };
      return null; };
    return { mods, routeOf };
  } catch (e) { for (const b of built.values()) b?.close?.(); throw e; }
}
export const TABS = ['lanes', 'runs', 'spend', 'slop', 'tests', 'code', 'context', 'records', 'ledger', 'docs', 'dwarves', 'roadmap', 'settings'];
const hash = s => createHash('sha256').update(s).digest('hex');
// dash-speed S11c (PLAN-S11.md 4, DEC-b-388): a JSON GET answer's ETag is the hash of its body without the top-level clock stamps, so two
// answers that differ only in when they were built share it; a GET that names it gets 304 and no body. By content, so it cannot be stale.
// The stamps are serialised apart and put back last: the body is serialised once and the hash reads all of it but them
const STAMPS = ['now', 'at', 'ms', 'cached', 'generated'], tagOf = b => `"${createHash('sha1').update(b).digest('base64url')}"`;
/** a JSON GET answer's body and its etag -> { b, etag } */
export function bodyOf(data) {
  const st = data && Object.getPrototypeOf(data) === Object.prototype ? STAMPS.filter(k => data[k] !== undefined) : [];
  if (!st.length) { const b = JSON.stringify(data); return { b, etag: tagOf(b) }; }
  const rest = { ...data }, s = {}; for (const k of st) { s[k] = rest[k]; delete rest[k]; }
  const r = JSON.stringify(rest), x = JSON.stringify(s);
  return { b: r === '{}' ? x : `${r.slice(0, -1)},${x.slice(1)}`, etag: tagOf(r) };
}
const fail = (status, message) => Object.assign(new Error(message), { status });
const plain = o => o !== null && typeof o === 'object' && !Array.isArray(o);
const iso = () => new Date().toISOString();
const line = s => String(s).replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
// META-DASH-ASYNC R1 (DEC-338): a request runs inside its snapshot (snap, lib/fsnap.mjs): the files and records folds it needs are read up front
// on fs.promises (primeFor), so the handler's own reads are memory lookups and a stalled syscall delays only its own request, never
// the event loop. read() outside a snapshot (CLI-shaped callers: a POST after its write, a timer) is the sync form.
const read = (p, fallback = '') => { const t = readText(p); return t === null ? fallback : t; };
/** the async read: missing -> fallback; the text lands in the request's snapshot (a second read() of it is a lookup) */
const readA = async (p, fallback = '') => { const t = await gatedRead(p, () => readTextA(p)); return t === null ? fallback : t; };
async function tail(p, count) {
  const text = await readA(p, null);
  if (text === null) return [];
  return text.replace(/\r/g, '').replace(/\n$/, '').split('\n').slice(-count);
}
const str = (v, name, max) => { if (typeof v !== 'string' || !line(v) || v.length > max) throw fail(400, `${name} must contain 1-${max} characters`); return line(v); };


// dash-close-kids S1 (RM-b-107): a killed child is done at its `exit`, not at its `close`. A grandchild that holds its stdio keeps `close`
// away for as long as it lives (on Windows the Git\cmd wrapper's inner git.exe, left suspended when the wrapper is killed ~100-150 ms
// after its spawn), and close() waited on it with no bound. At `exit` its three streams are destroyed: that brings `close` (measured),
// so kids empties and the loop holds no pipe of it. A git child on Windows younger than KID_YOUNG_MS runs to that age or its own end
// first (git's reads end in ~0.3 s): killed in that window, the wrapper leaves its git.exe suspended for good. Only git: the node
// children (the refresher's CLIs) have no wrapper, and a wait for them added ~0.45 s to every fixture's close (NOTES-S1 of the lane)
const KID_YOUNG_MS = 500, born = new WeakMap(), wrapped = c => process.platform === 'win32' && /^git(\.exe)?$/i.test(path.basename(c.spawnfile));
/** end child c (sig: its kill signal) -> resolves at its close, which its exit brings; a child that never spawned has nothing to end */
const endKid = (c, sig) => new Promise(r => { if (!c.pid) return r(); c.once('close', r);
  const cut = () => { for (const s of [c.stdin, c.stdout, c.stderr]) s?.destroy(); };
  if (c.exitCode !== null || c.signalCode !== null) return cut();
  c.once('exit', cut); const young = wrapped(c) ? KID_YOUNG_MS - (Date.now() - born.get(c)) : 0;
  if (young <= 0) return c.kill(sig);
  const t = setTimeout(() => c.kill(sig), young); c.once('exit', () => clearTimeout(t)); });
function run(exe, args, { input, timeout = 25000, kids, ...o } = {}) {
  return new Promise((resolve, reject) => {
    let child, stdout = '', stderr = '', settled = false;
    const finish = (e, v) => { if (settled) return; settled = true; clearTimeout(timer); e ? reject(e) : resolve(v); };
    const timer = setTimeout(() => { if (child) endKid(child, 'SIGKILL'); finish(fail(504, 'Child process timed out')); }, timeout);
    try { child = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...o }); } catch (e) { finish(e); return; }
    born.set(child, Date.now()); kids?.add(child); child.on('close', () => kids?.delete(child));
    child.stdout.on('data', b => { stdout += b.toString('utf8'); });
    child.stderr.on('data', b => { stderr = (stderr + b.toString('utf8')).slice(-16000); });
    child.on('error', finish); child.stdin.on('error', () => {});
    // killed and not timed out: only close() kills a child
    child.on('close', code => (code === 0 ? finish(null, stdout) : finish(child.killed ? fail(503, 'The dashboard closed: its child was killed') : fail(502, `Process exited ${code}: ${stderr.slice(-1000) || stdout.slice(-1000)}`))));
    child.stdin.end(input ?? '');
  });
}
// The real side effects; tests inject their own. tick = detached `norn tick --project <file>` (the scheduler's own entry).
function nativePlatform() {
  return {
    tick: async p => { const c = spawn(process.execPath, [META_CLI, 'tick', '--reason', 'dashboard', '--project', p.file], { detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); return { pid: c.pid }; },
    setInterval: async m => ({ ok: false, error: `scheduler not changed: run "norn sched install" for ${m} min` }),
    // Rehearse first (free): the lane's brief on the fake executor, detached (its run shows on Runs / Lanes)
    rehearse: async (p, lane, brief) => { const c = spawn(process.execPath, [META_CLI, 'run', '--executor', 'fake', '--lane', lane, '--brief', brief, '--project', p.file, '--state', p.state], { detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); return { pid: c.pid }; },
  };
}

/**
 * o: { projects [loadProject objects], machine (loadMachine object), budgetFile (machine local/budget.json), platform?, quietFile?,
 *      projectsDir?, codexDir?, liveUsage?, metaRoot?, env?, registered? }
 * With metaRoot the dashboard may start with ZERO projects (Add a project is the first screen) and, unless registered
 * is false (explicit --project files), re-reads the registered list from machine.json when it changes.
 */
export function createDashboard(o) {
  let projects = o.projects || [];
  if (!projects.length && !o.metaRoot) throw new Error('createDashboard: no projects (and no metaRoot to add one)');
  const metaRootDir = o.metaRoot ?? (o.budgetFile ? path.resolve(path.dirname(o.budgetFile), '..') : null);
  const cliEnv = { ...(o.env ?? process.env), ...(o.metaRoot ? { META_ROOT: o.metaRoot } : {}) };
  const machine = o.machine || {}, home = machine.home || homeDir();
  const projectsDir = o.projectsDir ?? machine.claude?.projects_dir ?? path.join(home, '.claude', 'projects');
  const codexDir = o.codexDir ?? path.join(home, '.codex', 'sessions');
  const platform = o.platform ?? nativePlatform(), token = randomBytes(24).toString('hex');
  // inbox-live S4: boot marks this start - the page and the state stream's hello carry it, so a page loaded before a restart knows it is
  // older (and renews its token from its own origin: GET /api/token); a restart makes a new token, as before
  const boot = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const postsPerMin = o.remotePostsPerMin ?? POSTS_PER_MIN, writes = new Map();
  const cache = new Map();
  let mutation = Promise.resolve();
  const serial = fn => { const next = mutation.then(fn); mutation = next.catch(() => {}); return next; };
  const firstP = () => projects[0] ?? null;
  const noProject = () => fail(409, 'No project yet: Add a project first (the dashboard opens on it; or norn project new --root <repo>)');
  // META-ADOPT A3: the project list re-read from machine.json when it changed (Add a project, norn project new / remove elsewhere);
  // explicit --project files are re-loaded one by one (an adopt apply writes merge.gate / rules_read_whole into project.json)
  const machineFile = metaRootDir ? path.join(metaRootDir, 'local', 'machine.json') : null;
  // RM-a-73: the signature is machine.json's mtime:size AND each registered project.json's (regFiles, from the last load) - an adopt apply
  // from the CLI or a docs key added by hand changes only project.json, and a stale copy's Set it would overwrite the real gate
  let machineSig = null, regFiles = [];
  // META-CONTROLLER C6 (SPEC sec. 5): dash.remote on = a host allow-list + the proxy's identity header + paired devices; off (null) = as before.
  // remote-header S2: live, so no switch needs a restart - setRemote takes dash.remote at start, after the page's own Turn on / off, and when
  // machine.json changes on disk (norn remote setup / off --apply beside a running dashboard: a stat at most once a second, on a request).
  // The pairing stays once made: turned off and on again, the paired devices need no new code.
  let remote = null, remoteRaw = null, pairing = null, remoteAt = 0, remoteSig = null;
  const setRemote = raw => { remote = metaRootDir ? remoteOf({ dash: { remote: raw } }) : null; remoteRaw = raw ?? null; if (remote) pairing ??= createPairing({ file: devicesFile(metaRootDir) }); };
  const remoteWatch = async () => { if (!machineFile || Date.now() - remoteAt < 1000) return; remoteAt = Date.now();
    const s = await fs.promises.stat(machineFile).catch(() => null), sig = s ? s.mtimeMs + ':' + s.size : '-'; if (sig === remoteSig) return; remoteSig = sig;
    try { if (s) setRemote(JSON.parse((await fs.promises.readFile(machineFile, 'utf8')).replace(/^\uFEFF/, '')).dash?.remote); } catch { /* a half-written or bad file keeps the last config; its next change is read */ } };
  setRemote(machine.dash?.remote); const s0 = machineFile && fs.statSync(machineFile, { throwIfNoEntry: false }); remoteSig = s0 ? s0.mtimeMs + ':' + s0.size : '-';   // none yet: its first write is a change
  const sigOf = stats => stats.map(x => (x ? x.mtimeMs + ':' + x.size : '-')).join(' ');
  function reloadProjects(force = false) {
    try {
      if (o.metaRoot && o.registered !== false && machineFile) {
        const ms = statS(machineFile); if (!ms) throw Object.assign(new Error('no machine.json'), { code: 'ENOENT' });
        if (!force && sigOf([ms, ...regFiles.map(statS)]) === machineSig) return;
        const m = loadMachine(machineFile, { meta: o.metaRoot }), files = m.projects.map(x => x.config), sig = sigOf([ms, ...files.map(statS)]);   // stat before load: a write between is seen next time
        const next = m.projects.map(x => { try { return loadProject(x.config, { home: m.home, meta: o.metaRoot }); } catch { return null; } }).filter(Boolean);
        machineSig = sig; regFiles = files; projects = next; return;
      }
      if (force) projects = projects.map(p => { try { return loadProject(p.file, { home, meta: metaRootDir ?? undefined }); } catch { return p; } });
    } catch (e) { if (!(e instanceof ConfigError) && e.code !== 'ENOENT') throw e; }
  }
  /** META-DASH-ASYNC R1: reloadProjects for a GET (/api/projects): the stats and, when machine.json or a registered project.json changed,
   *  its text and the projects' files on fs.promises (the stats land in the snapshot, so reloadProjects' own are hits) */
  async function reloadProjectsA() {
    if (!(o.metaRoot && o.registered !== false && machineFile)) return;
    const x = await statA(machineFile); if (!x || sigOf([x, ...await Promise.all(regFiles.map(statA))]) === machineSig) return;
    await readTextA(machineFile);
    try { await prime({ files: loadMachine(machineFile, { meta: o.metaRoot }).projects.map(q => q.config) }); } catch (e) { if (!(e instanceof ConfigError)) throw e; }
    reloadProjects();
  }

  const pick = (url, { all = false } = {}) => {
    if (!projects.length) throw noProject();
    const n = url.searchParams.get('project') ?? firstP().name;
    if (n === 'all') { if (!all) throw fail(400, 'Choose one project for this tab'); return projects; }
    const p = projects.find(x => x.name === n);
    if (!p) throw fail(404, `Unknown project ${n}`);
    return [p];
  };
  const one = url => pick(url)[0];
  // st(p): the request snapshot's fold (primed on fs.promises by primeFor) - the sync loadState only outside a snapshot
  const st = p => snap.getStore()?.folds.get(p.state) ?? loadState(p.state);
  const viewsA = async p => writeViewsAsync(p.state, await stAsync(p), p.views || {}, { role: 'dashboard' });
  const hbAge = p => id => { const x = statS(hbPath(p.state, id)); return x ? Date.now() - x.mtimeMs : Infinity; };
  // the live hand-off state (handoffs.mjs handoffOf, one home): wrote = the run's own result.json says HANDOFF, written since its start
  // (result.mjs readResult's rule); talked = its session's first model event (agents.mjs runTalked, the tree's tail cache)
  const wroteHandoff = p => id => { const j = readJsonS(resultPath(p.state, id)), r = st(p).items[id];
    return !!r && j?.run === id && j.outcome === 'handoff' && Date.parse(j.at) >= Date.parse(r.created) - 2000; };
  const hoHooks = p => ({ wrote: wroteHandoff(p), talked: id => runTalked(cx.use('runs').txRun(st(p).items[id]), { projectsDir, codexDir, cache }) });
  const hoOf = (p, r) => handoffOf(r, st(p).items, hoHooks(p));
  // the same outside a request (the feed head polls on a timer): the fold, then the chain's result files and session tails on fs.promises
  async function hoOfA(p, r) {
    const s = await stAsync(p), chain = [r], { txFind, txRun } = cx.use('runs');
    for (let x = r; x?.resume?.next && s.items[x.resume.next] && !chain.includes(s.items[x.resume.next]);) chain.push(x = s.items[x.resume.next]);
    await Promise.all([prime({ files: chain.map(x => resultPath(p.state, x.id)) }), txFind(chain).then(() => primeAgents(chain.map(txRun), { projectsDir, codexDir, cache }))]);
    return hoOf(p, r);
  }
  // strip-speed S1 (RM-b-82): a fold's runs once per fold - the fold is a new object after any append (the store's memo), so the WeakMap
  // never answers from before a write; the filter over every item was 25 ms of each warm /api/strip (asked 5 times an answer). Frozen:
  // every caller shares the one array, so a caller that would sort it in place throws instead of reordering the others' view
  const runsK = new WeakMap(), runsOf = s => runsK.get(s) ?? runsK.set(s, Object.freeze(Object.values(s.items).filter(i => i.kind === 'run'))).get(s);
  // RM-46 S3 (SPEC 3.3, 4.7): a synced project's row of another home = { home } (its "on b" chip) + the pending events on it, each with
  // the primary that has not committed it yet ("answered on a, pending b"); an own row or a solo project adds nothing
  function foreign(p, s, id) {
    const h = homeIdOf(p.state);
    if (!h) return {};
    const w = homeOfId(id, h.bare_home), pd = s.pending?.[id] || [];
    return { ...(w && w !== h.id ? { home: w } : {}), ...(pd.length ? { pending: pd.map(e => ({ ev: e.ev, home: e.home, ts: e.ts, primary: w })) } : {}) };
  }
  // a lane name another home wrote (its own x) as this home types it (b/x)
  const laneFrom = (p, id, lane) => { const h = homeIdOf(p.state); return !h || typeof lane !== 'string' ? lane : laneNameIn(laneIdIn(lane, homeOfId(id, h.bare_home)), h.id); };
  // dash-speed S5 (PLAN.md 2.1): one state store per project (livestate.mjs) over every event log a GET reads: the records files, the
  // crew store, relay and each other home's records files / relay / copies (S13: every shared kind's file under homes/<h>, not
  // records.jsonl alone - a fold of the roadmap, the mail or the waivers read the other home's log sync in a request at each change
  // of the own one, and a memoised fold did not see an append to a log no store followed). A poll reads only the appended bytes; the folds over them are
  // memoised by their versions (loadState), so a GET reads no log. Polled by every GET (a write is read back at once), by the
  // stream hub's 1 s poll, and with no hub by its own 1 s timer; rebuilt when the homes listing changes (a new home's files to follow)
  const RECORD_FILES = [...new Set(Object.values(KINDS).map(k => k.file || 'records'))];
  // CI-47296009694: what reads or writes under a state dir outside a request - a store poll, a refresher step, the refresher's children
  // (`norn deliverables --state` writes its cache there; plan, road, git) - is tracked: close() starts none more, awaits the reads and
  // kills and awaits the children. One left running held the dir open on Windows, and the fixture's rmSync of it failed EPERM.
  let closing = false;
  const inflight = new Set(), track = pr => { const d = () => inflight.delete(pr); inflight.add(pr); pr.then(d, d); return pr; };
  const kids = new Set(), shut = () => Promise.reject(fail(503, 'The dashboard is closing'));
  const kid = (exe, args, opt) => (closing ? shut() : gated(projectArg(args), () => (closing ? shut() : run(exe, args, { ...opt, kids }))));   // closing again: it may have waited out a write
  const PKEY = '\u0000progress:', pview = f => ({ get: () => cache.get(PKEY + f), set: (_f, v) => cache.set(PKEY + f, v) });
  // W9D1 (PLAN-W9 3.4): the route modules, built before any timer starts, so one that stops the start leaves nothing running. cx is what
  // the core hands each: a service declared further down is reached through a call (built now, it would be read before its line), the
  // project list through a getter (reloadProjects replaces it: a copy goes stale at Add a project)
  const cx = { o, fail, hash, kid, writeProject, track, pick, one, st, stAsync, runsOf, hbAge, viewsA, wroteHandoff, hoOfA, metaCli, readA, iso, line, projectsDir, codexDir, cache, metaRootDir, META_CLI, RECORD_FILES,
    hoHooks, foreign, machineFile, run, PKEY, pview, ixOf: p => ixOf(p), pauseOfP: p => pauseOfP(p), rec: (p, ev) => rec(p, ev),
    get projects() { return projects; }, projectOf: d => projectOf(d), stCached: p => stCached(p), policyOf: p => policyOf(p), cliFail: r => cliFail(r),
    firstP, laneFrom, platform, str, tail, FIRST_LANE, pausedFiles: p => pausedFiles(p), refusedOf: p => refusedOf(p), fwdP: r => fwdP(r), get speed() { return speed; }, get ver() { return ver; },
    machine, home, read, reloadProjects, reloadProjectsA, pauseView: ps => pauseView(ps), settingsState: p => settingsState(p),
    token, boot, get remote() { return remote; }, get pairing() { return pairing; }, get remoteRaw() { return remoteRaw; }, setRemote, listenPort: () => server.address()?.port, kids, statSig: f => statSig(f), pollStore: p => pollStore(p), hooks: (k, ...a) => hooks(k, ...a), primeFor: ps => primeFor(ps), timingView: () => timingView(),   // files, remote, stream, speed
    get syncL() { return syncL; }, startSyncLoop: m => startSyncLoop(m),   // Settings > Sync starts the loop after a join applied
    get closing() { return closing; }, cliEnv, hoOf, plain, STREAM_MAX,   // the scan starts no worker once closing; the chat's env, hand-offs and stream cap
    asRefresher: fn => asRefresher(fn), rmSig: p => rmSig(p), gitSig: p => gitSig(p) };
  const { mods, routeOf } = routeModules(o.routes ?? ROUTES, cx), hooks = (k, ...a) => mods.filter(m => m[k]).map(m => m[k](...a));
  const stores = new Map();   // p.state -> { store, homes (the listing it follows), polled (ms) }
  const logsOf = (p, hs) => [...RECORD_FILES.map(f => path.join(p.state, f + '.jsonl')), crewFile(p.state), path.join(p.state, 'relay.jsonl'),
    ...hs.flatMap(h => [...[...RECORD_FILES, 'relay'].map(f => path.join(p.state, 'homes', h, f + '.jsonl')), ...RECORD_FILES.map(f => path.join(p.state, 'homes', h, 'copy', f + '.jsonl'))])];
  async function storeOf(p) {
    const hs = (await fs.promises.readdir(path.join(p.state, 'homes'), { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory() && HOME_RE.test(d.name)).map(d => d.name).sort().join(',');
    let c = stores.get(p.state);
    // closing: a store built now would follow logs no close() ends, so none is - but the answer in flight is still finished (CI-47307635360:
    // a 503 here failed the GET the restart had to finish): it reads the store it has (closed, it reads nothing: the fold reads the files) or an empty one
    if (closing) return c ?? { store: createStore() };
    if (c?.homes !== hs) { c?.store.close(); c = { store: createStore({ files: logsOf(p, hs ? hs.split(',') : []) }), homes: hs, polled: 0 }; stores.set(p.state, c); }
    return c;
  }
  const pollStore = p => track((async () => { const c = await storeOf(p); c.polled = Date.now(); await c.store.poll(); return c.store; })());
  const storeTimer = setInterval(() => { for (const p of projects) if (Date.now() - (stores.get(p.state)?.polled ?? 0) >= 1000) pollStore(p).then(() => Promise.all(hooks('polled', p))).catch(() => { /* the next poll retries */ }); }, 1000);
  storeTimer.unref?.();
  for (const p of projects) pollStore(p).catch(() => { /* the timer retries */ });   // the stores at start
  // the parity check (PLAN.md 2.1), every o.parityMs (10 min): each store's fold against a plain read of its logs up to the store's
  // offsets, in a Worker (store.parity). parity() takes the offsets at the call, and the fold here is read in the same tick: no poll
  // between them. A mismatch: the store goes (storeOf builds a new one at the next poll), every tab of the project refetches and a
  // `parity` breach opens in dash-speed.jsonl (it clears clear_h after the last mismatch).
  async function parity() {
    const out = [];
    for (const p of projects) {
      const c = stores.get(p.state); if (!c) continue;
      const theirs = c.store.parity(p.state), mine = digestOf(loadState(p.state));
      if (mine === await theirs) continue;
      if (stores.get(p.state) === c) { c.store.close(); stores.delete(p.state); }
      cx.use('stream').streams.reset(p.name); out.push({ project: p.name, store: mine, disk: await theirs });
      speed.event('parity', { value: 1, limit: 0, unit: 'n', project: p.name });   // S2's breach: the strip, the Inbox and /api/speed say the store drifted
    }
    return out;
  }
  const parityTimer = setInterval(() => track(parity()).catch(() => { /* a failed check (a worker error) retries at the next */ }), o.parityMs ?? 600000); parityTimer.unref?.();
  // the records fold outside a request (the feed head asks every poll): the store's memoised fold
  const stCached = p => snap.getStore()?.folds.get(p.state) ?? loadState(p.state);
  // lanes-speed: the fold's lane index (laneindex.mjs), built once per fold - safe because an append folds a NEW object (never edited)
  const ixs = new WeakMap(), ixOf = p => { const s = st(p); let x = ixs.get(s); if (!x) ixs.set(s, x = laneIndex(s.items)); return x; };
  const statSig = f => fs.promises.stat(f).then(x => x.mtimeMs + ':' + x.size, () => '-');
  /** the fold: the store's memo (loadStateAsync primes only the small files no store holds); lands in the request snapshot */
  async function stAsync(p) {
    const sn = snap.getStore(), hit = sn?.folds.get(p.state); if (hit) return hit;
    const s = await loadStateAsync(p.state);
    sn?.folds.set(p.state, s);
    return s;
  }
  /** a GET's snapshot, read concurrently on fs.promises: per project the core's files (the records fold and its files' stats, project.json, the
   *  homes listing, the PAUSED records, home.json) and each module's prime(p, folded: the fold's promise), and the machine budget */
  const primeFor = ps => Promise.all(ps.flatMap(p => { const folded = pollStore(p).then(() => stAsync(p));
    return [folded, ...hooks('prime', p, folded), readA(p.file), readdirA(path.join(p.state, 'homes')),
      prime({ files: [...pausedFiles(p), path.join(p.state, 'home.json')], stats: [...RECORD_FILES.map(f => path.join(p.state, f + '.jsonl')), p.state] })]; })
    .concat(o.budgetFile ? [readA(o.budgetFile, '{}')] : []));
  const pausedFiles = p => [path.join(path.dirname(path.resolve(p.state)), 'PAUSED'), path.join(p.state, 'PAUSED')];
  // RM-37: the pause in force (pausemode.mjs, read through the snapshot) + what waits because of it: the queued runs it holds, the runs asked to
  // pause, the paused hand-offs; the modes and their one-line effects (the header's pause menu)
  const pauseOfP = p => { for (const f of pausedFiles(p)) { const raw = readText(f); if (raw !== null) return parsePause(raw, f); } return null; };
  const pauseView = ps => {
    const p = ps.find(x => pauseOfP(x)) ?? null, pz = p ? pauseOfP(p) : null, runs = ps.flatMap(x => runsOf(st(x)).filter(r => r.state === 'queued' || pauseState(r)).map(r => ({ ...r, project: x.name })));   // strip-speed S1: only the runs it counts are copied (every run was 16 ms of each /api/strip)
    const row = r => ({ run: r.id, lane: r.data.lane ?? null, project: r.project, stage: r.data.stage ?? null });
    return { pause: pz ? { ...pz, project: p.name, says: PAUSE_MODES[pz.mode].says, checkins: stopsCheckins(pz) } : null,
      modes: Object.entries(PAUSE_MODES).map(([mode, m]) => ({ mode, ...m })),
      waiting: { held: holdsStarts(pz) ? runs.filter(r => r.state === 'queued').length : 0, asked: runs.filter(r => pauseState(r) === 'asked').map(row),
        handoffs: runs.filter(r => pauseState(r) === 'handoff').map(row) } };
  };

  // ---------- budget (machine) + policy (project) ----------
  function budgetRaw() { return read(o.budgetFile, '{}'); }
  function projectRaw(p) { return read(p.file); }
  function settingsState(p) {
    const braw = budgetRaw(), praw = projectRaw(p);
    const budget = JSON.parse(braw || '{}'), proj = JSON.parse(praw);
    return { budget, proj, view: merged(budget, proj.policy), version: hash(braw + '\n\u0000\n' + praw) };
  }
  // the effective settings from the files (the request's snapshot), never the project loaded at start: every reader follows a save
  const policyOf = p => withDefaults(settingsState(p).view);

  // ---------- tab data ----------
  // the sigs are stat'ed async: the refresher runs beside a request, and a sync stat blocks the loop it shares (dash-async-census)
  const rmSig = async p => (await Promise.all(RECORD_FILES.map(f => statA(path.join(p.state, f + '.jsonl')).then(s => s ? s.mtimeMs + ':' + s.size : '-')))).join('|');
  // guard-speed S1 (RM-b-82): scope/refusals.jsonl, which the Guard, Records and Docs answers read, is followed in memory by its appended
  // bytes (lib/slop/store.mjs): a GET stats it. dash-speed S13 read it whole on each change - every few answers on a live machine
  const refusedOf = p => keep('refused ' + p.state, [refusalsFile(p.state)], rows => rows.filter(r => r && Date.parse(r.at) >= 0));   // every refusal, oldest first
  // dash-speed S5 (PLAN.md 2.2): no GET and no stream kick starts a process. ONE machine-wide refresher, at boot and every o.refreshMs
  // (1 s), starts every child: per project the origin's repo once, the deliverables every deliverablesTtlMs; the roadmap and the plan once a page asked (rmDue;
  // the plan on a records change or a git move - branches.json, the repo's ref files: their mtime - at most every planTtlMs), and the
  // instruction scan's worker once asked. It runs in its own snapshot, flagged, so a test can tell its starts from a request's.
  const gitSig = async p => (await Promise.all([branchesFile(p.state), ...(p.root ? ['refs/heads', 'refs/remotes/origin', 'packed-refs'].map(f => path.join(p.root, '.git', f)) : [])].map(f => statA(f).then(s => s?.mtimeMs ?? '-')))).join('|');
  // S13: one step per loop turn. A start blocks the loop for its spawn (40-100 ms each on Windows) and the boot run made two per
  // project in one turn: 160-300 ms of stall right after a start (dash-speedwatch's 90 ms case read it as a loop breach)
  // perf-decay D1: each step runs under its name (speed.step), so a loop stall with no request in flight names the step that ran
  const turn = () => new Promise(r => setImmediate(r));
  async function refresh() {
    speed.step('agents', () => cx.use('runs').sampleAgents());
    await speed.step('spend', () => cx.use('spend').refreshSpend()); if (closing) return;   // once per turn, not per project: the kept spend is machine-wide
    for (const p of [...projects]) for (const [name, step] of [['deliverables', () => cx.use('lanes').refreshDlv(p)], ...mods.filter(m => m.refresh).map(m => [path.basename(m.file, '.mjs'), () => m.refresh(p)]),
      ['plan', async () => { const { plans, refreshPlan } = cx.use('lanes'), c = plans.get(p.name); if (!c || c.busy) return; const basis = await rmSig(p) + '#' + await gitSig(p); if (!c.at || (c.basis !== basis && Date.now() - c.at > (o.planTtlMs ?? 30000))) refreshPlan(p, c, basis); }]]) { if (closing) return; speed.step(`${name} ${p.name}`, step); await turn(); }
  }
  const asRefresher = fn => { const s = newSnap(); s.refresher = true; return snap.run(s, fn); }, refreshIn = () => track(asRefresher(refresh)).catch(() => { /* a step threw: the next tick runs them again */ });
  const refresher = setInterval(refreshIn, o.refreshMs ?? 1000); refresher.unref?.();
  setImmediate(refreshIn);   // the boot run
  async function body(req) {
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw fail(415, 'Use application/json');
    const chunks = []; let size = 0;
    for await (const b of req) { size += b.length; if (size > 32768) throw fail(413, 'Request body too large'); chunks.push(b); }
    let data; try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail(400, 'Invalid JSON'); }
    if (!plain(data)) throw fail(400, 'Request body must be an object'); return data;
  }
  const projectOf = data => { if (!projects.length) throw noProject(); const p = projects.find(x => x.name === (data.project ?? firstP().name)); if (!p) throw fail(404, `Unknown project ${data.project}`); return p; };
  // META-DASH-ASYNC R1 (option a): a POST's record write + its views on fs.promises (recordAsync / writeViewsAsync)
  const rec = async (p, ev) => { try { const r = await recordAsync(p.state, ev); await viewsA(p); return { ok: true, id: r.id, seq: r.seq }; } catch (e) { if (e instanceof RecordError) throw fail(409, e.message); throw e; } };
  const fwdP = r => String(r).replace(/\\/g, '/');
  // dash-speed S5: a child CLI's appends are not this process's writes (no dirty mark): the stores poll once it exits, so the route
  // reads them at once (an adopt draft, then a close that reads the new proposal)
  function metaCli(args, { timeout = 120000, env = null } = {}) {
    return gated(projectArg(args), () => new Promise(resolve => {
      execFile(process.execPath, [META_CLI, ...args], { env: env ? { ...cliEnv, ...env } : cliEnv, timeout, windowsHide: true, maxBuffer: 32 << 20 }, (e, out, errText) =>
        Promise.all([...stores.values()].map(c => c.store.poll())).catch(() => { /* the next poll retries */ })
          .then(() => resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: String(out || ''), err: String(errText || '') })));
    }));
  }
  // a CLI refusal -> its one error line; "exists / already / is open|applied|closed / no proposal / REFUSED" are conflicts (409)
  const cliFail = r => {
    const msg = (/^REFUSED: (.*)$/m.exec(r.out)?.[1]) || (/^error: (.*)$/m.exec(r.err)?.[1]) || (r.err || r.out).trim().split(/\r?\n/)[0] || `exit ${r.code}`;
    return fail(r.code === 4 || /already registered|exists: never|is open|is applied|is closed|no proposal|one open proposal/.test(msg) ? 409 : r.code === 2 ? 400 : 500, msg);
  };

  // a remote device's request runs inside writeOrigin (records stamp via remote:<device>); cleared when it ends (no stamp leaks into
  // later work it started). Remote off: no context at all. Read per request: setRemote may switch it between two. The machine.json check is
  // not awaited: the request is registered in this same turn (a loop stall names it, a close that begins next waits for it, PR #606 CI);
  // a change on disk switches the requests after it
  const snapped = (req, res, store) => snap.run(newSnap(), () => serve(req, res, store));
  const handler = (req, res) => { remoteWatch(); if (!remote) return snapped(req, res, null); const store = { via: null }; return writeOrigin.run(store, () => snapped(req, res, store)).finally(() => { store.via = null; }); };
  async function unpaired(req, res, send, route, who) {   // a remote device that is not paired: the pairing page and the claim, nothing else
    if (req.method === 'GET' && route === '/') return send(200, await readA(path.join(DASH, 'pair.html')), 'text/html; charset=utf-8');
    if (req.method === 'POST' && route === '/api/remote/claim') {
      if (req.headers.origin !== who.origin) throw fail(403, 'Cross-origin request refused');
      const data = await body(req), r = await pairing.claim(data.code, { name: data.name, login: who.login });
      res.setHeader('Set-Cookie', setCookie(r.cookie));
      return send(200, { ok: true, device: r.device });
    }
    throw fail(403, 'Pair this device first: on the desktop dashboard open Settings > Notifications > Reach Norn from your phone > Pair a device');
  }
  // dash-latency: the server's own timings, always on and cheap. Every answer carries Server-Timing (app = ms in this process, prime =
  // the snapshot read of a GET); a request over o.slowMs (1 s; the SSE streams excepted) and an event-loop stall over o.stallMs
  // (250 ms: every request waited that long) go to a ring of the last 100 (GET /api/timing) and <norn>/local/dash-timing-<port>.jsonl. A
  // stall names the requests that ran in its window: one of them blocked the loop (a sync build), or the box starved this process.
  // A-21: one file per listening port, so a second dashboard (a lane's own, a test's) never mixes into the live one's; before listen: the ring only
  const timingFile = () => { const port = server.address()?.port; return metaRootDir && port ? path.join(metaRootDir, 'local', `dash-timing-${port}.jsonl`) : null; };
  const timing = timingLog(timingFile, o.speedEvalMs);   // the ring and its file, appended on the minute and at close (routes/speed.mjs)
  const timingView = () => ({ slow: timing.slow, stalls: timing.stalls, slow_ms: o.slowMs ?? 1000, stall_ms: o.stallMs ?? 250, file: timingFile(), file_lost: timing.lost, file_error: timing.error });   // GET /api/timing (routes/speed.mjs)
  // dash-speed S2: the loop delay, the budgets and the breaches (speedwatch.mjs); its loop histogram replaces the 100 ms stall timer,
  // and a stall row still names the requests in flight (timing.recent). o.speedEvalMs 0 / o.speedClock / o.speedMemory: a test drives the
  // evaluation and plants the memory
  const speed = speedwatch({ file: metaRootDir ? path.join(metaRootDir, 'local', 'dash-speed.jsonl') : null, clock: o.speedClock, evalMs: o.speedEvalMs, memory: o.speedMemory,
    stallMs: o.stallMs, onStall: e => timing.note('stalls', e), inFlight: () => timing.recent, rssMb: () => firstP() && policyOf(firstP()).dash_memory_mb });
  // norn-version S1: /api/strip's `version` is the code this process runs (nornVersion caches its first read); the disk's HEAD is read
  // once a minute off the request path (a git child per request would break the dash-speed budgets) and a newer one is `update`
  const nornRoot = o.nornRoot, ver = { ...nornVersion(nornRoot), update: null }, verT = setInterval(() => diskSha(nornRoot).then(d => { ver.update = d && ver.sha && !sameSha(d, ver.sha) ? d : null; }), o.versionEveryMs ?? 60000); verT.unref();
  function timed(req, res) {
    const r = { url: `${req.method} ${String(req.url).slice(0, 160)}`, t0: performance.now(), t1: null, prime: null, bytes: null, snap: snap.getStore() };
    timing.recent.push(r); if (timing.recent.length > 50) timing.recent.shift(); speed.check();
    res.on('finish', () => { r.t1 = performance.now(); const ms = r.t1 - r.t0, sse = String(res.getHeader('content-type') ?? '').startsWith('text/event-stream'); speed.check();
      if (ms > (o.slowMs ?? 1000) && !sse)
        timing.note('slow', { at: new Date().toISOString(), url: r.url, ms: Math.round(ms), prime: r.prime === null ? null : Math.round(r.prime), status: res.statusCode });
      if (!sse && req.method === 'GET' && (res.statusCode < 300 || res.statusCode === 304)) { const u = new URL(req.url, 'http://x');   // S11c: a 304 built the answer as a 200 did: judged alike
        speed.answer(routeKey(u.pathname), { ms, bytes: r.bytes, ...(res.statusCode === 304 ? { nm: true } : {}), ...countsOf(r.snap) }, u.pathname); } });
    // dash-process P2: the counts are read, so the ring keeps no snapshot: 50 of them held every file text they read (41 MB, NOTES.md P1);
    // close, after finish or for an answer cut short, so an aborted request's snapshot goes too
    res.once('close', () => { r.snap = null; });
    return r;
  }
  // CI-46573686249: a closing dashboard serves nothing more. A connection kept alive past close() (its request was in flight) took the
  // open page's stream reconnect, the old server held that stream open and its close never ended: the answer in flight is finished, then
  // its connection ends; a request that still comes in on a kept one is cut, so the page connects anew - to the dashboard that listens now (closing: by the stores)
  const serve = async (req, res, store) => {
    if (closing) return void req.socket.destroy();
    res.on('finish', () => { if (closing) req.socket.end(); });
    const tr = timed(req, res);
    const send = (status, data, type = 'application/json; charset=utf-8') => {
      res.setHeader('Server-Timing', `app;dur=${(performance.now() - tr.t0).toFixed(1)}${tr.prime === null ? '' : `, prime;dur=${tr.prime.toFixed(1)}`}`);
      const json = type.startsWith('application/json'), { b, etag } = json && status === 200 && req.method === 'GET' ? bodyOf(data) : { b: json ? JSON.stringify(data) : data, etag: null };
      if (etag) { res.setHeader('ETag', etag); if (req.headers['if-none-match'] === etag) { tr.bytes = 0; res.writeHead(304); return void res.end(); } }   // the page holds this body (S11d sends the etag)
      tr.bytes = Buffer.byteLength(b); res.writeHead(status, { 'content-type': type }); res.end(b); };
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      const local = String(req.socket.localAddress ?? '').replace(/^::ffff:/, '');
      if (local !== '127.0.0.1') throw fail(403, 'Interface not served'); // 127.0.0.1 only: a phone comes in through the tunnel agent's local connection (C6, DEC-140 supersedes the game project's dashboard rule for this dashboard)
      const host = `127.0.0.1:${req.socket.localPort}`;
      let who = { remote: false };
      if (remote) who = classify(req.headers, remote, host);   // C6: the Host / Origin allow-list + the identity header (403s)
      else if (req.headers.host !== host) throw fail(403, 'Use the 127.0.0.1 dashboard address');
      if (!who.remote && req.headers.origin && req.headers.origin !== `http://${host}`) throw fail(403, 'Cross-origin request refused');
      if (req.headers['sec-fetch-site'] === 'cross-site') throw fail(403, 'Cross-site request refused');
      const url = new URL(req.url, `http://${host}`), route = url.pathname;
      if (who.remote) {
        const dev = pairing.verify(cookieOf(req.headers), who.login);
        if (!dev) return await unpaired(req, res, send, route, who);
        who.device = dev; await pairing.touch(dev.id); store.via = `remote:${dev.id}`;
      }
      if (req.method === 'GET') {
        const hit = routeOf('GET', route);   // every GET is a module's; one that reads no project state says stateless (no snapshot)
        if (!hit) throw fail(404, 'Not found');
        if (route.startsWith('/api/') && !hit.run.stateless) {   // the snapshot of the projects this GET reads (fs.promises, concurrently); a route that reads every project says so
          const want = url.searchParams.get('project') ?? firstP()?.name, t = performance.now();
          await primeFor(hit.run.every || want === 'all' ? projects : projects.filter(x => x.name === want));
          tr.prime = performance.now() - t;
        }
        // one that answered itself (an event stream, a file of its own type: q.send) is not sent again
        const v = await hit.run({ url, rest: hit.rest, req, res, send, who }); return res.headersSent || res.destroyed ? undefined : send(200, v);
      }
      if (req.method !== 'POST') throw fail(405, 'Method not allowed');
      if (req.headers['x-dash-token'] !== token) throw Object.assign(fail(403, 'Missing dashboard token. Reload the page.'), { body: { stale_token: true } });   // stale_token: the page renews it (GET /api/token) and sends once more
      if (who.device) {   // C6: a paired phone's write names its Origin (CSRF) and is rate-limited per device
        if (req.headers.origin !== who.origin) throw fail(403, 'Cross-origin request refused');
        const now = Date.now(), w = writes.get(who.device.id);
        if (!w || now - w.t >= 60000) writes.set(who.device.id, { t: now, n: 1 });
        else if (++w.n > postsPerMin) throw fail(429, 'Too many writes from this device: wait a minute');
      }
      const data = await body(req);
      // W9D8: a module's POST that says free (chat, check-in, adopt scan, notify test, pairing) runs outside the serial queue; via = the paired device
      const hit = routeOf('POST', route); if (!hit) throw fail(404, 'Not found');
      const q = { data, rest: hit.rest, via: store?.via, who }; send(200, await (hit.run.free ? hit.run(q) : serial(() => hit.run(q))));
    } catch (e) { if (!res.headersSent) send(e.status ?? 500, { error: e.message, ...(e.body || {}) }); else res.end(); }
  };
  const server = http.createServer(handler);
  server.requestTimeout = 300000; server.headersTimeout = 15000;
  // close also stops a running account refresh and instructions rebuilds: their workers write the state-dir cache, so a caller
  // that removes the state after close (the test fixtures' temp dirs) never races them (ENOTEMPTY under load)
  // RM-46 S4 (multi-home SPEC 4.3): the sync loop - ls-remote every 30 s + the optional doorbell; its publish and pass run as norn CLI
  // children, so this event loop never blocks. Off without machine.json ledger.remote; the loop itself idles until a project is synced.
  // CI-47386958707: those children run through kid (none starts once closing) and close() awaits the loop's running step: a publish left
  // running wrote <root>/ledger.git under the caller's rmSync (ENOTEMPTY on Windows)
  // Its ls-remote / for-each-ref run in the sync worker (syncwork.mjs op 'git'): on this thread their git starts and sync reads landed
  // inside a warmed GET on CI (strip-speed census, run 47686043796)
  let syncL = null;
  // NORN-UI-SYNC: also after a set up / join applied from Settings (m = the machine.json it wrote): the loop starts at once
  const startSyncLoop = (m = machine) => { const cfg = machineFile ? ledgerConfig(m, { metaRoot: metaRootDir, machineFile }) : null;
    if (cfg?.remote) { syncL = loopOf(cfg, { cli: args => kid(process.execPath, [META_CLI, ...args], { env: cliEnv, timeout: 120000 }).then(out => ({ code: 0, out, err: '' }), e => ({ code: 1, out: '', err: e.message })),
      git: loopGitWork }); syncL.start(); } };
  startSyncLoop();
  const close = async () => { closing = true; const looped = syncL?.stop(); clearInterval(verT); clearInterval(storeTimer); clearInterval(refresher); clearInterval(parityTimer); const ended = hooks('close');
    while (inflight.size) await Promise.allSettled([...inflight]);   // a read that ends may start the next (a poll's roadmap rebuild): none past closing
    await Promise.all([...stores.values()].map(c => c.store.close())); await looped; await Promise.all([...kids].map(c => endKid(c)));
    await speed.stop(); await timing.close();
    await Promise.all(ended);   // the modules' workers and streams (spend's account refresh, context's instruction-scan workers, the controller's chat processes and streams)
    return new Promise(r => { if (!server.listening) return r(); server.close(r); server.closeIdleConnections(); }); };
  // kids: the children close() ends - a fixture's done() that runs out its bound names them
  return { server, token, boot, timing, kids, feeds:cx.use('runs').feeds, streams: cx.use('stream').streams, close, speed, parity, staleMs: STALE_MS, accountRefresh: () => cx.use('spend').accountRefresh() };
}
