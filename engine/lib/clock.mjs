// This PC's clock, for the engine's words. The records keep UTC, and words that quote a record's time say so ("07:58Z"). A day or a time without that mark
// is read as the reader's own, so it has to be theirs: at 18:00 in UTC-6 the UTC day is already tomorrow, and a lane due at 01:58 was "archived today". A
// dashboard page formats in the browser (dash/cells.mjs fmtTime, fmtDate). No imports here: any module may take it. t: ms, a Date or an ISO text
// n: days on by the calendar (the day of a clock change has 23 or 25 hours, so no sum of milliseconds finds the next midnight)
export const localMidnight = (t = Date.now(), n = 0) => new Date(t).setHours(24 * n, 0, 0, 0);
export const localDay = t => new Date(t).toLocaleDateString('en-CA');   // 2026-12-23
export const dayWord = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });   // 23 Dec
export const localTime = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });   // 19:41
