// model-limits S3a: the weekly percentage Claude Code itself reports. Its stream-json carries a `rate_limit_event` (the real one:
// tests/fixtures/chat/claude-stream.jsonl:10) that the dashboard chat already receives; this module turns it into the live reading
// the dashboard's usage() reads (o.liveUsage, trusted while under 30 minutes old). Owner's rule (Q-a-121): Claude Code's own data
// only - no network call, no extra process, no statusline. Pure but for writeLive's one file write (on fs.promises: the chat that
// calls it runs on the dashboard's thread, dash-speed S8). It also holds the reader of the account's one reading (usageReading below):
// a leaf, so the usage guard reads it without importing status.mjs (status -> runs / limitgate -> usageguard would close a cycle).
import fs from 'node:fs';
import path from 'node:path';
import { metaRoot } from './config.mjs';

/** the ONE path of the live reading: machine-local, beside budget.json (norn.mjs hands it to the dashboard, the chat derives it) */
export const liveFile = metaRoot => path.join(metaRoot, 'local', 'live-usage.json');

const MAX_UTIL = 1.5;   // past the cap a window reports > 1 (overage); a larger number is no reading we trust

/** a stream-json event -> { seven_day_pct, resets_at_utc, at_utc } | null; only the seven-day window counts (five_hour is no weekly) */
export function readingOf(event, now = new Date()) {
  const i = event?.type === 'rate_limit_event' ? event.rate_limit_info : null;
  // the top-level window is whichever limit is nearest; unifiedWindows.seven_day carries the weekly one when that is another window
  const w = i?.rateLimitType === 'seven_day' ? i : i?.unifiedWindows?.seven_day;
  const u = w?.utilization;
  if (typeof u !== 'number' || !Number.isFinite(u) || u < 0 || u > MAX_UTIL) return null;
  const r = w.resetsAt;
  return { seven_day_pct: Math.round(u * 1000) / 10, resets_at_utc: typeof r === 'number' && Number.isFinite(r) ? new Date(r * 1000).toISOString() : null, at_utc: now.toISOString() };
}

/** the file's text -> the reading if it is a number under maxAgeMin old (the freshness rule of the dashboard's usage()), else null;
 *  the text, so a dashboard route reads the file on its own async read (readA) and the CLI readers on readLive */
export function liveOf(text, maxAgeMin = 30, now = Date.now()) {
  let live; try { live = JSON.parse(text); } catch { return null; }   // a torn or half-written file: no reading, the estimate stands
  const at = Date.parse(live?.at_utc ?? '');
  return live && typeof live.seven_day_pct === 'number' && Number.isFinite(at) && Math.max(0, now - at) / 60000 < maxAgeMin ? live : null;
}
/** file -> liveOf its text; no file = null */
export function readLive(file, maxAgeMin = 30, now = Date.now()) {
  let t; try { t = fs.readFileSync(file, 'utf8'); } catch { return null; }   // no file yet (no chat turn on this machine): no reading, the estimate stands
  return liveOf(t, maxAgeMin, now);
}
/** model-limits S3b: THE reading the usage readers (status, the usage guard, norn calib's week) take - o.live when the caller gives one
 *  (a reading, or null = none: a test, or a caller that read it already), else this machine's file (liveFile(metaRoot(o.env))) while fresh */
export const liveNow = (o = {}, now = Date.now()) => (o.live !== undefined ? o.live : readLive(liveFile(metaRoot(o.env)), 30, now));

// one write at a time: two writes share the tmp name, and each must read what the one before it wrote (the never-step-back rule)
let q = Promise.resolve();
/** the reading -> file (tmp + rename); an on-disk reading with a newer at_utc wins, so two writers never step back in time. -> Promise<bool> */
export function writeLive(file, reading) {
  const p = q.then(async () => {
    let cur = null; try { cur = JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { /* none yet */ }
    if (Date.parse(cur?.at_utc ?? '') > Date.parse(reading.at_utc)) return false;
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const t = `${file}.${process.pid}.tmp`; await fs.promises.writeFile(t, JSON.stringify(reading)); await fs.promises.rename(t, file);
    return true;
  });
  q = p.catch(() => { /* the caller of this write gets its error from p; the next write still runs */ });
  return p;
}

// usage-onereading S1 (RM-a-129): ONE usage reading per account - the state root (every project's state dir under it shares the machine's
// budget and its Claude account). Each tick's status (status.mjs writeReading) writes it to <stateRoot>/usage-reading.json; every page reads it through
// usageReading, never a project's STATUS.md: that copy is as old as its own project's last tick (the Sappers view showed 102 % under a
// calibration the Norn tick had already replaced). A reading counted under other budget usage keys (a calibration since) reads null:
// unknown until the next tick of any project counts it again, never the old number.
export const readingFile = stateRoot => path.join(stateRoot, 'usage-reading.json');
const READING_KEYS = ['billing', 'reset', 'calib_time_utc', 'calib_pct', 'usd_per_pct', 'usage_rate_cap_pct_per_h', 'model_calib'];   // the keys the estimate reads (usage-priced: $ per 1 %)
export const readingStamp = B => JSON.stringify(READING_KEYS.map(k => B?.[k] ?? null));
/** the account's reading under budget B: { at, weekly, rate, cap, rateOK, models [{ family, label, state, reading, rated, stale (true only), calib_pct, calib_at }],
 * uncalibrated, next } | null (none, or counted under other budget usage keys). text: the file's text when the caller read it already (the dashboard's snapshot) */
export function usageReading(stateRoot, B, text) {
  let r;
  try { r = JSON.parse(text ?? fs.readFileSync(readingFile(stateRoot), 'utf8')); } catch { return null; }   // no reading yet or torn mid-write: unknown until the next tick writes one
  return r && r.v === 1 && r.stamp === readingStamp(B) ? r : null;
}
