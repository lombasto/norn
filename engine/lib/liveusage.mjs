// model-limits S3a: the weekly percentage Claude Code itself reports. Its stream-json carries a `rate_limit_event` (the real one:
// tests/fixtures/chat/claude-stream.jsonl:10) that the dashboard chat already receives; this module turns it into the live reading
// the dashboard's usage() reads (o.liveUsage, trusted while under 30 minutes old). Owner's rule (Q-a-121): Claude Code's own data
// only - no network call, no extra process, no statusline. Pure but for writeLive's one file write.
import fs from 'node:fs';
import path from 'node:path';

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

/** file -> the reading if it is a number under maxAgeMin old (the freshness rule of the dashboard's usage()), else null */
export function readLive(file, maxAgeMin = 30, now = Date.now()) {
  let live = null; try { live = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  const at = Date.parse(live?.at_utc ?? '');
  return live && typeof live.seven_day_pct === 'number' && Number.isFinite(at) && Math.max(0, now - at) / 60000 < maxAgeMin ? live : null;
}

/** the reading -> file (tmp + rename); an on-disk reading with a newer at_utc wins, so two writers never step back in time */
export function writeLive(file, reading) {
  let cur = null; try { cur = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  if (Date.parse(cur?.at_utc ?? '') > Date.parse(reading.at_utc)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const t = `${file}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(reading)); fs.renameSync(t, file);
  return true;
}
