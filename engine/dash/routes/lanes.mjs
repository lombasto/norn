// The Lanes page's routes (PLAN-W9 3.4, stage D3): the rows (GET /api/lanes), a lane's details (GET /api/lane), the Branches and
// Deliverables sub-views and their actions, the plan, a stale claim's take over and a lane's archive, and what they stand on: the
// lanes' world for lanestate.mjs, the rows' drivers and cards, the runs' progress, the deliverables and plan children (the core's
// refresher starts them through the share). The lane-state S5 views (cardOf, laneCounts, stopSaid) are module-level and
// pure, exported for the scenario table. server.mjs loads it with every module of the folder; the core and the other pages take its
// share through cx.use('lanes'). It imports neither server.mjs nor another route module.
import fs from 'node:fs';
import path from 'node:path';
import { memo } from '../../lib/livestate.mjs';
import { homeOf as homeIdOf, laneId, copyItems, copyItemsAsync } from '../../lib/records.mjs';
import { hbPath, hbLate, STALE_MS } from '../../lib/heartbeat.mjs';
import { authFile, readAuth } from '../../lib/authguard.mjs';
import { sweptCpu } from '../../lib/cpu.mjs';
import { intentWords } from '../../lib/stopintent.mjs';
import { isMergeStage } from '../../lib/usageguard.mjs';
import { stopOf } from '../../lib/runchain.mjs';
import { subWorkA } from '../../lib/subagents.mjs';
import { mergeBacklog, backlogMax, loadDeliverables, prRows, AUTO_FILE } from '../../lib/deliverables.mjs';
import { prFile, fixFacts, fixFiles } from '../../lib/prcache.mjs';
import { mqWhyFile, loadMqWhy } from '../../lib/mqwhy.mjs';
import { laneRows, sortLanes } from '../../lib/lanes.mjs';
import { lanesState, lanesLapse, laneNeedsOf, runFiles, workOn, stateLine, queueOfWalk, roadmapLeft, laneRulesFile, lanePathsFile, pauseSays } from '../../lib/lanestate.mjs';
import { laneDriver, laneBriefFiles, laneType, laneOutput } from '../../lib/purpose.mjs';
import { lanePolicy } from '../../lib/lifecycle.mjs';
import { overlapFile, overlapOn } from '../../lib/overlap.mjs';
import { collideFile } from '../../lib/intents.mjs';
import { collidePolicy } from '../../lib/collide.mjs';
import { tailA } from '../../lib/agents.mjs';
import { runProgress, workInit, onWork, mergeWork, sessionsOf, notesFiles, stageNotes } from '../../lib/progress.mjs';
import { loadMail } from '../../lib/mail.mjs';
import { branchesFile, prUrl, spawnRefresh, BRANCH_STATES } from '../../lib/branches.mjs';
import { proposalsOf, primeProposals, planHold } from '../../lib/proposals.mjs';
import { stuckHold } from '../../lib/stuck.mjs';
import { lanePlan, laneAsks, lanePrs, findingsOf, walkOutputs, groupOutputs, laneRuns, notesDirOf, outcomeOf } from '../../lib/laneout.mjs';
import { loadRoadmap, itemsOf, dlvCopyRow } from '../../lib/roadmap.mjs';
import { plannedRows } from '../../lib/planned.mjs';
import { snap, readText, readTextA, statS, prime, readJsonS } from '../../lib/fsnap.mjs';
import { guardChips } from '../../lib/guard.mjs';
import { pauseState } from '../../lib/pause.mjs';
import { stopsTick } from '../../lib/pausemode.mjs';
import { sha } from '../../lib/views.mjs';
import { laneLine, wordable } from '../../lib/savings.mjs';

// lane-state S5 (PLAN section 4, check 5): what the dashboard's other surfaces say of a lane - the Runs page's lane cell and the strip's
// counts - each from the lane's row (lanes.mjs laneRows: st = lanestate.mjs's one answer, line = its one
// line) and nothing else. A surface that worked a lane's state out by itself was the fault: one lane read "lost" on Lanes, "Running"
// on the old Overview and "parked" on the strip. Module level and pure, so the scenario table (tests/lane-state.test.mjs) asks each of
// them of every lane it builds.
const factOf = (l, ...keys) => (l.said || []).find(f => keys.includes(f.key))?.words ?? null;
/** RM-39 item 5: the lane overview card's data (one shape on Lanes and on the Runs page's Lane cell): why it exists, its type and
 *  output (RM-34), what it is doing (state = the lane's state id, line = its one line as its row says it), the current stage of its
 *  run (pg = that run's progress), and the stage before and what comes next as the state has them: its `before` fact, and the run
 *  queued beside the subject's or Norn's rule (l = a laneRows row). No second reading of the lane's runs. runs-size S1: the progress
 *  itself is not on the card - it is its row's, and the page hands the card the row's (cells.mjs laneCard) */
export const cardOf = (l, pg) => ({ lane: l.name, objective: l.driver?.objective ?? null, source: l.driver?.sources?.[0] ?? null, finding: l.driver?.finding ?? null,
  type: l.lane_type?.type ?? null, output: l.output?.text ?? null, state: l.st.state, line: l.line, stage: pg ? [l.stage ?? null, pg.run].filter(Boolean).join(' · ') : null,
  last: factOf(l, 'before'), next: factOf(l, 'queued', 'rule') });
/** the strip's lane counts (sts = lanesState rows): the lanes that run and the lanes that are parked, as the Lanes page groups them -
 *  a lane whose record says parked while a run runs on it, or whose work landed since, is not parked there and not counted here */
export const laneCounts = sts => ({ running: sts.filter(s => s.state === 'running').length, parked: sts.filter(s => s.group === 'parked').length });
// a lost run's pause, as stopSaid's stop: its pause event with the lane's words of it | null (not lost, or no pause order). ev is the
// event's own (pe.ev), never a literal: the lane-state guard reads a literal pause event as a write that must carry its intent
const pauseSaid = r => { const says = r?.history && r.state === 'lost' ? pauseSays(r) : null, pe = says ? r.history.findLast(h => h.ev === 'pause') : null;
  return says ? { ev: pe.ev, by: pe.by ?? null, why: pe.data?.why ?? null, says } : null; };
/** lane-state S5 (CHECK-C2 section 3 item 8; the owner read the Runs list): a run stopped from outside - its kill, or Norn's own stop
 *  (runchain.mjs stopOf: the event the lane line reads) - says what is meant by its stop, in the words of that event's intent
 *  (stopintent.mjs intentWords), then the free why: "stopped: paused until RUN-7 ends - the audit goes first". Never a bare "killed", which
 *  read as work discarded. A record older than S4b holds no intent and says so, never a guessed one. A paused run the sweep recorded
 *  lost says its pause in its lane's words (S7, Q-b-127 a: lanestate.mjs pauseSays), never "lost: heartbeat n s old". followed: what
 *  went on (closure.mjs runClosure): "withdrawn for good" stood on RUN-b-3288, whose stage RUN-b-3291 had done. -> the run
 *  node's stop { ev, by, why, says } | null (it ended by itself, or died: agents.mjs stopOf has its end) */
export function stopSaid(r, followed = null) {
  const pz = pauseSaid(r); if (pz) return pz;
  const ev = r?.history ? stopOf(r) : null, i = ev?.data?.intent, why = ev?.data?.why ?? null, waits = ['paused', 'blocked'].includes(i?.kind);
  // a later merge run of a lane lands other work: it does no stage again
  const over = (waits || i?.kind === 'withdrawn') && ['resumed', 'later'].includes(followed?.kind) && !isMergeStage(r.data?.stage) ? `${{ done: 'done again by', queued: 'queued again as' }[followed.outcome] ?? 'started again as'} ${followed.id}` : waits && r.drop ? 'dropped later' : null;
  return ev ? { ev: ev.ev, by: ev.by ?? null, why, says: i ? `stopped${over ? `; ${over}` : `: ${intentWords(i)}`}${why && why !== intentWords(i) ? ` - ${why}` : ''}` : `stopped${why ? `: ${why}` : ''} (no intent recorded)` } : null;
}
// dash-speed S11b (RM-b-82): the stream's dlv and plan parts hash what the page shows minus its clock words - a row's days and park.days
// (0.1-day steps: lib/deliverables.mjs), the plan's now - plus the hour (Math.floor(ms / 3600e3)), so a refresh that only aged a row
// sends no `derived` and an age the page shows is at most an hour old. Pure: the hour is an argument.
export const dlvHash = (rows, error, hour) => sha(JSON.stringify([rows.map(r => ({ ...r, days: null, ...(r.park ? { park: { ...r.park, days: null } } : {}) })), error ?? null, hour]));
/** The merge backlog of the projects shown, from each one's deliverables answer (parts: { name, d: deliverablesOf, max: its backlog_max }):
 *  pending until every answer is in; over = any project past its own max. backlog-error S2 (RM-b-87): a read that failed has no rows,
 *  so its count is unknown, not 0 - error names the project and the reason (one line), or the Lanes page showed a calm 0 */
export function backlogOfParts(parts) {
  const all = mergeBacklog(parts.flatMap(x => x.d.rows), { max: Math.min(...parts.map(x => x.max)) });
  return { ...all, over: parts.some(x => mergeBacklog(x.d.rows, { max: x.max }).over), pending: parts.some(x => x.d.pending),
    error: parts.filter(x => x.d.error).map(x => `${x.name}: ${String(x.d.error).replace(/\s+/g, ' ').trim()}`).join('; ') || null };
}
export const planHash =(plan, hour) => sha(JSON.stringify([{ ...plan, now: null }, hour]));
const kept = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== false && !(Array.isArray(v) && !v.length)));
// lanes-size S2: a branch row as the Branches / Worktrees table paints it (live 198 KB for 278 rows whole): not its tip, merged flag,
// live run or drop ruling (its state and why say them), not its worktree's head, its deliverable's branch only when tracked under another
// name, no empty key. The closure context keeps the whole rows: runs.mjs judges a run's work from them
const brRow = r => kept({ ...r, tip: null, merged: null, live: null, dropped: null, worktree: r.worktree && kept({ ...r.worktree, head: null }),
  dlv: r.dlv && kept({ ...r.dlv, branch: r.dlv.via === 'branch' ? null : r.dlv.branch }) });
// lanes-size S2: what the deliverables list keeps of a row - who, where and how far (live 468 KB for 498 rows whole, most of it the PR
// history, merges, tips and words that only the drawer shows); the drawer asks for its one row whole (&id=)
const DLV_LIST = ['id', 'project', 'home', 'readonly', 'branch', 'lane', 'run', 'state', 'days'];
export default cx => {
  // the factory runs before the core's stores and timers exist: it sets up its own maps only; a service declared further down in the
  // core is a call on cx, and another page (inbox, spend) is asked through cx.use at the call, never here
  const { o, fail, kid, run, pick, one, st, runsOf, policyOf, ixOf, pauseOfP, hoHooks, foreign, metaCli, cliFail, machineFile, rec, cache, PKEY, pview, META_CLI } = cx;
  // lane-state S2a (PLAN 2.1): the dashboard's world for lanestate.mjs, all from memory - the request's fold and primed files and the
  // children's last answers (the deliverables rows, the fill walk's rows, the roadmap tree): never a child, git or a wait. A source
  // not in yet is null and the state says "not read yet" for it. lanesState keeps its rows while the inputs are the SAME objects, so
  // each part is kept until its own source changes (keepW; the two record folds by the store's memo), and a request builds its world
  // once. needs = the Inbox's rows that name a lane, as inbox(p) last left them: only some requests build the Inbox, and a world
  // that differed by caller would compute every lane anew each time two pages took turns
  const worlds = new Map(), snapWorlds = new WeakMap(), NO_AWAY = {};   // p.state -> { part: { k, v } }
  let dlvsN = 0;
  const keepW = (p, part, k, fn) => { const m = worlds.get(p.state) ?? worlds.set(p.state, {}).get(p.state); if (m[part]?.k !== k) m[part] = { k, v: fn() }; return m[part].v; };
  function awayOf(p) {
    const out = {};
    for (const [k, kind] of [['runs', 'run'], ['dlvs', 'deliverable']]) for (const x of copyItems(p.state, kind)) (out[x.home] ??= { runs: [], dlvs: [] })[k].push(x);
    return out;
  }
  function worldOf(p) {
    const sn = snap.getStore(), kept = sn && (snapWorlds.get(sn) ?? snapWorlds.set(sn, new Map()).get(sn)); if (kept?.has(p.state)) return kept.get(p.state);
    const { lazy, laneNeeds } = cx.use('inbox');   // asked at the call: the Inbox's module may be built after this one
    const now = Date.now(), s = st(p), home = homeIdOf(p.state), runs = runsOf(s), running = runs.filter(r => r.state === 'running'), abs = f => path.resolve(p.state, f), dir = path.resolve(p.state);
    const dl = dlv.get(p.name), pl = runs.some(r => r.state === 'queued' && r.data?.lane) ? planOf(p) : null, tree = cx.use('roadmap').treeOf(p), hooks = hoHooks(p), cpu = lazy(() => sweptCpu(p.state, { read: readJsonS }));
    // a stale beat is only late when runs.hbLate finds the supervisor alive and busy (no .hb yet: since the run's start, as the sweep
    // reads it); talked matters to a hand-off resume alone (handoffs.mjs handoffOf)
    const live = Object.fromEntries(running.map(r => { const age = now - (statS(hbPath(p.state, r.id))?.mtimeMs ?? Date.parse(r.created));
      return [r.id, { hb_age_ms: age, late: age > STALE_MS ? hbLate(p.state, r, { age, cpu: cpu() }) ?? null : null, talked: r.data.resume_of ? hooks.talked(r.id) : true }]; }));
    const { notes, briefs } = runFiles(running, abs, readText, f => statS(f)?.mtimeMs);
    const text = readText(branchesFile(p.state)), away = memo(`lanes away ${dir}`, () => awayOf(p)), dlvs = memo(`lanes dlvs ${dir}`, () => loadDeliverables(p.state));
    // the PR rows' inputs: the deliverables (a new fold object when they change: its number here) and the two files GitHub's answers live in
    const prKey = `${keepW(p, 'dlvs_n', dlvs, () => ++dlvsN)}|${dl?.at ?? ''}|${readText(prFile(p.state))}|${readText(path.join(p.state, AUTO_FILE))}`;
    const w = { now, home, items: s.items, waits: s.waits, holds: {}, conflicts: {}, live, policy: lanePolicy(policyOf(p).policy), pause: pauseOfP(p), needs: laneNeeds.get(p.name) ?? laneNeedsOf(Object.values(s.items), now, s, home),   // before the first Inbox of this project: laneWorld's
      dlvs, away: Object.keys(away).length ? away : NO_AWAY,
      git: keepW(p, 'git', text, () => { let br = null; try { br = JSON.parse(text); } catch { /* not scanned yet, or torn mid-write: not read */ }
        return br?.at ? { at: br.at, github: br.github ?? null, runs: br.runs ?? {}, branches: br.refs ?? [], worktrees: br.worktrees ?? [] } : null; }),
      // GitHub's answer per deliverable with a PR, each as old as the tick's ask (deliverables.mjs prRows: STATUS.md and every reader of a
      // state dir get the same rows, S6); install / installed = the project's target is an install and its receipt has this work (the
      // deliverables child's rows, git: the PR track's fourth pip, lanestate.mjs whereOf) - a row with no PR state is "not read"
      dlv_rows: keepW(p, 'dlv_rows', prKey, () => { const rows = prRows(p.state, dlvs);
        for (const r of dl?.val?.rows ?? []) if (r.pr) rows[r.id] = { ...rows[r.id], install: r.target === 'install', installed: r.state === 'installed' };
        return { rows }; }),
      mq: keepW(p, 'mq', readText(mqWhyFile(p.state)), () => loadMqWhy(p.state)),
      // the fill walk's rows, asked for only while a lane has a queued run (planOf notes that a page wants the plan; the refresher runs it)
      queue: pl?.upnext ? keepW(p, 'queue', plans.get(p.name).at, () => queueOfWalk(plans.get(p.name).at, pl.upnext)) : null,
      roadmap: tree && !tree.error ? keepW(p, 'roadmap', tree, () => roadmapLeft(itemsOf(tree), home?.id ?? null)) : null,
      // a login episode the probe reclassed: without it a run that ended on a vendor outage read "no login needed" while one was
      auth: keepW(p, 'auth', readText(authFile(p.state)), () => readAuth(p.state)),
      paths: readJsonS(lanePathsFile(p.state)), probe: readJsonS(laneRulesFile(p.state)),
      notes: keepW(p, 'notes', JSON.stringify(notes), () => notes), briefs: keepW(p, 'briefs', JSON.stringify(briefs), () => briefs) };
    kept?.set(p.state, w); return w;
  }
  // the Lanes rows of one project: lanes.mjs laneRows over the world, + what only the dashboard knows - the project, another home's
  // chip and pending events, the overlap cache's chips (the tick / a lane start refresh it; never a fetch here) and the predicted
  // cross-home conflicts, the open collision cases of collide.json (RM-a-50 S3), the subject run's Pause / pausing / Resume (RM-37).
  // o: laneRows' { all, pick }
  function rowsOf(p, o = {}) {
    const pol = policyOf(p).policy, ov = overlapOn(pol) ? readJsonS(overlapFile(p.state))?.lanes || {} : {}, s = st(p), pz = l => pauseState(s.items[l.run], s.items), co = collideOf(p, pol);
    return laneRows(worldOf(p), { ...o, fixes: fixFacts(p.state) }).map(l => ({ ...l, project: p.name, ...foreign(p, s, l.id), ...(l.run_state === 'running' && ov[l.name]?.overlaps?.length ? { overlap: ov[l.name].overlaps } : {}), ...(ov[l.name]?.conflicts?.length ? { conflicts: ov[l.name].conflicts } : {}), ...(co.has(l.name) && l.state !== 'archived' ? { collide: co.get(l.name) } : {}), ...(pz(l) ? { pause: pz(l) } : {}) }));
  }
  // RM-a-50 S3: lane -> its open collision cases, one per row of the tick's collide.json on each of its two lanes (side: 'lane' the later
  // side the tick judged, 'other' the lane it collides with). Read as the overlap cache is (primed with the request's files), never judged
  // here; handled, wide and demoted are the digest's lines, not cases
  function collideOf(p, pol) {
    const by = new Map(), rows = collidePolicy(pol).enabled === false ? [] : readJsonS(collideFile(p.state))?.rows || [];
    const put = (name, side, other, r) => { if (name) (by.get(name) ?? by.set(name, []).get(name)).push({ col: r.col, side, other, verdict: r.verdict, kind: r.kind, grade: r.grade ?? null, why: r.why, files: r.files || [], files_n: r.files_n ?? (r.files || []).length, pick: r.pick ?? null }); };
    for (const r of rows) { put(r.lane, 'lane', r.other, r); put(r.other, 'other', r.lane, r); }
    return by;
  }
  // RM-34: each Lanes row's driver (purpose.mjs: the objective + where it is written); the briefs it reads are primed by primeBriefs
  const briefsDirOf = p => path.resolve(p.briefs_dir || path.join(p.state, 'briefs'));
  const briefHead = f => (readText(f) ?? '').split(/\r?\n/).find(l => /^#/.test(l)) ?? null;
  // dash-speed S13: only the named lanes' briefs, and only those whose driver is not kept yet (drvOf): a kept row reads no brief
  const primeBriefs = (p, names) => { const m = drvOf(p), ix = ixOf(p); return prime({ files: names.filter(n => !m.by.has(n)).flatMap(n => laneBriefFiles(n, null, briefsDirOf(p), ix)) }); };
  // MAIL-29: its type (purpose.mjs laneType) and where its output goes (laneOutput: a PR to the repo of its newest deliverable row, the
  // child process's cache, never git here; where that work is now is the lane's state, never said here), the branch tips' subjects as
  // the commit-type signal, documents to the run's notes folder
  const notesOf = (p, lane, ix) => {
    const dir = notesDirOf(p.state, lane, st(p).items, ix), rel = path.relative(path.resolve(p.root || path.dirname(p.state)), dir);
    return (rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : dir).replace(/\\/g, '/') + '/';
  };
  // dash-speed S13: a row's driver, type and output are computed once per change, not per answer (laneDriver + laneType over norn's 298
  // lanes were 380 ms of every /api/lanes): kept per fold (a records change folds a NEW object), deliverables answer (its sig) and briefs
  // folder (its mtime: a brief written or removed). A brief edited in place shows at the next records change.
  const drv = new WeakMap();
  const drvOf = p => { const s = st(p), key = `${dlv.get(p.name)?.sig ?? ''}|${statS(briefsDirOf(p))?.mtimeMs ?? ''}`; let m = drv.get(s); if (m?.key !== key) drv.set(s, m = { key, by: new Map() }); return m; };
  // one lane's { driver, lane_type, output } from the kept map m; o: the shared inputs, built by the caller on its first miss only
  const purposeOf = (p, m, lane, dl, o) => { let c = m.by.get(lane); if (c) return c; const dv = dl.filter(r => r.lane === lane), O = o();
    const lane_type = laneType(lane, { ...O, commits: dv.map(r => r.subject).filter(Boolean) });
    m.by.set(lane, c = { driver: laneDriver(lane, O), lane_type, output: laneOutput(lane_type.type, { deliverables: dv, notes: notesOf(p, lane, O.ix), repo: O.repo }) }); return c; };
  const purposeIn = p => { let o = null; return () => (o ??= { items: st(p).items, ix: ixOf(p), roadmap: loadRoadmap(p.state), briefTitle: briefHead, briefsDir: briefsDirOf(p), project: p.name, repo: worldOf(p).git?.github ?? null }); };
  function withDriver(p, rows) {
    const m = drvOf(p), dl = deliverablesOf(p).rows || [], o = purposeIn(p);
    return rows.map(l => { const c = purposeOf(p, m, l.name, dl, o); return { ...l, driver: c.driver, lane_type: c.lane_type, output: c.output }; });
  }
  // lanes-size S1 (RM-b-82): GET /api/lanes was 488 KB for norn's 127 rows against its 200 KB row (649.8 KB archived): each row carried
  // its dwarf's look again on every run bead, its lane card (a second copy of its driver, line and facts: the Runs page's lane cell builds
  // its own), the lane record's data, st's facts beside said, and every driver source. The answer's row is what the closed row paints: a
  // dwarf and a roadmap item by id, their names once per answer (dwarves, rm_titles), st as the page reads it, a run bead without its
  // empty keys (most beads have no link, helper, starter or kind word), no created / at (the answer comes sorted). The open row's driver
  // and output come with the lane's details (GET /api/lane); the rows the share hands the other routes keep their whole shape.
  function answerOf(rows) {
    const dwarves = {}, rm_titles = {}, who = d => { if (!d) return null; dwarves[d.id] = { ...d, ...dwarves[d.id] }; return d.id; };   // another home's run has no look: the first with one keeps it
    const bead = ({ dwarf, ...r }) => ({ ...Object.fromEntries(Object.entries(r).filter(([k, v]) => v !== null && !(k === 'helpers' && v === 0))), ...(dwarf ? { dwarf: who(dwarf) } : {}) });
    const lanes = rows.map(({ card, data, created, at, driver, output, dwarf, runs, st: s, ...l }) => ({ ...l, dwarf: who(dwarf), runs: runs.map(bead),
      st: { state: s.state, group: s.group, reason: s.reason, who: s.who, run: s.run, stage: s.stage, acts: s.acts, halt: s.halt },
      rm: (driver?.sources ?? []).filter(x => x.kind === 'rm').map(x => { rm_titles[x.id] = x.title; return x.id; }) }));
    return { lanes, dwarves, rm_titles };
  }
  /** run id -> its progress, for the worker runs among ids (a run with a brief and a lane); ctxOf(id) = its context now | null */
  async function progressOf(p, ids, ctxOf = () => null) {
    const items = st(p).items, rs = [...new Set(ids)].map(id => items[id]).filter(r => r?.kind === 'run' && r.data?.brief && r.data.lane && r.data.role !== 'helper');
    if (!rs.length) return new Map();
    const sess = new Map(rs.map(r => [r.id, sessionsOf(r, items)])), files = new Map();
    await Promise.all([prime({ files: rs.flatMap(r => [r.data.brief, ...notesFiles(r.data.notes, r.data.stage)].filter(Boolean)) }),
      ...[...new Set([...sess.values()].flat())].map(async r => { const f = await cx.use('runs').transcriptOf(r); if (f) { files.set(r.id, f); await tailA(f, pview(f), workInit, onWork); } })]);
    // subfeed SUB1: a running run's subagents with the folds of their own transcripts - their moves and tests are the run's (runProgress subs)
    const subs = new Map(await Promise.all(rs.filter(r => r.state === 'running' && files.has(r.id)).map(async r => [r.id, await subWorkA(files.get(r.id), cache)])));
    let mails = [];
    try { mails = Object.values(loadMail(p.state)); } catch { mails = []; }
    const gc = guardChips(p.state), cpu = cx.use('runs').cpuPct, out = new Map();
    for (const r of rs) {
      const work = mergeWork(sess.get(r.id).map(x => files.has(x.id) ? cache.get(PKEY + files.get(x.id)) : null));
      // notes_at: the notes speak for a running run only when written since it started (progress.mjs runProgress, lane-state S4a)
      const n = stageNotes(r.data.notes, r.data.stage, readText);
      const o = { runs: items, brief: readText(r.data.brief), notes: n.notes, notes_stage: n.stage, notes_at: n.file ? statS(n.file)?.mtimeMs ?? null : null, work, subs: subs.get(r.id) ?? [], cpu, ctx: ctxOf(r.id),
        mails: mails.filter(m => m.data?.to === `lane:${r.data.lane}`), guard: gc.get(r.id) || [] };
      let g = runProgress(r, o);
      if (g.pace.state === 'stalled') {   // the run's pid (its heartbeat) + the process sample: a background test is activity
        const procs = cx.use('runs').procsSample(), pid = procs ? await fs.promises.readFile(hbPath(p.state, r.id), 'utf8').then(t => JSON.parse(t).pid, () => null) : null;
        if (procs && Number.isInteger(pid)) g = runProgress(r, { ...o, procs, pid });
      }
      out.set(r.id, g);
    }
    return out;
  }
  // lane-state S2b: only a running subject run has progress of its own on the row (runProgress: its pace, what it is doing, why slow).
  // An ended or queued run's count is the state's progress fact, and where the lane's work is its work and delivery facts (row.said):
  // no closure and no ended run's line ("stopped at 3 of 3") of another reader beside the state
  async function withCards(p, rows) {
    const pg = await progressOf(p, rows.filter(l => l.run_state === 'running').map(l => l.run).filter(Boolean));
    return rows.map(l => { const g = pg.get(l.run); return g ? { ...l, progress: g } : l; });
  }
  /**
   * GET /api/lane?project=&lane=: a lane's details - its Findings (the newest 'Summary for the owner' of its notes files, verbatim, with
   * the file, its time and the run that wrote it), its Outputs (the files under its notes folder, grouped, with the same; outputs_cut: the sentence that says there are more; a file opens in the Docs reader
   * by its path - pathDoc / GET /api/file, the one path guard), its plan (where each stage is now, what holds the next one), the owner questions
   * on the lane with their answers, every PR it produced, its state (`st`: lanestate.mjs laneState, `line`: its one line, as on its
   * row), of its subject run, once ended, the summary line it left itself (null = none) and the background work its CLI cut off, and the open row's
   * driver (why the lane exists, every source) and output (where its work goes) - lanes-size S1: no longer on every /api/lanes row -
   * and its savings line (savings S3b, SAVINGS.md 7.2: saved { line, at } from the tick's reading; null with none, an old one, or a lane
   * at another home, whose runs are not in this home's reading). A lane of another home (home) has no folder, output or reading here: they are there,
   * and so is why it exists - a driver only where the shared records name one, never the finding that they do not
   */
  async function laneDetail(p, lane) {
    const items = st(p).items;
    if (!items[laneId(lane, p.state)]) throw fail(404, `No lane ${lane}`);
    const world = worldOf(p), s = lanesState(world, { all: true }).find(x => x.lane === lane), { home } = foreign(p, st(p), laneId(lane, p.state)), dir = home ? null : notesDirOf(p.state, lane, items), runs = laneRuns(lane, items), r = items[s.run] ?? null, o = outcomeOf(r);
    const [sv] = await Promise.all([home ? null : cx.use('spend').savedOf(p), primeProposals(items), primeBriefs(p, [lane])]);
    const R = loadRoadmap(p.state), { files, cut } = home ? { files: [], cut: null } : await walkOutputs(dir), dl = deliverablesOf(p).rows || [], pu = purposeOf(p, drvOf(p), lane, dl, purposeIn(p)), prop = proposalsOf(items, R, { all: true }).find(x => x.lane === lane) ?? null;
    const written = ['no-result', 'crash', 'lost', 'killed'].includes(o) ? files.filter(f => Date.parse(f.mtime) >= Date.parse(r.created) - 60e3) : [];
    return { project: p.name, lane, ...(home ? { home } : {}), dir: dir?.split(path.sep).join('/') ?? null, findings: await findingsOf(files, runs, readTextA), outputs: groupOutputs(files, runs), outputs_cut: cut, plan: lanePlan(prop, { items, R, work: workOn(world), hold: prop && (stopsTick(world.pause) ? 'everything is paused' : planHold(prop, items[laneId(lane, p.state)], items) ?? stuckHold(p.state, { lane, item: prop.item })) }),
      asks: laneAsks(ixOf(p), lane), prs: lanePrs(dl, lane, world.git?.runs), st: s, line: stateLine(s), status_line: (o && r.end?.summary) || null, cutoff: r?.end?.cutoff ?? null, written: written.map(f => f.rel), driver: home && pu.driver.finding ? null : pu.driver, output: home ? null : pu.output, saved: wordable(sv) ? { line: laneLine(sv, lane), at: sv.at } : null,
      runs: runs.sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true })).map(x => ({ id: x.id, stage: x.data.stage ?? null, state: x.state, outcome: outcomeOf(x), cutoff: x.end?.cutoff ?? null })) };
  }
  // o: laneRows' { all, pick } - which lanes get rows (dash-speed S13: the archived ones, or every other); their briefs primed first
  async function lanesWithSpend(ps, o) {
    const rows = sortLanes((await Promise.all(ps.map(async p => { const ls = rowsOf(p, o); await primeBriefs(p, ls.map(l => l.name)); return withDriver(p, ls); }))).flat());   // RM-19 S1: one order across projects; the page filters
    const { apiOn, spendOf } = cx.use('spend');   // the kept API-billing $ per lane (routes/spend.mjs)
    if (!apiOn(ps)) return rows;
    const by = new Map((await Promise.all(ps.map(async p => (await spendOf(p)).lanes.map(g => [`${p.name}|${g.lane}`, g])))).flat());
    return rows.map(l => { const g = by.get(`${l.project}|${l.name}`); return { ...l, usd: g ? { total: g.total, runs: g.runs, est: g.est.total, no_cost: g.no_cost.total } : { total: 0, runs: 0, est: 0, no_cost: 0 } }; });
  }
  // lanes-planned S3 (PLAN 5.1, DEC-b-345): the board's Planned group - planned.mjs plannedRows over the project's last roadmap tree (the
  // one worldOf reads, never a wait) and every lane's state, each row with its project; kept while the tree and the states are the same
  // objects. null = no tree in yet, or a failed build: the page says "the roadmap is not read yet", never "nothing planned"
  const plannedKept = new WeakMap();
  function plannedOf(p) {
    const tree = cx.use('roadmap').treeOf(p); if (!tree || tree.error) return null;
    const sts = lanesState(worldOf(p), { all: true }), k = plannedKept.get(tree); if (k?.sts === sts) return k.rows;
    const rows = plannedRows(itemsOf(tree), { lanes: sts, here: homeIdOf(p.state)?.id ?? null }).map(r => ({ ...r, project: p.name }));
    plannedKept.set(tree, { sts, rows }); return rows;
  }
  // the Lanes page's Branches / Worktrees sub-views (branches.mjs): the cached git facts (<state>/branches.json, written by the tick's
  // detached `norn branches --refresh`) + the records as they are now (lanes, runs, live heartbeats, deliverables). No git in a poll.
  async function branchesOf(p) {
    const { view: v } = await cx.use('runs').closureCtx(p);
    return { at: v.at, error: v.error, project: p.name, rows: v.rows.map(r => brRow({ ...r, project: p.name, ...(r.acts.includes('pr') ? { pr_new: prUrl(v.github, v.main, r.name) } : {}) })) };
  }
  // DELIVERABLES-SPEC 3: `norn deliverables --json --all` in a child process (git never blocks a poll), per project, run by the
  // refresher (at boot, then every o.deliverablesTtlMs, 60 s) and served from its cache. The child keeps its own git cache in the state
  // dir. Never waits on git: before the first answer it returns { rows: [], pending: true } (the stream's derived event re-renders). A read
  // that failed keeps the last rows beside its error: none of them read as if no deliverable had a PR.
  const dlv = new Map();
  function refreshDlv(p) {
    let c = dlv.get(p.name);
    if (!c) { c = { at: 0, val: null, busy: null }; dlv.set(p.name, c); }
    if (!c.busy && Date.now() - c.at > (o.deliverablesTtlMs ?? 60000)) {
      c.busy = (p.file ? kid(process.execPath, [META_CLI, 'deliverables', '--json', '--all', '--project', p.file, '--state', p.state], { timeout: 120000 }).then(s => JSON.parse(s)) : Promise.resolve({ rows: [] }))
        .catch(e => ({ rows: c.val?.rows ?? [], error: 'deliverables: ' + String(e.message).slice(0, 300) }))
        .then(v => { c.val = { ...v, rows: (v.rows || []).map(r => ({ ...r, project: p.name })) }; c.sig = dlvHash(c.val.rows, c.val.error, Math.floor(Date.now() / 3600e3)); c.at = Date.now(); c.busy = null; return c.val; });
    }
  }
  const deliverablesOf = p => { const c = dlv.get(p.name); return c?.val ? { ...c.val, pending: false } : { rows: [], pending: true }; };
  const backlogOf = ps => backlogOfParts(ps.map(p => ({ name: p.name, d: deliverablesOf(p), max: backlogMax(policyOf(p).policy) })));
  // META-PLAN R1: the plan = `norn plan --json` in a child process (the fill walk samples the CPU for 1 s and asks git: never on a
  // poll), per project once a page asked, run by the refresher; before the first answer { pending: true }. R2: with the dashboard's
  // own budget file, so the Plan's weekly stop is the one every other tab shows (one source). at: when its last good answer came, tried: when
  // its last child ended (fails: how many failed in a row), asked: the last request that showed it, due: ask now (none yet, a requeue)
  const plans = new Map(), PLAN_OLD_MS = 300e3;
  const planOf = p => { let c = plans.get(p.name); if (!c) { c = { at: 0, tried: 0, fails: 0, asked: 0, due: true, val: null, busy: null, basis: null }; plans.set(p.name, c); }   // the refresher's next tick runs it
    c.asked = Date.now();
    return c.val ? { ...c.val, pending: false } : { project: p.name, pending: true }; };
  /** the refresher's test (basis: the records', git's and the pause files' sigs now): when due; after a failure by the clock alone (cx.retryDue);
   *  on a new basis at most every planTtlMs; and while a page shows it every 5 min - what a queued run waits for (the usage guard, a login,
   *  a free slot) goes by with no record */
  const planDue = (c, basis) => { const now = Date.now(), ttl = o.planTtlMs ?? 30000;
    return !c.busy && (c.due || (c.fails ? cx.retryDue(c.tried, c.fails, ttl) : now - c.tried > ttl && (c.basis !== basis || (now - c.at > PLAN_OLD_MS && now - c.asked < PLAN_OLD_MS)))); };
  function refreshPlan(p, c, basis) {
    c.basis = basis; c.due = false;
    c.busy = kid(process.execPath, [META_CLI, 'plan', '--json', ...(p.file ? ['--project', p.file] : []), '--state', p.state, ...(o.budgetFile ? ['--budget', o.budgetFile] : [])], { timeout: 120000 }).then(s => JSON.parse(s))
        .then(v => { c.at = Date.now(); c.fails = 0; return v; }, e => { const why = String(e.message).slice(0, 300); c.fails++; return c.val && !c.val.error ? { ...c.val, failed: why } : { error: why }; })
        .then(v => { c.val = { ...v, project: p.name }; c.tried = Date.now(); c.busy = null; c.hash = planHash(v, Math.floor(Date.now() / 3600e3)); return c.val; });
  }
  // a lane's state changes by the clock too - a time rule of its answer comes (a hold ends, a hand-off got no next session), a running run goes
  // silent - and no file says so: the page kept the old words until some record came. The stream's part lanes = the last such moment (told at
  // most once a minute: a late beat's line counts seconds) and the silent runs, by the kept fold and one stat per running run
  const lapsed = new Map();   // p.name -> { at, told }
  async function clockSig(p) {
    const s = cx.stCached(p), now = Date.now(), at = lanesLapse(s.items, now), l = lapsed.get(p.name);
    if (at > (l?.at ?? 0) && now - (l?.told ?? 0) >= 60e3) lapsed.set(p.name, { at, told: now });
    const silent = await Promise.all(runsOf(s).filter(r => r.state === 'running').map(async r => (now - await fs.promises.stat(hbPath(p.state, r.id)).then(x => x.mtimeMs, () => Date.parse(r.created)) > STALE_MS ? r.id : null)));
    return [lapsed.get(p.name)?.at ?? 0, ...silent.filter(Boolean)].join(' ');
  }
  return {
    routes: {
      // dash-speed S13: the archived lanes were 236 of norn's 298 rows and 1 MB of the 1.24 MB answer; they load (?archived=1, those
      // alone) when the page's Archived group is shown. The default answer counts them (archived_n) from the records, no row built, and carries
      // the Planned group (null only while no shown project's tree is in; a project whose tree is not in adds no row)
      'GET /api/lanes': async ({ url }) => { const ps = pick(url, { all: true }), arch = url.searchParams.get('archived') === '1';
        await Promise.all(ps.map(cx.use('inbox').inbox));   // stage LANES: Needs you is the Inbox's rows that name a lane - the world's needs (worldOf), so the Inbox first
        const rows = await lanesWithSpend(ps, arch ? { all: true, pick: l => l.state === 'archived' } : {});
        const by = new Map((await Promise.all(ps.map(p => withCards(p, rows.filter(l => l.project === p.name))))).flat().map(l => [`${l.project}|${l.name}`, l]));
        const out = answerOf(rows.map(l => by.get(`${l.project}|${l.name}`)));
        if (arch) return out;
        const pl = ps.map(plannedOf);
        return { ...out, planned: pl.every(x => x === null) ? null : pl.flatMap(x => x ?? []), backlog: backlogOf(ps), archived_n: ps.reduce((n, p) => n + Object.values(st(p).items).filter(i => i.kind === 'lane' && i.state === 'archived').length, 0) }; },
      'GET /api/lane': ({ url }) => laneDetail(one(url), String(url.searchParams.get('lane') ?? '')),
      'GET /api/branches': async ({ url }) => {
        const vs = await Promise.all(pick(url, { all: true }).map(branchesOf));   // the page counts its state chips from the rows
        return { rows: vs.flatMap(v => v.rows), states: BRANCH_STATES, scans: vs.map(v => ({ project: v.project, at: v.at, error: v.error })) };
      },
      'GET /api/deliverables': async ({ url }) => {
        const ps = pick(url, { all: true }), vs = ps.map(deliverablesOf), id = url.searchParams.get('id');   // RM-46 S3: + the other homes' DLVs (read-only copies)
        const away = (await Promise.all(ps.map(async p => (await copyItemsAsync(p.state, 'deliverable')).map(it => ({ ...dlvCopyRow(it), project: p.name }))))).flat();
        const rows = [...vs.flatMap(v => v.rows), ...away], pending = vs.some(v => v.pending);
        if (id !== null) return { row: rows.find(r => r.id === id) ?? null, pending };
        return { rows: rows.map(r => Object.fromEntries(DLV_LIST.filter(k => r[k] != null).map(k => [k, r[k]]))), backlog: backlogOf(ps), pending, error: vs.map(v => v.error).filter(Boolean).join('; ') || null };
      },
      'GET /api/plan': ({ url }) => ({ parts: pick(url, { all: true }).map(planOf) }),
      'POST /api/claim/take': async ({ data }) => { const p = cx.projectOf(data);   // RM-46 S3: the owner's take over of another home's STALE work claim (the CLI checks stale on this home's clock)
        if (typeof data.lane !== 'string' || !/^[a-z][a-z0-9]{0,7}\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(data.lane)) throw fail(400, 'lane must be <home>/<lane>');
        const r = await metaCli(['claim', 'take', data.lane, '--project', p.name, ...(machineFile ? ['--machine', machineFile] : [])]);
        if (r.code) throw cliFail(r);
        return { ok: true, line: r.out.trim() };
      },
      // the Branches sub-view's row actions: `norn branches <verb>` in a child (git never blocks the loop); each answer carries its Undo
      'POST /api/branches/refresh': ({ data }) => { const p = cx.projectOf(data); return { ok: true, started: spawnRefresh(p, p.state, { spawnFn: cx.o.branchesSpawnFn }) }; },   // o.branchesSpawnFn: a test's child
      'POST /api/branches/act': async ({ data }) => { const p = cx.projectOf(data);
        const verb = String(data.act ?? ''), arg = verb === 'rmwt' ? data.path : data.branch;
        if (!['delete', 'rmwt', 'adopt', 'undo'].includes(verb)) throw fail(400, 'act must be delete | rmwt | adopt | undo');
        if (verb !== 'undo' && (typeof arg !== 'string' || !arg || arg.startsWith('-'))) throw fail(400, verb === 'rmwt' ? 'path is required' : 'branch is required');
        if (!p.file) throw fail(400, 'the project has no project.json');
        const args = [META_CLI, 'branches', ...(verb === 'undo' ? ['undo', '--undo', JSON.stringify(data.undo ?? {})] : [verb, arg]), ...(verb === 'adopt' && data.lane ? ['--lane', String(data.lane)] : []), '--json', '--project', p.file, '--state', p.state];
        let o; try { o = await run(process.execPath, args, { timeout: 120000 }); } catch (e) { throw fail(409, String(e.message).replace(/^Process exited \d+: /, '').replace(/^error: /, '').split('\n')[0]); }
        const r = JSON.parse(String(o).trim().split('\n').pop());
        return { ok: true, act: verb, ...r, undo: verb === 'delete' || verb === 'rmwt' ? r : verb === 'adopt' ? { lane: r.lane } : null };
      },
      'POST /api/lane/archive': ({ data }) => { const p = cx.projectOf(data);   // item 9: work not on main needs the owner's override (records.mjs)
        return rec(p, { kind: 'lane', ev: data.unarchive === true ? 'unarchive' : 'archive', id: laneId(String(data.lane), p.state), by: 'dashboard', data: data.override ? { override: String(data.override) } : {} }); },
    },
    // the core's GET snapshot (primeFor) asks it: the deliverables cache, the PR fix cache, the merge queue's words, the lane rules and paths, the branch scan, the overlap, the briefs folder
    prime: p => prime({ files: [path.join(p.state, AUTO_FILE), ...fixFiles(p.state), mqWhyFile(p.state), laneRulesFile(p.state), lanePathsFile(p.state), branchesFile(p.state), overlapFile(p.state), collideFile(p.state)], stats: [briefsDirOf(p)] }),
    sig: async p => ({ dlv: dlv.get(p.name)?.sig ?? '-', plan: plans.get(p.name)?.hash ?? '-', lanes: await clockSig(p) }),   // the stream's `derived` parts dlv, plan (their content hashes) and lanes
    share: { worldOf, rowsOf, withDriver, primeBriefs, progressOf, cardOf, stopSaid, laneCounts, briefsDirOf, backlogOf, deliverablesOf, refreshDlv, plans, planOf, planDue, refreshPlan },
  };
};
