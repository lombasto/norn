// code-heat S1 (PLAN-code-heat 1.5, 1.6): the reader of code time. timeAt adds up the hand-over lines of codetime.mjs
// (<state>/code/time/spool/<YYYYMMDD>-<HHMM>.jsonl, one line per profile) over the window, today and the 6 UTC days before it, as code
// use does: per kind what the samples were (wall, idle, busy = wall - idle, gc, program, other, own), per function its self and total
// time. A function is a kind, a file, a name and the line it started on in the content that ran. A line's times count w times (one
// run in N stands for N). A function's share is its self time over the busy time of its kind, never across kinds. timeCmd is
// `norn code time`: its first line says what the numbers are. Nothing here writes; a line of another version or a torn one is skipped
// and counted. S2 puts day files between the spool and this reader.
import fs from 'node:fs';
import path from 'node:path';
import { TIME, timeDir } from './codetime.mjs';

export const TIME_STORE = { window_days: 7, top: 20 };
export const TIME_USAGE = 'usage: norn code time [<file>] [--top N] [--json] [--project P | --state D]   (where the time goes, from <state>/code/time: the functions of '
  + 'Norn\'s own code with the most self time in the last 7 days\' sampling profiles of `norn dash`, N of them (default 20); self = the function itself was running, '
  + 'total = it was on the stack; a file: its time and its functions; exit 0, 3 no line yet)';
const FLAGS = ['project', 'state', 'top', 'json!'], DAY_MS = 86400e3;
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);

/** the spool's lines of the window (sync, commands) -> { ok: true, v, window: { days, from, to }, kinds: { <kind>: { profiles, wall_us,
 *  idle_us, busy_us, gc_us, program_us, other_us, own_us, rest_us, counted, interval_us } }, fns: [{ kind, file, name, line, self_us,
 *  total_us, share }] (most self first), files: Map<path, { self_us, total_us }>, skipped: { old_version, torn } } | { ok: false, why }.
 *  A file's total is the largest total of its functions per profile, added up: the line keeps no stack, so it is a lower bound of the
 *  time the file was on the stack. counted: every profile of the kind ran with the call counters on. */
export function timeAt({ state, now = Date.now() }) {
  const dir = path.join(timeDir(state), 'spool'), n = TIME_STORE.window_days, days = Array.from({ length: n }, (_, i) => dayOf(now - (n - 1 - i) * DAY_MS));
  const kinds = {}, fns = new Map(), files = new Map(), skipped = { old_version: 0, torn: 0 };
  let names = [];
  try { names = fs.readdirSync(dir).sort(); } catch { /* no spool: no line */ }
  for (const name of names) {
    const d = /^(\d{4})(\d{2})(\d{2})-\d{4}(?:-[^.]+)?\.jsonl$/.exec(name);
    if (!d || !days.includes(`${d[1]}-${d[2]}-${d[3]}`)) continue;
    let text = '';
    try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      let l;
      try { l = JSON.parse(raw); } catch { skipped.torn++; continue; }
      if (l?.v !== TIME.v) { skipped.old_version++; continue; }
      const w = Number(l.w) > 0 ? Number(l.w) : 1, kind = String(l.kind || '?');
      const K = (kinds[kind] ??= { profiles: 0, wall_us: 0, idle_us: 0, busy_us: 0, gc_us: 0, program_us: 0, other_us: 0, own_us: 0, rest_us: 0, counted: true, interval_us: null });
      K.profiles++; K.counted &&= l.counted === true; K.interval_us = l.interval_us ?? K.interval_us;
      for (const k of ['wall_us', 'idle_us', 'gc_us', 'program_us', 'other_us', 'own_us', 'rest_us']) K[k] += w * (Number(l[k]) || 0);
      for (const [file, x] of Object.entries(l.files || {})) {
        const F = files.get(file) || files.set(file, { self_us: 0, total_us: 0 }).get(file);
        let top = 0;
        for (const [fn, line, self, total] of x.f || []) {
          const k = `${kind}\n${file}\n${fn}\n${line}`, e = fns.get(k) || fns.set(k, { kind, file, name: fn, line, self_us: 0, total_us: 0, share: null }).get(k);
          e.self_us += w * self; e.total_us += w * total; F.self_us += w * self; top = Math.max(top, total);
        }
        F.total_us += w * top;
      }
    }
  }
  if (!Object.keys(kinds).length) return { ok: false, why: `no time line of the last ${n} days in ${dir}` + (skipped.old_version + skipped.torn ? ` (skipped: ${skipped.old_version} of another version, ${skipped.torn} torn)` : '') };
  for (const K of Object.values(kinds)) K.busy_us = K.wall_us - K.idle_us;
  for (const e of fns.values()) e.share = kinds[e.kind].busy_us > 0 ? e.self_us / kinds[e.kind].busy_us : null;
  return { ok: true, v: TIME.v, window: { days: n, from: days[0], to: days.at(-1) }, kinds, fns: [...fns.values()].sort((a, b) => b.self_us - a.self_us || b.total_us - a.total_us), files, skipped };
}

function parse(argv) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { f._.push(argv[i]); continue; }
    const s = FLAGS.find(x => '--' + x.replace(/!$/, '') === argv[i]);
    if (!s) throw new Error(`unexpected ${argv[i]}`);
    if (s.endsWith('!')) f[s.slice(0, -1)] = true;
    else { if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`); f[s] = argv[++i]; }
  }
  if (f._.length > 1) throw new Error('name one file');
  if (f.top !== undefined && !/^[1-9]\d*$/.test(f.top)) throw new Error('--top N: a whole number from 1');
  return f;
}
const sec = us => `${(us / 1e6).toFixed(1)} s`, ms = us => `${(us / 1000).toFixed(1)} ms`;
/** the first line: what the numbers are */
function headLine(t) {
  const kinds = Object.entries(t.kinds).map(([k, K]) => `${k}: ${K.profiles} profile${K.profiles === 1 ? '' : 's'}, busy ${sec(K.busy_us)} against idle ${sec(K.idle_us)} `
    + `(Norn's own code ${sec(K.own_us)}, Node's ${sec(K.other_us)}, gc ${sec(K.gc_us)}, program ${sec(K.program_us)}), measured ${K.counted ? 'while the call counters are on' : 'with the call counters off'}, `
    + `one sample every ${K.interval_us / 1000} ms asked${K.rest_us ? `, ${ms(K.rest_us)} on no line (past a profile's bounds)` : ''}`);
  const sk = t.skipped.old_version + t.skipped.torn ? `; skipped: ${t.skipped.old_version} of another version, ${t.skipped.torn} torn` : '';
  return `code time on this computer, the last ${t.window.days} days (${t.window.from} to ${t.window.to}), CPU time by V8's sampling profiler: ${kinds.join('; ')}${sk}`;
}
const row = e => `  ${`${ms(e.self_us)} self`.padStart(18)}  ${`${ms(e.total_us)} total`.padStart(19)}  ${(e.share === null ? '- of busy' : `${(100 * e.share).toFixed(1)} % of busy`).padStart(15)}  ${e.file}:${e.line} ${e.name}`;

/** `norn code time [<file>] [--top N] [--json]`: o: { out, err, where(flags) -> { project, state }, now } -> exit code */
export function timeCmd(argv, { out, err, where, now = Date.now() }) {
  let f, w;
  try { f = parse(argv); w = where(f); } catch (e) { err('error: ' + e.message); err(TIME_USAGE); return 2; }
  const t = timeAt({ state: w.state, now });
  if (!t.ok) { err(`code time: n/a: ${t.why}`); return 3; }
  const file = f._[0]?.replace(/\\/g, '/'), top = (file ? t.fns.filter(e => e.file === file) : t.fns).slice(0, Number(f.top ?? TIME_STORE.top));
  if (f.json) { out(JSON.stringify(file ? { file, time: t.files.get(file) ?? null, fns: top } : { ...t, fns: top, files: Object.fromEntries(t.files) })); return 0; }
  out(headLine(t));
  if (file) { const x = t.files.get(file); out(x ? `${file}: self ${ms(x.self_us)}, on the stack ${ms(x.total_us)} or more, in ${t.fns.filter(e => e.file === file).length} functions` : `${file}: no time measured in the last ${t.window.days} days`); }
  for (const e of top) out(row(e));
  return 0;
}
