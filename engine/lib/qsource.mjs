// INBOX-REPLIES (6a): a question built from a plan, notes or brief section carries that source (file + section + line) and EVERY
// alternative the section names, verbatim - never the default plus one. The alternatives = the first top-level list of the section
// (after an "Alternatives" / "Options" lead-in when the section has one). A key the source writes - "(a)", "Option B:", "**c**" - is
// kept; otherwise a, b, c ... in order. The one item the source marks default / recommended is the recommendation, from 'source'.
// inlineAlts reads the other form a plan writes, the alternatives inline in one item or paragraph ("(a) ...; (b) ... I would take (b)"),
// for the run-end asks (laneout.mjs); sourceOf / openFromSource find the open question that already asks from a file + section.
// Pure but for the file read (injectable). Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';

export class SourceError extends Error { constructor(m) { super(m); this.code = 2; } }

const HEAD = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const LEAD = /\b(alternatives?|options?)\b/i;
export const KEYED = [/^\(([A-Za-z0-9]{1,3})\)\s*/, /^option\s+([A-Za-z0-9]{1,3})\s*[:.)-]\s*/i, /^\*\*([A-Za-z0-9]{1,3})\*\*\s*[:.)-]?\s*/, /^([A-Za-z0-9]{1,2})\)\s+/];
const DEFAULT = /\((?:plan\s+)?default\)|\bthe default\b|\(recommended\)|\brecommended\b/i;
const plain = s => s.replace(/[*_`]/g, '').trim();
const slug = s => plain(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// an inline key: "(a)" / "(12)" (one to three letters or digits in brackets), or "a)" after a space; a set runs a, b, c ... or 1, 2, 3 ...
const IKEY = /\(([A-Za-z0-9]{1,3})\)|(?<![\w(])([A-Za-z0-9]{1,2})\)(?=\s)/g;
// the sentence after the last alternative that names the one the writer would take: "I would take (c)", "Default: (b)", "recommended: a"
const IREC = /(?:[.;,:]\s*|\s+|^)(?:I\s+would\s+(?:take|pick|choose)|I'd\s+(?:take|pick|choose)|I\s+recommend|(?:plan\s+)?default\s*[:=-]|recommended\s*[:=-]|recommendation\s*[:=-])\s*\(?([A-Za-z0-9]{1,3})\)?(?!\w)/gi;
const succ = k => (/^\d+$/.test(k) ? String(+k + 1) : k.length === 1 ? String.fromCharCode(k.charCodeAt(0) + 1) : null);
const tidy = s => s.replace(/[\s;,.]+$/, '').replace(/\s+(?:or|and)$/i, '').replace(/[\s;,.]+$/, '').trim();
/**
 * inlineAlts(text) -> { head, alts: [{ key, text }], rec: key | null } | null: the lettered or numbered set inside one line of text,
 * split at its keys (a set = two or more keys in sequence from a or 1; a bracket that is no next key - "(S1 reads it)" - is text).
 */
export function inlineAlts(text) {
  const t = String(text ?? ''), keys = [];
  for (const m of t.matchAll(IKEY)) {
    const k = (m[1] ?? m[2]).toLowerCase();
    if (keys.length ? k === succ(keys.at(-1).k) : k === 'a' || k === '1') keys.push({ k, at: m.index, end: m.index + m[0].length });
  }
  if (keys.length < 2) return null;
  const last = keys.at(-1), tail = t.slice(last.end), have = new Set(keys.map(x => x.k));
  const r = [...tail.matchAll(IREC)].find(m => have.has(m[1].toLowerCase()));
  const alts = keys.map((x, i) => ({ key: x.k, text: tidy(t.slice(x.end, i + 1 < keys.length ? keys[i + 1].at : r ? last.end + r.index : t.length)) }));
  return { head: t.slice(0, keys[0].at).replace(/[\s:;,-]+$/, '').trim(), alts, rec: r ? r[1].toLowerCase() : null };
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
/** the OPEN questions on lane `lane` that ask from the same file + section as `src` (and the same line, with { line: true }) */
export function openFromSource(items, lane, src, { line = false } = {}) {
  if (!src) return [];
  return Object.values(items).filter(q => q.kind === 'question' && q.state === 'open' && q.data?.lane === lane).filter(q => {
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
  const used = new Set();
  const options = items.map((it, n) => {
    let key = null, rest = it.text;
    for (const re of KEYED) { const m = re.exec(rest); if (m) { key = m[1].toLowerCase(); rest = rest.slice(m[0].length); break; } }
    if (!key || used.has(key)) { key = String.fromCharCode(97 + n); while (used.has(key)) key += "'"; }
    used.add(key);
    return { key, text: rest.trim(), cost: '' };
  });
  const defs = options.filter(o => DEFAULT.test(o.text));
  const origin = { file: abs.replace(/\\/g, '/'), section: s.title, line: s.line };
  return { origin, options, ...(defs.length === 1 ? { recommend: { key: defs[0].key, why: `the plan default (${path.basename(abs)}#${s.title})`, from: 'source' } } : {}) };
}
