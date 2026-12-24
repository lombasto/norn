// code-heat S2 (PLAN-code-heat 1.5, 1.6; the contract is docs/code-time.md): the store of code time. foldTime turns the hand-over
// lines of codetime.mjs (<state>/code/time/spool/<YYYYMMDD>-<HHMM>.jsonl, one line per profile) into one file per UTC day
// (days/<YYYY-MM-DD>.json, each listing the slots it holds) and meta.json (since, as_of, the days whose line times were dropped). The
// steps are the use store's (codeusestore.mjs), on files of its own: slots ended for the 60 s grace, claimed by a rename, one lock per
// state for the whole fold (two folds of different slots would still read and overwrite the same day), atomic writes, the claims
// removed last (a crash before that leaves claims the day files already list: they are removed, not folded again). A line of another
// version or a torn one is skipped and counted; nothing is migrated. Below file level a time belongs to one content: a line whose
// file is no longer that content on disk keeps the file's totals only. Kept 30 days, under 20 MB (the line maps of the oldest days go
// first). The readers never fold and never write: timeAt (sync, commands) and timeFile (fs.promises only, a request path) read the
// 7-day window. A function is a kind, a file, a name and the line it starts on; its share is its self time over the busy time of its
// kind (busy = wall - idle), never across kinds. timeCmd is `norn code time`: its first line says what the numbers are;
// its verb run is a profiler session (codetimerun.mjs), and sessionsAt lists the sessions.
// S8: its verb add hands a profile of another source over (codetimeadd.mjs). A line of a source other than node is summed under the kind
// `<kind>:<source>` (`:samples` after it when the line has no rate: its _us fields hold samples), so its shares are over its own busy
// time and never mix with node's; its frames that the graph could not place in a file are summed in the day's `unplaced`.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TIME, timeDir } from './codetime.mjs';
import { USE } from './codeuse.mjs';
import { homeWindow, homeWindowA, homesText } from './codeusestore.mjs';
import { atomicWrite } from './atomic.mjs';
import { readJsonS, readdirS } from './fsnap.mjs';
import { withLock } from './records.mjs';
import { projectHome } from './monorepo.mjs';
import { runCmd, sessionsDir, RUN_USAGE } from './codetimerun.mjs';
import { addCmd, ADD_USAGE } from './codetimeadd.mjs';

export const TIME_STORE = { v: 1, keep_days: 30, window_days: 7, max_bytes: 20 * 1024 * 1024, top: 20 };
export const TIME_USAGE = 'usage: norn code time [<file>] [--top N] [--json] [--project P | --state D] [--repo DIR]   (where the time goes, from <state>/code/time: the functions of '
  + 'the project\'s code with the most self time in the last 7 days\' sampling profiles (Norn\'s timed processes, and the profiles fed by add), N of them (default 20); self = the function itself was running, '
  + 'total = it was on the stack; a file: its time and its functions; exit 0, 3 nothing folded yet; docs/code-time.md)\n'
  + 'usage: norn code time fold [--json] [--project P | --state D] [--repo DIR]   (fold the spool\'s ended slots into the day files now; the tick does it at most every 15 minutes)\n'
  + ADD_USAGE + '\n' + RUN_USAGE;
const FLAGS = ['project', 'state', 'repo', 'top', 'json!'], DAY_MS = 86400e3, CLAIM_STALE_MS = 10 * 60e3;
const SUMS = ['wall_us', 'idle_us', 'gc_us', 'program_us', 'other_us', 'own_us', 'rest_us', 'unplaced_us'];
/** the kind a line is summed under: node's kinds as they are; another source's `<kind>:<source>`, `:samples` when its line holds samples */
const kindOf = line => { const k = String(line.kind || '?'); return !line.src || line.src === 'node' ? k : `${k}:${line.src}${line.unit === 'samples' ? ':samples' : ''}`; };
/** one run in how many of a kind is timed (codetime.mjs TIME). Over 1, its sums are the timed runs' times that many: an estimate of all
 *  runs, which the readers say and mark ~. A fed source's profile stands for itself */
const everyOf = kind => TIME.kinds[kind]?.every ?? 1;
/** the UTC day n days before now, 'YYYY-MM-DD' */
const daysBack = (now, n) => new Date(now - n * DAY_MS).toISOString().slice(0, 10);
/** the store's folders and files (sync.mjs's loop primes days/ before closedDays lists it) */
export const dirs = state => { const d = timeDir(state); return { d, spool: path.join(d, 'spool'), claim: path.join(d, 'claim'), days: path.join(d, 'days'), meta: path.join(d, 'meta.json'), lock: path.join(d, 'fold.lock') }; };
/** a spool file's name -> { id, day, end } | null (UTC; end = the slot's end, USE.slot_min after its start: the use spool's naming) */
function slotOf(name) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(?:-[^.]+)?\.jsonl$/.exec(name);
  if (!m) return null;
  return { id: name.slice(0, -'.jsonl'.length), day: `${m[1]}-${m[2]}-${m[3]}`, end: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + USE.slot_min * 60000 };
}
/** a claim (<spool name>.<ms>.claim) left by a fold dead for 10 minutes -> its slot's spool name | null (a live fold's claim, or no claim) */
const staleClaim = (name, now) => { const m = /^(.+\.jsonl)\.(\d+)\.claim$/.exec(name); return m && now - Number(m[2]) > CLAIM_STALE_MS && slotOf(m[1]) ? m[1] : null; };
const ls = d => readdirS(d).map(e => e.name);   // [] when the folder is not there yet
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.json$/;
/** the window's UTC days, oldest first: today and the 6 before it */
const windowDays = now => Array.from({ length: TIME_STORE.window_days }, (_, i) => daysBack(now, TIME_STORE.window_days - 1 - i));
/** RM-a-93 S1: the window's closed days that have a day file -> their paths under the state, 'code/time/days/<d>.json', oldest first.
 * Today's is left out: every fold rewrites it. sync.mjs publishes these on the home branch; read through fsnap (the dashboard's loop) */
export function closedDays(state, now) {
  const { days } = dirs(state), have = new Set(readdirS(days).map(e => e.name)), rel = path.relative(state, days).split(path.sep).join('/');
  return windowDays(now).slice(0, -1).filter(d => have.has(d + '.json')).map(d => `${rel}/${d}.json`);
}
/** a file's text as the profiler hashes the executed source (codetime.mjs: utf-8, BOM dropped, len in UTF-16 units) */
const contentOf = text => { text = text.replace(/^\uFEFF/, ''); return { len: text.length, sha: crypto.createHash('sha1').update(text, 'utf8').digest('hex') }; };
const newKind = () => ({ profiles: 0, wall_us: 0, idle_us: 0, gc_us: 0, program_us: 0, other_us: 0, own_us: 0, rest_us: 0, unplaced_us: 0, counted: true, interval_us: null, unit: 'us' });
const newSkipped = () => ({ old_version: 0, torn: 0, stale_content: 0 });
const newFile = () => ({ self_us: 0, total_us: 0, estimated: false });
/** add E, a day's entry of a file under a kind in us, to the file's time T (newFile) */
function addFile(T, E, kind) { T.self_us += E.self_us; T.total_us += E.total_us; T.estimated ||= everyOf(kind) > 1; }
/** a day file of this version whose kinds carry every sum: a day folded before S8 has no unplaced_us, so it is read as another version */
const current = D => D?.v === TIME_STORE.v && Object.values(D.kinds || {}).every(K => SUMS.every(k => Number.isFinite(K[k])));
/** add a function's times at its line: two names on one line (a dense line) share the entry as "a, b" */
function addFn(F, at, names, self, total) {
  const e = (F[at] ??= [names, 0, 0]), have = e[0].split(', ');
  for (const n of names.split(', ')) if (!have.includes(n)) { have.push(n); e[0] = have.join(', '); }
  e[1] += self; e[2] += total;
}

/** the slots a fold would take now: in the spool and ended more than the grace ago, or claimed by a fold dead for 10 minutes -> count */
export function timeFoldable(state, now = Date.now()) {
  const o = dirs(state);
  return ls(o.spool).filter(n => { const s = slotOf(n); return s && s.end + USE.grace_ms < now; }).length
    + ls(o.claim).filter(n => staleClaim(n, now)).length;
}

/** fold every foldable slot into the day files and meta.json, under the state's fold lock; repo: the home project's root, where each
 *  file's content is read (none: every line keeps file totals only) -> { ok, slots, profiles, skipped: { old_version, torn,
 *  stale_content }, days_dropped, lines_dropped: [days], as_of } */
export function foldTime({ state, repo, now = Date.now() }) {
  const o = dirs(state);
  fs.mkdirSync(o.d, { recursive: true });
  return withLock(o.lock, () => foldLocked(o, { repo, now }), { staleMs: CLAIM_STALE_MS, timeoutMs: CLAIM_STALE_MS });
}

function foldLocked(o, { repo, now }) {
  fs.mkdirSync(o.claim, { recursive: true }); fs.mkdirSync(o.days, { recursive: true });
  const held = [];   // [{ file (the claim), slot }]
  const claim = (from, name) => { const s = slotOf(name), to = path.join(o.claim, `${name}.${now}.claim`); try { fs.renameSync(from, to); held.push({ file: to, slot: s }); } catch { /* another took it */ } };
  for (const n of ls(o.claim)) { const sp = staleClaim(n, now); if (sp) claim(path.join(o.claim, n), sp); }
  for (const n of ls(o.spool)) { const s = slotOf(n); if (s && s.end + USE.grace_ms < now) claim(path.join(o.spool, n), n); }
  const meta = readJsonS(o.meta) || { v: TIME_STORE.v, since: null, as_of: null, lines_dropped: [] };
  const skipped = newSkipped(), days = new Map(), asIso = new Date(now).toISOString();
  // a day of this version folded before S8 (not current) starts over: the day files are a cache, never read in an old form
  const day = k => { if (!days.has(k)) { const D = readJsonS(path.join(o.days, k + '.json')); days.set(k, D && (D.v !== TIME_STORE.v || current(D)) ? D : { v: TIME_STORE.v, day: k, slots: [], kinds: {}, files: {}, skipped: newSkipped() }); } return days.get(k); };
  const disk = new Map();   // path -> its content now (null: gone or no repo), read once per fold
  const onDisk = p => { if (!disk.has(p)) { let c = null; try { if (repo) c = contentOf(fs.readFileSync(path.join(repo, p), 'utf8')); } catch { /* gone or unreadable: its lines keep file totals only */ } disk.set(p, c); } return disk.get(p); };
  let slots = 0, profiles = 0;

  function addLine(line, D) {
    const w = Number(line.w) > 0 ? Number(line.w) : 1, kind = kindOf(line), K = (D.kinds[kind] ??= newKind()), F = (D.files[kind] ??= {});
    K.profiles++; profiles++; K.counted &&= line.counted === true; K.interval_us = line.interval_us ?? K.interval_us; K.unit = line.unit === 'samples' ? 'samples' : 'us';
    for (const k of SUMS) K[k] += w * (Number(line[k]) || 0);
    if (line.unplaced?.length) { const U = ((D.unplaced ??= {})[kind] ??= {}); for (const [name, self, total] of line.unplaced) { const e = (U[name] ??= [0, 0]); e[0] += w * (Number(self) || 0); e[1] += w * (Number(total) || 0); } }
    for (const [p, x] of Object.entries(line.files || {})) {
      const E = (F[p] ??= { self_us: 0, total_us: 0, c: {} }), f = x.f || [];
      E.self_us += w * f.reduce((s, r) => s + (Number(r[2]) || 0), 0);
      E.total_us += w * f.reduce((s, r) => Math.max(s, Number(r[3]) || 0), 0);   // the line keeps no stack: its largest function's total, a lower bound
      if (!(f.length || x.l?.length)) continue;
      const c = onDisk(p);
      if (!c || x.len !== c.len || x.sha !== c.sha) { skipped.stale_content++; D.skipped.stale_content++; continue; }   // another content: file totals only
      const C = (E.c[c.sha] ??= { f: {}, l: {} });
      for (const [name, at, self, total] of f) addFn(C.f, at, String(name), w * (Number(self) || 0), w * (Number(total) || 0));
      if (!D.lines_dropped) for (const [at, us] of x.l || []) C.l[at] = (C.l[at] || 0) + w * (Number(us) || 0);
    }
  }

  for (const h of held) {
    const D = day(h.slot.day);
    if (D.v === TIME_STORE.v && D.slots.includes(h.slot.id)) continue;   // a crash after the day was written: its claim is only removed
    let text;
    try { text = fs.readFileSync(h.file, 'utf8'); } catch { continue; /* the claim is gone (removed by hand): nothing to fold */ }
    slots++;
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      let line;
      try { line = JSON.parse(raw); } catch { skipped.torn++; if (D.v === TIME_STORE.v) D.skipped.torn++; continue; }
      // a line of another version, or any line of a day file of another version (neither read nor written): skipped and counted
      if (line?.v !== TIME.v || D.v !== TIME_STORE.v) { skipped.old_version++; if (D.v === TIME_STORE.v) D.skipped.old_version++; continue; }
      addLine(line, D);
    }
    if (D.v === TIME_STORE.v) D.slots.push(h.slot.id);
  }

  // keeping: 30 days by name, then the size cap (the line maps of the oldest days first)
  const keepFrom = daysBack(now, TIME_STORE.keep_days - 1);
  for (const [k, D] of days) if (D.v === TIME_STORE.v && k >= keepFrom) atomicWrite(path.join(o.days, k + '.json'), JSON.stringify(D));
  let days_dropped = 0;
  for (const n of ls(o.days)) if (DAY_FILE.test(n) && n.slice(0, 10) < keepFrom) { fs.rmSync(path.join(o.days, n), { force: true }); days_dropped++; }
  const sized = () => ls(o.days).filter(n => DAY_FILE.test(n)).sort().map(n => ({ n, size: fs.statSync(path.join(o.days, n)).size }));
  let all = sized(), total = all.reduce((s, x) => s + x.size, 0);
  meta.lines_dropped = (meta.lines_dropped || []).filter(k => k >= keepFrom);
  for (const x of all) {
    if (total <= TIME_STORE.max_bytes) break;
    const f = path.join(o.days, x.n), D = readJsonS(f);
    if (!D || D.v !== TIME_STORE.v || D.lines_dropped) continue;
    for (const F of Object.values(D.files)) for (const E of Object.values(F)) for (const C of Object.values(E.c)) C.l = {};
    D.lines_dropped = true; atomicWrite(f, JSON.stringify(D));
    total += fs.statSync(f).size - x.size;
    meta.lines_dropped = [...new Set([...meta.lines_dropped, D.day])].sort();
  }
  all = sized();
  meta.since = all.length ? all[0].n.slice(0, 10) : meta.since;
  meta.as_of = asIso;
  atomicWrite(o.meta, JSON.stringify(meta));
  for (const h of held) fs.rmSync(h.file, { force: true });   // last: a crash before this leaves claims the day files already list
  return { ok: true, slots, profiles, skipped, days_dropped, lines_dropped: meta.lines_dropped, as_of: asIso };
}

// ---- the readers: never fold, never write ----

const daysOf = r => dirs(r).days;
/** the window's day files (texts) -> { days: [current day objects], old: count of another version (a day folded before S8 among them) } */
function windowOf(texts) {
  const out = { days: [], old: 0 };
  for (const t of texts) { if (t == null) continue; let D; try { D = JSON.parse(t); } catch { continue; /* a torn day file is read as no day */ } if (current(D)) out.days.push(D); else out.old++; }
  return out;
}
const noStore = o => `no code time store: nothing folded yet in ${o.d} (norn code time fold)`;

/** the store as `norn code time` reads it (sync) -> { ok: true, v, window: { days, from, to }, since, as_of, lines_dropped: [days],
 *  kinds: { <kind>: { profiles, wall_us, idle_us, busy_us, gc_us, program_us, other_us, own_us, rest_us, counted, interval_us, every
 *  (everyOf) } }, fns: [{ kind, file, name, line, self_us, total_us, share }] (most self first), files: Map<path, { self_us, total_us,
 *  estimated (a kind of it has every over 1) }>,
 *  skipped: { old_version, torn, stale_content }, homes: { <id>: { to } } (RM-a-93 S2: the other homes whose copied days are joined) } |
 *  { ok: false, why }. A function's times add up over the contents that ran, and over the computers. */
export function timeAt({ state, now = Date.now() }) {
  const o = dirs(state), meta = readJsonS(o.meta), wd = windowDays(now);
  return meta?.v === TIME_STORE.v ? sumOf(o, meta, wd, homeWindow(state, daysOf, wd)) : notOk(o, meta);
}
/** timeAt for a request path (the Code page's Heat): fs.promises only, the top TIME_STORE.top functions -> as timeAt, its fns cut to those */
export async function timeTop({ state, now = Date.now() }) {
  const o = dirs(state), read = f => fs.promises.readFile(f, 'utf8').catch(() => null), wd = windowDays(now);
  let meta = null; try { meta = JSON.parse(await read(o.meta)); } catch { /* none or torn: no store */ }
  if (meta?.v !== TIME_STORE.v) return notOk(o, meta);
  const t = sumOf(o, meta, wd, await homeWindowA(state, daysOf, wd));
  return t.ok ? { ...t, fns: t.fns.slice(0, TIME_STORE.top) } : t;
}
const notOk = (o, meta) => ({ ok: false, why: !meta ? noStore(o) : `the code time store is version ${meta.v}, this Norn reads ${TIME_STORE.v}` });
/** the window's day texts of every computer (homeWindow's answer; null: no day file) summed -> timeAt's answer */
function sumOf(o, meta, wd, { texts, homes }) {
  const w = windowOf(texts), kinds = {}, fns = new Map(), files = new Map(), unplaced = new Map(), skipped = newSkipped();
  skipped.old_version += w.old;
  for (const D of w.days) {
    for (const k of Object.keys(skipped)) skipped[k] += D.skipped?.[k] || 0;
    for (const [kind, X] of Object.entries(D.kinds)) {
      const K = (kinds[kind] ??= { ...newKind(), busy_us: 0 });
      K.profiles += X.profiles; K.counted &&= X.counted; K.interval_us = X.interval_us ?? K.interval_us; K.unit = X.unit ?? K.unit;
      for (const k of SUMS) K[k] += X[k];
    }
    for (const [kind, U] of Object.entries(D.unplaced || {})) for (const [name, [self, total]] of Object.entries(U)) {
      const k = `${kind}\n${name}`, e = unplaced.get(k) || unplaced.set(k, { kind, name, self_us: 0, total_us: 0, share: null }).get(k);
      e.self_us += self; e.total_us += total;
    }
    for (const [kind, F] of Object.entries(D.files)) for (const [file, E] of Object.entries(F)) {
      if (D.kinds[kind]?.unit !== 'samples') addFile(files.get(file) || files.set(file, newFile()).get(file), E, kind);   // samples are no time
      for (const C of Object.values(E.c)) for (const [line, [names, self, total]] of Object.entries(C.f)) {
        const k = `${kind}\n${file}\n${names}\n${line}`, e = fns.get(k) || fns.set(k, { kind, file, name: names, line: Number(line), self_us: 0, total_us: 0, share: null }).get(k);
        e.self_us += self; e.total_us += total;
      }
    }
  }
  if (!Object.keys(kinds).length) return { ok: false, why: `no profile in the last ${TIME_STORE.window_days} days (${wd[0]} to ${wd.at(-1)}) in ${o.days}` };
  for (const [k, K] of Object.entries(kinds)) { K.busy_us = K.wall_us - K.idle_us; K.every = everyOf(k); }
  for (const e of [...fns.values(), ...unplaced.values()]) e.share = kinds[e.kind]?.busy_us > 0 ? e.self_us / kinds[e.kind].busy_us : null;
  const most = (a, b) => b.self_us - a.self_us || b.total_us - a.total_us;
  return { ok: true, v: TIME_STORE.v, window: { days: TIME_STORE.window_days, from: wd[0], to: wd.at(-1) }, homes, since: meta.since, as_of: meta.as_of, lines_dropped: meta.lines_dropped || [], kinds,
    fns: [...fns.values()].sort(most), files, unplaced: [...unplaced.values()].sort(most), skipped };
}

/** one file's time as the drawer reads it (a request path: fs.promises only) -> { measured: false, why } | { measured: true, kinds (the
 *  us kinds whose profiles hold the file), self_us, total_us, estimated (one of them has everyOf over 1), samples ({ kind: the file's self
 *  samples } of the kinds in samples, kept out of every time field: a count is no microseconds), stale (the file on disk is no content
 *  measured: totals only), fns: [[name, line, end_line (null: no graph is read here), self_us, total_us]] (most self first), lines:
 *  [[line, self_us]] (most first) } */
export async function timeFile({ state, repo, file, now = Date.now() }) {
  const o = dirs(state), read = f => fs.promises.readFile(f, 'utf8').catch(() => null);
  let meta = null; try { meta = JSON.parse(await read(o.meta)); } catch { /* none or torn: no store */ }
  if (!meta || meta.v !== TIME_STORE.v) return { measured: false, why: noStore(o) };
  const w = windowOf((await homeWindowA(state, daysOf, windowDays(now))).texts), kinds = [], samples = {}, mine = newFile(), fns = {}, lines = {};
  const text = repo ? await read(path.join(repo, file)) : null, sha = text == null ? null : contentOf(text).sha;
  let seen = false;
  for (const D of w.days) for (const [kind, F] of Object.entries(D.files)) {
    const E = F[file];
    if (!E) continue;
    if (D.kinds[kind]?.unit === 'samples') { samples[kind] = (samples[kind] || 0) + E.self_us; continue; }   // as sumOf's files: samples are no time
    if (!kinds.includes(kind)) kinds.push(kind);
    addFile(mine, E, kind);
    const C = sha && E.c[sha];
    if (!C) continue;
    seen = true;
    for (const [at, [names, self, total]] of Object.entries(C.f)) addFn(fns, at, names, self, total);
    for (const [at, us] of Object.entries(C.l)) lines[at] = (lines[at] || 0) + us;
  }
  if (!kinds.length && !Object.keys(samples).length) return { measured: false, why: `no profile of the last ${TIME_STORE.window_days} days holds ${file}` };
  if (!seen && kinds.length) return { measured: true, kinds, ...mine, samples, stale: true, fns: [], lines: [] };
  return { measured: true, kinds, ...mine, samples, stale: false,
    fns: Object.entries(fns).map(([at, [name, self, total]]) => [name, Number(at), null, self, total]).sort((a, b) => b[3] - a[3] || a[1] - b[1]),
    lines: Object.entries(lines).map(([at, us]) => [Number(at), us]).sort((a, b) => b[1] - a[1] || a[0] - b[0]) };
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
const sec = us => `${(us / 1e6).toFixed(1)} s`, ms = us => `${(us / 1000).toFixed(1)} ms`, about = (us, estimated) => `${estimated ? '~' : ''}${ms(us)}`;
/** the first line: what the numbers are */
function headLine(t) {
  const kinds = Object.entries(t.kinds).map(([k, K]) => {
    const n = `${K.profiles} profile${K.profiles === 1 ? '' : 's'}`, head = `${k}: ${n}`, rest = K.rest_us ? `, ${K.unit === 'samples' ? `${K.rest_us} samples` : ms(K.rest_us)} on no line (past a profile's bounds)` : '';
    const placed = K.unplaced_us ? `, not placed in a file ${K.unit === 'samples' ? `${K.unplaced_us} samples` : sec(K.unplaced_us)}` : '';
    if (K.unit === 'samples') return `${head}, busy ${K.busy_us} samples (no sampling rate given: shares only): the repo's code ${K.own_us}, other ${K.other_us}${placed}${rest}`;
    if (k.includes(':')) return `${head}, busy ${sec(K.busy_us)} (the repo's code ${sec(K.own_us)}, other ${sec(K.other_us)}${placed}), fed by norn code time add, one sample every ${K.interval_us / 1000} ms${rest}`;
    const busy = `${sec(K.busy_us)} against idle ${sec(K.idle_us)} (Norn's own code ${sec(K.own_us)}, Node's ${sec(K.other_us)}, gc ${sec(K.gc_us)}, program ${sec(K.program_us)})`;
    return (K.every > 1 ? `${k}: busy about ${busy} in all runs, estimated from ${n} (one run in ${K.every}) taken` : `${head}, busy ${busy}, measured`)
      + ` ${K.counted ? 'while the call counters are on' : 'with the call counters off'}, one sample every ${K.interval_us / 1000} ms asked${rest}`;
  });
  const s = t.skipped, sk = s.old_version + s.torn + s.stale_content ? `; skipped: ${s.old_version} of another version, ${s.torn} torn, ${s.stale_content} of another content (file totals only)` : '';
  const dropped = t.lines_dropped.length ? `; line times dropped for size: ${t.lines_dropped.join(', ')}` : '';
  return `code time on ${homesText(t.homes)}, the last ${t.window.days} days (${t.window.from} to ${t.window.to}), CPU time by sampling profilers: ${kinds.join('; ')}${sk}${dropped}; since ${t.since}, as of ${t.as_of}`;
}
/** a function's row, K its kind: one in samples (no rate) reads samples, never ms. at: `file:line name`, or an unplaced name; its kind after it: a function has a row in each kind that runs it */
const row = (e, K, at = `${e.file}:${e.line} ${e.name}`) => { const v = n => (K.unit === 'samples' ? `${Math.round(n)} samples` : about(n, K.every > 1));
  return `  ${`${v(e.self_us)} self`.padStart(18)}  ${`${v(e.total_us)} total`.padStart(19)}  ${(e.share === null ? '- of busy' : `${(100 * e.share).toFixed(1)} % of busy`).padStart(15)}  ${at} (${e.kind})`; };

/** `norn code time fold [--json]`: the fold now, over the project's repo (--repo, else the project's home, else the working folder) */
function foldCmd(f, w, { out, err, now }) {
  const repo = f.repo || (w.project?.root ? projectHome(w.project) : process.cwd());
  let r;
  try { r = foldTime({ state: w.state, repo, now }); } catch (e) { err(`error: code time fold: ${e.message}`); return 2; }
  if (f.json) { out(JSON.stringify(r)); return 0; }
  out(`code time fold: ${r.slots} slots, ${r.profiles} profiles; skipped ${r.skipped.old_version} of another version, ${r.skipped.torn} torn, ${r.skipped.stale_content} of another content; `
    + `${r.days_dropped} days dropped${r.lines_dropped.length ? `; line times dropped for size: ${r.lines_dropped.join(', ')}` : ''}; as of ${r.as_of}`);
  return 0;
}

/** the profiler sessions a person started (codetimerun.mjs), newest first -> [{ file, at, cmd, seconds, busy_us, top: the top function }] */
export function sessionsAt(state) {
  const dir = sessionsDir(state);
  return ls(dir).filter(n => n.endsWith('.top.json')).sort().reverse().map(n => ({ n, t: readJsonS(path.join(dir, n)) })).filter(x => x.t)
    .map(({ n, t }) => ({ file: path.join(dir, n.slice(0, -'.top.json'.length) + '.cpuprofile'), at: t.at, cmd: t.cmd, seconds: t.seconds, busy_us: t.busy_us, top: t.fns[0] ?? null }));
}

/** `norn code time [<file>] | fold | add | run`: o: { out, err, where(flags) -> { project, state }, now } -> exit code */
export function timeCmd(argv, { out, err, where, now = Date.now() }) {
  if (argv[0] === 'run') return runCmd(argv.slice(1), { out, err, where, now });
  if (argv[0] === 'add') return addCmd(argv.slice(1), { out, err, where, now });
  let f, w;
  try { f = parse(argv); w = where(f); } catch (e) { err('error: ' + e.message); err(TIME_USAGE); return 2; }
  if (f._[0] === 'fold') return foldCmd(f, w, { out, err, now });
  const t = timeAt({ state: w.state, now });
  if (!t.ok) { err(`code time: n/a: ${t.why}`); return 3; }
  const file = f._[0]?.replace(/\\/g, '/'), top = (file ? t.fns.filter(e => e.file === file) : t.fns).slice(0, Number(f.top ?? TIME_STORE.top));
  const n = Number(f.top ?? TIME_STORE.top), unplaced = t.unplaced.slice(0, n);
  if (f.json) { out(JSON.stringify(file ? { file, time: t.files.get(file) ?? null, fns: top } : { ...t, fns: top, unplaced, files: Object.fromEntries(t.files) })); return 0; }
  out(headLine(t));
  if (file) { const x = t.files.get(file); out(x ? `${file}: self ${about(x.self_us, x.estimated)}, on the stack ${about(x.total_us, x.estimated)} or more, in ${t.fns.filter(e => e.file === file).length} functions` : `${file}: no time measured in the last ${t.window.days} days`); }
  for (const e of top) out(row(e, t.kinds[e.kind]));
  if (file || !unplaced.length) return 0;
  out(`not placed in a file (the code graph has no single definition of the name): ${t.unplaced.length} functions`);
  for (const e of unplaced) out(row(e, t.kinds[e.kind], e.name));
  return 0;
}
