// RM-a-92 code-use S2 (PLAN-code-use 5.2): `norn code use` prints the store of code use (codeusestore.mjs useAt) for the whole project
// or one file, so a lane or a check-in can read the numbers the map shows; `norn code use fold` folds the spool now (the tick starts it
// detached, codecli.mjs tickUse) and redraws the map when it folded a run and the drawn page's counts are 15 minutes old or more (from the
// stored graph: a fold never indexes; no graph keeps the drawn page). The text form's first line says what the numbers are: this computer, the window, the runs per source
// and kind, since when, as of when, what was taken (one run in N, blocks off) and what was skipped. S9: `norn code use add <file> --source <name>`
// hands an LCOV file over as one run of that source (codeuselcov.mjs parseLcov), its own spool file written whole; the next fold takes it.
// RM-a-95 S4: `norn code use rust build|export <part>` does the same for Norn's own Rust parts: a coverage build of the part (rustbin.mjs
// binOf cov), whose LLVM profiles llvm-profdata merges and llvm-cov exports as LCOV, handed over as the source rust.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { projectHome } from './monorepo.mjs';
import { readJsonS } from './fsnap.mjs';
import { atomicWrite } from './policy.mjs';
import { USE, useDir, slotFile, rustDir, rustProfile, RUST_PROFILE_NAME } from './codeuse.mjs';
import { parseLcov, rebaseCrate } from './codeuselcov.mjs';
import { RUST_PARTS, binOf, buildOf, ensurePart, llvmTools } from './rustbin.mjs';
import { fail } from './clierr.mjs';
import { USE_STORE, USE_STEPS, foldUse, useAt, homesText } from './codeusestore.mjs';
import { graphAt } from './codegraph.mjs';
import { graphMapAt } from './codemapgraph.mjs';
import { drawMap } from './codemapdata.mjs';

export const USE_USAGE = 'usage: norn code use [<file>] [--json] [--project P | --state D] [--repo DIR]   (the store of code use, <state>/code/use: per file, in how '
  + 'many of the last 7 days\' runs of its source it was called, by step; a file: its numbers and its most-called functions; exit 0, 3 no store; docs/code-use.md)\n'
  + 'usage: norn code use fold [--json] [--project P | --state D] [--repo DIR]   (fold the spool\'s ended slots into the day files now; the tick starts it every 15 minutes at most)\n'
  + 'usage: norn code use add <file> --source <name> [--json] [--project P | --state D] [--repo DIR]   (an LCOV hit-count file - cargo llvm-cov --lcov, coverage lcov, '
  + 'c8 --reporter=lcov - as one run of the source <name> (a-z 0-9 space _ -, not node); its files show their use after the next fold; exit 2 refused, nothing written)\n'
  + 'usage: norn code use rust build|export <part> [--json] [--project P | --state D] [--repo DIR]   (a Norn Rust part (hook, code, jobguard): build its '
  + 'coverage variant <bin>-<sha12>-cov; export: the profiles it wrote under <state>/code/use/rust/<part>/ as one run of the source rust, then removed; '
  + 'exit 2 failed (the profiles kept), 3 no profile to take)';
const FLAGS = ['project', 'state', 'repo', 'source', 'json!'];
const SOURCE_RE = /^[a-z0-9][a-z0-9 _-]{0,39}$/, ADD_MAX_BYTES = 64 * 1024 * 1024;

function parse(argv) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { f._.push(argv[i]); continue; }
    const s = FLAGS.find(x => '--' + x.replace(/!$/, '') === argv[i]);
    if (!s) throw new Error(`unexpected ${argv[i]}`);
    if (s.endsWith('!')) f[s.slice(0, -1)] = true;
    else { if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`); f[s] = argv[++i]; }
  }
  if (f._[0] === 'add') {
    if (f._.length !== 2) throw new Error('add: name one hit-count file');
    if (!SOURCE_RE.test(f.source ?? '') || f.source === 'node') throw new Error('add: --source <name>: 1 to 40 of a-z 0-9 space _ -, starting with a letter or digit, not node');
  } else if (f.source !== undefined) throw new Error('--source belongs to add');
  else if (f._[0] === 'rust') {
    if (f._.length !== 3 || !['build', 'export'].includes(f._[1])) throw new Error('rust: build <part> or export <part>');
    if (!RUST_PARTS[f._[2]]) throw new Error(`rust: no part ${f._[2]} (${Object.keys(RUST_PARTS).join(', ')})`);
  } else if (f._.length > 1) throw new Error('name one file, or fold');
  return f;
}

/** a fold redraws the map when it folded at least one run and the drawn page's counts (map.json use.as_of; none yet: due) are
 *  USE_STORE.redraw_min old or more. o: { runs (the fold's), map (graphMapAt's line | null), now } -> bool */
export function mapRedrawDue({ runs, map, now }) {
  const at = Date.parse(map?.use?.as_of ?? '');
  return runs > 0 && !(now - at < USE_STORE.redraw_min * 60e3);
}
/** the fold's redraw -> null (not due) | { drawn, sha?, why? } */
function foldRedraw({ state, repo, runs, now }) {
  if (!mapRedrawDue({ runs, map: graphMapAt(state), now })) return null;
  const g = graphAt({ state, repo, noIndex: true });
  if (!g.ok) return { drawn: false, why: g.why };
  const d = drawMap({ state, graph: g, now });
  return { drawn: d.drawn, ...(d.drawn ? { sha: d.sha } : { why: d.why }) };
}

const pct = (n, of) => (of ? `${((100 * n) / of).toFixed(n && n / of < 0.01 ? 2 : 0)} %` : '-');
const ago = (ms, now) => { const d = Math.floor((now - ms) / 86400e3); return d <= 0 ? 'today' : d === 1 ? '1 day ago' : `${d} days ago`; };
/** the first line: what the numbers are */
function headLine(u, meta) {
  const src = Object.entries(u.sources).map(([s, S]) => `${s} ${S.runs} runs (${Object.entries(S.kinds).map(([k, n]) => `${k} ${n}`).join(', ')})`).join('; ') || 'no runs';
  const taken = Object.entries(u.sources).flatMap(([s, S]) => Object.entries(S.every).map(([k, n]) => {
    const parts = [n > 1 ? `one run in ${n}` : 'every run', ...(s === 'node' && USE.kinds[k] && !USE.kinds[k].blocks ? ['blocks off'] : [])];
    return `${k} ${parts.join(', ')}`;
  }));
  const sk = u.skipped, dropped = meta?.blocks_dropped?.length ? `; blocks dropped for ${meta.blocks_dropped.join(', ')} (the store was over ${USE_STORE.max_bytes / 1048576} MB)` : '';
  return `code use on ${homesText(u.homes)}, the last ${u.window.days} days (${u.window.from} to ${u.window.to}): ${src}; counted since ${u.since ?? '-'}, as of ${u.as_of ?? '-'}; `
    + `taken: ${taken.join(', ') || '-'}; skipped: ${sk.old_version} of another version, ${sk.torn} torn, ${sk.stale_content} of another content${dropped}`;
}
/** a FileUse in words */
function fileLines(file, x, now) {
  if (!x) return [`${file}: counted by no source in the last ${USE_STORE.window_days} days`];
  const step = USE_STEPS[x.step], loaded = x.loaded_in === null ? 'loaded in ? (no code graph at the fold)' : `loaded in ${x.loaded_in}`;
  const fns = x.fns_total === null ? 'functions: ? (no code graph)' : x.data_only ? 'data only: no function' : `${x.fns_total} functions, ${x.fns_never} never called`;
  return [`${file}: ${step}${x.data_only ? ' (by loads)' : ''} - called in ${x.called_in} of ${x.runs} ${x.source} runs (${pct(x.called_in, x.runs)}), ${loaded}, ${x.calls} calls; ${fns}`
    + `; last call ${x.last ? ago(x.last, now) : 'never'}; first seen ${new Date(x.seen).toISOString().slice(0, 10)}${x.gone ? '; GONE from the repo' : ''}`,
  ...(x.cmds.length ? [`  commands: ${x.cmds.slice(0, 8).map(([c, n]) => `${c} ${n}`).join(', ')}`] : []),
  ...x.fns.slice(0, 10).map(([name, line, n]) => `  ${String(n).padStart(8)}  ${name}${line ? ` (line ${line})` : ''}`)];
}

/** one hand-over line (unit "line") of `files` as its own spool file <slot>-<cmd>-<pid>-<at>.jsonl, written whole (it can be megabytes,
 *  so never appended) -> its path */
function spoolWhole(state, { src, cmd, files, now }) {
  const slot = slotFile(state, now, `${cmd.replace(/ /g, '-')}-${process.pid}-${now}`);
  fs.mkdirSync(path.dirname(slot), { recursive: true });
  atomicWrite(slot, JSON.stringify({ v: USE.v, src, kind: 'file', cmd, entry: null, at: now, w: 1, unit: 'line', files }) + '\n');
  return slot;
}
const fnsOf = files => Object.values(files).reduce((s, x) => s + x.f.length, 0);

/** `norn code use add <file> --source <name>`: the file as one run of the source (the format cannot say in how many runs a file ran): one
 *  hand-over line (unit "line") as its own spool file, written whole (it can be megabytes, so never appended); refused with nothing
 *  written: no file, over 64 MB, no SF record, every path outside the repo */
function addCmd(f, { out, err, state, repo, now }) {
  const no = m => fail(err, `code use add: ${m}`, null), file = f._[1];
  let size;
  try { size = fs.statSync(file).size; } catch { return no(`no file ${file}`); }
  if (size > ADD_MAX_BYTES) return no(`${file} is over ${ADD_MAX_BYTES / 1048576} MB`);
  const r = parseLcov(fs.readFileSync(file, 'utf8'), { root: path.resolve(repo) }), n = Object.keys(r.files).length;
  if (!r.records) return no(`${file} holds no SF record: not an LCOV file`);
  if (!n) return no(`every SF path in ${file} lies outside the repo ${repo}`);
  const slot = spoolWhole(state, { src: f.source, cmd: 'add', files: r.files, now }), fns = fnsOf(r.files);
  if (f.json) { out(JSON.stringify({ ok: true, src: f.source, slot, files: n, fns, outside: r.outside })); return 0; }
  out(`code use add: one run of the source "${f.source}": ${n} files, ${fns} functions read from ${file}`);
  if (r.outside.length) out(`  ${r.outside.length} paths outside the repo left out: ${r.outside.slice(0, 5).join(', ')}${r.outside.length > 5 ? ', ...' : ''}`);
  out('  the numbers show after the next fold (norn code use fold; the tick folds every 15 minutes at most)');
  return 0;
}

const LLVM_MS = 300000;
const lastLine = s => String(s ?? '').trim().split(/\r?\n/).at(-1) ?? '';

/** one variant's profiles taken (moved into .take-<pid>), merged and exported -> { take, n, r } (r: parseLcov's; the caller hands it
 *  over, then removes take) | { why } (every profile back in place) | {} (another export took them all first) */
function exportVariant({ at, exe, names, dir, T, run, repo }) {
  const take = path.join(at, `.take-${process.pid}`), opt = { encoding: 'utf8', windowsHide: true, timeout: LLVM_MS, maxBuffer: ADD_MAX_BYTES };
  fs.mkdirSync(take, { recursive: true });
  const mine = names.filter(n => { try { fs.renameSync(path.join(at, n), path.join(take, n)); return true; } catch { return false; /* another export moved it first: it is that one's to hand over */ } });
  const back = m => {
    for (const n of mine) fs.renameSync(path.join(take, n), path.join(at, n));
    fs.rmSync(take, { recursive: true, force: true });
    return { why: `${m}; the ${mine.length} profiles are kept` };
  };
  if (!mine.length) { fs.rmSync(take, { recursive: true, force: true }); return {}; }
  const merged = path.join(take, 'merged.profdata'), m = run(T.profdata, ['merge', '-sparse', ...mine.map(n => path.join(take, n)), '-o', merged], opt);
  if (m.error || m.status !== 0) return back(`llvm-profdata merge of ${mine.length} profiles failed (${m.error?.code ?? `exit ${m.status}`}: ${lastLine(m.stderr)})`);
  const x = run(T.cov, ['export', '-format=lcov', `-instr-profile=${merged}`, exe], opt);
  if (x.error || x.status !== 0) return back(`llvm-cov export against ${exe} failed (${x.error?.code ?? `exit ${x.status}`}: ${lastLine(x.stderr)})`);
  const r = parseLcov(rebaseCrate(x.stdout, { dir, to: `engine/${dir}` }), { root: path.resolve(repo) });
  return Object.keys(r.files).length ? { take, n: mine.length, r } : back(`no file of llvm-cov's export lies in the repo ${repo}`);
}

/** `norn code use rust build <part>`: its cov variant, built on ask only (a cold norn-code takes minutes; setup and run start never
 *  build it). `norn code use rust export <part>`: per variant (the sha in a profile's name), its profiles taken (moved into a folder of
 *  this process: a second export cannot take them too), merged by llvm-profdata, exported as LCOV by llvm-cov, the crate's files named
 *  from the repo (rebaseCrate) and handed over as one run of the source rust; then removed. A failed step puts them back, so a later
 *  export takes them. A profile with no sha in its name, or whose variant is gone from the store, is left and named. o.rust: rustbin's
 *  { src, store } (tests) */
function rustCmd(f, { out, err, state, repo, now, run, rust }) {
  const [, verb, p] = f._, { bin, dir } = RUST_PARTS[p], no = m => fail(err, `code use rust ${verb}: ${m}`, null);
  if (verb === 'build') {
    const exe = binOf(p, { ...rust, cov: true }), sha = path.basename(exe).slice(bin.length + 1, bin.length + 13);
    const b = ensurePart(p, { ...rust, cov: true, run, err, start: () => err(`building ${bin}'s cov variant (a cold norn-code takes minutes): ${buildOf(p, { ...rust, cov: true })}`) });
    if (!b.ok) return no(b.why);
    const profile = rustProfile(state, p, sha);
    fs.rmSync(path.join(rustDir(state, p), 'unbuilt'), { force: true });   // a counted process of the part now runs it
    if (f.json) { out(JSON.stringify({ ok: true, part: p, exe, built: b.built, profile })); return 0; }
    out(`code use rust build: ${bin}'s cov variant ${b.built ? 'built' : 'is built'}: ${exe}`);
    out(`  run it with LLVM_PROFILE_FILE=${profile}, then: norn code use rust export ${p}`);
    return 0;
  }
  const T = llvmTools({ run });
  if (!T.ok) return no(T.why);
  const at = rustDir(state, p), left = [], groups = new Map();
  for (const n of (() => { try { return fs.readdirSync(at); } catch { return []; /* no folder yet: no profile was ever written, the "nothing to take" below */ } })().filter(n => n.endsWith('.profraw')).sort()) {
    const sha = RUST_PROFILE_NAME.exec(n)?.[1], exe = sha && binOf(p, { ...rust, cov: true, source: sha });
    if (!sha) left.push(`${n} (no source hash in its name)`);
    else if (!fs.existsSync(exe)) left.push(`${n} (no ${path.basename(exe).replace(/\.exe$/, '')} in the store)`);
    else groups.set(exe, [...(groups.get(exe) ?? []), n]);
  }
  const leftLine = left.length ? `  left: ${left.join(', ')}` : null;
  if (!groups.size) { err(`code use rust export: n/a: no profile of ${bin}'s cov variant to take under ${at}`); if (leftLine) err(leftLine); return 3; }
  const done = { profiles: 0, files: 0, fns: 0, outside: [], slots: [] };
  for (const [exe, names] of groups) {
    const x = exportVariant({ at, exe, names, dir, T, run, repo });
    if (x.why) return no(x.why);
    if (!x.r) continue;
    done.slots.push(spoolWhole(state, { src: 'rust', cmd: 'rust export', files: x.r.files, now }));
    Object.assign(done, { profiles: done.profiles + x.n, files: done.files + Object.keys(x.r.files).length, fns: done.fns + fnsOf(x.r.files), outside: [...done.outside, ...x.r.outside] });
    fs.rmSync(x.take, { recursive: true, force: true });
  }
  if (f.json) { out(JSON.stringify({ ok: true, src: 'rust', part: p, ...done, left })); return 0; }
  out(`code use rust export: ${done.profiles} profiles of ${bin} as ${done.slots.length} run${done.slots.length > 1 ? 's' : ''} of the source "rust": ${done.files} files, ${done.fns} functions`);
  if (done.outside.length) out(`  ${done.outside.length} paths outside the repo left out (the cargo registry, std): ${done.outside.slice(0, 3).join(', ')}${done.outside.length > 3 ? ', ...' : ''}`);
  if (leftLine) out(leftLine);
  out('  the numbers show after the next fold (norn code use fold; the tick folds every 15 minutes at most)');
  return 0;
}

/** `norn code use [<file>] | fold | add | rust`: o: { out, err, where(flags) -> { project, state }, now, run (spawnSync-shaped: cargo,
 *  rustc, the LLVM tools), rust ({ src, store } for rustbin) } -> exit code */
export function useCmd(argv, { out, err, where, now = Date.now(), run = spawnSync, rust = {} }) {
  let f, w;
  try { f = parse(argv); w = where(f); } catch (e) { return fail(err, e.message, USE_USAGE); }
  const repo = f.repo || (w.project?.root ? projectHome(w.project) : process.cwd());
  if (f._[0] === 'add') return addCmd(f, { out, err, state: w.state, repo, now });
  if (f._[0] === 'rust') return rustCmd(f, { out, err, state: w.state, repo, now, run, rust });
  if (f._[0] === 'fold') {
    let r;
    try { r = foldUse({ state: w.state, repo, now }); r.map = foldRedraw({ state: w.state, repo, runs: r.runs, now }); } catch (e) { err(`error: code use fold: ${e.message}`); return 2; }
    if (f.json) out(JSON.stringify(r));
    else out(`code use fold: ${r.slots} slots, ${r.runs} runs; skipped ${r.skipped.old_version} of another version, ${r.skipped.torn} torn, ${r.skipped.stale_content} of another content; ${r.days_dropped} days dropped; as of ${r.as_of}`
      + (r.map ? `; map ${r.map.drawn ? `redrawn at ${r.map.sha}` : `not redrawn: ${r.map.why}`}` : ''));
    return 0;
  }
  const u = useAt({ state: w.state, now });
  if (!u.ok) { err(`code use: n/a: ${u.why}`); for (const l of unbuiltLines(w.state)) err(l); return 3; }
  const meta = readJsonS(path.join(useDir(w.state), 'meta.json')), file = f._[0]?.replace(/\\/g, '/');
  if (f.json) { out(JSON.stringify(file ? { file, use: u.files.get(file) ?? null } : { ...u, files: Object.fromEntries(u.files), blocks_dropped: meta?.blocks_dropped || [] })); return 0; }
  out(headLine(u, meta));
  if (file) { for (const l of fileLines(file, u.files.get(file), now)) out(l); return 0; }
  const by = USE_STEPS.map(() => 0);
  for (const x of u.files.values()) by[x.step]++;
  for (let i = USE_STEPS.length - 1; i >= 0; i--) out(`  ${USE_STEPS[i].padEnd(11)} ${String(by[i]).padStart(6)} files`);
  for (const l of unbuiltLines(w.state)) out(l);
  return 0;
}
/** RM-a-95 S5: per Rust part, the one reason a drawn process ran its release binary (codeuse.mjs rustUse keeps it) -> lines */
const unbuiltLines = state => Object.keys(RUST_PARTS).flatMap(p => { try { return [`  rust ${p}: not counted: ${fs.readFileSync(path.join(rustDir(state, p), 'unbuilt'), 'utf8').trim()}`]; } catch { return []; /* none kept: counted, or never drawn */ } });
