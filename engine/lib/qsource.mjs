// INBOX-REPLIES (6a): a question built from a plan, notes or brief section carries that source (file + section + line) and EVERY
// alternative the section names, verbatim - never the default plus one. The alternatives = the first top-level list of the section
// (after an "Alternatives" / "Options" lead-in when the section has one). A key the source writes - "(a)", "Option B:", "**c**",
// "B (I would take this):", "A now, then B:" - is kept as written (keyAlts, also for the run-end asks' nested alternatives);
// otherwise a, b, c ... in order. The one item the source marks default / recommended / "I would take this" is the recommendation (AS1: also
// "(I would take this.)", up to two words after "this", "(a, recommended) ..."; "not recommended" never is; AS2: "A (pick): ...", a word key
// in backticks "`core`: ...", and the paragraph right after the list naming one of its keys, "I would take `core`" - pickOf).
// inlineAlts reads the other form a plan writes, the alternatives inline in one item or paragraph ("(a) ...; (b) ... I would take (b)";
// AS2: "a. ... b. ..." keys, and the mark on an alternative - "(a) Recommended: ...", "(a, recommended) ...", "... (recommended)").
// A pick told in running words with no key ("I would rename X") is never guessed: the done gate refuses it and the worker marks it.
// keyedPara reads a questions section's third form (RM-b-84 S5): a list whose items ALL carry an alternative key ("(a)", "a)", "Option B:", as
// keyAlts reads them) and that directly follows a paragraph is that paragraph's option list - ONE question, "(a) Recommended: ..." its
// recommendation; a list whose items carry no such keys stays what it was: one question per item (laneout.mjs listItems).
// inlineAlts also reads, with no letters, a plain yes / no question or "X: Y (default) or Z?" (plainAlts), for the run-end asks (laneout.mjs); sourceOf / openFromSource find the open question that already asks from a file + section.
// Pure but for the file read (injectable). Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';

export class SourceError extends Error { constructor(m) { super(m); this.code = 2; } }

const HEAD = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const LEAD = /\b(alternatives?|options?)\b/i;
const KEYED = [/^`([A-Za-z0-9_-]{1,20})`\s*:\s*/, /^\(([A-Za-z0-9]{1,3})\)\s*/, /^option\s+([A-Za-z0-9]{1,3})\s*[:.)-]\s*/i, /^\*\*([A-Za-z0-9]{1,3})\*\*\s*[:.)-]?\s*/, /^([A-Za-z0-9]{1,2})\)\s+/];
// a key before ":" - a word of one to three letters or digits, or a capital key phrase ("A now, then B") - bold or not, with an optional
// "(...)" after it: "**B (I would take this):** ...", "A: ...", "A now, then B: ..."
const CONN = '(?:now|then|later|first|after|before|and|or|plus)';
const KEYC = new RegExp(`^(?:\\*\\*)?([A-Z0-9]{1,3}(?:,?\\s+(?:${CONN}|[A-Z0-9]{1,3}))+|[A-Za-z0-9]{1,3})\\s*(?:\\(([^()]{1,60})\\))?\\s*(?:\\*\\*)?\\s*:\\s*(?:\\*\\*)?\\s*`);
// the words that mark the alternative the writer would take; cut from its text
// (AS1: the near forms workers wrote - a stop inside the brackets, one or two words after "this", bold around it; AS2: "(pick)")
const MARK = /\s*(?:\*\*)?\((?:I\s+would\s+take\s+this(?:\s+\w+){0,2}|recommended|the\s+default|my\s+pick|pick)\s*[.!]?\)(?:\*\*)?/gi;
const DEFAULT = /\((?:plan\s+)?default\)|\bthe default\b|\(recommended\)|(?<!\bnot\s+)\brecommended\b/i;
// "(a, recommended) X" - the mark inside the key's brackets (MW: its words, also in an inline key, IKEY)
const MW = 'recommended|I\\s+would\\s+take\\s+this|my\\s+pick|the\\s+default|pick', KEYREC = new RegExp(`^\\(([A-Za-z0-9]{1,3}),\\s*(?:${MW})\\)\\s*`, 'i');
// "(a) Recommended: X" - the mark leads the alternative after its key; cut from its text like MARK
const LEADREC = /^(?:\*\*)?(?:recommended|I\s+would\s+take\s+this)(?:\*\*)?\s*:\s*(?:\*\*)?\s*/i;
/** one alternative's text -> { key (as the text writes it, else null), text (key and mark cut), rec } */
function ownKey(raw) {
  let t = String(raw).trim(), key = null, m, inKey = false;
  if ((m = KEYREC.exec(t))) { key = m[1]; t = t.slice(m[0].length); inKey = true; }
  else for (const re of KEYED) if ((m = re.exec(t))) { key = m[1]; t = t.slice(m[0].length); break; }
  if (!key && (m = KEYC.exec(t))) { key = m[1]; t = t.slice(m[0].length); if (m[2] && !`(${m[2]})`.match(MARK)) t = `${t} (${m[2]})`; }
  const lead = key && LEADREC.exec(t); if (lead) t = t.slice(lead[0].length);
  const marked = inKey || lead || (m?.[2] && `(${m[2]})`.match(MARK)) || MARK.test(t); MARK.lastIndex = 0;
  t = t.replace(MARK, '').trim();
  return { key, text: t, rec: !!marked || DEFAULT.test(t) };
}
/**
 * keyAlts(texts, pick) -> [{ key, text, rec }]: each alternative's own key as the source writes it, cut from its text ("(a)", "Option B:",
 * "**c**", "B (I would take this):", "A now, then B:", "`core`:"); a key used already gets a "'"; one with no key the next of a, b, c ...
 * no key holds. rec = a mark ("(I would take this)", "(recommended)", "(the default)", "(my pick)", "(pick)", cut from the text), the
 * words "recommended" / "(plan default)" left in it, or its key = pick (the paragraph after the list names it, pickOf); only when exactly
 * one alternative has it - with several, none, each marked one keeping marked: true (the done gate counts them, AS1).
 */
export function keyAlts(texts, pick = null) {
  const own = texts.map(ownKey);
  const used = new Set(own.filter(o => o.key).map(o => o.key.toLowerCase())), seen = new Set(), free = (() => { let n = 0; return () => { let k; do k = String.fromCharCode(97 + n++); while (used.has(k)); return k; }; })();
  const out = own.map(o => { let key = o.key ?? free(); while (o.key && seen.has(key.toLowerCase())) key += "'"; seen.add(key.toLowerCase()); return { ...o, key, rec: o.rec || key.toLowerCase() === pick }; });
  const recs = out.filter(o => o.rec).length;
  return recs === 1 ? out : out.map(o => ({ ...o, rec: false, ...(o.rec ? { marked: true } : {}) }));
}
// a question's own label before its text: "Q1.", "**Q2:**", "Q1 (gap 5)."
const QLABEL = /^\*{0,2}Q\d+(?:\s*\([^()]{1,40}\))?[.:)]\*{0,2}\s+/i;
/**
 * keyedPara(lines, i, end) -> { text, line, subs [text], end } | null: the paragraph at lines[i] (top-level prose, its "Q1 (gap 5)." label
 * cut) when the list right after it - blank lines between allowed - has two or more top-level items that ALL carry their own key (ownKey,
 * as keyAlts reads them): that list is the paragraph's options (subs, nested and continuation lines joined into their item), end the
 * index after it. A list with an item without a key is no option list (null): its items stay questions of their own. pick = the key the
 * paragraph right after the list names (pickOf), that paragraph then part of the question (end after it); else null.
 */
export function keyedPara(lines, i, end) {
  const top = l => l.trim() && !ITEM.test(l) && !HEAD.test(l) && !/^\s/.test(l);
  if (!top(lines[i] ?? '')) return null;
  let j = i; const para = [];
  while (j < end && top(lines[j])) para.push(lines[j++].trim());
  while (j < end && !lines[j].trim()) j++;
  const subs = []; let indent = null;
  for (; j < end; j++) {
    const l = lines[j], m = ITEM.exec(l);
    if (m && (indent === null || m[1].length <= indent)) { indent = m[1].length; subs.push(m[2].trim()); continue; }
    if (!l.trim()) continue;
    if (subs.length && (m || /^\s/.test(l))) { subs[subs.length - 1] += ' ' + l.trim(); continue; }
    break;
  }
  const keys = subs.map(s => ownKey(s).key);
  if (subs.length < 2 || !keys.every(Boolean)) return null;
  let k = j; const after = [];
  while (k < end && top(lines[k])) after.push(lines[k++].trim());
  const pick = after.length ? pickOf(after.join(' '), keys) : null;
  if (pick) j = k;
  while (j > i && !lines[j - 1]?.trim()) j--;
  return { text: para.join(' ').replace(QLABEL, '').trim(), line: i + 1, subs, pick, end: j };
}
const plain = s => s.replace(/[*_`]/g, '').trim();
const slug = s => plain(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// an inline key: "(a)" / "(12)" (one to three letters or digits in brackets, a mark in them allowed: "(a, recommended)"), or "a)" after a
// space; a set runs a, b, c ... or 1, 2, 3 ...
const IKEY = new RegExp(`\\(([A-Za-z0-9]{1,3})(,\\s*(?:${MW}))?\\)|(?<![\\w(])([A-Za-z0-9]{1,2})\\)(?=\\s)`, 'gi');
// AS2: a letter and a full stop, "a. ... b. ...", at the start of the text or after the end of a sentence or clause - never after "e.g."
const DKEY = /(?<=^\s*|[.?:;)]\s+)(?<!\b(?:e\.g|i\.e|etc|vs|cf)\.\s+)([a-z])\.(?=\s)/gi;
// the sentence after the last alternative (or the paragraph after a list, pickOf) that names the one the writer would take: "I would take
// (c)", "Default: (b)", "recommended: a", "I would take `core`"
const IREC = /(?:[.;,:]\s*|\s+|^)(?:I\s+would\s+(?:take|pick|choose)|I'd\s+(?:take|pick|choose)|I\s+recommend|(?:plan\s+)?default\s*[:=-]|recommended\s*[:=-]|recommendation\s*[:=-])\s*(?:`([^`\s]{1,30})`|\(?([A-Za-z0-9]{1,3})\)?(?!\w))/gi;
const irecKey = m => (m[1] ?? m[2]).toLowerCase();
// AS3: a bare lower-case "a" before a word is the article ("I recommend a short trial"), no key; "(a)", "a.", "a," and "A" are keys
const irecs = t => [...t.matchAll(IREC)].filter(m => !(m[2] === 'a' && !m[0].endsWith(')') && /^\s+[A-Za-z]/.test(t.slice(m.index + m[0].length))));
/** pickOf(text, keys) -> the one key of keys (lower case) the text names as the pick (IREC), else null - none, or two different ones */
export function pickOf(text, keys) {
  const ks = new Set(keys.map(k => k.toLowerCase())), got = new Set(irecs(String(text)).map(irecKey).filter(k => ks.has(k)));
  return got.size === 1 ? [...got][0] : null;
}
const succ = k => (/^\d+$/.test(k) ? String(+k + 1) : k.length === 1 ? String.fromCharCode(k.charCodeAt(0) + 1) : null);
const tidy = s => s.replace(/[\s;,.]+$/, '').replace(/\s+(?:or|and)$/i, '').replace(/[\s;,.]+$/, '').trim();
const keysOf = (t, re) => { const keys = []; for (const m of t.matchAll(re)) { const k = (m[1] ?? m[3]).toLowerCase();
  if (keys.length ? k === succ(keys.at(-1).k) : k === 'a' || k === '1') keys.push({ k, at: m.index, end: m.index + m[0].length, mark: !!m[2] }); } return keys; };
/**
 * inlineAlts(text) -> { head, alts: [{ key, text, marked? }], rec: key | null } | null: the lettered or numbered set inside one line of
 * text, split at its keys (a set = two or more keys in sequence from a or 1; a bracket that is no next key - "(S1 reads it)" - is text;
 * with no such set, keys "a. b. c." - DKEY; an alternative with no text = no set). The marks: in the key's brackets, leading the
 * alternative ("Recommended: ", LEADREC) or after its text (MARK), both cut, and the sentence after the last alternative (IREC); one key
 * marked = rec, several = none, each marked one keeping marked: true (the done gate counts them). A line with no key: plainAlts (below).
 */
export function inlineAlts(text) {
  const t = String(text ?? ''), ik = keysOf(t, IKEY), keys = ik.length >= 2 ? ik : keysOf(t, DKEY);
  if (keys.length < 2) return ik.length ? null : plainAlts(t);
  const last = keys.at(-1), tail = t.slice(last.end), have = new Set(keys.map(x => x.k));
  const lead = LEADREC.exec(tail.trimStart()), from = lead ? tail.length - tail.trimStart().length + lead[0].length : 0;   // the last one's own mark is no sentence after it
  const r = irecs(tail).find(m => m.index >= from && have.has(irecKey(m)));
  const alts = keys.map((x, i) => { const raw = t.slice(x.end, i + 1 < keys.length ? keys[i + 1].at : r ? last.end + r.index : t.length).trim(), l = LEADREC.exec(raw), body = l ? raw.slice(l[0].length) : raw, cut = body.replace(MARK, '');
    return { key: x.k, text: tidy(cut), mark: x.mark || !!l || cut !== body }; });
  if (alts.some(o => !o.text)) return null;
  const marks = new Set([...alts.filter(o => o.mark).map(o => o.key), ...(r ? [irecKey(r)] : [])]);
  return { head: t.slice(0, keys[0].at).replace(/[\s:;,-]+$/, '').trim(), alts: alts.map(({ key, text: tx }) => ({ key, text: tx, ...(marks.size > 1 && marks.has(key) ? { marked: true } : {}) })), rec: marks.size === 1 ? [...marks][0] : null };
}

// a question a worker writes without letters (DIR-b-38 S3): ONE question with no " or " is yes / no, its mark after the "?" the
// recommendation; "X: Y (default) or Z?" is its two alternatives, the marked one recommended. Narrow on purpose: an open question is not
// always yes / no, so any other line (no "?", two questions, three alternatives, no mark, no colon) stays without options.
const YESNO = /^([^?]+\?)\s*(Recommended|Not recommended|I would do this)?\.?\s*$/i, TWO = /^(.+):\s+([^?]+)\?\s*$/, PMARK = /\s*\((?:default|recommended)\)/i;
// a question that asks for a thing, not for a yes ("Which cap?", "The cap: what should it be?") gets no yes / no
const WH = /^\W*(?:what|which|who|whom|whose|where|when|why|how)\b|[:,]\s*(?:what|which|who|where|when|why|how)\b[^:,]*\?$/i;
function plainAlts(text) {
  const t = text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim();
  const y = YESNO.exec(t);
  if (y && !/\sor\s/i.test(y[1]) && !WH.test(y[1])) return { head: y[1].trim(), alts: [{ key: 'yes', text: 'yes' }, { key: 'no', text: 'no' }], rec: y[2] ? (/^not/i.test(y[2]) ? 'no' : 'yes') : null };
  const m = TWO.exec(t), parts = m && !/[,;]/.test(m[2].replace(/\([^()]*\)/g, '')) ? m[2].split(/\s+or\s+/i) : [];
  if (parts.length !== 2 || parts.filter(p => PMARK.test(p)).length !== 1) return null;
  const alts = parts.map((p, i) => ({ key: 'ab'[i], text: p.replace(PMARK, '').trim() }));
  return { head: m[1].trim(), alts, rec: alts[PMARK.test(parts[0]) ? 0 : 1].key };
}

// a relative path ("notes/x/PLAN.md") names the file an absolute one ends with
const normFile = f => { const s = String(f).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''); return process.platform === 'win32' ? s.toLowerCase() : s; };
const sameFile = (a, b) => { const x = normFile(a), y = normFile(b); return x === y || x.endsWith('/' + y) || y.endsWith('/' + x); };
/** a question's data -> the file + section (+ line) it asks from: its origin, else a "file#section" source; null when it names none */
export function sourceOf(d) {
  if (d?.origin?.file && d.origin.section) return { file: d.origin.file, section: d.origin.section, line: d.origin.line ?? null };
  const s = String(d?.source ?? ''), i = s.lastIndexOf('#');
  return i > 0 && i < s.length - 1 ? { file: s.slice(0, i).trim(), section: s.slice(i + 1).trim(), line: null } : null;
}
/** the OPEN questions on lane `lane` (laneOf: a record -> the lane it names, records.mjs laneHere) that ask from the same file + section as `src` (and the same line, with { line: true }) */
export function openFromSource(items, lane, src, { line = false, laneOf = q => q.data?.lane } = {}) {
  if (!src) return [];
  return Object.values(items).filter(q => q.kind === 'question' && q.state === 'open' && laneOf(q) === lane).filter(q => {
    const o = sourceOf(q.data);
    return o && sameFile(o.file, src.file) && plain(o.section).toLowerCase() === plain(src.section).toLowerCase() && (!line || o.line === src.line);
  });
}

/** "file#section" -> { file, section }; a Windows drive letter's colon is no separator */
export function parseRef(ref) {
  const i = String(ref ?? '').lastIndexOf('#');
  if (i < 1 || i === ref.length - 1) throw new SourceError(`--from-source wants "<file>#<section>" (got ${JSON.stringify(ref)})`);
  return { file: ref.slice(0, i), section: ref.slice(i + 1).trim() };
}

/** the section's lines [start, end) and its heading line (1-based); exact heading text first, then its slug, then a prefix ("3.2") */
function sectionOf(lines, section) {
  const heads = lines.map((l, i) => { const m = HEAD.exec(l); return m ? { i, level: m[1].length, text: plain(m[2]) } : null; }).filter(Boolean);
  const want = plain(section).toLowerCase();
  const h = heads.find(x => x.text.toLowerCase() === want) ?? heads.find(x => slug(x.text) === slug(section)) ?? heads.find(x => x.text.toLowerCase().startsWith(want));
  if (!h) return null;
  const next = heads.find(x => x.i > h.i && x.level <= h.level);
  return { start: h.i + 1, end: next ? next.i : lines.length, line: h.i + 1, title: h.text };
}

/** the first top-level list in lines[start, end) - after a lead-in line naming alternatives / options when there is one */
function listOf(lines, start, end) {
  const lead = lines.slice(start, end).findIndex(l => !ITEM.test(l) && LEAD.test(l));
  const from = lead >= 0 ? start + lead + 1 : start, items = [];
  let indent = null, cur = null;
  for (let i = from; i < end; i++) {
    const l = lines[i], m = ITEM.exec(l);
    if (m && (indent === null || m[1].length <= indent)) { indent = m[1].length; cur = { text: m[2].trim(), line: i + 1 }; items.push(cur); continue; }
    if (!l.trim()) continue;
    if (cur && (m || /^\s/.test(l))) { cur.text += ' ' + l.trim(); continue; }   // a nested item or a continuation line: part of the item
    if (items.length) break;   // prose after the list ends it
    if (HEAD.test(l)) break;
  }
  return items;
}

/**
 * ref "file#section" -> { origin: { file, section, line }, options [{ key, text, cost }], recommend? { key, why, from: 'source' } }.
 * Throws SourceError when the file, the section or a list in it is missing.
 */
export function sourceQuestion(ref, { read = f => fs.readFileSync(f, 'utf8'), cwd = process.cwd() } = {}) {
  const { file, section } = parseRef(ref), abs = path.resolve(cwd, file);
  let text;
  try { text = read(abs); } catch { throw new SourceError(`--from-source: cannot read ${abs}`); }
  const lines = text.split(/\r?\n/), s = sectionOf(lines, section);
  if (!s) throw new SourceError(`--from-source: no heading "${section}" in ${abs}`);
  const items = listOf(lines, s.start, s.end);
  if (!items.length) throw new SourceError(`--from-source: section "${s.title}" of ${abs} names no alternatives (no list)`);
  const alts = keyAlts(items.map(it => it.text)), options = alts.map(o => ({ key: o.key, text: o.text, cost: '' })), rec = alts.find(o => o.rec);
  const origin = { file: abs.replace(/\\/g, '/'), section: s.title, line: s.line };
  return { origin, options, ...(rec ? { recommend: { key: rec.key, why: `the plan default (${path.basename(abs)}#${s.title})`, from: 'source' } } : {}) };
}
