// reads: engine/lib/codesummary.mjs, engine/lib/codecli.mjs, engine/lib/policy.mjs
// code-heat S10 (PLAN-code-heat 4.2-4.7): a written summary per map area. The input holds per file its header comment with its lines,
// its exported names and the areas that import it, never a body; its hash moves with a header, an export or a file, not with a body edit.
// The model is a stub launcher here: a sentence must cite lines inside a header of the area or it is dropped, a reply with fewer than two
// checked sentences is refused, a fresh area spends nothing, a pinned text is never overwritten, an input over the token cap is cut in steps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { areaInput, writeSummary, readSummaries, summaryCmd, summaryFile, SUMMARY } from '../engine/lib/codesummary.mjs';
import { POLICY_DEFAULTS } from '../engine/lib/policy.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const MARK = 'MARKER_IN_BODY', HEAD_MARK = 'MARKER_IN_HEADER';

// a synthetic Graph (codegraph.mjs's shape) over files { path: text }, edges [from, to]; read: the files' text and their defs
const G = (files, edges) => ({ ok: true, prefix: '', stamp: { commit: 'c'.repeat(40) }, files: new Map(Object.keys(files).map(f => [f, { lang: 'javascript', excluded: null }])),
  edges: edges.map(([from, to]) => ({ from, to, kind: 'import', how: 'exact' })) });
const exportsIn = t => [...t.matchAll(/^export (?:function|const) (\w+)/gm)].map((m, i) => ({ name: m[1], line: i + 1, end_line: i + 1, kind: 'function', exported: true }));
const R = files => ({ text: f => files[f] ?? null, defs: f => (files[f] === undefined ? null : exportsIn(files[f])) });
const base = () => ({
  'engine/lib/q.mjs': `// The queue: what runs next.\n// ${HEAD_MARK}\nexport function take() {\n  // ${MARK}\n  return 1;\n}\nexport const size = 2;\n${'// filler\n'.repeat(30)}`,
  'engine/lib/r.mjs': `// The runs ledger.\n// Each run once.\nexport function runOf() { return '${MARK}'; }\n`,
  'engine/dash/p.mjs': `// The page.\nexport function page() {}\n`,
  'engine/bin/x.mjs': `// The command line.\nexport function main() {}\n`,
  'tests/q.test.mjs': `// tests the queue.\n`,
});
const EDGES = [['engine/dash/p.mjs', 'engine/lib/q.mjs'], ['tests/q.test.mjs', 'engine/lib/q.mjs'], ['engine/lib/q.mjs', 'engine/bin/x.mjs'], ['engine/lib/r.mjs', 'engine/lib/q.mjs']];
const input = (files = base(), edges = EDGES, o = {}) => areaInput({ graph: G(files, edges), index: null, area: 'engine/lib', read: R(files), ...o });

test('SUMMARY is frozen with the stated limits; the policy table has a summary class', () => {
  assert.deepEqual({ ...SUMMARY }, { v: 1, head_chars: 600, max_words: 120, max_exports: 12, every_days: 7, max_input_tokens: 90000 });
  assert.ok(Object.isFrozen(SUMMARY));
  assert.deepEqual(POLICY_DEFAULTS.executors.summary, { executor: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' });
});

test('areaInput (1): a marker in a function body is not in the input; a marker in the header is; tests are not files of the area', () => {
  const x = input();
  assert.match(x.text, new RegExp(HEAD_MARK));
  assert.doesNotMatch(x.text, new RegExp(MARK + '(?!_)'), 'no body text');
  assert.doesNotMatch(x.text, /tests\/q\.test\.mjs/, 'a test file is not a file of the area, nor a caller');
  assert.equal(x.files, 2);
  assert.match(x.text, /engine\/lib\/q\.mjs/); assert.match(x.text, /take, size/); assert.match(x.text, /engine\/dash/); assert.match(x.text, /engine\/bin/);
  assert.deepEqual(x.sources.get('engine/lib/q.mjs'), { from: 1, to: 2 });
  assert.deepEqual(x.sources.get('engine/lib/r.mjs'), { from: 1, to: 2 });
  assert.ok(x.text.indexOf('engine/lib/q.mjs') < x.text.indexOf('engine/lib/r.mjs'), 'largest first');
  assert.doesNotMatch(x.text.replace(/\d+-\d+/g, ''), /\b\d+\s*(lines|calls|uses)\b/, 'no number that moves with ordinary edits');
  assert.equal(x.hash, input().hash, 'pure: the same facts, the same hash');
  assert.equal(x.cut, 600);
});

test('areaInput (2): a body edit leaves the hash unchanged; a header, a new file or a new export changes it', () => {
  const h = input().hash, f = base();
  const body = { ...f, 'engine/lib/q.mjs': f['engine/lib/q.mjs'].replace('return 1;', 'return 1 + 2; // more body') };
  assert.equal(input(body).hash, h, 'a body edit');
  const head = { ...f, 'engine/lib/q.mjs': f['engine/lib/q.mjs'].replace('what runs next', 'what runs first') };
  assert.notEqual(input(head).hash, h, 'a header edit');
  const more = { ...f, 'engine/lib/s.mjs': '// The store.\n' };
  assert.notEqual(input(more, EDGES).hash, h, 'a new file');
  const exp = { ...f, 'engine/lib/r.mjs': f['engine/lib/r.mjs'] + 'export function newName() {}\n' };
  assert.notEqual(input(exp).hash, h, 'a new export');
  assert.notEqual(input(f, [...EDGES, ['engine/bin/x.mjs', 'engine/lib/r.mjs']]).hash, h, 'a new importing area');
});

// a stub launcher: answers `reply`, counts its calls
const stub = reply => { const s = { calls: 0, prompts: [] }; s.ask = async (route, prompt) => { s.calls++; s.prompts.push(prompt); return typeof reply === 'function' ? reply(prompt) : reply; }; return s; };
const GOOD = 'for: The area runs the queue and its ledger [engine/lib/q.mjs:1-1].\nowns: It owns the queue [engine/lib/q.mjs:1-2] and the ledger [engine/lib/r.mjs:1-2].\ncallers: The page reads the queue [engine/lib/q.mjs:1-1].\n';
const PROJECT = { policy: {}, executors: {} };
const facts = (files = base(), edges = EDGES) => ({ graph: G(files, edges), index: null, read: R(files), commit: 'c'.repeat(40) });
const write = (state, o = {}) => writeSummary({ project: PROJECT, state, repo: null, area: 'engine/lib', facts: o.facts ?? facts(), ask: o.ask, route: { executor: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' }, force: o.force, now: o.now ?? Date.parse('2026-12-03T10:00:00Z') });

test('writeSummary (3): a fresh area does not call the launcher; a stale one does; the store holds the stated shape', async () => {
  const state = mkTmp('meta-summary-'), s = stub(GOOD);
  const w = await write(state, { ask: s.ask });
  assert.equal(w.status, 'written', w.why);
  assert.equal(s.calls, 1);
  assert.match(s.prompts[0], /at most 120 words/); assert.match(s.prompts[0], new RegExp(HEAD_MARK)); assert.doesNotMatch(s.prompts[0], new RegExp(MARK + '(?!_)'));
  const st = JSON.parse(fs.readFileSync(summaryFile(state), 'utf8')), a = st.areas['engine/lib'];
  assert.equal(st.v, SUMMARY.v);
  assert.deepEqual(Object.keys(a).sort(), ['at', 'commit', 'cut', 'dropped', 'effort', 'hash', 'model', 'pinned', 'sentences', 'text', 'tokens'].sort());
  assert.deepEqual([a.hash, a.commit, a.model, a.effort, a.cut, a.dropped, a.pinned], [input().hash, 'c'.repeat(40), 'claude-sonnet-5-5', 'medium', 600, 0, null]);
  assert.equal(a.sentences.length, 3);
  assert.deepEqual(a.sentences[1].sources, [['engine/lib/q.mjs', 1, 2], ['engine/lib/r.mjs', 1, 2]]);
  assert.ok(a.tokens.in > 0 && a.tokens.out > 0);
  const again = await write(state, { ask: s.ask });
  assert.equal(again.status, 'fresh'); assert.equal(s.calls, 1, 'the same hash: no call');
  const body = base(); body['engine/lib/q.mjs'] = body['engine/lib/q.mjs'].replace('return 1;', 'return 3;');
  assert.equal((await write(state, { ask: s.ask, facts: facts(body) })).status, 'fresh', 'a body edit: still fresh');
  assert.equal(s.calls, 1);
  assert.equal((await write(state, { ask: s.ask, force: true })).status, 'written'); assert.equal(s.calls, 2, '--force rewrites');
  const head = base(); head['engine/lib/r.mjs'] = head['engine/lib/r.mjs'].replace('runs ledger', 'run ledger');
  const now = input(head);
  assert.equal((await readSummaries(state, new Map([['engine/lib', now.hash]])))['engine/lib'].state, 'stale');
  assert.equal((await readSummaries(state, new Map([['engine/lib', input().hash], ['engine/dash', 'x']])))['engine/dash'].state, 'missing');
  assert.equal((await write(state, { ask: s.ask, facts: facts(head) })).status, 'written'); assert.equal(s.calls, 3, 'stale: rewritten');
});

test('writeSummary (4): a sentence citing lines outside a header, or a file outside the area, is dropped; one checked sentence is refused, nothing stored', async () => {
  const state = mkTmp('meta-summary-'), bad = 'for: The queue runs [engine/lib/q.mjs:1-1].\nowns: It owns take [engine/lib/q.mjs:3-6].\ncallers: The page calls it [engine/dash/p.mjs:1-1].\nowns: A sentence with no source.\n';
  const r = await write(state, { ask: stub(bad).ask });
  assert.equal(r.status, 'refused'); assert.equal(r.dropped, 3); assert.match(r.why, /1 checked sentence/);
  assert.equal(fs.existsSync(summaryFile(state)), false, 'nothing stored');
  const two = await write(state, { ask: stub(bad + 'callers: The ledger is read [engine/lib/r.mjs:2-2].\n').ask });
  assert.equal(two.status, 'written');
  const a = JSON.parse(fs.readFileSync(summaryFile(state), 'utf8')).areas['engine/lib'];
  assert.equal(a.dropped, 3); assert.equal(a.sentences.length, 2);
  assert.doesNotMatch(a.text, /take|page calls|no source/);
});

test('pin (5): a pinned text survives write --force and reads pinned-stale after the input changes; unpin gives it back', async () => {
  const state = mkTmp('meta-summary-'), s = stub(GOOD), out = [], err = [];
  const cmd = argv => summaryCmd(argv, { out: x => out.push(x), err: x => err.push(x), where: () => ({ state, project: PROJECT }), facts: facts(), ask: s.ask, now: Date.parse('2026-12-03T10:00:00Z'), by: 'owner' });
  assert.equal(await cmd(['pin', 'engine/lib', '--text', 'The engine\'s library, as I see it.']), 0, err.join('\n'));
  assert.equal(await cmd(['write', 'engine/lib', '--force']), 0, err.join('\n'));
  assert.equal(s.calls, 0, 'pinned: no call');
  const st = JSON.parse(fs.readFileSync(summaryFile(state), 'utf8')).areas['engine/lib'];
  assert.deepEqual([st.pinned.text, st.pinned.by, st.pinned.hash], ['The engine\'s library, as I see it.', 'owner', input().hash]);
  assert.equal((await readSummaries(state, new Map([['engine/lib', input().hash]])))['engine/lib'].state, 'pinned');
  assert.equal((await readSummaries(state, new Map([['engine/lib', 'other']])))['engine/lib'].state, 'pinned-stale');
  assert.equal(await cmd(['unpin', 'engine/lib']), 0);
  assert.equal((await readSummaries(state, new Map([['engine/lib', input().hash]])))['engine/lib'].state, 'missing', 'unpinned, never written: missing');
  assert.equal(await cmd(['write', 'engine/lib']), 0); assert.equal(s.calls, 1);
  out.length = 0; assert.equal(await cmd(['--json']), 0);
  const j = JSON.parse(out.join('\n'));
  assert.equal(j.find(x => x.area === 'engine/lib').state, 'fresh'); assert.ok(j.some(x => x.area === 'engine/dash' && x.state === 'missing'));
  assert.ok(!j.some(x => x.area === 'tests'), 'test areas get no summary');
  out.length = 0; assert.equal(await cmd(['input', 'engine/lib']), 0);
  assert.match(out.join('\n'), new RegExp(HEAD_MARK)); assert.match(out.join('\n'), /tokens/);
});

test('areaInput (6): over the token cap the headers are cut 600, 300, 150 and cut records it; still over: written nowhere', async () => {
  const f = base(); for (let i = 0; i < 20; i++) f[`engine/lib/m${i}.mjs`] = `${Array.from({ length: 12 }, (_, k) => `// line ${k} of a long header that says a lot about module ${i}.`).join('\n')}\nexport function m${i}() {}\n`;
  const full = input(f);
  assert.equal(full.cut, 600);
  const a = input(f, EDGES, { cap: full.tokens - 1 });
  assert.equal(a.cut, 300); assert.ok(a.tokens < full.tokens);
  assert.ok(a.sources.get('engine/lib/m0.mjs').to < full.sources.get('engine/lib/m0.mjs').to, 'the cut header cites fewer lines');
  const b = input(f, EDGES, { cap: a.tokens - 1 });
  assert.equal(b.cut, 150); assert.equal(b.over, false);
  const c = input(f, EDGES, { cap: 10 });
  assert.deepEqual([c.cut, c.over], [150, true]);
  const state = mkTmp('meta-summary-'), s = stub(GOOD);
  const r = await writeSummary({ project: PROJECT, state, repo: null, area: 'engine/lib', facts: { ...facts(f), cap: a.tokens - 1 }, ask: s.ask, route: { executor: 'claude', model: 'm', effort: 'medium' } });
  assert.equal(r.status, 'written', r.why);
  assert.equal(JSON.parse(fs.readFileSync(summaryFile(state), 'utf8')).areas['engine/lib'].cut, 150);
  const o = await writeSummary({ project: PROJECT, state: mkTmp('meta-summary-'), repo: null, area: 'engine/lib', facts: { ...facts(f), cap: 10 }, ask: s.ask, route: { executor: 'claude', model: 'm', effort: 'medium' } });
  assert.equal(o.status, 'refused'); assert.match(o.why, /over the cap/); assert.equal(s.calls, 1, 'over even at 150: no call');
});
