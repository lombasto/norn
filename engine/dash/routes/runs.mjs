// The Runs page's routes (PLAN-W9 3.4, stage D2): the run tree (GET /api/agents), a run's live feed (GET /api/feed, an event stream the
// handler answers itself), stop / requeue / pause, and what they stand on: the transcript finder, the CPU and process samples (the CPU
// timer starts with the module, its close hook ends it and the feeds), the closure context. server.mjs loads it with every module of the
// folder and calls the default export once per dashboard with the core's context cx; the core and the pages not moved yet take its share
// through cx.use('runs'). It imports neither server.mjs nor another route module.
import fs from 'node:fs';
import path from 'node:path';
import { resultPath } from '../../lib/result.mjs';
import { createFeeds, decodeCursor } from '../feed.mjs';
import { briefItems } from '../activity.mjs';
import { laneStages, notesFiles, stageNotes, statedTicks } from '../../lib/progress.mjs';
import { RecordError, homeOf as homeIdOf, copyItemsAsync, RUN_ID_RE } from '../../lib/records.mjs';
import { ADAPTERS, harnessOf } from '../../lib/harness/index.mjs';
import { queueOf } from '../../lib/queueorder.mjs';
import { requeueRunAsync } from '../../lib/requeue.mjs';
import { stopRunAsync } from '../../lib/stop.mjs';
import { STALE_MS, hbPath } from '../../lib/heartbeat.mjs';
import { noteCpuA, cpuLogFile, loadPath, cpuTotals, busyPct } from '../../lib/cpu.mjs';
import { parseIntent } from '../../lib/stopintent.mjs';
import { isWorker, speedWords } from '../../lib/speed.mjs';
import { subListA, subOneA, subRows, teamSpeedA } from '../../lib/subagents.mjs';
import { loadDeliverables, mayDeliver } from '../../lib/deliverables.mjs';
import { fixFacts } from '../../lib/prcache.mjs';
import { lanesState, takenOver } from '../../lib/lanestate.mjs';
import { agentsTree, primeAgents, RUN_WINDOWS, RUN_PARTS, windowMs, stopOf, endedAt } from '../../lib/agents.mjs';
import { runClosure, actedOn } from '../../lib/closure.mjs';
import { listProcsAsync } from '../../lib/strays.mjs';
import { agentSessions } from '../../lib/agentprocs.mjs';
import { testOwner } from '../../lib/derelict.mjs';
import { findTranscriptA } from '../../lib/harness/claude.mjs';
import { branchesFile, branchesView, viewKeysA } from '../../lib/branches.mjs';
import { ctxView } from '../../lib/ctxlimit.mjs';
import { tickLockRule } from '../../lib/tick.mjs';
import { runHarness } from '../../lib/executors.mjs';
import { doerOf, lanePinsAsync } from '../../lib/crew.mjs';
import { snap, newSnap, readText, existsS, statS, prime } from '../../lib/fsnap.mjs';
import { guardChips } from '../../lib/guard.mjs';
import { runCounts, countsLine } from '../../lib/runcount.mjs';
import { GUARD_WORDS } from '../../lib/checkinguards.mjs';
import { LIVE } from '../../lib/runchain.mjs';
import { withRefusals } from '../../lib/scope.mjs';
import { pickHalf, nearEndMin, pauseState } from '../../lib/pause.mjs';
import { runLine, wordable } from '../../lib/savings.mjs';
export default cx => {
  // the factory runs before the core's stores and timers exist: it sets up its own state only; the services declared further down in
  // the core are calls on cx, the project list a getter, and another page (lanes) is asked through cx.use at the call
  const { o, fail, kid, track, pick, one, st, stAsync, stCached, runsOf, policyOf, wroteHandoff, hoOfA, hbAge, viewsA, metaCli, cliFail, readA, iso, line, projectsDir, codexDir, cache, metaRootDir } = cx;
  const lanes = () => cx.use('lanes');
  // RM-39: each run's progress against its brief, pace, why slow and alarms in words (progress.mjs). The files are read on
  // fs.promises first (the brief, NOTES, every session's transcript - tailed into the shared cache under its own key), then the
  // derivation runs on what was read. CPU = the os.cpus() deltas between two samples, null before the second. dash-speed S6: a timer
  // samples every o.cpuMs (15 s) and appends to cpu.jsonl on fs.promises; a GET only reads cpuPct. Sampled inside the GET, the sample
  // and its sync append + trim ran in every lanes / agents / home / overview answer once per 15 s. Not more often: os.cpus() costs
  // real time on a loaded Windows box (a browser test saw 2 s of it in 23 s, unthrottled)
  let cpuPrev = null, cpuPct = null;
  const cpuSample = () => {
    const t = cpuTotals();
    if (cpuPrev && t.all > cpuPrev.all) { cpuPct = busyPct(cpuPrev, t); if (metaRootDir) track(noteCpuA(cpuPct, 'dash', { file: cpuLogFile(metaRootDir) })); }   // close() awaits it
    cpuPrev = t;
  };
  cpuSample(); const cpuTimer = setInterval(cpuSample, o.cpuMs ?? 15000); cpuTimer.unref?.();
  // a run that reads "stalled" may be in one long background test: its live child processes say so (progress.mjs testRunning). The
  // listing costs seconds on Windows, so it is never awaited: a stalled run starts a refresh (at most every 30 s) and the next read
  // of the dash uses it (null at first, like the CPU sample)
  let procsAt = 0, procsNow = null, procsBusy = false;
  // S13: a request only says it wants the listing (procsWant) and reads the last one; the refresher's tick takes it (sampleAgents)
  let procsWant = 0;
  const procsSample = () => { procsWant = Date.now(); return procsNow; };
  // the header's worker pool (UI redesign item 1): the Claude Code / Codex CLI sessions on this machine, Norn's and the others
  // (agentprocs.mjs), from a listing taken in the background at most once a minute (it also refreshes procsSample's); a request
  // reads the last count (null until the first lands). Norn's pids: every project's live run heartbeats + this dashboard. A test
  // never lists the machine's real processes (its fixture injects o.listProcs). S13: the listing is a process start (PowerShell on
  // Windows), so the refresher takes it, never a request: /api/strip made 1-2 starts a minute through agentsSample
  const listAgents = o.listProcs ?? (testOwner(o.env ?? process.env) ? null : listProcsAsync);
  // header-agents S2: a sample that is not there says why (agentsWhy: the listing off in a test, not taken yet = null, the failed
  // sample's error) - the live dashboard's count stayed null for good with no reason: hb/ holds the supervisor's `.sweep` stamp
  // (no JSON), its parse threw inside the read's own handler and sank every sample. So: only the *.hb files, each parsed on its own.
  let agentsAt = 0, agentsNow = null, agentsBusy = false, agentsWhy = listAgents ? null : 'process listing is off in a test';
  const hbPids = async p => { const dir = path.join(p.state, 'hb'), names = (await fs.promises.readdir(dir).catch(() => [])).filter(n => n.endsWith('.hb'));
    return (await Promise.all(names.map(n => fs.promises.readFile(path.join(dir, n), 'utf8').then(x => { const h = JSON.parse(x); return [h?.pid, h?.supervisor_pid]; }).catch(() => [])))).flat().filter(Number.isInteger); };
  const agentsSample = () => agentsNow;
  /** the refresher's step: the agents listing once a minute; between two, the plain listing a stalled run asked for, at most every 30 s */
  function sampleAgents() {
    if (listAgents && !agentsBusy && Date.now() - agentsAt >= 60000) {
      agentsBusy = true;
      Promise.all([listAgents(), Promise.all(cx.projects.map(hbPids))]).then(([ps, pids]) => {
        if (!ps.length) throw new Error('the process listing came back empty');   // listProcsAsync's answer to a failed listing: no counted zero
        agentsNow = agentSessions(ps, { norn: new Set([process.pid, ...pids.flat()]) }); agentsWhy = null; procsNow = ps; procsAt = Date.now(); })
        .catch(e => { agentsWhy = `the sample failed: ${e?.message ?? e}`; /* the pool keeps the last count; the next tick a minute on lists again */ }).finally(() => { agentsAt = Date.now(); agentsBusy = false; });
    } else if (!procsBusy && procsWant > procsAt && Date.now() - procsAt >= 30000) { procsBusy = true; listProcsAsync().then(ps => { procsNow = ps; procsAt = Date.now(); procsBusy = false; }); }
  }
  /** the sample as headcount.mjs takes it: { sample, why, at (when it was last taken or last failed) } */
  const agentsState = () => { const sample = agentsSample(); return { sample, why: agentsWhy, at: agentsAt ? new Date(agentsAt).toISOString() : null }; };
  // dash-speed S13: a session's transcript is found once. findTranscript stats <sid>.jsonl under every folder of the Claude projects dir
  // (511 on home b), and the run tree, the speed line, the progress line and the spend each asked per run, per answer: most of
  // /api/agents' time, a fifth of /api/lanes'. A found path is kept (a transcript never moves); a running run's miss is asked again at
  // most every 5 s, an ended run's never. txRun hands a run to those readers with the path as data.transcript, the field they read first.
  const txs = new Map();   // session id -> { file } | { at (the miss), final }
  const txNeeds = r => r?.kind === 'run' && !!r.data?.session_id && !r.end?.transcript && !r.data.transcript && !['cli', 'agy', 'codex'].includes(runHarness(r.data));
  const txFind = runs => Promise.all(runs.filter(txNeeds).map(async r => { const sid = r.data.session_id, c = txs.get(sid);
    if (c && (c.file || c.final || Date.now() - c.at < 5000)) return;
    const f = await findTranscriptA(projectsDir, sid); txs.set(sid, f ? { file: f } : { at: Date.now(), final: r.state !== 'running' }); }));
  const txRun = r => { const f = txNeeds(r) ? txs.get(r.data.session_id)?.file : null; return f ? { ...r, data: { ...r.data, transcript: f } } : r; };
  const transcriptOf = async r => r.end?.transcript || r.data?.transcript || (txNeeds(r) ? (await txFind([r]), txs.get(r.data.session_id)?.file ?? null) : null);
  // readable-text S4: an ended run's own summary line (norn done --summary, kept on its end) for the run document's Result block
  const said = r => (r?.end?.summary && r.state !== 'running' ? { summary: r.end.summary } : {});
  // home-speed S2: the tree's nodes as agentsTree builds them (the transcripts found and tailed on fs.promises first). The Runs page puts
  // its rows on them (agents); the Home's Now column reads them alone (nowOf)
  const runsFor = (all, id) => { const by = new Map(all.map(r => [r.id, r])), keep = new Set([id]);
    for (let r = by.get(id); by.has(r?.resume?.next) && !keep.has(r.resume.next); r = by.get(r.resume.next)) keep.add(r.resume.next);
    return all.filter(r => keep.has(r.id) || (r.data?.role === 'helper' && r.data.parent === id) || r.data?.critique?.of === id); };
  // runs-size S2a: only = one run's id (GET /api/run) - its records cut to the run, its helpers and the runs its node reads (its plan
  // review: the critique chip; the runs its hand-off went on to: its next step) before any transcript is found or tailed
  async function treeOf(p, win, part, only = null) {
    const all = only ? runsFor(runsOf(st(p)), only) : runsOf(st(p)); await txFind(all.filter(r => r.state === 'running' || (part !== 'live' && Date.now() - Date.parse(r.updated) <= (win || 7200000)))); const runs = all.map(txRun);
    await primeAgents(runs, { projectsDir, codexDir, cache, window: win, part });   // META-DASH-ASYNC R1: the tree's files on fs.promises first
    return { runs, tree: agentsTree(runs, { projectsDir, codexDir, cache, window: win, part, policy: policyOf(p).policy, wrote: wroteHandoff(p) }) };
  }
  // home-speed S2: the Home's Now column - each running run's minutes, context and hand-off step (run id -> { ran_min, ctx, handoff }).
  // What agents() puts on the same nodes (the closure context with its branchesView keys, the lane rows and cards, progress, speed,
  // guard chips) the Home never shows: it was most of the Home's first call (1.08 s live) and ~20 ms of each warm one
  const nowOf = async p => new Map((await treeOf(p, undefined, 'live')).tree.map(n => [n.id, { ran_min: n.ran_min, ctx: n.ctx, handoff: n.handoff }]));
  // sv: the project's stored savings reading (spend's savedOf, read once per request; GET /api/run's), or null: no saved line
  // only: one run's id (GET /api/run) - the tree built from its cut records, and its node alone gets the progress, closure, speed and savings
  async function agents(p, win, { homes = false, part = null, cl = null, sv = null, only = null } = {}) {   // homes: + the other homes' runs (the Runs page; the map keeps its own); part: RUN_PARTS
    const { progressOf, primeBriefs, withDriver, rowsOf, worldOf, stopSaid, cardOf } = lanes();   // Lanes' views
    const gc = guardChips(p.state);   // META-GUARD R1: the open / ruled usage alarms of a run = chips on its node
    const { runs, tree: t0 } = await treeOf(p, win, part, only), tree = only ? t0.filter(n => n.id === only) : t0, byId = new Map(runs.map(r => [r.id, r]));
    // META-CHECKIN-GUARDS R1: the moves a guard refused this run (its run `refuse` events) - a plain row each on the tab
    const refused = id => (byId.get(id)?.history || []).filter(h => h.ev === 'refuse').map(h => ({ ts: h.ts, guard: h.data.guard, words: GUARD_WORDS[h.data.guard] ?? h.data.guard, why: h.data.why, lane: h.data.lane ?? null, stage: h.data.stage ?? null, answers: h.data.answers ?? null }));
    // RM-39: a worker run's progress line + the lane overview card on its Lane cell (the lane's row data, this run's progress)
    const pg = await progressOf(p, tree.map(n => n.id), id => tree.find(n => n.id === id)?.ctx ?? null), names = new Set(tree.map(n => n.lane).filter(Boolean));
    await primeBriefs(p, [...names]);   // the lane card's driver reads the lanes' briefs: on fs.promises first
    const rows = new Map(names.size ? withDriver(p, rowsOf(p, { all: true, pick: (_l, name) => names.has(name) })).map(l => [l.name, l]) : []);
    // RM-46 S3: the other homes' runs from their read-only copies - running, queued, or ended inside the window; no feed, no actions
    const now = Date.now(), away = (homes ? await copyItemsAsync(p.state, 'run') : []).filter(r => (LIVE.includes(r.state) ? part !== 'history' : part !== 'live' && (!win || now - Date.parse(r.updated) <= win)) && !takenOver(r, runs))   // a stage this home took over waits nowhere
      .map(r => ({ id: r.id, ...doerOf(r), kind: r.data.kind ?? 'worker', role: r.data.role ?? null, executor: r.data.executor ?? null, model: r.data.model ?? null, effort: r.data.effort ?? null,
        lane: r.data.lane ?? null, stage: r.data.stage ?? null, state: r.state, outcome: r.state === 'exited' ? r.history.findLast(h => h.ev === 'end')?.data?.outcome ?? null : null,
        ...(stopSaid(r) ? { stop: stopSaid(r) } : {}), ...(r.state === 'queued' ? { queued: r.created } : { started: r.created }), ended: LIVE.includes(r.state) ? null : endedAt(r) ?? r.updated, project: p.name, home: r.home, readonly: true, children: [], ...said(r) }));
    // worker-speed: a worker run's tok/s and wall split (a live one: its last 10 min) - the same transcript tail, its own cache key;
    // subfeed SUB1: its subagents' requests and tool time counted in (subagents.mjs teamSpeedA), so a delegating run is not 100 % idle.
    // runs-size S2b: a part's ended rows carry no speed (endedRow; GET /api/run says it): a part folds its running runs only
    const sp = new Map(await Promise.all(tree.filter(n => isWorker(byId.get(n.id)) && (!part || n.state === 'running')).map(async n => [n.id, await teamSpeedA(byId.get(n.id), { projectsDir, cache, now })])));
    const speedOf = id => { const s = sp.get(id), w = s?.last10 ?? s; return s?.requests ? { line: speedWords(w), rolling: !!s.last10, tok_s: w.tok_s, pct: w.pct } : null; };
    // lane_acts: what can be done to the run's lane (lanestate.mjs `acts`; an archived lane has no row here and no act) - its
    // finished run row offers Archive lane: an act, never advice
    const cx = cl ?? await closureCtx(p), acts = new Map(lanesState(worldOf(p)).map(x => [x.lane, x.acts])), closureOf = n => { const r = byId.get(n.id), c = mayDeliver(r) ? runClosure(r, cx) : null;
      return c ? { closure: c, ...(acts.get(r.data?.lane)?.length ? { lane_acts: acts.get(r.data.lane) } : {}) } : {}; };
    // savings S3b (SAVINGS.md 7.3 / 7.4): an ended worker run's line - a running one is left out until it ends; a check-in is no work run.
    // runs-size S2b: only GET /api/run hands in sv (DEC-b-575: the drawer's answer says it; no /api/agents row carries it)
    const ok = wordable(sv), savedLine = n => (ok && n.ended && isWorker(byId.get(n.id)) ? { saved: runLine(sv, n.id, n) } : {});
    return [...tree.map(n => { const rf = refused(n.id), g = pg.get(n.id), pz = pauseState(byId.get(n.id), st(p).items), l = n.lane && n.kind !== 'checkin' ? rows.get(n.lane) : null, v = speedOf(n.id), c = closureOf(n), stop = stopSaid(byId.get(n.id), c.closure?.followed);
      return { ...n, ...(stop ? { stop } : {}), project: p.name, ...(gc.has(n.id) ? { guard: gc.get(n.id) } : {}), ...(rf.length ? { refused: rf } : {}), ...(g ? { progress: g } : {}), ...(pz ? { pause: pz } : {}), ...(v ? { speed: v } : {}),
        ...(l ? { lane_card: cardOf({ ...l, stage: n.stage }, g) } : {}), ...c, ...said(byId.get(n.id)), ...savedLine(n) }; }), ...away];
  }
  // run-closure S4: the closure context (closure.mjs) of a project - the records, branches.json (one read), its branchesView rows, the
  // deliverables, the live runs, the acted-on run ids. No git, no file read per row.
  // dash-speed S1b: kept per project until an input changes - lanes, agents, home and overview each built it, and branchesView was most
  // of their time. The key: the fold object by identity (a records change folds a NEW one), the branches.json text, the live ids, the
  // deliverables, which lane worktrees exist (branchesView reads all five); at most a minute old (its ages are in days; `now` is fresh per ask)
  const ctxMemo = new Map();
  async function closureCtx(p) {
    const text = await readA(branchesFile(p.state), 'null'), s = st(p), items = s.items, runs = runsOf(s).filter(r => r.state === 'running'), live = new Set(runs.filter(r => hbAge(p)(r.id) < STALE_MS).map(r => r.id)), dlvs = Object.values(loadDeliverables(p.state));
    const wts = Object.values(items).filter(i => i.kind === 'lane' && i.state !== 'archived' && i.data?.worktree).map(i => i.data.worktree);
    await prime({ stats: wts });
    const key = [text, [...live].sort().join(' '), JSON.stringify(dlvs), wts.map(w => (existsS(w) ? 1 : 0)).join('')].join('\n'), m = ctxMemo.get(p.state), pr_rows = lanes().worldOf(p).dlv_rows.rows;   // GitHub's answers, as the Lanes rows have them: their own memo, never this one's minute
    if (m && m.s === s && m.key === key && Date.now() - m.cx.now < 60e3) return { ...m.cx, pr_rows, now: Date.now() };
    let facts = null; try { facts = JSON.parse(text); } catch { facts = null; }
    // dash-process P5: its paths' canonical keys read on fs.promises first - keyed sync inside the build they were 2.2 s of 248 s of loop
    const view = branchesView({ facts, items, live, dlvs, project: p.name, home: homeIdOf(p.state)?.id ?? null, exists: existsS, keys: facts ? await viewKeysA(facts, items) : undefined });
    const cx = { items, facts, view, rows: view.rows, dlvs, pr_rows, live, cited: actedOn(Object.values(items)), home: homeIdOf(p.state), now: Date.now() };   // home: another home's lane is never ready here
    ctxMemo.set(p.state, { s, key, cx }); return cx;
  }
  // SPEC 2.3: the ended worker runs past the window whose work needs a look (dirty, lost, off main), from the records and branches.json only
  // (no transcript): oldest first, at most LOOK_MAX; the last one listed carries look_more (the page's "n more": the client keeps only the tree)
  const LOOK = ['dirty', 'lost', 'off-main'], LOOK_MAX = 50;
  const lookRuns = (p, cx, seen) => runsOf(st(p)).filter(r => mayDeliver(r) && !seen.has(r.id)).map(r => [r, runClosure(r, cx)]).filter(([, c]) => c && LOOK.includes(c.state))
    .map(([r, c]) => ({ id: r.id, ...doerOf(r), agent: r.data.agent ?? null, priority: r.data.priority ?? null, kind: r.data.kind ?? 'worker', executor: r.data.executor ?? null, model: r.end?.model ?? r.data.model ?? null,
      effort: r.end?.effort ?? r.data.effort ?? null, lane: r.data.lane ?? null, stage: r.data.stage ?? null, state: r.state, outcome: r.end?.outcome ?? null, stop: lanes().stopSaid(r, c.followed) ?? stopOf(r), started: r.created, ended: endedAt(r),
      project: p.name, children: [], closure: c, look: true, ...said(r) }));
  // runs-size S1 (RM-b-81): each node carried its dwarf's whole 14-layer look - five dwarves said 189 times in a 24 h answer. A node
  // (any depth) and a queue entry name the dwarf by id, the answer says each once (dwarves, as GET /api/lanes): the first look it meets
  // stays (another home's run has none). Only the answer: agents() keeps its nodes whole (the boot build, the Home's nowOf)
  function dwarvesOnce(tree, queue) {
    const dwarves = {}, who = d => { if (!d) return null; dwarves[d.id] = { ...d, ...dwarves[d.id] }; return d.id; };
    const one = x => ('dwarf' in x ? { ...x, dwarf: who(x.dwarf) } : x), node = n => ({ ...one(n), ...(n.children ? { children: n.children.map(node) } : {}) });   // a subagent node has no dwarf key: none added
    return { tree: tree.map(node), queue: queue && queue.map(one), dwarves };
  }
  // runs-size S2c (PLAN-S2 3.3): a lane's card is the same on each of its rows but for `stage`, which the page makes from the row (cardOf:
  // its stage and run id when it has progress) - 20 cards were 10 lanes live. A part says each card once, by project (two projects may
  // name a lane alike) and lane; its nodes carry none. Only the answer: agents() keeps the card on its nodes (GET /api/run, the boot build)
  function cardsOnce(tree) {
    const lane_cards = {};
    const out = tree.map(({ lane_card: c, ...n }) => { if (c) { const { stage, ...card } = c; (lane_cards[n.project] ??= {})[n.lane] = card; } return n; });
    return { tree: out, lane_cards };
  }
  // runs-size S2b (PLAN-S2 2, 3.2): an ended row of /api/agents carries what the closed row paints, its Lane cell's hover card included
  // (the checklist, Pace, Why and alarms: owner Q1 a). The drawer loads the rest - the closure's own commits, worktree and check time,
  // speed, saved, the Facts keys, a subagent's words - from GET /api/run. Lists of the keys that stay: a key added to a node later stays
  // off the rows until it is named here. A running or queued row is whole (the live part repaints its drawer); agents() keeps every node whole
  const ROW = ['id', 'project', 'dwarf', 'kind_word', 'agent', 'priority', 'kind', 'executor', 'lane', 'stage', 'model', 'effort', 'state', 'outcome', 'stop', 'dod', 'dod_ready',
    'started', 'ended', 'acts', 'handoff', 'guard', 'pause', 'lane_acts', 'look', 'look_more', 'home', 'readonly', 'role'];   // role: another home's helper (runKindOf)
  const PROG = ['line', 'done', 'total', 'items', 'alarms'], PACE = ['budget_min', 'handoffs', 'words'], CLOSURE = ['state', 'mark', 'words', 'reviewed', 'followed'], BRANCH = ['exists', 'ahead', 'behind'], CHILD = ['id', 'kind', 'state'];
  const keep = (x, ks) => Object.fromEntries(ks.filter(k => k in x).map(k => [k, x[k]]));
  const liveRow = n => LIVE.includes(n.state);
  function endedRow(n) {
    const g = n.progress, c = n.closure;
    return { ...keep(n, ROW), ...(n.children ? { children: n.children.map(k => keep(k, CHILD)) } : {}),   // a helper child of an ended root ended too
      ...(g ? { progress: { ...keep(g, PROG), ...(g.pace ? { pace: keep(g.pace, PACE) } : {}), ...(g.slow?.line ? { slow: { line: g.slow.line } } : {}) } } : {}),
      ...(c ? { closure: { ...keep(c, CLOSURE), branch: c.branch ? keep(c.branch, BRANCH) : null } } : {}) };
  }
  // agents-speed S1 (RM-b-82): the Runs answer's cold work - every transcript of the default window tailed into the cache, the closure
  // context with its branchesView keys, the lanes' rows and briefs - done once per project at boot by the refresher (its step, in a
  // snapshot of its own, flagged as the refresher's so the census does not count it as a request), not by the page's first GET: that
  // took 1.2-1.9 s after a restart against 60 ms warm. Nothing is answered from it: every GET still builds its answer from the records
  // and the files (the tails read on from their offsets, the memos keyed on the fold), so a write is in the next answer. A GET that comes
  // while it runs waits for it rather than tail the same transcripts a second time beside it
  const warm = new Map();   // project state dir -> the boot build's promise (kept once settled: it runs once per project)
  const warmA = p => { if (!warm.has(p.state)) { const s = newSnap(); s.refresher = true;
    warm.set(p.state, track(snap.run(s, () => cx.primeFor([p]).then(() => agents(p, windowMs('2h'), { homes: true })))).then(() => {}, () => { /* the page's first GET builds it */ })); } };
  const warmed = ps => Promise.all(ps.map(p => warm.get(p.state)));
  // a running tick: tick.mjs's lock rule (a dead holder's lock is free at once, else the age rule)
  const lockFreshA = p => { const f = path.join(p.state, 'tick.lock'); return Promise.all([fs.promises.stat(f), fs.promises.readFile(f, 'utf8')]).then(([s, t]) => 'held' in tickLockRule(t, s.mtimeMs), () => false); };
  function lockFresh(p) { const f = path.join(p.state, 'tick.lock'), x = statS(f), t = x && readText(f); return t != null && 'held' in tickLockRule(t, x.mtimeMs); }

  // ---------- live feed: SSE per run through the run's harness adapter feed() ----------
  const FEED_MAX = 4, feeds = createFeeds({ pollMs: o.feedPollMs ?? 2000, lingerMs: o.feedLingerMs ?? 10000, max: FEED_MAX });
  const commits = new Map();   // worktree -> git log -1 (read-only, cached 30 s, async: never blocks a poll)
  // CI-47312402564: asked by the feed head on the hub's timer, outside a request, so the child is a `kid`. `git -C <wt>` runs IN the
  // worktree, and Windows removes no folder a live process runs in: left alive past close(), it failed the rmSync of a tree that holds
  // the worktree (EPERM). close() kills and awaits it; once closing none starts.
  function lastCommit(wt) {
    if (!wt) return null;
    let c = commits.get(wt);
    if (!c) { c = { at: 0, val: null, busy: false }; commits.set(wt, c); }
    if (!c.busy && Date.now() - c.at > 30000) {
      c.busy = true;
      kid('git', ['-C', wt, 'log', '-1', '--format=%h%x1f%s%x1f%cI'], { timeout: 5000 }).then(out => String(out).trim().split('\x1f'), () => []).then(([sha, subject, at]) => {
        c.busy = false; c.at = Date.now();
        c.val = sha ? { sha, subject: subject ?? '', at: at ?? null } : null;
      });
    }
    return c.val ? { ...c.val, age_min: Math.max(0, Math.round((Date.now() - Date.parse(c.val.at)) / 60000)) } : null;
  }
  // the run's own result (gap #3: `norn done`, <state>/results/RUN-n/result.json) - its outcome chip (DONE / STOPPED / HANDOFF) once
  // the worker wrote it; never a NOTES line (a lane's notes outlive its runs and are a log, not a control channel)
  async function resultMarker(state, run) {   // META-DASH-ASYNC R1: fs.promises (the head is built every feed poll)
    try {
      const j = JSON.parse(await fs.promises.readFile(resultPath(state, run), 'utf8'));
      return j?.run === run && ['done', 'stopped', 'handoff'].includes(j.outcome) ? j.outcome.toUpperCase() : null;
    } catch { return null; }
  }
  // META-DASH-ASYNC R1 (DEC-338): a feed poll runs on a timer, outside any request - each source call reads on fs.promises in a
  // snapshot of its own (the fold via stAsync; the settings files for the head's policy lines)
  // subfeed SUB1: sub = a subagent of the run (subagents.mjs subOneA's row): the SAME adapter feed, handed the run with the subagent's
  // transcript as its own - one feed implementation; its feed ends with the subagent (or its run). Each head lists the run's subagents
  function feedSource(p, id, adapter, sub = null) {
    const env = { projectsDir, codexDir, memo: new Map() }, run = async () => (await stAsync(p)).items[id];
    const now = sub ? async () => { const r = await run(); return { ...r, data: { ...r.data, transcript: sub.file }, end: { ...r.end, transcript: null } }; } : run;
    const subsOf = async r => { const f = runHarness(r.data || {}) === 'claude' ? await transcriptOf(r) : null; return f ? subRows(await subListA(f), r.state === 'running') : []; };
    const inSnap = fn => snap.run(newSnap(), fn);
    const policy = () => policyOf(p).policy;   // read per head: the run role's context lines follow a save
    return {
      // META-DOD 2: + the run's scope refusals; RM-36: full = a drawer's first poll reads the whole run (the activity view: every file it touched)
      poll: (cur, full) => inSnap(async () => { const r = adapter.feed(await now(), cur, full ? { ...env, backlog: Infinity } : env); return sub ? r : withRefusals(r, p.state, id, cur); }),   // the scope refusals are the run's: its main feed's
      ended: () => inSnap(async () => { const r = await run(); return r?.state !== 'running' || (!!sub && (await subsOf(r)).find(x => x.id === sub.id)?.state !== 'running'); }),
      head: ({ ctx, peak, window }) => inSnap(async () => {
        const [r] = await Promise.all([run(), readA(p.file), o.budgetFile ? readA(o.budgetFile, '{}') : null]);
        const d = r.data || {}, end = r.end || {}, t1 = r.state === 'running' ? Date.now() : Date.parse(endedAt(r) ?? r.updated), marker = await resultMarker(p.state, r.id);
        return { run: r.id, ...doerOf(r), project: p.name, lane: d.lane ?? null, kind: d.kind ?? null, role: d.role ?? null, executor: d.executor ?? null,
          model: end.model ?? d.model ?? null, effort: end.effort ?? d.effort ?? null, state: r.state, outcome: end.outcome ?? null, started: r.created,
          elapsed_min: Math.max(0, Math.round((t1 - Date.parse(r.created)) / 60000)), budget_min: d.budget_min ?? null, ctx, ctx_peak: peak ?? null,
          ...(({ ctx_limit, ctx_hard, ctx_role }) => ({ ctx_limit, ctx_hard, ctx_role }))(ctxView(d, policy())), ctx_window: window ?? null, commit: lastCommit(d.worktree), marker, handoff: await hoOfA(p, r), worktree: d.worktree ?? null, ...(await briefPlanOf(d, stCached(p).items)), sub: sub?.id ?? null, subagents: await subsOf(r) };
      }),
    };
  }
  // RM-36: the activity view's plan without a todo list - the brief's numbered items, and the ones the run's NOTES state done, as the Summary counts them
  async function briefPlanOf(d, runs) {
    const files = notesFiles(d.notes, d.stage), [brief, ...texts] = await Promise.all([d.brief ? readA(d.brief) : '', ...files.map(f => readA(f))]), items = briefItems(brief);
    const n = stageNotes(d.notes, d.stage, f => texts[files.indexOf(f)]), { ticks } = statedTicks(n.notes, n.stage, laneStages(runs, d.lane));
    return { brief_items: items, notes_done: items.filter(it => ticks.get(it.n)?.[0] === 'done').map(it => it.n) };
  }
  async function openFeed(req, res, url) {
    const p = one(url), id = url.searchParams.get('run') ?? '', r = stCached(p).items[id];
    if (!r || r.kind !== 'run') throw fail(404, 'No such run');
    const fam = harnessOf(r.data.executor, (p.executors || {})[r.data.executor]), adapter = fam ? ADAPTERS[fam] : null;
    if (!adapter?.feed) throw fail(404, `No live feed for executor ${r.data.executor}`);
    // &sub=<id>: one of the run's subagents (Claude Code: its own transcript under the session's subagents folder), by the folder's listing
    const subId = url.searchParams.get('sub'), main = subId && fam === 'claude' ? await transcriptOf(r) : null, sub = main ? await subOneA(main, subId) : null;
    if (subId && !sub) throw fail(404, `No subagent ${subId} of ${id}`);
    const from = decodeCursor(req.headers['last-event-id'] ?? url.searchParams.get('from') ?? '');
    if (!(await feeds.join(sub ? `${p.name}/${id}/${sub.id}` : `${p.name}/${id}`, () => feedSource(p, id, adapter, sub), res, from, { full: url.searchParams.get('full') === '1' }))) throw fail(429, `Too many live feeds: close one first (max ${FEED_MAX})`);
  }

  return {
    routes: {
      'GET /api/agents': async ({ url }) => {   // ?window= 2h (default) | 12h | 24h | today: how long ended runs stay in the tree
        // NORN-UI-RUNS: ?part=live (running runs + the queue: the Runs page's first paint) | history (the ended runs in the window) | none: all
        const w = url.searchParams.get('window') ?? '2h'; if (!RUN_WINDOWS.includes(w)) throw fail(400, `window must be one of ${RUN_WINDOWS.join(', ')}`);
        const part = url.searchParams.get('part'); if (part !== null && !RUN_PARTS.includes(part)) throw fail(400, `part must be one of ${RUN_PARTS.join(', ')}`);
        const ps = pick(url, { all: true }), win = windowMs(w); await warmed(ps);
        // OVERVIEW-TRUTH (6): the window's runs counted by the one rule (runcount.mjs): bookkeeping apart, hand-off chains as one piece
        const inWin = ps.flatMap(p => runsOf(st(p)).filter(r => LIVE.includes(r.state) || Date.now() - Date.parse(r.updated) <= win));
        // usage-context S1b: a run's $ is the runs table's (its session in the home's account cache), so this line and the Spend page agree
        const usd = inWin.length ? await cx.use('spend').usdOfRuns(ps) : () => 0;
        const rc = runCounts(inWin, usd), counts = { ...rc, text: countsLine(rc), scope: `${ps.length > 1 ? 'all projects' : ps[0]?.name ?? 'this project'}, runs active or updated ${w === 'today' ? 'today' : `in the last ${w.replace('h', ' h')}`}` };
        // runs-size S2b: no savings reading - an ended row carries no saved line (endedRow), GET /api/run says it
        const cls = await Promise.all(ps.map(closureCtx)), win0 = (await Promise.all(ps.map((p, i) => agents(p, win, { homes: true, part, cl: cls[i] })))).flat();
        const looks = part === 'live' ? [] : ps.flatMap((p, i) => lookRuns(p, cls[i], new Set(win0.filter(n => n.project === p.name).map(n => n.id)))).sort((a, b) => String(a.ended).localeCompare(String(b.ended)));
        const listed = looks.slice(0, LOOK_MAX); if (looks.length > LOOK_MAX) listed[LOOK_MAX - 1] = { ...listed[LOOK_MAX - 1], look_more: looks.length - LOOK_MAX };
        const queue = part === 'history' ? null : (await Promise.all(ps.map(async p => queueOf(runsOf(st(p)), await lanePinsAsync(p.state), fixFacts(p.state)).map(q => ({ ...q, agent: st(p).items[q.id]?.data.agent ?? null, priority: q.priority ?? null, project: p.name }))))).flat();
        const { tree: carded, lane_cards } = cardsOnce([...win0, ...listed]), { tree, queue: q, dwarves } = dwarvesOnce(carded.map(n => (liveRow(n) ? n : endedRow(n))), queue);
        return { window: w, at: iso(), ...(part ? { part } : {}), counts, tree, ...(q ? { queue: q } : {}), dwarves, lane_cards };
      },
      // runs-size S2a (PLAN-S2 3.1): one run's whole node for the Runs drawer - every key of its /api/agents row, its helpers whole, its
      // dwarf by id and said once - as lanes-size's GET /api/lane is a lane's details for its opened row. Any age (no window), built for
      // that run alone (treeOf's only): never the window's tree with the run picked out. Its own route, so the speed watch judges the
      // history part's size on that part's bodies, not on a 5 KB one-run answer after it
      'GET /api/run': async ({ url }) => {
        const p = one(url), id = url.searchParams.get('run') ?? ''; if (!RUN_ID_RE.test(id)) throw fail(400, 'run must be a run id (RUN-n)');
        const r = st(p).items[id]; if (r?.kind !== 'run') throw fail(404, `No run ${id}`);
        await warmed([p]);
        const [cl, sv] = await Promise.all([closureCtx(p), cx.use('spend').savedOf(p)]), [n] = await agents(p, Infinity, { cl, sv, only: id });
        if (!n) throw fail(409, `${id} is ${r.state}: it has not run yet`);   // a queue entry has no node (the page lists it apart)
        const { tree: [run], dwarves } = dwarvesOnce([n], null);
        return { project: p.name, run, dwarves };
      },
      'GET /api/feed': ({ req, res, url }) => openFeed(req, res, url),
      'POST /api/pause': async ({ data }) => { const p = cx.projectOf(data);
        // every pause is `norn pause` / `norn resume` run as a child, so the dashboard and the CLI pause the same way. Exactly one of
        // { mode, why? } | { runs: [run id], why? } (a safe pause of each) | { resume: run id | 'all' }
        const runs = Array.isArray(data.runs) ? data.runs.map(String) : null, asks = ['mode', 'runs', 'resume'].filter(k => data[k] !== undefined);
        if (asks.length !== 1) throw fail(400, 'give exactly one of mode | runs | resume');
        if (runs && (!runs.length || !runs.every(r => RUN_ID_RE.test(r)))) throw fail(400, 'runs must be run ids');
        if (data.resume !== undefined && !(data.resume === 'all' || RUN_ID_RE.test(String(data.resume)))) throw fail(400, 'resume must be a run id or all');
        const args = data.mode !== undefined ? ['pause', '--mode', String(data.mode)] : runs ? ['pause', ...runs] : data.resume === 'all' ? ['resume', '--all'] : ['resume', String(data.resume)];
        const r = await metaCli([...args, ...(data.why && data.resume === undefined ? ['--why', line(data.why)] : []), '--state', p.state, '--as', 'dashboard']);
        if (r.code) throw cliFail(r);
        return { ok: true, out: r.out.trim() };
      },
      // pause half only picks (reads): its confirm posts the runs to /api/pause { runs }
      'POST /api/pause/half': ({ data }) => { const p = cx.projectOf(data); return pickHalf(p.state, { nearEnd: nearEndMin(policyOf(p).policy) }); },
      'POST /api/requeue': async ({ data }) => { const p = cx.projectOf(data), { plans } = lanes();   // MERGE-FIRST: the priority control of a queued run (Runs, Lanes) - re-queued at that priority, its after: kept
        const r = st(p).items[String(data.run)];
        if (!r || r.kind !== 'run' || r.state !== 'queued') throw fail(409, 'Run is not queued any more. Refresh.');
        let out;
        try { out = await requeueRunAsync({ state: p.state, run: r.id, by: 'dashboard', why: `priority ${data.priority} set on the dashboard`, priority: data.priority }); } catch (e) { throw fail(e.code === 3 ? 409 : 400, e.message); }
        await viewsA(p);
        if (plans.has(p.name)) plans.get(p.name).due = true;   // the refresher's next tick asks again
        return { ok: true, ...out };
      },
      'POST /api/stop': async ({ data }) => { const p = cx.projectOf(data);
        if (data.confirm !== true) throw fail(400, 'confirm must be true');
        let intent; try { intent = parseIntent(String(data.intent ?? '')); } catch (e) { throw fail(400, e.message); }   // RM-a-134: a stop says what is meant by it
        const r = st(p).items[String(data.run)];
        if (!r || r.kind !== 'run' || r.state !== 'running') throw fail(409, 'Run is not running. Refresh.');
        try { const ev = await stopRunAsync({ state: p.state, locksDir: o.locksDir ?? path.join(path.dirname(path.resolve(p.state)), 'locks'), run: r.id, by: 'dashboard', intent, ...(data.why ? { why: line(data.why) } : {}) }); return { ok: true, seq: ev.seq }; }
        catch (e) { if (e instanceof RecordError) throw fail(409, e.message); throw e; }
      },
    },
    // the core's GET snapshot (primeFor) asks it: tick.lock, the machine load; each running run's result.json and heartbeat (handoffOf's
    // reads, hoHooks), its notes and brief (worldOf's progress fact, relative to the state dir), a running hand-off resume's transcript tail
    prime: (p, folded) => Promise.all([prime({ files: [path.join(p.state, 'tick.lock'), loadPath(p.state)], stats: [path.join(p.state, 'tick.lock')] }), folded.then(x => {
      const live = runsOf(x).filter(r => r.state === 'running'), told = live.flatMap(r => [...notesFiles(r.data.notes, r.data.stage), r.data.brief]).filter(Boolean).map(f => path.resolve(p.state, f)), resumed = live.filter(r => r.data.resume_of);
      return Promise.all([prime({ files: [...live.map(r => resultPath(p.state, r.id)), ...told], stats: [...live.map(r => hbPath(p.state, r.id)), ...told] }), txFind(resumed).then(() => primeAgents(resumed.map(txRun), { projectsDir, codexDir, cache }))]); })]),
    refresh: p => warmA(p),   // agents-speed S1: the boot build, once per project
    close: () => { clearInterval(cpuTimer); feeds.close(); },
    share: { txs, txFind, txRun, transcriptOf, get cpuPct() { return cpuPct; }, procsSample, sampleAgents, agentsState, nowOf, closureCtx, lockFresh, lockFreshA, feeds },
  };
};
