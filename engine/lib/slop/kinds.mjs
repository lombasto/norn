// SloppaChoppa stage C (RM-45; audit REPORT sec. 3 rows 1, 3, 4, 7 and sec. 6): the engine-only detectors - dup (K9), exports
// (K4), refs (R2), the dependency lock of `imports` (K20), companion (K27), hotpath (HP1), growth (G1-G4) - the ONE lint run per tool behind the
// kind lint, and the ONE ast-grep scan behind the kind ast (slop-langs SPEC 3.4). Each is
// (rule, ctx) -> { head: [finding], base: [finding] | null } as check.mjs's DETECT table; ctx carries git, the texts, the trees
// and the file filter, so this module imports nothing of check.mjs (growth reads the measure through fnmeasure.mjs, pure on texts).
import path from 'node:path';
import crypto from 'node:crypto';
import { PARSE } from './tools.mjs';
import { LINTERS, packOf, masked, commentsIn } from './lang/index.mjs';
import { readSignals } from '../codesignals.mjs';
import { placeOf } from '../advisory.mjs';
import { graphAt, symbols, defsByHash, references, callers } from '../codegraph.mjs';
import { CODE, classify, exportsOf, helpers, isJs, isReason, lineAt, lineText, norm, usesOf } from './scan.mjs';
import { measured, pairDiff, codeLines } from './fnmeasure.mjs';
import { classOf } from './classes.mjs';

const SIDE_KEY = { head: 'path', base: 'old' };
/** the diff's entries a rule reads on one side: [{ e, file (that side's path), text }] */
function sideFiles(rule, ctx, side, keep = () => true) {
  const key = SIDE_KEY[side], es = ctx.entries.filter(e => e.status !== 'D' && e[key] && ctx.inFiles(rule, e.path) && keep(e));
  const texts = ctx.texts(side, es.map(e => e[key]));
  return es.map((e, k) => ({ e, file: e[key], text: texts[k] })).filter(x => x.text !== null && x.text !== undefined);
}
const both = fn => ({ head: fn('head'), base: fn('base') });

// ---------- lint: one run per tool and side over the touched files of every lint rule of the check ----------
// own: a rule whose tool reads that rule's own file per side (SARIF, fromFile): its run is its alone, and the file names each side's paths
function lintSide(ctx, side, tool, own = null) {
  const memo = ((ctx.lint ||= {})[own ? `${tool}:${own.id}` : tool] ||= {});
  if (side in memo) { if (memo[side] instanceof Error) throw memo[side]; return memo[side]; }
  try {
    const rules = own ? [own] : ctx.lintRules.filter(r => r.tool === tool), texts = new Map(), cfg = rules.find(r => r.config)?.config, t = LINTERS[tool];
    const names = new Map();   // the path the tool names -> the head's path (own: the side's path, a rename)
    // RM-26 S6: ESLint's base side lints only the files with a head finding: a base finding counts only against a head one of its
    // file (pairFindings), and the core rules (no plugin, eslint.config.mjs) read one file at a time
    const at = tool === 'eslint' && !own && side === 'base' ? lintSide(ctx, 'head', tool) : null;
    for (const r of rules) for (const x of sideFiles(r, ctx, side)) if (!at || at.has(x.e.path)) { texts.set(x.e.path, x.text); names.set(own ? x.file : x.e.path, x.e.path); }
    if (!texts.size) return (memo[side] = new Map());
    // SPEC 3.1: both sides lint under the repo config of the MERGE BASE (a branch cannot weaken the gate nor run code in it)
    const id = rules.map(r => r.id).join('+'), run = tool === 'eslint' ? { id, kind: 'lint', tool, rules: Object.assign({}, ...rules.map(r => r.rules)), config: ctx.config ?? (cfg ? ctx.text('base', cfg) : null) }
      : { id, kind: 'lint', tool, git: ctx.gitDir(), head: ctx.head, base: ctx.base, log: rules.find(r => r.log)?.log, scan: rules.find(r => r.scan)?.scan, select: [...new Set(rules.flatMap(r => r.select || []))], configs: t.configs?.([...texts.keys()], ctx.tree('base'), f => ctx.text('base', f)) };
    const raw = ctx.tool(run, side, { texts, dir: ctx.repo }), by = new Map();
    if (raw === null) return (memo[side] = null);
    for (const y of t.parse(raw, [...names.keys()])) { const x = { ...y, file: names.get(y.file) }; if (texts.has(x.file)) (by.get(x.file) || by.set(x.file, []).get(x.file)).push(x); }
    return (memo[side] = by);
  } catch (e) { memo[side] = e; throw e; }
}
/**
 * a lint rule's sub-rule -> { sub, level, shadow }: levels by name, then by the tool's own level of the finding (SARIF: error, warning,
 * note, none), `*` for the rest; shadow_rules by name, `*` = every one levels does not name
 */
const subLevel = (rule, sub, toolLevel) => ({ sub, level: rule.levels?.[sub] ?? rule.levels?.[toolLevel] ?? rule.levels?.['*'] ?? rule.level,
  shadow: (rule.shadow_rules || []).includes(sub) || (!(sub in (rule.levels || {})) && (rule.shadow_rules || []).includes('*')) });
const TESTS_ONLY = 'tests-only export';
/** the kinds of finding a rule's data gives a level or a watch by name, '*' (every other one) first: a lint rule's sub-rules, K4's test-only exports */
export const kindsOf = rule => [...new Set(['*', ...Object.keys(rule.levels || {}), ...(rule.shadow_rules || [])]), ...(rule.tests_level ? [TESTS_ONLY] : [])];
/** the languages whose files a rule that is on only watches (its shadow_langs) | null */
export const watchedIn = rule => (!rule.shadow && rule.shadow_langs?.length ? rule.shadow_langs : null);
/** what the findings of each kind get, by the same reading as the detectors -> [{ sub, level, shadow }] */
export const kindLevels = (rule, kinds = kindsOf(rule)) => kinds.map(k => (k === TESTS_ONLY ? { sub: k, level: rule.tests_level, shadow: false } : subLevel(rule, k)));
export function lint(rule, ctx) {
  const got = both(side => {
    const by = lintSide(ctx, side, rule.tool, LINTERS[rule.tool]?.fromFile ? rule : null);
    // a tool read from the head's log (clippy): no log is no evidence - a WARN, not a pass and not a hold (CI still gates it)
    if (by === null) return side === 'head' && rule.source === 'log' ? [{ file: '*', line: 0, snippet: 'no-evidence', msg: `no ${rule.tool} evidence for this head (no log at ${rule.log.join(', ')})`, ...subLevel(rule, 'no-evidence') }] : null;
    return sideFiles(rule, ctx, side).flatMap(({ e, text }) => (by.get(e.path) || []).flatMap(x => {
      // a file that does not parse has no lint findings: it is ONE BLOCK, of the first held lint rule that reads it (SPEC 1.3 F6, 3.4: LJ/parse)
      const f = x.rule === PARSE ? (ctx.lintRules.find(r => !r.shadow && ctx.inFiles(r, e.path)) === rule ? { msg: `does not parse: ${x.msg}`, level: rule.levels?.[PARSE] ?? 'BLOCK', sub: PARSE } : null)
        : { msg: x.msg, ...subLevel(rule, x.rule, x.level) };
      // quote: false (a secrets scan): the line is never quoted - the fingerprint takes its hash, so a waiver still follows the line
      return f ? [{ file: e.path, line: x.line, snippet: rule.quote === false ? `${x.rule} line ${crypto.createHash('sha256').update(lineText(text, x.line)).digest('hex').slice(0, 16)}` : lineText(text, x.line) + ' ' + x.msg, ...f }] : [];
    }));
  });
  // SPEC 3.1 / Q12: an edit to the lint config is a finding of its own; the waiver is the owner approving the rule change
  // (ESLint: the rule's config file; ruff: a [tool.ruff] table or ruff.toml; clippy: clippy.toml or a [lints] table - not the rest of the file)
  const cfgOf = (side, f) => (f ? LINTERS[rule.tool].configOf(rule, f, () => ctx.text(side, f)) ?? null : null);
  if (got.head) for (const e of ctx.entries) if (cfgOf('base', e.old) !== cfgOf('head', e.status === 'D' ? null : e.path))
    got.head.push({ file: e.path, line: 0, snippet: 'config-changed', msg: `${e.path} changed: the check lints with the merge base's config; the owner approves a rule change (a waiver)`, ...subLevel(rule, 'config-changed') });
  // a tool read at both sides (SARIF) with no file for the merge base: every head result counts as new, and the check says so once
  if (LINTERS[rule.tool]?.fromFile && got.base === null && got.head?.some(f => f.sub !== 'no-evidence'))
    got.head.push({ file: '*', line: 0, snippet: 'no-base', msg: `no ${rule.tool} file for the merge base ${ctx.base.slice(0, 12)} (none at ${rule.log.join(', ')}): every result on a touched file counts as new`, ...subLevel(rule, 'no-base') });
  return got;
}

// ---------- ast (slop-langs SPEC 3.4): ONE ast-grep scan per side over the touched files of every ast rule of the check ----------
// a rule's `match` is ast-grep's own data keyed by pack id; each entry runs as <rule>.<pack>.<n>.<language> for the languages present
const AST_ID = /^(.+)\.(\w+)\.(\d+)\.(\w+)$/;
function astSide(ctx, side) {
  const memo = (ctx.ast ||= {});
  if (side in memo) { if (memo[side] instanceof Error) throw memo[side]; return memo[side]; }
  try {
    const texts = new Map(), rules = [];
    for (const r of ctx.astRules) {
      const langs = new Map();
      for (const x of sideFiles(r, ctx, side)) {
        const p = packOf(x.e.path), lang = p && r.match[p.ID] && p.astLang(x.e.path);
        if (lang) { texts.set(x.e.path, x.text); langs.set(`${p.ID}.${lang}`, [p.ID, lang]); }
      }
      for (const [pack, lang] of langs.values()) r.match[pack].forEach((m, n) => rules.push({ id: `${r.id}.${pack}.${n}.${lang}`, language: lang, rule: m.rule, ...(m.constraints ? { constraints: m.constraints } : {}) }));
    }
    if (!rules.length) return (memo[side] = new Map());
    const raw = ctx.tool({ id: ctx.astRules.map(r => r.id).join('+'), kind: 'ast', tool: 'ast-grep', rules }, side, { texts, dir: ctx.repo }), by = new Map();
    if (raw === null) return (memo[side] = null);
    for (const x of JSON.parse(raw)) if (texts.has(x.file)) (by.get(x.file) || by.set(x.file, []).get(x.file)).push(x);
    return (memo[side] = by);
  } catch (e) { memo[side] = e; throw e; }
}
/**
 * an ast rule's findings: its own entries' matches, less those whose lines carry a reason comment (K2's test: the comment says what
 * happens next), with the matched token (key: match, K21). A language in shadow_langs is shadow: the rule id stays, so the snippet
 * (line + "<rule>: <message>") and every JS fingerprint and waiver stay valid.
 */
export function ast(rule, ctx) {
  return both(side => {
    const by = astSide(ctx, side);
    if (by === null) return null;
    return sideFiles(rule, ctx, side).flatMap(({ e, text }) => (by.get(e.path) || []).flatMap(x => {
      const [, id, pack, n] = AST_ID.exec(x.ruleId) || [], m = id === rule.id && rule.match[pack]?.[n];
      if (!m || (rule.reason && isReason(commentsIn(text, x.line, x.endLine, e.path), rule.reason).ok)) return [];
      const tok = rule.key === 'match' && new RegExp(rule.token || '[\\s\\S]+').exec(x.text);
      if (rule.key === 'match' && !tok) return [];
      return [{ file: e.path, line: x.line, snippet: `${lineText(text, x.line)} ${rule.id}: ${m.message}`, msg: m.message, ...(tok ? { token: tok[1] ?? tok[0] } : {}),
        ...((rule.shadow_langs || []).includes(pack) ? { shadow: true } : {}) }];
    }));
  });
}

// ---------- the code graph's symbols (slop-langs S6): K4 / K9 in Python, Rust and TypeScript read docs/code-graph.md's reader, never a
// second parser; JavaScript keeps its own scan (parity). No graph or no answer: the rule could not run (thrown), never a guess ----------
const viaGraph = f => ['py', 'rs', 'ts'].includes(packOf(f)?.ID);
const shadowOf = (rule, f) => ((rule.shadow_langs || []).includes(packOf(f)?.ID) ? { shadow: true } : {});
const sure = r => { if (r.ok === false) throw new Error(`code graph: ${r.why}`); return r; };
const atOf = (ctx, side) => (side === 'head' ? ctx.head : ctx.base);
/** file -> Def[] of the side for many files in ONE norn-code run (symbols({ files })); a file the graph cannot answer is the rule's error */
function defsOf(ctx, side, files) {
  if (!files.length) return new Map();
  const rows = sure(symbols({ state: ctx.state || null, repo: ctx.repo, files, at: atOf(ctx, side) })).files;
  return new Map(files.map(f => [f, sure(rows[f] || { ok: false, why: `no answer for ${f}` }).defs]));
}
/** the files of a list the side's graph holds as first-party code (a language, not excluded as vendored / generated) */
function graphFiles(ctx, side, files) {
  if (!files.length) return [];
  const g = sure(graphAt({ state: ctx.state || null, repo: ctx.repo, at: atOf(ctx, side) }));
  return files.filter(f => g.files.get(f)?.lang && !g.files.get(f).excluded);
}

// ---------- dup (K9): a new one-statement helper whose body another module of the same group already has ----------
// places (doc-findings-view S6): the helper, then every copy the message counts (the fingerprint stays rule + file + snippet)
const copyPlaces = (file, line, others) => [placeOf(file, line), ...others.map(o => placeOf(o.file, o.line))];
// py / rs / ts: a function or method of at most max_lines lines and min_tokens leaf tokens whose normalised body hash (the graph's
// Def.hash: comments, layout and its own name left out) a definition of another file of the group has; the pool is read only for a candidate
export function dup(rule, ctx) {
  const min = rule.min_chars ?? 20, inRoots = f => rule.roots.some(r => f.startsWith(r));
  const group = f => (rule.groups || []).findIndex(g => ctx.match(g, f));
  const js = both(side => {
    const mine = sideFiles(rule, ctx, side, e => inRoots(e.path) && !viaGraph(e.path));
    if (!mine.length) return [];
    const pool = ctx.tree(side).filter(f => inRoots(f) && !viaGraph(f) && ctx.inFiles(rule, f)), texts = ctx.texts(side, pool), bodies = new Map();
    pool.forEach((f, k) => { for (const h of helpers(texts[k] || '')) if (h.body.length >= min) (bodies.get(h.body) || bodies.set(h.body, []).get(h.body)).push({ file: f, name: h.name, line: h.line }); });
    return mine.flatMap(({ e, file, text }) => helpers(text).filter(h => h.body.length >= min).flatMap(h => {
      const others = (bodies.get(h.body) || []).filter(o => o.file !== file && group(o.file) === group(file));
      return others.length ? [{ file: e.path, line: h.line, value: others.length, snippet: `${h.name} = ${h.body}`, places: copyPlaces(e.path, h.line, others),
        msg: `${h.name} is a copy of ${others[0].name} in ${others[0].file}${others.length > 1 ? ` (+${others.length - 1} more)` : ''}: import that one` }] : [];
    }));
  });
  const helper = d => ['function', 'method'].includes(d.kind) && d.tokens >= (rule.min_tokens ?? 12) && d.end_line - d.line + 1 <= (rule.max_lines ?? 3);
  const graph = side => {
    const mine = sideFiles(rule, ctx, side, e => inRoots(e.path) && viaGraph(e.path)), known = graphFiles(ctx, side, mine.map(x => x.file));
    const defs = defsOf(ctx, side, known), cands = mine.filter(x => defs.has(x.file)).flatMap(x => defs.get(x.file).filter(helper).map(d => ({ ...x, d })));
    if (!cands.length) return [];
    // the pool: every definition of the tree sharing a candidate's hash (ONE defsByHash run), kept when its file is a pool file of the
    // candidates' groups; a capped answer could hide the copy, so it is the rule's error, not a guess
    const groups = new Set(cands.map(c => group(c.file))), inPool = f => inRoots(f) && viaGraph(f) && ctx.inFiles(rule, f) && groups.has(group(f));
    const r = sure(defsByHash({ state: ctx.state || null, repo: ctx.repo, hashes: [...new Set(cands.map(c => c.d.hash))], at: atOf(ctx, side) }));
    if (r.truncated) throw new Error(`code graph: defsByHash cut ${r.truncated} definitions`);
    const bodies = new Map(Object.entries(r.defs).map(([h, ds]) => [h, ds.filter(d => inPool(d.file)).map(d => ({ file: d.file, name: d.name, line: d.line }))]));
    return cands.flatMap(({ e, file, text, d }) => {
      const others = (bodies.get(d.hash) || []).filter(o => o.file !== file && group(o.file) === group(file));
      return others.length ? [{ file: e.path, line: d.line, value: others.length, snippet: `${d.name}: ${norm(lineText(text, d.line))}`, ...shadowOf(rule, e.path), places: copyPlaces(e.path, d.line, others),
        msg: `${d.name} is a copy of ${others[0].name} in ${others[0].file}${others.length > 1 ? ` (+${others.length - 1} more)` : ''}: import that one` }] : [];
    });
  };
  const head = graph('head');   // the base side only tells an old copy from a new one: not read when the head has none
  return { head: [...js.head, ...head], base: [...js.base, ...(head.length ? graph('base') : [])] };
}

// ---------- exports (K4): a new export nobody references (BLOCK) or only tests reference (tests_level) ----------
// py / rs / ts: a top-level definition the graph marks exported (Rust plain pub, Python public / in __all__, TS export) whose name no
// identifier of the search folders names (the graph's references); a use in its own file counts, as in JavaScript
const TOP_KINDS = ['function', 'class', 'struct', 'enum', 'trait', 'const'];
export function exportsKind(rule, ctx) {
  const verdict = (file, name, users, line, extra = {}) => {
    const others = users.filter(f => f !== file);
    if (!others.length) return [{ file, line, snippet: `export ${name}`, ...extra, msg: `export ${name} is referenced nowhere: delete it (an entry loaded by path goes in the rule's entry list)` }];
    if (others.every(f => ctx.match(rule.tests, f))) return [{ file, line, snippet: `export ${name}`, ...extra, level: rule.tests_level, msg: `export ${name} is used by tests only` }];
    return [];
  };
  const entry = (file, name) => (rule.entry || []).some(n => n === name || n === `${file}:${name}`);
  const js = both(side => {
    const mine = sideFiles(rule, ctx, side, e => rule.roots.some(r => e.path.startsWith(r)) && !viaGraph(e.path));
    const cands = mine.flatMap(({ e, file, text }) => exportsOf(text).filter(x => usesOf(text, x.name) < 2   // used in its own file: no finding
      && !entry(e.path, x.name)).map(x => ({ ...x, e, file })));
    if (!cands.length) return [];
    const users = ctx.grepWords(side, [...new Set(cands.map(c => c.name))], rule.search);
    return cands.flatMap(({ name, line, e, file }) => verdict(file, name, users.get(name) || [], line).map(f => ({ ...f, file: e.path })));
  });
  const inSearch = f => !rule.search || rule.search.some(s => f === s || f.startsWith(`${s}/`));
  const graph = (side, only = null) => {
    const mine = sideFiles(rule, ctx, side, e => rule.roots.some(r => e.path.startsWith(r)) && viaGraph(e.path)), known = graphFiles(ctx, side, mine.map(x => x.file));
    const defs = defsOf(ctx, side, known);
    return mine.filter(x => defs.has(x.file)).flatMap(({ e, file }) => defs.get(file)
      .filter(d => d.exported && TOP_KINDS.includes(d.kind) && !entry(e.path, d.name) && (!only || only.has(`${e.path}\0export ${d.name}`)))
      .flatMap(d => {
        const users = sure(references({ state: ctx.state || null, repo: ctx.repo, name: d.name, at: atOf(ctx, side) })).rows.map(x => x.file);
        return users.includes(file) ? [] : verdict(file, d.name, users.filter(inSearch), d.line, shadowOf(rule, e.path)).map(f => ({ ...f, file: e.path }));
      }));
  };
  const head = graph('head');   // the base side asks only the names the head found: an old unused export is no new finding
  return { head: [...js.head, ...head], base: [...js.base, ...(head.length ? graph('base', new Set(head.map(f => `${f.file}\0${f.snippet}`))) : [])] };
}

// ---------- refs (R2): a `norn <verb> [<sub-verb>]` or a repo path that does not exist at that side ----------
// The verbs are the keys of the COMMANDS of every file under rule.cli (engine/bin/cmd/*.mjs), the registry norn.mjs loads, read as text:
// slop reads git sides and cannot import them. An entry starts its own line at two spaces inside `export const COMMANDS = {` ... `\n};`.
// `help` is norn.mjs's own frame, in no module.
function cliAt(rule, ctx, side) {
  const files = ctx.tree(side).filter(f => ctx.match([rule.cli], f)), verbs = new Set(['help']);
  for (const t of ctx.texts(side, files)) for (const m of (/^export const COMMANDS = \{\n([\s\S]*?)^\};/m.exec(t || '')?.[1] || '').matchAll(/^ {2}(?:'([a-z][a-z-]*)'|([a-z][a-z-]*)): \{/gm)) verbs.add(m[1] || m[2]);
  const subs = new Map();   // verb -> the words of its usage line, when that usage starts with a sub-verb (not a <placeholder>)
  for (const l of ctx.grepLines(side, 'usage: norn [a-z][a-z-]* [^\'"`]*', rule.usage_in)) {
    const m = /usage: norn ([a-z][a-z-]*) ([^'"`]*)/.exec(l);
    if (m && /^[a-z]/.test(m[2])) subs.set(m[1], new Set([...(subs.get(m[1]) || []), ...m[2].replace(/\[[^\]]*\]/g, ' ').match(/[a-z][a-z-]*/g)]));
  }
  return { verbs, subs };
}
const PATH_TOKEN = /^(?:\.{1,2}\/)*[\w.-]+(?:\/[\w.-]+)+\.[A-Za-z0-9]{1,8}$/;
export function refs(rule, ctx) {
  return both(side => {
    const mine = sideFiles(rule, ctx, side);
    if (!mine.length) return [];
    const { verbs, subs } = cliAt(rule, ctx, side), tree = new Set(ctx.tree(side)), tops = new Set([...tree].map(f => f.split('/')[0]));
    return mine.flatMap(({ e, file, text }) => {
      const out = [], md = !isJs(file), hit = (i, msg, snippet) => out.push({ file: e.path, line: lineAt(text, i), msg, snippet });
      // commands: a doc's `code spans`; a JS file's strings (UI text, prompts). After an article it is prose ("not a norn command"), not a call
      const spans = md ? [...text.matchAll(/`([^`\n]+)`/g)].map(m => [m.index + 1, m[1]]) : [[0, masked(text, ['string'], file)]];
      for (const [at, s] of spans) for (const m of s.matchAll(/(?<![\w/-])(?<!\b(?:a|an|the|no|every|one) )norn ([a-z][a-z-]*)(?: ([a-z][a-z-]*)(?![\w-]))?/g)) {
        if (!verbs.has(m[1])) hit(at + m.index, `\`norn ${m[1]}\` is not a norn command`, `norn ${m[1]}`);
        else if (m[2] && subs.has(m[1]) && !subs.get(m[1]).has(m[2])) hit(at + m.index, `\`norn ${m[1]} ${m[2]}\` is not a norn command (usage: norn ${m[1]} ${[...subs.get(m[1])].slice(0, 8).join(' | ')} ...)`, `norn ${m[1]} ${m[2]}`);
      }
      // paths: a doc's code spans and relative links, under a top-level folder of the tree (or relative to the doc)
      if (md) for (const m of text.matchAll(/`([^`\s]+)`|\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
        const t = (m[1] || m[2]).replace(/:\d+(?::\d+)?$/, '');
        if (!PATH_TOKEN.test(t) || /^[a-z]+:/i.test(t)) continue;
        const near = path.posix.normalize(path.posix.join(path.posix.dirname(file), t));
        if (!tops.has(t.split('/')[0]) && !tops.has(near.split('/')[0])) continue;
        if (!tree.has(t) && !tree.has(near)) hit(m.index, `${t} does not exist`, `path ${t}`);
      }
      return out;
    });
  });
}

// ---------- imports, the dependency lock (K20): a bare import outside the allow list, a manifest or dependency line, an unlisted vendored file ----------
const SPEC_RE = /^[ \t]*(?:import|export)\s+(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]|\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/gm;
/** the dependency entries of a manifest or lock file: package.json deps, TOML dependency sections and lock packages, one per line otherwise */
export function depsOf(file, text) {
  const base = file.split('/').pop();
  if (base === 'package.json' || base === 'package-lock.json') {
    let j; try { j = JSON.parse(text); } catch { return ['(unparsable) ' + base]; }   // a broken manifest is itself one entry: still new, still held
    const deps = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap(k => Object.entries(j[k] || {}).map(([n, v]) => `${n}@${typeof v === 'string' ? v : v?.version}`));
    return [...deps, ...Object.entries(j.packages || {}).filter(([k]) => k).map(([k, v]) => `${k.replace(/^.*node_modules\//, '')}@${v.version}`)];
  }
  const lines = text.split(/\r?\n/), out = [];
  if (/\.toml$|\.lock$/.test(base) && !/^yarn\.lock$/.test(base)) {
    // list: inside a `dependencies = [ ... ]` array (pyproject); groups: a table of such arrays by name ([project.optional-dependencies],
    // PEP 735's [dependency-groups]); one: Cargo's table of one dependency ([dependencies.glam]), whose keys name it (slop-langs SPEC 4).
    // Own code is no dependency (S4F): a path dependency, and a Cargo package with no source (the crate's own [package], a workspace
    // member in Cargo.lock). held: an entry whose inline table or array runs over lines, read whole as ONE entry
    const cargo = /^Cargo\.(?:toml|lock)$/.test(base), open = s => s.replace(/"(?:[^"\\]|\\.)*"|'[^']*'|#.*$/gm, '').split('').reduce((d, c) => d + ('{['.includes(c) ? 1 : ']}'.includes(c) ? -1 : 0), 0);
    let sec = '', pkg = null, list = false, groups = false, one = null, held = '';
    const endPkg = () => { if (pkg?.name && pkg.version && !(cargo && !pkg.source)) out.push(`${pkg.name}@${pkg.version}`); pkg = null; };
    const endOne = () => { if (one?.kv.length && !one.kv.some(k => /^path =/.test(k))) out.push(`${one.name} = { ${one.kv.join(', ')} }`); one = null; };
    for (const l of lines) {
      const h = !list && !held && /^\s*\[\[?([^\]]+)\]\]?\s*$/.exec(l);
      if (h) {
        endPkg(); endOne(); sec = h[1].trim(); pkg = sec === 'package' ? {} : null;
        groups = /^(?:project\.optional-dependencies|dependency-groups)$/.test(sec);
        const name = /(?:^|\.)(?:[\w-]*-)?dependencies\.(["']?)([\w.-]+)\1$/.exec(sec)?.[2]; one = name ? { name, kv: [] } : null;
        continue;
      }
      if (pkg) { const kv = /^\s*(name|version)\s*=\s*"([^"]*)"/.exec(l); if (kv) pkg[kv[1]] = kv[2]; else if (/^\s*source\s*=/.test(l)) pkg.source = true; continue; }
      const arr = /^\s*(?:dependencies|[\w-]*-dependencies|requires)\s*=\s*\[/.test(l) || (groups && /^\s*["']?[\w.-]+["']?\s*=\s*\[/.test(l));
      if (arr || list) { out.push(...[...l.matchAll(/"([^"]+)"/g)].map(m => m[1])); list = (arr || list) && !/\]\s*(?:#.*)?$/.test(l); continue; }
      if (!held && !(one ? /^\s*[\w-]+\s*=/.test(l) : /dependencies/.test(sec) && /^\s*[\w.-]+\s*=/.test(l))) continue;
      held += (held ? ' ' : '') + l;
      if (open(held) > 0) continue;
      const entry = norm(held); held = '';
      if (one) one.kv.push(entry);
      else if (!/[{,]\s*path\s*=/.test(entry)) out.push(entry);
    }
    endPkg(); endOne();
    return out;
  }
  return lines.map(l => l.replace(/#.*$/, '').trim()).filter(Boolean);
}
export function depLock(rule, ctx) {
  const allowed = s => s.startsWith('.') || s.startsWith('/') || (rule.bare || []).some(a => new RegExp(a).test(s));
  return both(side => {
    const out = [];
    if (rule.bare) for (const { e, text } of sideFiles(rule, ctx, side, e => isJs(e.path) && !ctx.match(rule.vendor?.dirs, e.path))) {   // a vendored file's own imports are the vendor row's business
      const cls = classify(text);
      for (const m of text.matchAll(SPEC_RE)) {
        const spec = m[1] ?? m[2], at = m.index + m[0].search(/\S/), quote = m.index + m[0].lastIndexOf(spec) - 1;
        if (cls[at] !== CODE || cls[quote] !== CODE || allowed(spec)) continue;   // a real import's quote mark is code; one written inside a template is not
        out.push({ file: e.path, line: lineAt(text, at), msg: `bare import '${spec}': Norn runs on Node built-ins only; a package needs the owner's approval (a waiver)`, snippet: `import '${spec}'` });
      }
    }
    const key = SIDE_KEY[side];
    if (rule.manifests) for (const { e, file, text } of sideFiles({ files: rule.manifests, exclude: rule.exclude }, ctx, side)) {
      const deps = depsOf(file, text);   // a manifest that adds no dependency (own [package], path deps only) is own code, not held
      if (deps.length) out.push({ file: e.path, line: 0, msg: `dependency manifest ${file}: needs the owner's approval (a waiver)`, snippet: `manifest ${e.path}` });
      for (const d of deps) out.push({ file: e.path, line: 0, msg: `dependency ${d} in ${file}: needs the owner's approval (a waiver)`, snippet: `dep ${d}` });
    }
    if (rule.vendor) {
      const tree = new Set(ctx.tree(side));
      for (const e of ctx.entries.filter(x => x.status !== 'D' && x[key] && ctx.match(rule.vendor.dirs, x.path) && !ctx.match(rule.exclude, x.path) && path.posix.basename(x.path) !== rule.vendor.table)) {
        let d = path.posix.dirname(e[key]), table = null;
        for (; d !== '.' && !table; d = path.posix.dirname(d)) if (tree.has(`${d}/${rule.vendor.table}`)) table = `${d}/${rule.vendor.table}`;
        const name = path.posix.basename(e[key]);
        if (!table || !(ctx.text(side, table) || '').includes(name)) out.push({ file: e.path, line: 0, msg: `vendored file ${name} has no row in ${table || rule.vendor.table}: pin it (version, source, sha256)`, snippet: `vendor ${e.path}` });
      }
    }
    return out;
  });
}

// ---------- companion (K27, RM-a-62): a changed file whose usual partner (the code signals, docs/code-signals.md) is not in the branch ----------
// Read through the contract's one reader only. The thresholds are the rule's data (min_shared, min_share: at or over the signals' own,
// which already dropped the weaker pairs); partners_exclude drops the lock and generated files a partner list carries. The base side
// has no finding: the merge base's own branch is not this one, so every finding is the branch's.
export function companion(rule, ctx) {
  if (!ctx.state) throw new Error('no project state: the code signals are read from <state>/code/signals.json');
  const s = readSignals(ctx.state);
  if (!s) throw new Error('no code signals stored yet (`norn code history` writes them)');
  const inDiff = new Set(ctx.entries.flatMap(e => [e.path, e.old]).filter(Boolean)), atHead = new Set(ctx.tree('head'));
  const head = ctx.entries.filter(e => e.status !== 'D' && ctx.inFiles(rule, e.path)).flatMap(e => {
    const x = s.files[e.path] ?? (e.old && s.files[e.old]);   // a moved file: the signals know it by its base path
    return (x?.partners || []).filter(p => p.shared >= rule.min_shared && p.share >= rule.min_share && !inDiff.has(p.file) && atHead.has(p.file) && !ctx.match(rule.partners_exclude, p.file))
      .map(p => ({ file: e.path, line: 0, value: p.share, snippet: `companion ${p.file}`, places: [placeOf(e.path), placeOf(p.file)],
        msg: `${e.path} usually changes with ${p.file} (${p.shared} of ${x.landings} landings); ${p.file} is not in this branch (${s.basis} from git at ${s.sha})` }));
  });
  return { head, base: [] };
}

// ---------- hotpath (HP1, RM-b-83): a chain of calls from a dashboard request handler to a process start ----------
// A process start (`calls`: external, no definition to ask the graph for) is found as a call site in the code of the files the branch
// changes, in its innermost definition S; the code graph's callers() walks up from S to a `handlers` definition (nested closures are
// definitions too: createDashboard.serve). A walk is one norn-code run of ~2.4 s on this repo (it resolves the tree's call sites), so
// the kind walks as little as it can: S that IS a handler needs no walk, the head walks only an S on a new start line unless the
// branch newly calls some other name (newNames: then a hop may be the new call), and the base walks only the starts of fresh head chains. A
// chain is fresh when one of its call sites (the start, or a hop) is a new call: on a line the diff adds, in a definition whose added
// lines call that name more often than its removed lines did - so a rewritten route line or a call moved inside serve is not, a call
// moved from a timer into serve is. A chain of old call sites existed before. A start in an unchanged file is reached only through a
// changed file's own start (a batched callers() would let it walk them all). The chain's key is the start, S, the handler and the
// definition the handler calls - never a line. Only sites the graph resolved to one definition (FOLLOW, trust not below bar) are
// followed. A walk cut at the reader's row cap counts to its last whole depth, and a head chain longer than the base's whole depth for
// its start is not judged: a cap never makes a finding new.
// perf-decay D4: a handler `glob:METHOD` (`engine/dash/routes/*.mjs:GET`) is every METHOD entry of a route module's table ('GET /api/x':
// fn). The graph has no definition for a string-keyed arrow (a call written in one has no caller, and serve reaches it through a value),
// so the entry's span is read from the text: a line in it is in the route's scope unless a definition inside the span holds it. A walk
// ends at a call site in a span; a start written in one is a chain of its own (no walk). `reads` (a whole event-log read) is judged at
// depth 1 from the text alone, no walk, so the row cap that blinded the old log-read walk does not apply: a read written in a span, or
// in a definition of the same file that the span names (a call or a value, `ps.map(inbox)`), new by the same newCall rule.
const FOLLOW = new Set(['local', 'import', 'qualified', 'self']), CALLABLE = new Set(['function', 'method']);
const short = d => d.qual.split('#').pop();
const inner = (defs, line) => (defs || []).filter(x => CALLABLE.has(x.kind) && x.line <= line && line <= x.end_line).sort((a, b) => (a.end_line - a.line) - (b.end_line - b.line))[0];
const ROUTE_KEY = /(['"`])([A-Z]+) (\/[^'"`\n]*)\1\s*:/g, OPEN = '([{', CLOSE = ')]}';
/** a file's route entries at a side for the rule's `glob:METHOD` handlers: [{ key: 'GET /api/x', from, to }] (lines; memo per side and file) */
function routeSpans(rule, ctx, memo, side, file) {
  const m = ((memo.spans ||= {})[side] ||= new Map());
  if (m.has(file)) return m.get(file);
  const ways = rule.handlers.map(h => /^(.+):([A-Z]+)$/.exec(h)).filter(x => x && ctx.match([x[1]], file)).map(x => x[2]), text = ways.length ? ctx.text(side, file) : null, out = [];
  if (text) {
    const code = masked(text, ['code'], file), bare = masked(text, ['code', 'string', 'quote'], file);   // bare: no comments, so a key quoted in one is no route
    for (const k of bare.matchAll(ROUTE_KEY)) {
      if (!ways.includes(k[2])) continue;
      let i = k.index + k[0].length, depth = 0;   // the value ends at a `,` of its own depth or the table's closing brace
      for (; i < code.length; i++) { const c = code[i]; if (OPEN.includes(c)) depth++; else if (CLOSE.includes(c) && --depth < 0) break; else if (c === ',' && !depth) break; }
      out.push({ key: `${k[2]} ${k[3]}`, from: lineAt(text, k.index), to: lineAt(text, i) });
    }
  }
  m.set(file, out);
  return out;
}
const spanAt = (rule, ctx, memo, side, file, line) => routeSpans(rule, ctx, memo, side, file).find(s => s.from <= line && line <= s.to);
/** what a line of a changed file runs in: its route entry's key, its innermost definition's qual tail, or null (the top level) */
function scopeOf(rule, ctx, memo, side, file, line) {
  const d = inner(sideDefs(rule, ctx, side, memo).defs.get(file), line), sp = spanAt(rule, ctx, memo, side, file, line);
  return sp && (!d || d.line < sp.from) ? sp.key : d ? short(d) : null;
}
const routeDef = (file, sp) => ({ kind: 'route', name: sp.key, qual: sp.key, file, line: sp.from, end_line: sp.to });
/** head file -> { old: its base path, add: head line -> text, del: base line -> text } (one git diff over the rule's files) */
function hunksOf(rule, ctx) {
  const out = new Map();
  let f = null, a = 0, d = 0, old = null, body = false;   // body: inside a hunk, where "--- x" / "+++ x" are a removed "-- x" / added "++ x"
  for (const l of ctx.diff(rule.files, rule.exclude).split('\n')) {
    if (l.startsWith('diff --git ')) { body = false; f = null; continue; }
    if (!body && l.startsWith('--- ')) { old = l.slice(6); continue; }
    if (!body && l.startsWith('+++ ')) { f = l === '+++ /dev/null' ? null : out.get(l.slice(6)) || out.set(l.slice(6), { old, add: new Map(), del: new Map() }).get(l.slice(6)); continue; }
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l);
    if (h) { d = Number(h[1]); a = Number(h[2]); body = true; continue; }
    if (!f || !body || l.startsWith('\\')) continue;
    if (l.startsWith('+')) f.add.set(a++, l.slice(1)); else if (l.startsWith('-')) f.del.set(d++, l.slice(1)); else { a++; d++; }
  }
  return out;
}
/** a side's changed files -> { texts: file -> text, defs: file -> Def[] } in one norn-code run (memo: once a side); a file the graph
 *  does not index (excluded, not a language it reads) has no definition to hold a start */
function sideDefs(rule, ctx, side, memo) {
  if (memo[side]) return memo[side];
  const mine = sideFiles(rule, ctx, side, e => isJs(e.path)), rows = mine.length ? sure(symbols({ state: ctx.state || null, repo: ctx.repo, files: mine.map(x => x.file), at: atOf(ctx, side) })).files : {};
  return (memo[side] = { texts: new Map(mine.map(x => [x.file, x.text])), defs: new Map(mine.filter(x => rows[x.file]?.defs).map(x => [x.file, rows[x.file].defs])) });
}
/** the starts of a side: each changed file's definition holding a process start (top level: none), keyed file:qual; asked: only these keys */
function hotStarts(rule, ctx, side, memo, asked) {
  const re = new RegExp(String.raw`(?<![\w$])(?<!function\s+)(${rule.calls.map(c => c.replace(/\W/g, '')).join('|')})\s*\(`, 'g');
  if (!memo[side] && !sideFiles(rule, ctx, side, e => isJs(e.path)).some(x => x.text.match(re))) return [];   // no start in the text: no norn-code run (~3 s of spawns)
  const want = k => !asked || asked.has(k), at = new Map(), { texts, defs } = sideDefs(rule, ctx, side, memo);
  for (const [file, ds] of defs) for (const m of masked(texts.get(file), ['code'], file).matchAll(re)) {
    const line = lineAt(texts.get(file), m.index), sp = spanAt(rule, ctx, memo, side, file, line), d0 = inner(ds, line);
    const d = sp && (!d0 || d0.line < sp.from) ? routeDef(file, sp) : d0, k = d && `${file}:${short(d)}`;   // a start written in a route entry: the route is its S
    if (d && want(k)) (at.get(k) || at.set(k, { key: k, def: d, sink: m[1], file, lines: [] }).get(k)).lines.push(line);
  }
  return [...at.values()];
}
/** a call of `name` (a name, or a `reads` pattern), or with ref any use of it as a value too (`ps.map(inbox)`; not a key `inbox:`) */
const callRe = (name, ref) => new RegExp(ref ? String.raw`(?<![\w$.])${name.replace(/[$]/g, '\\$&')}(?![\w$]|\s*:)` : String.raw`(?<![\w$])${name.replace(/[$]/g, '\\$&')}\s*\(`, 'g');
/** is the call of `name` at head file:line a new call (see the header): its scope's added lines call it more often than its removed lines did */
function newCall(rule, ctx, memo, hunks, file, line, name, ref = false) {
  const h = hunks.get(file);
  if (!h?.add.has(line)) return false;
  const re = callRe(name, ref), at = scopeOf(rule, ctx, memo, 'head', file, line);
  const n = (lines, side, f) => [...lines].reduce((k, [l, t]) => k + (scopeOf(rule, ctx, memo, side, f, l) === at ? (t.match(re) || []).length : 0), 0);
  return n(h.add, 'head', file) > (h.del.size ? n(h.del, 'base', h.old) : 0);
}
/** the names other than a start that the head newly calls (newCall at an added line inside a definition): a chain fresh by a hop is
 *  fresh by a call of one of them. None: only a start with a new start line can head a fresh chain, so no other start is walked */
const NOT_CALLS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'await', 'new', 'super', 'import']);
function newNames(rule, ctx, memo, hunks) {
  const out = new Set(), re = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(|\.([A-Za-z_$][\w$]*)\s*\(/g;
  for (const [file, h] of hunks) for (const [l, t] of h.add) for (const m of t.matchAll(re)) {
    const name = m[1] || m[2];
    if (!out.has(name) && !NOT_CALLS.has(name) && !rule.calls.includes(name) && scopeOf(rule, ctx, memo, 'head', file, l) && newCall(rule, ctx, memo, hunks, file, l, name)) out.add(name);
  }
  return out;
}
/** one start's callers() rows -> { top (its whole depth), reach: [{ path: [S, ..., the definition the handler calls], sites: [{ x: a hop's call site, to: its callee }], x: the handler's,
 *  h: { name, key } the handler's (hOf: a route entry holding the call site, or a handler definition calling) }] } */
function walkUp(r, depth, hOf) {
  const top = r.truncated ? Math.max(0, ...r.rows.map(x => x.depth)) - 1 : depth, up = new Map();
  for (const x of r.rows) if (x.depth <= top && FOLLOW.has(x.how) && x.candidates === 1 && x.trust !== 'below bar') (up.get(x.targets[0]) || up.set(x.targets[0], []).get(x.targets[0])).push(x);
  const seen = new Set([r.symbol.id]), reach = [];
  for (let front = [{ path: [r.symbol], sites: [] }]; front.length;) {
    const next = [];
    for (const { path: p, sites } of front) for (const x of up.get(p.at(-1).id) || []) {
      const h = hOf(x);
      if (h) reach.push({ path: p, sites, x, h });
      else if (x.caller && !seen.has(x.caller.id)) { seen.add(x.caller.id); next.push({ path: [...p, x.caller], sites: [...sites, { x, to: p.at(-1) }] }); }   // no caller: the top level or a route of no handler
    }
    front = next;
  }
  return { top, reach };
}
/** one reach of start s -> its chain { start, edges, fresh (isNew: a new call on it), file, line, snippet, msg } */
function chainOf(s, { path, sites, x, h, line }, isNew) {
  const names = [...(x ? [h.name] : []), ...[...path].reverse().map(d => d.name)], hops = [...sites, ...(x ? [{ x, to: path.at(-1) }] : [])];
  return { start: s.key, edges: path.length - (x ? 0 : 1),
    fresh: (x ? s.lines : [line]).some(l => isNew(s.file, l, s.sink)) || hops.some(y => isNew(y.x.file, y.x.line, y.to.name)),
    file: x ? x.file : s.file, line: x ? x.line : line, snippet: `${s.sink} in ${short(path[0])} from ${x ? h.key : short(path[0])} via ${x ? short(path.at(-1)) : '(direct)'}`,
    msg: `${[...names, s.sink].join(' -> ')}: a dashboard request waits on it; move it to a refresher and read its cached result` };
}
/** a side's chains (chainOf; fresh judged on the head only) and each start's whole depth */
function hotSide(rule, ctx, side, memo, hunks, asked = null) {
  const o = { state: ctx.state || null, repo: ctx.repo, at: atOf(ctx, side) }, isH = d => d.kind === 'route' || rule.handlers.includes(`${d.file}:${d.name}`), whole = new Map(), chains = [], once = new Set();
  const hOf = x => { const sp = spanAt(rule, ctx, memo, side, x.file, x.line); return sp ? { name: sp.key, key: sp.key } : x.caller && isH(x.caller) ? { name: x.caller.name, key: short(x.caller) } : null; };
  const isNew = (file, line, name) => side === 'head' && newCall(rule, ctx, memo, hunks, file, line, name);
  let hops = null;   // a walk is a norn-code run (~2-3 s): none that cannot find a fresh chain (asked once, at the first start)
  for (const s of hotStarts(rule, ctx, side, memo, asked)) {
    if (side === 'head' && !isH(s.def) && !s.lines.some(l => isNew(s.file, l, s.sink)) && !(hops ??= newNames(rule, ctx, memo, hunks).size > 0)) continue;
    // S is the handler: the start is in it, one chain per start line and no walk
    const { top, reach } = isH(s.def) ? { top: rule.depth, reach: s.lines.map(l => ({ path: [s.def], sites: [], x: null, line: l })) } : walkUp(sure(callers({ ...o, symbol: s.def.id, depth: rule.depth - 1 })), rule.depth - 1, hOf);
    whole.set(s.key, top);
    for (const c of reach.map(r => chainOf(s, r, isNew))) if (!once.has(`${c.snippet}\0${c.file}:${c.line}`)) { once.add(`${c.snippet}\0${c.file}:${c.line}`); chains.push(c); }   // a chain once per key and call site
  }
  return { whole, chains };
}
/** the head's new whole-log reads (rule.reads) at depth 1 of a route entry: written in its span, or in a definition of the same file that
 *  the span names; text only (see the header). A finding is at the read, or at the span's line that names the definition */
function hotReads(rule, ctx, memo, hunks) {
  const re = new RegExp(String.raw`(?<![\w$])(${(rule.reads || []).join('|')})\s*\(`, 'g'), out = [];
  for (const file of rule.reads ? hunks.keys() : []) {
    const spans = routeSpans(rule, ctx, memo, 'head', file);
    if (!spans.length) continue;
    const text = ctx.text('head', file), code = masked(text, ['code'], file), lines = code.split('\n'), defs = sideDefs(rule, ctx, 'head', memo).defs.get(file) || [];
    const reads = [...text.matchAll(re)].filter(m => code[m.index] !== ' ').map(m => ({ line: lineAt(text, m.index), name: m[1] }));
    const below = defs.map(d => ({ d, r: reads.find(x => inner(defs, x.line) === d), ref: callRe(d.name, true) })).filter(b => b.r);   // the file's definitions holding a read
    const hit = (sp, line, chain, read, via) => out.push({ file, line, snippet: `${read} in ${via} from ${sp.key}`, msg: `${[sp.key, ...chain, read].join(' -> ')}: a dashboard request reads the whole log; read the refresher's cached copy` });
    const atLine = (sp, l) => {   // l runs in route sp: a new read written there, or a name of a definition holding one (new, or its read new)
      for (const r of reads) if (r.line === l && newCall(rule, ctx, memo, hunks, file, l, r.name)) hit(sp, l, [], r.name, '(direct)');
      for (const { d, r, ref } of below) if (!(sp.from <= d.line && d.end_line <= sp.to) && ref.test(lines[l - 1]) && (newCall(rule, ctx, memo, hunks, file, l, d.name, true) || newCall(rule, ctx, memo, hunks, file, r.line, r.name))) hit(sp, l, [d.name], r.name, short(d));
    };
    for (const sp of spans) for (let l = sp.from; l <= sp.to; l++) if (scopeOf(rule, ctx, memo, 'head', file, l) === sp.key) atLine(sp, l);
  }
  return out;
}
export function hotpath(rule, ctx) {
  if (!ctx.entries.some(e => e.status !== 'D' && ctx.inFiles(rule, e.path))) return { head: [], base: [] };
  const memo = {}, hunks = hunksOf(rule, ctx), head = hotSide(rule, ctx, 'head', memo, hunks), cand = head.chains.filter(c => c.fresh), reads = hotReads(rule, ctx, memo, hunks);   // no new call on it: the chain existed before
  if (!cand.length) return { head: reads, base: [] };
  const base = hotSide(rule, ctx, 'base', memo, hunks, new Set(cand.map(c => c.start))), out = c => ({ file: c.file, line: c.line, snippet: c.snippet, msg: c.msg });
  return { head: [...cand.filter(c => c.edges <= (base.whole.get(c.start) ?? Infinity)).map(out), ...reads], base: base.chains.map(out) };
}

// ---------- growth (G1-G4, RM-42 S3): the measure's numbers as rules ----------
// The shadow ratchet lines of SloppaChoppa 2 S4 were printed on 60 % of merges and held none (PLAN section 2): what is left of them
// is three narrow rules, each a number the branch makes, so they are stored, counted, waivable and replayed like every other rule.
// G4 came with the chops (chop.mjs).
// `measure` picks the number (function | file | branch | chop), `threshold` (and the file cap's `grew`) are the params a project may patch.
// A finding is new by its own diff (base null): born or crossing is a change of this branch, never a count a base can share.
const N = new Intl.NumberFormat('en-US');
const textLines = t => (t ? t.split('\n').length - (t.endsWith('\n') ? 1 : 0) : 0);   // git numstat's count, so G3 says the size line's number
const codeEntry = (rule, ctx, e) => e.status !== 'D' && classOf(e.path) === 'code' && ctx.inFiles(rule, e.path);
// the branch's net lines of code: git numstat's added minus deleted, the size line's code number
const codeFiles = (rule, ctx) => ctx.entries.filter(e => classOf(e.path) === 'code' && ctx.inFiles(rule, e.path)), netCode = (rule, ctx) => codeFiles(rule, ctx).reduce((s, e) => s + textLines(e.status === 'D' ? null : ctx.text('head', e.path)) - textLines(ctx.text('base', e.old)), 0);
const GROWTH = {
  // G1: a function born at the threshold or climbing to it (base under it), complexity only; every touched JS code file is measured,
  // so a function moved out of another file pairs with its old self there (pairDiff) and is not "born". A giant that grows is in the series.
  function: (rule, ctx) => {
    const es = ctx.entries.filter(e => isJs(e.path) && classOf(e.path) === 'code');
    if (!es.some(e => codeEntry(rule, ctx, e))) return [];
    const files = measured(es, es.map(e => ctx.text('base', e.old)), es.map(e => (e.status === 'D' ? null : ctx.text('head', e.path))), ctx.tool), P = pairDiff(files), T = rule.threshold;
    return files.flatMap((x, k) => (x.head && ctx.inFiles(rule, x.file) ? x.head.fns : []).flatMap(f => {
      const b = P[k].pairs.get(f);
      if (f.complexity < T || (b && b.complexity >= T)) return [];
      const ex = f.extract && f.extract[1] > f.extract[0] ? `; extract lines ${f.extract[0]}-${f.extract[1]} (its largest nested block)` : '';
      // the fingerprint names the function, not its numbers or its line (a waiver outlives an edit of its body); an unnamed one by its first line
      return [{ file: x.file, line: f.line, msg: `function ${f.name} (${x.file}:${f.line}): complexity ${b ? b.complexity : 'new'} -> ${f.complexity} (${rule.id} at ${T})${ex}`,
        snippet: f.name === '(anonymous)' ? `function (anonymous) ${norm(lineText(x.head.text, f.line))}` : `function ${f.name}` }];
    }));
  },
  // G2: a code file that crosses the cap, or grows by more than `grew` while over it (a file already over that grows a little is the series')
  file: (rule, ctx) => ctx.entries.filter(e => codeEntry(rule, ctx, e)).flatMap(e => {
    const bl = codeLines(ctx.text('base', e.old)), hl = codeLines(ctx.text('head', e.path)), T = rule.threshold;
    return hl > T && (bl <= T || hl - bl > rule.grew) ? [{ file: e.path, line: 0, msg: `file ${e.path}: ${N.format(bl)} -> ${N.format(hl)} code lines (${bl <= T ? 'crossed' : `grew by more than ${rule.grew} over`} the cap of ${N.format(T)}): split it`, snippet: 'file over the cap' }] : [];
  }),
  // G3: the branch's net code lines (the size line's code number) past the threshold: one finding of the branch, file '*'
  branch: (rule, ctx) => {
    const net = netCode(rule, ctx);
    return net > rule.threshold ? [{ file: '*', line: 0, msg: `the branch adds code +${N.format(net)} net lines (past ${N.format(rule.threshold)}): the size line names its areas`, snippet: 'branch net code lines' }] : [];
  },
  // G4: a chop (ctx.chop: runend.mjs projectSlop) that changes the code and takes out less than `threshold` net lines of it. One that changes none has kept its target, a good end
  chop: (rule, ctx) => {
    const net = ctx.chop && codeFiles(rule, ctx).length ? netCode(rule, ctx) : -Infinity;
    return net > -rule.threshold ? [{ file: '*', line: 0, msg: `the brief is a chop, and the branch changes the code by ${net > 0 ? '+' : ''}${N.format(net)} net lines: a chop takes out ${N.format(rule.threshold)} or more`, snippet: 'chop that does not shrink the code' }] : [];
  },
};
export const GROWTH_MEASURES = Object.keys(GROWTH);
export const growth = (rule, ctx) => ({ head: GROWTH[rule.measure](rule, ctx), base: null });
