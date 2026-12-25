// META-SLOP-A (REVIEW-FABLE 2.5 "he returns data, Norn writes"): the ONE writer of SloppaChoppa. The checks, the line counts and
// the sweep return result objects; hostWrite turns them into Norn's files under <state>/slop/:
//   holds.json   { [branch]: { lane, run, base, head, at, blocks } } - a branch whose last check had BLOCK findings; read through openHolds, which leaves out
//                the ones that are over (branchEnd); a clean check drops an entry, the daily the ended ones
//   series.json  { days: { YYYY-MM-DD: { loc, sweep, structure? } } } - the daily points (trends), by this PC's day; a day no daily ran is filled from git
//                ({ loc, structure?, filled: true }); structure (RM-42 S2): the functions over each cap, the summed excess, the files over the file cap (null: no JavaScript function to measure)
//   landings.jsonl one point per landing on main { sha, day, branch, item, subject, code_net, tests_net, moves } (S4: which merge moved it; S2: moves by kind)
//   checks.jsonl one line per check { branch, base, head, hash (the rule set), findings (the new ones, every level), voice_reads? (the
//                second voice's calls: the daily cap counts them), voice_routed? (endCheck's with a voice routed: the run end reads only such a line), asks? (the
//                fingerprints of the second voice's findings handed to the author there) } - the door reads it
//   REPORT.md + report.json - the daily report, its one digest line and the main it read to; daily.started / daily.missed - a daily start, the ones that wrote nothing
//   answers.jsonl one line per finding of the second voice its author answered instead of fixing { fp, rule, file, line, branch, run, why, at } (the last one counts)
//   outcomes.jsonl one line per finding the run end acted on { at, branch, lane, run, head, fix, rule, fp, file, line, action } (S1c: autofix | reverted | resume)
//   chops.jsonl  the chops (chop.mjs), one line per act { at, ev }: next { target { kind, key, words } | null, sha, why, refused? } (the last look), start { kind, key, words, lane, run, by }, skip { kind, key, words, why, by }
//   growth.json  main's last week of growth, the tick's (growth.mjs writes it by itself: the queue walk loads that module, not this one)
// Waivers are records (WVR-n, waivers.jsonl; waivers.mjs, and their committed copy slop-waivers.json); a block is open while no active waiver covers it.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from '../atomic.mjs';
import { readText } from '../fsnap.mjs';
import { jsonLines, appendLines } from '../jsonl.mjs';
import { loadState, homeOf, laneIdIn } from '../records.mjs';
import { loadDeliverables } from '../deliverables.mjs';
import { readBranches } from '../branches.mjs';
import { landedOf, lastEv } from '../dlvmerge.mjs';
import { placeOf } from '../advisory.mjs';
import { activeWaivers, covers } from './waivers.mjs';
import { explainOf } from './check.mjs';
import { originOf } from './classes.mjs';
import { localMidnight } from '../clock.mjs';

export const slopDir = state => path.join(state, 'slop');
const readJ = (f, dflt) => { const t = readText(f); return t === null ? dflt : JSON.parse(t); };   // META-DASH-ASYNC R1: snapshot-aware (lib/fsnap.mjs)
export const slopFiles = state => [holdsFile(state), path.join(slopDir(state), 'report.json'), path.join(slopDir(state), 'series.json')];
/** guard-speed S1: the logs the Slop page reads (checks, answers): the dashboard follows them in memory (store.mjs), never reads them whole */
export const slopLogs = state => [checksFile(state), answersFile(state)];
function writeJ(f, v) { atomicWrite(f, JSON.stringify(v, null, 1), { dir: true }); }
const holdsFile = state => path.join(slopDir(state), 'holds.json');
const checksFile = state => path.join(slopDir(state), 'checks.jsonl');
const answersFile = state => path.join(slopDir(state), 'answers.jsonl');
const outcomesFile = state => path.join(slopDir(state), 'outcomes.jsonl');
const landingsFile = state => path.join(slopDir(state), 'landings.jsonl');
const chopsFile = state => path.join(slopDir(state), 'chops.jsonl');

export const slopHolds = state => readJ(holdsFile(state), {});
export const slopReport = state => readJ(path.join(slopDir(state), 'report.json'), null);
export const slopSeries = state => readJ(path.join(slopDir(state), 'series.json'), { days: {} });
/** S4: the stored landing points, oldest first */
export const slopLandings = state => jsonLines(readText(landingsFile(state)));
/** the rows of chops.jsonl, oldest first (chop.mjs chopsOf reads them) */
export const slopChops = state => jsonLines(readText(chopsFile(state)));

/** the blocks no active waiver covers */
export const unwaived = (state, blocks, { now = Date.now() } = {}) => { const ws = activeWaivers(state, now); return blocks.filter(b => !ws.some(w => covers(w, b))); };
// A BLOCK asks for a fix on its branch or a waiver, and either can change something only while the branch may still merge. A landed branch is never
// checked again, so no clean check drops its hold: one branch's 283 blocks, let in by a one-day waiver, stood on the Slop page, in the red badge and as
// "HELD by slop" for 18 days after its PR merged.
/** what says that a branch is over, from the files: the records, the deliverables, the tick's branch scan (the dashboard hands in its lane world, which has the same names) */
function branchFacts(state) {
  const b = readBranches(state);
  return { home: homeOf(state), items: loadState(state).items, dlvs: loadDeliverables(state), git: b?.at ? { at: b.at, branches: b.refs ?? [] } : null };
}
/** branchFacts -> (branch, { lane, at }: its hold or its stored check) -> how the branch ended: 'main' (since that check its work came to main: the scan found it there, or its
 *  deliverable landed) | 'over' (the work was dropped, or the lane is archived) | null. Its lane = the one whose record names the branch, else the one the check was stored with.
 *  What no file answers ends nothing */
function branchEnd({ home, items, dlvs, git }) {
  const lanes = Map.groupBy(Object.values(items).filter(i => i.kind === 'lane' && i.data?.branch), l => l.data.branch), merged = new Set((git?.branches ?? []).filter(r => r.merged).map(r => r.name));
  const ends = Map.groupBy(Object.values(dlvs).filter(d => d.state === 'dropped' || landedOf(d)), d => d.data.branch), endedAt = d => { const e = lastEv(d, ['merged', 'supersede', 'drop']); return e.data?.merged_at ?? e.ts; };
  return (branch, { lane, at }) => {
    const since = t => Date.parse(t) >= Date.parse(at), ended = (ends.get(branch) ?? []).filter(d => since(endedAt(d)));
    if ((merged.has(branch) && since(git.at)) || ended.some(landedOf)) return 'main';
    return ended.length || (lanes.get(branch) ?? [items[laneIdIn(lane, home?.id)]]).every(l => l?.state === 'archived') ? 'over' : null;
  };
}
// the stored blocks repeat a finding at every line it stands on (87 findings of one branch were 283 blocks): one finding, with every place
const once = blocks => [...Map.groupBy(blocks, b => b.fp).values()].map(([b, ...more]) => (more.length
  ? { ...b, places: [...new Map([b, ...more].flatMap(x => x.places ?? [placeOf(x.file, x.line)]).map(p => [JSON.stringify(p), p])).values()] } : b));
/** the stored holds whose branch may still merge -> [[branch, hold]] */
function standing(state, facts) {
  const held = Object.entries(slopHolds(state)); if (!held.length) return [];
  const end = branchEnd(facts ?? branchFacts(state)); return held.filter(([branch, h]) => !end(branch, h));
}
/** the BLOCK view every reader shares (the dashboard, the digest, the daily): the branches still held, [{ branch, lane, run, blocks }] - each finding of a branch's last check once,
 *  less the waived ones. Never a merge gate: the door (door.mjs) reads the stored check of the head it merges */
export function openHolds(state, { facts = null, now = Date.now() } = {}) {
  return standing(state, facts).map(([branch, h]) => ({ branch, lane: h.lane, run: h.run, blocks: once(unwaived(state, h.blocks, { now })) })).filter(h => h.blocks.length);
}
/** every stored check, oldest first: { branch, base, head, hash, lane, run, at, findings (the new ones, every level; a rule that could not run is one of them) } */
export const slopChecks = state => jsonLines(readText(checksFile(state)));
const lastChecks = checks => { const last = new Map(); for (const c of checks) if (c.branch) last.set(c.branch, c); return last; };
const blocksOf = c => c.findings.filter(f => f.level === 'BLOCK' && !f.shadow).map(f => f.fp);   // what held the merge: a rule in watch holds nothing
/** the branches that are over, by their last stored check -> Map(branch -> { how: branchEnd's word, fps: the BLOCK findings it ended with }) */
function endedChecks(checks, facts) {
  const end = branchEnd(facts), out = new Map();
  for (const [branch, c] of lastChecks(checks)) { const how = end(branch, c); if (how) out.set(branch, { how, fps: new Set(blocksOf(c)) }); }
  return out;
}
/** the BLOCK findings that left with their branch -> Set(fp): the branch that had one last ended with it, so nobody fixed it (slophist.mjs). From the stored checks: the
 *  daily may have dropped the hold before a page looks */
export function leftWithBranch(state, { checks = slopChecks(state), facts = branchFacts(state) } = {}) {
  const ended = endedChecks(checks, facts), had = new Map(checks.flatMap(c => blocksOf(c).map(fp => [fp, c.branch])));
  return new Set([...had].filter(([fp, branch]) => ended.get(branch)?.fps.has(fp)).map(([fp]) => fp));
}
/** slopChecks for whoever counts how often a rule was broken (Docs > Rules, a proposal's brief, the daily's "Breaches in 7 d"): without the BLOCK findings that came to main as
 *  they were. Nobody had to fix those: a waiver let them in, or the check was wrong (87 of a rule's 98 "breaks" were one branch's "is not a norn command", of commands that exist) */
export function breakChecks(state, { checks = slopChecks(state), facts = branchFacts(state) } = {}) {
  const ended = endedChecks(checks, facts), letIn = c => { const e = ended.get(c.branch); return e?.how === 'main' ? e.fps : null; };
  return checks.map(c => (letIn(c)?.size ? { ...c, findings: c.findings.filter(f => !letIn(c).has(f.fp)) } : c));
}

// The same diff and selected rules, plus the routed voice when required. Unknown bases never prove a check.
export function storedCheck(state, { branch, base, head, hash, voice = null }) {
  if (!base || !head || !hash) return null;
  return slopChecks(state).findLast(c => c.branch === branch && c.base === base && c.head === head && c.hash === hash && (!voice || c.voice_routed)) || null;
}

// ---------- the second voice's findings and their author ----------
// A finding of a model rule goes to the run that wrote the line: it fixes the line, or answers in one sentence why it is right (`norn slop answer`).
// A BLOCK holds the merge by itself, and a rule in watch or under WARN asks nobody.
/** is this a finding its author must fix or answer */
export const isAsk = f => !!f.voice && !f.shadow && f.level === 'WARN';
export const slopAnswers = state => jsonLines(readText(answersFile(state)));
const answersOn = (state, branch) => new Map(slopAnswers(state).filter(a => a.branch === branch).map(a => [a.fp, a.why]));
/** the findings of a check on a branch its author has neither fixed nor answered (a waived one is settled too) */
export function openAsks(state, branch, findings) { const told = answersOn(state, branch); return unwaived(state, findings.filter(f => isAsk(f) && !told.has(f.fp))); }
/** the branch's last check with a voice routed: it carries every finding of the second voice still in the diff (endCheck) */
const lastRouted = (state, branch) => slopChecks(state).findLast(c => c.branch === branch && c.voice_routed);
/** every finding of the second voice on a branch, for its pull request -> [{ ...finding, answer (null: left open) }] */
export function asksOn(state, branch) { const told = answersOn(state, branch); return (lastRouted(state, branch)?.findings ?? []).filter(isAsk).map(f => ({ ...f, answer: told.get(f.fp) ?? null })); }
/** what came of the findings handed to an author -> Map(rule -> { n, fixed, answered, open }): fixed = the branch's last routed check has it no more */
export function handedOf(checks, answers, { since = 0 } = {}) {
  const told = new Set(answers.map(a => `${a.branch} ${a.fp}`)), last = new Map(), by = new Map(), seen = new Set();
  const routed = checks.filter(c => c.voice_routed);
  for (const c of routed) last.set(c.branch, new Set(c.asks));
  for (const c of routed) for (const f of c.findings) {
    const k = `${c.branch} ${f.fp}`;
    if (!c.asks?.includes(f.fp) || seen.has(k) || Date.parse(c.at) < since) continue;
    seen.add(k);
    const r = by.get(f.rule) ?? by.set(f.rule, { n: 0, fixed: 0, answered: 0, open: 0 }).get(f.rule);
    r.n++; r[told.has(k) ? 'answered' : last.get(c.branch).has(f.fp) ? 'open' : 'fixed']++;
  }
  return by;
}
/** the second voice's calls today, from the stored checks: the daily cap (policy.slop.voice_reads_per_day) counts these */
export function voiceReadsToday(state, now = Date.now()) {
  const from = localMidnight(now);
  return slopChecks(state).filter(c => Date.parse(c.at) >= from).reduce((n, c) => n + (c.voice_reads || 0), 0);
}

// ---------- SloppaChoppa 2 S1c (SPEC 3.5): the outcomes of the run end's autofix, and its demotion rule ----------
export const slopOutcomes = state => jsonLines(readText(outcomesFile(state)));
// lane-collide's demotion rule (its sec. 4A.6): a class (a finding's rule) with DEMOTE.reverts reverted fixes among its last DEMOTE.last
// fixes (one fix = one autofix commit) is off - nothing fixes it by code again; switching it back on is the owner's
export const DEMOTE = { last: 10, reverts: 2 };
/** the classes switched off -> Set(rule) */
export function fixOff(state) {
  const ev = new Map();   // class -> Map(fix commit -> reverted)
  for (const o of slopOutcomes(state)) if (o.fix && (o.action === 'autofix' || o.action === 'reverted')) { const m = ev.get(o.rule) || ev.set(o.rule, new Map()).get(o.rule); m.set(o.fix, m.get(o.fix) || o.action === 'reverted'); }
  return new Set([...ev].filter(([, m]) => [...m.values()].slice(-DEMOTE.last).filter(Boolean).length >= DEMOTE.reverts).map(([k]) => k));
}
/** the fixes reverted at a head of a branch (a resume's end at the same head does not try them again) */
export const revertedAt = (state, branch, head) => slopOutcomes(state).some(o => o.action === 'reverted' && o.branch === branch && o.head === head);

// a day's point from git (fill) beside what is stored: a day with no point takes it; a stored day with no structure takes its structure
// (RM-42 S2: the series' days before S2) and keeps its own loc, unmarked
const fillDay = (was, p) => (!was ? p : was.structure || !p.structure ? was : { ...was, structure: p.structure });
// landings.jsonl: append the points whose sha is not stored yet; rebuild = the file is these points (RM-42 S2: measured again from git)
function writeLandings(state, points, rebuild) {
  const have = new Set(rebuild ? [] : slopLandings(state).map(p => p.sha)), add = points.filter(p => !have.has(p.sha) && have.add(p.sha));
  fs.mkdirSync(slopDir(state), { recursive: true });
  if (rebuild) fs.writeFileSync(landingsFile(state), '');
  appendLines(landingsFile(state), add);
  return { added: add.length };
}
/**
 * The one host write. payload.type:
 *  check  { branch, lane?, run?, base, head, hash (the rule set's), blocks, findings, voice_reads?, voice_routed?, asks? } -> one line in checks.jsonl
 *         (the new findings of every level) + the branch's hold set (blocks) or dropped (none); -> { open, check }
 *  answer { branch, fp, why, run? } -> one line in answers.jsonl, only for a finding of the second voice in the branch's last routed check -> { finding }
 *  daily  { day, report (markdown), line (the digest line), point ({ loc, sweep, structure? }), fill? ({ day: point } from git: a day with no point gets
 *         it, a day with no structure gets its structure), main (the sha the landed-unchecked list ran to) } -> the report files; the holds that are over leave holds.json
 *  landings { points, rebuild? } -> one line per point whose sha is not stored yet in landings.jsonl -> { added }; rebuild: the file is
 *         these points (RM-42 S2: the stored points measured again from git, each with its moves)
 *  outcome { branch, lane?, run?, head (the unfixed head), fix? (the autofix commit), action, findings } -> one line per finding in
 *         outcomes.jsonl; a class this switches off is said ONCE on the digest's slop line (report.json; the next daily replaces it) -> { off }
 *  chop   { row } -> one line in chops.jsonl
 */
export function hostWrite(state, payload) {
  if (payload.type === 'check') {
    if (!payload.hash) throw new Error('hostWrite check: no rule-set hash (a stored check is keyed on branch, base, head and selected rules)');
    const holds = slopHolds(state), { branch } = payload, at = payload.at || new Date().toISOString();
    const check = { branch: branch ?? null, base: payload.base, head: payload.head, hash: payload.hash, lane: payload.lane ?? null, run: payload.run ?? null, at,
      findings: payload.findings.filter(f => f.new !== false), ...(payload.voice_reads ? { voice_reads: payload.voice_reads } : {}), ...(payload.voice_routed ? { voice_routed: true } : {}), ...(payload.asks?.length ? { asks: payload.asks } : {}) };
    fs.mkdirSync(slopDir(state), { recursive: true });
    appendLines(checksFile(state), [check]);
    if (!branch) return { open: unwaived(state, payload.blocks), check };
    if (payload.blocks.length) holds[branch] = { lane: payload.lane ?? null, run: payload.run ?? null, base: payload.base, head: payload.head,
      at, blocks: payload.blocks };
    else delete holds[branch];
    writeJ(holdsFile(state), holds);
    return { open: unwaived(state, payload.blocks), check };
  }
  if (payload.type === 'answer') {
    const f = lastRouted(state, payload.branch)?.findings.find(x => isAsk(x) && x.fp === payload.fp);
    if (!f) throw new Error(`no finding ${payload.fp} of the second voice on ${payload.branch}: a BLOCK is fixed or waived, never answered`);
    appendLines(answersFile(state), [{ fp: f.fp, rule: f.rule, file: f.file, line: f.line, branch: payload.branch, run: payload.run ?? null, why: payload.why, at: new Date().toISOString() }]);
    return { finding: f };
  }
  if (payload.type === 'daily') {
    const dir = slopDir(state);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'REPORT.md'), payload.report);
    writeJ(path.join(dir, 'report.json'), { day: payload.day, at: new Date().toISOString(), line: payload.line, main: payload.main ?? null });
    const s = slopSeries(state);
    for (const [d, p] of Object.entries(payload.fill || {})) s.days[d] = fillDay(s.days[d], p);
    s.days[payload.day] = payload.point;
    writeJ(path.join(dir, 'series.json'), s);
    const stay = standing(state);
    if (stay.length < Object.keys(slopHolds(state)).length) writeJ(holdsFile(state), Object.fromEntries(stay));
    return { file: path.join(dir, 'REPORT.md') };
  }
  if (payload.type === 'landings') return writeLandings(state, payload.points, !!payload.rebuild);
  if (payload.type === 'chop') { fs.mkdirSync(slopDir(state), { recursive: true }); return appendLines(chopsFile(state), [{ at: new Date().toISOString(), ...payload.row }]); }
  if (payload.type === 'outcome') {
    const was = fixOff(state), at = new Date().toISOString();
    fs.mkdirSync(slopDir(state), { recursive: true });
    appendLines(outcomesFile(state), payload.findings.map(f => ({ at, branch: payload.branch ?? null, lane: payload.lane ?? null, run: payload.run ?? null, head: payload.head,
      fix: payload.fix ?? null, rule: f.rule, fp: f.fp, file: f.file, line: f.line, action: payload.action })));
    const off = [...fixOff(state)].filter(k => !was.has(k));
    if (off.length) {
      const rep = slopReport(state) || { day: null, at: null, main: null, line: 'slop: no daily report yet' };
      writeJ(path.join(slopDir(state), 'report.json'), { ...rep, line: `${rep.line}; autofix OFF for ${off.join(', ')}: ${DEMOTE.reverts} of its last ${DEMOTE.last} fixes turned the Done check red` });
    }
    return { off };
  }
  throw new Error(`hostWrite: unknown payload type ${payload.type}`);
}

/** one line per finding for a worker / a resume prompt; the path in backticks (it is code: the dashboard's prose shows it as a path) */
// RM-27 S2: a finding on a generated file or a test fixture says so (classes.mjs originOf), so no one "fixes" the output or the bad case
export const findingLine = f => { const o = originOf(f.file); return `${f.rule} \`${f.file}${f.line ? ':' + f.line : ''}\`${o ? ` (${o})` : ''} ${f.msg} [${f.fp}]`; };
/** RM-27: the waiver path for one finding - the one way a finding may stay (owner / controller only) */
export const waiverCmd = f => `norn rec add waiver --rule ${f.rule} --scope ${f.fp} --why "<why it may stay>"`;
// the last line of a finding's explanation: how it may stay. The second voice's is its author's to answer, a rule's the owner's to waive
const stayLine = f => (isAsk(f) ? `right as it is: norn slop answer ${f.fp} --why "<why it is right>"` : `keep it: only the owner or the controller waives a finding: ${waiverCmd(f)}`);
/** RM-27 S2: what a finding's origin means for fixing it, one plain line (null = a plain file) */
const originLine = (f, o) => ({ generated: 'generated - this file is made by a generator: fix the generator or its input, not this file (a hand edit is lost at the next generation)',
  fixture: `fixture - this file is test data on purpose: fix the test that reads it, or waive the finding: ${waiverCmd(f)}` })[o] || null;
/** RM-27: a finding with its rule explanation and its origin (generated | fixture, absent for a plain file), as the CLI's --json tells it */
export const explained = (f, projectDir = null) => { const o = originOf(f.file, projectDir); return { ...f, explain: explainOf(f.rule, projectDir), ...(o ? { origin: o } : {}) }; };
/** RM-27: a finding's rule explanation as lines (what / why / fix / origin / how it may stay), for the CLI and the resume prompt; [] = no such rule */
export function explainLines(f, { pad = '    ', projectDir = null } = {}) {
  const x = explainOf(f.rule, projectDir), o = originLine(f, originOf(f.file, projectDir));
  return x ? [`${pad}what: ${x.what}`, `${pad}why:  ${x.why}`, `${pad}fix:  ${x.fix}`, ...(o ? [`${pad}origin: ${o}`] : []), pad + stayLine(f)] : [];
}
