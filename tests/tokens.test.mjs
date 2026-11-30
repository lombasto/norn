// code-tokens S1: the one token counter (engine/lib/tokens.mjs). Each expected count is worked out by hand from the weights.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokensOf, readTokens, classCounts, TOKEN_METHOD, TOKEN_WEIGHTS, TOKENS_V, windowsOf } from '../engine/lib/tokens.mjs';

test('one text per class, counted from the weights', () => {
  assert.equal(tokensOf('abcdefghij'), 4); // 10 letters x 0.2323 + 1 word x 0.816 = 3.139
  assert.equal(tokensOf('a b c'), 4); // 3 x 0.2323 + 3 words x 0.816 + 2 blanks x 0.0505 = 3.2459
  assert.equal(tokensOf('0123456789'), 10); // 10 x 0.9337 = 9.337
  assert.equal(tokensOf('{}()[];:,.'), 8); // 10 x 0.7712 = 7.712
  assert.equal(tokensOf('\n\n\n'), 5); // 3 x 1.6578 = 4.9734
  assert.equal(tokensOf(' '.repeat(10)), 1); // 10 x 0.0505 = 0.505
  assert.equal(tokensOf('\t\t\t\t'), 1); // a tab is a blank: 0.202
  assert.equal(tokensOf('ééé'), 3); // 3 lead bytes x 1, 3 continuation bytes x 0
});

test('a mixed text, and the empty text', () => {
  // 'let x = 42;\n': letters 4 (let, x) words 2, blanks 3, digits 2, punct 2 (= ;), newline 1
  // 0.9292 + 1.632 + 0.1515 + 1.8674 + 1.5424 + 1.6578 = 7.7803
  assert.equal(tokensOf('let x = 42;\n'), 8);
  assert.equal(tokensOf(''), 0); assert.equal(tokensOf(Buffer.alloc(0)), 0); assert.equal(tokensOf(null), 0);
});

test('CRLF: the CR is a blank, the LF a newline', () => {
  assert.equal(tokensOf('\r\n\r\n'), 4); // 2 x 1.6578 + 2 x 0.0505 = 3.4166
  assert.equal(tokensOf('ab\r\ncd'), 5); // 4 x 0.2323 + 2 words x 0.816 + 1.6578 + 0.0505 = 4.2695
});

test('a non-ASCII character counts 1, its continuation bytes and control bytes 0', () => {
  assert.equal(tokensOf('\u{1F600}'), 1); // 4 bytes: one lead, three continuation
  assert.equal(tokensOf('€'), 1); // 3 bytes
  assert.equal(tokensOf('\u0000\u0001\u007F'), 0);
});

test('a string and its Buffer count the same', () => {
  const s = 'const ü = "Grüße";\r\n// 12 tokens?\n';
  assert.equal(tokensOf(s), tokensOf(Buffer.from(s, 'utf8')));
  assert.equal(readTokens(s), readTokens(Buffer.from(s, 'utf8')));
});

test('readTokens adds the digits and a tab of each line number', () => {
  const text = Array.from({ length: 12 }, () => 'x').join('\n') + '\n'; // 12 lines; 12 letters + 12 words + 12 newlines
  const base = 12 * 0.2323 + 12 * 0.816 + 12 * 1.6578;
  assert.equal(tokensOf(text), Math.ceil(base));
  assert.equal(readTokens(text), Math.ceil(base + 15 * 0.9337 + 12 * 0.0505)); // 1-9: 9 digits, 10-12: 6; one tab a line
  assert.equal(readTokens(text.slice(0, -1)), Math.ceil(base - 1.6578 + 15 * 0.9337 + 12 * 0.0505)); // no trailing newline: one newline less, still 12 lines
  assert.equal(readTokens(''), 0);
});

test('the weights are frozen, the method and the version written down', () => {
  assert.ok(Object.isFrozen(TOKEN_WEIGHTS));
  assert.deepEqual({ ...TOKEN_WEIGHTS }, { letters: 0.2323, words: 0.816, digits: 0.9337, punct: 0.7712, newlines: 1.6578, blanks: 0.0505, other: 1 });
  assert.throws(() => { TOKEN_WEIGHTS.letters = 1; }); // a module is strict: writing a frozen key throws
  assert.match(TOKEN_METHOD, /letters.*words.*digits.*punctuation.*newlines.*blanks/); assert.match(TOKEN_METHOD, /Claude/); assert.match(TOKEN_METHOD, /2026-11-30/);
  assert.match(TOKEN_METHOD, /3 % per turn at the median, 9 % at the 90th centile/); assert.match(TOKEN_METHOD, /OpenAI/);
  assert.match(TOKENS_V, /^bc6-[0-9a-f]{8}$/);
  assert.deepEqual(windowsOf(300000), { w200k: 1.5, w1m: 0.3 });
});

test('classCounts: the one pass the counter weighs, and the command that checks it', () => {
  assert.deepEqual(classCounts('let x = 42;\n\u00e9'), { letters: 4, words: 2, digits: 2, punct: 2, newlines: 1, blanks: 3, other: 1 });
  assert.deepEqual(classCounts(''), { letters: 0, words: 0, digits: 0, punct: 0, newlines: 0, blanks: 0, other: 0 });
  assert.match(TOKEN_METHOD, /`norn tokens check`/);
});
