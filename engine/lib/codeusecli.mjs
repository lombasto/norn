// RM-a-92 code-use S2 (PLAN-code-use 5.2): `norn code use` prints the store of code use (codeusestore.mjs useAt) for the whole project
// or one file, so a lane or a check-in can read the numbers the map shows; `norn code use fold` folds the spool now (the tick starts it
// detached, codecli.mjs tickUse) and redraws the map when it folded a run and the drawn page's counts are 15 minutes old or more (from the
// stored graph: a fold never indexes; no graph keeps the drawn page). The text form's first line says what the numbers are: this computer, the window, the runs per source
// and kind, since when, as of when, what was taken (one run in N, blocks off) and what was skipped.
import path from 'node:path';
import { projectHome } from './monorepo.mjs';
import { readJsonS } from './fsnap.mjs';
import { USE, useDir } from './codeuse.mjs';
import { USE_STORE, USE_STEPS, foldUse, useAt } from './codeusestore.mjs';
import { graphAt } from './codegraph.mjs';
import { graphMapAt } from './codemapgraph.mjs';
import { drawMap } from './codemapdata.mjs';

export const USE_USAGE = 'usage: norn code use [<file>] [--json] [--project P | --state D] [--repo DIR]   (the store of code use, <state>/code/use: per file, in how '
  + 'many of the last 7 days\' runs of its source it was called, by step; a file: its numbers and its most-called functions; exit 0, 3 no store; docs/code-use.md)\n'
  + 'usage: norn code use fold [--json] [--project P | --state D] [--repo DIR]   (fold the spool\'s ended slots into the day files now; the tick starts it every 15 minutes at most)';
const FLAGS = ['project', 'state', 'repo', 'json!'];

function parse(argv) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { f._.push(argv[i]); continue; }
    const s = FLAGS.find(x => '--' + x.replace(/!$/, '') === argv[i]);
    if (!s) throw new Error(`unexpected ${argv[i]}`);
    if (s.endsWith('!')) f[s.slice(0, -1)] = true;
    else { if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`); f[s] = argv[++i]; }
  }
  if (f._.length > 1) throw new Error('name one file, or fold');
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
  return `code use on this computer, the last ${u.window.days} days (${u.window.from} to ${u.window.to}): ${src}; counted since ${u.since ?? '-'}, as of ${u.as_of ?? '-'}; `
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

/** `norn code use [<file>] | fold`: o: { out, err, where(flags) -> { project, state }, now } -> exit code */
export function useCmd(argv, { out, err, where, now = Date.now() }) {
  let f, w;
  try { f = parse(argv); w = where(f); } catch (e) { err('error: ' + e.message); err(USE_USAGE); return 2; }
  const repo = f.repo || (w.project?.root ? projectHome(w.project) : process.cwd());
  if (f._[0] === 'fold') {
    let r;
    try { r = foldUse({ state: w.state, repo, now }); r.map = foldRedraw({ state: w.state, repo, runs: r.runs, now }); } catch (e) { err(`error: code use fold: ${e.message}`); return 2; }
    if (f.json) out(JSON.stringify(r));
    else out(`code use fold: ${r.slots} slots, ${r.runs} runs; skipped ${r.skipped.old_version} of another version, ${r.skipped.torn} torn, ${r.skipped.stale_content} of another content; ${r.days_dropped} days dropped; as of ${r.as_of}`
      + (r.map ? `; map ${r.map.drawn ? `redrawn at ${r.map.sha}` : `not redrawn: ${r.map.why}`}` : ''));
    return 0;
  }
  const u = useAt({ state: w.state, now });
  if (!u.ok) { err(`code use: n/a: ${u.why}`); return 3; }
  const meta = readJsonS(path.join(useDir(w.state), 'meta.json')), file = f._[0]?.replace(/\\/g, '/');
  if (f.json) { out(JSON.stringify(file ? { file, use: u.files.get(file) ?? null } : { ...u, files: Object.fromEntries(u.files), blocks_dropped: meta?.blocks_dropped || [] })); return 0; }
  out(headLine(u, meta));
  if (file) { for (const l of fileLines(file, u.files.get(file), now)) out(l); return 0; }
  const by = USE_STEPS.map(() => 0);
  for (const x of u.files.values()) by[x.step]++;
  for (let i = USE_STEPS.length - 1; i >= 0; i--) out(`  ${USE_STEPS[i].padEnd(11)} ${String(by[i]).padStart(6)} files`);
  return 0;
}
