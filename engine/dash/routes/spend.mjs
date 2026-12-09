// The Spend page's routes (PLAN-W9 3.4, stage D5): the usage view (GET /api/usage: the cost roll-up per lane, the week, the class
// table, the advice cards, the replay report, the hand-off savings the tick stored and, with API billing, the $ per lane), the advice card's one tap (POST /api/advice), the
// account refresh worker (account-refresh.mjs: the transcripts root scanned off the loop) and the kept API-billing spend the strip and
// the Lanes rows read. Its refresher step (refreshSpend) is run once per turn by the core, before the per-project steps; its close
// hook ends the account worker. server.mjs loads it with every module of the folder; the core and the other pages take its share through
// cx.use('spend'). It imports neither server.mjs nor another route module.
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { billingOf, spendBreakdown } from '../../lib/billing.mjs';
import { snap, key as snapKey, readdirA } from '../../lib/fsnap.mjs';
import { primeUsage, accountUsage, weekStart, sessionUsageA, usageOfRun, pricedFrom, beforePriceWindow } from '../../lib/cost.mjs';
import { weekReset } from '../../lib/status.mjs';
import { liveOf } from '../../lib/liveusage.mjs';
import { classCost } from '../../lib/classcost.mjs';
import { advise, decidedKeys, writeAdviceCache, loadAdviceDataAsync } from '../../lib/advice.mjs';
import { usagePool } from '../../lib/usageweek.mjs';
import { modelInfo, BUILT_IN } from '../../lib/models.mjs';
import { replayReportFile } from '../../lib/eval/report.mjs';
import { savingsFile } from '../../lib/savings.mjs';

export default cx => {
  const { o, fail, hash, track, st, stAsync, stCached, runsOf, readA, policyOf, rec, projectsDir, codexDir, metaRootDir, firstP, asRefresher } = cx;
  // gap #9: API billing only - one project's $ per lane: today / 7 days / to date (ended runs = the CLI's figure, running = a live estimate)
  const apiOn = ps => billingOf(policyOf(ps[0]))?.type === 'api';
  // dash-speed S13: the API-billing spend ($ of the last 24 h on the strip, $ per lane on the Lanes rows) is kept: a request reads the
  // last figures and never computes them - billing.mjs reads runs.jsonl whole and sync on each change of it, which was 1 strip or
  // Lanes answer in 10 while runs worked. The refresher computes them: while a page read them in the last minute within
  // o.spendStaleMs (5 s) of a records change (a new fold object: a run that just ended) and else every o.spendMs (15 s); with no
  // reader once a minute, so the first answer after a pause is at most that old. Only a key's first ask waits, for the one
  // computation the refresher's snapshot runs. spendDay walked every running run's transcript
  // search, sync, in each /api/strip: 210 ms of its 390. txSeed makes that search a few lookups: livecost.mjs's sync findTranscript
  // walks the projects dir's listing in order and stops at its first hit, so the folders of the running runs' known transcripts go
  // first in this snapshot's listing (the order of a directory listing means nothing).
  const spends = new Map();   // key -> { val, at (0: the first computation runs), folds, want, fn, first }
  const foldsNow = () => cx.projects.map(p => stCached(p));
  async function txSeed() { if (!projectsDir) return; const { txFind, txs } = cx.use('runs'), live = cx.projects.flatMap(p => runsOf(stCached(p)).filter(r => r.state === 'running')); await txFind(live);
    const first = new Set(live.map(r => txs.get(r.data?.session_id)?.file).filter(Boolean).map(f => path.basename(path.dirname(f)))), ds = await readdirA(projectsDir);
    snap.getStore()?.dirs.set(snapKey(projectsDir), [...ds.filter(d => first.has(d.name)), ...ds.filter(d => !first.has(d.name))]); }
  async function spendStep(c) { try { await txSeed(); c.val = c.fn(); c.folds = foldsNow(); } finally { c.at = Date.now(); } }
  function spendCached(key, fn) { let c = spends.get(key);
    if (!c) { spends.set(key, c = { val: null, at: 0, folds: [], want: 0, fn }); c.first = asRefresher(() => spendStep(c)).catch(e => { spends.delete(key); throw e; }); }   // a first computation that threw is its asker's error: the next ask starts over
    c.want = Date.now(); c.fn = fn; return c.first.then(() => c.val); }
  /** the refresher's step */
  async function refreshSpend() { for (const c of spends.values()) { const now = Date.now(), same = c.folds.length === cx.projects.length && foldsNow().every((f, i) => f === c.folds[i]);
    if (!c.at || now - c.at < (now - c.want > 60000 ? 60000 : same ? (o.spendMs ?? 15000) : (o.spendStaleMs ?? 5000))) continue;
    await spendStep(c).catch(() => { /* the last figures stand (a log torn mid-append): asked again at its next turn, and the refresher's other steps still run */ }); } }
  const spendOf = p => spendCached('lanes|' + p.state, () => spendBreakdown(path.dirname(p.state), { projectsDir, projects: [path.basename(p.state)] })[0] ?? { project: p.name, chats: { today: 0, week: 0 }, lanes: [] });
  // the class table of adviceOf (POST /api/advice): ended runs memoized (never re-read), running transcripts / rollouts tailed from their
  // last byte offset. GET /api/usage sums in the usage worker (usagePool, below), kept one UI tick
  const costTail = new Map(), costMemo = new Map(), USAGE_TICK_MS = 15000;
  // account usage: the Claude transcripts root scanned by a background worker (account-refresh.mjs) into a
  // state-dir cache file and hands back its window entries; a view only sums those (never scans or parses the cache inline) and
  // starts a refresh when they are older than ACCOUNT_REFRESH_MS. The first scan reads the whole root (minutes); later ones
  // only the changed files' appended bytes. Until the first refresh of this dash process lands: account n/a (refreshing).
  const accountCacheFile = firstP() ? path.join(firstP().state, 'account-usage.json') : path.join(metaRootDir, 'local', 'account-usage.json'), ACCOUNT_REFRESH_MS = 60000;
  const acct = { running: null, last: null, started: null, data: null, worker: null };
  function accountRefresh() {
    if (acct.running) return acct.running;
    acct.started = new Date().toISOString();
    acct.running = new Promise(resolve => {
      let w;
      const fin = v => { const { entries, ...rest } = v; if (v.ok && entries) { acct.data = { entries, at: v.at }; acct.sig = hash(JSON.stringify(entries)); }
        acct.last = { ...rest, started: acct.started, ended: new Date().toISOString() }; acct.running = null; resolve(acct.last); };
      try { w = new Worker(new URL('../../lib/account-refresh.mjs', import.meta.url), { workerData: { projectsDir, cacheFile: accountCacheFile, entries: true } }); }
      catch (e) { return fin({ ok: false, error: String(e?.message || e) }); }
      w.unref(); acct.worker = w;
      w.once('message', fin); w.once('error', e => fin({ ok: false, error: String(e?.message || e) }));
      w.once('exit', c => { if (acct.worker === w) acct.worker = null; if (acct.running) fin({ ok: false, error: 'worker exit ' + c }); });
    });
    return acct.running;
  }
  function accountKick() {
    const age = acct.data ? Date.now() - Date.parse(acct.data.at) : Infinity;
    if (!acct.running && age > ACCOUNT_REFRESH_MS && o.accountRefresh !== false) accountRefresh();
  }
  const dlvFacts = p => (cx.use('lanes').deliverablesOf(p).rows || []).map(r => ({ id: r.id, runs: [r.run, ...(r.runs || [])].filter(Boolean), merged_at: ['merged', 'installed'].includes(r.state) ? 'merged' : null }));
  // dash-speed S6: the codex runs' measures on fs.promises (the log, the rollout walk, its tail) before a sync roll-up reads them. Every
  // reader of costTail (usageView, classesFor's callers) primes first: a live run's primed measure is as fresh as the last prime
  // usage-context S1b: and the account cache's sessions (an ended Claude run's $), read on fs.promises here so classesFor stays sync
  let acctSessions = null;
  const primeCost = async ps => { [acctSessions] = await Promise.all([sessionUsageA(accountCacheFile), primeUsage(ps.flatMap(p => runsOf(stCached(p))), { codexDir, cache: costTail, memo: costMemo })]); };
  /** a page's run $ (the Runs page's counts line): this page's measure on the same cache and memo, so the two never disagree */
  const usdOfRuns = async ps => { await primeCost(ps); const sessions = acctSessions; return r => r.state === 'running' ? 0 : usageOfRun(r, { sessions, projectsDir, codexDir, cache: costTail, memo: costMemo }).tokens?.usd ?? 0; };
  function classesFor(p, now, since) {   // its caller primes (primeCost)
    const pol = policyOf(p).policy;
    return classCost([{ project: p.name, items: runsOf(stCached(p)), dlvs: dlvFacts(p), policy: { executors: pol.executors, critical_lanes: pol.critical_lanes } }],
      { now, since: since ?? now - 7 * 86400000, projectsDir, codexDir, cache: costTail, memo: costMemo, sessions: acctSessions });
  }
  // the open advice of a project = advise() over its class table and its effective settings; a decided card (a decision
  // with data.advice = its key) is hidden. Cached per project for the Inbox (ADVICE_TTL_MS); the last count goes to <state>/advice.json
  // for the digest line. Never writes a policy: POST /api/advice does, on a tap.
  const adviceMemo = new Map(), ADVICE_TTL_MS = 300000;
  // model-limits S3b: the week's reset - Claude Code's own (the fresh live reading's resets_at_utc), else the budget's; the live file on readA
  const resetOf = async (B, now) => weekReset(B, o.liveUsage ? liveOf(await readA(o.liveUsage, 'null'), 30, now) : null).iso;
  function adviceFor(p, classes, now = Date.now()) {
    const a = advise(classes, policyOf(p), { project: p.name, now, data: adviceData, decided: decidedKeys(Object.values(st(p).items)) });
    track(writeAdviceCache(p.state, a));   // the digest's cache, on fs.promises: close() awaits it
    adviceMemo.set(p.name, { at: Date.now(), a });
    return a;
  }
  async function adviceOf(p, fresh = false) {
    const hit = adviceMemo.get(p.name);
    if (!fresh && hit && Date.now() - hit.at < ADVICE_TTL_MS) return hit.a;
    await Promise.all([stAsync(p), readA(p.file), o.budgetFile ? readA(o.budgetFile, '{}') : null]);
    adviceData ??= await loadAdviceDataAsync();
    await primeCost([p]);
    const now = Date.now(), resetMs = Date.parse((await resetOf(policyOf(p), now)) ?? '');
    return adviceFor(p, classesFor(p, now, Number.isFinite(resetMs) ? weekStart(resetMs, now) : null), now);
  }
  let adviceData = null;   // the shipped advice table (presets/advice/models.json): read once, on fs.promises
  // usage-speed S1 (RM-b-82): the roll-ups (costRollup, usageWeek, classCost) run in the usage worker (usageweek.mjs usagePool), which
  // keeps the transcript tails and the ended runs' measures, so a request reads no transcript and no log: it was 10-17 s and every
  // window transcript read sync on the first ask after a start. One project's figures are kept per window (project|days) with the fold
  // they were summed from: an append folds a new object, and a fold that is not the kept one is waited for (a new run is never answered
  // stale); the same fold past one tick (the live runs' tokens grow) is answered and summed again behind it. The refresher asks each
  // project's 7-day window at boot (refresh), so the first page ask finds it kept and the worker warm.
  const pool = usagePool(), kept = new Map(), asked = new Set(), DEF_DAYS = 7;   // project|days -> { fold, sig, dl, at, v, run (the ask in flight) }
  const err = e => ({ error: String(e.message).slice(0, 200) }), pick = (x, ks) => Object.fromEntries(ks.filter(k => k in x).map(k => [k, x[k]]));
  // only what pages/spend.mjs shows (each field checked against it, state/norn/notes/usage-speed/NOTES.md lists the kept ones): the cost
  // rows summed over stage (the page groups them by lane, agent CLI and day), the week's lane / stage rows, its top 5, its counts line
  // and its key rows (usage-context S7d: the Agent CLI view lists them under the CLI whose plan runs the model, the catalogue's harness;
  // BUILT_IN, the catalogue usageWeek keys them by); the cross table and the model and $ per lane row were 60 % of the answer, shown nowhere
  const ROW = ['runs', 'running', 'tokens', 'cache_read', 'cache_create', 'input', 'output', 'pct'];
  function costRows(rows) { const m = new Map();
    for (const r of rows) { const k = [r.day, r.lane, r.executor, r.family].join('|'), g = m.get(k);
      if (!g) m.set(k, { ...pick(r, ['day', 'lane', 'executor', 'family']), ...pick(r, ROW) }); else for (const f of ROW) g[f] = g[f] === null && r[f] === null ? null : (g[f] ?? 0) + (r[f] ?? 0); }
    return [...m.values()]; }
  const weekOf = w => (w.error ? w : { window: w.window, totals: pick(w.totals, ['runs', 'pct', 'merged']), counts: { text: w.counts.text },
    rows: w.rows.map(r => ({ ...pick(r, ['lane', 'stage', 'runs', 'running', 'pct', 'merged']), tokens: pick(r.tokens, ['input', 'cache_create', 'cache_read', 'output']),
      outcomes: pick(r.outcomes, ['done', 'stopped', 'handoff']), per_merged: r.per_merged && pick(r.per_merged, ['cache_read', 'output', 'pct']) })),
    top: w.top.map(t => pick(t, ['id', 'lane', 'stage', 'state', 'outcome', 'pct', 'cache_read', 'why'])),
    // S1c: the runs' key rows only - the hand / chat sessions (kind hand | chat) are the outside line's split, not a CLI's runs
    models: w.models.filter(m => m.kind === 'run').map(m => ({ key: pick(m.key, ['label', 'window', 'effort']), cli: m.key.model ? modelInfo(BUILT_IN, m.key.model).harness : null,
      ...pick(m, ['runs', 'turns', 'ctx_mean', 'usd', 'pct', 'per_done']), outcomes: pick(m.outcomes, ['done', 'stopped', 'handoff']) })) });
  const ENDED = ['done', 'stages', 'stop_rate', 'merged_rate', 'cost_per_done', 'label', 'src'];
  const classesOf = c => (c.error ? c : { open: c.open, inferred_runs: c.inferred_runs, fable: pick(c.fable, ['count', 'runs']),
    byClass: c.byClass.map(r => pick(r, [...ENDED, 'class', 'runs_per_done'])), byClassModel: c.byClassModel.map(r => pick(r, [...ENDED, 'model'])),
    rows: c.rows.map(r => ({ ...pick(r, ['label', 'src', 'executor', 'model', 'effort', 'stages', 'runs', 'done_rate', 'stop_rate', 'merged_rate', 'cost_per_done', 'basis']),
      cache_read: pick(r.cache_read, ['median', 'p90']), output: pick(r.output, ['median']) })) });
  // one project's figures from the worker, then its advice cards over the class table (the advice cache file written as before)
  async function figures(p, days, fold) {
    await Promise.all([readA(p.file), o.budgetFile ? readA(o.budgetFile, '{}') : null]);   // the settings policyOf reads: a refresher's snapshot is not primed
    adviceData ??= await loadAdviceDataAsync();
    const B = policyOf(p), now = Date.now(), resetAt = await resetOf(B, now), resetMs = Date.parse(resetAt ?? ''), since = Number.isFinite(resetMs) ? weekStart(resetMs, now) : null;
    const account = since === null || !acct.data ? null : accountUsage('claude', { ...acct.data, since, now });   // provider of the runs headline: Claude
    const r = await pool.ask({ project: p.name, state: p.state, root: p.root, items: runsOf(fold), dlvs: dlvFacts(p), policy: pick(B.policy, ['executors', 'critical_lanes']) },
      { now, days, resetAt, usdPerPct: B.usd_per_pct ?? null, since, account, accountFile: accountCacheFile, projectsDir, codexDir });
    let advice; try { advice = r.classes.error ? { error: r.classes.error } : adviceFor(p, r.classes, now); } catch (e) { advice = err(e); }
    const { now: _n, rows, week, classes, ...rest } = r, out = week.outside;
    // usage-context S1c: the outside figure split as norn usage splits it (the week's sessions outside runs, same cache and window): three numbers
    if (rest.account && out) rest.account.outside.split = { hand: out.hand.usd, chat: out.chat.usd, elsewhere: out.elsewhere.usd };
    // usage-context S1d: the cache keeps 10 days, so where the page's widest window (the headline's or the rolling one) starts before the cache's span,
    // its window line names where the prices start and the Claude runs before it (unpriced): the refresh's hand-over, no file read
    const from = acct.data ? pricedFrom(acct.data) : null, lo = Math.min(Date.parse(rest.since), Date.parse(rest.secondary.rolling.since));
    const priced = from !== null && lo < from ? { from: new Date(from).toISOString(), before: runsOf(fold).filter(x => Date.parse(x.created) >= lo && beforePriceWindow(x, from)).length } : null;
    return { ...rest, priced, now: new Date(now).toISOString(), rows: costRows(rows), week: weekOf(week), classes: classesOf(classes), advice };
  }
  // the deliverables rows the merged counts came from (null: not read yet): a change, or a tick, is summed again behind the kept answer.
  // spend-fix S1 (CI 48083115899): the fold and the account entries decide a wait - since usage-context S1b every ended Claude run is priced
  // from its session in the account cache, so figures kept from older entries (the boot's ask, summed before the first refresh landed:
  // runs $ 0) are another runs $ than norn usage's on the same cache
  const dlOf = p => { const d = cx.use('lanes').deliverablesOf(p); return d.pending ? null : d.rows; };
  /** one project's kept figures: { v, cached } - waits only for a fold or account entries it has not summed */
  async function usagePart(p, days) {
    const k = p.name + '|' + days, fold = stCached(p), c = kept.get(k), same = c?.fold === fold && c.sig === (acct.sig ?? '-');
    if (same && c.v) {
      if (!c.run && (c.dl !== dlOf(p) || Date.now() - c.at >= USAGE_TICK_MS)) usageAsk(k, p, days, fold, c.v).catch(() => { /* the kept figures stand: asked again at the next view */ });
      return { v: c.v, cached: true };
    }
    return { v: await (same && c.run ? c.run : usageAsk(k, p, days, fold, null)), cached: false };
  }
  function usageAsk(k, p, days, fold, v) {
    const c = { fold, sig: acct.sig ?? '-', dl: dlOf(p), at: 0, v, run: null };
    c.run = figures(p, days, fold).then(x => { Object.assign(c, { v: x, at: Date.now(), run: null }); return x; }, e => { if (kept.get(k) === c) kept.delete(k); throw e; });
    kept.set(k, c); return c.run;
  }
  // savings.json (savings.mjs storeSavings) -> this project's row with the reading's window and method, or null: none yet (the page says not measured yet, never a zero)
  const savingsPart = (txt, name) => { let s; try { s = txt === null ? null : JSON.parse(txt); } catch { return null; /* hand-edited: as none until the tick writes it again */ }
    const x = s?.projects?.find(q => q.project === name); return x ? { ...x, at: s.now, since: s.since, days: s.days, method: s.method } : null; };
  // savings S3b: the one reader of savings.json - Spend's line, the lane's (GET /api/lane) and the runs' (GET /api/agents), each once per request
  // (savings S2: the tick's reading, read on fs.promises; a replay of the transcripts never runs in a request, RM-b-82)
  const savedOf = async p => savingsPart(await readA(savingsFile(p.state), null), p.name);
  async function usageView(ps, url) {
    const t0 = process.hrtime.bigint(), days = Math.min(30, Math.max(1, Math.round(Number(url.searchParams.get('days')) || DEF_DAYS)));
    accountKick(); const refresh = { running: !!acct.running, last: acct.last };   // as the ask found it: a refresh that lands while the figures are summed shows at the next
    const got = await Promise.all(ps.map(p => usagePart(p, days))), replays = await Promise.all(ps.map(p => readA(replayReportFile(p.state), null)));
    const stored = await Promise.all(ps.map(savedOf));
    const parts = got.map(({ v }, i) => { let replay = null; try { replay = replays[i] === null ? null : JSON.parse(replays[i]); } catch { /* a report that is not JSON (half written, or hand-edited): the page shows no replay line until the next one */ }
      return { ...v, replay, savings: stored[i] }; });
    if (apiOn(ps)) await Promise.all(ps.map(async (p, i) => { try { parts[i].spend = pick(await spendOf(p), ['project', 'chats', 'lanes']); parts[i].spend.lanes = parts[i].spend.lanes.map(g => pick(g, ['lane', 'today', 'week', 'live'])); } catch (e) { parts[i].spend = err(e); } }));   // gap #9
    return { parts, ms: Number(process.hrtime.bigint() - t0) / 1e6, cached: got.every(x => x.cached), account_refresh: refresh };
  }
  return {
    routes: {
      'GET /api/usage': ({ url }) => usageView(cx.pick(url, { all: true }), url),
      'POST /api/advice': async ({ data }) => { const p = cx.projectOf(data);   // META-TEND P4: the advice card's one tap - apply its Settings change, or keep the setting; both recorded
        if (!['apply', 'keep'].includes(data.verdict)) throw fail(400, 'verdict must be apply or keep');
        const c = (await adviceOf(p, true)).cards.find(x => x.key === data.key);
        if (!c) throw fail(409, 'That advice is no longer open (decided, or the numbers changed). Reload.');
        const saved = data.verdict === 'apply' ? await cx.use('settings').saveSettings(p, c.change, cx.settingsState(p).version) : null;
        const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'advice', question: `${c.title} (${c.check})`, advice: c.key,
          choice: data.verdict === 'apply' ? `applied: ${Object.entries(c.change).map(([k, v]) => `${k} = ${v}`).join(', ')}` : 'kept the setting as it is',
          why: `${c.text} Source: ${c.source?.ref ?? '-'} read ${c.source?.read ?? '-'}. ${c.trial}.` } });
        adviceMemo.delete(p.name); kept.clear();
        return { ...r, settings: saved };
      },
    },
    sig: () => ({ account: acct.sig ?? '-' }),   // the account entries' content hash: a landed refresh that changed them is the stream's `derived` part account
    // usage-speed S1: the boot's ask, once per project, and the API-billing spend its page shows (a key's first ask waits for its sum)
    refresh: p => { if (asked.has(p.name)) return; asked.add(p.name); cx.pollStore(p).then(() => stAsync(p)).then(() => usagePart(p, DEF_DAYS)).then(() => apiOn([p]) && spendOf(p)).catch(() => { /* the page's first ask sums it again */ }); },   // the fold of the polled store, read as a
    // request reads it (stAsync: into the refresher's snapshot; loadState there read home.json and the logs sync, inside a page's GET), and
    // after the figures: the settings apiOn reads are primed
    close: () => Promise.all([acct.worker?.terminate().catch(() => {}), pool.close()]),   // its state-dir cache file: a caller that removes the state after close never races it
    share: { apiOn, spendOf, spendCached, refreshSpend, accountRefresh, accountKick, adviceOf, classesFor, primeCost, usdOfRuns, savedOf },
  };
};
