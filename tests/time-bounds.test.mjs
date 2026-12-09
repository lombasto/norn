// t3-rows S1 (TRIAGE-P10 3): a correctness test asserts the work, not the wall clock (docs/TESTING.md T3). An assert line that bounds an
// elapsed time from above was red 12 times in four days on loaded CI runners, each green on the rerun, and each red was handled alone.
// This guard finds those time rows in every main-suite test file and holds today's rows in two lists: SPEED (the rows T3 wants gone; it
// only shrinks) and LIMIT (the rows that prove a time limit ends a wait, bound 3x that limit or more). A new time row anywhere is red.
// The detector is a few regular expressions over lines, for the usual forms; it is not a parser.
// Pure: one read of each test file.
// reads: tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS = path.dirname(fileURLToPath(import.meta.url)), SELF = path.basename(fileURLToPath(import.meta.url));
const CLOCK = String.raw`(?:performance\.now|Date\.now)\(\)`;
// a start name: bound to a bare clock read (not `ms = performance.now() - t0`, which is an elapsed time)
const START = new RegExp(String.raw`\b(\w+)\s*=\s*${CLOCK}(?!\s*[-+*/])`, 'g');
const ELAPSED = new RegExp(String.raw`${CLOCK}\s*-\s*(\w+)\b(?![.(\[])`, 'g');
// the binding right before an elapsed time on its line: `ms = Math.round(`, `{ ms: `, `ms.push(`, `s = (`
const BIND = /(?:\b(\w+)\s*(?<![=!<>])=(?![=>])|\b(\w+)\s*:|\b(\w+)\.push\()[^,;=:]*$/;
// a name bound to an elapsed name: `med = ms.map(...)...[3]`
const DERIVED = /\b(\w+)\s*(?<![=!<>])=(?![=>])\s*(\w+)\b/g;
const BOUND = String.raw`(?:\d[\d.e_]*\b|[A-Z][A-Z0-9_]*\b|[\w.]+\s*\*\s*\d+)`;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// the time rows of one file's text: [{ line, text }]
export function timeRows(src) {
  const lines = src.split('\n'), starts = new Set(), names = new Set();
  for (const l of lines) for (const m of l.matchAll(START)) starts.add(m[1]);
  const elapsed = l => [...l.matchAll(ELAPSED)].filter(m => starts.has(m[1]));
  for (const l of lines) for (const m of elapsed(l)) { const b = l.slice(0, m.index).match(BIND); if (b) names.add(b[1] ?? b[2] ?? b[3]); }
  for (const l of lines) for (const m of l.matchAll(DERIVED)) if (names.has(m[2])) names.add(m[1]);
  const ns = [...names].map(esc).join('|'), direct = String.raw`${CLOCK}\s*-\s*(?:${[...starts].map(esc).join('|') || '(?!)'})\b`;
  const read = ns ? String.raw`(?:${direct}|Math\.min\(\.\.\.(?:${ns})\)|\b(?:${ns})\b(?:\[\d+\])?)` : direct;
  const row = new RegExp(String.raw`${read}\)?\s*<=?\s*${BOUND}`);
  return lines.flatMap((text, i) => /\bassert/.test(text) && starts.size && row.test(text) ? [{ line: i + 1, text: text.trim() }] : []);
}

// the judge: found rows ({ file, line, text }) and the two lists in, the offending `file:line  text` lines out (every row of a file
// that holds more than its lists allow: which one is new is for the reader)
export function judge(found, speed, limit) {
  const by = Map.groupBy(found, r => r.file);
  return [...by].flatMap(([f, rs]) => rs.length > (speed.get(f) ?? 0) + (limit.get(f) ?? 0) ? rs.map(r => `${f}:${r.line}  ${r.text}`) : []);
}

// SPEED: today's rows that bound a speed (a route's budget, "this path did not wait", the smoke budget). Lower a line in the commit that
// takes its row out; never add one.
const SPEED = new Map([
  ['agents-speed.test.mjs', 2], ['strip-speed.test.mjs', 1], ['ledger-speed.test.mjs', 3], ['records-speed.test.mjs', 1], ['dwarves-speed.test.mjs', 1],
  ['home-speed.test.mjs', 1], ['roadmap-speed.test.mjs', 1], ['settings-speed.test.mjs', 1], ['adopt-speed.test.mjs', 2], ['usage-speed.test.mjs', 2],
  ['dashboard.test.mjs', 1], ['norn-stream.test.mjs', 2], ['runs-view.test.mjs', 1], ['dash-latency.test.mjs', 1], ['inbox-pics.test.mjs', 1],
  ['instructions-fast.test.mjs', 1], ['records.test.mjs', 1], ['remote.test.mjs', 1], ['views-guard.test.mjs', 1], ['slop-hp1.test.mjs', 1],
  ['srcview-history.test.mjs', 1], ['post-exit-lost.test.mjs', 2], ['delegate.test.mjs', 1], ['chat-warm.test.mjs', 1],
  ['smoke.test.mjs', 1],   // DEC-78: the 60 s smoke budget stays
]);
// LIMIT: rows that prove a time limit ends a wait; each with the limit it proves
const LIMIT = new Map([
  ['mail.test.mjs', 1],               // NORN_HOOK_MAX_MS 1.5 s ends the hook under a lock wait (bound 15 s)
  ['auth-vendor.test.mjs', 1],        // fetchStatusJson timeoutMs 1.5 s against a server that hangs (bound 8 s)
  ['cdp.test.mjs', 1],                // the DevTools WebSocket's 10 s open limit (bound 20 s)
  ['ci-suite.test.mjs', 2],           // --file-cap 5 s kills a hung file (bound 60 s); a held stdout ends at exit, not at the 60 s cap (bound 40 s)
  ['code-graph-build.test.mjs', 1],   // a stale tree lock is taken over, not the 30 s lock wait (bound 20 s)
  ['norn-wait.test.mjs', 1],          // capMin 0.003 min (180 ms) caps a 30 min timeout (bound 5 s)
  ['wait-helper.test.mjs', 1],        // waitFor gives up after 3 polls of 10 ms once its producer is gone (bound 5 s)
  ['supervisor.test.mjs', 2],         // boundedSync, boundedAsync kill the tree at kidTimeout (>= 1.5 s), before KID_LIFE_MS 120 s
  ['ledger-speed.test.mjs', 1],       // :108 its until helper's own 20 s wait, written as an assert
]);
const SPEED_MAX = 32;

const files = fs.readdirSync(TESTS).filter(f => f.endsWith('.test.mjs') && f !== SELF);
const found = files.flatMap(f => timeRows(fs.readFileSync(path.join(TESTS, f), 'utf8')).map(r => ({ file: f, ...r })));

test('no new time row: every file with a time row is on a list, at no more than its count', () => {
  const bad = judge(found, SPEED, LIMIT);
  assert.deepEqual(bad, [], `${bad.length} time row(s) over the lists:\n${bad.join('\n')}\nAssert the work instead (counts, calls, bytes: docs/TESTING.md T3), or, for a real speed check, ask for a heavy row; never add to SPEED. A row that proves a time limit goes on LIMIT with the limit it proves.`);
});

test('the lists only shrink: no entry names a gone file or more rows than the file holds, and SPEED holds at most 32 rows', () => {
  const n = f => found.filter(r => r.file === f).length;
  for (const f of new Set([...SPEED.keys(), ...LIMIT.keys()])) {
    assert.ok(files.includes(f), `${f} is gone: drop it from the lists`);
    assert.ok(n(f) >= (SPEED.get(f) ?? 0) + (LIMIT.get(f) ?? 0), `${f} holds ${n(f)} time row(s): lower its line`);
  }
  assert.ok([...SPEED.values()].reduce((a, b) => a + b, 0) <= SPEED_MAX, 'SPEED only shrinks: lower SPEED_MAX with the list, never raise it');
});

test('the detector sees each form, and the judge gives back a row of a file on no list', () => {
  const t0 = 'const t0 = performance.now();\n', seen = s => timeRows(s).length;
  const FOUND = {
    direct: 'const t0 = Date.now();\nassert.ok(Date.now() - t0 < 500);',
    list: 'const a = 1, t0 = performance.now();\nassert.ok(performance.now() - t0 <= 60e3);',
    name: t0 + 'const ms = Math.round(performance.now() - t0);\nassert.ok(ms <= 900, `${ms} ms`);',
    key: 'async function g() { const t = performance.now(), x = await f(); return { ...x, ms: performance.now() - t }; }\nassert.ok(a.ms < FIRST_MS);',
    pushed: 'const ms = [];\nfor (let i = 0; i < 5; i++) { const t0 = performance.now(); work(); ms.push(performance.now() - t0); }\nassert.ok(Math.min(...ms) < 100);',
    budget: 'const warm = []; for (let i = 0; i < 6; i++) { const w0 = performance.now(); warm.push(performance.now() - w0); }\nassert.ok(warm[3] <= B.p95_ms * 4);',
    derived: t0 + 'ms.push({ ms: performance.now() - t0 });\nconst med = ms.map(x => x.ms).sort()[3];\nassert.ok(med <= B.p95_ms * 2);',
    scaled: t0 + 'const s = (performance.now() - t0) / 1000;\nassert.ok(s < 60);',
  };
  const NOT = {
    lower: 'let t0 = Date.now();\nassert.ok(Date.now() - t0 >= 150, "it waited");',
    'wait throw': t0 + 'if (performance.now() - t0 > ms) throw new Error("timeout");',
    'loop deadline': t0 + 'while (performance.now() - t0 < 5000) await sleep(20);',
    'stamp against now': t0 + 'assert.ok(Date.now() - fs.statSync(f).mtimeMs < 60e3);\nassert.ok(Date.parse(x) - Date.now() < 1000);',
  };
  for (const [k, s] of Object.entries(FOUND)) assert.equal(seen(s), 1, `found: ${k}`);
  for (const [k, s] of Object.entries(NOT)) assert.equal(seen(s), 0, `not found: ${k}`);
  const rows = f => timeRows(FOUND.direct).map(r => ({ file: f, ...r }));
  assert.deepEqual(judge(rows('made-up.test.mjs'), new Map(), new Map()), ['made-up.test.mjs:2  assert.ok(Date.now() - t0 < 500);']);
  assert.deepEqual(judge(rows('listed.test.mjs'), new Map([['listed.test.mjs', 1]]), new Map()), []);
});
