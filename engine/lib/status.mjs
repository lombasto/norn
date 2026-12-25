// `norn status` (META-GENERAL-DESIGN 9 status.ps1 row, 3.6, 12-S5): the cheap (no LLM) snapshot a check-in reads -> state/STATUS.md.
// Port of meta/status.ps1: Steering + Usage (trailing 2 h gate, since-CALIB, weekly estimate, RATE_OK) are kept line for line;
// the lanes / Codex process probes become runs.jsonl + heartbeats of every project (D7, D11); a `## Records` block is added (3.6).
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './atomic.mjs';
import { loadState, homeOf, laneHere } from './records.mjs';
import { laneWorld, lanesState, heldReplies, heldReplyLine, queueOfWalk, roadmapLeft, stateLine } from './lanestate.mjs';
import { lanePolicy } from './lifecycle.mjs';
import { loadRoadmap, buildTree, itemsOf } from './roadmap.mjs';
import { renderDigest } from './views.mjs';
import { threadStatus } from './qthread.mjs';
import { qShown } from './qshown.mjs';
import { ordersInForce, ordersOver } from './inforce.mjs';
import { liveRuns } from './capacity.mjs';
import { sweepLost } from './lost.mjs';
import { STALE_MS } from './heartbeat.mjs';
import { spendSince, jsonSpendSince, usageCatalogue } from './usage.mjs';
import { liveNow, readingFile, readingStamp } from './liveusage.mjs';
import { capKey, capDefault, capsOfRun, runPool } from './executors.mjs';
import { BUILT_IN } from './models.mjs';
import { capText } from './policy.mjs';
import { weekStart, nextReset, parseReset, homeSessions } from './cost.mjs';
import { ciMain } from './ciwatch.mjs';
import { limitLines } from './limitgate.mjs';
import { isApi, billingLine } from './billing.mjs';
import { readPause, PAUSE_MODES, pauseFiles } from './pausemode.mjs';
import { readLift, liftOn } from './ratelift.mjs';
import { speedReadingLine } from './speed.mjs';
import { usageWeek } from './usageweek.mjs';
import { endEv } from './runchain.mjs';

const pad = n => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const utcMin = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}Z`;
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
// run, no workflow) reads 'CI <branch>: unknown'. A run GitHub calls failure only because a macOS leg got no runner while `suite` passed
// (ciwatch's gap run) reads green with the gap named: the watch follows the gate, and the line says what was not checked. gh is injectable for tests.
const age = ms => {
  const m = Math.max(0, Math.floor(ms / 60000)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d}d${h % 24}h` : h ? `${h}h${m % 60}m` : `${m}m`;
};
export function ciMainLine({ repo, workflow, branch = 'main', subdir, name, cacheFile, now = new Date(), gh } = {}) {
  const label = `CI ${branch}:`;
  let c = null;
  try { c = ciMain({ repo, workflow, branch, subdir, name, cacheFile, now, gh }); } catch { /* a fault ciMain did not catch itself: the line reads unknown below */ }
  const r = c?.latest, gap = c?.gap;
  if (!r || !r.headSha || !Date.parse(r.createdAt)) return `${label} unknown`;
  const on = gap && gap.run === r.databaseId;
  return `${label} ${on ? 'green' : r.conclusion || r.status || 'unknown'} ${r.headSha.slice(0, 9)} ${age(now - Date.parse(r.createdAt))}${on ? ` (macOS not checked on ${r.headSha.slice(0, 7)}: ${gap.why})` : ''}`;
}

// Keep one catalogue across all sources and calibration windows of a reading, even if a refresh lands mid-count.
const spendSnapshot = o => o.cat ? o : { ...o, cat: usageCatalogue(o) };
/** usage-priced S1 (DEC-a-879): the account's list-price spend in [sinceMs, until), by source: transcripts, check-in and dashboard chat
 * result jsons (each message / modelUsage entry x its model's list price: livecost.usageUsd, the one pricer). -> { tr, ck, chat ($),
 * cr { tr, ck, chat } (cache reads), usdByFamily (list $ per catalogue family: the model readings, the by-model split) } */
export function accountSpend(o, sinceMs, { transcripts = true, until = Infinity } = {}) {
  const { cat } = spendSnapshot(o);
  const tr = transcripts ? spendSince(o.projectsDir, sinceMs, { cacheFile: o.cacheFile, until, cat }) : { usd: 0, cr: 0, usdByFamily: {} };
  const ck = jsonSpendSince(o.usageJson?.checkin, sinceMs, { until, cat }), chat = jsonSpendSince(o.usageJson?.chat, sinceMs, { until, cat }), usdByFamily = {};
  for (const x of [tr, ck, chat]) for (const [k, v] of Object.entries(x.usdByFamily)) usdByFamily[k] = (usdByFamily[k] || 0) + v;
  return { tr: tr.usd, ck: ck.usd, chat: chat.usd, cr: { tr: tr.cr, ck: ck.cr, chat: chat.cr }, usdByFamily };
}
export const usdTotal = c => c.tr + c.ck + c.chat;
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
  const all = accountSpend(o, ws, { until: atMs }), usd = usdTotal(all), cr = all.cr.tr + all.cr.ck + all.cr.chat;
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
 * per = the family's list $ over [week start of the calibration, calibration) / pct (pct >= 10, as norn calib); the anchor and the
 * base follow weeklyEstimate (the calibration inside the current week: base pct; else the week start: base 0). usage-priced S2 (RM-a-101):
 * $ (accountSpend's usdByFamily, every token type at its model's list price), as the weekly meter, so a family's meter moves with its own
 * price and mix; cache reads alone read an Opus-xhigh hour and a Fable hour alike. Node runs carry no model.
 * Returns { models: [{ family, label, pct, at, state ('ok' | 'stale' | 'too little' | 'no reset'), inWeek, anchor, per ($ per 1 %), usd (the
 * family's $ since the anchor), reading, asCalibrated }],
 * uncalibrated, next }; 'stale' (S7e, RM-a-102) = rated, but the calibration lies before this week's start: its older week's rate is applied
 * to this one, still computed, and said. reading (the rated one) is null unless state is 'ok' or 'stale'; asCalibrated is the reading of the
 * two other states (DEC-a-821: no rate, so the calibrated per cent while its own week lasts, 0 % in a later week), else null. No calibrated
 * family = no transcript read. */
export function modelReadings(sources, now = new Date()) {
  const o = spendSnapshot(sources);
  const B = o.budget || {}, cal = B.model_calib || {}, resetIso = weekReset(B, liveNow(o, now.getTime())).iso, resetMs = Date.parse(resetIso ?? '');
  const weekStartMs = Number.isFinite(resetMs) ? weekStart(resetMs, now.getTime()) : null;
  const isCal = f => Number.isFinite(cal[f]?.pct) && Number.isFinite(Date.parse(cal[f]?.time_utc ?? ''));
  const models = BUILT_IN.families.filter(isCal).map(family => {
    const { pct, time_utc: at } = cal[family], atMs = Date.parse(at), label = famLabel(family);
    const inWeek = weekStartMs === null || !(atMs < weekStartMs), anchor = new Date(inWeek ? atMs : weekStartMs);
    const base = { family, label, pct, at, inWeek, anchor, per: null, usd: null, reading: null, asCalibrated: inWeek ? pct : 0 };
    if (weekStartMs === null) return { ...base, state: 'no reset' };
    const win = pct >= 10 ? accountSpend(o, weekStart(resetMs, atMs), { until: atMs }).usdByFamily[family] || 0 : 0;
    if (!win) return { ...base, state: 'too little' };
    const per = win / pct, usd = accountSpend(o, anchor.getTime()).usdByFamily[family] || 0;
    return { ...base, state: inWeek ? 'ok' : 'stale', per, usd, reading: (inWeek ? pct : 0) + usd / per, asCalibrated: null };
  });
  return { models, uncalibrated: BUILT_IN.families.filter(f => !isCal(f)), next: resetIso ? nextReset(resetIso, now.getTime()) : null };
}
// the STATUS words of modelReadings (PLAN-S2 4.2): one line per calibrated family, one for the rest. A reading with no rate (DEC-a-821)
// prints its number without the ~ (as entered, not estimated); a stale one's words come after its number. The usage guard reads the
// account reading's models[] (usageguard.modelHold), not these words
function modelLines(m, B) {
  const reset = m.next ? utcMin(new Date(m.next)) : ps(B.reset);
  const fix = x => (x.state === 'no reset' ? 'no weekly reset set: Settings > Weekly reset' : 'a reading under 10 % cannot set the rate: calibrate again at >= 10 %');
  return [...m.models.map(x => `- model reading ${x.family}: ${x.reading !== null
    ? `${x.label} ~${N(x.reading, 1)} %${x.state === 'stale' ? ' stale (calibrated in an older week: calibrate again)' : ''} (${x.inWeek ? `calib ${x.pct} % at ${x.at}; ${x.label} ${usd(x.usd)} list price since then`
      : `new week: base 0 %; calib ${x.pct} % at ${x.at}; ${x.label} ${usd(x.usd)} list price since week start ${utcMin(x.anchor)}`} at ${usd(x.per)} per 1 %); reset ${reset}`
    : x.inWeek ? `${x.label} ${x.asCalibrated} % as calibrated at ${x.at} (does not advance: no rate yet; ${fix(x)})${m.next ? `; reset ${reset}` : ''}`
    : `${x.label} ${x.asCalibrated} % (new week; calib ${x.pct} % at ${x.at} no longer counts; no rate yet: calibrate again at >= 10 %); reset ${reset}`}`),
  ...(m.uncalibrated.length ? [`- model readings not calibrated: ${m.uncalibrated.join(', ')} (norn calib --pct N --model <family>, or Settings > Usage calibration)`] : [])];
}
const usd = x => `$${N(x, 2)}`;   // list-price dollars, as STATUS prints them
// the weekly since line's split: the families with spend, biggest first ('' when no record named a known model)
const byModel = bf => { const e = Object.entries(bf).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  return e.length ? `; by model: ${e.map(([k, v]) => `${famLabel(k)} ${usd(v)}`).join(', ')}` : ''; };

const RUNS_H = 12;   // how far ## Runs looks back: each check-in reads STATUS, so it stays small; ## Records names every unreviewed run
// DEC-a-679 (oh-checkin-diet S7): the ## Runs lines - running / NEW / unreviewed runs in full, the rest one line each; paths relative to STATE
function runLines(items, state, now, lastCk) {
  const rel = p => { if (!p) return '-'; const r = path.relative(state, p); return (r.startsWith('..') || path.isAbsolute(r) ? p : r).replace(/\\/g, '/'); };
  const cut = now.getTime() - RUNS_H * 3600000;
  const mine = items.filter(i => i.kind === 'run' && i.data.role !== 'helper' && (i.state === 'running' || Date.parse(i.updated) >= cut));
  return mine.length ? mine.sort((a, b) => a.created.localeCompare(b.created)).flatMap(r => runLine(r, lastCk, rel)) : ['- (none)'];
}

// one run: a single line when it is settled (ended before the last check-in and reviewed), else the full entry with NOTES and log
function runLine(r, lastCk, rel) {
  const d = r.data, last = r.history.at(-1);
  const end = endEv(r), ed = end?.data || {};
  const isNew = end && !(Date.parse(end.ts) <= lastCk) ? 'NEW ' : '';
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
 *      sweep? (lost.mjs sweepLost's machine readers: boot, gone, load; absent = this machine's - a fixture at a fixed clock hands its own, or a
 *      CI runner booted minutes ago records every running run of the fixture lost to a reboot) }
 * returns { text, rate, rateOk, weekly, alive, codex }
 */
function steeringLines(B, pz, dirs, over, state, now) {
  const astraCap = B.max_astra ?? B.max_codex, solCap = B.max_sol ?? B.max_codex;
  const L = ['## Steering (BUDGET; future dispatch only)'];
  L.push(`- caps: max_claude_workers=${cs(B.max_claude_workers)}; max_codex=${cs(B.max_codex)}; max_astra=${cs(astraCap)}; max_sol=${cs(solCap)}${B.max_agy !== undefined ? `; max_agy=${cs(B.max_agy)}` : ''}${isApi(B) ? '' : `; usage_rate_cap_pct_per_h=${cs(B.usage_rate_cap_pct_per_h)}`}`);   // API billing: no weekly limit, so no rate cap (policy.mjs API_FREE_CAPS)
  L.push(`- defaults: claude_model=${B.claude_model || BUILT_IN.defaults.claude}; claude_effort=${B.claude_effort || 'medium'}; checkin_model=${ps(B.checkin_model)}; checkin_effort=${ps(B.checkin_effort)}; codex_astra_effort=${B.codex_astra_effort || 'xhigh'}; codex_sol_effort=${B.codex_sol_effort || 'medium'}${B.agy_model || B.agy_effort || B.max_agy !== undefined ? `; agy_model=${B.agy_model || BUILT_IN.defaults.agy}; agy_effort=${B.agy_effort || 'high'}` : ''}`);
  L.push(`- pause: ${pz ? `${pz.label}${pz.by ? ` by ${pz.by}` : ''}${pz.at ? ` since ${pz.at.slice(0, 16)}Z` : ''}${pz.why ? ` (${pz.why})` : ''} - ${PAUSE_MODES[pz.mode].says}` : 'none'}`);
  L.push(`- directives in force: ${dirs.length} (listed under ## Records; below DECISION-RULES stops and owner-only asks)${over ? `; ${over} more are over, their expiry passed, their lanes archived or their fixer runs decided: not listed, they bind nobody` : ''}`);
  const lanes = Object.entries(B.lanes || {});
  if (lanes.length) for (const [k, v] of lanes) L.push(`- lane override ${k}: executor=${ps(v.executor)}; effort=${v.effort || '(executor default)'}`);
  else L.push('- lane overrides: none (auto)');
  // META-LIMIT-GATE: a closed executor family (norn run refuses it, exit 4) - dispatch an open one; a model line (model-limits S1) says where its work goes
  for (const l of limitLines(state, { now: now.getTime() })) L.push(`- limit: ${l}${/ - work routed to it /.test(l) ? '' : ' - closed: dispatch an open executor'}`);
  return L;
}

function runCountsSection(o, B, items, now, staleMs) {
  const astraCap = B.max_astra ?? B.max_codex, solCap = B.max_sol ?? B.max_codex;
  const missed = [], live = liveRuns(o.state, { staleMs, skip: s => missed.push(path.basename(s)) }).filter(r => r.data.kind !== 'checkin');
  const alive = live.filter(r => r.data.executor === 'claude' || r.data.executor === 'fake').length;
  const cx = live.filter(r => runPool(r.data) === 'codex');
  const sol = cx.filter(r => r.data.executor === 'codex-sol').length, astra = cx.filter(r => r.data.executor === 'codex-astra').length;
  const agy = live.filter(r => runPool(r.data) === 'agy').length;
  // DEC-a-679 (oh-checkin-diet S7): only running / NEW / unreviewed runs in full, the rest one line each; paths relative to STATE
  const lastCk = Date.parse(items.findLast(i => i.kind === 'run' && i.data.kind === 'checkin')?.created);   // NaN: none yet, every ended run is NEW
  const L = [`## Runs (running, or touched in the last ${RUNS_H} h; NEW = ended since the last check-in ${lastCk ? utcMin(new Date(lastCk)) : '(none yet)'}; in full: running, NEW, unreviewed; an older unreviewed run: ## Records; paths relative to STATE; caps count the live runs of every project)`,
    ...runLines(items, o.state, now, lastCk),
    `- claude workers alive: ${alive} / cap ${cs(B.max_claude_workers)}`,
    ...missed.map(p => `- not counted: the runs of ${p} - its run log does not read (its tick.log says where), and no project starts a run until it does`),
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
  const day = 24 * 3600000, home = homeOf(state);
  const recs = [
    ...items.filter(i => i.kind === 'question' && ['open', 'answered'].includes(i.state)).map(i => [i, qShown(st, i)]).flatMap(([i, s]) => [`- ${i.id} ${s.short}${i.state === 'open' && s.key !== 'waiting' && now - Date.parse(i.created) > day ? ' STALE' : ''} ${laneHere(i, home, st.items) ?? '-'}: ${i.data.title}`, ...threadStatus(i)]),
    ...heldReplies(st.items, now.getTime(), home).map(heldReplyLine),
    ...dirs.map(i => `- ${i.id} active: ${String(i.data.text).split('\n')[0].slice(0, 80)}`),
    ...items.filter(i => i.kind === 'lane' && i.state === 'parked').map(i => `- ${i.id} parked: ${i.park?.why ?? ''}`),
    ...items.filter(i => i.kind === 'run' && ['exited', 'lost', 'killed'].includes(i.state) && !i.review && i.data.role !== 'helper')
      .map(i => `- ${i.id} ${i.state} unreviewed ${i.data.lane ?? '-'} ${i.end?.outcome ?? i.state}`),
  ];
  return ['## Records', ...(recs.length ? recs : ['- (nothing open)'])];
}

// usage-context S7d (PLAN-effort 3.1 A, D rejected): the week's top 3 keys (model version, window, effort) by list $ - this project's runs,
// the cells norn usage --week --by model prints (usageweek cellSum: one accounting path, never a second sum). money: no run's turns or
// transcript effort, the $ only - the full sum read every transcript of the week, 10-28 s on the live norn state; this 0.3-0.7 s
// (state/norn/notes/usage-context/NOTES-S7d.md). One line, not the table: every check-in reads STATUS. S1b: an ended run is its session in the
// account cache (a lookup, no transcript read), the $ norn usage and the Spend page show
function topKeysLine(o, B, now, items) {
  const u = usageWeek([{ project: o.project, items, dlvs: [] }], { now: now.getTime(), week: true, resetAt: B.reset, usdPerPct: B.usd_per_pct ?? null, projectsDir: o.projectsDir, money: true, sessions: homeSessions(o.state) });
  const top = u.models.filter(m => m.usd > 0).sort((a, b) => b.usd - a.usd).slice(0, 3).map(m => `${m.key.label ?? '-'}${m.key.effort ? ' ' + m.key.effort : ''} ${usd(m.usd)}`);
  return `- top keys ${u.window === 'week' ? 'this week' : 'last 7 days'}, this project: ${top.join(', ') || 'none priced'} (norn usage ${o.project ? `--project ${o.project}` : `--state "${o.state}"`} ${u.window === 'week' ? '--week ' : ''}--by model for the rest)`;
}
/** the trailing 2 h rate against the cap (o: the spend sources accountSpend reads) -> { winStart, winUsd, hours, rate (null: not measured),
 *  cap, measured, api, over }. over is the measured verdict: a rate lift (ratelift.mjs) never changes it, only what it holds */
export function trailingRate(o, B, now) {
  const per = Number(B.usd_per_pct), measured = per > 0 && Number.isFinite(per);
  const winStart = new Date(now.getTime() - 2 * 3600000);
  const win = measured ? accountSpend(o, winStart.getTime()) : null, winUsd = win ? usdTotal(win) : 0;
  const hours = Math.max(0.1, (now - winStart) / 3600000);
  const rate = measured ? winUsd / per / hours : null, cap = Number(B.usage_rate_cap_pct_per_h), api = isApi(B);
  return { winStart, winUsd, hours, rate, cap, measured, api, over: !api && measured && rate > cap };
}
// rate-override S1 (DEC-b-200): the owner's lift in force -> its one line: who, since, until, the rate and cap it lifted, the why
const liftLine = l => `- rate hold lifted: by ${l.by} since ${utcMin(new Date(l.at))} until ${utcMin(new Date(l.until))} (rate then ${l.rate === null ? 'n/a' : N(l.rate, 2) + ' %/h'} vs cap ${cs(l.cap)}; ${l.why}); ends by itself; the weekly stop still holds`;
function usageSection(sources, B, now, items) {
  const o = spendSnapshot(sources);
  const L = ['## Usage'];
  const per = Number(B.usd_per_pct), { winStart, winUsd, hours, rate, cap, measured, api, over } = trailingRate(o, B, now);
  const est = weeklyEstimate(o, now, { transcripts: measured }), { all } = est, cal = est.calib;
  const weekly = measured && !api ? est.weekly : null;
  // rate-override S1: a lift in force (the machine's RATE-LIFT) lifts the hold, never the number: `over` stays the measured verdict
  const lift = api ? null : liftOn(readLift(o.state), now.getTime()), held = over && !lift;
  const calWord = cal.src === 'live' ? `live reading ${ps(cal.at)}` : `calibration ${ps(cal.at)}`, calBase = cal.src === 'live' ? `live ${N(cal.pct, 1)} %` : `calib ${ps(B.calib_pct)} %`;
  L.push(`- ${billingLine(B, o.state, { now: now.getTime(), stateRoot: o.stateRoot, projectsDir: o.projectsDir })}`);
  if (!api && !measured) L.push(`- usage not estimated: no usage calibration yet (Settings > Usage calibration, or norn calib --pct N once the week shows >= 10 %); rate cap ${cs(B.usage_rate_cap_pct_per_h)}`);
  else if (!api) {
    L.push(`- trailing 2 h since ${utcMin(winStart)}: ${usd(winUsd)} list price over ${N(hours, 1)} h = ${N(rate, 2)} %/h vs cap ${cs(B.usage_rate_cap_pct_per_h)} -> ${!over ? 'within cap' : lift ? `over cap, lifted until ${utcMin(new Date(lift.until)).slice(11)} by ${lift.by} -> Claude dispatch goes on` : 'OVER CAP -> no new Claude dispatch'}`);
    if (lift) L.push(liftLine(lift));
    L.push(`- since ${est.inWeek ? calWord : `week start ${utcMin(est.anchor)} (${calWord} predates it)`}: transcripts ${usd(all.tr)} (+ check-ins ${usd(all.ck)}) = ${N(est.pct, 2)} % at ${usd(per)} per 1 %${byModel(all.usdByFamily)}`);
    L.push(`- estimated weekly now ~${N(weekly, 1)} % (${est.inWeek ? calBase : 'new week: base 0 %'}); reset ${est.next ? utcMin(new Date(est.next)) : ps(B.reset)}${est.resetSrc === 'live' ? " (Claude Code's)" : ''}`);
  }
  const mr = api ? null : modelReadings(o, now);   // kept: the account reading below carries the same model readings
  if (mr) L.push(...modelLines(mr, B));   // model-limits S2a: after the weekly line, so its parsers never meet them
  L.push(topKeysLine(o, B, now, items), `RATE_OK=${held ? 0 : 1}`);
  // usage-onereading S1: the same numbers as the account's one reading (usageReading), stamped with the budget they were counted under;
  // rate-override S2: with the lift in force (who, until), so its readers (plan.mjs forecastOf, the dash) never parse the STATUS line
  const reading = { v: 1, at: now.toISOString(), stamp: readingStamp(B), weekly, rate, cap: Number.isFinite(cap) ? cap : null, rateOK: !held,
    lift: lift ? { by: lift.by, until: lift.until } : null,
    models: (mr?.models ?? []).map(x => ({ family: x.family, label: x.label, state: x.state, reading: x.reading ?? x.asCalibrated, rated: x.reading !== null, ...(x.state === 'stale' ? { stale: true } : {}), calib_pct: x.pct, calib_at: x.at })),
    uncalibrated: mr?.uncalibrated ?? [], next: est.next ?? null };
  return { lines: L, rate, rateOk: held ? 0 : 1, weekly, reading };
}

export function buildStatus(o) {
  const B = o.budget || {}, now = o.now || new Date(), staleMs = o.staleMs ?? STALE_MS;
  const paused = o.paused || pauseFiles(o.state);
  sweepLost(o.state, { staleMs, by: 'status', ...o.sweep });
  const st = loadState(o.state), items = Object.values(st.items), dirs = ordersInForce(items, now.getTime());
  const pz = readPause(paused);
  const L = [`# META STATUS ${utcMin(now)} (local ${DAYS[now.getDay()]} ${pad(now.getHours())}:${pad(now.getMinutes())})`, ''];
  if (o.ci) L.push(ciMainLine({ now, cacheFile: path.join(o.state, 'ci-main.json'), name: o.project, ...o.ci }), '');
  L.push(...steeringLines(B, pz, dirs, ordersOver(items, now.getTime()).size, o.state, now), '');
  const rc = runCountsSection(o, B, items, now, staleMs);
  L.push(...rc.lines, '');
  L.push(...recordLines(st, items, dirs, o.state, now), '');
  L.push('## Lanes (is it running; if not, why, and who moves it next)', ...laneLines(o, pz), '');
  if (o.digest) L.push(...(o.digest.error ? ['## Digest', `- could not be built: ${o.digest.error}`] : renderDigest(o.digest).trimEnd().split('\n')), '');
  const us = usageSection(o, B, now, items);
  L.push(...us.lines);
  return { text: L.join('\r\n') + '\r\n', rate: us.rate, rateOk: us.rateOk, weekly: us.weekly, alive: rc.alive, codex: rc.codex, reading: us.reading };
}

// the account's one reading (liveusage.mjs usageReading reads it); the newest count wins: a tick that started before another's write never puts its older count back
function writeReading(stateRoot, reading) {
  const f = readingFile(stateRoot);
  try { if (Date.parse(JSON.parse(fs.readFileSync(f, 'utf8')).at) > Date.parse(reading.at)) return; } catch { /* none yet / torn: write */ }
  atomicWrite(f, JSON.stringify(reading) + '\n', { dir: true });
}

/** the open lanes of this home, each with its state (lanestate.mjs): the rows of STATUS.md and of `norn lane list`. Another home's lane reads 'away':
 *  that home lists it. queue = the fill walk's rows (queueOfWalk; null = not read), roadmap = roadItems below, policy = the project's; pause = the
 *  PAUSED file a caller read already */
export function openLanes(state, { now, policy, queue = null, roadmap = null, ...read }) {
  const left = roadmap ? { roadmap: roadmapLeft(roadmap, homeOf(state)?.id ?? null) } : {};
  return lanesState(laneWorld(state, { ...read, now, queue, policy: lanePolicy(policy), ...left })).filter(st => st.state !== 'away');
}
/** they as lines, the words the Lanes page's rows say */
export const openLaneLines = rows => (rows.length ? rows.map(st => `- ${st.lane}: ${stateLine(st)}`) : ['- (no open lane)']);
// STATUS.md's: the queued rows are the digest's (none without a digest). L-21: a log the world cannot read (a torn deliverables log) is
// one line that says so, as the Digest says its own - STATUS.md is still written (the check-in reads its RATE_OK), and no lane line is
// guessed from the logs that did parse
function laneLines(o, pause) {
  const dg = o.digest && !o.digest.error ? o.digest : null, queue = dg ? queueOfWalk(dg.at, dg.sections?.queued || []) : null;
  try { return openLaneLines(openLanes(o.state, { now: (o.now || new Date()).getTime(), policy: o.policy, queue, roadmap: o.roadmap, pause })); }
  catch (e) { return [`- could not be built: ${e.message}`]; }
}
/** the derived roadmap items a lane line reads (roadmap.mjs itemsOf(buildTree), git): [] when the project has none, null when it could not be built */
export function roadItems(state, project = {}) {
  try { return Object.keys(loadRoadmap(state).items).length ? itemsOf(buildTree({ stateDir: state, project })) : []; } catch { return null; }
}

/** write STATUS.md (UTF-8, no BOM, CRLF as status.ps1); returns the buildStatus result + out path */
export function writeStatus(o, out = path.join(o.state, 'STATUS.md')) {
  const s = buildStatus(o);
  atomicWrite(out, s.text, { dir: true });
  writeReading(o.stateRoot ?? path.dirname(path.resolve(o.state)), s.reading);
  // <state>/DIGEST.md: the generated view of the same digest
  if (o.digest && !o.digest.error) atomicWrite(path.join(o.state, 'DIGEST.md'), '<!-- GENERATED by norn digest (NORN-WATCH S1) from the records + git; never edit -->\n' + renderDigest(o.digest));
  return { ...s, out, line: `status -> ${out} (rate ${s.rate === null ? 'n/a' : Math.round(s.rate * 100) / 100 + ' %/h'}, claude alive ${s.alive}, codex ${s.codex})` };
}
