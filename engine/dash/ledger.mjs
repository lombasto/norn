// Ledger tab (LEDGER-UX R1): one ledger line -> one entry, and a record's text -> its structure. Parsers only: the pages render every
// text through the one prose renderer (prose.mjs). Pure; the same module runs in the browser (/ledger.mjs) and in node --test.
// Shapes: "- meta <ISO>Z[ minor]: body" (check-in / minor), "- auto <ISO>Z: body", "- <label> <ISO>Z: body" (controller session);
// any other line (headings, prose) is kind "other" and renders as markdown. The body splits at top-level "; " into clauses:
// the first is the headline, later ones are sub-lines, labelled when they start "<words>: " or with a known label word.
const ENTRY = /^- ([A-Za-z][\w.-]*) (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z)( minor)?:\s?(.*)$/;
export const LEDGER_KINDS = ['check-in', 'minor', 'auto', 'controller', 'other'];
// later clauses the check-ins write as "<word> <rest>" with no colon (rate 1.2 %/h, records none new, digest 1 empty, ...)
const LABEL_WORDS = new Set(['rate', 'records', 'digest', 'band', 'dispatched', 'live', 'next', 'usage', 'ci']);

/** Split at "; " outside (), [], {} and `code`. */
export function splitClauses(body) {
  const out = []; let depth = 0, code = false, cur = '';
  const s = String(body ?? '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '`') code = !code;
    else if (!code && '([{'.includes(c)) depth++;
    else if (!code && ')]}'.includes(c)) depth = Math.max(0, depth - 1);
    if (c === ';' && s[i + 1] === ' ' && !depth && !code) { out.push(cur.trim()); cur = ''; i++; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

function sub(clause) {
  const m = clause.match(/^([a-z][\w-]*(?: [a-z][\w-]*){0,2}):\s+(.+)$/);
  if (m) return { label: m[1], text: m[2] };
  const w = clause.match(/^([a-z]+) (.+)$/);
  if (w && LABEL_WORDS.has(w[1])) return { label: w[1], text: w[2] };
  return { label: null, text: clause };
}

/** line -> { kind, label, ts, headline, subs: [{ label, text }], raw } */
export function parseLedgerLine(line) {
  const raw = String(line ?? ''), m = raw.match(ENTRY);
  if (!m) return { kind: 'other', label: null, ts: null, headline: raw, subs: [], raw };
  const [, label, ts, minor, body] = m;
  const kind = label === 'meta' ? (minor ? 'minor' : 'check-in') : label === 'auto' ? 'auto' : 'controller';
  const [headline = '', ...rest] = splitClauses(body);
  return { kind, label, ts, headline, subs: rest.map(sub), raw };
}

/** lines (file order) -> entries (file order), blank lines dropped */
export const parseLedger = lines => (lines || []).filter(l => String(l ?? '').trim()).map(parseLedgerLine);

// ---------- Records text (RECORDS-TEXT R1): directive text / decision question, choice, why in the Ledger look ----------
// "OWNER a14 2026-10-30 ~20:15Z:" / "Owner 11-11 ~23:30Z (chat):" / "Owner 11-10 (amends DIR-93):" / "..., on the x note (..):"
const META = /^((?:OWNER|Owner)(?: [a-z]\d+)? (?:\d{4}-)?\d{2}-\d{2}(?: ~?\d{1,2}:\d{2}(?:Z| [A-Z]{2,4})?)?(?: \([^()]*\))?(?:, [^:'"]*)?):\s+/;
// a quote closes at its mark when no word character follows ("it's" stays inside)
function takeQuote(s) {
  const q = s[0];
  for (let i = 1; i < s.length; i++) if (s[i] === q && !/\w/.test(s[i + 1] ?? '')) return [s.slice(1, i), s.slice(i + 1)];
  return null;
}
// readable-text S3: top-level points "(1) .. (2) ..", "1) .. 2) .." or "(a) .. (b) .." (outside brackets and `code`), each style rising
// from 1 or a; the style whose first marker comes first wins, fewer than two markers are no points ("answered (b)" alone). Pieces as written
// (only trimmed), each item with its marker in front: the renderer draws them and a copy reads the words in their order
const STYLES = [[/^\((\d{1,2})\)\s/, k => String(k + 1)], [/^(\d{1,2})\)\s/, k => String(k + 1)], [/^\(([a-z])\)\s/, k => String.fromCharCode(97 + k)]];
const ANY_MARK = /(?:^|[\s:;,.])(?:\((?:1|a)\)|1\))\s/;   // a first point: no "(1)", "1)" or "(a)" - no points
/** text -> { pre: the text before the first marker, items: [ "(1) text" ] } (items [] when there are no points) */
export function splitPoints(text) {
  const s = String(text ?? ''), at = STYLES.map(() => []); let depth = 0, code = false;
  if (!ANY_MARK.test(s)) return { pre: s, items: [] };   // most texts hold no marker: no walk (the renderer asks for every paragraph)
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '`') { code = !code; continue; }
    if (code) continue;
    if (!depth && (c === '(' || (c >= '0' && c <= '9')) && (i === 0 || /[\s:;,.]/.test(s[i - 1]))) {
      const k = STYLES.findIndex(([re, want], k) => s.slice(i, i + 6).match(re)?.[1] === want(at[k].length));
      if (k >= 0) { at[k].push(i); i += s.slice(i).match(STYLES[k][0])[0].length - 1; continue; }
    }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
  }
  const m = at.filter(x => x.length >= 2).sort((a, b) => a[0] - b[0])[0];
  return m ? { pre: s.slice(0, m[0]).trim(), items: m.map((a, k) => s.slice(a, m[k + 1] ?? s.length).trim()) } : { pre: s, items: [] };
}
/** text -> { meta, quotes: [], head, subs: [{ label, text }], items: [ "(1) text" as written ] } */
export function parseRecordText(text) {
  let s = String(text ?? '').trim(), meta = null; const quotes = [];
  const m = s.match(META);
  if (m) {
    meta = m[1]; s = s.slice(m[0].length);
    for (let q; /^['"]/.test(s) && (q = takeQuote(s));) {
      quotes.push(q[0]); s = q[1];
      const more = s.match(/^\s*\+\s*(?=['"])/); if (!more) break; s = s.slice(more[0].length);
    }
    s = s.replace(/^[\s.]+/, '');
  }
  const { pre, items } = splitPoints(s);
  const [head = '', ...rest] = splitClauses(pre.replace(/[\s;,]+$/, ''));
  return { meta, quotes, head, subs: rest.map(sub), items };
}
/** text -> markdown for the one prose renderer (prose.mjs): the meta line in italics, each quote a block quote, the headline and its
 *  clause lines (a label in bold) as lines of one paragraph, its points as written after the last line (the renderer draws them as a list) */
export function recordMarkdown(text) {
  const p = parseRecordText(text), lines = [p.head, ...p.subs.map(x => (x.label ? `**${x.label}** ${x.text}` : x.text))].filter(Boolean);
  return [p.meta ? `*${p.meta}*` : '', ...p.quotes.map(q => `> ${q}`), [lines.join('\n'), ...p.items].filter(Boolean).join(' ')].filter(Boolean).join('\n\n');
}
