// The shell's routes (PLAN-W9 3.4, stage D5): what every page shows around itself - the status strip (GET /api/strip: the run records,
// never the run tree; the headcount, the reach, the usage, the pause, the first-run box), the Overview (GET /api/overview) and the
// project list (GET /api/projects: the switcher and the Home's pick order, each with its needs-you count). The usage reading the strip, the
// Overview, the Home and the Inbox's hold row read is written here (readingOf, usage). server.mjs loads it with every module of the
// folder; the core and the other pages take its share through cx.use('shell'). It imports neither server.mjs nor another route module.
import fs from 'node:fs';
import path from 'node:path';
import { billingOf, spendDay, usdCap } from '../../lib/billing.mjs';
import { usageReading, readingFile } from '../../lib/status.mjs';
import { nextReset, parseReset } from '../../lib/cost.mjs';
import { isLandingStage } from '../../lib/usageguard.mjs';
import { hbPath, STALE_MS, mergeWorkers } from '../../lib/runs.mjs';
import { lanesState } from '../../lib/lanestate.mjs';
import { ledgerConfig } from '../../lib/ledger.mjs';
import { alertLimits } from '../../lib/sync.mjs';
import { headcount as countHeads } from '../../lib/headcount.mjs';
import { CAPS_FILE } from '../../lib/homecaps.mjs';
import { homeOf as homeIdOf, copyItemsAsync, HOME_RE } from '../../lib/records.mjs';
import { SHARE_KEY, CEILING, shareOf } from '../../lib/share.mjs';
import { parsePause } from '../../lib/pausemode.mjs';
import { runHarness } from '../../lib/executors.mjs';
import { prime, statA } from '../../lib/fsnap.mjs';
import { slopDir } from '../../lib/slop/host.mjs';
import { authFile } from '../../lib/authguard.mjs';
import { cacheFile as vendorCacheFile } from '../../lib/vendorstatus.mjs';
import { isNeed, needsYou } from '../terms.mjs';

// model-limits S2e: the reading's model readings ({ family, label, pct }: STATUS's `- model reading` lines; a fresh live weekly replaces only the weekly)
const readingsOf = r => (r?.models ?? []).filter(x => Number.isFinite(x.reading)).map(x => ({ family: x.family, label: x.label, pct: x.reading }));

export default cx => {
  const { o, iso, st, stAsync, runsOf, read, readA, policyOf, pausedFiles, pauseView, machine, machineFile, metaRootDir, projectsDir, FIRST_LANE } = cx;
  // dash-speed S13: spend = the API-billing figures of the last 24 h (spendDayOf; null for any other billing)
  const spendDayOf = async (p, m) => billingOf(m)?.type === 'api' ? await cx.use('spend').spendCached('day|' + path.dirname(p.state), () => spendDay(path.dirname(p.state), Date.now(), { projectsDir })) : null;
  // usage-onereading S1 (RM-a-129): the account's ONE reading (status.mjs usageReading: <state root>/usage-reading.json, the newest tick of
  // any project), never this project's STATUS.md - so every project's pages show the same weekly and model readings; counted under
  // another calibration = unknown until a tick counts it again
  const readingOf = (p, m) => { const root = path.dirname(path.resolve(p.state)); return usageReading(root, m, read(readingFile(root))); };
  function usage(p, m, spend) {
    const r = readingOf(p, m), parsed = { rate: r?.rate ?? null, cap: r?.cap ?? null, weekly: r?.weekly ?? null, rateOK: r ? r.rateOK : null, models: readingsOf(r), readingAt: r?.at ?? null };
    let live = null; try { live = o.liveUsage ? JSON.parse(read(o.liveUsage, 'null')) : null; } catch { live = null; }
    const at = Date.parse(live?.at_utc ?? ''), ageMinutes = Number.isFinite(at) ? Math.max(0, (Date.now() - at) / 60000) : null;
    const fresh = !!live && typeof live.seven_day_pct === 'number' && ageMinutes !== null && ageMinutes < 30;
    const stop = m.weekly_stop_pct ?? null, used = fresh ? live.seven_day_pct : parsed.weekly;
    // billing modes (lib/billing.mjs): the mode in words; API billing = the last 24 h of spend vs the daily $ cap, no weekly guard
    const bm = billingOf(m), b = bm ? { name: bm.name, label: bm.label, type: bm.type } : null;
    if (bm?.type === 'api') {
      // gap #9: ended runs + running runs (live estimate) + the dashboard chats; live = the running runs' $ by run id (Running table)
      const s = spend, cap = usdCap(m);   // dash-speed S13: the kept figures (spendDayOf), never computed per answer
      return { ...parsed, source: 'api', billing: { ...b, usd: s.usd, runs: s.runs, ended_usd: s.ended_usd, live_usd: s.live_usd, live_runs: s.live_runs, chat_usd: s.chat_usd, chat_turns: s.chat_turns, live: s.live, cap }, weeklyStopPct: null, weeklyUsed: null, resetAt: null, guard: cap !== null && s.usd >= cap ? 'STOP' : 'ok' };
    }
    return { ...parsed, source: fresh ? 'live' : 'estimate', billing: b, estimate: { weekly: parsed.weekly, rate: parsed.rate, cap: parsed.cap },
      weeklyStopPct: stop, weeklyUsed: used ?? null, resetAt: nextReset(parseReset(m.reset)),
      guard: stop === null || used === null || used === undefined ? 'unknown' : used >= stop ? 'STOP' : 'ok' };
  }
  // per-executor usage of claude-compatible providers (own accounts, never in BURN): runs ended in the last 7 days
  function providerUsage(ps) {
    const cut = Date.now() - 7 * 86400000, by = {};
    for (const p of ps) for (const r of runsOf(st(p)).filter(r => r.data.kind === 'provider' && Date.parse(r.updated) >= cut)) {
      const u = r.end?.usage || {}, x = by[r.data.executor] ??= { name: r.data.executor, runs: 0, tokens: 0, cost_usd: 0 };
      x.runs++; x.tokens += ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'].reduce((a, k) => a + (Number(u[k]) || 0), 0);
      x.cost_usd += Number(r.end?.cost_usd) || 0;
    }
    return Object.values(by);
  }
  // RM-18 S2: the Overview strip, one count set per Norn. Urd = what landed (a MERGE run that ended done, or a run ruled landed: norn
  // runs landed), Verdandi = what runs and what is parked, Skuld = open questions, queued runs, the next check-in (the last check-in's
  // start + the cadence; null = not known). lane-state S5: running and parked are counted from the lanes' states (laneCounts over
  // lanesState, the kept answer the Lanes rows read: no row is built), on /api/strip and /api/overview alike - the lane records' own
  // "parked" counted a lane that runs or has landed since, and the Overview counted its table's runs where the strip counted lanes
  function stripOf(ps, m) {
    const day = new Date(); day.setHours(0, 0, 0, 0);
    const evTs = (i, ev) => [...i.history].reverse().find(h => h.ev === ev)?.ts ?? null;
    const { laneCounts, worldOf } = cx.use('lanes'), landed = [], n = { ...laneCounts(ps.flatMap(p => lanesState(worldOf(p)))), questions: 0, queued: 0 };
    let ck = null;
    for (const p of ps) for (const i of Object.values(st(p).items)) {
      if (i.kind === 'question' && i.state === 'open') n.questions++;
      else if (i.kind === 'run') {
        if (i.data.kind === 'checkin') { const t = evTs(i, 'start'); if (t && (!ck || t > ck)) ck = t; continue; }
        if (i.state === 'queued' && i.data.role !== 'helper') n.queued++;
        const ts = i.landed ? evTs(i, 'landed') : String(i.data.stage ?? '').toUpperCase() === 'MERGE' && i.end?.outcome === 'done' ? evTs(i, 'end') : null;
        if (ts) landed.push({ run: i.id, lane: i.data.lane ?? null, project: p.name, ts });
      }
    }
    landed.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
    const every = m.policy?.cadence?.checkin_interval_min ?? null;
    return { landed_today: landed.filter(l => Date.parse(l.ts) >= day.getTime()).length, last_landed: landed[0] ?? null, ...n,
      checkin: { every_min: every, next: Number.isFinite(every) && ck ? new Date(Date.parse(ck) + every * 60000).toISOString() : null } };
  }
  // NORN-UI-NAV: the shell's status strip (GET /api/strip) - light: running runs counted from the run records (never agents(), the
  // run tree: it took 40-60 s on a big project), the needs-you count (terms.mjs), usage vs the guard and the hourly cap, the next
  // check-in, the pause; + the first-run box and the setup gaps the landing shows. Same numbers as the Overview's fields.
  // merge-slot: the Claude pool as the fill splits it - the merges in the merge slots (budget.merge_workers) apart from the lane workers
  const claudePool = (stages, m) => { const merge = Math.min(stages.filter(isLandingStage).length, mergeWorkers(m));
    return { claude: { n: stages.length - merge, cap: m.max_claude_workers ?? null }, merge: { n: merge, cap: mergeWorkers(m), reserved: mergeWorkers(m) > 0 } }; };
  // dash-owner-1123 s.6: the homes' names (sync.mjs's cache)
  const homeNamesOf = async () => { const cfg = metaRootDir ? ledgerConfig(machine, { metaRoot: metaRootDir, machineFile }) : null; if (!cfg) return {}; try { return JSON.parse(await readA(path.join(cfg.dir, 'home-names.json'), '{}')) || {}; } catch { return {}; } };
  async function statusStrip(ps) {
    const m = policyOf(ps[0]), live = ps.flatMap(p => runsOf(st(p)).filter(r => r.state === 'running').map(r => ({ ...r, project: p.name })));
    const codexR = r => runHarness(r.data) === 'codex', agyR = r => runHarness(r.data) === 'agy', claudeR = r => !codexR(r) && !agyR(r) && (r.data.kind === 'worker' || r.data.kind === 'fake');
    let needs = 0; for (const p of ps) needs += needsYou(await cx.use('inbox').inbox(p));
    const meterP = ps.length === 1 && m.policy?.slop?.enabled ? ps[0] : null;
    if (meterP) await prime({ files: [path.join(slopDir(meterP.state), 'series.json')] });
    const strip = stripOf(ps, m);   // its lane counts build no row (dash-speed S13: every row of the project was 130 ms of each /api/strip)
    return { now: iso(), projects: ps.map(p => p.name), needs_you: needs,
      running: { ...claudePool(live.filter(claudeR).map(r => r.data.stage), m), codex: { n: live.filter(codexR).length, cap: m.max_codex ?? null }, agy: { n: live.filter(agyR).length, cap: m.max_agy ?? null } },
      home_names: await homeNamesOf(),
      model_aliases: (await cx.use('settings').catalogueOf(ps[0])).aliases?.claude ?? {},   // the model chip names an alias run's version (cells.mjs exChip)
      headcount: await headcountOf(), reach: cx.use('remote').reachStrip(),   // header-agents S6: the one count the Workers box reads (the old pool / share payload is gone)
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
  async function headcountOf() {
    const js = async f => { try { const x = JSON.parse(await readA(f, 'null')); return x && typeof x === 'object' ? x : null; } catch { return null; } };
    const budget = (await js(o.budgetFile)) ?? {}, cfg = metaRootDir ? ledgerConfig(machine, { metaRoot: metaRootDir, machineFile }) : null, names = await homeNamesOf(), away = new Map(); let self = null;
    const newer = (a, b) => (!a || Date.parse(b ?? '') > Date.parse(a) ? b ?? a : a);
    const rows = await Promise.all(cx.projects.map(async p => {
      const rs = runsOf(await stAsync(p)), sh = shareOf(budget, p.name), synced = (await readA(path.join(p.state, 'home.json'), null)) !== null;
      const beats = Object.fromEntries(await Promise.all(rs.filter(r => r.state === 'running').map(async r => [r.id, (await statA(hbPath(p.state, r.id)))?.mtimeMs ?? null])));
      const pauses = await Promise.all(pausedFiles(p).map(async f => [f, await readA(f, null)])), pz = pauses.find(([, raw]) => raw !== null);
      if (synced) {
        const me = homeIdOf(p.state)?.id; if (me && !self) self = { home: me, name: names[me] ?? null };
        const limit = alertLimits(policyOf(p).policy).heartbeat_min, copies = await copyItemsAsync(p.state, 'run');
        for (const d of await fs.promises.readdir(path.join(p.state, 'homes'), { withFileTypes: true }).catch(() => [])) {
          if (!d.isDirectory() || !HOME_RE.test(d.name) || d.name === me) continue;
          const [seen, caps] = await Promise.all(['seen.json', CAPS_FILE].map(x => js(path.join(p.state, 'homes', d.name, x))));
          const h = away.get(d.name) ?? away.set(d.name, { home: d.name, name: names[d.name] ?? null, polled_at: null, heartbeat_min: limit, projects: [], runs: [], caps: {} }).get(d.name);
          h.polled_at = newer(h.polled_at, typeof seen?.polled_at === 'string' ? seen.polled_at : null); h.heartbeat_min = Math.min(h.heartbeat_min, limit);
          if (caps) h.caps[p.name] = caps;
          h.projects.push(p.name); h.runs.push(...copies.filter(r => r.home === d.name).map(r => ({ ...r, project: p.name })));
        }
      }
      return { name: p.name, runs: rs, beats, share: { reserve: sh.reserve, ceiling: Number.isInteger(budget[SHARE_KEY]?.[p.name]?.[CEILING]) ? sh.ceiling : null }, pause: pz ? parsePause(pz[1], pz[0]).mode : null, synced };
    }));
    return countHeads({ now: Date.now(), staleMs: STALE_MS, budget, projects: rows.sort((a, b) => a.name.localeCompare(b.name)), homes: [...away.values()].sort((a, b) => a.home.localeCompare(b.home)),
      sync: cfg ? await js(path.join(cfg.dir, 'sync-fetch.json')) : null, sessions: cx.use('runs').agentsState(), me: self });
  }
  async function overview(ps) {
    const m = policyOf(ps[0]);
    const needs = [], tree = [];
    for (const p of ps) { needs.push(...(await cx.use('inbox').inbox(p)).filter(isNeed)); tree.push(...await cx.use('runs').agents(p)); }
    const live = tree.filter(n => n.state === 'running');
    const isCodex = n => runHarness(n) === 'codex', isAgy = n => runHarness(n) === 'agy', isClaude = n => !isCodex(n) && !isAgy(n) && (n.kind === 'worker' || n.kind === 'fake');
    const codex = live.filter(isCodex).length, agy = live.filter(isAgy).length;
    // the Running table lists exactly the runs its header counts (VISUAL-B S1 bug 1), each with its lane's row (runningRows: the lane's
    // own state and line, whatever it is - this route wrote "Running" on the row of a lane whose run Lanes called lost)
    const counted = live.filter(n => isCodex(n) || isAgy(n) || isClaude(n)), on = new Set(counted.map(n => `${n.project}|${n.lane}`));
    const { runningRows, rowsOf } = cx.use('lanes'), running = runningRows(counted, ps.flatMap(p => rowsOf(p, { pick: (_l, name) => on.has(`${p.name}|${name}`) })));
    // burn30 = cache tokens of the last 30 min with no model or token split: no list price, so no %/h (usage-priced S1; priced burn: S2)
    const burners = tree.flatMap(n => [n, ...(n.children || [])]).filter(n => n.burn30 > 0)
      .map(n => ({ id: n.id, project: n.project, lane: n.lane ?? null, burn30: n.burn30 }))
      .sort((a, b) => b.burn30 - a.burn30).slice(0, 5);
    return { now: iso(), projects: ps.map(p => p.name), needs_you: needsYou(needs), needs,
      running: { ...claudePool(live.filter(isClaude).map(n => n.stage), m), codex: { n: codex, cap: m.max_codex ?? null }, agy: { n: agy, cap: m.max_agy ?? null }, lanes: running },
      burn: { usage: usage(ps[0], m, await spendDayOf(ps[0], m)), top: burners, executors: providerUsage(ps) },
      strip: stripOf(ps, m), ...pauseView(ps), checkin_locked: ps.some(p => cx.use('runs').lockFresh(p)),
      // META-OOTB F-1: a project with no records yet gets the first-task box (+ the caps in force; null = unset = no limit)
      first_run: ps.length === 1 && !Object.keys(st(ps[0]).items).length ? { project: ps[0].name, lane: FIRST_LANE,
        caps: Object.fromEntries(['max_claude_workers', 'max_codex', ...(m.max_agy != null ? ['max_agy'] : []), 'weekly_stop_pct', 'usage_rate_cap_pct_per_h'].map(k => [k, m[k] ?? null])) } : null,
      backlog: cx.use('lanes').backlogOf(ps),   // MERGE-FIRST (4)
      setup: ps.length === 1 ? cx.use('context').setupOf(ps[0]) : null };   // META-ADOPT A3: the setup gaps (rules, caps nobody chose, no merge gate)
  }
  return {
    routes: {
      'GET /api/projects': Object.assign(async () => { await cx.reloadProjectsA(); const needs = await Promise.all(cx.projects.map(async p => needsYou(await cx.use('inbox').inbox(p)))); return { projects: cx.projects.map((p, i) => ({ name: p.name, title: p.title ?? p.name, needs: needs[i] })) }; }, { every: true }),   // every: the core primes every project; needs: the Home's pick order
      'GET /api/overview': ({ url }) => overview(cx.pick(url, { all: true })),
      'GET /api/strip': ({ url }) => statusStrip(cx.pick(url, { all: true })),
    },
    // the core's GET snapshot (primeFor) asks it: the account's usage reading (usage-onereading S1), the auth guard, the vendor status, live usage
    prime: p => prime({ files: [readingFile(path.dirname(path.resolve(p.state))), authFile(p.state), vendorCacheFile(p.state), ...(o.liveUsage ? [o.liveUsage] : [])] }),
    share: { readingOf, usage, spendDayOf },
  };
};
