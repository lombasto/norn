// Usage-limit exits for chat and the supervisor. Match the executor's patterns in order; the launch gate consumes the recorded verdict.
import { matchExcerpt } from '../authguard.mjs';
import { loadCatalogue, modelInfo } from '../models.mjs';

/** the catalogue family a limit line names ("your Fable limit" -> 'fable'); null = account-wide ("usage", "weekly", none). The catalogue is the list. */
export function limitModelOf(line) {
  const w = /\byour\s+(.+?)\s+limit\b/i.exec(String(line ?? ''))?.[1];
  return (w && modelInfo(loadCatalogue(), w.toLowerCase()).family) || null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** { reset: ISO | null, line, model } when `text` (a log tail) carries a usage-limit signature of `pats`, else null. */
export function classifyLimit(text, pats, now = new Date()) {
  if (!text || !pats?.match?.length) return null;
  text = String(text);
  const hit = pats.match.map(p => text.match(new RegExp(p, 'i'))).find(Boolean);
  if (!hit) return null;
  let reset = null;
  for (const p of pats.reset || []) {
    const g = text.match(new RegExp(p, 'i'))?.groups;
    if (g?.epoch) { reset = new Date(Number(g.epoch) * 1000).toISOString(); break; }
    const c = g?.clock?.match(/(\d{1,2})(?::(\d\d))?\s*([ap])m/i);
    if (c) {   // a clock time is the machine's local time: the next one from now
      const t = new Date(now);
      const mon = g.mon && MONTHS.indexOf(g.mon.slice(0, 3).toLowerCase());
      // META-LIMIT-GATE: a date when given (RUN-562 "Nov 15th, 2026 5:01 PM" is not tonight); no year = the next such date
      if (mon >= 0 && g.day) t.setFullYear(g.year ? Number(g.year) : t.getFullYear(), mon, Number(g.day));
      t.setHours((Number(c[1]) % 12) + (c[3].toLowerCase() === 'p' ? 12 : 0), Number(c[2] || 0), 0, 0);
      if (t <= now && !(mon >= 0 && g.day)) t.setDate(t.getDate() + 1);
      else if (t <= now && !g.year && now - t > 86400000) t.setFullYear(t.getFullYear() + 1);
      reset = t.toISOString(); break;
    }
  }
  const line = matchExcerpt(text, hit);   // META-AUTH-VENDOR: the matched text, not the line start
  return { reset, line, model: limitModelOf(line) };   // model-limits S1: "your Fable limit" closes Fable only (limitgate.mjs)
}
