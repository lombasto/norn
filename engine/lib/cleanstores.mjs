// The files Norn makes again when somebody asks for them, what a killed process left behind, and what only grows (clean.mjs steps graph, partial, logs, builds, tools, temp, ci-logs, git).
// Each store had a writer and nobody who ended its data: on one PC (22 December 2026) 4.5 GB of code-graph files in formats no engine reads any more,
// 26 builds of three Rust helpers, 21 GB of test folders. A step hands out only what goes; a day (or KEEP's days) apart from any live use.
import fs from 'node:fs';
import path from 'node:path';
import { fwd, pathKey } from './config.mjs';
import { readJsonS } from './fsnap.mjs';
import { atomicWrite } from './atomic.mjs';
import { newerHalf } from './jsonl.mjs';
import { deliverableConfig } from './deliverables.mjs';
import { gitDirs, inGitRepo } from './gitfacts.mjs';
import { removeDir } from './mergewt.mjs';
import { withLock } from './records.mjs';
import { listProcs } from './strays.mjs';
import { MADE, goneState } from './scratch.mjs';
import { dirSize, SIZE_MS } from './buildprune.mjs';
import { rustDir } from './codeuse.mjs';
import { CODE_STORE_SCHEMA, RUST_PARTS, LOCK, binOf, covOf, lockOf, srcOf, storeOf, targetOf } from './rustbin.mjs';
import { TOOL_SETS, lockHash } from './slop/toolset.mjs';

const DAY = 864e5;
/** what each step keeps: the newest trees, the days a thing nobody uses stays, a log's size, and the loose objects and packs git itself lives with (its gc.auto, gc.autoPackLimit) */
export const KEEP = { trees: 40, fact_days: 7, build_days: 14, tool_days: 14, left_days: 1, lost_days: 14, ci_days: 7, log_mb: 5, loose: 6700, packs: 50 };

const entries = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }).map(e => ({ name: e.name, path: path.join(dir, e.name), dir: e.isDirectory(), file: e.isFile() })); } catch { return []; /* no such store on this machine */ } };
// when a file was last written
const at = f => { try { return fs.lstatSync(f).mtimeMs; } catch { return Infinity; /* gone, or not to be read: never old, so it stays */ } };
// when a folder was last worked in: its own time, its entries' and theirs
const usedAt = (dir, deep = 2) => entries(dir).reduce((n, e) => Math.max(n, deep > 1 && e.dir ? usedAt(e.path, deep - 1) : at(e.path)), at(dir));
const days = ms => Math.floor(ms / DAY);
const text = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return null; /* not written yet */ } };

// the project's repositories, each once -> [{ repo, common: its git folder | null }]: the one the lanes work in, and the one deliverables.repo names, which the slop check
// indexes into the same store
const reposOf = p => [...new Map([p.root, deliverableConfig(p).repo].map(repo => { const common = gitDirs(repo)?.common ?? null; return [pathKey(common ?? repo), { repo, common }]; })).values()];
// the first three by name, then how many more: the look and the log say what went, not only where it was
const few = paths => `${paths.map(f => path.basename(f)).sort().slice(0, 3).join(', ')}${paths.length > 3 ? ` and ${paths.length - 3} more` : ''}`;
// files and folders of one kind as one row: one that is held is said at the end, the others go
function many(dir, paths, note, said = few(paths)) {
  const size = () => {
    const end = Date.now() + SIZE_MS;
    return paths.reduce((a, f) => { const st = fs.lstatSync(f, { throwIfNoEntry: false }), s = st?.isDirectory() ? dirSize(f, end) : { bytes: st?.size ?? 0 }; return { bytes: a.bytes + s.bytes, more: a.more || !!s.more }; }, { bytes: 0, more: false });
  };
  const remove = () => { const held = paths.map(f => removeDir(f, { waitMs: 0 })).filter(Boolean); return held.length ? `${held.length} of ${paths.length} not removed: ${held[0]}` : null; };
  return { path: fwd(dir), n: paths.length, note: `${note}: ${said}`, size, remove };
}

/**
 * The code graph's two stores (docs/code-graph.md "Store and freshness"): a folder of an older format goes whole, never one of a newer; of this format a snapshot
 * goes past the newest KEEP.trees, but for the ones the store's HEAD and the code index name. norn-code answers a kept snapshot from its files' facts and fails when
 * one is missing, so facts go only when no kept snapshot holds their file (each repository of the project says which it knows; a root that is a plain folder is not asked),
 * whatever their age. An index run in the middle of the step can store a snapshot whose facts then go: the next ask of it reads the commit again (codegraph.mjs query).
 */
export function* graphRows(x) {
  const repos = reposOf(x.p), v = `v${CODE_STORE_SCHEMA}`, old = (ms, n) => x.now() - ms > n * DAY;
  for (const store of [x.state, ...repos.filter(r => r.common).map(r => path.join(r.common, 'norn'))].map(d => path.join(d, 'code', 'graph'))) {
    for (const e of ['trees', 'blobs'].flatMap(k => entries(path.join(store, k)))) {
      if (e.dir && Number(/^v(\d+)$/.exec(e.name)?.[1]) < CODE_STORE_SCHEMA) yield { path: fwd(e.path), note: `format ${e.name}: this engine reads ${v}`, remove: () => removeDir(e.path) };
    }
    const trees = path.join(store, 'trees', v), snaps = entries(trees).filter(e => /^[0-9a-f]{40,64}\.json$/.test(e.name)).map(e => ({ path: e.path, tree: e.name.slice(0, -5), ms: at(e.path) })).sort((a, b) => b.ms - a.ms);
    const asked = [text(path.join(store, 'HEAD')), readJsonS(path.join(store, '..', 'index.json'))?.sha].filter(Boolean);
    const named = new Set((readJsonS(path.join(store, 'commits.json')) ?? []).filter(c => asked.some(s => c.commit?.startsWith(s))).map(c => c.tree));
    const gone = new Set(snaps.filter((s, i) => i >= KEEP.trees && !named.has(s.tree) && old(s.ms, KEEP.left_days))), kept = snaps.filter(s => !gone.has(s)).map(s => s.tree);
    if (gone.size) yield many(trees, [...gone].map(s => s.path), `snapshots past the newest ${KEEP.trees}`, gone.size);   // their names are hashes
    const listed = kept.length ? repos.filter(r => !fs.existsSync(r.repo) || inGitRepo(r.repo)).map(r => x.git(r.repo, ['rev-list', '--objects', '--no-walk', '--ignore-missing', ...kept], { allowFail: true })) : [];
    if (listed.includes(null)) continue;   // one gave no answer: nothing says which facts are needed
    const need = new Set(listed.join('\n').split('\n').map(l => l.split(' ')[0])), blobs = path.join(store, 'blobs', v);
    const facts = entries(blobs).flatMap(g => entries(g.path)).flatMap(a => entries(a.path)).filter(e => e.file && !need.has(e.name.replace(/\.json$/, '')) && old(at(e.path), KEEP.fact_days));
    if (facts.length) yield many(blobs, facts.map(e => e.path), 'facts of files no kept snapshot holds', facts.length);
  }
}

/**
 * The Rust helpers' store (rustbin.mjs): a build of norn-code goes KEEP.build_days after a newer one was built, but never this engine's own, and never a counting one whose
 * counts nobody has read yet. The builds of norn-hook and norn-jobguard stay (0.3 and 0.13 MB each, norn-code 8): a run has the hook's path in its settings for as long as it
 * lives and every tool call of it is refused once that file is gone, and its supervisor keeps the jobguard's path the same way. cargo's build folders go when nothing was built
 * in them that long (a part then builds from scratch: 4 min for norn-code). Only for x.engine, the running engine: a test's pass has none.
 */
export function* buildRows(x) {
  if (!x.engine) return;
  const st = storeOf(x.engine), bin = path.join(st, 'bin'), src = srcOf('code', x.engine), now = x.now(), idle = ms => now - ms >= KEEP.build_days * DAY;
  const target = (dir, remove = () => removeDir(dir)) => { const ms = usedAt(dir); return idle(ms) ? [{ path: fwd(dir), note: `cargo's build folder, last used ${days(now - ms)} days ago`, remove }] : []; };
  for (const p of Object.keys(RUST_PARTS)) {
    for (const cov of [false, true]) yield* target(targetOf(p, st, cov), () => withLock(lockOf(p, st, cov), () => removeDir(targetOf(p, st, cov)), { ...LOCK, timeoutMs: 5000 }));   // a build holds it
    yield* target(path.join(srcOf(p, x.engine), 'target'));   // a cargo run by hand in the crate
  }
  const unread = sha => entries(x.root).some(s => s.dir && entries(rustDir(s.path, 'code')).some(e => e.name.startsWith(`${sha}-`)));
  const dead = [false, true].flatMap(cov => {
    const named = new RegExp(`^${RUST_PARTS.code.bin}-([0-9a-f]{12})${cov ? '-cov' : ''}(?:\\.exe)?$`), own = path.basename((cov ? covOf : binOf)('code', { src, store: st }));
    const bins = entries(bin).filter(e => named.test(e.name)).map(e => ({ ...e, ms: at(e.path) })).sort((a, b) => b.ms - a.ms);
    return bins.filter((b, i) => i && idle(bins[i - 1].ms) && b.name !== own && !(cov && unread(named.exec(b.name)[1])));
  });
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

// a git worktree in the folder, of a repository outside it that is still there | undefined
function treeIn(dir, top = pathKey(dir)) {
  for (const e of entries(dir)) {
    const t = e.dir ? treeIn(e.path, top) : null, repo = e.file && e.name === '.git' ? gitDirs(dir)?.common : null;
    if (t || (repo && fs.existsSync(repo) && !pathKey(repo).startsWith(`${top}/`))) return t ?? dir;
  }
}
/** <temp>/norn (scratch.mjs), where a person can have a clone or set work aside too: only what the engine made there, a folder of mkScratch or a git index file with a pid in its
 *  name, when nothing at any depth was written for KEEP.left_days and no process names it on its command line. And the lanes' temp folders of a state that is gone, KEEP.lost_days after the
 *  last file in them: no pass of its own looks there (cleanwt.mjs laneTempRows). Only for x.temp and x.lanes: a test's pass has neither */
export function* tempRows(x) {
  const ours = e => (e.dir ? MADE : /-\d+-[0-9a-f]+\.index(?:\.lock)?$/).test(e.name), idle = (e, n) => x.now() - usedAt(e.path, Infinity) > n * DAY, of = dir => (dir ? entries(dir) : []);
  const dead = of(x.temp).filter(e => ours(e) && idle(e, KEEP.left_days)), lost = of(x.lanes).filter(e => e.dir).map(e => ({ ...e, state: goneState(e.path) })).filter(e => e.state && idle(e, KEEP.lost_days));
  if (!dead.length && !lost.length) return;
  const procs = (x.procs ?? listProcs)(), free = e => !procs.some(p => p.cmd?.includes(e.name));   // by its own name: the temp folder has two spellings on Windows
  if (!procs.length) throw new Error('no list of the processes: nothing says which temp folders are in use');
  const left = dead.filter(free);
  if (left.length) yield many(x.temp, left.map(e => e.path), 'temp folders of processes that are gone');
  for (const e of lost.filter(free)) {
    const tree = treeIn(e.path), gone = `temp folders of lanes whose state is gone: ${fwd(e.state)}`;
    yield { path: fwd(e.path), ...(tree ? { why: `${gone}, with a git worktree in ${fwd(path.relative(e.path, tree))}`, risk: true } : { note: gone, remove: () => removeDir(e.path) }) };
  }
}

/** the whole log of a CI run, a zip each: every `gh run view --log` leaves one in the GitHub CLI's own cache, and gh never takes one away (14 MB a day on one PC, most of it from
 *  Norn's runs and check-ins). gh downloads a log again when it is asked for it. No other name in that folder is touched. x.gh: that folder - a test's pass has none */
export function* ciLogRows(x) {
  const old = x.gh ? entries(x.gh).filter(e => e.file && /^run-log-\d+-\d+\.zip$/.test(e.name) && x.now() - at(e.path) > KEEP.ci_days * DAY) : [];
  if (old.length) yield many(x.gh, old.map(e => e.path), `CI logs the GitHub CLI downloaded more than ${KEEP.ci_days} days ago`, old.length);
}

/** the half of a file its writer was killed on, in the state but for the lanes' own folders. Its name has the writer's pid (atomic.mjs: <file>.<pid>.<hex>.tmp); a .tmp without one is somebody's file */
export function* partialRows(x) {
  const skip = new Set(['wt', 'notes', path.join('code', 'graph')].map(d => path.join(x.state, d)));
  const walk = dir => entries(dir).flatMap(e => (e.dir ? (skip.has(e.path) || fs.existsSync(path.join(e.path, '.git')) ? [] : walk(e.path)) : e.file && /\.\d+(?:\.\w+)?\.tmp$|\.tmp-\d+$/.test(e.name) && x.now() - at(e.path) > KEEP.left_days * DAY ? [e.path] : []));
  const halves = walk(x.state);
  if (halves.length) yield many(x.state, halves, 'half-written files of processes that are gone');
}

/** logs that are only ever added to: one over KEEP.log_mb loses its older half (a line added in that moment may go with it). No record and no progress.md is among them:
 *  their whole past is read. x.ledger: the backup's folder, x.temp: Norn's temp folder - a test's pass has neither */
export function* logRows(x) {
  const local = path.join(x.root, '..', 'local'), timing = entries(local).filter(e => /^dash-timing-\d+\.jsonl$/.test(e.name)), dead = timing.filter(e => x.now() - at(e.path) > KEEP.build_days * DAY);
  if (dead.length) yield many(local, dead.map(e => e.path), 'load times of dashboards on ports nobody uses any more');
  const of = (dir, ...names) => (dir ? names.map(n => path.join(dir, n)) : []);
  for (const f of [...of(x.state, 'tick.log', 'kills.jsonl', 'notify.jsonl', path.join('mq', 'run.log')), ...of(x.temp, 'kills.jsonl'), ...of(x.ledger, 'sync.log', 'ledger.log', 'push.log'), ...timing.filter(e => !dead.includes(e)).map(e => e.path)]) {
    const bytes = fs.statSync(f, { throwIfNoEntry: false })?.size ?? 0;
    if (bytes > KEEP.log_mb << 20) yield { path: fwd(f), note: `the older half of a log over ${KEEP.log_mb} MB`, size: () => ({ bytes: bytes >> 1 }), remove: () => { atomicWrite(f, newerHalf(fs.readFileSync(f, 'utf8'))); return null; } };
  }
}

/** hours: one that is cut keeps nothing of its work, and the next one begins from zero. 44,306 loose objects took 5.5 min. Under a day, because a lock that old is taken for a cut one's */
export const HOUSE_H = 6;
// did the owner switch git's own housekeeping off in the repository? `git maintenance run` does not ask. Norn's own switch (bounded.mjs noHousekeeping) comes in the
// environment, so the question goes without that. No answer counts as off
function switchedOff(x, repo) {
  const own = (type, key) => x.git(repo, ['config', '--type', type, '--get', key], { status: true, allowFail: true, env: { GIT_CONFIG_PARAMETERS: '', GIT_CONFIG_COUNT: '0' } });
  const [gc, auto] = [own('int', 'gc.auto'), own('bool', 'maintenance.auto')];   // exit 1: not set
  return [gc, auto].some(r => !(r?.code <= 1)) || (gc.code === 0 && Number(gc.out) <= 0) || auto.out.trim() === 'false';
}
/** git's housekeeping in the project's repositories, which no git of Norn starts by itself. One whose owner switched git's own off is left alone: what nothing names there
 *  may be named elsewhere (by a clone that borrows its objects) */
export function* gitRows(x) {
  for (const { repo, common } of reposOf(x.p)) if (common && !switchedOff(x, repo)) yield* housekeeping(x, repo, path.join(common, 'objects'));
}
// first what one that was cut left: its lock, which stops every later one, and its half-written packs, which git from 2.54 on never removes. Then loose objects and small
// packs into few packs, at git's own limits. What goes for good is git's rule: an object nothing names any more, once the object itself is two weeks old - so also the commits
// of a branch that was deleted an hour ago
function* housekeeping(x, repo, store) {
  const lock = path.join(store, 'maintenance.lock');
  if (fs.existsSync(lock)) {
    const n = days(x.now() - at(lock));
    if (n < KEEP.left_days) return;   // one is under way
    yield { path: fwd(lock), note: `the lock of a git housekeeping that was cut ${n} days ago: git has done none since`, size: () => ({ bytes: 0 }), remove: () => removeDir(lock) };
  }
  const packs = path.join(store, 'pack'), half = entries(packs).filter(e => e.file && /^(?:tmp_|\.tmp-)/.test(e.name) && x.now() - at(e.path) > KEEP.left_days * DAY);
  if (half.length) yield many(packs, half.map(e => e.path), 'half-written packs of a git that was cut');
  const count = () => Object.fromEntries((x.git(repo, ['count-objects', '-v'], { allowFail: true }) ?? '').split('\n').map(l => { const [k, v] = l.split(': '); return [k, Number(v)]; }));
  const due = c => c.count >= KEEP.loose || c.packs > KEEP.packs, c = count(), note = `${c.count} loose objects and ${c.packs} packs, into few packs (git maintenance run)`;
  if (!due(c)) return;
  const remove = () => {
    const r = x.git(repo, ['maintenance', 'run', '--quiet'], { status: true, allowFail: true, timeout: HOUSE_H * 3600e3 });
    if (!r) return `git was not done in ${HOUSE_H} h${removeDir(lock) ? ' and left its lock' : ''}`;
    if (r.code) return `git maintenance ended with ${r.code}: ${r.err.trim().split('\n')[0]}`;
    // still many is no failure: git before 2.41 keeps what nothing names loose until it is two weeks old, from 2.54 on it unpacks the old ones first and takes them the next time
    const left = { count: 0, packs: 0, size: 0, ...count() }, went = (a, b) => Math.max(0, a - b);
    return { n: went(c.count + c.packs, left.count + left.packs), bytes: went(c.size, left.size) * 1024, ...(due(left) ? { note: `${note}; ${left.count} loose objects and ${left.packs} packs stay for a later one` } : {}) };
  };
  yield { path: fwd(store), n: c.count + c.packs, note, size: () => ({ bytes: c.size * 1024 }), remove };
}
