// META-TEND P6 (REPORT s.5.0-5.1): the "Guard" overview - a QUERY over the advisory records every phase already makes (Instructions
// P1 / P3 / P5, Tests, the model advice of P4) and SloppaChoppa's open BLOCK findings. It owns no data: counts per type, the trend
// (the open findings by the day each was first seen, advisory.mjs crossings), the rule ledger summary, and per row the tab that fixes it.
// Pure: the server hands in the views it already builds. Node built-ins only.
import { createHash } from 'node:crypto';
import { CHECKS } from './instrchecks.mjs';
import { HINT_FIX, TIGHTEN_FIX, hintSlopId } from './instructions.mjs';
import { ADVICE_FIX } from './advice.mjs';
import { lintersView } from './slop/linters.mjs';
import { placeOf } from './advisory.mjs';
import { LIVE } from './runchain.mjs';
import { localDay, localMidnight } from './clock.mjs';

/** [type, label, the tab that owns it] in display order */
export const GUARD_TYPES = [['code', 'code', 'runs'], ['tests', 'tests', 'tests'], ['instructions', 'instruction files', 'context'],
  ['memory', 'memory', 'context'], ['rules', 'rules', 'context'], ['docs', 'docs', 'docs'], ['models', 'models', 'spend']];
const SEV_RANK = { high: 0, medium: 1, low: 2, count: 3 };
/** warn level or above: only these warn (the badge, a pop-up); low and count rows are listed, never announced */
export const WARNS = s => s === 'high' || s === 'medium';
const hash = s => createHash('sha1').update(s).digest('hex').slice(0, 10);
const fwd = p => String(p ?? '').replace(/\\/g, '/').toLowerCase();
const RULE_KEY = /^(rule-|enforcement-)/;
// META-UX-BUILD S5 (REPORT s.3): every row carries the kind of fix its check DECLARED (advisory fix.kind, HINT_FIX, TIGHTEN_FIX,
// ADVICE_FIX, SLOP_FIX), its two ways for "your call", and its batch = check + kind; the batch's title is the check's name.
/** SloppaChoppa's open BLOCK findings (norn slop check): fixed on the branch or waived - the owner's call */
export const SLOP_FIX = { kind: 'call', ways: ['Fix it on the branch', 'Waive it (norn rec add waiver)'], title: 'Code checks hold a branch' };
/** META-DOD 2: a refused call - the brief was too narrow (widen Scope) or the guard did its job (leave it) - the owner's call */
export const SCOPE_FIX = { kind: 'call', ways: ['Widen the brief Scope and resume', 'Leave it refused'], title: 'Norn refused a call outside the run scope' };
/** stage F (RM-43): a second-voice finding is rated (thumbs), which gives the rule its precision - nothing to fix or send. no-shim S3b: the row
 *  says what its rule does - a shadow rule (M1, M3-M6) records, a plain WARN (M2 since no-shim S1) warns in the PR; one batch, one title each */
export const VOICE_FIX = {
  shadow: { kind: 'count', title: 'The second voice (shadow): is each finding right?', source: 'SloppaChoppa second voice (shadow: recorded, never holds)' },
  warn: { kind: 'count', title: 'The second voice warns: is each finding right?', source: 'SloppaChoppa second voice (warns in the PR, holds nothing)' } };
/** the batch title of the advisory checks that are not instruction-file checks (those use CHECKS' title) */
const BATCH_TITLE = { 'rule-several-homes': 'A rule with several homes', 'rule-drift-claim': 'Says it is enforced, nothing names by what', 'rule-drift-policy': 'A policy line differs from Settings',
  'rule-drift-marker': 'A marked policy line no Save writes', 'rule-path-unknown': 'A rule names a path git never had', 'rule-drift-path': 'A rule points at code that is gone', 'enforcement-unexplained': 'Hooks and gates no rule explains',
  'rule-repeated': 'Said again: a repeated correction', 'tests-no-new-coverage': 'A test file adds no coverage', 'tests-copy-paste': 'Copy-pasted tests',
  'tests-suite-slower': 'The suite got slower', 'audit-hunk': 'An audit hunk to accept', 'audit-watch': 'After an applied audit hunk', 'never-read': 'Files no session reads' };
/** a refusals row's words on its Slop row: refused or (a watch rule's) would have stopped, its rule id, the reason */
const refusalWords = r => ({ why: `${r.watch ? 'would have stopped' : 'refused'}${r.rule ? ` (${r.rule})` : ''}: ${r.why}`.slice(0, 300), rule: r.rule ?? null, ...(r.watch ? { watch: true } : {}) });
const fixOf = (key, f, title) => ({ kind: f.kind, ...(f.kind === 'call' ? { ways: [...f.ways] } : {}), batch: `${key}|${f.kind}`, title });

/** the type of one Instructions advisory: memory (checks 1, 3-6), rules (P3), else instruction files */
export function insType(a) {
  if (a.phase === 'P3' || RULE_KEY.test(a.key)) return 'rules';
  return CHECKS[a.check]?.family === 'memory' ? 'memory' : 'instructions';
}

/** a SloppaChoppa finding's places: the ones it carries (doc-findings-view S6), else its one file and line (a finding that names no other) */
const codePlaces = f => f.places ?? (f.file ? [placeOf(f.file, f.line)] : []);

/**
 * guardRows({ ins, tests, advice, holds, docs }) -> rows [{ id, type, severity, surface, places, why, source, action, go }] (places: advisory.mjs's,
 * the first is where the fix goes; a code or voice finding has its own and every other it names (K9's copies, K10's cycle, K27's partner), a model card or a refusal none)
 * ins = instructionsView (findings + rules.advisories), tests = testsView, advice = adviceOf (cards), holds = [{ branch, run, lane,
 * blocks }] (slop holds with their OPEN blocks), voice = [{ branch, run, findings }] (host.mjs voiceFindings: the unrated model findings), refusals = scope.mjs refusals (META-DOD 2), docs = the project's docs list [{ i, path }]. go = where it is fixed: { tab, ins?,
 * line?, doc?, jump? }. A finding on a file the Docs tab lists is a docs row (fixed there).
 */
export function guardRows({ ins = null, tests = null, advice = null, holds = [], voice = [], refusals = [], docs = [] } = {}) {
  const out = [], docAt = new Map(docs.map(d => [fwd(d.path), d.i]));
  const fileOf = x => x.places?.find(p => p.file)?.file ?? null, lineOf = x => x.places?.[0]?.line ?? null;
  const rowOf = a => a.row || (ins?.rows || []).find(r => fwd(r.path) === fwd(fileOf(a)))?.id || null;
  // META-UX-BUILD S6 (REPORT s.7): a row on one of the owner's own files (the scan's machine_only rows) says so - Fix all never ticks it for him
  // Norn's own prompts (norn_file: the engine's, shared by every project) are offered the same way: never ticked by a project's Fix all
  const own = new Set((ins?.rows || []).filter(r => r.machine_only || r.norn_file).map(r => fwd(r.path).toLowerCase()));
  const ownerOf = x => (x.owner_file === true || (fileOf(x) && own.has(fwd(fileOf(x)))) ? { owner_file: true } : {});
  const seen = new Set();
  for (const a of [...(ins?.findings || []), ...(ins?.rules?.advisories || [])]) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    const doc = fileOf(a) ? docAt.get(fwd(fileOf(a))) : undefined, row = rowOf(a), line = lineOf(a);
    const type = doc !== undefined ? 'docs' : insType(a);
    const check = /^instr-c\d+$/.test(a.key) ? CHECKS[a.check] : null;
    out.push({ id: a.id, type, severity: a.severity, surface: a.surface, places: a.places, why: a.why, source: a.source, action: a.fix?.action ?? null,
      ...fixOf(a.key, a.fix, check?.title ?? BATCH_TITLE[a.key] ?? a.surface), ...(a.fix?.patch ? { patch: true } : {}), ...ownerOf(a),
      go: doc !== undefined ? { tab: 'docs', doc } : row ? { tab: 'docs', ins: row, ...(line ? { line } : {}) } : { tab: 'context', sub: 'checks' } });
  }
  // the lint's hints and the tightening candidates of the same scan (META-UX-BUILD S5: they moved here from Context's checks page). The scan is kept on disk (instructions-view.json):
  // after an update it can hold a hint of a check this version no longer has, and the Slop page and the header's count fell over it until the next scan
  for (const h of ins?.hints || []) {
    const f = HINT_FIX[h.kind]; if (!f) continue;
    out.push({ id: hintSlopId(h), type: 'instructions', severity: 'low', surface: `hint: ${h.kind}`, places: h.places, why: String(h.text).slice(0, 300),
      source: 'norn instructions (lint, read-only)', action: null, ...fixOf(`hint-${h.kind}`, f, f.title), ...ownerOf(h), go: { tab: 'docs', ins: h.id, ...(lineOf(h) ? { line: lineOf(h) } : {}) } });
  }
  for (const x of ins?.suggest || []) {
    const f = TIGHTEN_FIX[x.class], row = fileOf(x) ? rowOf(x) : null;
    out.push({ id: 'T-' + x.id, type: 'instructions', severity: 'low', surface: `tighten: ${x.class} · ~${x.saved_per_day} tokens / day`, places: x.places, why: `${x.why}: "${String(x.head ?? '').slice(0, 120)}"`.slice(0, 300),
      source: 'norn instructions suggest (read-only)', action: x.action, ...fixOf(`tighten-${x.class}`, f, f.title), ...(x.patch ? { patch: String(x.patch), apply: x.id } : {}), ...ownerOf(x),   // the patch + its apply id (Context's Tighten card showed both)
      go: row ? { tab: 'docs', ins: row, ...(lineOf(x) ? { line: lineOf(x) } : {}) } : { tab: 'context', sub: 'role' } });
  }
  for (const a of tests?.advisories?.list || [])
    out.push({ id: a.id, type: 'tests', severity: a.severity, surface: a.surface, places: a.places, why: a.why, source: a.source, action: a.fix?.action ?? null,
      ...fixOf(a.key, a.fix, BATCH_TITLE[a.key] ?? a.surface), go: { tab: 'tests', sub: 'suite' } });
  for (const c of (advice?.cards || []).filter(x => !x.decided))
    out.push({ id: 'M-' + c.key, type: 'models', severity: c.severity, surface: `class ${c.id}`, places: [], why: c.title, source: c.source?.ref ?? c.source ?? null,
      action: c.fix ?? null, cls: c.id, ...fixOf('model-advice', ADVICE_FIX, 'Model advice for a class of work'), go: { tab: 'spend', sub: 'advice' } });
  for (const h of holds) for (const b of h.blocks || [])
    out.push({ id: 'S-' + b.fp, type: 'code', severity: 'high', surface: `branch ${h.branch}`, places: codePlaces(b), why: `${b.rule}: ${b.msg}`,
      source: 'SloppaChoppa (norn slop check)', action: 'fix it on the branch, or waive it (norn rec add waiver)', run: h.run ?? null, rule: b.rule, msg: b.msg, branch: h.branch, ...fixOf('slop-block', SLOP_FIX, SLOP_FIX.title),
      go: { tab: 'slop', jump: 'slop-S-' + b.fp } });   // its own Slop row (an ended run is on no live Runs view)
  for (const v of voice) for (const f of v.findings || []) {
    const vk = f.shadow ? 'shadow' : 'warn', vf = VOICE_FIX[vk];
    out.push({ id: 'V-' + f.fp, type: 'code', severity: 'low', surface: `branch ${v.branch} · second voice`, places: codePlaces(f), why: `${f.rule}: ${f.msg}`, quote: f.snippet,
      source: vf.source, action: 'rate it: right or wrong', run: v.run ?? null, rate: { fp: f.fp, rule: f.rule },
      ...fixOf(`slop-voice-${vk}`, vf, vf.title), go: { tab: 'slop', jump: 'slop-V-' + f.fp } });
  }
  // META-DOD 2: a call Norn's scope hook refused (scope.mjs refusals: the run, its tool, the target, its rule, the plain reason); H4a: a
  // watch rule's row (watch: true) is what it would have stopped - the call passed
  for (const r of refusals)
    out.push({ id: 'R-' + hash(`${r.run}|${r.tool}|${r.target}|${r.why}`), type: 'code', severity: 'medium', surface: `run ${r.run}${r.lane ? ' · ' + r.lane : ''} · ${r.tool}`, places: [],
      ...refusalWords(r), source: 'Norn scope hook (norn scope check)', action: 'widen the brief Scope and resume the run, or leave it refused', run: r.run,
      ...fixOf('scope-refusal', SCOPE_FIX, SCOPE_FIX.title), go: { tab: 'slop', jump: 'slop-R-' + hash(`${r.run}|${r.tool}|${r.target}|${r.why}`) } });
  return out;
}

// owner 11-24: a refusal asks for a decision (widen the Scope and resume, or leave it) that can change something only while its run may
// still work, or while it is its lane's last run and that work has not landed. A lane that moved on (a later run), landed (merged,
// shipped) or was archived and a withdrawn run leave history: the run's drawer keeps it (scope.mjs refusalFeed), the rows and every count do not.
// A refusal of a run this state does not hold stays open: nothing says it can no longer matter. A lost run may still work: the sweep
// records `lost` for a beat that came late (`alive` follows), or Norn relaunches it.
const MAY_WORK = [...LIVE, 'lost'], NOT_RUN = ['withdrawn', 'filled'], runNo = id => Number(String(id).match(/(\d+)$/)?.[1] ?? 0);
const later = (a, b) => String(a.created).localeCompare(String(b.created)) || runNo(a.id) - runNo(b.id);
/** openRefusals(refusals, runs (run items), { landed (lane, run) -> bool: its work is on main, or it is archived }) -> the refusals still open (pure) */
export function openRefusals(refusals, runs, { landed = () => false } = {}) {
  const by = new Map(runs.map(r => [r.id, r])), last = new Map();
  for (const r of runs) { const l = r.data?.lane; if (l && !NOT_RUN.includes(r.state) && (!last.has(l) || later(r, last.get(l)) > 0)) last.set(l, r); }
  return refusals.filter(x => { const r = by.get(x.run), l = r?.data?.lane; return !r || MAY_WORK.includes(r.state) || (!!l && last.get(l) === r && !landed(l, r)); });
}

/** the order rows are read in (and the one best action is picked from): warn level first (a low row never outranks a warning, new or
 * not), then new first, then severity, then type order */
export function rankRows(rows) {
  const t = Object.fromEntries(GUARD_TYPES.map(([k], i) => [k, i]));
  return [...rows].sort((a, b) => WARNS(b.severity) - WARNS(a.severity) || (b.new === true) - (a.new === true) || SEV_RANK[a.severity] - SEV_RANK[b.severity] || t[a.type] - t[b.type] || String(a.id).localeCompare(String(b.id)));
}

/**
 * guardView(rows with first_seen / new (crossings), { rules (the rule ledger counts), now, days = 30 }) ->
 * { types: [{ type, label, tab, open, warn, new }], rows (ranked), trend: { days, series: [{ key, label, points }] }, ledger, linters (slop/linters.mjs), total, new }
 * The trend counts, per type and day, the findings open now that were first seen on or before that day: how the open pile grew. Its days
 * are the reader's (clock.mjs): by UTC days its last one was tomorrow every evening.
 */
export function guardView(rows, { rules = null, now = Date.now(), days = 30, slop = true } = {}) {
  // owner 11-24: each row carries its batch's oldest first_seen (batch_oldest) - a batch header shows it, past the rows it is capped to
  const bk = r => r.batch ?? `${r.type}|${r.kind ?? 'drafts'}`, old = new Map();
  for (const r of rows) if (r.first_seen && (!old.has(bk(r)) || r.first_seen < old.get(bk(r)))) old.set(bk(r), r.first_seen);
  const ranked = rankRows(rows).map(r => (old.has(bk(r)) ? { ...r, batch_oldest: old.get(bk(r)) } : r));
  // META-BETA-PREP (DIR-52): the project's SloppaChoppa switch off = no code (slop) type in the counts
  const types = GUARD_TYPES.filter(([type]) => slop || type !== 'code').map(([type, label, tab]) => {
    const r = rows.filter(x => x.type === type);
    return { type, label, tab, open: r.length, warn: r.filter(x => WARNS(x.severity)).length, new: r.filter(x => x.new && WARNS(x.severity)).length };
  });
  const axis = Array.from({ length: days }, (_, i) => ({ day: localDay(localMidnight(now, i + 1 - days)), end: localMidnight(now, i + 2 - days) }));
  const series = GUARD_TYPES.filter(([type]) => rows.some(x => x.type === type)).map(([type, label]) => {
    const firsts = rows.filter(x => x.type === type).map(x => (x.first_seen ? Date.parse(x.first_seen) : now));
    return { key: type, label, points: axis.map(d => ({ x: d.day, y: firsts.filter(t => t < d.end).length })) };
  });
  return { types, rows: ranked, trend: { days: axis.map(d => d.day), series }, ledger: rules ? { ...rules } : null, linters: lintersView(rows), total: rows.length, new: types.reduce((n, t) => n + t.new, 0) };
}
