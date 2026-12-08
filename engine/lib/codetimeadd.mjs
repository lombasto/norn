// code-heat S8 (PLAN-code-heat 5): time for a project that is not Norn. `norn code time add <file> --source <name>` hands one profile
// of the project's own over as one time line of that source, as `norn code use add` hands an LCOV file over (codeusecli.mjs): its own
// spool file in <state>/code/time/spool, written whole, folded by the next fold (codetimestore.mjs foldTime). The format is told by
// the content, never by the file's name:
// - a V8 profile (JSON with nodes, samples, timeDeltas: `node --cpu-prof`, a session's .cpuprofile): compactProfile (codetime.mjs)
//   with the repo's root, so its numbers are the dashboard's own definitions.
// - collapsed stacks (one stack a line, frames joined by `;`, the sample count at the end). py-spy's raw output (`--format raw`)
//   writes a frame as `name (<path>:<line>)`, the line the frame stood on (run here: py-spy 0.4.4, Python 3.13, Windows 11, NOTES-S8),
//   and an empty stack as ` 1`; inferno's folded output (perf, cargo flamegraph) has symbol names only. --hz N is the sampler's
//   rate: each sample is worth 1e6 / N us. Without it the line says unit 'samples' and every _us field holds samples: the reader
//   gives shares, never milliseconds.
// A frame without a file is placed in a file only when the code graph (codegraph.mjs symbols) has exactly one definition of its name
// (a Rust path's last segment, its generic arguments dropped); else its time is kept under `unplaced` with its name. No guess.
// A browser profile (RM-a-95 S1) names its scripts by URLs: one of http://127.0.0.1, localhost or [::1] is the repo file the dashboard
// serves for its path (dashserved.mjs servedFile); another host's adds to other.
// Kept: paths under the repo, function names, lines, times. A frame whose path is not a file under the repo adds to other.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TIME, timeDir, compactProfile, parseProfile } from './codetime.mjs';
import { slotFile } from './codeuse.mjs';
import { atomicWrite } from './policy.mjs';
import { graphAt, symbols } from './codegraph.mjs';
import { projectHome } from './monorepo.mjs';
import { servedFile } from './dashserved.mjs';

export const ADD_USAGE = 'usage: norn code time add <file> --source <name> [--hz N] [--json] [--project P | --state D] [--repo DIR]   (one profile of the source <name> '
  + '(a-z 0-9 space _ -, not node): a V8 profile (node --cpu-prof) or collapsed stacks (py-spy --format raw, inferno folded); --hz N the sampler\'s rate for stacks '
  + '(py-spy: 100), without it shares only; shows after the next fold; exit 2 refused, nothing written; docs/code-time.md)';
const FLAGS = ['project', 'state', 'repo', 'source', 'hz', 'json!'];
const SOURCE_RE = /^[a-z0-9][a-z0-9 _-]{0,39}$/, MAX_BYTES = 64 * 1024 * 1024;
const FILE_FRAME = /^(.+) \((.+):(\d+)\)$/, STACK = /^(.*) (\d+)$/;

function parse(argv) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { f._.push(argv[i]); continue; }
    const s = FLAGS.find(x => '--' + x.replace(/!$/, '') === argv[i]);
    if (!s) throw new Error(`unexpected ${argv[i]}`);
    if (s.endsWith('!')) f[s.slice(0, -1)] = true;
    else { if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`); f[s] = argv[++i]; }
  }
  if (f._.length !== 1) throw new Error('add: name one profile file');
  if (!SOURCE_RE.test(f.source ?? '') || f.source === 'node') throw new Error('add: --source <name>: 1 to 40 of a-z 0-9 space _ -, starting with a letter or digit, not node');
  if (f.hz !== undefined && !/^[1-9]\d*$/.test(f.hz)) throw new Error('--hz N: the samples per second, a whole number from 1');
  return f;
}

/** a file's text as the profiler hashes the executed source (codetime.mjs: utf-8, BOM dropped, len in UTF-16 units) -> { len, sha } | {} */
function contentAt(file) {
  try { const t = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); return { len: t.length, sha: crypto.createHash('sha1').update(t, 'utf8').digest('hex') }; } catch { return {}; /* unreadable: the fold keeps its totals only */ }
}
/** the text -> a V8 profile | null (no JSON with nodes, samples and timeDeltas). A profile of v8.stopCpuProfile's text needs parseProfile */
export function v8Of(text) {
  if (!/^\s*\{/.test(text)) return null;
  let p;
  try { p = JSON.parse(text); } catch { try { p = parseProfile(text); } catch { return null; /* not JSON either way */ } }
  return Array.isArray(p?.nodes) && Array.isArray(p.samples) && Array.isArray(p.timeDeltas) ? p : null;
}
/** the text -> [{ frames: [frame text], n }] | null (a line that is no stack and count, or no sample at all) */
export function stacksOf(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const m = STACK.exec(raw);
    if (!m) return null;
    out.push({ frames: m[1].split(';').filter(Boolean), n: Number(m[2]) });
  }
  return out.some(s => s.n > 0) ? out : null;
}
/** a symbol -> the name a definition carries: `<a::B as c::D>::fmt` -> fmt, `game::physics::step` -> step, a legacy hash suffix dropped */
export const defName = sym => { let s = sym; while (/<[^<>]*>/.test(s)) s = s.replace(/<[^<>]*>/g, ''); return s.replace(/::h[0-9a-f]{16}$/, '').split('::').filter(Boolean).at(-1) ?? sym; };

// a URL of this machine's dashboard (RM-a-95 S1): a browser names the scripts it ran by the URLs it loaded them from
const LOOPBACK = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/[^?#]*)/;
/** a loopback URL -> the repo file the dashboard serves for its path (dashserved.mjs), as a path in the repo | null (another host, or
 *  no file served for it). Only Norn's own repo holds the file, so another project's localhost app stays other */
const servedAt = (u, repo) => { const m = LOOPBACK.exec(u), p = m && servedFile(m[1]); return p && path.join(repo, p); };
/** the profile with each file URL in its long form (realpath), so a profile of a short-named folder lies under the long root, and each
 *  loopback dashboard URL as its file's URL; any other URL stays as it is (other) */
function longUrls(prof, repo) {
  const seen = new Map(), long = u => {
    if (!seen.has(u)) { let x = u; try { x = pathToFileURL(fs.realpathSync.native(u.startsWith('file:') ? fileURLToPath(u) : servedAt(u, repo))).href; } catch { /* gone, not a file URL, or no served file */ } seen.set(u, x); }
    return seen.get(u);
  };
  return { ...prof, nodes: prof.nodes.map(n => (n.callFrame?.url ? { ...n, callFrame: { ...n.callFrame, url: long(n.callFrame.url) } } : n)) };
}

/** the code graph's definitions by name, read once: place(name) -> { file, line } when exactly one definition has it, else null.
 *  No graph (no git repo, no norn-code): nothing is placed, why says so */
export function placer({ state, repo }) {
  let byName = null, why = null;
  const load = () => {
    byName = new Map();
    const g = graphAt({ state, repo });
    if (!g.ok) { why = g.why; return; }
    const files = [...g.files].filter(([, x]) => x.lang && !x.excluded).map(([f]) => f);
    const r = files.length ? symbols({ state, repo, files }) : { files: {} };
    if (r.ok === false) { why = r.why; return; }
    for (const x of Object.values(r.files)) for (const d of x.defs || []) (byName.get(d.name) || byName.set(d.name, []).get(d.name)).push(d);
  };
  return { place(sym) { if (!byName) load(); const ds = byName.get(defName(sym)) || []; return ds.length === 1 ? { file: ds[0].file, line: ds[0].line } : null; }, why: () => why };
}

/** collapsed stacks -> the line's measured part (as compactProfile's, plus unplaced_us and unplaced: [[name, self, total]]); us = one
 *  sample's worth; under(file) -> its path under the repo | null; place(name) -> { file, line } | null. A file frame's function is its
 *  file and name, its line the lowest line a sample stood on (py-spy gives the frame's current line); its line times are its self per line */
export function collapsedLine(stacks, { us, under, place, content }) {
  const fns = new Map(), un = new Map(), seen = new Map(), m = { wall_us: 0, idle_us: 0, gc_us: 0, program_us: 0, other_us: 0, own_us: 0, unplaced_us: 0 };
  const fnOf = (file, name, line) => { const k = `${file}\n${name}`, f = fns.get(k) || fns.set(k, { file, name, line, self: 0, total: 0, lines: new Map() }).get(k); f.line = Math.min(f.line, line); return f; };
  // a frame's text -> { fn, at } (under the repo, or placed) | { un: name } | {} (other)
  const of = raw => {
    if (seen.has(raw)) return seen.get(raw);
    const m = FILE_FRAME.exec(raw);
    let x = {};
    if (m) { const p = under(m[2]); if (p) x = { fn: fnOf(p, m[1], +m[3]), at: +m[3] }; } else { const p = place(raw); x = p ? { fn: fnOf(p.file, defName(raw), p.line), at: p.line } : { un: raw }; }
    seen.set(raw, x);
    return x;
  };
  for (const { frames, n } of stacks) {
    const worth = n * us, xs = frames.map(of), top = xs.at(-1) ?? {}, on = new Set();
    m.wall_us += worth; m[top.fn ? 'own_us' : top.un ? 'unplaced_us' : 'other_us'] += worth;
    for (const x of xs) { const k = x.fn || x.un; if (!k || on.has(k)) continue; on.add(k); if (x.fn) x.fn.total += worth; else (un.get(k) || un.set(k, { self: 0, total: 0 }).get(k)).total += worth; }
    if (top.fn) { top.fn.self += worth; top.fn.lines.set(top.at, (top.fn.lines.get(top.at) || 0) + worth); } else if (top.un) un.get(top.un).self += worth;
  }
  const all = [...fns.values()].sort((a, b) => b.self - a.self || b.total - a.total), kept = all.slice(0, TIME.max_fns);
  const lines = kept.flatMap(f => [...f.lines].map(([line, v]) => ({ file: f.file, line, v }))).sort((a, b) => b.v - a.v), files = {};
  for (const f of kept) (files[f.file] ??= { ...content(f.file), f: [], l: new Map() }).f.push([f.name, f.line, Math.round(f.self), Math.round(f.total)]);
  for (const l of lines.slice(0, TIME.max_lines)) { const F = files[l.file].l; F.set(l.line, (F.get(l.line) || 0) + l.v); }   // two functions on one line add up
  for (const F of Object.values(files)) F.l = [...F.l].map(([line, v]) => [line, Math.round(v)]).sort((a, b) => a[0] - b[0]);
  const rest = all.slice(TIME.max_fns).reduce((s, f) => s + f.self, 0) + lines.slice(TIME.max_lines).reduce((s, l) => s + l.v, 0);
  const unplaced = [...un].filter(([, u]) => u.self > 0).sort((a, b) => b[1].self - a[1].self).slice(0, TIME.max_fns).map(([name, u]) => [name, Math.round(u.self), Math.round(u.total)]);
  return { ...Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Math.round(v)])), rest_us: Math.round(rest), files, unplaced };
}

/** one profile -> { m: the line's measured part | null, unit, interval_us }. repo: the root in its long form; hz: --hz (stacks only) */
function measure({ prof, stacks, hz, repo, place }) {
  if (prof) {
    const m = compactProfile(longUrls(prof, repo), pathToFileURL(repo).href, (id, url) => contentAt(fileURLToPath(url)));
    return { m: m && { ...m, unplaced_us: 0, unplaced: [] }, unit: 'us', interval_us: prof.samples.length && prof.endTime > prof.startTime ? Math.round((prof.endTime - prof.startTime) / prof.samples.length) : null };
  }
  const fold = p => (process.platform === 'win32' ? p.toLowerCase() : p), root = fold(repo + path.sep), interval_us = hz ? 1e6 / Number(hz) : null;
  // a frame's path (or a loopback dashboard URL) -> its path under the repo, `/` separators | null (outside, or no file there: a `<frozen runpy>` frame is no file)
  const under = p => { try { const a = fs.realpathSync.native(LOOPBACK.test(p) ? servedAt(p, repo) : path.resolve(repo, p)); return fold(a).startsWith(root) && fs.statSync(a).isFile() ? a.slice(root.length).split(path.sep).join('/') : null; } catch { return null; /* no such file, or no valid name */ } };
  return { m: collapsedLine(stacks, { us: interval_us ?? 1, under, place, content: p => contentAt(path.join(repo, p)) }), unit: hz ? 'us' : 'samples', interval_us };
}

/** `norn code time add <file> --source <name> [--hz N]`: o:{ out, err, where(flags) -> { project, state }, now } -> exit code */
export function addCmd(argv, { out, err, where, now = Date.now() }) {
  const no = m => { err(`error: code time add: ${m}`); err(ADD_USAGE); return 2; };
  let f, w;
  try { f = parse(argv); w = where(f); } catch (e) { return no(e.message); }
  const file = f._[0], asked = path.resolve(f.repo || (w.project?.root ? projectHome(w.project) : process.cwd()));
  // the long form of the root: a profile names files by their real path, a temp folder may come as an 8.3 short name (USERNA~1)
  let repo = asked; try { repo = fs.realpathSync.native(asked); } catch { /* no such folder: no frame will lie under it */ }
  let size;
  try { size = fs.statSync(file).size; } catch { return no(`no file ${file}`); /* missing or unreadable: refused, nothing written */ }
  if (size > MAX_BYTES) return no(`${file} is over ${MAX_BYTES / 1048576} MB`);
  const text = fs.readFileSync(file, 'utf8'), prof = v8Of(text), stacks = prof ? null : stacksOf(text);
  if (!prof && !stacks) return no(`${file} is neither a V8 profile (JSON with nodes, samples, timeDeltas) nor collapsed stacks (frames joined by ;, a count at the end of each line)`);
  if (prof && f.hz) return no('--hz belongs to collapsed stacks: a V8 profile carries its own times');
  const P = placer({ state: w.state, repo }), { m, unit, interval_us } = measure({ prof, stacks, hz: f.hz, repo, place: P.place });
  if (!m || !Object.keys(m.files).length) return no(`no frame of ${file} lies under the repo ${repo}${P.why() ? ` (and no symbol was placed: ${P.why()})` : ''}`);
  const at = now, slot = path.join(timeDir(w.state), 'spool', path.basename(slotFile(w.state, at, `add-${process.pid}-${at}`)));
  fs.mkdirSync(path.dirname(slot), { recursive: true });
  atomicWrite(slot, JSON.stringify({ v: TIME.v, src: f.source, kind: 'file', cmd: 'add', at, w: 1, interval_us, unit, counted: false, ...m }) + '\n');
  const fns = Object.values(m.files).reduce((s, x) => s + x.f.length, 0), n = Object.keys(m.files).length;
  if (f.json) { out(JSON.stringify({ ok: true, src: f.source, format: prof ? 'v8' : 'collapsed', unit, slot, files: n, fns, unplaced: m.unplaced.length, ...(P.why() ? { graph: P.why() } : {}) })); return 0; }
  out(`code time add: one profile of the source "${f.source}" (${prof ? 'a V8 profile' : 'collapsed stacks'}${unit === 'samples' ? ', in samples: no --hz, shares only' : ''}): ${n} files, ${fns} functions read from ${file}`);
  if (m.unplaced.length) out(`  ${m.unplaced.length} functions not placed in a file (no single definition of the name in the code graph${P.why() ? `: ${P.why()}` : ''})`);
  out('  the numbers show after the next fold (norn code time fold; the tick folds every 15 minutes at most)');
  return 0;
}
