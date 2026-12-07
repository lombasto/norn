// META-UX-BUILD S7 (REPORT meta-ux-plan s.3 "End to end" 3-5, DIR-65 Q2 A): the fixer run of a Fix all directive. An ACTIVE directive a
// Send wrote (data.fixall = its decision) with no fixer run gets ONE queued docs-class run, started by code (the tick spawns
// `norn fix start DIR-n --queue`, the merge queue's pattern) through the normal queue: caps, slots, the weekly stop and the rate cap.
// The run is the audit's kind of run (read-only, its final message = its notes file) with a GENERATED brief: the ids, each finding's
// fix sentence / patch / picked way, its file + line. It answers in the audit format (audit.mjs parseAudit: hunks) plus one line per
// finding: drafted, or skipped and why. A run takes at most policy.fixer.batch findings; a Send approves ceil(n / batch) runs, never
// more (decision.data.runs; a decision without it approved ONE run). Node built-ins only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseAudit } from './audit.mjs';
import { readJsonS, readText as snapText } from './fsnap.mjs';
import { compileHookRule } from './scope.mjs';
import { atomicWrite } from './policy.mjs';
import { floorText, claudeRank, raiseToFloor } from './floor.mjs';
import { installHookRule, effectiveRules, patterns, overridePlan, KIND_PARAMS, LEVELS, EXPLAIN } from './slop/check.mjs';
import { loadRegister, registerFile, rowLine, uncovered, sentences, REG_CLASSES, GUARANTOR_KINDS } from './slop/register.mjs';
import { HARD_RE, guarantorKind } from './slop/homes.mjs';

export const FIX_LANE = 'fixall';
export const fixerDir = state => path.join(state, 'fixer');
const fwd = p => String(p ?? '').replace(/\\/g, '/');
const readOrNull = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const byCreated = (a, b) => String(a.created).localeCompare(String(b.created));

/** the batch size of one fixer run (policy.fixer.batch, defaults in policy.mjs) */
export const fixBatch = pol => Math.max(1, Number(pol?.fixer?.batch) || 40);
/** the runs a send of n findings needs */
export const runsFor = (n, batch) => Math.max(1, Math.ceil(n / batch));

/** the fixer runs of directive id (oldest first): lane fixall, the brief named <DIR>-<stamp>.brief.md */
// a queued run that the fill started is 'filled' (the started run is its own record) and a withdrawn one never ran: neither counts
export const fixRuns = (items, id) => Object.values(items).filter(i => i.kind === 'run' && i.data?.lane === FIX_LANE && !['filled', 'withdrawn'].includes(i.state) && path.basename(fwd(i.data.brief)).startsWith(`${id}-`)).sort(byCreated);

/** the decisions on directive id's results (lane fixall-result: apply / skip / discard), oldest first */
const verdicts = (items, id) => Object.values(items).filter(i => i.kind === 'decision' && i.data?.lane === 'fixall-result' && i.data.directive === id).sort(byCreated);

/** a run's batch: the ids its brief names (the brief is the record of what ran) */
export const briefIds = text => [...String(text ?? '').matchAll(/^- id: (\S+)/gm)].map(m => m[1]);

/**
 * the plan of one fixall directive: { id, dec, ids, approved, runs, live, done (ids a run took), resolved (applied / skipped /
 * discarded), left (no run took them yet), next (the next run's batch, null = start nothing), more (runs the rest needs) }
 * readBrief(run) -> the brief text of a run (its batch)
 */
export function fixPlan(dir, items, { batch = 40, readBrief = () => '' } = {}) {
  const ids = dir.data.findings || [], dec = items[dir.data.fixall];
  const extra = Object.values(items).filter(i => i.kind === 'decision' && i.data?.lane === FIX_LANE && i.data.rest_of === dir.id && i.state === 'in-force');
  const approved = (Number(dec?.data?.runs) || 1) + extra.reduce((n, d) => n + (Number(d.data.runs) || 1), 0);
  const runs = fixRuns(items, dir.id), live = runs.find(r => ['queued', 'claimed', 'running'].includes(r.state)) ?? null;
  // a verdict's open ids (hunks that did not apply) go back to the rest: a later batch can take them
  const vs = verdicts(items, dir.id), reopen = r => new Set(vs.filter(v => v.data.run === r.id).flatMap(v => v.data.open || []));
  const took = new Set(runs.filter(r => r.end?.outcome !== 'crash' && r.state !== 'cancelled').flatMap(r => { const o = reopen(r); return briefIds(readBrief(r)).filter(x => !o.has(x)); }));
  const resolved = new Set(vs.flatMap(v => v.data.ids || []));
  const left = ids.filter(x => !took.has(x) && !resolved.has(x));
  const counted = runs.filter(r => r.end?.outcome !== 'crash' && r.state !== 'cancelled').length;
  const next = !live && dir.state === 'active' && left.length && counted < approved ? left.slice(0, batch) : null;
  return { id: dir.id, dec: dec?.id ?? null, ids, approved, runs: runs.map(r => r.id), live: live?.id ?? null, done: [...took], resolved: [...resolved], left, next, more: left.length ? runsFor(left.length, batch) : 0 };
}

/** a path as the brief lists it: relative to the project root when it lies under it (the diff headers use it), else as it is */
const relTo = (root, p) => { const a = fwd(p), r = fwd(root).replace(/\/$/, ''); return r && a.toLowerCase().startsWith(r.toLowerCase() + '/') ? a.slice(r.length + 1) : a; };
/** a file's text with LF endings and no BOM, or null */
const plain = t => (t == null ? null : String(t).replace(/^﻿/, '').replace(/\r\n/g, '\n'));
/** the exact current lines around a finding (the fixer quotes its context from them): `<n>| <line>` */
const linesNow = (text, line, pad = 4) => {
  const ls = plain(text)?.replace(/\n$/, '').split('\n');
  if (!ls || !line) return null;
  const a = Math.max(1, line - pad), b = Math.min(ls.length, line + pad);
  return a > b ? null : ls.slice(a - 1, b).map((l, i) => `    ${a + i}| ${cut(l, a + i, a + i === line ? FIND_MAX : LINE_MAX)}`).join('\n');
};
// a long context line is cut (memory files hold 2000-char lines: 40 findings x 9 whole lines made a 329 kB brief) and says so;
// the finding's own line stays whole up to FIND_MAX (cut, the fixer skipped it: "the line is cut, so I cannot quote it")
const LINE_MAX = 300, FIND_MAX = 6000;
const cut = (l, n, max) => (l.length > max ? `${l.slice(0, max)}… [cut: ${l.length - max} more chars: Read line ${n} in the file to quote it whole]` : l);
/** the fixer run's prompt: a pointer to its brief file (a Windows command line holds ~32k chars; the brief can be far longer) */
export const fixerPrompt = brief => `Read ${fwd(brief)} (your brief: the findings, their lines now and the answer format) and do exactly that. You are READ-ONLY; your FINAL message is the answer.`;

// a place as the brief names it: a record id, or the path (relative to the root) with its line / range
const placeAt = (root, p) => (p.record ? p.record : `${relTo(root, p.file)}${p.line ? `:${p.line}${p.end ? `-${p.end}` : ''}` : ''}`);
// doc-findings-view S5 (F2): every place past the first is quoted too (a rule said twice is edited at its OTHER places: the brief's rule
// says context is copied from the lines now), at most QUOTE_PLACES of them (a check-19 finding has 30 places), the rest named
const QUOTE_PLACES = 3;
const placesNow = (root, places, readFile, ind = '  ') => {
  const fp = places.filter(p => p.file && p.line), q = fp.slice(0, QUOTE_PLACES).map(p => [p, linesNow(readFile(p.file), Number(p.line), 2)]).filter(([, n]) => n);
  return [...q.map(([p, n]) => `${ind}lines now at ${placeAt(root, p)}:\n${n.replace(/^ {4}/gm, `${ind}  `)}`), fp.length > QUOTE_PLACES ? `${ind}(${fp.length - QUOTE_PLACES} more place(s) not quoted: Read them in their files)` : null].filter(Boolean);
};

// ---------- doc-findings-view S5 (PLAN 4 "Curation", DEC-b-226 Q1 A, Q-b-111 Q2 A+C, Q3 A): the curation run of ONE file ----------
// "Curate this file" (the Docs reader's head) sends ONE item down this same path: a Fix all directive whose one finding is the file's
// curation row (id CUR-<hash of the path>). Its brief entry carries the file's section table (tokens, share, age, cold, never-move), every
// finding with a place in the file (all its places, their lines now, capped) and the owner's rulings; the run drafts the file's whole
// change, ONE result card applies it. No second runner, no second card kind: norn fix start, the tick, fixCards and Apply are Fix all's.
export const CURATE_RULINGS = [
  'Q1 = A: draft ONE diff of this file (and the new home a move needs); the owner applies it on one card. Nothing changes before Apply.',
  'Q2 = A + C: text that leaves goes to an on-demand file beside it (docs/) with ONE pointer line left in its place, or to a nested CLAUDE.md in the folder it is about. A dated state report moves out whole; a rule said twice keeps ONE home; history lines go to a dated note. Rules, hard stops and safety text never move: a section marked "never move" is trimmed in place.',
  'Q3 = A: change only this file and the one new home it needs; never another of the owner\'s home files or Norn\'s prompts.'];
export const curateId = file => `CUR-${createHash('sha1').update(fwd(file).toLowerCase()).digest('hex').slice(0, 10)}`;
export const isCurate = id => String(id).startsWith('CUR-');
/** why a scan row is curated only on the owner's own tap (Q3 A), or null (a project file): his home files, Norn's prompts and role files */
export const curateGuard = r => (r.machine_only ? "the owner's own home file" : r.norn_file ? "one of Norn's prompts" : r.generated ? 'a file Norn generates (a role file)' : null);
/** the curation row of one file, from the Docs reader's answer f (text, sections, measures, findings, load figures); keep(section, text) ->
 *  why it never moves (a hard-stop / safety section, a file read whole) or null. Stored in the findings file like any fixer row. */
export function curateRow(f, { keep = () => null } = {}) {
  const lines = String(f.text ?? '').replace(/\r\n/g, '\n').split('\n'), m = new Map((f.measures?.sections || []).map(x => [x[0], x]));
  const tot = (f.sections || []).reduce((n, s) => n + (m.get(s.line)?.[1] || 0), 0);
  const sections = (f.sections || []).map(s => { const x = m.get(s.line);
    return { line: s.line, end: s.end, title: s.depth ? String(lines[s.line - 1] ?? '').replace(/^\s*#+\s*/, '').replace(/\s*#+\s*$/, '').trim() : '(before the first heading)', tokens: x?.[1] ?? null,
      share: x && tot ? Math.round((100 * x[1]) / tot) : null, age: x?.[2] ?? null, cold: x ? x[3] : null, keep: keep(s, f.text) || null }; });
  const findings = (f.findings || []).filter(x => x.id && x.places?.length).map(x => ({ id: x.id, why: x.why ?? x.surface ?? x.title ?? null, action: x.fix?.action ?? x.action ?? null, places: x.places }));
  return { id: curateId(f.path), key: 'curate', places: [{ file: f.path, line: null }], action: 'draft ONE diff of this whole file by the owner\'s rulings below',
    why: `Curate ${path.basename(fwd(f.path))}: ${f.tokens ? `~${f.tokens} tokens, ` : ''}${f.lines ?? lines.length} lines, ${sections.length} section(s), ${findings.length} finding(s)${Number.isFinite(f.loads_day) ? `, ${f.loads_day} loads a day (~${f.tokens_day ?? 0} tokens a day)` : ''}`,
    curate: { days: f.measures?.days ?? null, sections, findings } };
}
// the curation entry's own lines in the brief: the rulings, the section table, every finding with all its places and their lines now
function curateLines(c, root, readFile) {
  const sec = s => `    - L${s.line}-${s.end} "${s.title}" · ${s.tokens ?? '?'} tokens${s.share === null ? '' : ` · ${s.share}%`}${s.age === null ? '' : ` · ${s.age} d`} · ${s.cold === 1 ? 'cold' : s.cold === 0 ? 'warm' : 'not measurable'} · ${s.keep ? `NEVER MOVE (${s.keep}): trim in place` : 'may move'}`;
  const fnd = x => [`    - ${x.id}: ${String(x.why ?? '').replace(/\s+/g, ' ').slice(0, 300)}${x.action ? ` fix: ${String(x.action).replace(/\s+/g, ' ').slice(0, 200)}` : ''}`, `      at: ${x.places.map(p => placeAt(root, p)).join(', ')}`, ...placesNow(root, x.places, readFile, '      ')];
  return ['  the owner\'s rulings:', ...CURATE_RULINGS.map(r => `    - ${r}`),
    `  sections (line · title · tokens · share · age · cold in ${c.days ?? '?'} days · move):`, ...c.sections.map(sec),
    `  findings with a place in this file (${c.findings.length}), each with all its places:`, ...c.findings.flatMap(fnd),
    '  Read the WHOLE file first. Your diff is its whole change: a moved block is removed here (one pointer line left) and added in its new home in the same answer (a new file: `--- /dev/null`, `+++ b/<path>`, one `@@ -0,0 +1,m @@` hunk); line this entry as ONE `- <id>: drafted` / `skipped: <why>`.'];
}

// doc-findings-view H6: a home move (homes.mjs rule-home-folder / note-on-demand: "move it to <path>") names its new home too, so the run
// may write it and the card lists it: an existing file is added to, a new one created (`--- /dev/null`), a <placeholder> named by the run
export const moveTarget = r => String(r.action ?? '').match(/\bmove it to `?([\w.<>-]+(?:\/[\w.<>-]+)*\.md)`?/)?.[1] ?? null;
function moveLine(r, root, read) {
  const to = moveTarget(r);
  if (!to) return null;
  if (/[<>]/.test(to)) return `  move to: ${to} (a new file: name it in place of the <...> part, then create it with --- /dev/null)`;
  return `  move to: ${to} (${read(root ? path.join(root, to) : to) == null ? 'a new file: create it with --- /dev/null' : 'it exists: add to it'}; remove the moved lines from \`file:\` in the same answer)`;
}
/** the generated brief of one fixer run: the findings (id, file:line, fix sentence, patch, picked way, the exact lines now) and the answer format */
export function fixerBrief({ project, dir, dec, rows, picks = [], root = '', readFile = readOrNull }) {
  const way = r => picks.find(q => r.key && (q.key === r.key || q.key.split('|')[0] === r.key))?.way ?? null;
  const texts = new Map(), read = f => { if (!texts.has(f)) texts.set(f, readFile(f)); return texts.get(f); };
  // the first place keeps the brief's `file: path:line` line (in-flight briefs parse the same); every other place is "also at", and named
  const items = rows.map(r => {
    const [p0, ...more] = r.places.filter(p => p.file || p.record), now = p0?.file && p0.line ? linesNow(read(p0.file), Number(p0.line)) : null;
    return [`- id: ${r.id}`, `  file: ${p0?.file ? relTo(root, p0.file) : p0?.record ?? ''}${p0?.line ? `:${p0.line}` : ''}`, more.length ? `  also at: ${more.map(p => placeAt(root, p)).join(', ')}` : null, `  finding: ${String(r.why ?? r.title ?? '').replace(/\s+/g, ' ').slice(0, 400)}`,
      r.action ? `  fix: ${String(r.action).replace(/\s+/g, ' ').slice(0, 300)}` : null, way(r) ? `  the owner picked: ${way(r)}` : null,
      r.patch ? `  patch (ready):\n${String(r.patch).split('\n').map(l => `    ${l}`).join('\n')}` : null,
      now ? `  lines now (the file as it is; quote context exactly from here):\n${now}` : null, moveLine(r, root, read), ...(r.curate ? curateLines(r.curate, root, read) : placesNow(root, more, read))].filter(Boolean).join('\n');
  });
  return [`# Fixer run - ${project}, ${dir} (approved by ${dec}): ${rows.length} finding(s)`, '',
    'You are READ-ONLY: draft every change, edit nothing. The owner applies your hunks on one result card (nothing lands before he taps Apply).',
    'Read each named file around its line, then write, as your FINAL message:',
    '1. For each file you change, one heading `### `path/to/file:line` - medium - rewrite` and a ```diff block (unified: --- a/<path>, +++ b/<path>, @@ -l,n +l,m @@ hunks) with the exact new text; <path> = the file as the list names it.',
    '   EXACT CONTEXT: every hunk carries 2-3 unchanged context lines before and after the change (fewer only at the start or end of the file); each context line and each `-` line is copied byte for byte from the file (its "lines now" below: same spelling, spaces, punctuation, never shortened); l = the number of the first context line, n = context + `-` lines, m = context + `+` lines. Every hunk is checked against the file as it is: one that does not apply as written shows as "does not apply" and its finding stays open. A line shown cut: Read it in the file and quote it whole; never skip a finding because a line is cut.',
    '2. A list `## Findings` with ONE line per finding below: `- <id>: drafted` or `- <id>: skipped: <why>` (a your-call finding without a picked way, a fix you cannot make safely).',
    `Keep every unrelated line as it is. Never touch a file the list does not name (a \`file:\`, an \`also at:\` or a \`move to:\` line names it${rows.some(r => r.curate) ? '; a curation entry may also create the one new home its move needs' : ''}).`, '', '## The findings', '', ...items, ''].join('\n');
}

// a new file (a curation's moved block, S5): `--- /dev/null`, one @@ -0,0 +1,m @@ of `+` lines; it applies only where no file is
function newFileMisfit(ls, at, t) {
  const m = ls[at]?.match(/^@@ -0,0 \+1(?:,(\d+))? @@/), body = ls.slice(at + 1).filter(l => !l.startsWith('\\')), n = Number(m?.[1] ?? 1);
  if (t != null) return 'a new file, but the file is there';
  if (!m) return 'a new file needs one @@ -0,0 +1,m @@ header';
  return body.some(l => l[0] !== '+') || body.length !== n ? `a new file's hunk is ${n} "+" line(s); it has ${body.length} line(s), ${body.filter(l => l[0] === '+').length} of them "+"` : null;
}
/** does a unified hunk (--- / +++ / one @@ -l,n +l,m @@ and its lines) apply to the file's text as it is now? null = it applies, else why not */
export function hunkMisfit(patch, text) {
  const t = plain(text), ls = String(patch ?? '').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'), at = ls.findIndex(l => l.startsWith('@@'));
  if (ls.some(l => /^--- \/dev\/null\s*$/.test(l))) return newFileMisfit(ls, at, t);
  if (t == null) return 'the file is not there';
  const h = ls[at]?.match(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/);
  if (!h) return 'no @@ -l,n +l,m @@ header';
  const body = ls.slice(at + 1).filter(l => !l.startsWith('\\')), bad = body.find(l => l !== '' && !/^[ +-]/.test(l));
  if (bad !== undefined) return `a line without a " ", "-" or "+" mark: ${bad.slice(0, 60)}`;
  const isOld = l => l === '' || l[0] === ' ' || l[0] === '-', isNew = l => l === '' || l[0] === ' ' || l[0] === '+';
  const old = body.filter(isOld).map(l => l.slice(1)), nw = body.filter(isNew).length, ctx = body.filter(l => l === '' || l[0] === ' ').length;
  const n = h[2] === undefined ? 1 : Number(h[2]), m = h[3] === undefined ? 1 : Number(h[3]), l = Number(h[1]);
  if (old.length !== n || nw !== m) return `the @@ header counts ${n} old and ${m} new line(s), the hunk has ${old.length} and ${nw}`;
  if (!ctx && n) return 'no context line (git apply refuses a zero-context hunk)';
  const fl = t.replace(/\n$/, '').split('\n'), fits = s => old.every((x, i) => fl[s + i] === x);
  if (!n) return l <= fl.length ? null : `line ${l} is past the end of the file (${fl.length} lines)`;
  if (fits(l - 1)) return null;
  for (let s = 0; s + n <= fl.length; s++) if (fits(s)) return `the old lines are at line ${s + 1}, not ${l}`;
  const miss = old.findIndex((x, i) => fl[l - 1 + i] !== x);
  return `line ${l + miss} is not as the hunk quotes it (the file: "${String(fl[l - 1 + miss] ?? '(end of file)').slice(0, 80)}")`;
}

/** a brief's rows back: [{ id, file, line }] (its `- id:` + `  file: path:line` lines) */
export const briefRows = text => [...String(text ?? '').replace(/\r\n/g, '\n').matchAll(/^- id: (\S+)\n {2}file: (.+?)(?::(\d+))?$/gm)].map(m => ({ id: m[1], file: m[2], line: m[3] ? Number(m[3]) : null }));

/** a fixer run's final message -> { hunks (parseAudit's, id = a hash of the patch; applies + why = checked against the file as it is now),
 *  status [{ id, state drafted|skipped|missing, why }], open (drafted ids whose hunk does not apply: they stay open), failed, fail (why) }
 *  readFile(file) -> its text or null; rows (briefRows) tie a finding to the hunks of its file */
export function fixResult(text, ids, { readFile = readOrNull, rows = [] } = {}) {
  const { hunks } = parseAudit(text), status = findingStatus(text, ids);
  const texts = new Map(), read = f => { if (!texts.has(f)) texts.set(f, readFile(f)); return texts.get(f); };
  const hs = hunks.map(h => {
    const why = hunkMisfit(h.patch, read(h.file));
    return { id: createHash('sha1').update(h.patch).digest('hex').slice(0, 12), file: h.file, line: h.line, count: h.count, patch: h.patch, applies: !why, why };
  });
  // a drafted finding stays open when its file has a hunk that does not apply and no applying hunk covers its line
  const same = (a, b) => { const x = fwd(a).toLowerCase(), y = fwd(b).toLowerCase(); return x === y || x.endsWith('/' + y) || y.endsWith('/' + x); };
  const covers = (h, line) => line && h.line <= line && line < h.line + Math.max(1, h.count);
  const open = status.filter(s => s.state === 'drafted').map(s => s.id).filter(id => {
    const r = rows.find(x => x.id === id), mine = r ? hs.filter(h => same(h.file, r.file)) : [];
    return mine.some(h => !h.applies) && !mine.some(h => h.applies && covers(h, r.line));
  });
  // a run that drafted nothing and skipped EVERY finding with a reason declined them (solve-shack RUN-180: "the move is unsafe", "the
  // brief forbids the new file"): the right answer, not a failure. 'no parsable hunk' is a run that meant to change code and gave none.
  const n = hs.filter(h => h.applies).length, declined = !hs.length && status.length > 0 && status.every(s => s.state === 'skipped' && s.why);
  return { hunks: hs, status, open, declined, failed: n === 0 && !declined, fail: declined ? null : !hs.length ? 'no parsable hunk' : n ? null : 'no hunk applies' };
}

/** the answer's one line per finding: [{ id, state drafted|skipped|missing, why }] */
export function findingStatus(text, ids) {
  const t = String(text ?? '').replace(/\r\n/g, '\n');
  return ids.map(id => {
    const m = t.match(new RegExp(`^\\s*[-*]\\s*\`?${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\`?\\s*:\\s*(drafted|skipped)\\b:?[ \\t]*(.*)$`, 'mi'));
    return { id, state: m ? m[1].toLowerCase() : 'missing', why: m?.[2]?.trim() || null };
  });
}

// ---------- declines: a finding the fixer skipped with a reason is not offered again until the finding or its file changes ----------
// The fingerprint of a finding as briefed: its id, its fix sentence, its ready patch and the whole text of its file (not the "why":
// an instructions row's why carries "loaded 2.1x a day", which moves daily). `norn fix start` writes one per id beside the brief.
export const findingSig = (row, text) => createHash('sha1').update(JSON.stringify([row.id, row.action ?? null, row.patch ?? null, plain(text)])).digest('hex').slice(0, 12);
export const sigsFile = brief => String(brief).replace(/\.brief\.md$/, '.sigs.json');
const homeFile = r => r.places?.find(p => p.file)?.file ?? null;
export const fixerSigs = (rows, readFile = readOrNull) => Object.fromEntries(rows.map(r => [r.id, findingSig(r, homeFile(r) ? readFile(homeFile(r)) : null)]));
export const DECLINE_LANE = 'fixall-decline';
/** the standing declines: Map id -> { run, why, sig, at } from every ended fixer run (oldest first; a later run's line replaces an earlier
 *  one, a later "drafted" ends it). A run without its sigs file has no fingerprint to hold a decline to: it declines nothing. */
export function fixDeclines(items, { readNotes = readText, readBrief = readRunBrief, readSigs = r => readJsonS(sigsFile(r.data.brief)) } = {}) {
  const out = new Map();
  for (const r of Object.values(items).filter(i => i.kind === 'run' && i.data?.lane === FIX_LANE && i.end && i.end.outcome !== 'crash' && i.state !== 'cancelled' && i.data.notes).sort(byCreated)) {
    const sigs = readSigs(r) || {};
    for (const s of findingStatus(readNotes(r.data.notes), briefIds(readBrief(r)))) {
      if (s.state === 'drafted') out.delete(s.id);
      else if (s.state === 'skipped' && s.why && sigs[s.id]) out.set(s.id, { run: r.id, why: s.why, sig: sigs[s.id], at: r.end.at ?? r.updated ?? r.created });
    }
  }
  return out;
}
/** the owner's word on declines (decisions on lane fixall-decline): Map id -> the newest { verdict accept|rescope, scope, dec } */
export function declineVerdicts(items) {
  const out = new Map();
  for (const d of Object.values(items).filter(i => i.kind === 'decision' && i.state === 'in-force' && i.data?.lane === DECLINE_LANE).sort(byCreated)) out.set(d.data.finding, { verdict: d.data.verdict, scope: d.data.scope ?? null, dec: d.id });
  return out;
}
/** the guard rows with the declines on them: an accepted decline closes its finding (the row leaves); a re-scope replaces the fix
 *  sentence (a new fingerprint: offered again); a standing decline whose fingerprint still matches marks the row declined { run, why }
 *  (Fix all no longer offers it). readFile(path) -> the file's text now. */
export function markDeclines(rows, items, { readFile = readOrNull, declines = fixDeclines(items), verdicts = declineVerdicts(items) } = {}) {
  return rows.filter(r => verdicts.get(r.id)?.verdict !== 'accept').map(r => {
    const v = verdicts.get(r.id), x = v?.verdict === 'rescope' ? { ...r, action: v.scope, rescoped: v.dec } : r, d = declines.get(r.id);
    return d && findingSig(x, homeFile(x) ? readFile(homeFile(x)) : null) === d.sig ? { ...x, declined: { run: d.run, why: d.why } } : x;
  });
}

/** the rows of a fixer brief, kept by the dash when it sees the directive (the guard rows live only there: never a second scan) */
export const findingsFile = (state, id) => path.join(fixerDir(state), `${id}.findings.json`);
export const fixerRows = (rows, ids) => {
  const want = new Set(ids);
  return rows.filter(r => want.has(r.id)).map(r => ({ id: r.id, key: r.batch ?? `${r.type}|${r.kind ?? 'drafts'}`, places: r.places,
    why: r.why ?? r.title ?? null, action: r.action ?? null, ...(typeof r.patch === 'string' ? { patch: r.patch } : {}) }));
};
/** write the findings file of directive id (keepFindings' file; a curation writes its one row at the Send: it is no guard row). On
 *  fs.promises: only the dashboard writes it (dash-speed S6: a sync write in the guard GET blocked every request behind it). Written
 *  to a temp name and renamed: the fixer's tick and a second writer (a GET's keepFindings) never see it half written */
export async function writeFindings(state, id, rows) {
  const f = findingsFile(state, id), tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.promises.mkdir(path.dirname(f), { recursive: true });
  await fs.promises.writeFile(tmp, JSON.stringify({ directive: id, at: new Date().toISOString(), rows }));
  await fs.promises.rename(tmp, f);
  return f;
}
/** write the findings file of every active fixall directive that has none yet (the dash's guard view calls it); -> the ids written */
export async function keepFindings(state, items, rows) {
  const wrote = [];
  for (const d of Object.values(items).filter(i => i.kind === 'directive' && i.state === 'active' && i.data?.fixall && Array.isArray(i.data.findings))) {
    if (await fs.promises.access(findingsFile(state, d.id)).then(() => true, () => false)) continue;
    const x = fixerRows(rows, d.data.findings);
    if (!x.length) continue;
    await writeFindings(state, d.id, x);
    wrote.push(d.id);
  }
  return wrote;
}
// snapshot-aware (lib/fsnap.mjs): the Guard's GET primes each fixer run's brief and notes, so its cards and declines read no file sync
const readText = f => { try { return snapText(f) ?? ''; } catch { return ''; /* unreadable (a folder, no access): read as an empty brief / notes, as a missing one */ } };
export const readRunBrief = r => readText(r?.data?.brief);

// a spawn stamp (5 min): two ticks do not spawn the same command twice before its run is recorded / its check has run -> true = spawn now
function stampFree(stamp, now) {
  try { if (now - fs.statSync(stamp).mtimeMs < 5 * 60000) return false; } catch { /* no stamp */ }
  fs.mkdirSync(path.dirname(stamp), { recursive: true }); fs.writeFileSync(stamp, new Date(now).toISOString()); return true;
}
/** the tick (beside the merge queue): a detached `norn fix start DIR-n --queue` for each active fixall directive whose plan has a next
 *  batch and whose findings file exists; a start stamp (5 min) keeps two ticks from spawning twice before the queued run is recorded.
 *  H6b: a detached `norn fix keep RUN-n` for each ended proposal / register run whose answer is not checked yet (unkept): its end step */
// One fixer run per lane + stage (runs.mjs duplicateCheck): while any directive's fixer is queued / running, a start for another one is
// refused - the tick spawned that doomed start every pass, each leaving an orphan <DIR>-<stamp>.brief.md (solve-shack DIR-11: 6 briefs
// while DIR-8's RUN-32 waited in the queue). It waits for the lane instead and says so.
export function tickFix(p, state, { metaCmd, spawnFn, items, now = Date.now() } = {}) {
  const out = [];
  const holder = Object.values(items).find(i => i.kind === 'run' && i.data?.lane === FIX_LANE && i.data?.stage === 'fixer' && ['queued', 'claimed', 'running'].includes(i.state));
  for (const d of Object.values(items).filter(i => i.kind === 'directive' && i.state === 'active' && i.data?.fixall)) {
    if (!fs.existsSync(findingsFile(state, d.id)) || !fixPlan(d, items, { readBrief: readRunBrief }).next) continue;
    if (holder) { out.push(`fix: ${d.id} waits: fixer ${holder.id} is ${holder.state} (one fixer run at a time)`); continue; }
    if (!stampFree(path.join(fixerDir(state), `${d.id}.starting`), now)) continue;
    const r = spawnFn(process.execPath, [metaCmd, 'fix', 'start', d.id, '--queue', ...(p.file ? ['--project', p.file] : []), '--state', state]);
    out.push(`fix: ${d.id} -> norn fix start (pid ${r?.pid ?? '?'})`);
  }
  for (const r of unkept(items)) {
    if (!stampFree(keepStamp(state, r.id), now)) continue;
    const x = spawnFn(process.execPath, [metaCmd, 'fix', 'keep', r.id, ...(p.file ? ['--project', p.file] : []), '--state', state]);
    out.push(`fix: ${r.id} ended -> norn fix keep (pid ${x?.pid ?? '?'})`);
  }
  return out;
}

/** the result cards of a project: ONE per ended fixer run with no verdict yet. { run, directive, dec, curate (the curated file, S5, or null), notes, state ready|failed|declined, files
 *  [{ file, hunks [{ id, line, patch }] }], n (hunks), status (drafted / skipped / missing per id), ids, left, more (the rest: runs) } */
// dash-speed S11f (RM-b-82): what the result cards read of the records and the fixer's files, once per fold (a write folds a new items
// object, so the WeakMap never answers from before it): files (each fixer run's brief, sigs and notes: the dash's GET primes them) and
// key (the Fix all directives and every item on a fixall lane - the plan, the runs, the verdicts - by version), so the dash walks every
// item once per fold and the Inbox keeps its cards while the key and the files' stats stay. fixCardsBuilds counts the builds
// (inbox-speed.test: a repeat GET makes none).
export const fixCardsBuilds = { n: 0 };
const inputs = new WeakMap();
export function fixInputs(items) {
  let x = inputs.get(items); if (x) return x;
  const its = Object.values(items).filter(i => (i.kind === 'directive' && i.data?.fixall) || String(i.data?.lane ?? '').startsWith(FIX_LANE));
  inputs.set(items, x = { files: its.filter(i => i.kind === 'run' && i.data.lane === FIX_LANE && i.data.brief).flatMap(r => [r.data.brief, sigsFile(r.data.brief), ...(r.data.notes ? [r.data.notes] : [])]),
    key: its.map(i => `${i.id} ${i.state} ${i.updated} ${i.history?.length}`).join('|') });
  return x;
}
export function fixCards(items, { batch = 40, readNotes = readText, readBrief = readRunBrief, root = '', readFile = readOrNull } = {}) {
  fixCardsBuilds.n++;
  const out = [], all = Object.values(items);
  for (const d of all.filter(i => i.kind === 'directive' && i.data?.fixall)) {
    const plan = fixPlan(d, items, { batch, readBrief }), judged = new Set(verdicts(items, d.id).map(v => v.data.run));
    for (const r of fixRuns(items, d.id).filter(x => x.end && !judged.has(x.id) && x.state !== 'cancelled')) {
      const bt = readBrief(r), ids = briefIds(bt), rows = briefRows(bt), files = new Map();
      const at = f => (path.isAbsolute(f) || /^[A-Za-z]:[\\/]/.test(f) ? f : root ? path.join(root, f) : f);   // a hunk's file: the brief lists it relative to the root
      const res = fixResult(r.data.notes ? readNotes(r.data.notes) : '', ids, { rows, readFile: f => readFile(at(f)) });
      for (const h of res.hunks) { if (!files.has(h.file)) files.set(h.file, []); files.get(h.file).push({ id: h.id, line: h.line, patch: h.patch, applies: h.applies, why: h.why }); }
      out.push({ run: r.id, directive: d.id, dec: d.data.fixall, curate: rows.find(x => isCurate(x.id))?.file ?? null, created: r.end?.at ?? r.updated ?? r.created, outcome: r.end?.outcome ?? null, notes: r.data.notes ?? null,
        state: res.failed ? 'failed' : res.declined ? 'declined' : 'ready', fail: res.fail, files: [...files].map(([file, hunks]) => ({ file, hunks, n: hunks.filter(h => h.applies).length })),
        n: res.hunks.filter(h => h.applies).length, bad: res.hunks.filter(h => !h.applies).length, open: res.open, status: res.status, ids,
        left: plan.left.filter(x => !ids.includes(x)).length, more: plan.next || plan.live ? 0 : plan.more });
    }
  }
  return out.sort((a, b) => String(b.created).localeCompare(String(a.created)));
}

/** a verdict's ids: { ids (resolved by it), open (back to the rest: a later batch) }; a failed card resolves nothing; a declined card
 *  resolves all (each decline stands on its finding: fixDeclines) */
export const verdictIds = card => {
  const open = card.state === 'failed' ? [...card.ids] : card.open || [];
  return { ids: card.ids.filter(x => !open.includes(x)), open };
};

/** the text of a verdict's directive (the audit accept path: the check-in applies the hunks; Norn edits nothing), or null */
export function verdictText(card, { choice, skip = [], close = null }) {
  const files = card.files.filter(f => !skip.includes(f.file)).map(f => ({ ...f, hunks: f.hunks.filter(h => h.applies !== false) })).filter(f => f.hunks.length);
  const n = files.reduce((a, f) => a + f.hunks.length, 0), bad = card.files.flatMap(f => f.hunks.filter(h => h.applies === false).map(h => `${f.file}:${h.line}`));
  const closing = close ? ` Then close ${card.directive} (every finding applied, skipped or discarded): \`norn rec done ${card.directive} --refs ${close}\`.` : '';
  if (choice === 'apply' && n) return `Apply the fixer hunks of ${card.run} (Fix all ${card.directive}, ${card.dec}): ${n} hunk(s) in ${files.map(f => f.file).join(', ')}. The diffs are the \`### file:line\` blocks of ${fwd(card.notes)}${skip.length ? `; leave ${skip.join(', ')} as it is` : ''}${bad.length ? `; leave the block(s) that do not apply (${bad.join(', ')})` : ''}. Apply the ${n} as written, one commit; edit nothing else. The next scan drops the fixed findings.${closing}`;
  return close ? closing.trim() : null;
}

// ---------- doc-findings-view H6 (PLAN-HOMES s.2 "Who creates rows", s.4 "How a guarantor is proposed"): proposals ----------
// Two more generated briefs on the fixer's read-only pattern (the final message is the answer), each answer checked BY CODE before the
// owner sees ONE card: the guarantor of one register row (a hook rule file or a slop pattern rule, its fixture run as the hook loader /
// the slop check runs it, a slop rule replayed over the last 50 merges; a draft that fails is no card), and the register draft (the
// found links filled by code, the rest classed by the run, every quote checked against its file; Apply writes the project's register).
// Install and Apply write Norn's own files in the project folder (<project folder>/rules/...), never the project's repo. The CLI entry
// (`norn register draft | propose`, `norn fix keep`) is the launcher below (H6b); the dashboard's cards and switch read the kept files.
// the kind is homes.mjs guarantorKind's (the one decider: the rule-guarantor finding names the same kind)
export const KIND_WORDS = { command: 'a hook rule on a command (on: command)', path: 'a hook rule on the paths a run edits (on: path)', content: 'a hook rule on the text a run writes (on: content)', slop: 'a slop pattern rule (kind: pattern) that holds a merge' };
const omit = (o, k) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
const firstFault = f => { try { f(); return null; } catch (e) { return e.message; } };
// the schema as the loader states it: each field of a hook rule taken out of a probe one at a time and the message compileHookRule
// gives for it (never retyped here: a new check in scope.mjs shows up in the brief by itself); `mode` is Install's, so it is left out
function hookSchema(on) {
  const probe = { id: 'PH-probe', on, mode: 'on', say: 's', rule: 'D-probe', explain: 'e', needles: ['probe'], ...{ command: { program: 'probe', args: 'probe' }, path: { paths: ['probe/**'] }, content: { pattern: 'probe' } }[on], fixture: { hit: [{}], miss: [{}] } };
  const seen = new Set(), out = [`- \`id\`: ${firstFault(() => installHookRule(os.tmpdir(), { id: 'probe' }))}; it is also the file's name`];
  for (const k of Object.keys(probe).filter(x => !['id', 'mode'].includes(x))) { const m = firstFault(() => compileHookRule(omit(probe, k), 'PH-probe')); if (m && !seen.has(m)) { seen.add(m); out.push(`- \`${k}\`: ${m}`); } }
  return out;
}
// a slop rule's schema from the slop check's own tables (rules/README.md "Kinds" row pattern)
const slopSchema = () => ['- `id`: P-<name> (its file name), `level`: one of ' + LEVELS.join(' | ') + ', `kind`: "pattern", `title`: the finding in a few words',
  `- the pattern kind's parameters: patterns (regexes: one list, or lists by pack id), ${KIND_PARAMS.pattern.filter(k => k !== 'patterns').join(', ')}`,
  `- \`explain\`: { ${EXPLAIN.join(', ')} } in plain words`, '- `fixture`: { hit: { head: { "<file>": "<text>" } }, miss: { head: { "<file>": "<text>" } } }: hit holds the forbidden text, miss the near case'];
const NO_HOME = /[A-Za-z]:[\\/]|\/(?:home|Users)\/|[\w.+-]+@[\w-]+\.[\w.]+/;
const breakLine = b => `  - ${b.run ?? '?'}${b.at ? ` ${String(b.at).slice(0, 16)}` : ''}: ${b.tool ? `${b.tool} ` : ''}\`${oneLine(b.target)}\`${b.watch ? ' (watch: would have stopped)' : b.found ? ' (a slop finding)' : ' (refused)'}`;
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').slice(0, 200);
/** a slop row's breaks: the stored checks' new findings of its guarantor ids since a time, one per fingerprint (homes.mjs joinBreaks'
 *  count), newest first, in breakLine's form (found; a shadow finding would have stopped) */
export function slopBreaks(checks, ids, since) {
  const fps = new Set(), out = [];
  for (const c of checks) if (Date.parse(c?.at) >= since) for (const f of c.findings || []) if (f.new !== false && ids.includes(String(f.rule).split('/')[0]) && !fps.has(f.fp)) { fps.add(f.fp); out.push({ run: c.run ?? c.branch ?? null, at: c.at, target: `${f.file}:${f.line} ${f.snippet ?? ''}`.trim(), found: true, watch: !!f.shadow }); }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
const isHard = row => !!row.hard || HARD_RE.test(String(row.text ?? '')) || HARD_RE.test(String(row.heading ?? ''));
// the breaks part of the brief: null = not measured (no guarantor id leaves a record), which is not "none recorded"
const breakLines = breaks => [`## Its breaks in the last 30 days (${breaks ? breaks.length : 'not measured'})${breaks?.length ? ': real cases, use them in the fixture' : ''}`,
  ...(!breaks ? ['  - not measured: the row has no hook or slop guarantor yet, so no record speaks for it (none found is not none broken)'] : breaks.length ? breaks.slice(0, 12).map(breakLine) : ['  - none recorded'])];
// a hook's fixture lines and a slop rule's differ: a slop rule has no command, no read-only form and no `say` (a kind of none gets both, labelled by the schema)
const HOOK_FIXTURE = ['- hits in every wrapped form a run uses: `bash -c "<the command>"`, `cmd /c <the command>`, `env X=1 <the command>`, `git -C <dir> ...` for a git command, the same as a PowerShell call (tool_name PowerShell); each hit holds a needle.',
  '- misses that are NEAR: the read-only form of the same command, and the word inside another command (e.g. `<program> log --grep <word>`), so the rule refuses only what the sentence forbids.',
  '- say in `explain`, per subcommand or form, whether its read-only form hits and why (a read-only form that hits is the owner\'s call, not a surprise).',
  '- `say` names the rule\'s home (file and heading) and what to do instead.'];
const SLOP_FIXTURE = ['- a hit: a file whose text breaks the rule; a miss: the nearest text that does not.',
  '- a pattern runs over the whole file text with flag g only: `^` is the file\'s start and `$` its end, never a line\'s. Norn checks every hit with a line put before its text, so a pattern that needs `^` fails its fixture; to start at a line, use `(?<=^|\\n)` (in the JSON string: `(?<=^|\\\\n)`).',
  '- `files` and `exclude` do not apply to the fixture: a near miss is a near text, never a file the rule skips.',
  '- `explain.why` names the rule\'s home (file and heading); a slop rule has no `say`.'];

/** the generated brief of ONE guarantor proposal: row { id, source, text, class, heading?, hard? }, places [{ file, line }], breaks of 30 days
 *  [{ run, at, tool, target, watch?, found? }] (null: not measured, the row has no guarantor that leaves a record), floor (floor.mjs floorOf)
 *  -> the brief text (its Ready lines first) */
export function guarantorBrief({ project, row, places = [], breaks = null, root = '', floor = null, readFile = readOrNull }) {
  const kind = guarantorKind(row.text), hook = kind && kind !== 'slop', texts = new Map(), read = f => { if (!texts.has(f)) texts.set(f, readFile(f)); return texts.get(f); };
  return [`# Guarantor proposal - ${project}, rule ${row.id}`, '',
    'Scope: none', 'Tests: none', `Done: your FINAL message is the answer: ONE \`\`\`json block (the rule file) or the one line "not checkable: <why>"`, 'Builds on: none', '',
    `You are READ-ONLY: write no file, edit nothing, commit nothing. This run is held to the worker floor (${floorText(floor)}) whatever model launched it; it proposes ONE rule. Norn checks your answer by code before the owner sees it: a draft whose fixture fails is dropped, never shown.`, '',
    '## The rule', `- id: ${row.id}`, `  source: ${row.source}${row.heading ? ` (heading "${row.heading}")` : ''}`, `  class: ${row.class ?? 'unchecked'}${isHard(row) ? ' · a hard stop' : ''}`, `  quote: "${oneLine(row.text).slice(0, 400)}"`,
    places.length ? `  places: ${places.map(p => placeAt(root, p)).join(', ')}` : null, ...placesNow(root, places, read),
    '', ...breakLines(breaks),
    '', `## The kind: ${kind ? KIND_WORDS[kind] : 'none: the rule names no command, path or text a check can match'}`,
    kind ? `Norn picked it from the rule's text (what it names in backticks); propose this kind. If this kind cannot express the rule, answer "not checkable: <the kind that could>". If the rule is about what a program does at run time (opens a window, reads a real folder), answer "not checkable: <why>": that becomes a test brief, never a rule file.` : 'Answer "not checkable: <why>" unless the rule plainly names a command, a path or a text after all; then propose the kind that matches it.',
    '', '## The schema (in the words of the check that loads it)', ...(hook ? hookSchema(kind) : kind ? slopSchema() : [...hookSchema('command'), ...slopSchema()]),
    `- \`rule\`: "${row.id}" (this row). No \`mode\`: Install sets it (off = watch, or on).`,
    hook ? '- a payload is the hook\'s own input: { "tool_name": "Bash" | "PowerShell" | "Edit" | "Write" | "NotebookEdit", "tool_input": { "command": "..." } or { "file_path": "...", "content": "..." } }; relative paths are read from the worktree.' : null,
    '', '## The fixture', ...(hook || !kind ? HOOK_FIXTURE : []), ...(!hook ? SLOP_FIXTURE : []),
    '- No home path, user name or email anywhere in the answer, and no URL.',
    '', '## Do not', '- write any file, or run the act the rule forbids "to see": this brief holds the rule\'s words, so a real try goes through the hook and is refused and recorded as a break.',
    '- widen past the rule\'s sentence; name a mode; propose a second rule.',
    '', '## Answer', 'Your FINAL message: ONE ```json block holding the rule file, nothing else in a code block; or the one line `not checkable: <why>`.', ''].filter(x => x !== null).join('\n');
}

/** a rule file in a temp project folder, the slop check's own load: -> the first fault or null */
function slopFault(rule) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'norn-guarantor-'));
  try { const f = path.join(dir, 'rules', 'slop', `${rule.id}.json`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(rule)); return firstFault(() => effectiveRules({ projectDir: dir })); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// a slop pattern rule's fixture, run as the check runs it (check.mjs patterns): every hit file finds, no miss file does. A hit's text goes
// in after a line of its own, as forbidden text sits in a real file: patterns() runs over the whole text with flag g only, so a ^ pattern
// that finds only the file's first line fails here instead of passing and then never firing (H6-CHECK B7)
const HIT_LEAD = 'the line before the hit text\n';
function slopFixture(rule) {
  const finds = side => Object.entries(rule.fixture?.[side]?.head || {}).map(([f, t]) => [f, patterns({ title: rule.title, ...rule }, (side === 'hit' ? HIT_LEAD : '') + (Array.isArray(t) ? t.join('') : String(t)), f, {})]);
  const hit = finds('hit'), miss = finds('miss'), h = hit.find(([, x]) => !x.length), m = miss.find(([, x]) => x.length);
  return !hit.length || !miss.length ? 'the fixture needs hit.head and miss.head files' : h ? `hit ${h[0]} finds nothing` : m ? `miss ${m[0]} finds line ${m[1][0].line}: ${oneLine(m[1][0].snippet).slice(0, 80)}` : null;
}
/** the hook rule's check, as Install will run it (check.mjs installHookRule, in a temp folder that is removed): its message or null */
function hookFault(rule) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'norn-guarantor-'));
  try { return firstFault(() => installHookRule(dir, rule, { mode: 'watch' })); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
/** the check of a proposed rule by code (no replay): -> null (it loads and its fixture passes) | why not. Install runs it again. */
export function guarantorFault(rule, { row, kind = guarantorKind(row?.text) } = {}) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return 'not a JSON object';
  if ('mode' in rule) return 'the answer names a mode: Install sets it (off = watch, or on)';
  if (rule.rule !== undefined && rule.rule !== row.id) return `rule is ${JSON.stringify(rule.rule)}, not this row ${row.id}`;
  const home = JSON.stringify(rule).match(NO_HOME);
  if (home) return `the answer holds a home path, user name or email (${home[0]})`;
  // the slop loader checks only that patterns are strings: one that does not compile throws in patterns(), a fault here, never a throw (keep would spawn again)
  if (kind === 'slop') return rule.kind !== 'pattern' || !/^P-[\w-]+$/.test(String(rule.id)) ? 'a slop guarantor is a pattern rule with an id P-<name>' : slopFault(rule) ?? (() => { let f; try { f = slopFixture(rule); } catch (e) { f = `it could not run (${e.message})`; } return f && `${rule.id}: the fixture fails: ${f}`; })();
  if (rule.on !== kind) return `the kind is ${kind} (picked from the rule's text), the answer is on ${JSON.stringify(rule.on)}`;
  return hookFault({ ...rule, rule: row.id });
}

/**
 * a guarantor run's final message, checked by code BEFORE any card -> { row, kind, state: card | failed | not-checkable, why, rule, would,
 * on_ok }. The answer is ONE fenced JSON rule file (or "not checkable: <why>"); the schema and the fixture are checked as the loader
 * checks them (installHookRule's message: the first wrong hit, then the first wrong miss); a slop rule is replayed over the last 50
 * merges (replay(rule) -> check.mjs replay rows; none = failed: a slop draft is not shown unreplayed). on_ok: PLAN-HOMES Q1 = A (Q-b-115):
 * only an exact-match hard stop (a hook rule of a hard-stop row) may be installed on at once; every other one starts in watch.
 */
export function guarantorAnswer(text, { row, replay = null } = {}) {
  const t = String(text ?? '').replace(/\r\n/g, '\n'), kind = guarantorKind(row.text), base = { row: { id: row.id, source: row.source, text: row.text }, kind, rule: null, would: null, on_ok: false };
  const blocks = [...t.matchAll(/```json[^\n]*\n([\s\S]*?)```/g)], nc = t.match(/^\s*not checkable:\s*(.+)$/im);
  if (!blocks.length && nc) return { ...base, state: 'not-checkable', why: nc[1].trim() };
  if (blocks.length !== 1) return { ...base, state: 'failed', why: `the answer is not ONE fenced JSON block (${blocks.length})` };
  let rule; try { rule = JSON.parse(blocks[0][1]); } catch (e) { return { ...base, state: 'failed', why: `not JSON: ${e.message}` }; }
  const fault = guarantorFault(rule, { row, kind });
  if (fault) return { ...base, rule, state: 'failed', why: fault };
  let would = null;
  if (kind === 'slop') {
    if (!replay) return { ...base, rule, state: 'failed', why: 'no replay of the last 50 merges ran: a slop draft is not shown unreplayed' };
    const rows = replay(rule);
    would = { n: rows.filter(x => (x.old || []).length).length, of: rows.length, unrun: rows.filter(x => (x.unrun || []).length).length };   // unrun: a merge it could not run on stopped nothing, and says so
  }
  return { ...base, rule: { ...rule, rule: row.id }, would, state: 'card', why: null, on_ok: kind !== 'slop' && isHard(row) };
}
/** a proposal's card words: the rule, the guarantor in plain words, the fixture result, the replay, the buttons (Install on only by Q1) */
export function proposalCard(a) {
  if (a.state !== 'card') return null;
  const r = a.rule, what = a.kind === 'slop' ? `a slop rule ${r.id}: a new finding of /${(Array.isArray(r.patterns) ? r.patterns : Object.values(r.patterns || {}).flat()).join('/, /')}/ holds the merge` : `a hook rule ${r.id} on ${r.on === 'command' ? `the command ${r.program}` : r.on === 'path' ? `edits of ${(r.paths || []).join(', ')}` : 'the text a run writes'}: "${oneLine(r.say)}"`;
  const fx = a.kind === 'slop' ? Object.keys(r.fixture.hit.head || {}).length + ' hit / ' + Object.keys(r.fixture.miss.head || {}).length + ' miss file(s) pass' : `${r.fixture.hit.length} hit(s) hit, ${r.fixture.miss.length} miss(es) miss`;
  return { row: a.row.id, quote: oneLine(a.row.text), id: r.id, kind: a.kind, what, fixture: fx, would: a.would ? `would have stopped ${a.would.n} of the last ${a.would.of} merges${a.would.unrun ? ` (it could not run on ${a.would.unrun})` : ''}` : null, actions: ['watch', ...(a.on_ok ? ['on'] : []), 'discard'] };
}

// the checked proposals, kept per project in <state>/fixer/proposals/<row>.json until Install or Discard (the cards read them)
export const proposalsDir = state => path.join(fixerDir(state), 'proposals');
export const proposalFile = (state, row) => path.join(proposalsDir(state), `${String(row).replace(/[^\w-]/g, '_')}.json`);
/** keep a checked answer that is a card (a failed one is dropped: no card) -> the file or null */
export function keepProposal(state, a) {
  if (a.state !== 'card') return null;
  const f = proposalFile(state, a.row.id); fs.mkdirSync(path.dirname(f), { recursive: true }); atomicWrite(f, JSON.stringify({ at: new Date().toISOString(), ...a }, null, 2) + '\n'); return f;
}
/** the kept proposals with their card words, newest first */
export function proposalCards(state) {
  return keptProposals(state).map(a => ({ at: a.at, ...proposalCard(a) })).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
function keptProposals(state) {
  let names; try { names = fs.readdirSync(proposalsDir(state)).filter(f => f.endsWith('.json')); } catch { return []; /* no proposal yet */ }
  return names.map(n => readJsonS(path.join(proposalsDir(state), n))).filter(a => a?.state === 'card');
}
/** the kept proposal whose rule id is id (the card's buttons name it), or null */
export const guarantorProposal = (state, id) => keptProposals(state).find(a => a.rule?.id === id) ?? null;

const regText = projectDir => readOrNull(registerFile(projectDir));
/** Install: the rule file (checked again as the loader checks it) and the row's link in register.json, both in the project folder; nothing
 *  in the repo. A slop rule's watch / on goes into overrides.json through check.mjs overridePlan, the one writer the switch uses too
 *  (slop-rules-ui S2): the same change leaves the same bytes, and on (the rule file's own state) leaves no entry. mode watch | on (on only where the proposal allows it: Q1). -> { id, kind, mode, written: [files] }; throws naming why.
 *  dry: every check, nothing written (the route writes its decision between the two) -> null */
export function installGuarantor(projectDir, a, { mode = 'watch', dry = false } = {}) {
  if (a?.state !== 'card') throw new Error('only a checked proposal installs');
  if (!['watch', 'on'].includes(mode)) throw new Error('mode is watch (Install off) or on');
  if (mode === 'on' && !a.on_ok) throw new Error(`${a.rule.id} starts in watch: only an exact-match hard stop is installed on at once (PLAN-HOMES Q1 = A)`);
  const t = regText(projectDir), reg = t === null ? null : JSON.parse(t), w = reg?.rows?.find(x => x.id === a.row.id);
  if (!w) throw new Error(`no register row ${a.row.id} in ${fwd(registerFile(projectDir))}: draft the register first`);
  const gk = a.kind === 'slop' ? 'slop' : 'hook';
  if (w.guarantor && w.guarantor.kind !== gk) throw new Error(`${w.id}'s guarantor is ${w.guarantor.kind} (${w.guarantor.ids.join(', ')}): a row has one kind; change it by hand`);
  const fault = guarantorFault(a.rule, { row: w, kind: a.kind });
  if (fault) throw new Error(`${a.rule.id}: ${fault}`);
  const ov = gk === 'slop' ? overridePlan(projectDir, a.rule.id, { state: mode }, { rule: a.rule }) : null;
  if (dry) return null;
  const written = [];
  if (gk === 'hook') written.push(installHookRule(projectDir, a.rule, { mode }).file);
  else {
    const f = path.join(projectDir, 'rules', 'slop', `${a.rule.id}.json`);
    fs.mkdirSync(path.dirname(f), { recursive: true }); atomicWrite(f, JSON.stringify(a.rule, null, 2) + '\n'); written.push(fwd(f));
    if (!ov.same) { atomicWrite(ov.file, ov.after); written.push(ov.file); }
    if (ov.copy?.changed) { atomicWrite(ov.copy.file, ov.copy.after); written.push(ov.copy.file); }   // slop-rules-ui S4: the published copy, the new P- rule in it
  }
  w.guarantor = { kind: gk, ids: [...new Set([...(w.guarantor?.ids || []), a.rule.id])] };
  atomicWrite(registerFile(projectDir), JSON.stringify(reg, null, 2) + '\n'); written.push(fwd(registerFile(projectDir)));
  return { id: a.rule.id, kind: gk, mode, written };
}
/** Install / Discard ends the proposal's card */
export const dropProposal = (state, row) => fs.rmSync(proposalFile(state, row), { force: true });

// ---------- the register draft (s.2 "Who creates rows"): rows only added, ids D-<name>, every quote exact ----------
const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'is', 'it', 'its', 'be', 'by', 'for', 'as', 'at', 'with', 'from', 'that', 'this', 'every', 'any', 'one']);
/** a new row id from a sentence's words, unique against taken (a Set, added to) */
export function draftId(text, taken) {
  const w = (String(text).toLowerCase().replace(/`[^`]*`/g, m => m.slice(1, -1)).match(/[a-z0-9]+/g) || []).filter(x => !STOP.has(x)).slice(0, 4), b = `D-${w.join('-') || 'rule'}`.slice(0, 40).replace(/-$/, '');
  let id = b; for (let i = 2; taken.has(id); i++) id = `${b}-${i}`;
  taken.add(id); return id;
}
const FOUND_KIND = { test: 'test', lint: 'ci', hook: 'hook', deny: 'hook' };
// a found link: an id the brief may name (known[kind]) that the sentence names in backticks, or the ledger's found enforcement of that line.
// The ledger is line-grained (a rule = a line with a must / never word), the draft sentence-grained: only a line's one starting sentence
// (alone) owns its found enforcement; with two or more the run classes each, or a history sentence beside a rule gets its test (DEC-b-373)
function foundLink(s, source, rules, known, alone) {
  const named = [...String(s.text).matchAll(/`([^`\n]+)`/g)].map(m => m[1].trim());
  for (const k of GUARANTOR_KINDS) { const ids = (known[k] || []).filter(id => named.includes(id)); if (ids.length) return { kind: k, ids }; }
  const r = alone && rules.find(x => x.unregistered && (x.homes || [x.home]).some(h => h && fwd(h.path).toLowerCase().endsWith(fwd(source).toLowerCase()) && h.line === s.line));
  const k = FOUND_KIND[r?.enforcement?.kind], id = r?.enforcement?.target;
  return k && (known[k] || []).includes(id) ? { kind: k, ids: [id] } : null;
}
/** the heading a line sits under (a hard-stop section's sentences are rules: homes.mjs HARD_RE) */
const headingAt = (text, line) => String(text).replace(/\r\n/g, '\n').split('\n').slice(0, line).reverse().find(l => /^\s*#/.test(l))?.replace(/^\s*#+\s*/, '').trim() ?? '';

/**
 * the register draft of a project: files [{ source, side: repo | project, text }] (the register's source files, or the rule files for a
 * project with none), reg (loadRegister or null), rules (the ledger's: its found enforcement), known { slop, hook, test, ci: [ids] } (the
 * ids a row may name: HOOK_RULES, the PH- files, the slop rule ids, the test files that exist) -> { filled (rows code drafted from a found
 * link), items (the rest, one per uncovered sentence: { id S-<n>, source, side, line, text, hard }), batches [[item]] (per file, at most
 * batch each), runs }
 */
export function registerDraft({ files = [], reg = null, rules = [], known = {}, batch = 40 } = {}) {
  const taken = new Set((reg?.rows || []).map(w => w.id)), filled = [], items = [];
  for (const f of files) {
    const starts = {}; for (const s of sentences(f.text ?? '')) starts[s.line] = (starts[s.line] || 0) + 1;
    for (const s of uncovered(reg, f.source, f.text ?? '')) {
      const g = foundLink(s, f.source, rules, known, starts[s.line] === 1), hard = HARD_RE.test(s.text) || HARD_RE.test(headingAt(f.text, s.line));
      if (g) filled.push({ id: draftId(s.text, taken), source: f.source, side: f.side, text: s.text, class: g.kind === 'test' || g.kind === 'hook' ? 'mechanical' : 'proxy', guarantor: g, how: `found by the scan: ${g.kind} ${g.ids.join(', ')}` });
      else items.push({ id: `S-${items.length + 1}`, source: f.source, side: f.side, line: s.line, text: s.text, hard });
    }
  }
  const batches = [];
  for (const src of [...new Set(items.map(x => x.source))]) { const xs = items.filter(x => x.source === src); for (let i = 0; i < xs.length; i += batch) batches.push(xs.slice(i, i + batch)); }
  return { filled, items, batches, runs: batches.length, taken: [...taken] };
}
/** the generated brief of one register-draft run (one batch of one file): each sentence by `- id:` (briefIds reads the batch back) */
export function registerBrief({ project, items, known = {}, taken = [], run = 1, runs = 1, floor = null }) {
  const ids = GUARANTOR_KINDS.map(k => `  - ${k}: ${(known[k] || []).length ? known[k].join(', ') : '(none)'}`);
  return [`# Register draft - ${project}, run ${run} of ${runs}: ${items.length} sentence(s) of ${items[0]?.source ?? '-'}`, '',
    'Scope: none', 'Tests: none', 'Done: your FINAL message is the answer: one line per `- id:` below, in the format of "## Answer"', 'Builds on: none', '',
    `You are READ-ONLY: write no file, edit nothing, run no test. This run is held to the worker floor (${floorText(floor)}) whatever model launched it; its batch (${items.length}) is set for that model. The draft is ${runs} run(s); the owner's Send approves all ${runs}, never more. Norn already filled the rows whose check it found; you class only the sentences below. Nothing is written until the owner applies the whole draft on ONE card, and then Norn writes its own register file, never a file of the repo.`, '',
    '## How to class a sentence', '- rule: it tells a run or a person what to do or not to do. prose: it explains, reports or dates something (a dated note or a history line is prose).',
    '- a sentence marked "hard stop" is ALWAYS a rule.', `- class: ${REG_CLASSES.join(' | ')}. mechanical = a check can match it (a command, a path, a text); proxy = a check catches a sign of it; voice = only a reader can judge it; unchecked = nothing can check it, and \`how:\` says why.`,
    '- guarantor: `<kind> <id>`, or `<kind> <id>,<id>` for two, only ids from this list; no guarantor: leave that part out. Never invent one; a check that does not exist yet is no guarantor (leave it out, say it in how:).', ...ids,
    `- the new id: D-<name> (a few words of the rule, letters, digits and -); not one of: ${taken.length ? taken.slice(0, 60).join(', ') : '(none yet)'}; each new id unique.`,
    '- a sentence alone may not say enough: read the lines around it in its file (`file:` gives the line) before you class it; a short one ("Tests check this.") means what the sentence before it says.',
    '', '## The sentences', '', ...items.flatMap(x => [`- id: ${x.id}`, `  file: ${x.source}:${x.line}`, `  text: "${x.text}"`, ...(x.hard ? ['  hard stop: always a rule'] : [])]), '',
    '## Answer', 'One line per sentence, nothing else on those lines:', '- `- S-<n>: rule D-<name> <class> [<kind> <id>[,<id>]] how: <how it is checked, or why nothing can>`', '- `- S-<n>: prose`', ''].join('\n');
}
// RULE_RE reads `none` written out and ids with ", " between: the brief's own lists are written so
const ANSWER_RE = /^\s*[-*]\s*`?(S-\d+)`?\s*:\s*(rule|prose)\b(.*)$/gim, RULE_RE = /^\s+(D-[\w-]+)\s+(\w+)(?:\s+(?:none|(slop|hook|test|ci)\s+([^\s,]+(?:\s*,\s*[^\s,]+)*)))?(?:\s+how:\s*(.*))?\s*$/i;
/**
 * the draft runs' answers (their final messages, joined) checked by code -> { rows, prose { source: [quote] }, dropped [{ id, why }] }.
 * The quote of every row is its sentence as the brief gave it and is checked with register.mjs's own rowLine against the file now
 * (texts { source: text }): a row whose quote is not there is dropped by name; sides { source: repo | project } names where each lives. A hard stop answered prose stays a rule (unchecked); a rule
 * line that does not parse, an id that is taken, a class outside REG_CLASSES or a guarantor id the brief did not list drops the row or its guarantor, by name.
 */
export function registerAnswer(text, { items, filled = [], taken = [], texts = {}, known = {} }) {
  const got = new Map([...String(text ?? '').replace(/\r\n/g, '\n').matchAll(ANSWER_RE)].map(m => [m[1], m])), rows = [], prose = {}, dropped = [];
  // taken = the register's ids and the code-filled ones (the brief forbids both); a filled row is checked against the register's alone
  const mine = new Set(filled.map(w => w.id)), used = new Set(taken.filter(x => !mine.has(x)));
  const sides = Object.fromEntries([...filled, ...items].map(x => [x.source, x.side ?? 'repo']));
  const there = (src, q) => rowLine({ text: q }, texts[src] ?? null);
  for (const w of filled) { if (used.has(w.id) || !there(w.source, w.text)) { dropped.push({ id: w.id, why: used.has(w.id) ? 'the id is taken' : `the quote is not in ${w.source} now` }); continue; } used.add(w.id); rows.push(w); }
  for (const x of items) {
    const m = got.get(x.id);
    if (!m) { dropped.push({ id: x.id, why: 'no answer line' }); continue; }
    if (!there(x.source, x.text)) { dropped.push({ id: x.id, why: `the quote is not in ${x.source} now` }); continue; }
    if (m[2].toLowerCase() === 'prose' && !x.hard) { (prose[x.source] ||= []).push(x.text); continue; }
    // a rule line that does not parse is dropped, never made into a row: the made row (r null) is a hard stop answered prose alone
    const r = m[2].toLowerCase() === 'rule' ? m[3].match(RULE_RE) : null;
    if (m[2].toLowerCase() === 'rule' && !r) { dropped.push({ id: x.id, why: `the rule line does not parse: "${oneLine(m[3]).trim().slice(0, 120)}"` }); continue; }
    const id = r?.[1] ?? draftId(x.text, new Set(used)), cls = r ? r[2].toLowerCase() : 'unchecked';
    if (used.has(id)) { dropped.push({ id: x.id, why: `the id ${id} is taken` }); continue; }
    if (!REG_CLASSES.includes(cls)) { dropped.push({ id: x.id, why: `class ${cls} is not one of ${REG_CLASSES.join(' | ')}` }); continue; }
    const ids = r?.[4] ? r[4].split(/\s*,\s*/).filter(Boolean) : [], bad = ids.filter(i => !(known[r[3].toLowerCase()] || []).includes(i));
    if (bad.length) dropped.push({ id: x.id, why: `guarantor ${bad.join(', ')} is not a listed id: the row keeps no guarantor` });
    const how = r?.[5]?.trim() || (r ? '' : 'a hard stop: always a rule (the run said prose)');
    if (cls === 'unchecked' && !how) { dropped.push({ id: x.id, why: 'class unchecked needs how: (why nothing can check it)' }); continue; }
    used.add(id);
    rows.push({ id, source: x.source, side: x.side, text: x.text, class: cls, ...(ids.length && !bad.length ? { guarantor: { kind: r[3].toLowerCase(), ids } } : {}), ...(how ? { how } : {}) });
  }
  return { rows, prose, dropped, sides };
}
// the checked draft waits in <state>/fixer/register-draft.json for its ONE card
export const registerDraftFile = state => path.join(fixerDir(state), 'register-draft.json');
// a draft file (<state>/fixer/register-<stamp>.draft.json) is open from its start to its last answer unless dropped; the start allows one per
// project (H6f, DEC-b-377): between a batch's end and its keep no run is in flight, and two drafts would both end in the one card file
export function openDrafts(state, project) {
  const dir = fixerDir(state), open = d => d?.draft && d.project === project && !d.dropped && Object.keys(d.answers || {}).length < d.draft.batches.length;
  return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(n => /^register-.*\.draft\.json$/.test(n)).sort().map(n => ({ file: path.join(dir, n), d: readJsonS(path.join(dir, n)) })).filter(x => open(x.d));
}
export const draftAnswered = d => `${Object.keys(d.answers || {}).length} of ${d.draft.batches.length} answered`;
export function keepRegisterDraft(state, d) { const f = registerDraftFile(state); fs.mkdirSync(path.dirname(f), { recursive: true }); atomicWrite(f, JSON.stringify({ at: new Date().toISOString(), ...d }, null, 2) + '\n'); return f; }
/** the register draft's ONE card: { at, rows (n), prose, dropped, sample (the first rows) } | null */
export function registerDraftCard(state) {
  const d = readJsonS(registerDraftFile(state));
  return d?.rows ? { at: d.at, rows: d.rows.length, prose: Object.values(d.prose || {}).flat().length, dropped: d.dropped || [], sample: d.rows.slice(0, 5).map(w => ({ id: w.id, source: w.source, class: w.class, guarantor: w.guarantor ?? null, text: oneLine(w.text).slice(0, 160) })) } : null;
}
/** Apply: the draft's rows and prose ADDED to <project folder>/rules/slop/register.json (sources grow by the files the rows name; an existing
 *  row is never rewritten; an id already there refuses the whole Apply), checked by loadRegister before it stands; dry: the clash check alone (-> null) -> { added, prose, file } */
export function applyRegisterDraft(projectDir, d, { dry = false } = {}) {
  const f = registerFile(projectDir), was = readOrNull(f), reg = was === null ? { sources: { repo: [], project: [] }, prose: {}, rows: [] } : JSON.parse(was);
  reg.sources ||= {}; reg.sources.repo ||= []; reg.sources.project ||= []; reg.prose ||= {}; reg.rows ||= [];
  const have = new Set(reg.rows.map(w => w.id)), clash = d.rows.filter(w => have.has(w.id)).map(w => w.id);
  if (clash.length) throw new Error(`the register has ${clash.join(', ')} already: a draft only adds rows; draft again`);
  if (dry) return null;
  const src = (s, side) => { const l = reg.sources[side === 'project' ? 'project' : 'repo']; if (![...reg.sources.repo, ...reg.sources.project].includes(s)) l.push(s); };
  for (const w of d.rows) { src(w.source, w.side); const { side, ...row } = w; reg.rows.push(row); }
  let n = 0;
  for (const [s, qs] of Object.entries(d.prose || {})) { src(s, d.sides?.[s] ?? 'repo'); const p = (reg.prose[s] ||= []); for (const q of qs) if (!p.includes(q)) { p.push(q); n++; } }
  fs.mkdirSync(path.dirname(f), { recursive: true }); atomicWrite(f, JSON.stringify(reg, null, 2) + '\n');
  try { loadRegister(projectDir); } catch (e) { if (was === null) fs.rmSync(f, { force: true }); else atomicWrite(f, was); throw new Error(`the draft does not load as a register (${e.message}): nothing written`, { cause: e }); }
  return { added: d.rows.length, prose: n, file: fwd(f) };
}

// ---------- doc-findings-view H6b: the launcher's library half (the CLI: bin/cmd/quality.mjs, norn register draft | propose and norn fix keep) ----------
// A proposal or register run is a read-only run on the fixer's queue path (lane fixall, kind audit, one run per stage at a time). Beside its
// brief a job file says what its end needs (the row, or the draft file and the batch). The run's end is `norn fix keep RUN-n`, which the tick
// spawns (tickFix) for an ended run whose job is not checked yet: the answer is checked by code there and ONE card kept, or none.
export const PROPOSE_STAGE = 'guarantor', REGISTER_STAGE = 'register';
export const jobFile = brief => String(brief).replace(/\.brief\.md$/, '.job.json');
export const keepStamp = (state, run) => path.join(fixerDir(state), `${run}.keeping`);
export const answerPrompt = brief => `Read ${fwd(brief)} (your brief: what to propose or class, the lines now and the answer format) and do exactly that. You are READ-ONLY; your FINAL message is the answer.`;
/** the docs class's pick held to the worker floor (floor.mjs): a Claude pick raised to it; a pick the floor cannot rank (codex, a typed
 *  executor, fake) runs on claude at the floor, since the brief tells the run it is held to the floor whatever model launched it. No floor: as routed */
export function floorPick(pick, floor) {
  if (!floor) return pick;
  if (pick.executor !== 'claude' || (pick.model && !claudeRank(pick.model))) return { executor: 'claude', ...(floor.model ? { model: floor.model } : {}), ...(floor.effort ? { effort: floor.effort } : {}) };
  const r = raiseToFloor(pick, floor);
  return { ...pick, ...(r.model ? { model: r.model } : {}), ...(r.effort ? { effort: r.effort } : {}) };
}
/** the ended proposal / register runs whose answer is not checked yet (their job file holds no `checked`) */
export const unkept = (items, readJob = readJsonS) => Object.values(items).filter(r => r.kind === 'run' && r.end && r.data?.lane === FIX_LANE && [PROPOSE_STAGE, REGISTER_STAGE].includes(r.data.stage)
  && r.data.brief && (j => !!j && !j.checked)(readJob(jobFile(r.data.brief))));
/** a register row as the proposal brief takes it: its place now (register.mjs rowLine) and the heading it sits under (a hard-stop section
 *  makes it a hard stop: Install on is offered by Q1) -> { row, places } */
export function proposalInput(row, file, text) {
  const s = rowLine(row, text), heading = row.heading ?? (s ? headingAt(text, s.line) : '');
  return { row: { ...row, ...(heading ? { heading } : {}) }, places: s ? [{ file, line: s.line }] : [] };
}
/** a proposal run's end: its final message checked by code (guarantorAnswer: the schema, the fixture, a slop rule's replay) and kept as
 *  ONE card when it passes (keepProposal; a failed or not-checkable answer keeps nothing) -> the checked answer */
export function keepProposalRun(state, job, text, { replay = null } = {}) {
  const a = guarantorAnswer(text, { row: job.row, replay }); keepProposal(state, a); return a;
}
/**
 * a register run's end: its answer joins the draft's (d.answers[batch]; batch null = a draft with no sentence to class) -> { next: the
 * batch to start while one is left, kept: null } | { next: null, kept }: every answer checked together (registerAnswer, each quote against
 * its file NOW: readSource(source, side)) and kept as the ONE draft card (keepRegisterDraft). d is changed in place: the caller saves it.
 */
export function keepRegisterRun(state, d, batch, text, { readSource }) {
  if (batch !== null) d.answers = { ...(d.answers || {}), [batch]: String(text ?? '') };
  if (d.dropped) return { next: null, kept: null };   // norn register draft --drop: the answer stays on record, nothing chains, no card
  const next = d.draft.batches.findIndex((_, k) => !(k in (d.answers || {})));
  if (next >= 0) return { next, kept: null };
  const texts = Object.fromEntries([...d.draft.filled, ...d.draft.items].map(x => [x.source, readSource(x.source, x.side)]));
  const kept = registerAnswer(Object.values(d.answers || {}).join('\n'), { items: d.draft.items, filled: d.draft.filled, taken: d.draft.taken, texts, known: d.known });
  keepRegisterDraft(state, kept);
  return { next: null, kept };
}
