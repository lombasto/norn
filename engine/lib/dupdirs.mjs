// Gap #5: a directive that restates an ACTIVE one. Every check-in re-reads both and the digest lists both, so a restatement is
// caught when it is written (norn rec add directive, the dashboard's directive POST, the chat's norn_directive: refused unless
// --new / new: true) and an existing pair is a digest row the check-in folds (supersede the older by the newer).
// Pure: no I/O. A directive that Norn wrote (machineMade: a tap on a card or a button) is never matched, nor is one that is over (inforce.mjs).
import { ordersInForce } from './inforce.mjs';
import { NID } from './nid.mjs';

// words that carry no subject; a word of one or two letters is dropped too
const STOP = new Set(('the and for with from that this these those then than into onto over under while when what which who whom whose '
  + 'not now more most less all any each every some only also just still yet but nor are was were been being has have had does did done '
  + 'can could should would will shall may might must its their there here them they you your our out off per via about after before '
  + 'first again keep make made get got let lets use used using one two new old way ask asks wait waits owner owners norn').split(' '));
const REF_RE = new RegExp(`\\b${NID('(RM|DIR)')}(?!\\d)`, 'g');

/** the RM-n / DIR-n ids a text names, with their home letter if they have one */
export function refsOf(text) {
  const rm = new Set(), dir = new Set();
  for (const m of String(text || '').matchAll(REF_RE)) (m[1] === 'RM' ? rm : dir).add(m[0]);
  return { rm, dir };
}
// the calls of wordsOf in this process: a test pins that the Records page tokenises each record once (recordweight.mjs keeps the tokens)
export const wordsCalls = { n: 0 };
/** the normalized word set: lower case, ids out, split on anything not a letter / digit, stop words and 1-2 letter words out, a plural s off */
export function wordsOf(text) {
  wordsCalls.n++;
  const s = new Set();
  for (let w of String(text || '').replace(REF_RE, ' ').toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
    s.add(w);
  }
  return s;
}
const shared = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n; };
export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  const n = shared(a, b);
  return n / (a.size + b.size - n);
}

// Thresholds (tests/dupdirs.test.mjs pins them on the two real pairs and on unrelated directives):
// plain word overlap alone >= 0.5; the same roadmap item (RM-n) + >= 0.25; the text names the other directive (DIR-n) + >= 0.2 -
// and always at least MIN_SHARED words in common (two one-line caps, "cap 4" / "cap 2", are not a restatement by this measure).
export const JACCARD_ALONE = 0.5, JACCARD_SAME_RM = 0.25, JACCARD_CITES = 0.2, MIN_SHARED = 3;

/** a text's tokens: its word set and the RM / DIR ids it names (dupMatch's inputs, worked out once per text, not once per pair) */
export const tokensOf = text => ({ words: wordsOf(text), refs: refsOf(text) });
/** a = the newer text, b = { id, text } of the older directive -> { score, why } when a looks like a restatement of b, else null */
export const dupMatch = (aText, b) => matchOf(tokensOf(aText), tokensOf(b.text), b.id);
// the same over two texts' tokens; bId = the older directive's id (the newer naming it lowers the bar)
function matchOf({ words: wa, refs: ra }, { words: wb, refs: rb }, bId) {
  if (shared(wa, wb) < MIN_SHARED) return null;
  const score = jaccard(wa, wb);
  const sameRm = [...ra.rm].filter(x => rb.rm.has(x));
  const r = +score.toFixed(2);
  if (ra.dir.has(bId) && score >= JACCARD_CITES) return { score: r, why: `names ${bId}, word overlap ${r}` };
  if (sameRm.length && score >= JACCARD_SAME_RM) return { score: r, why: `same roadmap item ${sameRm.join(', ')}, word overlap ${r}` };
  if (score >= JACCARD_ALONE) return { score: r, why: `word overlap ${r}` };
  return null;
}

const firstLine = t => String(t || '').split('\n')[0].trim().slice(0, 200);
// Norn's own directives hold no owner words (each read where it is created): a card approval (data.card, approvalText), "Curate this file"
// (data.fixall, server /api/curate), an audit hunk accept (audit.mjs acceptText), a fixer verdict (fixer.mjs verdictText). They share
// their boilerplate: by their words the hunks of three fixer runs for three files were one order said three times.
export const APPROVAL_RE = /^(?:Enforce|Fold) \(advisory A-[0-9a-f]+/;
const MACHINE_RE = /^(?:Apply audit hunk \(advisory A-|Apply the fixer hunks of |Then close DIR-)/;
export const machineMade = ({ data: d = {} }) => !!(d.card || d.fixall) || APPROVAL_RE.test(d.text) || MACHINE_RE.test(d.text);
// the directives in force the owner (or a chat for the owner) wrote
const ownersOf = (items, now) => ordersInForce(items, now).filter(i => !machineMade(i));
const idNum = id => Number(String(id).match(/(\d+)$/)?.[1] ?? 0);

/**
 * dupOf(items, text) -> { id, line, score, why } of the directive in force `text` most likely restates, or null.
 * items = the folded records ({ id: item } or a list). The best score wins; ties go to the newest.
 */
export function dupOf(items, text, now = Date.now()) {
  let best = null;
  const t = tokensOf(text);
  for (const i of ownersOf(items, now)) {
    const m = matchOf(t, tokensOf(i.data.text), i.id);
    if (m && (!best || m.score > best.score || (m.score === best.score && idNum(i.id) > idNum(best.id)))) best = { id: i.id, line: firstLine(i.data.text), ...m };
  }
  return best;
}

/** the refusal text of every surface (CLI / dashboard / chat); `flag` = how that surface creates anyway */
export const dupMessage = (d, flag = '--new') => `looks like a duplicate of ${d.id}: ${d.line} (${d.why}); update ${d.id} instead `
  + `(a directive has no edit: create the new wording with ${flag}, then norn rec supersede ${d.id} --by <the new DIR> --why "restated"), `
  + `or pass ${flag} to create anyway`;

/**
 * The digest's pairs: every two owner directives in force where the newer looks like a restatement of the older, oldest pair first.
 * A pair the owner kept on purpose (the newer was created with --new against the older: data.distinct_from) is not listed.
 * tok(item) = the directive's tokens (tokensOf its text; recordweight.mjs passes the ones it keeps per record version). Every such
 * directive is tokenised up front, a lone one too, so a record without data (a test fold, a half-written create) has no words, never a throw.
 * -> [{ id: 'DIR-2~DIR-6', older, newer, why, line }]
 */
export function dupPairs(items, tok = i => tokensOf(i.data?.text), now = Date.now()) {
  const dirs = ownersOf(items, now).sort((a, b) => idNum(a.id) - idNum(b.id));
  const rows = [], T = new Map(dirs.map(d => [d.id, tok(d)]));
  for (let j = 1; j < dirs.length; j++) for (let i = 0; i < j; i++) {
    const older = dirs[i], newer = dirs[j];
    if ((newer.data.distinct_from || []).includes(older.id)) continue;
    const m = matchOf(T.get(newer.id), T.get(older.id), older.id);
    if (m) rows.push({ id: `${older.id}~${newer.id}`, older: older.id, newer: newer.id, why: m.why, line: firstLine(newer.data.text) });
  }
  return rows;
}
