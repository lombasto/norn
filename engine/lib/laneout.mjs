// lane-outputs: what a lane's runs wrote and what they ask of the owner, read from the lane's notes folder (state/<project>/notes/<lane>/).
// An audit or design lane's output is files (a report .md, stage briefs, NOTES.md, shots/*.png, data/), not a PR: this module lists them
// grouped (report / stage briefs / images / data) with the run that wrote each (by its time against the runs' windows), takes the
// run's 'Summary for the owner' section verbatim (the Findings card), finds every ruling the notes ask of the owner (an 'Open for the
// owner' / 'Decisions for you' / 'your rulings' / 'owner to decide' section, an 'Owner-only questions' section (each ask owner_only), a
// STOPPED heading, a 'not queued' brief list - runasks.mjs posts one Inbox question each), reads the CLI's "Background tasks still
// running ... stopping them" line, and lists the lane's asks, PRs and plan stages. What state the lane is in, and who moves it next, is
// lanestate.mjs laneState, not this module. Pure but for walkOutputs (fs.promises).
import fs from 'node:fs';
import path from 'node:path';
import { fwd } from './config.mjs';
import { idNum as num } from './nid.mjs';
import { laneIndex } from './laneindex.mjs';
import { keyAlts, inlineAlts, keyedPara, pickOf } from './qsource.mjs';
import { endEv, endMs } from './runchain.mjs';
import { linkTip } from './after.mjs';
import { isLandingStage } from './usageguard.mjs';
import { hasRun } from './runcount.mjs';

const HEAD = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;

// ---------- the files ----------
export const GROUPS = [['report', 'Report'], ['briefs', 'Stage briefs'], ['images', 'Images'], ['data', 'Data']];
const IMG = /\.(?:png|jpe?g|gif|webp|svg)$/i, NOTESY = /^(?:NOTES|MERGE-NOTES|HANDOFF)[\w.-]*\.md$/i, BRIEF = /^brief-[\w.-]+\.md$/i;
/** a file's group by its path in the notes folder: images anywhere, brief-*.md at the top, other top-level .md = the report, the rest data */
export function groupOf(rel) {
  const r = fwd(rel), base = path.posix.basename(r), top = !r.includes('/');
  return IMG.test(r) ? 'images' : top && BRIEF.test(base) ? 'briefs' : top && /\.(?:md|markdown)$/i.test(base) ? 'report' : 'data';
}
const MAX_FILES = 400, MAX_DEPTH = 3;
/** the files under dir, a folder's own before those of its sub-folders (the notes are at the top): { files [{ rel, path, size, mtime }], cut = the sentence that says
 *  the folder holds more than these, null = these are all }; a missing folder = no files */
export async function walkOutputs(dir, { fsp = fs.promises } = {}) {
  const files = []; let full = false, deep = false;
  const list = async d => { try { return await fsp.readdir(d, { withFileTypes: true }); } catch { return []; /* no such folder: the lane wrote nothing there */ } };
  async function walk(d, rel, depth) {
    for (const e of (await list(d)).sort((a, b) => a.isDirectory() - b.isDirectory() || a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (depth < MAX_DEPTH) await walk(p, r, depth + 1); else deep ||= (await list(p)).length > 0; if (full) return; continue; }
      if (!e.isFile()) continue;
      if (files.length >= MAX_FILES) { full = true; return; }
      const s = await fsp.stat(p).catch(() => null);
      if (s) files.push({ rel: r, path: fwd(p), size: s.size, mtime: new Date(s.mtimeMs).toISOString() });
    }
  }
  await walk(dir, '', 1);
  return { files, cut: full || deep ? `Not every file is listed: the list stops at ${MAX_FILES} files and ${MAX_DEPTH - 1} folders down.` : null };
}
const startOf = r => Date.parse(r.created ?? '');
/** the run that wrote a file at mtime: the newest of the lane's runs whose window [start, end + 2 min] holds it; null = none. A queue entry (queued, filled into a
 *  run, withdrawn) wrote nothing: it has no end, so its window never closed and every later file read as its own */
export function writerOf(mtime, runs) {
  const t = Date.parse(mtime);
  return [...runs].sort((a, b) => num(b.id) - num(a.id)).find(r => hasRun(r) && startOf(r) - 60e3 <= t && t <= (endMs(r) || Infinity) + 120e3)?.id ?? null;
}
/** the lane's runs (helpers aside), newest first, from a loadState fold's items; ix = laneIndex(items) (laneindex.mjs), passed by a caller
 *  that reads many lanes, else built here - the same for every reader below */
export const laneRuns = (lane, items, ix = laneIndex(items)) => ix.runs(lane).filter(r => r.data.role !== 'helper');
/** files -> [{ group, label, files [{ ..., group, run }] }] in GROUPS order, empty groups dropped; the report's notes files after the plan */
export function groupOutputs(files, runs = []) {
  const fs2 = files.map(f => ({ ...f, group: groupOf(f.rel), run: writerOf(f.mtime, runs) }));
  const order = f => (f.group === 'report' && NOTESY.test(f.rel) ? 1 : 0);
  return GROUPS.map(([g, label]) => ({ group: g, label, files: fs2.filter(f => f.group === g).sort((a, b) => order(a) - order(b) || a.rel.localeCompare(b.rel)) })).filter(x => x.files.length);
}
/** the lane's notes folder: that of its newest run with notes, else <state>/notes/<lane>. A landing run's are not the lane's: a resolve run writes to
 *  <state>/resolve/, beside every other lane's, and an opened lane listed 58 of those files as its own (23 December) */
export function notesDirOf(state, lane, items, ix = laneIndex(items)) {
  const n = laneRuns(lane, items, ix).find(r => r.data.notes && !isLandingStage(r.data.stage))?.data.notes;
  return path.resolve(n ? (/\.md$/i.test(n) ? path.dirname(n) : n) : path.join(state, 'notes', lane));
}

// ---------- the sections ----------
const headsOf = lines => lines.map((l, i) => { const m = HEAD.exec(l); return m ? { i, level: m[1].length, text: m[2].replace(/[*_`]/g, '').trim() } : null; }).filter(Boolean);
const sectionEnd = (lines, heads, h) => heads.find(x => x.i > h.i && x.level <= h.level)?.i ?? lines.length;
// 'Summary for the owner', 'For the owner, in ten lines', 'Summary for the owner (10 lines)' - never 'Open for the owner'
const SUMMARY = /^(?:summary\s+)?for\s+the\s+owner\b|^summary\s+for\s+the\s+owner\b/i;
/** the LAST 'Summary for the owner' / 'For the owner' section of a NOTES text (the newest run's), verbatim; null = none */
export function ownerSummary(text) {
  const lines = String(text ?? '').split(/\r?\n/), heads = headsOf(lines), h = heads.filter(x => SUMMARY.test(x.text)).at(-1);
  if (!h) return null;
  const body = lines.slice(h.i + 1, sectionEnd(lines, heads, h)).join('\n').replace(/^\s*\n|\s+$/g, '');
  return body ? { heading: h.text, line: h.i + 1, text: body } : null;
}
/** the Findings of a lane whose folder holds `files` (walkOutputs): that section of the newest of its notes files with one, the file, its time and the run that
 *  wrote it; null = none. A stage writes a file of its own (NOTES-S4d.md): NOTES.md alone said "none" for 7 of 11 waiting lanes (23 December). read(path) -> text | null */
export async function findingsOf(files, runs, read) {
  for (const f of files.filter(x => /^NOTES[\w.-]*\.md$/i.test(x.rel)).sort((a, b) => b.mtime.localeCompare(a.mtime))) {
    const s = ownerSummary(await read(f.path)); if (s) return { ...s, file: f.rel, at: f.mtime, run: writerOf(f.mtime, runs) };
  }
  return null;
}

// an owner ask, as a heading or as a lead-in line before a list
export const ASK_RE = /open\s+for\s+the\s+owner|decisions?\s+for\s+(?:you|the\s+owner)|\byour\s+rulings?\b|owner\s+rulings?|rulings?\s+for\s+the\s+owner|owner\s+to\s+decide|questions?\s+for\s+the\s+owner|owner[\s-]+only\s+questions?/i;
// a heading IS an ask when the phrase leads it ("Open for the owner", "test-governance: owner rulings"), not when it is an aside
// ("Classify (code, then owner rulings)")
const ASK_HEAD = new RegExp(`^(?:[\\w.-]+\\s*[:/]\\s*)?(?:\\d+[.)]\\s*)?(?:${ASK_RE.source})`, 'i');
// inbox-thread S5 (NOTES-D1 DECIDED-7): a run may not file a question (records: controller, checkin, launcher), so its picks for the
// owner alone are an "Owner-only questions" section and each of its asks carries owner_only (no check-in rules it, DIR-47)
const ownerOnly = s => (/^owner[\s-]+only/i.test(ASK_RE.exec(s)?.[0] ?? '') ? { owner_only: true } : {});
// "None new (checklist 5)." / "No open questions." under an ask heading says there is no ask
const NONE = /^(?:none|nothing|n\/a)\b(?!\s+of\b)|^no\s+(?:new\s+|open\s+|further\s+|other\s+)?(?:owner[\s-]+only\s+)?(?:questions?|asks?|rulings?|decisions?)\b/i;
// rulings already given are no ask: "Owner rulings (binding)" in a brief, "Owner ruling (Q-12)" (runasks.mjs applyRulings writes it)
const RULED = /\bbinding\b|\banswered\b|\bapplied\b|\(Q-[\w-]+\)/i;
const STOPPED = /^STOPPED\b/i, OUTCOME = /^(?:DONE|STOPPED|HANDOFF)\b/i, NOT_QUEUED = /\bnot\s+queued\b/i;
const BRIEF_NAME = /\bbrief-[\w.-]+\.md\b/g;
const QBLOCK = /^\*{0,2}Q\d+[.:)]\*{0,2}\s+(.*)$/;
/** the top-level items of lines[from, end): a list item, or a "Q1. ..." paragraph (QUESTIONS.md) - [{ text, line, subs [text] }]: its
 *  continuation lines joined into text, its nested list items kept apart (they are the ask's alternatives); with paras, a paragraph and
 *  the keyed list after it one item, its pick the paragraph after the list names (qsource.mjs keyedPara) - not under a sub-heading, whose list is its options.
 *  AS3: an indented paragraph after a blank line below the nested list, at or left of its items' indent, is the ask's own prose (its pick
 *  read, pickOf), no option's; a line right under an option, no blank line between, stays that option's */
function listItems(lines, from, end, paras = true) {
  const items = []; let indent = null, cur = null, blank = false;
  for (let i = from; i < end; i++) {
    const l = lines[i], m = ITEM.exec(l), q = QBLOCK.exec(l), gap = blank; blank = !l.trim();
    if (q) { indent = -1; cur = { text: q[1].trim(), line: i + 1, subs: [] }; items.push(cur); continue; }
    const p = paras && indent !== -1 && keyedPara(lines, i, end);   // a paragraph and its keyed list (qsource.mjs): one ask, the list its options
    if (p) { items.push({ text: p.text, line: p.line, subs: p.subs, pick: p.pick }); indent = null; cur = null; i = p.end - 1; continue; }
    if (m && (indent === null || m[1].length <= indent)) { indent = m[1].length; cur = { text: m[2].trim(), line: i + 1, subs: [] }; items.push(cur); continue; }
    if (!l.trim()) continue;
    if (cur && m) { cur.subs.push(m[2].trim()); cur.subIn = m[1].length; continue; }
    if (cur && /^\s/.test(l) && (cur.prose || (gap && cur.subs.length && l.search(/\S/) <= cur.subIn))) { (cur.prose ??= []).push(l.trim()); continue; }
    if (cur && /^\s/.test(l)) { if (cur.subs.length) cur.subs[cur.subs.length - 1] += ' ' + l.trim(); else cur.text += ' ' + l.trim(); continue; }
    if (HEAD.test(l) || (items.length && indent !== -1)) break;   // prose after a list ends it; between Q blocks it is their body
  }
  return items.map(it => (it.prose ? { ...it, text: `${it.text} ${it.prose.join(' ')}`, pick: pickOf(it.prose.join(' '), altsOf(it.subs).map(o => o.key)) } : it));
}
const clean = s => String(s).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
// 'Default: X. Alternative: Y.' / '(recommended: X)' / 'I recommend X' - the default and the alternatives an ask names
const DEF_RE = /(?:\bdefault\s*[:=-]\s*|\brecommended\s*[:=-]\s*|\bI\s+recommend\s+)(.+?)(?:(?<!\b(?:e\.g|i\.e|vs|etc))\.(?:\s|$)|\)|$)/i;
const ALT_RE = /\balternatives?\s*[:=-]\s*(.+?)(?:\.(?:\s|$)|$)/gi;
/** an ask's item text -> { title words, default, alts, stage } */
export function askParts(text) {
  const t = clean(text), d = t.match(DEF_RE)?.[1]?.trim() ?? null, alts = [...t.matchAll(ALT_RE)].map(m => m[1].trim()).filter(Boolean);
  const cut = t.search(/\b(?:default|alternatives?)\s*[:=-]/i), head = (cut > 0 ? t.slice(0, cut) : t).replace(/[\s.:;,-]+$/, '');
  const first = head.match(/^(.+?(?<!\b(?:e\.g|i\.e|vs|etc|cf))[?.!])(?:\s|$)/)?.[1] ?? head;
  return { words: first.replace(/[.]$/, ''), default: d ? d.replace(/[\s.]+$/, '') : null, alts, stage: t.match(/\b(S\d+)\b/)?.[1] ?? null };
}
/** an ask's nested alternatives -> [{ key, text, rec }] (qsource.mjs keyAlts: the key the text writes kept, else a, b, c ...; pick = the
 *  key the paragraph after the list names, pickOf) */
export const altsOf = (subs, pick = null) => keyAlts(subs, pick).map(o => ({ ...o, text: clean(o.text) }));
// a fenced code block (``` / ~~~) quotes markdown, it is no structure: its lines blanked, the line numbers kept
const unfenced = lines => { let fence = null; return lines.map(l => { const m = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
  if (m && (!fence || (m[1][0] === fence[0] && m[1].length >= fence.length))) { fence = fence ? null : m[1]; return ''; } return fence ? '' : l; }); };
const QKEY = /^Q\d+[.:)]\s*/i;
// an ask with no list under it whose text letters its alternatives inline ("X: (a) ...; (b) ... I would take (b)"): those are its options,
// the one it names recommended, the words before them its title (a sub-heading ask keeps its heading as the title)
const inline = (a, head = true) => { const s = a.options ? null : inlineAlts(a.text);
  return s ? { ...a, ...(head && s.head ? { words: s.head } : {}), options: s.alts.map(o => ({ ...o, rec: o.key === s.rec })) } : a; };
// AS1: "No recommendation: <why>" (or " - ") in a ruling's text = its asker has no pick, said as a fact (no_rec); with a marked option
// too it is two answers - both dropped, two_answers kept for the done gate to name
const NOREC = /\bno\s+recommendation\s*(?::|\s-)\s*(.+?)(?:[.!?](?=\s|$)|$)/i;
const noRec = a => { const m = a.kind === 'ruling' && NOREC.exec(a.text); if (!m) return a;
  return a.options?.some(o => o.rec) ? { ...a, options: a.options.map(o => ({ ...o, rec: false })), two_answers: true } : { ...a, no_rec: m[1].trim() }; };
const ruling = (section, it) => inline({ kind: 'ruling', section, line: it.line, text: clean(it.text), ...askParts(it.text), ...(it.subs?.length ? { options: altsOf(it.subs, it.pick) } : {}) });
/**
 * ownerAsks(text) -> [{ kind: 'ruling' | 'stopped' | 'not-queued', section, line, text, words?, default?, alts?, stage?, briefs?, owner_only? }]
 * Every ask a NOTES / MERGE-NOTES / plan text makes of the owner: each top-level item of an ask section (or of the list after an ask
 * lead-in line; a section with no list = one ask; a section with sub-headings = one ask per sub-heading, its list its options, the prose after the list naming one key its pick (pickOf); fenced
 * code blocks are no structure; an ask of an 'Owner-only questions' section or lead-in carries owner_only; a 'None.' body is no ask;
 * "No recommendation: <why>" in a ruling's text gives no_rec, noRec), the
 * last outcome heading when it is STOPPED, and each 'not queued' line or section with the brief-*.md files it names.
 */
export function ownerAsks(text) {
  const lines = unfenced(String(text ?? '').split(/\r?\n/)), heads = headsOf(lines), out = [], seen = new Set();
  const push = (a) => { const k = `${a.kind}|${a.line}`; if (!seen.has(k) && !(a.kind === 'ruling' && NONE.test(a.text))) { seen.add(k); out.push(noRec(a)); } };
  for (const h of heads) {
    const end = sectionEnd(lines, heads, h);
    if (NOT_QUEUED.test(h.text)) {
      const briefs = [...new Set(lines.slice(h.i, end).join('\n').match(BRIEF_NAME) || [])];
      if (briefs.length) push({ kind: 'not-queued', section: h.text, line: h.i + 1, text: h.text, briefs });
      continue;
    }
    if (OUTCOME.test(h.text) || !ASK_HEAD.test(h.text) || RULED.test(h.text)) continue;   // a STOPPED heading's ask is the outcome's (below)
    const subs = heads.filter(x => x.i > h.i && x.i < end), top = Math.min(...subs.map(x => x.level)), only = ownerOnly(h.text);
    if (subs.length) {   // one sub-heading per ask ("### Q1. ..."): its top-level list items are its options, its prose its text
      for (const s of subs.filter(x => x.level === top)) {
        const send = sectionEnd(lines, heads, s), its = listItems(lines, s.i + 1, send, false), words = s.text.replace(QKEY, '').trim();
        const para = (a, b) => lines.slice(a, b).filter(l => l.trim() && !ITEM.test(l) && !/^\s/.test(l) && !HEAD.test(l)), prose = clean([words, ...para(s.i + 1, send)].join(' '));
        const texts = its.map(it => it.text), pick = its.length ? pickOf(para(its.at(-1).line, send).join(' '), altsOf(texts).map(o => o.key)) : null;   // AS2: the pick the prose after the list names
        push(inline({ kind: 'ruling', section: h.text, line: s.i + 1, text: prose, ...askParts(prose), words, ...(its.length ? { options: altsOf(texts, pick) } : {}), ...only }, false));
      }
      continue;
    }
    const items = listItems(lines, h.i + 1, end);
    if (items.length) for (const it of items) push({ ...ruling(h.text, it), ...only });
    else { const body = clean(lines.slice(h.i + 1, end).join(' ')); if (body) push(inline({ kind: 'ruling', section: h.text, line: h.i + 1, text: body, ...askParts(body), ...only })); }
  }
  const outcome = heads.filter(h => OUTCOME.test(h.text)).at(-1);   // a STOPPED a later DONE / HANDOFF heading answered is no ask
  if (outcome && STOPPED.test(outcome.text)) {
    const body = clean(lines.slice(outcome.i + 1, sectionEnd(lines, heads, outcome)).join(' '));
    push({ kind: 'stopped', section: outcome.text, line: outcome.i + 1, text: clean([outcome.text.replace(STOPPED, '').replace(/^[\s:-]+/, ''), body].filter(Boolean).join(' ')) || 'stopped' });
  }
  lines.forEach((l, i) => {   // lead-in lines: 'Owner rulings the briefs wait on (each brief has a default):' then a list; 'Ranked briefs, not queued: `a.md`, `b.md`'
    if (HEAD.test(l)) return;
    const own = l.replace(ITEM, '$2');
    if (NOT_QUEUED.test(own)) { const briefs = [...new Set(own.match(BRIEF_NAME) || [])]; if (briefs.length) push({ kind: 'not-queued', section: clean(own).slice(0, 80), line: i + 1, text: clean(own), briefs }); return; }
    if (ITEM.test(l) || !ASK_RE.test(l) || !/:\s*$/.test(l)) return;
    const h = heads.filter(x => x.i < i).at(-1), end = h ? sectionEnd(lines, heads, h) : lines.length;
    for (const it of listItems(lines, i + 1, end)) push({ ...ruling(clean(l).replace(/:\s*$/, '').slice(0, 120), it), ...ownerOnly(l) });
  });
  return out.sort((a, b) => a.line - b.line);
}

// ---------- the run's end ----------
/** the CLI's "Background tasks still running 10m after the last turn (subagent "A", shell "B"); stopping them." -> ['A', 'B'] | null */
export function cutoffOf(log) {
  const m = String(log ?? '').match(/Background tasks still running[^\n]*?\(([^\n]*?)\)[^\n]*stopping them/i);
  if (!m) return /Background tasks still running[^\n]*stopping them/i.test(String(log ?? '')) ? ['(unnamed)'] : null;
  const names = [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]);
  return names.length ? names : [m[1].trim()];
}

// ---------- one lane, assembled (the dash's Lanes row and its details) ----------
/** a run's outcome once it ended: its end's outcome (done, stopped, handoff, no-result, crash ...), lost or killed; null = not ended */
export const outcomeOf = r => { const e = endEv(r); return !e ? null : e.ev === 'end' ? r.end?.outcome ?? 'done' : e.ev === 'lost' ? 'lost' : 'killed'; };
/** the owner questions on the lane (ix: laneindex.mjs, made with the home), newest first: [{ id, title, state, open, ask (posted from the notes), origin, answer { choice, text, by, at } }] */
export function laneAsks(ix, lane) {
  return [...ix.questions(lane)].sort((a, b) => num(b.id) - num(a.id)).map(q => {
    const a = (q.history || []).findLast(h => h.ev === 'answer'), o = a && (q.data.options || []).find(x => x.key === a.data?.choice);
    return { id: q.id, title: q.data.title, state: q.state, open: q.state === 'open', ask: !!q.data.ask, origin: q.data.origin ?? null, brief: q.data.brief ?? null,
      ...(a ? { answer: { choice: a.data?.choice ?? null, text: o?.text ?? a.data?.text ?? null, by: a.by, at: a.ts } } : {}) };
  });
}
/** every PR of the lane's deliverables, newest first (deliverables rows' prs): [{ number, url, state, merged_at, dlv, branch }]. A merge that git found names none: the branch scan knows the PR
 *  that took the run (scan: branches.json runs), as the lane's own line reads it (lanestate.mjs tookBy). "DLV-b-199 on main, no pull request on record" stood beside "#553 merged", the PR that
 *  landed it, and over 7 more such merges (23 December). With none known (7 of 43 went to main without one): { on_main: true, dlv, branch } - no commit: 3 of 51 were found by another commit than the record's */
export function lanePrs(rows, lane, scan = {}) {
  const mine = rows.filter(r => r.lane === lane), named = new Set(mine.flatMap(r => (r.prs ?? []).map(p => p.number)));
  const found = r => { const g = scan[r.run], n = g?.on_main === 'yes' ? g.took?.pr ?? null : null;
    if (g?.on_main === 'none' || (n != null && named.has(n))) return [];   // none: its run made no commit, so nothing of it went to main
    if (n == null) return [{ on_main: true }];
    named.add(n); return [{ number: n, url: null, state: 'merged', merged_at: g.took.at }]; };
  return mine.flatMap(r => (r.prs?.length ? r.prs : ['merged', 'installed'].includes(r.state) ? found(r) : []).map(x => ({ ...x, dlv: r.id, branch: r.branch })))
    .sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
}
// where a stage's work is once its run ended, by the lane rule's place (lanestate.mjs workOn); another place = built, or how the run ended
const PLACE = { landed: 'merged', review: 'on main, not reviewed yet', dropped: 'dropped', none: 'done, no commit', reverted: 'reverted on main' };
/** where a proposed stage is now: not queued yet, queued / building / built as RUN-n, merged, on the roadmap as RM-n (horizon), dropped. The run is the
 *  one its queue entry became (linkTip): the entry itself never ends, and 21 of 64 stages read "RUN-n ended null" (22 December). work(run) =
 *  the lane rule's answer for it: the newest deliverable of the lane spoke for every older run here, and a stopped run whose commits landed never read merged */
export function stageWhere(s, { items = {}, R = { items: {} }, work = () => null } = {}) {
  if (s.state === 'open') return { ...s, where: 'not queued yet' };
  if (s.state === 'drop') return { ...s, where: 'dropped' };
  if (s.state === 'later') { const it = R.items?.[s.ref]; return { ...s, horizon: it?.horizon ?? null, where: `on the roadmap as ${s.ref ?? '?'}${it?.horizon ? `, horizon ${it.horizon}` : ''}` }; }
  const r = items[linkTip(items, s.ref)];
  if (!r) return { ...s, where: `queued as ${s.ref ?? '?'}` };
  const live = { queued: `queued as ${r.id}`, running: `building (${r.id})` }[r.state], o = outcomeOf(r);
  if (live || !o) return { ...s, where: live ?? `${r.state} (${r.id})` };   // a withdrawn entry never ran
  // the run that made the stage's commits is named (made_by); one that was stopped before the stage had any is not done
  const w = work(r), place = w?.where === 'none' && o !== 'done' ? null : PLACE[w?.where];
  return { ...s, where: place ? `${place} (${w.made_by ?? r.id})` : o === 'done' ? `built (${r.id})` : `${r.id} ended ${o}` };
}
/** the lane's plan: where each of its stages is now, who picked one and when (the decision records), and what happens with the next one: the tick queues it by itself, or `hold`
 *  keeps it (proposals.mjs planHold, stuck.mjs stuckHold). "Decide: <lane> plan" and "waiting for your pick" stood over 13 stages for 11 days while the tick queued them (December) */
export function lanePlan(prop, { items = {}, R = { items: {} }, work, hold = null } = {}) {
  if (!prop) return null;
  const next = prop.stages.find(s => s.state === 'open'), goes = hold ? `held: ${hold}` : 'not queued yet: Norn queues it when nothing runs on the lane';
  return { run: prop.run, title: `Plan of ${prop.lane}`, item: prop.item ?? null, plans: prop.plans || [], open: prop.open,
    stages: prop.stages.map(s => { const d = s.dec ? items[s.dec] : null; return { ...stageWhere(s, { items, R, work }), ...(s === next ? { where: goes } : {}), ...(d ? { by: d.by, at: d.created } : {}) }; }) };
}
