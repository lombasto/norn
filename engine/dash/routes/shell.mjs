// The shell's routes (PLAN-W9 3.4, stage D5): what every page shows around itself - the status strip (GET /api/strip: the run records,
// never the run tree; the headcount, the reach, the usage, the pause, the first-run box) and the project list (GET /api/projects: the
// switcher and the Home's pick order, each with its needs-you count). The usage reading the strip, the Home and the Inbox's hold row read
// is written here (readingOf, usage), and the owner's timed lift of the rate hold is driven here (POST /api/rate). dash-speed S16: GET /api/overview is gone (12-21 s a call, and no page asked for it since the header
// moved to /api/strip). server.mjs loads it with every module of the folder; the core and the other pages take its share through
// cx.use('shell'). It imports neither server.mjs nor another route module.
import path from 'node:path';
import { billingOf, spendDay, usdCap } from '../../lib/billing.mjs';
import { weekReset } from '../../lib/status.mjs';
import { nextReset } from '../../lib/cost.mjs';
import { liveOf, usageReading, readingFile } from '../../lib/liveusage.mjs';
import { isLandingStage } from '../../lib/usageguard.mjs';
import { mergeWorkers } from '../../lib/capacity.mjs';
import { hbPath, STALE_MS } from '../../lib/heartbeat.mjs';
import { lanesState, takenOver } from '../../lib/lanestate.mjs';
import { ledgerConfig } from '../../lib/ledger.mjs';
import { alertLimits } from '../../lib/sync.mjs';
import { headcount as countHeads, kindOf } from '../../lib/headcount.mjs';
import { CAPS_FILE } from '../../lib/homecaps.mjs';
import { homeOf as homeIdOf, copyItems, copyFile, HOME_RE } from '../../lib/records.mjs';
import { memo, heldEntry } from '../../lib/livestate.mjs';
import { SHARE_KEY, CEILING, shareOf } from '../../lib/share.mjs';
import { parsePause } from '../../lib/pausemode.mjs';
import { runPool } from '../../lib/executors.mjs';
import { prime, statA, readdirA } from '../../lib/fsnap.mjs';
import { slopDir } from '../../lib/slop/host.mjs';
import { authFile } from '../../lib/authguard.mjs';
import { cacheFile as vendorCacheFile } from '../../lib/vendorstatus.mjs';
import { needsYou } from '../terms.mjs';
import { shapeWaits } from '../../lib/runasks.mjs';
import { deployFactA } from '../../lib/deploy.mjs';
import { LIFT_MIN } from '../../lib/ratelift.mjs';

// model-limits S2e: the reading's model readings ({ family, label, pct, stale (S7e: rated off an older week's calibration; true only) }: STATUS's
// `- model reading` lines; a fresh live weekly replaces only the weekly)
const readingsOf = r => (r?.models ?? []).filter(x => Number.isFinite(x.reading)).map(x => ({ family: x.family, label: x.label, pct: x.reading, ...(x.stale ? { stale: true } : {}) }));

export default cx => {
  const { o, iso, st, stAsync, runsOf, read, readA, policyOf, pausedFiles, pauseView, machine, machineFile, metaRootDir, projectsDir, FIRST_LANE, fail, line } = cx;
  // dash-speed S13: spend = the API-billing figures of the last 24 h (spendDayOf; null for any other billing)
  const spendDayOf = async (p, m) => billingOf(m)?.type === 'api' ? await cx.use('spend').spendCached('day|' + path.dirname(p.state), () => spendDay(path.dirname(p.state), Date.now(), { projectsDir })) : null;
  // usage-onereading S1 (RM-a-129): the account's ONE reading (status.mjs usageReading: <state root>/usage-reading.json, the newest tick of
  // any project), never this project's STATUS.md - so every project's pages show the same weekly and model readings; counted under
  // another calibration = unknown until a tick counts it again
  const readingOf = (p, m) => { const root = path.dirname(path.resolve(p.state)); return usageReading(root, m, read(readingFile(root))); };
  // rate-override S3: lift = the owner's lift in force ({ by, until }, status.mjs usageSection) - rateOK is the lifted verdict, rate the measured one
  function usage(p, m, spend) {
    const r = readingOf(p, m), parsed = { rate: r?.rate ?? null, cap: r?.cap ?? null, weekly: r?.weekly ?? null, rateOK: r ? r.rateOK : null, lift: r?.lift ?? null, models: readingsOf(r), readingAt: r?.at ?? null };
    // model-limits S3c: the account's own reading by liveusage's one freshness rule (liveOf), as STATUS, the guard and calib take it
    const live = o.liveUsage ? liveOf(read(o.liveUsage, 'null')) : null;
    const stop = m.weekly_stop_pct ?? null, used = live ? live.seven_day_pct : parsed.weekly;
    // billing modes (lib/billing.mjs): the mode in words; API billing = the last 24 h of spend vs the daily $ cap, no weekly guard
    const bm = billingOf(m), b = bm ? { name: bm.name, label: bm.label, type: bm.type } : null;
    if (bm?.type === 'api') {
      // gap #9: ended runs + running runs (live estimate) + the dashboard chats; live = the running runs' $ by run id
      const s = spend, cap = usdCap(m);   // dash-speed S13: the kept figures (spendDayOf), never computed per answer
      return { ...parsed, source: 'api', billing: { ...b, usd: s.usd, runs: s.runs, ended_usd: s.ended_usd, live_usd: s.live_usd, live_runs: s.live_runs, chat_usd: s.chat_usd, chat_turns: s.chat_turns, live: s.live, cap }, weeklyStopPct: null, weeklyUsed: null, resetAt: null, guard: cap !== null && s.usd >= cap ? 'STOP' : 'ok' };
    }
    return { ...parsed, source: live ? 'live' : 'estimate', billing: b, estimate: { weekly: parsed.weekly, rate: parsed.rate, cap: parsed.cap },
      weeklyStopPct: stop, weeklyUsed: used ?? null, resetAt: nextReset(weekReset(m, live).iso),
      guard: stop === null || used === null || used === undefined ? 'unknown' : used >= stop ? 'STOP' : 'ok' };
  }
  // RM-18 S2: the strip's counts, one set per Norn. Urd = what landed (a MERGE run that ended done, or a run ruled landed: norn
  // runs landed), Verdandi = what runs and what is parked, Skuld = open questions, queued runs, the next check-in (the last check-in's
  // start + the cadence; null = not known). lane-state S5: running and parked are counted from the lanes' states (laneCounts over
  // lanesState, the kept answer the Lanes rows read: no row is built) - the lane records' own "parked" counted a lane
  // that runs or has landed since, and the old Overview counted its table's runs where the strip counted lanes
  // strip-speed S1 (RM-b-82): a project's item counts once per fold - st(p) is a new object after any append (the store's memo), so a
  // WeakMap on it never answers from before a write; the walk over every item and its history was 20 ms of each warm answer
  const itemCounts = new WeakMap(), evTs = (i, ev) => { for (let k = i.history.length - 1; k >= 0; k--) if (i.history[k].ev === ev) return i.history[k].ts ?? null; return null; };
  function countsOf(p) {
    const s = st(p); let c = itemCounts.get(s); if (c) return c;
    c = { questions: 0, queued: 0, landed: [], ck: null };
    for (const i of Object.values(s.items)) {
      if (i.kind === 'question' && i.state === 'open') c.questions += shapeWaits(i) ? 0 : 1;   // AS4-r2: an unshaped question is the controller's, as in the Inbox
      else if (i.kind === 'run') {
        if (i.data.kind === 'checkin') { const t = evTs(i, 'start'); if (t && (!c.ck || t > c.ck)) c.ck = t; continue; }
        if (i.state === 'queued' && i.data.role !== 'helper') c.queued++;
        const ts = i.landed ? evTs(i, 'landed') : String(i.data.stage ?? '').toUpperCase() === 'MERGE' && i.end?.outcome === 'done' ? evTs(i, 'end') : null;
        if (ts) c.landed.push({ run: i.id, lane: i.data.lane ?? null, project: p.name, ts });
      }
    }
    itemCounts.set(s, c); return c;
  }
  function stripOf(ps, m) {
    const day = new Date(); day.setHours(0, 0, 0, 0);
    const { laneCounts, worldOf } = cx.use('lanes'), cs = ps.map(countsOf), landed = cs.flatMap(c => c.landed), n = { ...laneCounts(ps.flatMap(p => lanesState(worldOf(p)))), questions: 0, queued: 0 };
    let ck = null;
    for (const c of cs) { n.questions += c.questions; n.queued += c.queued; if (c.ck && (!ck || c.ck > ck)) ck = c.ck; }
    landed.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
    const every = m.policy?.cadence?.checkin_interval_min ?? null;
    return { landed_today: landed.filter(l => Date.parse(l.ts) >= day.getTime()).length, last_landed: landed[0] ?? null, ...n,
      checkin: { every_min: every, next: Number.isFinite(every) && ck ? new Date(Date.parse(ck) + every * 60000).toISOString() : null } };
  }
  // NORN-UI-NAV: the shell's status strip (GET /api/strip) - light: running runs counted from the run records (never agents(), the
  // run tree: it took 40-60 s on a big project), the needs-you count (terms.mjs), usage vs the guard and the hourly cap, the next
  // check-in, the pause; + the first-run box and the setup gaps the landing shows.
  // merge-slot: the Claude pool as the fill splits it - the merges in the merge slots (budget.merge_workers) apart from the lane workers
  const claudePool = (stages, m) => { const merge = Math.min(stages.filter(isLandingStage).length, mergeWorkers(m));
    return { claude: { n: stages.length - merge, cap: m.max_claude_workers ?? null }, merge: { n: merge, cap: mergeWorkers(m), reserved: mergeWorkers(m) > 0 } }; };
  // dash-owner-1123 s.6: the homes' names (sync.mjs's cache)
  // strip-speed S1: the ledger config once per dashboard (machine is fixed in cx; ledgerConfig asks the OS for the host name, a slow
  // syscall on Windows, and the strip asked it three times an answer)
  let ledger0; const ledgerOf = () => (ledger0 === undefined ? (ledger0 = metaRootDir ? ledgerConfig(machine, { metaRoot: metaRootDir, machineFile }) : null) : ledger0);
  const homeNamesOf = async () => { const cfg = ledgerOf(); if (!cfg) return {}; try { return JSON.parse(await readA(path.join(cfg.dir, 'home-names.json'), '{}')) || {}; } catch { return {}; /* a torn or bad cache (sync rewrites it): no names, each home shows its id until the next fetch */ } };
  async function statusStrip(ps) {
    const m = policyOf(ps[0]), live = ps.flatMap(p => runsOf(st(p)).filter(r => r.state === 'running').map(r => ({ ...r, project: p.name })));
    const codexR = r => runPool(r.data) === 'codex', agyR = r => runPool(r.data) === 'agy', claudeR = r => !codexR(r) && !agyR(r) && (r.data.kind === 'worker' || r.data.kind === 'fake');
    let needs = 0; for (const p of ps) needs += needsYou(await cx.use('inbox').inbox(p));
    const meterP = ps.length === 1 && m.policy?.slop?.enabled ? ps[0] : null;
    if (meterP) await prime({ files: [path.join(slopDir(meterP.state), 'series.json')] });
    const strip = stripOf(ps, m), names = await homeNamesOf();   // its lane counts build no row (dash-speed S13: every row of the project was 130 ms of each /api/strip)
    return { now: iso(), projects: ps.map(p => p.name), needs_you: needs,
      running: { ...claudePool(live.filter(claudeR).map(r => r.data.stage), m), codex: { n: live.filter(codexR).length, cap: m.max_codex ?? null }, agy: { n: live.filter(agyR).length, cap: m.max_agy ?? null } },
      home_names: names,
      model_aliases: (await cx.use('settings').catalogueOf(ps[0])).aliases?.claude ?? {},   // the model chip names an alias run's version (cells.mjs exChip)
      headcount: await headcountOf(names), reach: cx.use('remote').reachStrip(),   // header-agents S6: the one count the Workers box reads (the old pool / share payload is gone)
      usage: usage(ps[0], m, await spendDayOf(ps[0], m)), checkin: strip.checkin, strip, ...pauseView(ps), checkin_locked: ps.some(p => cx.use('runs').lockFresh(p)),
      first_run: ps.length === 1 && !Object.keys(st(ps[0]).items).length ? { project: ps[0].name, lane: FIRST_LANE,
        caps: Object.fromEntries(['max_claude_workers', 'max_codex', ...(m.max_agy != null ? ['max_agy'] : []), 'weekly_stop_pct', 'usage_rate_cap_pct_per_h'].map(k => [k, m[k] ?? null])) } : null,
      setup: ps.length === 1 ? cx.use('context').setupOf(ps[0]) : null, slop: meterP ? cx.use('slop').meterView(meterP, { full: false }) : null, speed: (await cx.speed.ready, cx.speed.strip()), version: cx.ver };
  }
  // end statusStrip
  // header-agents S2 (SPEC-header-agents section 9): /api/strip's `headcount` - headcount.mjs counts, this reads what it counts over, on
  // fs.promises only (a GET never reads sync): every registered project's runs with their heartbeat times, share and pause (never the
  // page's projects), each other home's run copy of every synced project with its receipt (seen.json polled_at, the newest over the
  // projects) and its published caps (caps.json, one per synced project: S8's per-project max), the last fetch (the ledger dir's
// sync-fetch.json), the process sample, and this home's id and name (the Workers box names its own row with it).
  // strip-speed S1 (RM-b-82): another home's run copy (6.6 MB on home b) was folded whole on every answer, 70 ms of a warm 180: the
  // copies at work (running or queued: all countHeads reads of them) are memoised by the versions of the copy logs the project's state
  // store follows (livestate memo; every GET polls the store first, so a fetched copy is folded anew), keyed by the homes listed too
  async function copiesAtWork(p, hs) {
    await prime({ files: hs.map(h => copyFile(p.state, h, 'run')).filter(f => !heldEntry(f)) });   // none held (no store, or a write not polled yet): read on fs.promises
    return memo(`strip copies ${path.resolve(p.state)} ${hs.join(',')}`, () => copyItems(p.state, 'run').filter(r => r.state === 'running' || r.state === 'queued'));
  }
  // strip-speed S1: a fold's runs at work (queued or running: all countProject counts) and the own executors every run names (each a row
  // at 0), once per fold - the walk over every run of the project (kindOf each) was a tenth of the head count
  const workOf = new WeakMap(), atWork = s => workOf.get(s) ?? workOf.set(s, (rs => ({ runs: rs.filter(r => r.state === 'running' || r.state === 'queued'),
    executors: [...new Set(rs.filter(r => kindOf(r.data) === 'own').map(r => r.data.executor))] }))(runsOf(s))).get(s);
  async function headcountOf(names) {
    const js = async f => { try { const x = JSON.parse(await readA(f, 'null')); return x && typeof x === 'object' ? x : null; } catch { return null; } };
    const budget = (await js(o.budgetFile)) ?? {}, cfg = ledgerOf(), away = new Map(); let self = null;
    const newer = (a, b) => (!a || Date.parse(b ?? '') > Date.parse(a) ? b ?? a : a);
    const rows = await Promise.all(cx.projects.map(async p => {
      const fold = await stAsync(p), w = atWork(fold), rs = w.runs, sh = shareOf(budget, p.name), synced = (await readA(path.join(p.state, 'home.json'), null)) !== null;
      const beats = Object.fromEntries(await Promise.all(rs.filter(r => r.state === 'running').map(async r => [r.id, (await statA(hbPath(p.state, r.id)))?.mtimeMs ?? null])));
      const pauses = await Promise.all(pausedFiles(p).map(async f => [f, await readA(f, null)])), pz = pauses.find(([, raw]) => raw !== null);
      if (synced) {
        const me = homeIdOf(p.state)?.id; if (me && !self) self = { home: me, name: names[me] ?? null };
        const hs = (await readdirA(path.join(p.state, 'homes'))).filter(d => d.isDirectory() && HOME_RE.test(d.name)).map(d => d.name).sort();
        const limit = alertLimits(policyOf(p).policy).heartbeat_min, copies = await copiesAtWork(p, hs);
        for (const id of hs.filter(x => x !== me)) {
          const [seen, caps] = await Promise.all(['seen.json', CAPS_FILE].map(x => js(path.join(p.state, 'homes', id, x))));
          const h = away.get(id) ?? away.set(id, { home: id, name: names[id] ?? null, polled_at: null, heartbeat_min: limit, projects: [], runs: [], caps: {} }).get(id);
          h.polled_at = newer(h.polled_at, typeof seen?.polled_at === 'string' ? seen.polled_at : null); h.heartbeat_min = Math.min(h.heartbeat_min, limit);
          if (caps) h.caps[p.name] = caps;
          h.projects.push(p.name); h.runs.push(...copies.filter(r => r.home === id && !takenOver(r, runsOf(fold))).map(r => ({ ...r, project: p.name })));
        }
      }
      return { name: p.name, runs: rs, executors: w.executors, beats, share: { reserve: sh.reserve, ceiling: Number.isInteger(budget[SHARE_KEY]?.[p.name]?.[CEILING]) ? sh.ceiling : null }, pause: pz ? parsePause(pz[1], pz[0]).mode : null, synced, deploy: await deployFactA(p, p.state) };
    }));
    return countHeads({ now: Date.now(), staleMs: STALE_MS, budget, projects: rows.sort((a, b) => a.name.localeCompare(b.name)), homes: [...away.values()].sort((a, b) => a.home.localeCompare(b.home)),
      sync: cfg ? await js(path.join(cfg.dir, 'sync-fetch.json')) : null, sessions: cx.use('runs').agentsState(), me: self });
  }
  return {
    routes: {
      'GET /api/projects': Object.assign(async () => { await cx.reloadProjectsA(); const needs = await Promise.all(cx.projects.map(async p => needsYou(await cx.use('inbox').inbox(p)))); return { projects: cx.projects.map((p, i) => ({ name: p.name, title: p.title ?? p.name, needs: needs[i] })) }; }, { every: true }),   // every: the core primes every project; needs: the Home's pick order
      'GET /api/strip': ({ url }) => statusStrip(cx.pick(url, { all: true })),
      // rate-override S3 (DEC-b-200): the owner's timed lift of the rate hold is `norn rate lift` run as a child, as /api/pause runs norn
      // pause, so the dashboard and the CLI lift the same way (the decision, every project's STATUS, the fill). Exactly { lift: minutes,
      // why } or { end: true } beside project: anything else runs nothing. The child says --as dashboard: the who of its record
      'POST /api/rate': async ({ data }) => { const p = cx.projectOf(data), keys = Object.keys(data).filter(k => k !== 'project').sort().join(',');
        const lift = keys === 'lift,why' && Number.isInteger(data.lift) && data.lift >= LIFT_MIN.min && data.lift <= LIFT_MIN.max && typeof data.why === 'string' && line(data.why) !== '';
        if (!lift && !(keys === 'end' && data.end === true)) throw fail(400, `give exactly { lift: whole minutes ${LIFT_MIN.min}-${LIFT_MIN.max}, why: the owner's words } or { end: true }`);
        const r = await cx.metaCli(['rate', 'lift', ...(lift ? ['--min', String(data.lift), '--why', line(data.why)] : ['--end']), '--state', p.state, '--as', 'dashboard']);
        if (r.code) throw cx.cliFail(r);
        return { ok: true, out: r.out.trim() };
      },
    },
    // the core's GET snapshot (primeFor) asks it: the account's usage reading (usage-onereading S1), the auth guard, the vendor status, live usage
    prime: p => prime({ files: [readingFile(path.dirname(path.resolve(p.state))), authFile(p.state), vendorCacheFile(p.state), ...(o.liveUsage ? [o.liveUsage] : [])] }),
    share: { readingOf, usage, spendDayOf },
  };
};
