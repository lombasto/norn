// slop-rules-ui S3 (RM-39): the history of a project's slop rule files and the hand-edit notice. The rule files (<project folder>/rules/slop/
// overrides.json and P-*.json) are in no git repo, so Norn keeps each one's text as it last wrote it in this machine's state
// (<state>/slop/rules-written.json: { files: { name: { sha, text, dec, at } } }; Q-b-158 open: the machine, not the repo). A file whose
// bytes differ from Norn's last write was edited by hand: Slop > Rules says so on the rule's row, with the day, and Accept records the
// difference as one decision. Norn's last write is the newer of that entry and this home's newest decision that carries overrides.json's
// whole text (data.slop_rule.after: the switch, `norn slop rule`, an Undo), so the CLI verb needs no write of its own here. The history is
// the decisions themselves; Undo is a new decision through the switch's writer (check.mjs overridePlan). The first run records the files
// as found (one decision), citing this home's decision that names each patch entry, so copied entries are not notices.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readText, readdirS, statS, readJsonS, prime } from '../fsnap.mjs';
import { atomicWriteAsync } from '../policy.mjs';
import { homeOf, homeOfId, idNum } from '../records.mjs';
import { loadRules, overridePlan, ruleTable } from './check.mjs';

export const writtenFile = state => path.join(state, 'slop', 'rules-written.json');
const OVR = 'overrides.json', LANES = ['slop-rules', 'guarantors'];
const ownDir = pd => path.join(pd, 'rules', 'slop'), isRuleFile = n => n === OVR || /^P-.*\.json$/.test(n);
const sha = t => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);
const err = (status, m) => Object.assign(new Error(m), { status });
const parseOv = t => { try { const j = JSON.parse(t ?? '{}'); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
// the same meaning, key order aside (a hand-written file and Norn's JSON.stringify(..., 2) differ in bytes, not in what they say)
const canon = v => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v);
const sameMeaning = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const word = s => (s.state === 'off' ? 'off' : s.state === 'watch' ? `${s.level} watch` : s.level);
const entryWord = (t, id) => { const e = parseOv(t)[id]; return e === undefined ? 'no patch' : JSON.stringify(e); };
const size = t => (t === null || t === undefined ? 'none' : `${Buffer.byteLength(t)} bytes`);
// the patch entries two texts of overrides.json disagree on (null = no file), in the order the newer one has them
const changedIds = (a, b) => { const x = parseOv(a), y = parseOv(b); return [...new Set([...Object.keys(y), ...Object.keys(x)])].filter(id => JSON.stringify(x[id]) !== JSON.stringify(y[id])); };
const idsOf = (name, a, b) => (name === OVR ? changedIds(a, b) : [name.slice(0, -5)]);

/** the rule files of a project folder now -> { name: text } (snapshot-aware: a GET primes them first) */
export function ruleTexts(projectDir) {
  const dir = ownDir(projectDir), out = {};
  for (const n of readdirS(dir).map(d => d.name).filter(isRuleFile).sort()) { const t = readText(path.join(dir, n)); if (t !== null) out[n] = t; }
  return out;
}
/** a GET's reads on fs.promises: the store, home.json (whose decisions count), the rule files and their stats (the notice's day) */
export async function primeStore(state, projectDir) {
  const dir = projectDir ? ownDir(projectDir) : null;
  await prime({ files: [writtenFile(state), path.join(state, 'home.json')], dirs: dir ? [dir] : [] });
  if (!dir) return;
  const names = readdirS(dir).map(d => d.name).filter(isRuleFile), files = names.map(n => path.join(dir, n));
  await prime({ files, stats: files });
}
// this home's decisions on the rule files, oldest first: a decision of another home changed that home's copy of the folder (PLAN.md s.2)
const homeDecisions = (state, items) => { const home = homeOf(state); return Object.values(items).filter(i => i.kind === 'decision' && (!home || homeOfId(i.id, home.bare_home) === home.id)); };
const ruleDecisions = (state, items) => homeDecisions(state, items).filter(i => LANES.includes(i.data?.lane)).sort((a, b) => idNum(a.id) - idNum(b.id));
// Norn's last write of each file: the store's entry, or a newer decision that holds overrides.json's whole text
function nornTexts(store, decs) {
  const m = new Map(Object.entries(store?.files ?? {}).map(([n, e]) => [n, { text: e.text, rank: idNum(e.dec) }]));
  for (const d of decs) { const a = d.data.slop_rule?.after; if (typeof a === 'string' && !(idNum(d.id) <= (m.get(OVR)?.rank ?? -1))) m.set(OVR, { text: a, rank: idNum(d.id) }); }
  return m;
}
/**
 * The store as Slop > Rules shows it (sync on the GET's primed snapshot) -> { recorded (the first run is done), notices: [{ file, day,
 * rules }], edited: { id: { file, day } }, history: { id: [{ dec, at, by, what (found | change | undo | accept | install), from, to, why,
 * cite?, undo (it can be undone) }] }, made: { id: the decision that made its patch now ('as found' when none of this home did) } }
 */
export function storeView({ projectDir, state, items }) {
  const store = readJsonS(writtenFile(state)), recorded = !!store?.files, out = { recorded, notices: [], edited: {}, history: {}, made: {} };
  if (!projectDir) return out;
  const decs = ruleDecisions(state, items), now = ruleTexts(projectDir), push = (id, e) => (out.history[id] ||= []).push(e);
  for (const d of decs) {
    const D = d.data, base = { dec: d.id, at: d.created ?? null, by: d.by, why: D.why ?? '' }, s = D.slop_rule;
    if (s) push(s.id, { ...base, what: D.undo ? 'undo' : 'change', from: entryWord(s.before, s.id), to: entryWord(s.after, s.id), undo: true });
    else if (D.store === 'found' || D.store === 'accept') for (const [n, f] of Object.entries(D.rule_files ?? {})) for (const id of idsOf(n, f.before, f.after))
      push(id, { ...base, what: D.store, from: n === OVR ? entryWord(f.before, id) : size(f.before), to: n === OVR ? entryWord(f.after, id) : size(f.after), ...(D.cites?.[id] ? { cite: D.cites[id] } : {}), undo: D.store === 'accept' && n === OVR });
    else if (D.proposal?.id?.startsWith('P-') && D.proposal.to !== 'discard') push(D.proposal.id, { ...base, what: 'install', from: size(D.rule_files?.[`${D.proposal.id}.json`]?.before), to: D.proposal.to, undo: false });
  }
  for (const [id, h] of Object.entries(out.history)) { const e = h.at(-1); out.made[id] = e.cite ?? (e.what === 'found' ? 'as found' : e.dec); }
  if (!recorded) return out;
  const norn = nornTexts(store, decs);
  for (const n of [...new Set([...norn.keys(), ...Object.keys(now)])].sort()) {
    const cur = now[n] ?? null, was = norn.get(n)?.text ?? null;
    if (cur === was) continue;
    const st = cur === null ? null : statS(path.join(ownDir(projectDir), n)), day = st ? new Date(st.mtimeMs).toISOString().slice(0, 10) : null, rules = idsOf(n, was, cur);
    out.notices.push({ file: n, day, rules });
    for (const id of rules) out.edited[id] ||= { file: n, day };
  }
  return out;
}

/** the first run: every rule file as found, one decision; each patch entry cites this home's newest decision naming it and overrides.json */
export function foundPlan({ projectDir, state, items }) {
  if (readJsonS(writtenFile(state))?.files) throw err(409, 'the rule files are recorded already: a change since shows as a hand edit');
  // a hand-typed decision (DEC-b-351: "K11 -> WARN in the project's rules/slop/overrides.json") names the entry it made, in any lane
  const now = ruleTexts(projectDir), names = Object.keys(now), cites = {}, decs = homeDecisions(state, items).sort((a, b) => idNum(b.id) - idNum(a.id));
  const says = d => `${d.data?.question ?? ''} ${d.data?.choice ?? ''}`;
  for (const id of Object.keys(parseOv(now[OVR] ?? null))) {
    const re = new RegExp(`(^|[^\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
    const by = decs.find(d => d.data?.slop_rule?.id === id || (says(d).includes(OVR) && re.test(says(d))));
    if (by) cites[id] = by.id;
  }
  const what = n => (n === OVR ? `${OVR} (${Object.keys(parseOv(now[n])).join(', ') || 'empty'})` : n);
  return { names, choice: `record ${names.length} rule file${names.length === 1 ? '' : 's'} as found: ${names.map(what).join(', ') || 'none'}`.slice(0, 600),
    data: { store: 'found', rule_files: Object.fromEntries(names.map(n => [n, { before: null, after: now[n] }])), cites } };
}
/** Accept a hand edit of one file: its difference from Norn's last write, one decision; nothing written but the store. The folder must load */
export function acceptPlan({ projectDir, state, items, file }) {
  const n = storeView({ projectDir, state, items }).notices.find(x => x.file === file);
  if (!n) throw err(409, `${file} has no hand edit to accept: reload the rule list`);
  try { ruleTable({ projectDir }); } catch (e) { throw err(400, `${file}: the rule files do not load as they are (${String(e.message).slice(0, 300)}): fix the file first`); }
  const before = nornTexts(readJsonS(writtenFile(state)), ruleDecisions(state, items)).get(file)?.text ?? null, after = ruleTexts(projectDir)[file] ?? null;
  return { names: [file], choice: `accept the hand edit of ${file} (${n.rules.join(', ') || 'no entry'})`.slice(0, 600), data: { store: 'accept', rule_files: { [file]: { before, after } }, rules: n.rules } };
}
/**
 * Undo one decision's change of one rule: its patch entry as it was before that decision, written through overridePlan (the switch's
 * check and text). When the result means what the decision's `before` said, the earlier bytes are written (key order and a hand-written
 * layout come back too). -> { file, text, choice, slop (data.slop_rule) }
 */
export function undoPlan({ projectDir, state, items, id, dec }) {
  const d = items[dec], D = d?.kind === 'decision' && ruleDecisions(state, { [dec]: d }).length ? d.data : null;
  const before = D?.slop_rule?.id === id ? D.slop_rule.before : D?.store === 'accept' && D.rules?.includes(id) ? D.rule_files?.[OVR]?.before : undefined;
  if (before === undefined) throw err(400, `${dec} did not change ${id} in ${OVR}: nothing to undo`);
  const be = parseOv(before)[id], cur = parseOv(readText(path.join(ownDir(projectDir), OVR)))[id];
  const b = id.startsWith('P-') ? JSON.parse(readText(path.join(ownDir(projectDir), `${id}.json`)) ?? 'null') : loadRules().find(r => r.id === id);
  if (!b) throw err(400, `no slop rule ${id}`);
  const keys = [...new Set([...Object.keys(be?.params ?? {}), ...Object.keys(cur?.params ?? {})])];
  const change = { state: be?.enabled === false ? 'off' : (be && 'shadow' in be ? be.shadow : b.shadow) ? 'watch' : 'on', level: be?.level ?? b.level, params: Object.fromEntries(keys.map(k => [k, be?.params?.[k] ?? null])) };
  let s; try { s = overridePlan(projectDir, id, change); } catch (e) { throw err(400, e.message); }
  if (sameMeaning(parseOv(s.after), parseOv(s.before))) throw err(409, `${id} is as it was before ${dec} already`);
  const text = before !== null && sameMeaning(parseOv(s.after), parseOv(before)) ? before : s.after;
  return { file: s.file, text, choice: `undo ${dec}: ${word(s.from)} -> ${word(s.to)}`, slop: { id, from: s.from, to: s.to, before: s.before, after: text } };
}
/** after Norn's own write (or an Accept): the named files' texts now are Norn's last write, by decision dec (fs.promises: the dash's POST).
 *  Before the first run (no store) only found starts it: a store of one file would make every other file a hand edit */
export async function noteWritten(state, projectDir, names, dec, { found = false } = {}) {
  const f = writtenFile(state), fp = fs.promises;
  let store; try { store = JSON.parse(await fp.readFile(f, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; if (!found) return; store = { files: {} }; }
  for (const n of names) {
    const t = await fp.readFile(path.join(ownDir(projectDir), n), 'utf8').then(x => x.replace(/^﻿/, ''), e => { if (e.code === 'ENOENT') return null; throw e; });
    if (t === null) delete store.files[n]; else store.files[n] = { sha: sha(t), text: t, dec, at: new Date().toISOString() };
  }
  await fp.mkdir(path.dirname(f), { recursive: true }); await atomicWriteAsync(f, JSON.stringify(store, null, 1) + '\n');
}
/** the texts a write is about to replace (Install of a slop proposal keeps the P- file's earlier text in its decision) -> { name: { before } } */
export async function beforeTexts(projectDir, names) {
  const out = {};
  for (const n of names) out[n] = { before: await fs.promises.readFile(path.join(ownDir(projectDir), n), 'utf8').then(x => x.replace(/^﻿/, ''), e => { if (e.code === 'ENOENT') return null; throw e; }) };
  return out;
}
