// META-SLOP-A (REVIEW-FABLE 2.5 "he returns data, Norn writes"): the ONE writer of SloppaChoppa. The checks, the line counts and
// the sweep return result objects; hostWrite turns them into Norn's files under <state>/slop/ (hostRate the owner's thumbs):
//   holds.json   { [branch]: { lane, run, base, head, at, blocks, resumed? } } - a branch with BLOCK findings; the merge waits on it
//   series.json  { days: { YYYY-MM-DD: { loc, sweep, meter?, structure? } } } - the daily points (trends); a day no daily ran is filled from git
//                ({ loc, structure?, filled: true }); structure (RM-42 S2): the functions over each cap, the summed excess, the files over the file cap
//   landings.jsonl one point per landing on main { sha, day, branch, item, subject, code_net, tests_net, moves } (S4: which merge moved it; S2: moves by kind)
//   checks.jsonl one line per check { branch, base, head, hash (the rule set), findings (the new ones, every level), voice_reads? (the
//                second voice's calls: the daily cap counts them), voice_routed? (endCheck's with a voice routed: the run end reads only such a line) } - the door reads it
//   REPORT.md + report.json - the daily report, its one digest line and the main it read to; daily.started / daily.missed - a daily start, the ones that wrote nothing
//   ratings.jsonl one line per thumb on a model finding { fp, rule, up, by, at } (RM-43: the second voice's precision; the last one counts)
//   outcomes.jsonl one line per finding the run end acted on { at, branch, lane, run, head, fix, rule, fp, file, line, action } (S1c: autofix | reverted | resume)
// Waivers are records (WVR-n, waivers.jsonl; waivers.mjs, and their committed copy slop-waivers.json); a block is open while no active waiver covers it.
import fs from 'node:fs';
import path from 'node:path';
import { readText } from '../fsnap.mjs';
import { activeWaivers, covers } from './waivers.mjs';
import { explainOf } from './check.mjs';
import { originOf } from './classes.mjs';

export const slopDir = state => path.join(state, 'slop');
const readJ = (f, dflt) => { const t = readText(f); return t === null ? dflt : JSON.parse(t); };   // META-DASH-ASYNC R1: snapshot-aware (lib/fsnap.mjs)
export const slopFiles = state => [holdsFile(state), path.join(slopDir(state), 'report.json'), path.join(slopDir(state), 'series.json')];
/** guard-speed S1: the logs the Guard reads (checks, ratings): the dashboard follows them in memory (store.mjs), never reads them whole */
export const slopLogs = state => [checksFile(state), ratingsFile(state)];
function writeJ(f, v) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f); }
const holdsFile = state => path.join(slopDir(state), 'holds.json');
const checksFile = state => path.join(slopDir(state), 'checks.jsonl');
const ratingsFile = state => path.join(slopDir(state), 'ratings.jsonl');
const outcomesFile = state => path.join(slopDir(state), 'outcomes.jsonl');
const landingsFile = state => path.join(slopDir(state), 'landings.jsonl');

export const slopHolds = state => readJ(holdsFile(state), {});
export const slopReport = state => readJ(path.join(slopDir(state), 'report.json'), null);
export const slopSeries = state => readJ(path.join(slopDir(state), 'series.json'), { days: {} });
/** S4: the stored landing points, oldest first */
export const slopLandings = state => (readText(landingsFile(state)) || '').split('\n').filter(Boolean).map(l => JSON.parse(l));
/** slop-meter S1: the days that carry a meter, oldest first: [{ day, ...point.meter }] (the band's hysteresis, the strip, the gauge) */
export const meterSeries = state => Object.entries(slopSeries(state).days).filter(([, p]) => p?.meter).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, p]) => ({ day, ...p.meter }));

/** the blocks no active waiver covers */
export const unwaived = (state, blocks, { now = Date.now() } = {}) => { const ws = activeWaivers(state, now); return blocks.filter(b => !ws.some(w => covers(w, b))); };
/** the BLOCK view (holds.json: the dashboard, the digest, the daily): a held branch's last check's blocks no active waiver covers.
 * Never a merge gate - the door (door.mjs) reads the stored check of the head it merges */
export function openBlocks(state, branch, { now = Date.now() } = {}) {
  const h = slopHolds(state)[branch];
  return h ? unwaived(state, h.blocks, { now }) : [];
}
/** every stored check, oldest first: { branch, base, head, hash, lane, run, at, findings (the new ones, every level; a rule that could not run is one of them) } */
export const slopChecks = state => (readText(checksFile(state)) || '').split('\n').filter(Boolean).map(l => JSON.parse(l));

// The same diff and selected rules, plus the routed voice when required. Unknown bases never prove a check.
export function storedCheck(state, { branch, base, head, hash, voice = null }) {
  if (!base || !head || !hash) return null;
  return slopChecks(state).findLast(c => c.branch === branch && c.base === base && c.head === head && c.hash === hash && (!voice || c.voice_routed)) || null;
}

// ---------- RM-43: the second voice's ratings (audit REPORT sec. 5 "Level") ----------
// a model rule may be set to BLOCK at 90 % precision over 20 rated findings and drops to TREND under 50 % (over as many): the
// precision view says so; the change itself is a record the owner or the controller makes (overrides.json), never automatic
export const RATING = { rated: 20, block: 0.9, trend: 0.5 };
/** rating rows (oldest first) -> fp -> its last rating { fp, rule, up, by, at } */
export const ratedOf = rows => new Map(rows.map(r => [r.fp, r]));
export const slopRatings = state => ratedOf((readText(ratingsFile(state)) || '').split('\n').filter(Boolean).map(l => JSON.parse(l)));
const modelFinding = (state, fp) => slopChecks(state).flatMap(c => c.findings).find(f => f.fp === fp && f.voice) || null;
/** the second voice's calls today (UTC), from the stored checks: the daily cap (policy.slop.voice_reads_per_day) counts these */
export function voiceReadsToday(state, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  return slopChecks(state).filter(c => String(c.at || '').slice(0, 10) === day).reduce((n, c) => n + (c.voice_reads || 0), 0);
}
/** the unrated model findings of each branch's last check: [{ branch, run, findings }]; checks / rated (ratedOf): the dashboard's kept rows (store.mjs), else read */
export function voiceFindings(state, { checks = slopChecks(state), rated = slopRatings(state) } = {}) {
  const last = new Map();
  for (const c of checks) if (c.branch) last.set(c.branch, c);
  return [...last.values()].map(c => ({ branch: c.branch, run: c.run, findings: c.findings.filter(f => f.voice && !rated.has(f.fp)) })).filter(b => b.findings.length);
}
/** per model rule: { rule, title, level, shadow, rated, up, precision (null: none rated), suggest: 'BLOCK' | 'TREND' | null } */
export function voicePrecision(state, rules, { rated = slopRatings(state) } = {}) {
  const all = [...rated.values()];
  return rules.map(r => {
    const mine = all.filter(x => x.rule === r.id), up = mine.filter(x => x.up).length, precision = mine.length ? up / mine.length : null;
    const suggest = mine.length < RATING.rated ? null : precision >= RATING.block ? 'BLOCK' : precision < RATING.trend ? 'TREND' : null;
    return { rule: r.id, title: r.title, level: r.level, shadow: !!r.shadow, rated: mine.length, up, precision, suggest };
  });
}

// ---------- SloppaChoppa 2 S1c (SPEC 3.5): the outcomes of the run end's autofix, and its demotion rule ----------
export const slopOutcomes = state => (readText(outcomesFile(state)) || '').split('\n').filter(Boolean).map(l => JSON.parse(l));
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
  const have = new Set(rebuild ? [] : slopLandings(state).map(p => p.sha)), add = points.filter(p => !have.has(p.sha) && have.add(p.sha)), text = add.map(p => JSON.stringify(p) + '\n').join('');
  fs.mkdirSync(slopDir(state), { recursive: true });
  if (rebuild) fs.writeFileSync(landingsFile(state), text);
  else if (add.length) fs.appendFileSync(landingsFile(state), text);
  return { added: add.length };
}
/**
 * The one host write. payload.type:
 *  check  { branch, lane?, run?, base, head, hash (the rule set's), blocks, findings, voice_reads?, voice_routed? } -> one line in checks.jsonl
 *         (the new findings of every level) + the branch's hold set (blocks) or dropped (none); -> { open, check }
 *  daily  { day, report (markdown), line (the digest line), point ({ loc, sweep, meter?, structure? }), fill? ({ day: point } from git: a day with no point gets
 *         it, a day with no structure gets its structure), main (the sha the landed-unchecked list ran to) } -> the report files
 *  landings { points, rebuild? } -> one line per point whose sha is not stored yet in landings.jsonl -> { added }; rebuild: the file is
 *         these points (RM-42 S2: the stored points measured again from git, each with its moves)
 *  outcome { branch, lane?, run?, head (the unfixed head), fix? (the autofix commit), action, findings } -> one line per finding in
 *         outcomes.jsonl; a class this switches off is said ONCE on the digest's slop line (report.json; the next daily replaces it) -> { off }
 */
export function hostWrite(state, payload) {
  if (payload.type === 'check') {
    if (!payload.hash) throw new Error('hostWrite check: no rule-set hash (a stored check is keyed on branch, base, head and selected rules)');
    const holds = slopHolds(state), { branch } = payload, at = payload.at || new Date().toISOString();
    const check = { branch: branch ?? null, base: payload.base, head: payload.head, hash: payload.hash, lane: payload.lane ?? null, run: payload.run ?? null, at,
      findings: payload.findings.filter(f => f.new !== false), ...(payload.voice_reads ? { voice_reads: payload.voice_reads } : {}), ...(payload.voice_routed ? { voice_routed: true } : {}) };
    fs.mkdirSync(slopDir(state), { recursive: true });
    fs.appendFileSync(checksFile(state), JSON.stringify(check) + '\n');
    if (!branch) return { open: unwaived(state, payload.blocks), check };
    if (payload.blocks.length) holds[branch] = { lane: payload.lane ?? null, run: payload.run ?? null, base: payload.base, head: payload.head,
      at, blocks: payload.blocks };
    else delete holds[branch];
    writeJ(holdsFile(state), holds);
    return { open: unwaived(state, payload.blocks), check };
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
    return { file: path.join(dir, 'REPORT.md') };
  }
  if (payload.type === 'landings') return writeLandings(state, payload.points, !!payload.rebuild);
  if (payload.type === 'outcome') {
    const was = fixOff(state), at = new Date().toISOString();
    fs.mkdirSync(slopDir(state), { recursive: true });
    fs.appendFileSync(outcomesFile(state), payload.findings.map(f => JSON.stringify({ at, branch: payload.branch ?? null, lane: payload.lane ?? null, run: payload.run ?? null, head: payload.head,
      fix: payload.fix ?? null, rule: f.rule, fp: f.fp, file: f.file, line: f.line, action: payload.action }) + '\n').join(''));
    const off = [...fixOff(state)].filter(k => !was.has(k));
    if (off.length) {
      const rep = slopReport(state) || { day: null, at: null, main: null, line: 'slop: no daily report yet' };
      writeJ(path.join(slopDir(state), 'report.json'), { ...rep, line: `${rep.line}; autofix OFF for ${off.join(', ')}: ${DEMOTE.reverts} of its last ${DEMOTE.last} fixes turned the Done check red` });
    }
    return { off };
  }
  throw new Error(`hostWrite: unknown payload type ${payload.type}`);
}
/** RM-43: a thumb on a model finding { fp, up (true: the finding is right), by } -> one line in ratings.jsonl (the last one counts); only a stored
 *  model finding is rated -> { rating }. On fs.promises (dash-speed S8b3): the dashboard's thumb is its caller, and a sync append blocks its loop */
export async function hostRate(state, { fp, up, by }) {
  if (typeof up !== 'boolean') throw new Error('hostRate: up is true or false');
  const f = modelFinding(state, fp);
  if (!f) throw new Error(`hostRate: no model finding ${fp} in the stored checks`);
  const rating = { fp: f.fp, rule: f.rule, up, by: by || null, at: new Date().toISOString() };
  await fs.promises.mkdir(slopDir(state), { recursive: true });
  await fs.promises.appendFile(ratingsFile(state), JSON.stringify(rating) + '\n');
  return { rating };
}

/** one line per finding for a worker / a resume prompt; the path in backticks (it is code: the dashboard's prose shows it as a path) */
// RM-27 S2: a finding on a generated file or a test fixture says so (classes.mjs originOf), so no one "fixes" the output or the bad case
export const findingLine = f => { const o = originOf(f.file); return `${f.rule} \`${f.file}${f.line ? ':' + f.line : ''}\`${o ? ` (${o})` : ''} ${f.msg} [${f.fp}]`; };
/** RM-27: the waiver path for one finding - the one way a finding may stay (owner / controller only) */
export const waiverCmd = f => `norn rec add waiver --rule ${f.rule} --scope ${f.fp} --why "<why it may stay>"`;
/** RM-27 S2: what a finding's origin means for fixing it, one plain line (null = a plain file) */
const originLine = (f, o) => ({ generated: 'generated - this file is made by a generator: fix the generator or its input, not this file (a hand edit is lost at the next generation)',
  fixture: `fixture - this file is test data on purpose: fix the test that reads it, or waive the finding: ${waiverCmd(f)}` })[o] || null;
/** RM-27: a finding with its rule explanation and its origin (generated | fixture, absent for a plain file), as the CLI's --json tells it */
export const explained = (f, projectDir = null) => { const o = originOf(f.file, projectDir); return { ...f, explain: explainOf(f.rule, projectDir), ...(o ? { origin: o } : {}) }; };
/** RM-27: a finding's rule explanation as lines (what / why / fix / origin / keep it), for the CLI and the resume prompt; [] = no such rule */
export function explainLines(f, { pad = '    ', projectDir = null } = {}) {
  const x = explainOf(f.rule, projectDir), o = originLine(f, originOf(f.file, projectDir));
  return x ? [`${pad}what: ${x.what}`, `${pad}why:  ${x.why}`, `${pad}fix:  ${x.fix}`, ...(o ? [`${pad}origin: ${o}`] : []), `${pad}keep it: only the owner or the controller waives a finding: ${waiverCmd(f)}`] : [];
}
