// META-SLOP-A (REVIEW-FABLE 3.4): the daily report - trends per area (raw counts, the absolute change beside every %), lines of
// code, the git sweep list - written once a day on the existing schedule (the tick starts `norn slop daily` detached) and ONE line
// for the check-in digest. No badge, no tab (slice B). A start that wrote no report by the next tick is a digest row (audit D4).
// doc-findings-view H5: the "Rule register" section ends with SloppaChoppa's recommendations (homes.mjs recommend over the kept
// instructions view, the data Docs > Rules is built from), so the report and the page cannot disagree.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { locReport, num, delta } from './loc.mjs';
import { CLASSES, APART } from './classes.mjs';
import { sweep, formatSweep } from './sweep.mjs';
import { hostWrite, slopReport, slopDir, slopHolds, openBlocks, findingLine, meterSeries, slopChecks, slopLandings, slopSeries } from './host.mjs';
import { activeWaivers } from './waivers.mjs';
import { spawnOutside } from '../jobguard.mjs';
import { slopOn } from '../policy.mjs';
import { inDir } from '../monorepo.mjs';
import { readText } from '../fsnap.mjs';
import { landedUnchecked, landedWords } from './landed.mjs';
import { mainTip, projectSlop } from './runend.mjs';
import { readEvents, recordsFile } from '../records.mjs';
import { meterOf, meterInput, meterPoint, meterDelta, loadMeter } from './meter.mjs';
import { loadRegister, drift, renderDrift, follow, applyFollow, sourceFiles, filesUnder } from './register.mjs';
import { recommend, homesOfView, renderHomes } from './homes.mjs';
import { insViewFile } from '../ctxitems.mjs';
import { gitRun, blobs, patterns, matchAny } from './check.mjs';
import { landingPoints, growthOf, renderGrowth, hotspots, fanList, treeNumbers, structurePoint, renderStructure } from './measure.mjs';
import { runTool } from './tools.mjs';
import { loadDeliverables } from '../deliverables.mjs';
import { readSignals, checkLine } from '../codesignals.mjs';

const today = now => new Date(now).toISOString().slice(0, 10);

/** what the gate could NOT see in the week's run-end checks (a stored check with `run`; the doors and `norn slop check` have no voice by
 * design): the run ends whose second voice could not run (an M* model rule's "could not run") by kind of why, most first, and those that
 * touched Rust with no clippy log (LR/no-evidence) -> { n, voice: { k, whys: [[kind, n]] }, rust: { k } }. A kind is the why up to its
 * first ":" or "(", numbers out: each risk-rank skip's why holds its own numbers, so the commonest exact string was always the cap's. */
const kindOf = why => why.split(/[:(]/)[0].replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
export function blindSpots(checks, now = Date.now()) {
  const ends = checks.filter(c => c.run && Date.parse(c.at) > now - 7 * 864e5), whys = new Map();
  const voice = ends.filter(c => { const f = c.findings.find(x => /^M\d+$/.test(x.rule) && /^could not run: /.test(x.msg)); if (f) { const w = kindOf(f.msg.slice(15)); whys.set(w, (whys.get(w) || 0) + 1); } return !!f; });
  return { n: ends.length, voice: { k: voice.length, whys: [...whys].sort((a, b) => b[1] - a[1]) }, rust: { k: ends.filter(c => c.findings.some(f => f.rule === 'LR/no-evidence')).length } };
}
const blindWords = b => [b?.voice.k ? `second voice: could not run ${b.voice.k} of ${b.n} (${b.voice.whys.map(([w, n]) => `${n} ${w}`).join(', ')})` : '', b?.rust.k ? `Rust unchecked: ${b.rust.k} of ${b.n} run ends touched *.rs with no clippy log` : ''].filter(Boolean);

/** the report from a LOC report + a sweep: { markdown, line } */
export function renderDaily(loc, sw, { day, holds = [], waivers = 0, landed = [], resumes = 0, meter = null, growth = null, structure, register = null, homes = null, blind = null, ranks = null } = {}) {
  const then = loc.series.length > 7 ? loc.series[loc.series.length - 8] : loc.series[0];
  const L = [`# SloppaChoppa daily ${day}`, '', `Lines of code (non-blank, git) at ${loc.ref} ${loc.head.slice(0, 7)}; the change is against ${then?.day ?? '-'}.`, '',
    '| class | lines | 7 d |', '|---|---:|---:|', ...CLASSES.map(c => `| ${c} | ${num(loc.totals[c])} | ${delta(loc.totals[c], then?.totals[c] ?? 0)} |`),
    `| apart (not in the totals) | ${APART.map(c => `${c} ${num(loc.apart[c])}`).join(', ')} | |`, '', '## Areas', '',
    '| area | code | 7 d | tests | 7 d | docs | config |', '|---|---:|---:|---:|---:|---:|---:|'];
  for (const [a, v] of Object.entries(loc.areas).sort((x, y) => (y[1].code || 0) - (x[1].code || 0))) {
    const t = then?.areas[a] || {};
    L.push(`| ${a} | ${num(v.code || 0)} | ${delta(v.code || 0, t.code || 0)} | ${num(v.tests || 0)} | ${delta(v.tests || 0, t.tests || 0)} | ${num(v.docs || 0)} | ${num(v.config || 0)} |`);
  }
  const week = loc.landings.filter(l => then && l.day > then.day), big = week.filter(l => l.big);
  L.push('', `## Landings in 7 d: ${week.length}; big (> 1,500 changed code lines): ${big.length}`, '');
  for (const l of big) L.push(`- ${l.day} ${l.sha.slice(0, 7)} +${num(l.added.code || 0)} -${num(l.deleted.code || 0)} code: ${l.subject.slice(0, 100)}`);
  L.push('', '## Git sweep', '', '```', formatSweep(sw), '```', '', `## Held by slop: ${holds.length}; active waivers: ${waivers}; slop resumes in 7 d: ${resumes}`, '');
  for (const h of holds) L.push(`- ${h.branch}: ${h.open} open BLOCK (${h.rules})`);
  // RM-44 B: the landings on main since the last report that no stored check names (an admin merge, a direct push), with their findings
  if (landed.length) L.push('', `## Landed unchecked: ${landed.length}`, '');
  for (const l of landed) L.push(`- ${l.sha.slice(0, 7)} ${l.subject.slice(0, 100)}: ${landedWords(l, { full: true })}`, ...l.findings.map(f => `  - ${f.level} ${findingLine(f)}`));
  // slop-meter S1: the meter's score and band, its groups worst first and the 10 worst offenders (meter = meterOf's result + delta, or { error })
  if (meter) L.push('', meter.error ? `## Meter: could not run`
    : `## Meter: ${meter.score} ${meter.band}${meter.delta === null ? '' : ` (${meter.delta >= 0 ? '+' : ''}${meter.delta} in 7 d)`}`, '', meter.error ? meter.error : `At ${(meter.sha || '').slice(0, 7)}, meter.json ${meter.hash}.`, '');
  if (meter && !meter.error) {
    L.push('| group | score |', '|---|---:|', ...Object.entries(meter.groups).sort((a, b) => b[1] - a[1]).map(([g, s]) => `| ${g} | ${s} |`), '', 'The 10 worst offenders (points of the total):', '');
    meter.top.forEach((o, i) => L.push(`${i + 1}. ${o.pts} ${o.signal} \`${o.file}${o.line ? ':' + o.line : ''}\` ${o.what}`));
  }
  // S4 (SPEC 4.1 d-f, 4.4 U2): the week's top merges by growth, each area's share, the hotspots, fan-in / fan-out (growthOf's result, or { error })
  if (growth) L.push('', ...renderGrowth(growth));
  // RM-42 S2: the standing numbers (functions over a cap, the excess, the files over the file cap) and their change in 7 d (renderStructure's input, or { error })
  L.push(...renderStructure(structure));
  // S7: the rule register's drift numbers and the deferrals that came due (registerDrift's result, or { error }); H5: then the
  // recommendations (homesNow's result: recommend's, null = no kept view, or { error })
  if (register) L.push('', ...renderDrift(register), ...renderHomes(homes));
  // RM-a-70: do the fix-first and importance rankings of 90 days ago predict the fixes since (the code signals' check, checkLine's words)
  if (ranks) L.push('', `## Rank check${ranks.sha ? ` (signals at ${ranks.sha})` : ''}`, '', ...ranks.lines.map(w => `- ${w}`));
  // what the gate could not see in 7 d (blindSpots' result): a part only when its k > 0
  const bw = blindWords(blind);
  if (bw.length) L.push('', '## What the gate could not see in 7 d', '', ...bw.map(w => `- ${w}`));
  const c = then ? delta(loc.totals.code, then.totals.code) : '', mw = !meter ? '' : meter.error ? 'meter could not run; ' : `meter ${Math.round(meter.score)} ${meter.band}; `;
  const line = `slop ${day}: ${mw}code ${num(loc.totals.code)}${c ? ` ${c} in 7 d` : ''}, tests ${num(loc.totals.tests)}; big landings ${big.length}; branches: `
    + `${sw.real.length} real (${sw.real.filter(r => r.conflicts).length} conflict), ${sw.empty.length} empty; worktrees: ${sw.dead.length} dead, ${sw.at_risk.length} AT RISK; `
    + `${sw.remote_merged.length} remote merged; slop resumes ${resumes} in 7 d`
    + (landed.length ? `; LANDED UNCHECKED ${landed.length}: ${landed.map(l => `${l.sha.slice(0, 7)} (${landedWords(l)})`).join(', ')}` : '')
    + (register && !register.error ? `; rules with no check: ${register.noCheck}` : '') + bw.map(w => `; ${w}`).join('');
  return { markdown: L.join('\n') + '\n', line };
}

/** SPEC 4.7: the tree's deferrals (K22's patterns at ref) whose cited records are all known and one of them no longer open */
export function dueDeferrals(repo, ref, rule, resolve) {
  if (!rule?.cite || !resolve) return [];
  const files = gitRun(repo, ['ls-tree', '-r', '-z', '--name-only', ref]).split('\0').filter(f => f && matchAny(rule.files, f) && !matchAny(rule.exclude, f));
  return blobs(repo, files.map(f => `${ref}:${f}`)).flatMap((t, i) => (t === null ? [] : patterns(rule, t, files[i], { resolve }))).flatMap(f => {
    const ids = f.snippet.match(new RegExp(rule.cite.id, 'g')) || [], st = ids.map(id => [id, resolve(id)]);
    return ids.length && st.every(([, s]) => s) && st.some(([, s]) => !rule.cite.open.includes(s)) ? [{ ...f, ids: st.filter(([, s]) => !rule.cite.open.includes(s)).map(([id, s]) => `${id} is ${s}`) }] : [];
  });
}

/** H1: the texts of the register's sources: the repo globs over the files at main's tip (no tip: none), the project globs over the
 * project folder -> { source: text } */
export function registerTexts(reg, { repo, projectDir, tip }) {
  const at = tip ? gitRun(repo, ['ls-tree', '-r', '--name-only', tip]).split('\n').filter(Boolean) : [], fs_ = sourceFiles(reg, { repo: at, project: filesUnder(projectDir) });
  const rt = tip ? blobs(repo, fs_.repo.map(p => `${tip}:${p}`)) : [];
  return { ...Object.fromEntries(fs_.repo.map((p, i) => [p, rt[i] ?? null])), ...Object.fromEntries(fs_.project.map(p => [p, readText(path.join(projectDir, p))])) };
}
/** H1 (PLAN-HOMES s.2 step 3): a moved sentence is followed by code: each row whose quote moved to another source gets that source,
 * written into register.json (dryRun: only listed) -> { moves, texts, reg } (reg: the register after the moves) */
export function followRegister({ repo, projectDir, tip, dryRun = false }) {
  const reg = loadRegister(projectDir);
  if (!reg) return { moves: [], texts: {}, reg: null };
  // no main tip: the repo sources hold no text, so every repo row would look moved to a project file with the same sentence
  const texts = registerTexts(reg, { repo, projectDir, tip }), moves = tip ? follow(reg, texts) : [];
  if (!dryRun) applyFollow(projectDir, moves);
  const to = new Map(moves.map(m => [m.id, m.to]));
  return { moves, texts, reg: { ...reg, rows: reg.rows.map(w => (to.has(w.id) ? { ...w, source: to.get(w.id) } : w)) } };
}
/** S7 (SPEC 4.5, 4.7): the register's drift at main's tip (repo sources from git, project sources from the folder) over the week's stored
 * checks, after following the moved sentences, and the deferrals that came due -> drift's result + followed + due, or { error } (no
 * register yet, or one that could not be read) */
export function registerDrift({ repo, state, projectDir, tip, now = Date.now() }) {
  try {
    if (!loadRegister(projectDir)) return { error: 'no register (rules/slop/register.json in the project folder)' };
    const { moves, texts, reg } = followRegister({ repo, projectDir, tip });
    const ps = projectSlop({ state, projectDir }), week = slopChecks(state).filter(c => Date.parse(c.at) > now - 7 * 864e5);
    return { ...drift(reg, texts, week), followed: moves, due: tip ? dueDeferrals(repo, tip, ps.rules.find(r => r.id === 'K22'), ps.resolve) : [] };
  } catch (e) { return { error: `could not run: ${String(e.message).split('\n')[0].slice(0, 300)}` }; }
}

/** H5 (PLAN-HOMES s.5): recommend over the kept instructions view (<state>/instructions-view.json, the page's data) -> its result + at (the
 *  view's time) | null (no view kept yet) | { error } (a torn file) */
export function homesNow(state, now = Date.now()) {
  let b;
  try { b = JSON.parse(readText(insViewFile(state)) ?? 'null'); } catch (e) { return { error: `could not read the kept view: ${String(e.message).split('\n')[0].slice(0, 200)}` }; }
  return b?.v ? { ...recommend(homesOfView(b.v, { now })), at: b.at ?? null } : null;
}

/** RM-a-70: the project's stored rank check (docs/code-signals.md) in the report's words -> { sha (the signals' commit) | null, lines } */
export function rankLines(state) {
  let s;
  try { s = readSignals(state); } catch (e) { return { sha: null, lines: [`could not read the code signals: ${String(e.message).split('\n')[0].slice(0, 300)}`] }; }
  return { sha: s?.sha ?? null, lines: ['fix_first', 'importance'].map(k => checkLine(s?.check ?? null, k)) };
}

// SloppaChoppa 2 S2: the run ends that went back to their lane with slop BLOCK findings (a resume round each) - what `norn done` saves
export const slopResumes = (state, now = Date.now()) => readEvents(recordsFile(state, 'run')).filter(e => e.kind === 'run' && e.ev === 'resume' && e.data?.slop && Date.parse(e.ts) > now - 7 * 864e5).length;

/** the daily run: build, write through the host, return { line, file }. own = { name, subdir } of a monorepo project: the lines of
 * code are its folder's, the sweep its own branches and worktrees (repo stays the top level). main / remote / projectDir / rules /
 * tool: the landed-unchecked list (landed.mjs), from the main the last report saw to main now */
export function dailyReport({ repo, state, now = Date.now(), own = null, main = 'main', remote = 'origin', projectDir = null, rules = null, tool }) {
  const home = own ? inDir(repo, own.subdir) : repo;
  const day = today(now), loc = locReport(home, { since: today(now - 7 * 864e5), until: day }), sw = sweep(repo, { state, now, own });
  const holds = Object.entries(slopHolds(state)).map(([branch]) => ({ branch, blocks: openBlocks(state, branch, { now }) })).filter(h => h.blocks.length)
    .map(h => ({ branch: h.branch, open: h.blocks.length, rules: [...new Set(h.blocks.map(b => b.rule))].join(' ') }));
  const tip = mainTip(repo, { main, remote });
  const landed = landedUnchecked({ repo, state, to: tip, since: slopReport(state)?.main ?? null, own, projectDir, rules, ...(tool ? { tool } : {}) });
  // slop-meter S1: the meter at the head the lines were counted at; a meter that throws is said in the report and the line, and the
  // rest of the report is still written (the point then carries no meter)
  const past = meterSeries(state).filter(p => p.day < day);
  let meter;
  try { const { texts, git } = meterInput(home, { ref: loc.head, now }), m = meterOf(texts, git, loadMeter(), { prev: past.at(-1)?.band ?? null }); meter = { ...m, delta: meterDelta(past, day, m.score) }; }
  catch (e) { meter = { error: String(e.message).split('\n')[0].slice(0, 300) }; }
  const { growth, structure, fills } = measureWeek({ home, state, loc, day, now, tool: tool || runTool });
  const { markdown, line } = renderDaily(loc, sw, { day, holds, waivers: activeWaivers(state, now).length, landed, resumes: slopResumes(state, now), meter, growth, structure, register: registerDrift({ repo, state, projectDir, tip, now }), homes: homesNow(state, now), blind: blindSpots(slopChecks(state), now), ranks: rankLines(state) });
  const point = { loc: { totals: loc.totals, apart: loc.apart, areas: loc.areas }, sweep: { real: sw.real.length, conflicts: sw.real.filter(r => r.conflicts).length,
    empty: sw.empty.length, unrelated: sw.unrelated.length, dead: sw.dead.length, at_risk: sw.at_risk.length, remote_merged: sw.remote_merged.length }, ...(meter.error ? {} : { meter: meterPoint(meter) }), ...(structure.error ? {} : { structure: structure.now }) };
  const fill = Object.fromEntries(loc.series.filter(p => p.day !== day).map(p => [p.day, { loc: { totals: p.totals, areas: p.areas }, filled: true, ...(fills[p.day] ? { structure: fills[p.day] } : {}) }]));
  return { line, ...hostWrite(state, { type: 'daily', day, report: markdown, line, point, fill, main: tip }) };
}

/** RM-42 S2: the structure points of days the series lacks, from git: days = loc series points [{ day, sha, totals }]; one measure pass per
 *  distinct head (known: a treeNumbers result already made, reused for its head) -> { day: structurePoint } */
export function structureDays(repo, days, { tool, known = null }) {
  const by = new Map(known ? [[known.sha, known]] : []);
  return Object.fromEntries(days.map(p => [p.day, structurePoint(by.get(p.sha) || by.set(p.sha, treeNumbers(repo, p.sha, { tool })).get(p.sha), p.totals)]));
}
/**
 * The daily's measured part -> { growth, structure (renderStructure's input, or { error }), fills ({ day: structurePoint } of the
 * week's days the series lacked) }. RM-42 S2: ONE measure pass over the tree at the head the lines were counted at serves the day's
 * structure numbers and the hotspots (they made a pass of their own over nearly the same files), plus one per missed day of the week.
 * S4: a point per landing of the week not stored yet (a missed day is filled from git). A part that throws is said; the rest is written.
 */
function measureWeek({ home, state, loc, day, now, tool }) {
  const err = e => ({ error: String(e.message).split('\n')[0].slice(0, 300) }), have = slopSeries(state).days;
  let tree, fills = {}, growth, points = slopLandings(state);
  try { tree = treeNumbers(home, loc.head, { tool }); fills = structureDays(home, loc.series.filter(p => p.day !== day && !have[p.day]?.structure), { tool, known: tree }); } catch (e) { tree = err(e); }
  try {
    const items = Object.fromEntries(Object.values(loadDeliverables(state)).filter(d => d.data?.branch).map(d => [d.data.branch, d.id]));
    const fresh = landingPoints(home, loc.ref, today(now - 7 * 864e5), { tool, items, skip: new Set(points.map(p => p.sha)) });
    if (fresh.length) hostWrite(state, { type: 'landings', points: fresh });
    points = [...points, ...fresh];
    growth = growthOf({ loc, points, hotspots: tree.error ? null : hotspots(home, loc.ref, { complexity: tree.complexity, now }), fan: fanList(home, loc.ref) });
  } catch (e) { growth = err(e); }
  const then = loc.series.length > 7 ? loc.series[loc.series.length - 8] : loc.series[0], was = then && then.day !== day ? (have[then.day]?.structure ?? fills[then.day]) : null;
  return { growth, fills, structure: tree.error ? tree : { now: structurePoint(tree, loc.totals), then: was ? { day: then.day, point: was } : null, top: tree.top, points: points.filter(p => !then || p.day > then.day) } };
}

// daily.missed { since, n }: the starts since `since` that wrote no report (a report written after `since` ends the run of misses)
const missedFile = state => path.join(slopDir(state), 'daily.missed');
const missedOf = state => { const t = readText(missedFile(state)); return t ? JSON.parse(t) : null; };
const writeMissed = (state, m) => fs.writeFileSync(missedFile(state), JSON.stringify(m));

/** the tick's hook: start `norn slop daily` detached once a day (not while one started in the last 30 min). -> the tick-log words | null */
export function tickSlop(p, state, { metaCmd, spawnFn, now = Date.now() } = {}) {
  if (!p?.file || !slopOn(p.policy)) return null;   // the one switch (policy.slop.enabled) off = no report
  if (slopReport(state)?.day === today(now)) return null;
  const mark = path.join(slopDir(state), 'daily.started');
  const last = Number(readText(mark));
  if (last && now - last < 30 * 60e3) return null;
  fs.mkdirSync(slopDir(state), { recursive: true });
  // the last start wrote no report since: it died (stdio is ignored) - counted for the digest row, never silent (audit D4)
  if (last && !(Date.parse(slopReport(state)?.at) >= last)) { const m0 = missedOf(state), m = m0 && !(Date.parse(slopReport(state)?.at) > Date.parse(m0.since)) ? m0 : null; writeMissed(state, { since: m?.since ?? new Date(last).toISOString(), n: (m?.n ?? 0) + 1 }); }
  fs.writeFileSync(mark, String(now));
  const args = [metaCmd, 'slop', 'daily', '--project', p.file, '--state', state];
  let r = spawnFn ? spawnFn(process.execPath, args) : (env => (env.META_JOB ? spawnOutside(process.execPath, args, { cwd: p.root }) : null))(process.env);
  if (!r) { const c = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); r = { pid: c.pid }; }
  return `slop daily: started pid ${r?.pid ?? '?'}`;
}

/** the ONE digest row: the last daily line + the branches slop holds now */
export function digestRow(state, now = Date.now()) {
  const rep = slopReport(state);
  const held = Object.keys(slopHolds(state)).filter(b => openBlocks(state, b, { now }).length);
  const m = missedOf(state), dead = m && !(Date.parse(rep?.at) > Date.parse(m.since)) ? `; slop daily: ${m.n} start(s) since ${m.since} wrote no report (norn slop daily by hand shows why)` : '';
  if (!rep && !held.length && !dead) return null;
  return { id: 'slop', line: `${rep ? rep.line : 'slop: no daily report yet'}${dead}${held.length ? `; HELD by slop: ${held.join(', ')} (norn slop check / a waiver)` : ''}` };
}
