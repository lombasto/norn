// The one token counter: every place Norn turns text into tokens counts here. The count is Claude's. One pass over the UTF-8
// bytes counts six classes and weighs each. The weights are a least-squares fit to Claude's own counts of the text appended
// between two API calls: 4,332 turns of this machine's runs (three projects), measured 2026-11-30 in lane code-tokens
// (the lane's SPEC-code-tokens.md sec. 2). Error per turn: 3 % at the median, 9 % at the 90th centile
// (characters / 4 was 45 % low). A non-ASCII character counts 1 (assumed: too rare in the data to fit). Text without spaces or
// newlines (minified JavaScript) is under-counted. An OpenAI model counts about a third fewer tokens for the same text.
import { createHash } from 'node:crypto';

export const TOKEN_WEIGHTS = Object.freeze({ letters: 0.2323, words: 0.816, digits: 0.9337, punct: 0.7712, newlines: 1.6578, blanks: 0.0505, other: 1 });
export const TOKENS_V = 'bc6-' + createHash('sha1').update(JSON.stringify(TOKEN_WEIGHTS)).digest('hex').slice(0, 8);
export const TOKEN_METHOD = 'tokens ~ one pass over the text\'s bytes: letters, words (runs of letters), digits, punctuation, newlines and blanks, '
  + 'each class weighted by a fit to Claude\'s own counts on this machine\'s runs (2026-11-30); off by 3 % per turn at the median, 9 % at the 90th centile; '
  + 'a non-ASCII character counts 1; an OpenAI model counts about a third fewer; every size is an estimate, shown with "~"; '
  + '`norn tokens check` measures the error again against the runs\' own counts';

// byte -> class: 1 letter, 2 digit, 3 blank (space, tab, CR), 4 newline, 5 punctuation, 6 a non-ASCII lead byte, 0 the rest (continuation, control)
const CLS = new Uint8Array(256);
for (let b = 0; b < 256; b++) CLS[b] = (b >= 65 && b <= 90) || (b >= 97 && b <= 122) ? 1 : b >= 48 && b <= 57 ? 2 : b === 32 || b === 9 || b === 13 ? 3 : b === 10 ? 4 : b >= 33 && b <= 126 ? 5 : b >= 0xc0 ? 6 : 0;
const bytesOf = x => Buffer.isBuffer(x) ? x : Buffer.from(String(x ?? ''), 'utf8');
const W = TOKEN_WEIGHTS;
/** a string or a Buffer -> the count of each class, keyed as TOKEN_WEIGHTS (code-tokens S6: the check and the refit share this one pass) */
export function classCounts(x) {
  const buf = bytesOf(x), n = [0, 0, 0, 0, 0, 0, 0];
  let words = 0, prev = 0;
  for (let i = 0; i < buf.length; i++) { const c = CLS[buf[i]]; n[c]++; if (c === 1 && prev !== 1) words++; prev = c; }
  return { letters: n[1], words, digits: n[2], punct: n[5], newlines: n[4], blanks: n[3], other: n[6] };
}
// the unrounded weighted count of a buffer
const raw = buf => { const k = classCounts(buf); return k.letters * W.letters + k.words * W.words + k.digits * W.digits + k.punct * W.punct + k.newlines * W.newlines + k.blanks * W.blanks + k.other * W.other; };
// rounded up; the 1e-9 keeps a float sum that is a whole number plus rounding noise from gaining a token (max: no -0 for an empty text)
const up = v => Math.max(0, Math.ceil(v - 1e-9));

/** a string (counted as its UTF-8 bytes) or a Buffer -> its estimated Claude tokens, rounded up; an empty text is 0 */
export const tokensOf = x => up(raw(bytesOf(x)));

/** the same text as the Read tool hands it to an agent: each line n gets the digits of n and a tab in front */
export function readTokens(x) {
  const buf = bytesOf(x);
  if (!buf.length) return 0;
  let lines = 1;
  for (let i = 0; i < buf.length; i++) if (buf[i] === 10 && i < buf.length - 1) lines++;
  let digits = 0;
  for (let d = 1, lo = 1; lo <= lines; d++, lo *= 10) digits += d * (Math.min(lines, lo * 10 - 1) - lo + 1);
  return up(raw(buf) + digits * W.digits + lines * W.blanks);
}

/** tokens as multiples of a 200,000 and a 1,000,000 token window */
export const windowsOf = tokens => ({ w200k: tokens / 200000, w1m: tokens / 1000000 });
