// code-heat S9 (PLAN-code-heat 4.1): what a file is for, without a model. The author already wrote it: the module's header comment
// (headerOf, pure: the first comment block after a shebang), shown with its exact lines so a reader can check it, next to what the file
// owns (its exported top-level names, the code graph's symbols) and what calls into it (its direct importers counted per map area,
// codemapgraph.mjs areaOf over the area table at the graph's commit). Nothing is stored: the text is read from the blob at the asked sha
// each time (the drawer: the index's sha).
// The graph is read with noIndex (a request path never starts norn-code's indexing), through the async readers (graphAtA, symbolsA: the
// drawer's GET makes no sync read or process start). An answer that is null says its own reason (owns_why, called_why), printed as it
// is: a project with no area table read "no code graph" under the names that very graph had given.
// `norn code meaning <file> [--json]` prints the same.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { graphAtA, symbolsA, dependents, FAN_KINDS } from './codegraph.mjs';
import { areaOf, areaTableAtA } from './codemapgraph.mjs';
import { projectHome } from './monorepo.mjs';

export const MEANING = { owns: 20, areas: 6, show_lines: 12 };
export const MEANING_USAGE = 'usage: norn code meaning <file> [--project P | --state D] [--repo DIR] [--json]   (what <file> is for: its header comment with its lines, '
  + 'the names it exports and the areas whose files import it, from the code graph; no model, nothing stored)';
const LANG = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', py: 'python', pyi: 'python', rs: 'rust' };
export const langOf = f => LANG[/\.([^./]+)$/.exec(f)?.[1].toLowerCase()] ?? null;
const SLASH = new Set(['javascript', 'typescript', 'rust']);
// the block's text with its markers off, blank edges dropped -> { from, to, text } | null (an empty comment says nothing)
const block = (from, rows) => { const t = rows.map(r => r.replace(/\s+$/, '')).join('\n').replace(/^\n+|\n+$/g, ''); return t ? { from, to: from + rows.length - 1, text: t } : null; };

/** a module's header comment (lines 1-based, inclusive) -> { from, to, text } | null. JS / TS / Rust: the leading `//` lines (`///`,
 *  `//!` too) or one block comment; Python: the module docstring, else the leading `#` lines. Only blank lines and a shebang may come
 *  before it: a file that starts with code has none. Pure. */
export function headerOf(text, lang) {
  const L = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  let i = L[0]?.startsWith('#!') ? 1 : 0;
  while (i < L.length && !L[i].trim()) i++;
  if (i >= L.length) return null;
  if (SLASH.has(lang)) {
    if (L[i].trim().startsWith('//')) { const s = i; while (i < L.length && L[i].trim().startsWith('//')) i++; return block(s + 1, L.slice(s, i).map(l => l.replace(/^\s*\/\/[/!]?\s?/, ''))); }
    if (!L[i].trim().startsWith('/*')) return null;
    const s = i, rows = [];
    for (let first = true; i < L.length; i++, first = false) {
      let l = first ? L[i].replace(/^\s*\/\*[*!]?\s?/, '') : L[i].replace(/^\s*\*(?!\/)\s?/, ''); const end = l.indexOf('*/');
      if (end >= 0) { rows.push(l.slice(0, end)); break; }
      rows.push(l);
    }
    return block(s + 1, rows);
  }
  if (lang !== 'python') return null;
  const s = i; while (i < L.length && (L[i].trim().startsWith('#') || !L[i].trim())) i++;   // comments first (a coding line, a licence): a docstring after them wins
  const q = /^\s*[rRuU]?("""|'''|"|')/.exec(L[i] ?? '');
  if (q) {
    const d = i, rows = []; let l = L[i].slice(q[0].length);
    for (; i < L.length; l = L[++i]) { const end = (l ?? '').indexOf(q[1]); if (end >= 0) { rows.push(l.slice(0, end)); break; } rows.push(l ?? ''); }
    return block(d + 1, rows);
  }
  let e = i; while (e > s && !L[e - 1].trim()) e--;
  return e > s ? block(s + 1, L.slice(s, e).map(l => l.replace(/^\s*#\s?/, ''))) : null;
}

const git = promisify(execFile);
/** the file's text in the blob at sha | null (no repo, or git cannot show it) */
async function blobAt(repo, sha, file) {
  if (!repo) return null;
  try { return (await git('git', ['-C', repo, 'show', `${sha}:./${file}`], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60000, windowsHide: true })).stdout; } catch { return null; /* gone from git, or no answer in a minute: no header */ }
}
/** the names of the defs no other def encloses, exported (a method or an impl block is its type's), deduped, in source order; codesummary.mjs reads them too */
export const topNames = defs => [...new Set(defs.filter(d => d.exported && d.kind !== 'method' && d.kind !== 'impl' && !defs.some(o => o !== d && o.line <= d.line && d.end_line <= o.end_line && (o.line < d.line || o.end_line > d.end_line))).map(d => d.name))];
const ownsOf = defs => { const names = topNames(defs); return names.length > MEANING.owns ? [...names.slice(0, MEANING.owns), `+${names.length - MEANING.owns} more`] : names; };

/** what `file` (project-relative) is for at `sha` -> { file, header: { from, to, text } | null, source: '<file>:<from>-<to>' | null,
 *  owns: [name] | null, called_by: [{ area, files }] | null (most files first), owns_why, called_why: null | why that one is null }.
 *  read: the graph's readers and the area table's (areas(g)), each answering a value or its promise (tests hand in their own) */
export async function meaningOf({ state, repo, file, sha, read = { graphAt: graphAtA, symbols: symbolsA, areas: areaTableAtA } }) {
  const header = headerOf(await blobAt(repo, sha, file), langOf(file)), base = { file, header, source: header ? `${file}:${header.from}-${header.to}` : null };
  const none = why => ({ ...base, owns: null, called_by: null, owns_why: why, called_why: why });
  const g = repo ? await read.graphAt({ state, repo, at: sha, noIndex: true }) : { ok: false, why: 'no repo folder' };
  if (!g.ok) return none(`no code graph (${g.why})`);
  const pre = g.prefix || '', gf = pre + file;
  if (!g.files.has(gf)) return none(`${file} is not in the code graph at ${String(g.stamp.commit).slice(0, 12)}`);
  const t = await read.areas(g), by = new Map();
  if (t.ok) for (const r of dependents(g, gf, { depth: 1, kinds: FAN_KINDS }).rows) if (r.file.startsWith(pre)) { const a = areaOf(r.file.slice(pre.length), t.rows); by.set(a, (by.get(a) ?? 0) + 1); }
  const called_by = t.ok ? [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, MEANING.areas).map(([area, files]) => ({ area, files })) : null;
  const s = await read.symbols({ state, repo, file: gf, at: g.stamp.commit });
  return { ...base, owns: s.ok === false ? null : ownsOf(s.defs), called_by, owns_why: s.ok === false ? `not known (${s.why})` : null, called_why: t.ok ? null : `not grouped (the area table: ${t.why})` };
}

const filesWord = n => `${n} file${n === 1 ? '' : 's'}`;
/** the printed form, one line a part (the drawer says the same) */
export function meaningLines(m) {
  const head = m.header ? [`What it is for (${m.source})`, ...m.header.text.split('\n').map(l => `  ${l}`.replace(/\s+$/, ''))] : ['this file has no header comment'];
  return [...head, `Owns: ${m.owns === null ? m.owns_why : m.owns.join(', ') || 'no exported name'}`,
    `Called by: ${m.called_by === null ? m.called_why : m.called_by.map(x => `${x.area} (${filesWord(x.files)})`).join(', ') || 'no file imports it'}`].join('\n');
}

/** `norn code meaning <file> [--json]`; o.where(flags) -> { project, state }; shaOf(state): the index's sha (none: HEAD) -> exit code */
export async function meaningCmd(argv, { out, err, where, shaOf }) {
  const f = { _: [] }; let w;
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') f.json = true;
      else if (['--project', '--state', '--repo'].includes(a)) { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); f[a.slice(2)] = argv[++i]; }
      else if (a.startsWith('--')) throw new Error(`unexpected ${a}`);
      else f._.push(a);
    }
    if (f._.length !== 1) throw new Error(f._.length ? 'meaning takes one file' : 'meaning needs a file');
    w = where(f);
  } catch (e) { err('error: ' + e.message); err(MEANING_USAGE); return 2; }
  const repo = f.repo || (w.project?.root ? projectHome(w.project) : process.cwd());
  const m = await meaningOf({ state: w.state, repo, file: f._[0].replace(/\\/g, '/').replace(/^\.\//, ''), sha: shaOf(w.state) });
  out(f.json ? JSON.stringify(m) : meaningLines(m));
  return 0;
}
