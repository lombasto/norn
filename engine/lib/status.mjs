// `norn status` (META-GENERAL-DESIGN 9 status.ps1 row, 3.6, 12-S5): the cheap (no LLM) snapshot a check-in reads -> state/STATUS.md.
// Port of meta/status.ps1: Steering + Usage (trailing 2 h gate, since-CALIB, weekly estimate, RATE_OK) are kept line for line;
// the lanes / Codex process probes become runs.jsonl + heartbeats of every project (D7, D11); a `## Records` block is added (3.6).
import fs from 'node:fs';
import path from 'node:path';
import { loadState, heldReplies, heldReplyLine, homeOf } from './records.mjs';
import { laneWorld, lanesState, roadmapLeft, stateLine } from './lanestate.mjs';
import { lanePolicy } from './lifecycle.mjs';
import { loadRoadmap, buildTree, itemsOf } from './roadmap.mjs';
import { renderDigest } from './views.mjs';
import { threadStatus } from './qthread.mjs';
import { qShown } from './qshown.mjs';
import { liveRuns, sweepLost, STALE_MS } from './runs.mjs';
import { spendSince, jsonSpendSince } from './usage.mjs';
import { PRICES, priceOf } from './livecost.mjs';
import { liveNow } from './liveusage.mjs';
import { capKey, capDefault, capsOfRun, runHarness } from './executors.mjs';
import { BUILT_IN } from './models.mjs';
import { capText } from './policy.mjs';
import { weekStart, nextReset, parseReset } from './cost.mjs';
import { ciMain } from './ciwatch.mjs';
import { limitLines } from './limitgate.mjs';
import { isApi, billingLine } from './billing.mjs';
import { readPause, PAUSE_MODES, pauseFiles } from './pausemode.mjs';
import { speedReadingLine } from './speed.mjs';

const pad = n => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const utcMin = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}Z`;
const localMd = d => `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
// .NET "N<d>" (en-US): grouped thousands, d decimals
const N = (x, d) => Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const ps = v => (v === undefined || v === null ? '' : String(v));   // PowerShell renders $null as ''
const cs = capText;   // a cap: unset = no limit, said so (META-OOTB F-3: never an empty cap)
const dash = v => v ?? '-';   // a run field the run never set

// a run's last NOTES marker; null = no NOTES file (its line is left out: DEC-a-679)
function lastMarker(notes) {
  if (!notes || !fs.existsSync(notes)) return null;
  const lines = fs.readFileSync(notes, 'utf8').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].startsWith('## ')) return `L${i + 1}: ${lines[i].slice(0, 140)}`;
  return '(no ## marker)';
}

// One line on the project's CI (WASTE-CI-SIGNAL; project.json `ci: {repo, workflow?, branch?}`): the newest main run from ciwatch.mjs
// ciMain (META-CIWATCH: one cache file shared with the gate fact and the digest row, so a tick costs at most one gh list per
// 10 min; ci.workflow unset: ciwatch workflowOf picks it by the project's name); any gh failure (absent, not logged in, timeout, no
// run, no workflow) reads 'CI <branch>: unknown'. gh is injectable for tests.
const age = ms => {
  const m = Math.max(0, Math.floor(ms / 60000)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d${h % 24}h` : h ? `${h}h${m % 60}m` : `${m}m`;
};
export function ciMainLine({ repo, workflow, branch = 'main', subdir, name, cacheFile, now = new Date(), gh } = {}) {
  const label = `CI ${branch}:`;
  let r = null;
  try { r = ciMain({ repo, workflow, branch, subdir, name, cacheFile, now, gh }).latest; } catch { r = null; }
  if (!r || !r.headSha || !Date.parse(r.createdAt)) return `${label} unknown`;
  return `${label} ${r.conclusion || r.status || 'unknown'} ${r.headSha.slice(0, 9)} ${age(now - Date.parse(r.createdAt))}`;
}

// fedCacheR stays until tests/status.test.mjs (outside the d-fed lane's Scope) drops its fed-cache case: nothing writes fed-cache.json now
/** the cache_read of the node runs in the fed-cache.json of every project under stateRoot whose end is at or after sinceMs. One key per
 * project / node / run: each cache file is rewritten whole by its fill, so a re-import never counts a run twice. */
function fedCacheR(stateRoot, sinceMs, until = Infinity) {
  if (!stateRoot) return 0;
  let dirs = [];
  try { dirs = fs.readdirSync(stateRoot, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return 0; }
  const seen = new Map();
  for (const p of dirs) {
    let c;
    try { c = JSON.parse(fs.readFileSync(path.join(stateRoot, p, 'fed-cache.json'), 'utf8')); } catch { continue; }
    for (const [node, runs] of Object.entries(c?.nodes || {})) for (const r of runs || []) {
      const e = (r?.history || []).find(h => h.ev === 'end'), ms = Date.parse(e?.ts ?? '');
      if (!(ms >= sinceMs && ms < until)) continue;
      seen.set(`${p}/${node}/${r.id}`, Number(e.data?.node_usage?.cache_read) || 0);
    }
  }
  let sum = 0;
  for (const v of seen.values()) sum += v;
  return sum;
}
/** usage-priced S1 (DEC-a-879): the account's list-price spend in [sinceMs, until), by source: transcripts, check-in and dashboard chat
 * result jsons (each message / modelUsage entry x its model's list price: livecost.usageUsd, the one pricer), and (META-GTP-FED-2 piece 2)
 * the node runs the home fills imported into every project's fed-cache.json under the state root (o.stateRoot, else the parent of
 * o.state). A node run carries cache reads only (no model, no token types): priced by ONE rule, the window's own $ per cache read (the
 * account's mix over the same window), else the default model's cache-read price. -> { tr, ck, chat, nodes ($), cr { tr, ck, chat, nodes }
 * (cache reads), byFamily (model-limits S2a: cache reads per catalogue family; node runs carry no model), usdByFamily } */
export function accountSpend(o, sinceMs, { transcripts = true, until = Infinity } = {}) {
  const root = o.stateRoot ?? (o.state ? path.dirname(path.resolve(o.state)) : null);
  const tr = transcripts ? spendSince(o.projectsDir, sinceMs, { cacheFile: o.cacheFile, until }) : { usd: 0, cr: 0, byFamily: {}, usdByFamily: {} };
  const ck = jsonSpendSince(o.usageJson?.checkin, sinceMs, { until }), chat = jsonSpendSince(o.usageJson?.chat, sinceMs, { until }), byFamily = {}, usdByFamily = {};
  for (const x of [tr, ck, chat]) for (const [k, v] of Object.entries(x.byFamily)) byFamily[k] = (byFamily[k] || 0) + v;
  for (const x of [tr, ck, chat]) for (const [k, v] of Object.entries(x.usdByFamily)) usdByFamily[k] = (usdByFamily[k] || 0) + v;
  const nodeCr = fedCacheR(root, sinceMs, until), cr = tr.cr + ck.cr + chat.cr;
  const perCr = cr > 0 ? (tr.usd + ck.usd + chat.usd) / cr : priceOf(PRICES.default).cache_read / 1e6;
  return { tr: tr.usd, ck: ck.usd, chat: chat.usd, nodes: nodeCr * perCr, cr: { tr: tr.cr, ck: ck.cr, chat: chat.cr, nodes: nodeCr }, byFamily, usdByFamily };
}
export const usdTotal = c => c.tr + c.ck + c.chat + (c.nodes || 0);
/** usage-priced S1 (MAIL-b-324, DEC-a-882): THE weekly calibration point - one function, so a later stage (the passive usage reading,
 * RM-a-79 S3) can be its automatic source. Claude Code's own seven-day % (liveusage.liveNow: the dashboard chat's rate_limit_event,
 * null once 30 min old; o.live overrides the file: a reading or null) wins over the owner's last reading in the budget (calib_pct at
 * calib_time_utc) unless that one is newer. -> { pct, at (ISO; unset = no reading yet), src: 'live' | 'budget' } */
export function weeklyCalib(B = {}, o = {}, now = Date.now()) {
  const live = liveNow(o, now), own = { pct: Number(B.calib_pct), at: B.calib_time_utc, src: 'budget' };
  return live && !(Date.parse(own.at ?? '') > Date.parse(live.at_utc)) ? { pct: live.seven_day_pct, at: live.at_utc, src: 'live' } : own;
}
/** model-limits S3b: the reset instant the weekly windows step from - Claude Code's own (the live reading's resets_at_utc, the next
 * reset of the account's seven-day window) when the reading carries one, else the budget's reset (the owner's word for it). Any reset of
 * the weekly cadence serves: weekStart / nextReset step it by whole weeks. -> { iso (null = neither), src: 'live' | 'budget' } */
export function weekReset(B = {}, live = null) {
  const r = live?.resets_at_utc;
  return typeof r === 'string' && Number.isFinite(Date.parse(r)) ? { iso: new Date(r).toISOString(), src: 'live' } : { iso: parseReset(B.reset), src: 'budget' };
}
/** usage-priced S1: the window one weekly reading at atMs measures - [its week start (the budget's reset), the reading) - and the
 * priced spend the status sums over it (accountSpend). One window for norn calib and the budget migration.
 * -> { usd, cr (cache reads, every source), weekStartMs } | { error } (no valid reset, or nothing priced in the window) */
export function readingWindow(o, B, atMs) {
  const resetIso = weekReset(B, liveNow(o)).iso, ws = resetIso ? weekStart(Date.parse(resetIso), atMs) : null;
  if (ws === null) return { error: `the budget has no valid reset (${B.reset ?? 'none'}): cannot derive usd_per_pct` };
  const all = accountSpend(o, ws, { until: atMs }), usd = usdTotal(all), cr = all.cr.tr + all.cr.ck + all.cr.chat + all.cr.nodes;
  if (!(usd > 0)) return { error: `no priced usage between the week start ${new Date(ws).toISOString().slice(0, 16)}Z and the reading: cannot derive usd_per_pct` };
  return { usd, cr, weekStartMs: ws };
}
/** usage-priced S1: usd_per_pct from one weekly reading (pct at atMs) - its window's priced spend (readingWindow) / pct, to 4
 * significant digits; the caller keeps pct >= 10. -> { usd_per_pct, usd, weekStartMs } | { error } */
export function perPctFrom(o, B, atMs, pct) {
  const w = readingWindow(o, B, atMs);
  return w.error ? w : { usd_per_pct: Number((w.usd / pct).toPrecision(4)), usd: w.usd, weekStartMs: w.weekStartMs };
}
/** META-USAGE-WEEK: the ONE weekly estimator. The anchor is the calibration point (weeklyCalib) while it lies inside the current week
 * (base its pct), else the start of the current week (base 0: the weekly reset zeroed the account). No valid budget reset = the
 * calibration as before. pct = the priced spend since the anchor / budget usd_per_pct. Returns { weekly, pct, all (accountSpend), per,
 * calib (weeklyCalib), anchor, inWeek, weekStartMs, next (ISO of the next reset | null), resetSrc (weekReset's src) }. The week is
 * weekReset's; liveCalib false = the live reading sets the week only, the budget's reading is the calibration (norn calib's estimate after
 * the reading it just recorded). */
export function weeklyEstimate(o, now = new Date(), { transcripts = true, liveCalib = true } = {}) {
  const B = o.budget || {}, live = liveNow(o, now.getTime()), wr = weekReset(B, live), resetIso = wr.iso, resetMs = Date.parse(resetIso ?? '');
  const weekStartMs = Number.isFinite(resetMs) ? weekStart(resetMs, now.getTime()) : null;
  const cal = weeklyCalib(B, { live: liveCalib ? live : null }, now.getTime()), calib = new Date(cal.at), inWeek = weekStartMs === null || !(calib.getTime() < weekStartMs);
  const anchor = inWeek ? calib : new Date(weekStartMs);
  const all = accountSpend(o, anchor.getTime(), { transcripts }), per = Number(B.usd_per_pct), pct = usdTotal(all) / per;
  return { weekly: (inWeek ? Number(cal.pct) : 0) + pct, pct, all, per, calib: cal, anchor, inWeek, weekStartMs, next: resetIso ? nextReset(resetIso, now.getTime()) : null, resetSrc: wr.src };
}
const famLabel = f => f.charAt(0).toUpperCase() + f.slice(1);   // a catalogue family as STATUS names it: fable -> Fable
/** model-limits S2a (PLAN-S2 4.2): a usage reading per catalogue family with budget model_calib.<family>.pct + time_utc. No stored rate:
 * per = the family's cache reads over [week start of the calibration, calibration) / pct (pct >= 10, as norn calib); the anchor and the
 * base follow weeklyEstimate (the calibration inside the current week: base pct; else the week start: base 0). Node runs carry no model.
 * Returns { models: [{ family, label, pct, at, state ('ok' | 'too little' | 'no reset'), inWeek, anchor, per, cr, reading, asCalibrated }],
 * uncalibrated, next }; reading (the rated one) is null unless state is 'ok'; asCalibrated is the reading of the two other states (DEC-a-821:
 * no rate, so the calibrated per cent while its own week lasts, 0 % in a later week), null for 'ok'. No calibrated family = no transcript read. */
export function modelReadings(o, now = new Date()) {
  const B = o.budget || {}, cal = B.model_calib || {}, resetIso = weekReset(B, liveNow(o, now.getTime())).iso, resetMs = Date.parse(resetIso ?? '');
  const weekStartMs = Number.isFinite(resetMs) ? weekStart(resetMs, now.getTime()) : null;
  const isCal = f => Number.isFinite(cal[f]?.pct) && Number.isFinite(Date.parse(cal[f]?.time_utc ?? ''));
  const models = BUILT_IN.families.filter(isCal).map(family => {
    const { pct, time_utc: at } = cal[family], atMs = Date.parse(at), label = famLabel(family);
    const inWeek = weekStartMs === null || !(atMs < weekStartMs), anchor = new Date(inWeek ? atMs : weekStartMs);
    const base = { family, label, pct, at, inWeek, anchor, per: null, cr: null, reading: null, asCalibrated: inWeek ? pct : 0 };
    if (weekStartMs === null) return { ...base, state: 'no reset' };
    const win = pct >= 10 ? accountSpend(o, weekStart(resetMs, atMs), { until: atMs }).byFamily[family] || 0 : 0;
    if (!win) return { ...base, state: 'too little' };
    const per = win / pct, cr = accountSpend(o, anchor.getTime()).byFamily[family] || 0;
    return { ...base, state: 'ok', per, cr, reading: (inWeek ? pct : 0) + cr / per, asCalibrated: null };
  });
  return { models, uncalibrated: BUILT_IN.families.filter(f => !isCal(f)), next: resetIso ? nextReset(resetIso, now.getTime()) : null };
}
// the STATUS words of modelReadings (PLAN-S2 4.2): one line per calibrated family, one for the rest. A reading with no rate (DEC-a-821)
// prints its number without the ~ (as entered, not estimated) so usageguard.modelHold reads it with the rated one's expression
function modelLines(m, B) {
  const M = x => `${N(x / 1e6, 1)}M`, reset = m.next ? utcMin(new Date(m.next)) : ps(B.reset);
  const fix = x => (x.state === 'no reset' ? 'no weekly reset set: Settings > Weekly reset' : 'a reading under 10 % cannot set the rate: calibrate again at >= 10 %');
  return [...m.models.map(x => `- model reading ${x.family}: ${x.state === 'ok'
    ? `${x.label} ~${N(x.reading, 1)} % (${x.inWeek ? `calib ${x.pct} % at ${x.at}; ${x.label} cache reads ${M(x.cr)} since then`
      : `new week: base 0 %; calib ${x.pct} % at ${x.at}; ${x.label} cache reads ${M(x.cr)} since week start ${utcMin(x.anchor)}`} at ${M(x.per)} per 1 %); reset ${reset}`
    : x.inWeek ? `${x.label} ${x.asCalibrated} % as calibrated at ${x.at} (does not advance: no rate yet; ${fix(x)})${m.next ? `; reset ${reset}` : ''}`
    : `${x.label} ${x.asCalibrated} % (new week; calib ${x.pct} % at ${x.at} no longer counts; no rate yet: calibrate again at >= 10 %); reset ${reset}`}`),
  ...(m.uncalibrated.length ? [`- model readings not calibrated: ${m.uncalibrated.join(', ')} (norn calib --pct N --model <family>, or Settings > Usage calibration)`] : [])];
}
const usd = x => `$${N(x, 2)}`;   // list-price dollars, as STATUS prints them
// the weekly since line's split: the families with spend, biggest first ('' when no record named a known model)
const byModel = bf => { const e = Object.entries(bf).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  return e.length ? `; by model: ${e.map(([k, v]) => `${famLabel(k)} ${usd(v)}`).join(', ')}` : ''; };

// DEC-a-679 (oh-checkin-diet S7): the ## Runs lines - running / NEW / unreviewed runs in full, the rest one line each; paths relative to STATE
function runLines(items, state, now, lastCk) {
  const rel = p => { if (!p) return '-'; const r = path.relative(state, p); return (r.startsWith('..') || path.isAbsolute(r) ? p : r).replace(/\\/g, '/'); };
  const cut = now.getTime() - 12 * 3600000;
  const mine = items.filter(i => i.kind === 'run' && i.data.kind !== 'interactive' && i.data.role !== 'helper' && (i.state === 'running' || Date.parse(i.updated) >= cut));
  return mine.length ? mine.sort((a, b) => a.created.localeCompare(b.created)).flatMap(r => runLine(r, lastCk, rel)) : ['- (none)'];
}

// one run: a single line when it is settled (ended before the last tick and reviewed), else the full entry with NOTES and log
function runLine(r, lastCk, rel) {
  const d = r.data, last = r.history.at(-1);
  const end = r.history.find(h => ['end', 'lost', 'kill'].includes(h.ev)), ed = end?.data || {};
  const isNew = end && Date.parse(end.ts) > lastCk.getTime() ? 'NEW ' : '';
  const unrev = ['exited', 'lost', 'killed'].includes(r.state) && !r.review;   // the Records block's "unreviewed"
  if (r.state !== 'running' && !isNew && !unrev) return [`- ${r.id} ${dash(d.lane)} ${r.state}/${ed.outcome ?? r.state}`];
  const what = r.state === 'running' ? `RUNNING since ${r.created}` : r.state === 'exited'
    ? `EXITED outcome=${ed.outcome} exit=${dash(ed.exit)} end=${end.ts}` : `${r.state.toUpperCase()} ${last.ts}${ed.why ? ' (' + ed.why + ')' : ''}`;
  const out = [`- ${isNew}**${r.id}** ${dash(d.lane)} ${d.executor ?? d.kind}: ${what} | ${dash(d.model)} ${dash(d.effort)} | brief ${rel(d.brief)}`];
  const mk = d.kind !== 'checkin' && lastMarker(d.notes);
  if (mk) out.push(`  - NOTES ${mk}`);
  out.push(`  - log ${rel(d.log)}${r.state !== 'running' && d.final ? ' | final ' + rel(d.final) : ''}`);
  return out;
}

/**
 * o: { state, project, providers? {name: claude-compatible entry}, budget, now?, projectsDir, usageJson {checkin: [globs], chat: [globs]}, cacheFile?, paused? [files], staleMs?,
 *      roadmap? (the derived roadmap items, roadItems: [] none; null / absent = lanestate.mjs laneWorld's own read, not read when the
 *      roadmap has items - a lane line never says finished then),
 *      ci? {repo, workflow?, branch?, gh?, cacheFile?, now?} (project.json `ci`; prints the `CI <branch>:` line),
 *      sweep? (runs.mjs sweepLost's machine readers: boot, gone, load; absent = this machine's - a fixture at a fixed clock hands its own, or a
 *      CI runner booted minutes ago records every running run of the fixture lost to a reboot) }
 * returns { text, rate, rateOk, weekly, alive, codex }
 */
function steeringLines(B, pz, dirs, state, now) {
  const astraCap = B.max_astra ?? B.max_codex, solCap = B.max_sol ?? B.max_codex;
  const L = ['## Steering (BUDGET; future dispatch only)'];
  L.push(`- caps: max_claude_workers=${cs(B.max_claude_workers)}; max_codex=${cs(B.max_codex)}; max_astra=${cs(astraCap)}; max_sol=${cs(solCap)}${B.max_agy !== undefined ? `; max_agy=${cs(B.max_agy)}` : ''}; usage_rate_cap_pct_per_h=${cs(B.usage_rate_cap_pct_per_h)}`);
  L.push(`- defaults: claude_model=${B.claude_model || BUILT_IN.defaults.claude}; claude_effort=${B.claude_effort || 'medium'}; checkin_model=${ps(B.checkin_model)}; checkin_effort=${ps(B.checkin_effort)}; codex_astra_effort=${B.codex_astra_effort || 'xhigh'}; codex_sol_effort=${B.codex_sol_effort || 'medium'}${B.agy_model || B.agy_effort || B.max_agy !== undefined ? `; agy_model=${B.agy_model || BUILT_IN.defaults.agy}; agy_effort=${B.agy_effort || 'high'}` : ''}`);
  L.push(`- pause: ${pz ? `${pz.label}${pz.by ? ` by ${pz.by}` : ''}${pz.at ? ` since ${pz.at.slice(0, 16)}Z` : ''}${pz.why ? ` (${pz.why})` : ''} - ${PAUSE_MODES[pz.mode].says}` : 'none'}`);
  L.push(`- directive count: ${dirs.length} active (listed under ## Records; below DECISION-RULES stops and owner-only asks)`);
  const lanes = Object.entries(B.lanes || {});
  if (lanes.length) for (const [k, v] of lanes) L.push(`- lane override ${k}: executor=${ps(v.executor)}; effort=${v.effort || '(executor default)'}`);
  else L.push('- lane overrides: none (auto)');
  // META-LIMIT-GATE: a closed executor family (norn run refuses it, exit 4) - dispatch an open one; a model line (model-limits S1) says where its work goes
  for (const l of limitLines(state, { now: now.getTime() })) L.push(`- limit: ${l}${/ - work routed to it /.test(l) ? '' : ' - closed: dispatch an open executor'}`);
  return L;
}

function runCountsSection(o, B, items, now, lastCk, staleMs) {
  const astraCap = B.max_astra ?? B.max_codex, solCap = B.max_sol ?? B.max_codex;
  const live = liveRuns(o.state, { staleMs }).filter(r => r.data.kind !== 'checkin');
  const alive = live.filter(r => r.data.executor === 'claude' || r.data.executor === 'fake').length;
  const cx = live.filter(r => runHarness(r.data) === 'codex');
  const sol = cx.filter(r => r.data.executor === 'codex-sol').length, astra = cx.filter(r => r.data.executor === 'codex-astra').length;
  const agy = live.filter(r => runHarness(r.data) === 'agy').length;
  // DEC-a-679 (oh-checkin-diet S7): only running / NEW / unreviewed runs in full, the rest one line each; paths relative to STATE
  const L = [`## Runs (NEW = ended since the last tick ${localMd(lastCk)}; full: running, NEW, unreviewed; paths relative to STATE; caps count the live runs of every project)`,
    ...runLines(items, o.state, now, lastCk),
    `- claude workers alive: ${alive} / cap ${cs(B.max_claude_workers)}`,
    // tool-wait S1: what the workers wait on, as the last `norn speed` read it (its reading at the state root; no transcript read here)
    ...[speedReadingLine(o.stateRoot ?? path.dirname(path.resolve(o.state)), now.getTime())].filter(Boolean),
    `- codex exec runs: ${cx.length} / cap ${cs(B.max_codex)}`,
    `- codex split: astra=${astra} / cap ${cs(astraCap)}; sol=${sol} / cap ${cs(solCap)}`];
  if (agy || B.max_agy !== undefined) L.push(`- agy runs: ${agy} / cap ${cs(B.max_agy)}`);
  // typed executors (META-EXEC-S1, META-AGNOSTIC-EXEC): own accounts, own caps max_<name> (default the entry's cap, else 1), never Claude usage
  const pv = Object.entries(o.providers || {});
  if (pv.length) L.push(`- own-account executors (not Claude usage): ${pv.map(([n, x]) => `${n}=${live.filter(r => capsOfRun(r.data).includes(capKey(n))).length} / cap ${B[capKey(n)] ?? capDefault(x)}${x.enabled === false ? ' (disabled)' : ''}`).join('; ')}`);
  return { lines: L, alive, codex: cx.length };
}

function recordLines(st, items, dirs, state, now) {
  const day = 24 * 3600000;
  const recs = [
    ...items.filter(i => i.kind === 'question' && ['open', 'answered'].includes(i.state)).map(i => [i, qShown(st, i)]).flatMap(([i, s]) => [`- ${i.id} ${s.short}${i.state === 'open' && s.key !== 'waiting' && now - Date.parse(i.created) > day ? ' STALE' : ''} ${i.data.lane ?? '-'}: ${i.data.title}`, ...threadStatus(i)]),
    ...heldReplies(st.items, now.getTime(), homeOf(state)?.bare_home).map(heldReplyLine),
    ...dirs.map(i => `- ${i.id} active: ${String(i.data.text).split('\n')[0].slice(0, 80)}`),
    ...items.filter(i => i.kind === 'lane' && i.state === 'parked').map(i => `- ${i.id} parked: ${i.history.at(-1).data.why ?? ''}`),
    ...items.filter(i => i.kind === 'run' && ['exited', 'lost', 'killed'].includes(i.state) && !i.review && i.data.kind !== 'interactive' && i.data.role !== 'helper')
      .map(i => `- ${i.id} ${i.state} unreviewed ${i.data.lane ?? '-'} ${i.end?.outcome ?? i.state}`),
  ];
  return ['## Records', ...(recs.length ? recs : ['- (nothing open)'])];
}

function usageSection(o, B, now) {
  const L = ['## Usage'];
  const per = Number(B.usd_per_pct), measured = per > 0 && Number.isFinite(per);
  const est = weeklyEstimate(o, now, { transcripts: measured }), { all } = est, cal = est.calib;
  const winStart = new Date(now.getTime() - 2 * 3600000);
  const win = measured ? accountSpend(o, winStart.getTime()) : null, winUsd = win ? usdTotal(win) : 0;
  const hours = Math.max(0.1, (now - winStart) / 3600000);
  const rate = measured ? winUsd / per / hours : null, cap = Number(B.usage_rate_cap_pct_per_h);
  const api = isApi(B), over = !api && measured && rate > cap, weekly = measured && !api ? est.weekly : null;
  const calWord = cal.src === 'live' ? `live reading ${ps(cal.at)}` : `calibration ${ps(cal.at)}`, calBase = cal.src === 'live' ? `live ${N(cal.pct, 1)} %` : `calib ${ps(B.calib_pct)} %`;
  L.push(`- ${billingLine(B, o.state, { now: now.getTime(), stateRoot: o.stateRoot, projectsDir: o.projectsDir })}`);
  if (!api && !measured) L.push(`- usage not estimated: no usage calibration yet (Settings > Usage calibration, or norn calib --pct N once the week shows >= 10 %); rate cap ${cs(B.usage_rate_cap_pct_per_h)}`);
  else if (!api) {
    L.push(`- trailing 2 h since ${utcMin(winStart)}: ${usd(winUsd)} list price over ${N(hours, 1)} h = ${N(rate, 2)} %/h vs cap ${cs(B.usage_rate_cap_pct_per_h)} -> ${over ? 'OVER CAP -> no new Claude dispatch' : 'within cap'}`);
    L.push(`- since ${est.inWeek ? calWord : `week start ${utcMin(est.anchor)} (${calWord} predates it)`}: transcripts ${usd(all.tr)} (+ check-ins ${usd(all.ck)}) (+ nodes ${usd(all.nodes)} for ${N(all.cr.nodes / 1e6, 1)}M cache reads at the window's $ per cache read, as of the last fill's ledger import: one push of lag) = ${N(est.pct, 2)} % at ${usd(per)} per 1 %${byModel(all.usdByFamily)}`);
    L.push(`- estimated weekly now ~${N(weekly, 1)} % (${est.inWeek ? calBase : 'new week: base 0 %'}); reset ${est.next ? utcMin(new Date(est.next)) : ps(B.reset)}${est.resetSrc === 'live' ? " (Claude Code's)" : ''}`);
  }
  const mr = api ? null : modelReadings(o, now);   // kept: the account reading below carries the same model readings
  if (mr) L.push(...modelLines(mr, B));   // model-limits S2a: after the weekly line, so its parsers never meet them
  L.push(`- dashboard chat spend included: ${usd(all.chat)}`, `RATE_OK=${over ? 0 : 1}`);
  // usage-onereading S1: the same numbers as the account's one reading (usageReading), stamped with the budget they were counted under
  const reading = { v: 1, at: now.toISOString(), stamp: readingStamp(B), weekly, rate, cap: Number.isFinite(cap) ? cap : null, rateOK: !over,
    models: (mr?.models ?? []).map(x => ({ family: x.family, label: x.label, state: x.state, reading: x.state === 'ok' ? x.reading : x.asCalibrated, rated: x.state === 'ok', calib_pct: x.pct, calib_at: x.at })),
    uncalibrated: mr?.uncalibrated ?? [], next: est.next ?? null };
  return { lines: L, rate, rateOk: over ? 0 : 1, weekly, reading };
}

export function buildStatus(o) {
  const B = o.budget || {}, now = o.now || new Date(), staleMs = o.staleMs ?? STALE_MS;
  const paused = o.paused || pauseFiles(o.state), lastTickF = path.join(o.state, 'last-tick.txt');
  const lastCk = fs.existsSync(lastTickF) ? new Date(fs.readFileSync(lastTickF, 'utf8').trim()) : new Date(now.getTime() - 12 * 3600000);
  sweepLost(o.state, { staleMs, by: 'status', ...o.sweep });
  const st = loadState(o.state), items = Object.values(st.items), dirs = items.filter(i => i.kind === 'directive' && i.state === 'active');
  const pz = readPause(paused);
  const L = [`# META STATUS ${utcMin(now)} (local ${DAYS[now.getDay()]} ${pad(now.getHours())}:${pad(now.getMinutes())})`, ''];
  if (o.ci) L.push(ciMainLine({ now, cacheFile: path.join(o.state, 'ci-main.json'), name: o.project, ...o.ci }), '');
  L.push(...steeringLines(B, pz, dirs, o.state, now), '');
  const rc = runCountsSection(o, B, items, now, lastCk, staleMs);
  L.push(...rc.lines, '');
  L.push(...recordLines(st, items, dirs, o.state, now), '');
  L.push('## Lanes (is it running; if not, why, and who moves it next)', ...laneLines(o, pz), '');
  if (o.digest) L.push(...(o.digest.error ? ['## Digest', `- could not be built: ${o.digest.error}`] : renderDigest(o.digest).trimEnd().split('\n')), '');
  const us = usageSection(o, B, now);
  L.push(...us.lines);
  return { text: L.join('\r\n') + '\r\n', rate: us.rate, rateOk: us.rateOk, weekly: us.weekly, alive: rc.alive, codex: rc.codex, reading: us.reading };
}

// usage-onereading S1 (RM-a-129): ONE usage reading per account - the state root (every project's state dir under it shares the machine's
// budget and its Claude account). Each tick's status writes it to <stateRoot>/usage-reading.json; every page reads it through
// usageReading, never a project's STATUS.md: that copy is as old as its own project's last tick (the Sappers view showed 102 % under a
// calibration the Norn tick had already replaced). A reading counted under other budget usage keys (a calibration since) reads null:
// unknown until the next tick of any project counts it again, never the old number.
export const readingFile = stateRoot => path.join(stateRoot, 'usage-reading.json');
const READING_KEYS = ['billing', 'reset', 'calib_time_utc', 'calib_pct', 'usd_per_pct', 'usage_rate_cap_pct_per_h', 'model_calib'];   // the keys the estimate reads (usage-priced: $ per 1 %)
export const readingStamp = B => JSON.stringify(READING_KEYS.map(k => B?.[k] ?? null));
/** the account's reading under budget B: { at, weekly, rate, cap, rateOK, models [{ family, label, state, reading, rated, calib_pct, calib_at }],
 * uncalibrated, next } | null (none, or counted under other budget usage keys). text: the file's text when the caller read it already (the dashboard's snapshot) */
export function usageReading(stateRoot, B, text) {
  let r;
  try { r = JSON.parse(text ?? fs.readFileSync(readingFile(stateRoot), 'utf8')); } catch { return null; }   // no reading yet or torn mid-write: unknown until the next tick writes one
  return r && r.v === 1 && r.stamp === readingStamp(B) ? r : null;
}
// the newest count wins: a tick that started before another's write never puts its older count back
function writeReading(stateRoot, reading) {
  const f = readingFile(stateRoot);
  try { if (Date.parse(JSON.parse(fs.readFileSync(f, 'utf8')).at) > Date.parse(reading.at)) return; } catch { /* none yet / torn: write */ }
  fs.mkdirSync(stateRoot, { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(reading) + '\n');
  fs.renameSync(tmp, f);
}

// one line a lane of this home that is not archived: lanestate.mjs stateLine, the words the Lanes row says, over the state dir's files,
// the digest's queued rows (the fill walk's ready / terms; none without a digest), the PAUSED file buildStatus read and the derived roadmap
// items (another home's lane reads 'away': that home's STATUS lists it) and the project's lane rules (o.policy: the project's policy). L-21: a log the world cannot read (a torn deliverables log) is
// one line that says so, as the Digest says its own - STATUS.md is still written (the fill reads its RATE_OK), and no lane line is
// guessed from the logs that did parse
function laneLines(o, pause) {
  const dg = o.digest && !o.digest.error ? o.digest : null, home = homeOf(o.state)?.id ?? null;
  const queue = dg ? { at: dg.at, rows: Object.fromEntries((dg.sections?.queued || []).filter(r => r.terms).map(r => [r.id, { ready: r.ready, terms: r.terms }])) } : null;
  let rows;
  try { rows = lanesState(laneWorld(o.state, { now: (o.now || new Date()).getTime(), queue, pause, policy: lanePolicy(o.policy), ...(o.roadmap ? { roadmap: roadmapLeft(o.roadmap, home) } : {}) })).filter(st => st.state !== 'away'); }
  catch (e) { return [`- could not be built: ${e.message}`]; }
  return rows.length ? rows.map(st => `- ${st.lane}: ${stateLine(st)}`) : ['- (no open lane)'];
}
/** the derived roadmap items a lane line reads (roadmap.mjs itemsOf(buildTree), git): [] when the project has none, null when it could not be built */
export function roadItems(state, project = {}) {
  try { return Object.keys(loadRoadmap(state).items).length ? itemsOf(buildTree({ stateDir: state, project })) : []; } catch { return null; }
}

/** write STATUS.md (UTF-8, no BOM, CRLF as status.ps1) atomically; returns the buildStatus result + out path */
export function writeStatus(o, out = path.join(o.state, 'STATUS.md')) {
  const s = buildStatus(o);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, s.text);
  fs.renameSync(tmp, out);
  writeReading(o.stateRoot ?? path.dirname(path.resolve(o.state)), s.reading);
  if (o.digest && !o.digest.error) {   // <state>/DIGEST.md: the generated view of the same digest
    const df = path.join(o.state, 'DIGEST.md'), dt = `${df}.${process.pid}.tmp`;
    fs.writeFileSync(dt, '<!-- GENERATED by norn digest (NORN-WATCH S1) from the records + git; never edit -->\n' + renderDigest(o.digest));
    fs.renameSync(dt, df);
  }
  return { ...s, out, line: `status -> ${out} (rate ${s.rate === null ? 'n/a' : Math.round(s.rate * 100) / 100 + ' %/h'}, claude alive ${s.alive}, codex ${s.codex})` };
}
