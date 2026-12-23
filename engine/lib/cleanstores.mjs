// The files Norn makes again when somebody asks for them, and what a killed process left behind (clean.mjs steps graph, builds, tools, temp, partial).
// Each store had a writer and nobody who ended its data: on one PC (22 December 2026) 4.5 GB of code-graph files in formats no engine reads any more,
// 26 builds of three Rust helpers, 21 GB of test folders. A step hands out only what goes; a day (or KEEP's days) apart from any live use.
import fs from 'node:fs';
import path from 'node:path';
import { fwd } from './config.mjs';
import { readJsonS } from './fsnap.mjs';
import { deliverableConfig } from './deliverables.mjs';
import { gitDirs } from './gitfacts.mjs';
import { removeDir } from './mergewt.mjs';
import { withLock } from './records.mjs';
import { listProcs } from './strays.mjs';
import { dirSize, SIZE_MS } from './buildprune.mjs';
import { rustDir } from './codeuse.mjs';
import { CODE_STORE_SCHEMA, RUST_PARTS, LOCK, binOf, covOf, lockOf, srcOf, storeOf, targetOf } from './rustbin.mjs';
import { TOOL_SETS, lockHash } from './slop/toolset.mjs';

const DAY = 864e5;
/** what each step keeps: the newest trees, and the days a thing nobody uses stays */
export const KEEP = { trees: 40, fact_days: 7, build_days: 14, tool_days: 14, left_days: 1 };

const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }).map(e => ({ name: e.name, path: path.join(dir, e.name), dir: e.isDirectory(), file: e.isFile() })); } catch { return []; /* no such store on this machine */ } };
// when a file was last written; one that is gone or cannot be read is never old
const at = f => { try { return fs.lstatSync(f).mtimeMs; } catch { return Infinity; } };
// when a folder was last worked in: its own time, its entries' and theirs
const usedAt = (dir, deep = 2) => entries(dir).reduce((n, e) => Math.max(n, deep > 1 && e.dir ? usedAt(e.path, deep - 1) : at(e.path)), at(dir));
const days = ms => Math.floor(ms / DAY);
const text = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return null; /* not written yet */ } };

// files and folders of one kind as one row: one that is held is said at the end, the others go
function many(dir, paths, note) {
  const size = () => {
    const end = Date.now() + SIZE_MS;
    return paths.reduce((a, f) => { const st = fs.lstatSync(f, { throwIfNoEntry: false }), s = st?.isDirectory() ? dirSize(f, end) : { bytes: st?.size ?? 0 }; return { bytes: a.bytes + s.bytes, more: a.more || !!s.more }; }, { bytes: 0, more: false });
  };
  const remove = () => { const held = paths.map(f => removeDir(f, { waitMs: 0 })).filter(Boolean); return held.length ? `${held.length} of ${paths.length} not removed: ${held[0]}` : null; };
  return { path: fwd(dir), n: paths.length, note: `${note}: ${paths.length}`, size, remove };
}

/**
 * The code graph's two stores (docs/code-graph.md "Store and freshness"): a folder of an older format goes whole, never one of a newer; of this format a snapshot
 * goes past the newest KEEP.trees, but for the ones the store's HEAD and the code index name. norn-code answers a kept snapshot from its files' facts and fails when
 * one is missing, so facts go only when no kept snapshot holds their file (git says which), whatever their age.
 */
export function* graphRows(x) {
  const { repo } = deliverableConfig(x.p), common = gitDirs(repo)?.common, v = `v${CODE_STORE_SCHEMA}`, old = (ms, n) => x.now() - ms > n * DAY;
  for (const store of [x.state, common && path.join(common, 'norn')].filter(Boolean).map(d => path.join(d, 'code', 'graph'))) {
    for (const e of ['trees', 'blobs'].flatMap(k => entries(path.join(store, k)))) {
      if (e.dir && Number(/^v(\d+)$/.exec(e.name)?.[1]) < CODE_STORE_SCHEMA) yield { path: fwd(e.path), note: `format ${e.name}: this engine reads ${v}`, remove: () => removeDir(e.path) };
    }
    const trees = path.join(store, 'trees', v), snaps = entries(trees).filter(e => /^[0-9a-f]{40,64}\.json$/.test(e.name)).map(e => ({ path: e.path, tree: e.name.slice(0, -5), ms: at(e.path) })).sort((a, b) => b.ms - a.ms);
    const asked = [text(path.join(store, 'HEAD')), readJsonS(path.join(store, '..', 'index.json'))?.sha].filter(Boolean);
    const named = new Set((readJsonS(path.join(store, 'commits.json')) ?? []).filter(c => asked.some(s => c.commit?.startsWith(s))).map(c => c.tree));
    const gone = new Set(snaps.filter((s, i) => i >= KEEP.trees && !named.has(s.tree) && old(s.ms, KEEP.left_days))), kept = snaps.filter(s => !gone.has(s)).map(s => s.tree);
    if (gone.size) yield many(trees, [...gone].map(s => s.path), `snapshots past the newest ${KEEP.trees}`);
    const listed = kept.length ? x.git(repo, ['rev-list', '--objects', '--no-walk', '--ignore-missing', ...kept], { allowFail: true }) : '';
    if (listed === null) continue;   // no answer: nothing says which facts are needed
    const need = new Set(listed.split('\n').map(l => l.split(' ')[0])), blobs = path.join(store, 'blobs', v);
    const facts = entries(blobs).flatMap(g => entries(g.path)).flatMap(a => entries(a.path)).filter(e => e.file && !need.has(e.name.replace(/\.json$/, '')) && old(at(e.path), KEEP.fact_days));
    if (facts.length) yield many(blobs, facts.map(e => e.path), 'facts of files no kept snapshot holds');
  }
}

/**
 * The Rust helpers' store (rustbin.mjs): a binary goes KEEP.build_days after a newer one of its part was built - a run keeps the one it started with - but never this
 * engine's own, and never a counting one whose counts nobody has read yet; cargo's build folders go when nothing was built in them that long (a part then builds from
 * scratch: 4 min for norn-code). Only for x.engine, the running engine: a test's pass has none.
 */
export function* buildRows(x) {
  if (!x.engine) return;
  const st = storeOf(x.engine), bin = path.join(st, 'bin'), now = x.now(), idle = ms => now - ms >= KEEP.build_days * DAY, dead = [];
  const target = (dir, remove = () => removeDir(dir)) => { const ms = usedAt(dir); return idle(ms) ? [{ path: fwd(dir), note: `cargo's build folder, last used ${days(now - ms)} days ago`, remove }] : []; };
  const counts = (p, sha) => entries(x.root).some(s => s.dir && entries(rustDir(s.path, p)).some(e => e.name.startsWith(`${sha}-`)));
  for (const p of Object.keys(RUST_PARTS)) {
    const src = srcOf(p, x.engine), mine = [binOf(p, { src, store: st }), covOf(p, { src, store: st })].map(f => path.basename(f));
    for (const cov of [false, true]) {
      const named = new RegExp(`^${RUST_PARTS[p].bin}-([0-9a-f]{12})${cov ? '-cov' : ''}(?:\\.exe)?$`), bins = entries(bin).filter(e => named.test(e.name)).map(e => ({ ...e, ms: at(e.path) })).sort((a, b) => b.ms - a.ms);
      dead.push(...bins.filter((b, i) => i && idle(bins[i - 1].ms) && !mine.includes(b.name) && !(cov && counts(p, named.exec(b.name)[1]))));
      yield* target(targetOf(p, st, cov), () => withLock(lockOf(p, st, cov), () => removeDir(targetOf(p, st, cov)), { ...LOCK, timeoutMs: 5000 }));   // a build holds it
    }
    yield* target(path.join(src, 'target'));   // a cargo run by hand in the crate
  }
  if (dead.length) yield many(bin, dead.map(b => b.path), `builds of older sources, a newer one ${KEEP.build_days} days old or more`);
}

/** the checkers' installs (slop/tools.mjs), one folder per lock: another lock's goes when it is not used KEEP.tool_days; in the current one, the folders of checks that were killed */
export function* toolRows(x) {
  for (const set of entries(path.join(x.root, 'tools'))) {
    const lock = ['package-lock.json', 'lock.json'].map(f => path.join(TOOL_SETS, set.name, f)).find(f => fs.existsSync(f)), cur = lock ? lockHash(fs.readFileSync(lock)) : null;
    const homes = entries(set.path).filter(e => e.dir && /^[0-9a-f]{12}(?:\.\d+-\d+)?$/.test(e.name));   // `.<pid>-<ms>`: an install that was killed
    for (const h of homes) if (h.name !== cur && x.now() - at(h.path) >= KEEP.tool_days * DAY) yield { path: fwd(h.path), note: 'the install of another lock file', remove: () => removeDir(h.path) };
    const cut = homes.filter(h => h.name === cur).flatMap(h => entries(h.path)).filter(e => e.dir && (e.name.startsWith('run-') || /\.\d+-\d+$/.test(e.name)) && x.now() - at(e.path) > KEEP.left_days * DAY);
    if (cut.length) yield many(set.path, cut.map(r => r.path), 'folders of checks and installs that were killed');
  }
}

/** <temp>/norn (scratch.mjs): a folder untouched for KEEP.left_days that no process names on its command line. The files beside them stay (the kill log, the run helper),
 *  but for git index files. Only for x.temp: a test's pass has none */
export function* tempRows(x) {
  const dead = x.temp ? entries(x.temp).filter(e => (e.dir || e.name.endsWith('.index')) && x.now() - usedAt(e.path) > KEEP.left_days * DAY) : [];
  if (!dead.length) return;
  const procs = (x.procs ?? listProcs)();
  if (!procs.length) return;   // no listing: nothing says which of them is in use
  const left = dead.filter(e => !procs.some(p => p.cmd?.includes(e.name)));   // by its own name: the temp folder has two spellings on Windows
  if (left.length) yield many(x.temp, left.map(e => e.path), 'temp folders of processes that are gone');
}

/** the half of a file its writer was killed on, in the state but for the lanes' own folders. Its name has the writer's pid (atomic.mjs: <file>.<pid>.<hex>.tmp); a .tmp without one is somebody's file */
export function* partialRows(x) {
  const skip = new Set(['wt', 'notes', path.join('code', 'graph')].map(d => path.join(x.state, d)));
  const walk = dir => entries(dir).flatMap(e => (e.dir ? (skip.has(e.path) || fs.existsSync(path.join(e.path, '.git')) ? [] : walk(e.path)) : e.file && /\.\d+(?:\.\w+)?\.tmp$|\.tmp-\d+$/.test(e.name) && x.now() - at(e.path) > KEEP.left_days * DAY ? [e.path] : []));
  const halves = walk(x.state);
  if (halves.length) yield many(x.state, halves, 'half-written files of processes that are gone');
}
