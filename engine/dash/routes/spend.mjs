// The Spend page's routes (PLAN-W9 3.4, stage D5): the usage view (GET /api/usage: the cost roll-up per lane, the week, the class
// table, the advice cards, the replay report and, with API billing, the $ per lane), the advice card's one tap (POST /api/advice), the
// account refresh worker (account-refresh.mjs: the transcripts root scanned off the loop) and the kept API-billing spend the strip and
// the Lanes rows read. Its refresher step (refreshSpend) is run once per turn by the core, before the per-project steps; its close
// hook ends the account worker. server.mjs loads it with every module of the folder; the core and the other pages take its share through
// cx.use('spend'). It imports neither server.mjs nor another route module.
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { billingOf, spendBreakdown } from '../../lib/billing.mjs';
import { snap, key as snapKey, readdirA } from '../../lib/fsnap.mjs';
import { costRollup, primeUsage, accountUsage, weekStart, parseReset } from '../../lib/cost.mjs';
import { classCost } from '../../lib/classcost.mjs';
import { advise, decidedKeys, writeAdviceCache, loadAdviceDataAsync } from '../../lib/advice.mjs';
import { usageWeek } from '../../lib/usageweek.mjs';
import { replayReportFile } from '../../lib/eval/report.mjs';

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
  // cost per lane (META-OPS-R1 #7): the roll-up of engine/lib/cost.mjs, cached one UI tick; ended runs memoized (never re-read),
  // running transcripts / rollouts tailed from their last byte offset; the fold is the cached one (re-read on a records change)
  const costTail = new Map(), costMemo = new Map(), costViews = new Map(), weekMemo = new Map(), USAGE_TICK_MS = 15000;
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
  const primeCost = ps => primeUsage(ps.flatMap(p => runsOf(stCached(p))), { codexDir, cache: costTail, memo: costMemo });
  function classesFor(p, now, since) {   // its caller primes (primeCost)
    const pol = policyOf(p).policy;
    return classCost([{ project: p.name, items: runsOf(stCached(p)), dlvs: dlvFacts(p), policy: { executors: pol.executors, critical_lanes: pol.critical_lanes } }],
      { now, since: since ?? now - 7 * 86400000, projectsDir, codexDir, cache: costTail, memo: costMemo });
  }
  // the open advice of a project = advise() over its class table and its effective settings; a decided card (a decision
  // with data.advice = its key) is hidden. Cached per project for the Inbox (ADVICE_TTL_MS); the last count goes to <state>/advice.json
  // for the digest line. Never writes a policy: POST /api/advice does, on a tap.
  const adviceMemo = new Map(), ADVICE_TTL_MS = 300000;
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
    const now = Date.now(), resetMs = Date.parse(parseReset(policyOf(p).reset) ?? '');
    return adviceFor(p, classesFor(p, now, Number.isFinite(resetMs) ? weekStart(resetMs, now) : null), now);
  }
  let adviceData = null;   // the shipped advice table (presets/advice/models.json): read once, on fs.promises
  async function usageView(ps, url) {
    const days = Math.min(30, Math.max(1, Math.round(Number(url.searchParams.get('days')) || 7)));
    const key = ps.map(p => p.name).join(',') + '|' + days, hit = costViews.get(key);
    if (hit && Date.now() - hit.at < USAGE_TICK_MS) return { ...hit.v, cached: true };
    // the headline window is the current weekly window: the budget's one reset key (local/budget.json reset) -> now (META-OPS-R2)
    const t0 = process.hrtime.bigint(), B = policyOf(ps[0]), perPct = B.usd_per_pct ?? null, resetAt = parseReset(B.reset);
    const now = Date.now(), resetMs = Date.parse(resetAt ?? ''), since = Number.isFinite(resetMs) ? weekStart(resetMs, now) : null;
    const account = since === null || !acct.data ? null : accountUsage('claude', { ...acct.data, since, now });   // provider of the runs headline: Claude
    accountKick();
    await primeCost(ps);
    const parts = ps.map(p => costRollup(runsOf(stCached(p)), { project: p.name, now, days, resetAt, usdPerPct: perPct, projectsDir, codexDir, cache: costTail, memo: costMemo, account }));
    // META-GUARD R1 item 2: where the week's tokens went (outcomes, merged = the cached deliverables rows, top 5 spenders)
    ps.forEach((p, i) => { try {
      const dl = dlvFacts(p);
      parts[i].week = usageWeek([{ project: p.name, items: runsOf(stCached(p)), dlvs: dl }], { now, week: !!resetAt, resetAt, usdPerPct: perPct, projectsDir, codexDir, cache: costTail, memo: costMemo, smemo: weekMemo });
    } catch (e) { parts[i].week = { error: String(e.message).slice(0, 200) }; } });
    // META-TEND P2: what each kind of work costs - per completed stage by class x executor x model x effort, same window; the Fable count
    ps.forEach((p, i) => { try { parts[i].classes = classesFor(p, now, since); } catch (e) { parts[i].classes = { error: String(e.message).slice(0, 200) }; } });
    // META-TEND P4: the advice cards over that table (the Inbox shows the same cards) + the replay test report, when one was written
    // (dash-speed S6: the advice table and the report on fs.promises)
    adviceData ??= await loadAdviceDataAsync();
    const replays = await Promise.all(ps.map(p => readA(replayReportFile(p.state), null)));
    ps.forEach((p, i) => {
      try { parts[i].advice = parts[i].classes.error ? { error: parts[i].classes.error } : adviceFor(p, parts[i].classes, now); } catch (e) { parts[i].advice = { error: String(e.message).slice(0, 200) }; }
      try { parts[i].replay = replays[i] === null ? null : JSON.parse(replays[i]); } catch { parts[i].replay = null; /* a report that is not JSON (half written, or hand-edited): the page shows no replay line until the next one */ }
    });
    if (apiOn(ps)) await Promise.all(ps.map(async (p, i) => { try { parts[i].spend = await spendOf(p); } catch (e) { parts[i].spend = { error: String(e.message).slice(0, 200) }; } }));   // gap #9
    const v = { parts, ms: Number(process.hrtime.bigint() - t0) / 1e6, account_refresh: { running: !!acct.running, started: acct.started, last: acct.last, cache: accountCacheFile } };
    costViews.set(key, { at: Date.now(), v });
    return { ...v, cached: false };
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
        adviceMemo.delete(p.name); costViews.clear();
        return { ...r, settings: saved };
      },
    },
    sig: () => acct.sig ?? '-',   // the account entries' content hash: a landed refresh that changed them is the stream's `derived` event
    close: () => acct.worker?.terminate().catch(() => {}),   // its state-dir cache file: a caller that removes the state after close never races it
    share: { apiOn, spendOf, spendCached, refreshSpend, accountRefresh, accountKick, adviceOf, classesFor, primeCost },
  };
};
