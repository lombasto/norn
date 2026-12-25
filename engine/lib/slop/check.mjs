// META-SLOP-A (REVIEW-FABLE 3 + 4.1 / 4.2; SPEC 3.4): the run's diff checked against the BLOCK rules. Rules are data files
// (rules/*.json: id, level, kind, the kind's parameters, a fixture with a hit and a near-miss). Only NEW findings count: each
// finding is fingerprinted (rule + file + normalised snippet, SARIF partialFingerprints style) at head and at base, the base path
// carried through git's rename detection, and a head finding is new only when the base had fewer of that fingerprint.
// The check is pure on git: it returns ONE result object; host.mjs is the one writer (holds, reports, waivers applied).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkScratch } from '../scratch.mjs';
import { globToRe } from '../dlvgit.mjs';
import { runTool, PARSE, SCANNERS } from './tools.mjs';
import { norm, lineAt, lineText, isReason, prefix } from './scan.mjs';
import { packOf, PACKS, LINTERS, masked } from './lang/index.mjs';
import { lint, ast, dup, exportsKind, refs, depLock, companion, hotpath, growth, GROWTH_MEASURES, kindsOf, kindLevels, watchedIn } from './kinds.mjs';
import { model, SECRETS_RULE } from './voice.mjs';
import { registerKind, loadRegister, registerFile } from './register.mjs';
import { graphAt, cycles, ALL_KINDS, LOAD_KINDS } from '../codegraph.mjs';
import { readText, readdirS, existsS, prime } from '../fsnap.mjs';
import { waiverFile, rulesCopyFile, parseRulesCopy, renderRulesCopy, RULES_FILE, isObj } from './waivers.mjs';
import { placeOf } from '../advisory.mjs';
import { compileHookRule, hookRulesDir } from '../scope.mjs';
import { atomicWrite } from '../atomic.mjs';
import { loadProject } from '../config.mjs';
import { worktreeList } from '../gitfacts.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RULES_DIR = path.join(HERE, 'rules');
export const LEVELS = ['BLOCK', 'WARN', 'TREND', 'LIST'];
// RM-45 (audit REPORT sec. 6): the parameters a project may patch per kind (overrides.json), and the kinds a project rule
// (P-*.json) may use; a rule's text (patterns, ast match data, its lint rules, the cited ids) is never a param. The engine-only kinds (diff-check, command, dup, exports, refs, register, companion, hotpath, growth, waivers, rulecopy) are code over the whole tree, and
// `command` runs a program: a project file can switch and relevel them, never write one.
export const KIND_PARAMS = {
  'diff-check': [], pattern: ['files', 'exclude', 'in', 'unless', 'shadow_langs'], lint: ['files', 'exclude', 'levels', 'shadow_rules'], shim: ['files', 'exclude'],
  ast: ['files', 'exclude', 'reason', 'shadow_langs', 'allow'], imports: ['roots', 'files', 'exclude', 'forbid', 'bare', 'manifests', 'vendor', 'shadow_langs'], command: [], junk: ['patterns', 'max_bytes', 'allow'],
  dup: ['roots', 'files', 'exclude', 'groups', 'min_chars', 'min_tokens', 'max_lines', 'shadow_langs'], exports: ['roots', 'files', 'exclude', 'search', 'tests', 'tests_level', 'entry', 'shadow_langs'], refs: ['files', 'exclude'],
  model: ['files', 'exclude'], suppress: ['files', 'exclude', 'reason'], register: ['files'], companion: ['files', 'exclude', 'min_shared', 'min_share', 'partners_exclude'], hotpath: ['files', 'exclude', 'depth'], waivers: [], rulecopy: [],
  growth: ['files', 'exclude', 'threshold', 'grew'],   // RM-42 S3: the numbers, never `measure` (which number a rule is)
};
export const PROJECT_KINDS = ['pattern', 'junk', 'imports', 'ast', 'lint'];

// RM-27: every rule, built-in or a project's own, carries its explanation beside its parameters - what was found, why the rule
// exists, what to do - so the CLI, the resume prompt and the Slop page say the same thing; a rule without all three does not load.
export const EXPLAIN = ['what', 'why', 'fix'];
// a rule read from a file a project tool wrote (sarif): source log and its path templates
const readsLog = r => r.source === 'log' && Array.isArray(r.log) && r.log.length > 0 && r.log.every(t => typeof t === 'string');
function checkRule(r, f) {
  if (!r.id || !LEVELS.includes(r.level) || !DETECT[r.kind]) throw new Error(`${f}: a rule needs an id, a level (${LEVELS.join(' | ')}) and a known kind`);
  if (!r.fixture?.hit || !r.fixture?.miss) throw new Error(`${f}: a rule ships with a fixture hit and a near-miss (SPEC 3.4.5)`);
  if (r.kind === 'lint' && (!LINTERS[r.tool] || (r.tool === 'eslint' && !r.rules) || Object.keys(r.rules || {}).some(k => k.includes('/')) || Object.values(r.levels || {}).some(l => !LEVELS.includes(l)))) throw new Error(`${f}: a lint rule names a known tool and its core rules only (no plugin rule: no '/'); levels are ${LEVELS.join(' | ')}`);
  if (r.kind === 'lint' && r.tool === 'sarif' && readsLog(r) === !!SCANNERS[r.scan]) throw new Error(`${f}: a sarif rule reads the file a project tool wrote: source "log" and log (path templates, {git} / {head}), or names a pinned scanner Norn runs (scan: ${Object.keys(SCANNERS).join(' | ')}) - one of the two`);
  if (r.quote !== undefined && (r.kind !== 'lint' || typeof r.quote !== 'boolean')) throw new Error(`${f}: quote (false: a finding never quotes its line) is a lint rule's true / false`);
  if (r.kind === 'pattern' && !patternData(r)) throw new Error(`${f}: a pattern rule's patterns are a list of regexes, or lists by pack id (${Object.keys(PACKS).join(' | ')}); shadow_langs names packs`);
  if (r.kind === 'lint' && r.select !== undefined && (r.tool !== 'ruff' || !Array.isArray(r.select) || !r.select.every(s => typeof s === 'string' && /^[A-Z]+\d*$/.test(s)))) throw new Error(`${f}: select (the ruff rules Norn adds to the project's own) is a ruff rule's list of codes`);
  if (['imports', 'dup', 'exports'].includes(r.kind) && !(r.shadow_langs || []).every(p => PACKS[p])) throw new Error(`${f}: shadow_langs names packs (${Object.keys(PACKS).join(' | ')})`);
  if (r.kind === 'ast' && !astData(r)) throw new Error(`${f}: an ast rule is ast-grep match data (tool ast-grep): see rules/README.md`);
  if (r.kind === 'model' && (typeof r.question !== 'string' || !r.question.trim() || (r.on || []).some(o => !['code', 'tests'].includes(o)))) throw new Error(`${f}: a model rule asks a question in plain words; on lists code and / or tests`);
  if (r.kind === 'hotpath' && !(strings(r.calls) && strings(r.handlers) && r.handlers.every(h => h.includes(':')) && Number.isInteger(r.depth) && r.depth >= 2)) throw new Error(`${f}: a hotpath rule names its calls (names) and handlers (file:name) and a depth of 2 or more`);
  if (r.kind === 'growth' && !(GROWTH_MEASURES.includes(r.measure) && Number.isInteger(r.threshold) && r.threshold > 0 && (r.measure !== 'file' || (Number.isInteger(r.grew) && r.grew >= 0)))) throw new Error(`${f}: a growth rule measures ${GROWTH_MEASURES.join(' | ')} with a whole threshold over 0 (a file rule its grew too)`);
  if (!EXPLAIN.every(k => typeof r.explain?.[k] === 'string' && r.explain[k].trim())) throw new Error(`${f}: a rule explains itself (RM-27): explain.${EXPLAIN.join(' / explain.')} in plain words`);
  if (r.key && r.key !== 'match') throw new Error(`${f}: key is "match" or absent (the line)`);
  return r;
}
// slop-langs SPEC 3.4: tool ast-grep; match { <pack id>: [{ rule, constraints?, message }] } (ast-grep's own keys, passed through);
// shadow_langs names packs of match. Nothing else: a rule of the deleted ESLint selector form (selectors) does not load.
const astData = r => r.tool === 'ast-grep' && !('selectors' in r) && isObj(r.match) && Object.keys(r.match).length > 0
  && Object.entries(r.match).every(([p, ms]) => PACKS[p] && Array.isArray(ms) && ms.length && ms.every(m => isObj(m.rule) && typeof m.message === 'string' && m.message.trim()
    && (m.constraints === undefined || isObj(m.constraints)) && Object.keys(m).every(k => ['rule', 'constraints', 'message'].includes(k))))
  && (r.shadow_langs || []).every(p => p in r.match);
const strings = a => Array.isArray(a) && a.length > 0 && a.every(p => typeof p === 'string');
const patternData = r => (strings(r.patterns) || (isObj(r.patterns) && Object.entries(r.patterns).every(([p, ps]) => PACKS[p] && strings(ps))))
  && (r.shadow_langs || []).every(p => PACKS[p]);
// key: match's allow (K21), a param since slop-langs S2: a project names its own token and env table
const allowData = a => isObj(a) && typeof a.token === 'string' && typeof a.listed_in === 'string' && Object.keys(a).length === 2 && !!new RegExp(a.token);
// rule reads go through fsnap (META-DASH-ASYNC R1): a snapshot lookup inside a dash GET that awaited primeRules, the sync form elsewhere
// a fixture file's text may be a list of parts, joined here: a test key (LS) is never one string in a file of the repo
const joined = fx => fx && Object.fromEntries(Object.entries(fx).map(([k, v]) => [k, ['base', 'head'].includes(k) ? Object.fromEntries(Object.entries(v || {}).map(([p, s]) => [p, Array.isArray(s) ? s.join('') : s])) : v]));
const readRule = file => { const r = checkRule(JSON.parse(readText(file)), path.basename(file)); return { ...r, fixture: { ...r.fixture, hit: joined(r.fixture.hit), miss: joined(r.fixture.miss) } }; };
const jsonNames = (dir, re = /\.json$/) => readdirS(dir).map(d => d.name).filter(f => re.test(f)).sort();
export function loadRules(dir = RULES_DIR) {
  return jsonNames(dir).map(f => readRule(path.join(dir, f)));
}
// doc-findings-view H4b (PLAN-HOMES s.4 "How a guarantor is proposed"): the install step of a project hook rule. The rule file is checked
// as the scope hook loads it (scope.mjs compileHookRule: the schema, then its own fixture - hit hits, miss misses) and refused naming the
// first wrong payload; only a rule that passes is written, to <project folder>/rules/hooks/<id>.json, in mode o.mode (Install off = watch,
// Install on) or its own. The register row's link and the decision are the caller's.
/** projectDir, rule (the PH- JSON), o: { mode? } -> { id, file, mode }; throws naming the rule and its first fault */
export function installHookRule(projectDir, rule, { mode = rule?.mode } = {}) {
  const id = String(rule?.id ?? '');
  if (!/^PH-[\w-]+$/.test(id)) throw new Error(`a hook rule's id must be PH-<name> (letters, digits, - and _): got ${JSON.stringify(rule?.id)}`);
  const j = { ...rule, mode };
  try { compileHookRule(j, id); } catch (e) { throw new Error(e.fixture ? `${id}: the fixture fails: ${e.fixture}` : `${id}: ${e.message}`, { cause: e }); }
  const file = path.join(hookRulesDir(projectDir), `${id}.json`);
  atomicWrite(file, JSON.stringify(j, null, 2) + '\n', { dir: true });
  return { id, file: file.split(path.sep).join('/'), mode };
}
/** read every rule file effectiveRules / explainOf will read into the request snapshot, on fs.promises (the dash Guard) */
export async function primeRules(projectDir = null, dir = RULES_DIR) {
  const own = projectDir ? path.join(projectDir, 'rules', 'slop') : null;
  await prime({ dirs: [dir, ...(own ? [own] : [])], stats: own ? [own] : [] });
  // S7: the register too - a project without one primes its miss, so loadRegister needs no sync read either way
  await prime({ files: [...jsonNames(dir).map(f => path.join(dir, f)), ...(own ? [...new Set([...jsonNames(own).map(f => path.join(own, f)), registerFile(projectDir)])] : [])] });
}

// RM-45: one patch entry checked as the loader checks it (the save checks it the same way, overridePlan), named in the loader's words.
// slop-rules-ui S2: files / exclude are lists of globs - a string loaded and then failed inside every check
const GLOB_LISTS = ['files', 'exclude'];
function checkPatch(id, p, r) {
  const bad = Object.keys(p).filter(k => !['enabled', 'level', 'shadow', 'params'].includes(k));
  if (!r) throw new Error(`overrides.json: no rule ${id}`);
  if (bad.length) throw new Error(`overrides.json ${id}: only enabled, level, shadow and params may change (not ${bad.join(', ')})`);
  const badP = Object.keys(p.params || {}).filter(k => !KIND_PARAMS[r.kind].includes(k));
  if (badP.length) throw new Error(`overrides.json ${id}: ${r.kind} takes the params ${KIND_PARAMS[r.kind].join(', ') || '(none)'} (not ${badP.join(', ')})`);
  for (const k of GLOB_LISTS) if (p.params?.[k] !== undefined && !(Array.isArray(p.params[k]) && p.params[k].every(g => typeof g === 'string' && g))) throw new Error(`overrides.json ${id}: ${k} is a list of globs (got ${JSON.stringify(p.params[k])})`);
  if (p.params?.allow !== undefined && !allowData(p.params.allow)) throw new Error(`overrides.json ${id}: allow is { token (a regex), listed_in (a file) }`);
  if (p.level !== undefined && !LEVELS.includes(p.level)) throw new Error(`overrides.json ${id}: level is one of ${LEVELS.join(' | ')}`);
}
// a rule under its patch entry. A level set for the project is the level of every finding of the rule: each kind its file names takes it (the names stay,
// shadow_rules '*' goes by them), except the kinds the patch's own params give one (levels; K4: tests_level)
function patched(r, { level, params: own, ...p }) {
  const params = own ?? {};
  const levels = { ...r.levels, ...(level && r.levels ? Object.fromEntries(['*', ...(LINTERS[r.tool]?.unparsed ? [PARSE] : []), ...Object.keys(r.levels)].map(k => [k, level])) : {}), ...params.levels };
  return { ...r, ...params, ...(r.levels || params.levels ? { levels } : {}), ...(level ? { level } : {}), ...(level && r.tests_level && !params.tests_level ? { tests_level: level } : {}), ...('shadow' in p ? { shadow: !!p.shadow } : {}), ...('enabled' in p ? { enabled: !!p.enabled } : {}) };
}
/**
 * A project's rules as loaded, the disabled ones too (effectiveRules drops them, ruleTable lists them): the built-ins, the project's own
 * rules (<project folder>/rules/slop/P-*.json, ids P-*, project kinds only) and overrides.json, a sparse patch keyed by id: { enabled,
 * level, shadow, params: { listed params of that kind } }. A patch can switch, relevel or retune a rule, never replace its text.
 * over: the overrides.json text to load instead of the file's (overridePlan's new text); extra: P- rules by id read instead of their
 * file (a proposal Install is about to write).
 * -> { rules (patched), base: Map(id -> the rule as its file has it), patch: Map(id -> its overrides.json entry), over (the text loaded) }
 */
function ruleSet({ projectDir = null, dir = RULES_DIR, over, extra = {} } = {}) {
  const own = projectDir ? path.join(projectDir, 'rules', 'slop') : null, has = own && existsS(own), names = new Set([...(has ? jsonNames(own, /^P-.*\.json$/) : []), ...Object.keys(extra).map(id => `${id}.json`)]);
  const rules = [...loadRules(dir), ...[...names].sort().map(f => {
    const id = f.slice(0, -5), r = Object.hasOwn(extra, id) ? checkRule(extra[id], f) : readRule(path.join(own, f));
    if (r.id !== id || !PROJECT_KINDS.includes(r.kind)) throw new Error(`${f}: a project rule's id is its file name (P-...) and its kind one of ${PROJECT_KINDS.join(', ')}`);
    return r;
  })];
  const base = new Map(rules.map(r => [r.id, r])), of = new Map(base), patch = new Map();
  if (over === undefined) over = has ? readText(path.join(own, 'overrides.json')) : null;
  if (over !== null) {
    for (const [id, p] of Object.entries(JSON.parse(over))) {
      const r = of.get(id);
      checkPatch(id, p, r);
      of.set(id, patched(r, p));
      patch.set(id, p);
    }
  }
  return { rules: [...of.values()], base, patch, over };
}
// slop-rules-ui S4: the rules a published copy (waivers.mjs parseRulesCopy) says - its patch and its P- rules, loaded as the folder's are
const copySet = (copy, dir) => ruleSet({ dir, over: JSON.stringify(copy.overrides), extra: copy.rules });
/** The effective rule set of a project (audit REPORT sec. 6): ruleSet's rules less the disabled ones. copy (slop-rules-ui S4): with no
 * project folder, the published copy (parsed) read at the merge base - the PR job's rules (runend.mjs checkBranch) */
export function effectiveRules({ projectDir = null, dir = RULES_DIR, copy = null } = {}) {
  // S7: K26 reads the project's rule register (its rows enter the rule-set hash: an edited register makes a stored check stale)
  const reg = loadRegister(projectDir);
  return (copy && !projectDir ? copySet(copy, dir) : ruleSet({ projectDir, dir })).rules.filter(r => r.enabled !== false).map(r => (r.kind === 'register' && reg ? { ...r, register: reg } : r));
}

// a rule's level is what its findings get: "BLOCK (no-evidence WARN)" = every finding BLOCK but that kind's; three kinds or more of one level are a number unless full.
// A BLOCK kind in watch says so (it holds nothing), and with langs the languages in watch; 24 December: LR read "WARN", its file's own word, while each of its findings held the merge
function levelText(r, full = false, langs = false) {
  const word = k => (k.shadow && !r.shadow && k.level === 'BLOCK' ? 'BLOCK watch' : k.level), [rest, ...kinds] = kindLevels(r), by = Map.groupBy(kinds.filter(k => word(k) !== word(rest)), word);
  const more = [...[...by].map(([w, ks]) => `${ks.length > 2 && !full ? `${ks.length} kinds` : ks.map(k => k.sub).join(', ')} ${w}`), ...(langs && watchedIn(r) ? [`watch in ${watchedIn(r).join(', ')}`] : [])];
  return word(rest) + (more.length ? ` (${more.join(', ')})` : '');
}
// slop-rules-ui S1 (RM-39): the level with the rule's state - off, BLOCK, or "WARN watch" (shadow: it reports, never holds)
const stateOf = r => (r.enabled === false ? 'off' : r.shadow ? 'watch' : 'on'), levelWord = (r, full) => (r.enabled === false ? 'off' : levelText(r, full, true) + (r.shadow ? ' watch' : ''));
// the three levels in one line (r patched, b as its file has it, pr the PR job's word, null = not run there): a machine rule never runs there
function levelsLine(r, b, patched, pr) {
  const here = levelWord(r), was = levelWord(b, true), job = pr ? `${pr} on the PR job` : 'not on the PR job';
  if (r.id.startsWith('P-')) return `${patched ? `${was} in its file, ` : ''}${here} here, ${job}`;
  if (r.machine) return `${patched ? `${was} built-in, ${here} here` : here}, not on the PR job (it reads this machine)`;
  return patched || pr !== here ? `${was} built-in, ${here} here, ${job}` : levelWord(r, true);
}
/**
 * slop-rules-ui S1 (RM-39): every rule of a project as `norn slop rules` and Slop > Rules show it, a disabled one too. A row: { id, title,
 * kind, source (built-in | project), level (here, levelText), base (its file's), state (on | watch | off), here (the level in words with
 * that state and the languages in watch), patch (the keys overrides.json sets, a param by its name), params (the keys its kind lets a
 * project patch), pr (what the PR job runs; null = not run there), holds (this machine | every check | the PR job), levels (the three in
 * one line), copy (S4: same | differs from slop-rules.json at main; null = no copy), found (distinct new findings in 30 days, its
 * sub-rules' too), waivers (the active ones naming it), handed? (what came of a model rule's findings, host.mjs handedOf) }. The PR job (pr.yml: --ci, no --project) runs
 * the built-ins as their files say, minus the machine rules - or, once the project publishes its copy (S4: copy = its text at main, what a
 * PR's merge base holds), the copy's patch and P- rules. A rule whose folder entry or P- file differs from the copy holds here only until
 * the copy lands; a P- rule only the copy has is a row (off here). checks / waivers / handed / copy are the caller's reads (host.mjs,
 * waivers.mjs, runend.mjs copyAtMain).
 */
export function ruleTable({ projectDir = null, dir = RULES_DIR, checks = [], waivers = [], handed = new Map(), copy = null, now = Date.now() } = {}) {
  const { rules, base, patch } = ruleSet({ projectDir, dir }), since = now - 30 * 864e5, found = new Map(), waived = new Map();
  const top = id => String(id).split('/')[0], add = (m, k, v) => (m.get(k) || m.set(k, new Set()).get(k)).add(v);
  for (const c of checks) if (Date.parse(c.at) >= since) for (const f of c.findings || []) if (!f.unrun) add(found, top(f.rule), f.fp);
  for (const w of waivers) add(waived, top(w.data?.rule), w.id);
  const pub = parseRulesCopy(copy), job = pub && new Map(copySet(pub, dir).rules.map(r => [r.id, r])), own = pub ? ownRules(projectDir) : {};
  const differs = id => !sameJson(patch.get(id) ?? null, pub.overrides[id] ?? null) || (id.startsWith('P-') && !sameJson(own[id] ?? null, pub.rules[id] ?? null));
  const counts = r => ({ found: found.get(r.id)?.size ?? 0, waivers: waived.get(r.id)?.size ?? 0 });
  const rows = rules.map(r => {
    const b = base.get(r.id), p = patch.get(r.id), keys = p ? Object.keys(p).flatMap(k => (k === 'params' ? Object.keys(p.params || {}) : [k])) : [];
    const project = r.id.startsWith('P-'), d = pub && differs(r.id), ran = r.machine ? null : pub ? job.get(r.id) : project ? null : b, pr = ran ? levelWord(ran) : null;
    return { id: r.id, title: r.title ?? '', kind: r.kind, source: project ? 'project' : 'built-in', level: levelText(r), base: levelText(b), state: stateOf(r), here: levelWord(r),
      patch: keys, params: KIND_PARAMS[r.kind] ?? [], pr, holds: (pub ? d || !pr : project || r.machine || keys.length) ? 'this machine' : 'every check', levels: levelsLine(r, b, keys.length > 0, pr),
      copy: pub ? (d ? 'differs' : 'same') : null, ...counts(r), ...(handed.has(r.id) ? { handed: handed.get(r.id) } : {}) };
  });
  const gone = pub ? Object.keys(pub.rules).filter(id => !base.has(id)).map(id => job.get(id)) : [];
  return [...rows, ...gone.map(r => ({ id: r.id, title: r.title ?? '', kind: r.kind, source: 'project', level: levelText(r), base: levelText(r), state: 'off', here: 'off', patch: [], params: KIND_PARAMS[r.kind] ?? [],
    pr: levelWord(r), holds: 'the PR job', levels: `not in the project folder, ${levelWord(r)} on the PR job`, copy: 'differs', ...counts(r) }))];
}

// slop-rules-ui S4 (RM-39, Q-b-158 "copy"): the project's repo, where its published copy goes - project.json's root when it is a git
// checkout; null (a folder with no project.json, a root that is not a checkout) = no copy: the change holds on this machine only, as before
function copyHome(projectDir) {
  let p; try { p = loadProject(path.join(projectDir, 'project.json')); } catch { return null; /* no project.json beside the rules (a bare folder): no repo */ }
  return p.root && existsS(path.join(p.root, '.git')) ? p.root : null;
}
// a project's P- rule files as written (not as loaded: the copy keeps a fixture's parts as the file has them), by id
const ownRules = projectDir => { const own = projectDir && path.join(projectDir, 'rules', 'slop'); return Object.fromEntries((own && existsS(own) ? jsonNames(own, /^P-.*\.json$/) : []).map(f => [f.slice(0, -5), JSON.parse(readText(path.join(own, f)))])); };
// the copy a patch text makes (overridePlan's `after`, the P- files, a rule Install is about to write) -> { file, before, after, changed } | null
function copyPlan(projectDir, after, extra) {
  const home = copyHome(projectDir);
  if (!home) return null;
  const file = path.join(home, RULES_FILE), before = readText(file), ov = JSON.parse(after), rules = { ...ownRules(projectDir), ...extra }, text = renderRulesCopy(ov, rules);
  return { file: file.split(path.sep).join('/'), before, after: text, changed: text !== before && !(before === null && !Object.keys(ov).length && !Object.keys(rules).length) };
}

// slop-rules-ui S2 (RM-39): the one writer of overrides.json - the switch (POST /api/guarantor), `norn slop rule` and a slop proposal's
// Install all write the text this returns (and S4: the copy it carries), so the same change leaves the same bytes. A rule's state in the decision: { state (on | watch
// | off), level (sideLevels), exclude (the patch's list; null = the rule file's own) }
// the one level before and after that the record's guard compares (records.mjs: who may loosen a rule): those of the kind of finding that loses most
function sideLevels(r, nr) {
  const kinds = [...new Set([...kindsOf(r), ...kindsOf(nr)])], to = kindLevels(nr, kinds), down = ([a, b]) => LEVELS.indexOf(b) - LEVELS.indexOf(a);
  return kindLevels(r, kinds).map((k, i) => [k.level, to[i].level]).reduce((x, y) => (down(y) > down(x) ? y : x));
}
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// a rule's entry of overrides.json with a change in it (b = the rule as its file has it): a key that says what the file says leaves the entry
function changedEntry(entry, b, change) {
  const p = { ...entry }, params = { ...p.params };
  const put = (o, k, v, own) => { if (sameJson(v, own)) delete o[k]; else o[k] = v; };
  if (change.state === 'off') { p.enabled = false; delete p.shadow; }
  else if (change.state) { put(p, 'enabled', true, b.enabled !== false); put(p, 'shadow', change.state === 'watch', !!b.shadow); }
  const own = new Set(kindLevels(b).map(k => k.level));
  if (change.level === 'none') delete p.level; else if (change.level !== undefined) put(p, 'level', change.level, own.size === 1 ? [...own][0] : null);
  for (const [k, v] of Object.entries(change.params || {})) { if (v === null) delete params[k]; else put(params, k, v, b[k]); }
  if (Object.keys(params).length) p.params = params; else delete p.params;
  return p;
}
/**
 * one change of one rule's patch, checked, nothing written -> { id, file, from, to, was, now (the same two in the table's words), before (the file's text | null), after (the
 * new text), same (nothing changes), copy (S4: the project's published copy this text makes, slop-rules.json at its repo root - { file,
 * before, after, changed } | null: no repo) }. The caller writes after, then copy.after when changed: one plan, both files. change: { state?: on | watch | off, level?: a level | none (back to the rule file's own, one or one per kind), params?: { key: value | null (back to the rule file's) } }.
 * A key that equals the rule file's value (a level: that all its kinds have) leaves the patch, so changing a rule back leaves no entry. The new text is loaded whole as the
 * loader loads it (its own words: a param the kind does not take, a glob list that is not a list), the patched rule is checked whole
 * (checkRule), and when its params change its own fixture runs (fixtureFault; a level or a switch does not change what it finds).
 * o: { seen: { state?, level? } the page showed (else err.stale), rule: a P- rule Install is about to write }. Throws naming the file.
 */
export function overridePlan(projectDir, id, change = {}, { seen = {}, rule = null } = {}) {
  if (!projectDir) throw new Error('a rule changes in a project folder: name the project');
  const file = path.join(projectDir, 'rules', 'slop', 'overrides.json'), F = file.split(path.sep).join('/'), extra = rule ? { [rule.id]: rule } : {};
  const cur = ruleSet({ projectDir, extra }), r = cur.rules.find(x => x.id === id), b = cur.base.get(id);
  if (!r) throw new Error(`no slop rule ${id}: a built-in id or a project rule P-<name>.json`);
  const was = stateOf(r), stale = m => Object.assign(new Error(`${id} is ${m}: reload the rule list`), { stale: true });
  if (seen.state !== undefined && seen.state !== was) throw stale(`${was} now, not ${seen.state}`);
  if (seen.level !== undefined && seen.level !== levelText(r)) throw stale(`${levelText(r)} now, not ${seen.level}`);
  if (change.state !== undefined && !['on', 'watch', 'off'].includes(change.state)) throw new Error(`${id}: a slop rule is on, watch or off (not ${JSON.stringify(change.state)})`);
  const ov = JSON.parse(cur.over ?? '{}'), p = changedEntry(ov[id], b, change);
  if (Object.keys(p).length) ov[id] = p; else delete ov[id];
  const after = JSON.stringify(ov, null, 2) + '\n', next = ruleSet({ projectDir, extra, over: after }), nr = next.rules.find(x => x.id === id);
  checkRule(nr, `overrides.json ${id}`);
  if (!sameJson(p.params, cur.patch.get(id)?.params)) { const fx = fixtureFault(nr); if (fx) throw new Error(`${F}: overrides.json ${id}: with this patch the rule misses its own fixture: ${fx}`); }
  const [lost, left] = sideLevels(r, nr), side = (x, level) => ({ state: stateOf(x), level, exclude: x.exclude ?? [] });
  return { id, file: F, from: side(r, lost), to: side(nr, left), was: levelWord(r), now: levelWord(nr), before: cur.over, after, same: cur.over === null ? !Object.keys(ov).length : cur.over === after, copy: copyPlan(projectDir, after, extra) };
}
/**
 * slop-rules-ui S2: a rule's own fixture as tests/slop.test.mjs runs it - main = its base files, a branch = its head files, slopCheck with
 * the rule alone -> null | why not ('hit <files> finds nothing' / 'miss <file> finds line n'). Only the kinds code runs alone: a tool
 * rule's answer is recorded (it cannot see a patch), a model rule's is a paid read, a machine rule reads this machine: null for those.
 */
export function fixtureFault(rule) {
  if (rule.tool || rule.kind === 'model' || rule.machine || rule.fixture.hit.signals) return null;
  const run = fx => {
    const repo = mkScratch('slop-fx-'), g = (...a) => gitRun(repo, ['-c', 'user.name=norn', '-c', 'user.email=norn@localhost', '-c', 'core.autocrlf=false', ...a]);
    const put = files => { for (const [f, t] of Object.entries(files || {})) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); } };
    try {
      g('init', '-q', '-b', 'main'); put(fx.base); g('add', '-A'); g('commit', '-q', '--allow-empty', '-m', 'base'); g('checkout', '-q', '-b', 'fx');
      for (const f of Object.keys(fx.base || {})) if (!(f in (fx.head || {}))) fs.rmSync(path.join(repo, f));
      put(fx.head); g('add', '-A'); g('commit', '-q', '--allow-empty', '-m', 'head');
      return slopCheck({ repo, base: 'main', rules: [{ ...rule, enabled: true }], tool: () => null, chop: fx.chop }).findings.filter(f => f.new);
    } finally { fs.rmSync(repo, { recursive: true, force: true }); }
  };
  const hit = run(rule.fixture.hit), unrun = hit.find(f => f.unrun);
  if (unrun) return `it could not run (${unrun.msg})`;
  if (!hit.length) return `hit ${Object.keys(rule.fixture.hit.head || {}).join(', ')} finds nothing`;
  const m = run(rule.fixture.miss).find(f => !f.unrun);
  return m ? `miss ${m.file} finds line ${m.line}` : null;
}

// Hash the selected rules. Namespace the digest: older checks hashed even the machine rules they skipped.
export const rulesHash = (rules = loadRules()) => crypto.createHash('sha256').update('selected-rules:').update(JSON.stringify([...rules].sort((a, b) => (a.id < b.id ? -1 : 1)))).digest('hex').slice(0, 16);

let shipped = null;
/**
 * a rule's { what, why, fix }: a built-in, or a project's own P-* rule read from its file (projectDir); null = no such rule. A lint
 * sub-rule (LJ/no-console) answers with the lint rule's text, or the sub-rule's own (explain.rules[sub]), its fix naming the tool's page.
 */
export function explainOf(id, projectDir = null) {
  const [base, sub] = String(id).split(/\/(.*)/s), f = base.startsWith('P-') && projectDir && path.join(projectDir, 'rules', 'slop', `${base}.json`);
  const r = base.startsWith('P-') ? (f && existsS(f) ? readRule(f) : null) : (shipped ||= new Map(loadRules().map(x => [x.id, x]))).get(base);
  if (!r || !sub) return r?.explain ?? null;
  const { rules = {}, ...own } = r.explain, e = { ...own, ...rules[sub] }, doc = ![PARSE, 'config-changed', 'no-evidence', 'no-base'].includes(sub) && LINTERS[r.tool]?.doc;
  return { what: e.what, why: e.why, fix: doc ? `${e.fix} (${doc(sub)})` : e.fix };
}

// ---------- git ----------
export function gitRun(cwd, args, { input, ok = [0], buffer = false } = {}) {
  const r = spawnSync('git', args, { cwd, input, encoding: buffer ? null : 'utf8', maxBuffer: 1 << 29, windowsHide: true, timeout: 120000 });
  if (r.error) throw r.error;
  if (!ok.includes(r.status)) throw new Error(`git ${args.join(' ')}: ${String(r.stderr).trim()}`);
  return r.stdout;
}
/** the texts of many `rev:path` blobs in ONE git cat-file --batch (null = missing) */
export function blobs(repo, specs) {
  if (!specs.length) return [];
  const buf = gitRun(repo, ['cat-file', '--batch'], { input: specs.join('\n') + '\n', buffer: true });
  const out = [];
  for (let i = 0; i < buf.length;) {
    const nl = buf.indexOf(10, i), head = buf.subarray(i, nl).toString();
    if (head.endsWith(' missing')) { out.push(null); i = nl + 1; continue; }
    const size = Number(head.split(' ')[2]);
    out.push(buf.subarray(nl + 1, nl + 1 + size).toString('utf8'));
    i = nl + 1 + size + 1;
  }
  return out;
}
/** the diff's entries: { status A|M|D|R|C|T, path (head), old (base) } with rename detection */
export const diffEntries = (repo, base, head) => diffRead(repo, base, head).entries;
/** the entries and, with numstat, the head paths git counts as binary (junk's sizes): ONE git diff for both (a spawn is the cost on
 *  Windows). -z --raw records (":modes shas status", then 1 or 2 paths) come first, the numstat records after them */
export function diffRead(repo, base, head, { numstat = false } = {}) {
  const parts = gitRun(repo, ['diff', '--raw', ...(numstat ? ['--numstat'] : []), '-M', '-z', base, head]).split('\0');
  const entries = [];
  let i = 0;
  while (i < parts.length - 1 && parts[i].startsWith(':')) {
    const st = parts[i++].split(' ').at(-1)[0];
    if (st === 'R' || st === 'C') { const old = parts[i++], p = parts[i++]; entries.push({ status: st, path: p, old }); }
    else { const p = parts[i++]; entries.push({ status: st, path: p, old: st === 'A' ? null : p }); }
  }
  return { entries, binary: numstat ? new Set(parts.slice(i).filter(l => /^-\t-\t/.test(l)).map(l => l.slice(4)).filter(Boolean)) : null };
}
// an absolute path -> its path in the repo (relative to any worktree of it: the main checkout or a lane's), or null (outside the repo)
function repoPath(repo) {
  const norm = p => { let r; try { r = fs.realpathSync.native(p); } catch { r = path.resolve(p); } return r.replace(/\\/g, '/').replace(/\/+$/, ''); };   // a short (8.3) or linked spelling
  const ci = s => (process.platform === 'win32' ? s.toLowerCase() : s);
  const roots = worktreeList(gitRun(repo, ['worktree', 'list', '--porcelain'])).map(w => ci(norm(w.path)) + '/');
  return src => { if (!path.isAbsolute(src)) return src; const k = norm(src), r = roots.find(x => ci(k).startsWith(x)); return r ? k.slice(r.length) : null; };   // a relative source is a repo path
}
const treeFiles = (repo, rev) => gitRun(repo, ['ls-tree', '-r', '-z', '--name-only', rev]).split('\0').filter(Boolean);
export const matchAny = (globs = [], f) => globs.some(g => globToRe(g).test(f));

// ---------- fingerprints ----------
export const fingerprint = (rule, file, snippet) => crypto.createHash('sha256').update(`${rule}\0${file}\0${norm(snippet)}`).digest('hex').slice(0, 16);

// ---------- detectors: (rule, ctx) -> { head: [finding], base: [finding] | null } (base null = the tool's output is new by itself) ----------
// finding = { file, line, msg, snippet, level? (this finding's own level), value?, token? (key: match) }
const content = (rule, ctx, fn) => {
  const files = ctx.entries.filter(e => e.status !== 'D' && ctx.inFiles(rule, e.path));
  const scan = (side, key) => files.flatMap(e => { const t = ctx.text(side, e[key]); return t === null ? [] : fn(t, e.path); });
  return { head: scan('head', 'path'), base: scan('base', 'old') };
};

// RM-45: `in` (code | comment | string: the other classes blanked), `unless` (a line that also matches is no finding), `cite`
// (K22: the line must name a record id that resolves to an open item), `key: match` (the matched token, capture 1 or all).
// slop-langs S3 (SPEC 4): `patterns` is one list for every language, or a list per pack id (K12: the code shape is the language's
// syntax; a file whose pack has none is not read); a file of a pack in `shadow_langs` gives shadow findings (a new language, SPEC 5)
export function patterns(rule, text, file, ctx) {
  const pack = packOf(file)?.ID, list = Array.isArray(rule.patterns) ? rule.patterns : rule.patterns[pack] || [];
  if (!list.length) return [];
  const seen = rule.in ? masked(text, rule.in, file) : text, unless = rule.unless && new RegExp(rule.unless), sh = (rule.shadow_langs || []).includes(pack) ? { shadow: true } : {};
  return list.flatMap(p => [...seen.matchAll(new RegExp(p, 'g'))].flatMap(m => {
    const line = lineAt(seen, m.index), lt = lineText(text, line);
    if (unless?.test(lt)) return [];
    if (rule.cite) {
      const ids = lt.match(new RegExp(rule.cite.id, 'g')) || [], state = id => ctx.resolve?.(id);
      if (ids.length && ids.every(id => !ctx.resolve || rule.cite.open.includes(state(id)))) return [];
      return [{ file, line, msg: `${rule.title}${ids.length ? `: ${ids.map(id => `${id} is ${state(id) || 'unknown'}`).join(', ')}` : ''}`, snippet: lt, ...sh }];
    }
    return [{ file, line, msg: rule.title, snippet: lt, ...(rule.key === 'match' ? { token: m[1] ?? m[0] } : {}), ...sh }];
  }));
}

// RM-9 (DIR-2, the CLAUDE.md rule on old names kept alive): K16. The rule's patterns line by line, plus every page whose label does not
// name its id (a page has ONE name: label, id and URL). One finding a line, the first pattern's; each message ends with the rule's fix.
const stem = t => (t.length > 3 ? t.replace(/s$/, '') : t);
/** the label names the id: a part of the id (split on - and _, a plural s dropped) is in the label's letters, or starts like a label
 *  word (4 letters, or the whole part: notify ~ Notifications) */
export const labelNamesId = (id, label) => {
  const low = label.toLowerCase(), l = low.replace(/[^a-z0-9]/g, ''), words = low.split(/[^a-z0-9]+/).filter(Boolean);
  return id.toLowerCase().split(/[-_]/).filter(Boolean).some(t => l.includes(stem(t)) || words.some(w => prefix(w, t) >= Math.min(4, t.length)));
};
const PAIR_RE = /\[\s*(['"])([\w-]+)\1\s*,\s*(['"])([^'"\n]*)\3/y, OBJ_RE = /\{\s*id\s*:\s*(['"])([\w-]+)\1\s*,\s*label\s*:\s*(['"])([^'"\n]*)\3/g;
/** [index, id, label] of each page: { id, label } objects, and the direct [id, label, ...] elements of a list the rule's `pages` names */
function pagesOf(rule, text) {
  const out = [...text.matchAll(OBJ_RE)].map(m => [m.index, m[2], m[4]]);
  for (const m of text.matchAll(new RegExp(rule.pages, 'g'))) {
    let depth = 0, q = null;
    for (let i = m.index + m[0].length - 1; i < text.length; i++) {   // from the list's [ to its matching ]; quotes skipped
      const c = text[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
      if (c === "'" || c === '"' || c === '`') q = c;
      else if (c === '[') { if (++depth === 2) { PAIR_RE.lastIndex = i; const p = PAIR_RE.exec(text); if (p) out.push([i, p[2], p[4]]); } }
      else if (c === ']' && --depth === 0) break;
    }
  }
  return out;
}
export function shimFindings(rule, text, file) {
  const byLine = new Map(), fix = rule.fix;
  const add = (i, msg) => { const line = lineAt(text, i); if (!byLine.has(line)) byLine.set(line, { file, line, msg: `${msg}: ${fix}`, snippet: lineText(text, line) }); };
  for (const p of rule.patterns) for (const m of text.matchAll(new RegExp(p.re, 'g' + (p.flags || '')))) add(m.index, p.msg);
  for (const [i, id, label] of pagesOf(rule, text)) if (!labelNamesId(id, label)) add(i, `page label '${label}' does not name its id '${id}' (a page has one name: label, id and URL)`);
  return [...byLine.values()].sort((a, b) => a.line - b.line);
}

// K10's edges: the code graph (codegraph.mjs) of the side's commit, kept to the edges from the rule's files (roots, files, exclude).
// Layers count the static load-time kinds: a dynamic import, a Python import inside a function and a package's __init__ are no layer
// edge. Cycles run over LOAD_KINDS between the rule's files. No graph (norn-code not built, an index that failed): the rule could not run.
// A finding whose file's pack is in shadow_langs (a new language, slop-langs SPEC 5) is shadow
const LAYER_KINDS = new Set(ALL_KINDS.filter(k => !['dynamic', 'import-local', 'package-init'].includes(k)));
function ruleGraph(rule, ctx, side) {
  const g = graphAt({ state: ctx.state || undefined, repo: ctx.repo, at: side === 'head' ? ctx.head : ctx.base });
  if (!g.ok) throw new Error(`code graph: ${g.why}`);
  const mine = f => rule.roots.some(r => f.startsWith(r)) && matchAny(rule.files, f) && !matchAny(rule.exclude, f) && g.files.has(f);
  return { ...g, edges: g.edges.filter(e => mine(e.from)), mine };
}
/** a cycle member's place line: its first import of another member (doc-findings-view S6: every file the cycle names is a place) */
const cycleLine = (g, c, f) => Math.min(...g.edges.filter(e => e.from === f && c.includes(e.to) && LOAD_KINDS.includes(e.kind)).map(e => e.line));
function layering(rule, ctx, side) {
  const g = ruleGraph(rule, ctx, side), out = [];
  for (const e of g.edges) if (LAYER_KINDS.has(e.kind)) for (const fb of rule.forbid) {
    if (matchAny([fb.from], e.from) && matchAny(fb.to, e.to)) out.push({ file: e.from, line: e.line, places: [placeOf(e.from, e.line), placeOf(e.to)], msg: `${e.from} must not import ${e.to} (${fb.from} -> ${fb.to.join(' | ')})`, snippet: norm(lineText(ctx.text(side, e.from) || '', e.line)) });
  }
  for (const c of cycles({ ...g, edges: g.edges.filter(e => g.mine(e.to)) }, { kinds: LOAD_KINDS }).cycles) out.push({ file: c[0], line: 1, places: c.map(f => placeOf(f, cycleLine(g, c, f))), msg: `import cycle: ${c.join(' -> ')}`, snippet: 'cycle ' + c.join(' ') });
  return out.map(x => ((rule.shadow_langs || []).includes(packOf(x.file)?.ID) ? { ...x, shadow: true } : x));
}

const DETECT = {
  waivers: waiverFile,
  rulecopy: rulesCopyFile,
  'diff-check': (rule, ctx) => {
    const out = gitRun(ctx.repo, ['diff', '--check', ctx.base, ctx.head], { ok: [0, 2] }).split('\n'), head = [];
    for (let i = 0; i < out.length; i++) {
      const m = /^(.+?):(\d+): (.+?)\.?$/.exec(out[i]);
      if (m) head.push({ file: m[1], line: Number(m[2]), msg: m[3], snippet: (out[i + 1] || '').replace(/^\+/, '') + ' ' + m[3] });
    }
    return { head, base: null };
  },
  pattern: (rule, ctx) => content(rule, ctx, (t, f) => patterns(rule, t, f, ctx)),
  shim: (rule, ctx) => content(rule, ctx, (t, f) => shimFindings(rule, t, f)),
  // S3 (SPEC 4.5, the linter-gaming guard): a suppression the file's language pack finds needs a reason on its line (K2's test)
  suppress: (rule, ctx) => content(rule, ctx, (t, f) => (packOf(f)?.suppressions(t) || []).filter(s => !isReason(s.reason, rule.reason).ok)
    .map(s => ({ file: f, line: s.line, msg: rule.title, snippet: lineText(t, s.line) }))),
  lint,
  ast,
  dup,
  exports: exportsKind,
  refs,
  model,
  register: registerKind,
  companion,
  hotpath,
  growth,
  // K10 (roots + forbid: layers and cycles) and K20 (bare / manifests / vendor: the dependency lock), each part when its params are set
  imports: (rule, ctx) => {
    const touched = rule.roots && ctx.entries.some(e => rule.roots.some(r => (e.path || '').startsWith(r) || (e.old || '').startsWith(r)));
    const lay = touched ? { head: layering(rule, ctx, 'head'), base: layering(rule, ctx, 'base') } : { head: [], base: [] };
    const dep = rule.bare || rule.manifests || rule.vendor ? depLock(rule, ctx) : { head: [], base: [] };
    return { head: [...lay.head, ...dep.head], base: [...lay.base, ...dep.base] };
  },
  // the program's output says nothing about the diff by itself (K14: the machine's generated files): a line counts only when the
  // source it names (the `source` group) is a file the diff touches - drift no branch made never holds one (audit D3)
  command: (rule, ctx) => {
    const raw = ctx.tool(rule, 'head', { dir: ctx.repo });
    if (raw === null) return { head: [], base: null };
    const touched = new Set(ctx.entries.flatMap(e => [e.path, e.old]).filter(Boolean)), rel = repoPath(ctx.repo);
    return { head: raw.split(/\r?\n/).flatMap(l => {
      const m = new RegExp(rule.line).exec(l);
      return m && touched.has(rel(m.groups.source)) ? [{ file: m.groups.file, line: 0, msg: m.groups.msg, snippet: l }] : [];
    }), base: null };
  },
  junk: (rule, ctx) => {
    const added = ctx.entries.filter(e => ['A', 'R', 'C'].includes(e.status) && !matchAny(rule.allow, e.path));
    const binary = ctx.binary, head = [];
    for (const e of added) {
      const pat = rule.patterns.find(p => new RegExp(p).test(e.path));
      if (pat) { head.push({ file: e.path, line: 0, msg: `junk name (${pat})`, snippet: e.path }); continue; }
      if (binary.has(e.path)) {
        const size = Number(gitRun(ctx.repo, ['cat-file', '-s', `${ctx.head}:${e.path}`]).trim());
        if (size > rule.max_bytes) head.push({ file: e.path, line: 0, msg: `binary of ${(size / 1048576).toFixed(1)} MB (over ${rule.max_bytes / 1048576} MB)`, snippet: e.path });
      }
    }
    return { head, base: null };
  },
};

/**
 * The new-only step of one rule: its head findings against its base findings -> [result finding]. A head finding is new when the
 * base had fewer of its fingerprint (rule + file, the base path carried through renames, + normalised snippet). key: match
 * (RM-45) fingerprints the matched token tree-wide instead: one finding per token, new only when inBase(token) is false (the token
 * was absent from the whole base tree). A head finding paired with a base one carries the base's value as base_value; a
 * shadow rule's findings are marked shadow (recorded, never held); a model rule's are marked voice (they go to the author of the diff) and
 * keep their whole line, because the branch's next check finds it again by that (voice.mjs quoteCheck).
 */
export function pairFindings(rule, got, { renamed = new Map(), inBase = () => false } = {}) {
  // got.head null: the tool had no output for head (nothing to report)
  const out = [], id = f => (f.sub ? `${rule.id}/${f.sub}` : rule.id), one = (f, fp, isNew, base) => out.push({ rule: id(f), level: f.level || rule.level, file: f.file, line: f.line, msg: f.msg,
    snippet: rule.kind === 'model' ? norm(f.snippet) : norm(f.snippet).slice(0, 200), fp, new: isNew, ...(f.places ? { places: f.places } : {}), ...(f.value !== undefined ? { value: f.value } : {}),
    ...(base?.value !== undefined ? { base_value: base.value } : {}), ...(f.token !== undefined ? { token: f.token } : {}), ...(rule.shadow || f.shadow ? { shadow: true } : {}), ...(rule.kind === 'model' ? { voice: true } : {}) });
  if (rule.key === 'match') {
    const seen = new Set();
    for (const f of got.head || []) if (!seen.has(f.token)) { seen.add(f.token); one(f, fingerprint(rule.id, '*', f.token), !inBase(f.token)); }
    return out;
  }
  const left = new Map();
  for (const f of got.base || []) { const fp = fingerprint(id(f), renamed.get(f.file) || f.file, f.snippet); (left.get(fp) || left.set(fp, []).get(fp)).push(f); }
  for (const f of got.head || []) { const fp = fingerprint(id(f), f.file, f.snippet), b = left.get(fp)?.shift(); one(f, fp, !b, b); }
  return out;
}

/** the pathspecs of a rule's file globs (git's glob magic), its excludes as exclude magic */
const pathspecs = rule => [...(rule.files || ['**']).map(g => `:(glob)${g}`), ...(rule.exclude || []).map(g => `:(glob,exclude)${g}`)];

/**
 * slopCheck({ repo, base, head = 'HEAD', rules, only: [rule ids], tool, resolve, brief, carried, chop, machine, state }) -> the ONE result:
 * { base, head, at, findings: [{ rule, level, file, line, msg, snippet, fp, new, places?, value?, base_value?, token?, shadow?, voice? }],
 *   blocks: [the new BLOCK findings of rules not in shadow], ran: [ids], unasked: [the model rules' ids not asked], files: [the paths the diff changes] }
 * base / head are any revisions (base = the merge base the caller chose). tool(rule, side, { dir, files }) -> raw output | null.
 * resolve(record id) -> its state | null: K22's cited ids (no resolver: an id only has to be named). brief: the run's brief text (the
 * model rules read its Scope and numbered items). carried, chop: what the records know of the branch (runend.mjs projectSlop): the findings
 * [{ rule, file, quote, msg }] it has from its last read, kept while their quote is an added line, and whether it makes a chop (rule G4).
 * The model rules run last: they read the other rules' new findings (their hits). A tool with no voice by design (tool.voice false: a door,
 * a hand check, a landing, a replay) is not asked them: they keep what is carried, and their ids are in unasked - a thing never meant to
 * run is no "could not run" (slop-unrun S1: 23 % of the stored checks were that sentence).
 * machine false: a rule flagged `machine` in its data (it reads this machine's state, K14) is not run - CI and a landing's after-check
 * have no such state to read. state: the project's state folder (K27 reads its code signals there; none = could not run). config: the lint config text both sides use (the replay's candidate; default the merge base's file).
 * A rule whose detector throws is a finding of its own (couldNotRun): no check passes by not checking.
 */
export function slopCheck({ repo, base, head = 'HEAD', rules = loadRules(), only = null, tool = runTool, resolve = null, brief = null, carried = [], chop = false, machine = true, config = null, state = null, now = Date.now() }) {
  // RM-26 S6: one git reader per check - both refs and the common dir in ONE rev-parse; a ref it cannot take (a bad one, a range):
  // each alone through --verify, so the error names it as before
  const sha = r => gitRun(repo, ['rev-parse', '--verify', r + '^{commit}']).trim();
  const one = (() => { try { return gitRun(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir', base + '^{commit}', head + '^{commit}', '--']).split('\n'); } catch { return []; } })();
  const fine = one.length === 5 && /^[0-9a-f]{40,64}$/.test(one[1]) && /^[0-9a-f]{40,64}$/.test(one[2]) && one[3] === '--';
  const B = fine ? one[1] : sha(base), H = fine ? one[2] : sha(head);
  const picked = rules.filter(r => (machine || !r.machine) && (!only || only.includes(r.id))), models = picked.filter(r => r.kind === 'model'), asks = tool.voice !== false;
  const run = [...picked.filter(r => r.kind !== 'model'), ...(asks || carried.length ? models : [])], unasked = asks ? [] : models.map(r => r.id);
  const { entries, binary } = diffRead(repo, B, H, { numstat: run.some(r => r.kind === 'junk') });
  const rev = s => (s === 'head' ? H : B), cache = new Map(), trees = {};
  // the first read of texts takes every text blob of the diff, both sides, and the files the rules name (LJ's config, K21's list, the
  // voice's context) at both, in the same cat-file (most rules read them); one that fails (a diff too big for one buffer) leaves each
  // read to fetch its own. R2's cli is a glob: cliAt reads the files it matches in the tree
  let first = true;
  const named = [...new Set(run.flatMap(r => [r.config, r.allow?.listed_in, ...(r.context || [])]).filter(f => typeof f === 'string'))];
  const read = (s, want) => {
    const all = new Map(want.map(f => [`${s}:${f}`, `${rev(s)}:${f}`])), add = (side, f) => all.set(`${side}:${f}`, `${rev(side)}:${f}`);
    if (first) { for (const e of entries) if (!binary?.has(e.path)) { if (e.status !== 'D') add('head', e.path); if (e.old) add('base', e.old); } for (const f of named) { add('head', f); add('base', f); } }
    const keys = [...all.keys()].filter(k => !cache.has(k));
    try { blobs(repo, keys.map(k => all.get(k))).forEach((t, k) => cache.set(keys[k], t)); } catch (e) { if (!first) throw e; first = false; return read(s, want); }
    first = false;
  };
  const grep = (s, args, spec) => gitRun(repo, ['grep', '-I', ...args, rev(s), '--', ...spec], { ok: [0, 1] }).split('\n').filter(Boolean);
  const findings = [], ran = [];
  // secrets: the project's secrets rule (LS) when it is on, even if `only` leaves it out - the voice withholds its hunks (voice.mjs secretLines)
  const ctx = { repo, base: B, head: H, entries, binary, common: fine ? one[0] : null, tool, resolve, brief, carried, chop, state, found: findings, config, secrets: rules.find(r => r.id === SECRETS_RULE) || null, secretScan: r => lint(r, ctx), lintRules: run.filter(r => r.kind === 'lint'), astRules: run.filter(r => r.kind === 'ast'), modelRules: run.filter(r => r.kind === 'model'),
    diff: (files, exclude) => gitRun(repo, ['-c', 'core.quotepath=off', 'diff', '-U3', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '-M', B, H, '--', ...pathspecs({ files, exclude })]),
    texts: (s, files) => {
      const want = files.filter(f => !cache.has(`${s}:${f}`));
      if (want.length) read(s, want);
      return files.map(f => cache.get(`${s}:${f}`));
    },
    text: (s, f) => (f ? ctx.texts(s, [f])[0] : null),
    tree: s => (trees[s] ||= treeFiles(repo, rev(s))),
    match: matchAny,
    inFiles: (rule, f) => matchAny(rule.files || ['**'], f) && !matchAny(rule.exclude, f),
    // name -> [files] of whole-word uses of the names under the pathspecs (one git grep)
    grepWords: (s, names, spec) => {
      const by = new Map();
      for (const l of grep(s, ['-o', '-w', '-F', ...names.flatMap(n => ['-e', n])], spec)) {
        const rest = l.slice(rev(s).length + 1), i = rest.lastIndexOf(':'), f = rest.slice(0, i), n = rest.slice(i + 1);
        if (!(by.get(n) || by.set(n, []).get(n)).includes(f)) by.get(n).push(f);
      }
      return by;
    },
    // both sides in ONE git grep (each output line "<rev>:<path>\0<match>"), the other side kept for its own call
    grepLines: (s, re, spec) => {
      const k = JSON.stringify([re, spec]), memo = (ctx.greps ||= new Map());
      if (!memo.has(k)) {
        const got = { head: [], base: [] }, revs = B === H ? [H] : [H, B];
        for (const l of gitRun(repo, ['grep', '-I', '-z', '-o', '-E', '-e', re, ...revs, '--', ...spec], { ok: [0, 1] }).split('\n')) {
          const z = l.indexOf('\0'), m = l.slice(z + 1);
          if (z < 0 || !m) continue;
          if (l.startsWith(H + ':')) got.head.push(m);
          if (B === H || !l.startsWith(H + ':')) got.base.push(m);
        }
        memo.set(k, got);
      }
      return memo.get(k)[s];
    },
    gitDir: () => (ctx.common ||= gitRun(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim()),   // the project tools' logs and main checkout
  };
  const renamed = new Map(entries.filter(e => e.old && e.old !== e.path).map(e => [e.old, e.path]));
  for (const rule of run) {
    let got;
    try { got = DETECT[rule.kind](rule, ctx); } catch (e) { findings.push(couldNotRun(rule, e.message.split('\n')[0])); continue; }
    if (got.unrun) findings.push(couldNotRun(rule, got.unrun)); else if (!unasked.includes(rule.id)) ran.push(rule.id);   // a read that could not be made: what the branch carries is still in got
    const inBase = token => grep('base', ['-l', '-F', '-w', '-e', token], pathspecs(rule)).length > 0;
    findings.push(...pairFindings(rule, got, { renamed, inBase }).filter(f => !(rule.key === 'match' && f.new && allowedToken(rule, f.token, ctx))));
  }
  return { base: B, head: H, hash: rulesHash(picked), at: new Date(now).toISOString(), findings, blocks: findings.filter(f => f.new && f.level === 'BLOCK' && !f.shadow), ran, unasked, files: entries.map(e => e.path) };
}
// SPEC 3.4: a rule that could not run is a finding of that rule, so holds, resumes, the doors and waivers treat it as any other: BLOCK,
// except the model voice, which is advisory (WARN: "not read", never a hold), and a growth rule, which holds no more than it does (RM-42
// S3: none holds while owner question Q-b-160 is open; a measure run the PR job cannot install is then a warning, not a stopped merge)
export const couldNotRun = (rule, why) => ({ rule: rule.id, level: rule.kind === 'model' ? 'WARN' : rule.kind === 'growth' ? rule.level : 'BLOCK', file: '*', line: 0, msg: `could not run: ${why}`,
  snippet: 'could-not-run', fp: fingerprint(rule.id, '*', 'could-not-run'), new: true, unrun: true, ...(rule.shadow ? { shadow: true } : {}) });
// key: match + allow { token (regex), listed_in (a file at head) }: a new token that follows the naming rule and is listed there passes (K21)
const allowedToken = (rule, token, ctx) => !!rule.allow && new RegExp(rule.allow.token).test(token) && (ctx.text('head', rule.allow.listed_in) || '').includes(token);

/**
 * SPEC 3.2: a rule retires into the linter only on a replay over the last merged branches of main. Per merge (newest first; its
 * branch = the second parent, from the merge base with the first): the new findings of the old rule beside those of its new form
 * (`as`: rule or sub-rule ids, LJ/no-console), paired by file and line; missed = an old finding with no new one on its line,
 * added = the reverse. config: the candidate lint config text (old branches have none of their own).
 */
export function replay({ repo, old, as, main = 'HEAD', last = 50, rules = loadRules(), config = null, tool = runTool }) {
  const ids = new Set([old, ...as.map(a => a.split('/')[0])]), use = rules.filter(r => ids.has(r.id)), at = f => `${f.file}:${f.line}`;
  const merges = gitRun(repo, ['log', '--merges', '--first-parent', `-n${last}`, '--format=%H %P %s', main]).split('\n').filter(Boolean);
  return merges.map(l => {
    const [sha, p1, p2, ...s] = l.split(' '), base = gitRun(repo, ['merge-base', p1, p2]).trim();
    const r = slopCheck({ repo, base, head: p2, rules: use, tool, config, machine: false }), fresh = r.findings.filter(f => f.new && !f.unrun);
    const was = fresh.filter(f => f.rule === old), now = fresh.filter(f => as.includes(f.rule)), on = xs => new Set(xs.map(at));
    return { merge: sha.slice(0, 8), subject: s.join(' '), as, old: was.map(at), new: now.map(f => `${at(f)} ${f.rule}`),
      missed: was.filter(f => !on(now).has(at(f))).map(at), added: now.filter(f => !on(was).has(at(f))).map(f => `${at(f)} ${f.rule}: ${f.snippet.slice(0, 120)}`),
      unrun: [...r.findings.filter(f => f.unrun).map(f => `${f.rule} ${f.msg}`), ...r.unasked.map(id => `${id} not asked: a replay has no second voice`)],
      found: now.map(f => ({ rule: f.rule, file: f.file, line: f.line, lang: packOf(f.file)?.ID || 'other', fp: f.fp, snippet: f.snippet.slice(0, 120) })) };
  });
}

/** slop-langs SPEC 5: the false-positive budget a rule meets, per language, before the controller lifts its shadow (rules/README "Proving a rule") */
export const PROVE = { BLOCK: { merges: 0.02, real: 0.9 }, WARN: { merges: 0.1 } };

/**
 * The budget of a replay (its rows, newest first): per rule of the new form x language, the merges of the window with a finding of
 * it against PROVE. The rated-real share comes from `ratings` ({ fp: 'real' | 'wrong' }, a person's; a replay cannot rate): BLOCK
 * passes only when every finding is rated, else it is n/a with the unrated listed. A merge the rule could not run on makes both n/a.
 * The languages: each of the rule's packs (match / patterns by pack / shadow_langs) and each a finding has. Nothing here promotes:
 * the controller writes overrides.json.
 */
export function budget(rows, { rules = loadRules(), ratings = {} } = {}) {
  const of = rows.length, found = rows.flatMap((r, i) => r.found.map(f => ({ ...f, at: i }))), out = [];
  const ids = [...new Set([...found.map(f => f.rule), ...rows.flatMap(r => r.as || [])])];
  for (const id of ids) {
    const rule = rules.find(r => r.id === id.split('/')[0]) || {}, mine = found.filter(f => f.rule === id);
    const langs = [...new Set([...Object.keys(rule.match || {}), ...(isObj(rule.patterns) ? Object.keys(rule.patterns) : []), ...(rule.shadow_langs || []), ...mine.map(f => f.lang)])];
    const unrun = rows.filter(r => r.unrun.some(u => u.split(' ')[0] === id.split('/')[0])).length;
    for (const lang of langs) {
      const fs_ = mine.filter(f => f.lang === lang), merges = new Set(fs_.map(f => f.at)).size, rated = fs_.filter(f => ratings[f.fp] === 'real' || ratings[f.fp] === 'wrong');
      const real = rated.filter(f => ratings[f.fp] === 'real').length, unrated = fs_.filter(f => !rated.includes(f));
      const share = merges / (of || 1), na = unrun ? `n/a: could not run on ${unrun} of ${of} merges` : of ? null : 'n/a: no merges in the window';
      const block = na || (share > PROVE.BLOCK.merges ? 'fail' : unrated.length ? `n/a: ${unrated.length} of ${fs_.length} findings not rated` : real >= PROVE.BLOCK.real * fs_.length ? 'pass' : 'fail');
      out.push({ rule: id, lang, merges, of, findings: fs_.length, real, rated: rated.length, unrun, block, warn: na || (share <= PROVE.WARN.merges ? 'pass' : 'fail'), unrated: unrated.map(({ at, ...f }) => f) });
    }
  }
  return out;
}

const pct = (a, b) => (b ? `${Math.round((100 * a) / b)} %` : 'n/a');
/** the budget's text: one line per rule x language, then each unrated finding by fingerprint (the key of the ratings file) */
export const budgetLines = b => b.flatMap(x => [`${x.rule} ${x.lang}: merges ${x.merges} of ${x.of} (${pct(x.merges, x.of)}), real ${x.real} of ${x.findings} (${pct(x.real, x.findings)}): BLOCK ${x.block}, WARN ${x.warn}`,
  ...x.unrated.map(f => `  rate ${f.fp} ${f.file}:${f.line} ${f.snippet}`)]);
