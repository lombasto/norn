// reads: engine/lib/codesummary.mjs, engine/lib/codecli.mjs
// code-heat S10 (PLAN-code-heat 4.2-4.7): a written summary per map area. The input holds per file its header comment with its lines,
// its exported names and the areas that import it, never a body; its hash moves with a header, an export or a file, not with a body edit.
// The model is a stub launcher here: a sentence must cite lines inside a header of the area or it is dropped, a reply with fewer than two
// checked sentences is refused, a fresh area spends nothing, a pinned text is never overwritten, an input over the token cap is cut in steps.
// S11: the tick (off by default; on: one missing or week-old stale area at a time, never a pinned one) and readAreas, the Map's cards.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { areaInput, summaryAreas, writeSummary, readSummaries, readAreas, summaryCmd, summaryFile, inputsFile, triedFile, SUMMARY } from '../engine/lib/codesummary.mjs';
import { tickSummary } from '../engine/lib/codecli.mjs';
import { POLICY_DEFAULTS } from '../engine/lib/policy.mjs';
import { areaTable } from '../engine/lib/codemapgraph.mjs';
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
const input = (files = base(), edges = EDGES, o = {}) => areaInput({ graph: G(files, edges), table: [], index: null, area: 'engine/lib', read: R(files), ...o });

// RM-a-94: the area table splits a folder; its rows are the summaries' areas
const SPLIT = areaTable(JSON.stringify({ v: 1, areas: [{ area: 'engine/lib:queue', files: ['engine/lib/q.mjs'] }, { area: 'engine/lib:runs', files: ['engine/lib/r.mjs'] }] })).rows;

test('summaryAreas lists the table\'s areas (a folder no row splits keeps its folder area; tests none); areaInput reads the table\'s areas', () => {
  const g = G(base(), EDGES);
  assert.deepEqual(summaryAreas(g, []), ['engine/bin', 'engine/dash', 'engine/lib']);
  assert.deepEqual(summaryAreas(g, SPLIT), ['engine/bin', 'engine/dash', 'engine/lib:queue', 'engine/lib:runs'], 'engine/lib is no longer an area');
  const q = input(base(), EDGES, { table: SPLIT, area: 'engine/lib:queue' });
  assert.equal(q.files, 1); assert.match(q.text, /^Area engine\/lib:queue: 1 files/);
  assert.match(q.text, /The area imports from the areas: engine\/bin\n/);
  assert.match(q.text, /== engine\/lib\/q\.mjs\n[^]*?imported by areas: engine\/dash, engine\/lib:runs\n/, 'a caller in the same folder is another area now');
  assert.match(input(base(), EDGES, { table: SPLIT, area: 'engine/lib:runs' }).text, /The area imports from the areas: engine\/lib:queue\n/);
  assert.equal(input(base(), EDGES, { table: SPLIT }).files, 0, 'the folder area holds none of its split files');
});

test('SUMMARY is frozen with the stated limits; the policy table has a summary class', () => {
  assert.deepEqual({ ...SUMMARY }, { v: 1, head_chars: 600, max_words: 120, max_exports: 12, every_days: 7, max_input_tokens: 90000 });
  assert.ok(Object.isFrozen(SUMMARY));
  assert.deepEqual(POLICY_DEFAULTS.executors.summary, { executor: 'runner', model: 'claude-sonnet-5-5', effort: 'medium' });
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
const facts = (files = base(), edges = EDGES) => ({ graph: G(files, edges), table: [], index: null, read: R(files), commit: 'c'.repeat(40) });
const write = (state, o = {}) => writeSummary({ project: PROJECT, state, repo: null, area: 'engine/lib', facts: o.facts ?? facts(), ask: o.ask, route: { executor: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' }, force: o.force, now: o.now ?? Date.parse('2026-12-03T10:00:00Z') });

test('writeSummary (3): a fresh area does not call the launcher; a stale one does; the store holds the stated shape', async () => {
  const state = mkTmp('meta-summary-'), s = stub(GOOD);
  const w = await write(state, { ask: s.ask });
  assert.equal(w.status, 'written', w.why);
  assert.equal(s.calls, 1);
  assert.match(s.prompts[0], /at most 120 words/); assert.match(s.prompts[0], new RegExp(HEAD_MARK)); assert.doesNotMatch(s.prompts[0], new RegExp(MARK + '(?!_)'));
  const st = JSON.parse(fs.readFileSync(summaryFile(state), 'utf8')), a = st.areas['engine/lib'];
  assert.equal(st.v, SUMMARY.v);
  assert.deepEqual(Object.keys(a).sort(), ['at', 'commit', 'cut', 'dropped', 'effort', 'hash', 'heads', 'model', 'pinned', 'sentences', 'text', 'tokens'].sort());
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

// code-heat S11: the tick (policy.code.summary), the inputs store it reads, the stale count per file
const NOW11 = Date.parse('2026-12-03T10:00:00Z'), HEAD11 = 'c'.repeat(12);
const listAll = state => summaryCmd(['--json'], { out: () => {}, err: () => {}, where: () => ({ state, project: PROJECT }), facts: facts(), now: NOW11 });
const ticker = state => { const t = [], spawnFn = (exe, args) => { t.push(args.slice(1)); return { pid: 7 }; };
  return { t, tick: (on, now = NOW11, head = HEAD11) => tickSummary({ file: 'p.json', root: state, policy: on ? { code: { summary: 'on' } } : {} }, state, { metaCmd: 'norn.mjs', spawnFn, now, head }) }; };
const store = (state, areas) => fs.writeFileSync(summaryFile(state), JSON.stringify({ v: SUMMARY.v, areas }));
const entry = (o = {}) => ({ hash: 'old', at: new Date(NOW11).toISOString(), commit: 'c'.repeat(40), model: 'm', effort: 'medium', cut: 600, text: 'x', sentences: [], dropped: 0, tokens: { in: 1, out: 1 }, pinned: null, heads: {}, ...o });

test('tickSummary (7): the switch off (the default) starts nothing; on: the largest missing area, not a second within 15 minutes; a pinned area never', async () => {
  assert.equal(POLICY_DEFAULTS.code.summary, 'off');
  const state = mkTmp('meta-summary-'), { t, tick } = ticker(state);
  assert.equal(await listAll(state), 0);
  const ins = JSON.parse(fs.readFileSync(inputsFile(state), 'utf8'));
  assert.deepEqual([ins.commit, Object.keys(ins.areas).sort()], ['c'.repeat(40), ['engine/bin', 'engine/dash', 'engine/lib']], 'norn code summary stores every area\'s input hash');
  assert.equal(ins.areas['engine/lib'].hash, input().hash); assert.equal(ins.areas['engine/lib'].files, 2);
  assert.deepEqual(Object.keys(ins.areas['engine/lib'].heads).sort(), ['engine/lib/q.mjs', 'engine/lib/r.mjs']);
  assert.equal(tick(false), null); assert.equal(t.length, 0, 'off: nothing');
  assert.equal(tick(true), 'code summary write engine/lib: started pid 7');
  assert.deepEqual(t[0], ['code', 'summary', 'write', 'engine/lib', '--project', 'p.json', '--state', state]);
  assert.equal(tick(true, NOW11 + 14 * 60e3), null, 'one started 14 minutes ago'); assert.equal(t.length, 1);
  store(state, { 'engine/lib': entry({ text: null, pinned: { text: 'mine', by: 'owner', at: new Date(NOW11).toISOString(), hash: 'old' } }) });
  assert.equal(tick(true, NOW11 + 16 * 60e3), 'code summary write engine/bin: started pid 7', 'pinned (and changed since): never started; the next missing one');
});

test('tickSummary (8): a stale area only when its text is every_days old, the oldest first; a refused write waits every_days; another HEAD reads the inputs again', async () => {
  const state = mkTmp('meta-summary-'), { t, tick } = ticker(state), H = a => JSON.parse(fs.readFileSync(inputsFile(state), 'utf8')).areas[a].hash, ago = d => new Date(NOW11 - d * 864e5).toISOString();
  await listAll(state);
  store(state, { 'engine/lib': entry({ at: ago(3) }), 'engine/dash': entry({ at: ago(9) }), 'engine/bin': entry({ at: ago(12), hash: H('engine/bin') }) });
  assert.equal(tick(true), 'code summary write engine/dash: started pid 7', 'engine/bin is fresh, engine/lib stale but 3 days old');
  store(state, { 'engine/lib': entry({ at: ago(3) }), 'engine/dash': entry({ at: ago(6) }), 'engine/bin': entry({ at: ago(12), hash: H('engine/bin') }) });
  assert.equal(tick(true, NOW11 + 20 * 60e3), null, 'nothing stale for 7 days, nothing missing');
  const s = stub('for: nothing checks.\n');
  const r = await writeSummary({ project: PROJECT, state: mkTmp('meta-summary-'), repo: null, area: 'engine/lib', facts: facts(), ask: s.ask, route: { executor: 'claude', model: 'm', effort: 'medium' }, now: NOW11 });
  assert.equal(r.status, 'refused');
  store(state, { 'engine/dash': entry({ at: ago(6) }), 'engine/bin': entry({ at: ago(12), hash: H('engine/bin') }) });
  fs.writeFileSync(triedFile(state), JSON.stringify({ 'engine/lib': { at: ago(1), why: r.why } }));
  assert.equal(tick(true, NOW11 + 40 * 60e3), null, 'a refused write a day ago: not tried again yet');
  assert.equal(tick(true, NOW11 + 60 * 60e3, 'd'.repeat(12)), 'code summary inputs: started pid 7', 'HEAD moved: the inputs are read again (no model)');
  assert.deepEqual(t.at(-1), ['code', 'summary', '--json', '--project', 'p.json', '--state', state]);
});

test('writeSummary (9): a refused write is kept as tried (its own file: nothing stored), so the tick waits; a written one clears it', async () => {
  const state = mkTmp('meta-summary-');
  const r = await write(state, { ask: stub('for: nothing checks.\n').ask });
  assert.equal(r.status, 'refused');
  assert.equal(fs.existsSync(summaryFile(state)), false, 'nothing stored');
  const e = JSON.parse(fs.readFileSync(triedFile(state), 'utf8'))['engine/lib'];
  assert.deepEqual([e.at, typeof e.why], ['2026-12-03T10:00:00.000Z', 'string']);
  assert.equal((await write(state, { ask: stub(GOOD).ask })).status, 'written');
  assert.equal(JSON.parse(fs.readFileSync(triedFile(state), 'utf8'))['engine/lib'], undefined, 'written: the mark goes');
});

test('readAreas (10): per area of the stored inputs its files, lines, state and text, largest first; stale counts the files whose header or exports changed', async () => {
  const state = mkTmp('meta-summary-');
  assert.equal(await readAreas(state), null, 'no inputs read yet: null');
  await listAll(state);
  assert.equal((await write(state, { ask: stub(GOOD).ask })).status, 'written');
  const ins = JSON.parse(fs.readFileSync(inputsFile(state), 'utf8'));
  let a = await readAreas(state);
  assert.deepEqual(a.map(x => x.id), ['engine/lib', 'engine/bin', 'engine/dash'], 'largest first, then the name');
  assert.deepEqual(Object.keys(a[0]).sort(), ['at', 'changed', 'commit', 'files', 'home', 'id', 'lines', 'model', 'pinned', 'sentences', 'state', 'text'].sort());
  assert.deepEqual([a[0].state, a[0].files, a[0].changed, a[0].sentences.length, a[1].state], ['fresh', 2, 0, 3, 'missing']);
  ins.areas['engine/lib'].hash = 'moved'; ins.areas['engine/lib'].heads['engine/lib/r.mjs'] = 'moved'; ins.areas['engine/lib'].heads['engine/lib/s.mjs'] = 'new';
  fs.writeFileSync(inputsFile(state), JSON.stringify(ins));
  a = await readAreas(state);
  assert.deepEqual([a[0].state, a[0].changed, a[0].sentences.length], ['stale', 2, 3], 'r.mjs changed, s.mjs is new: 2 files; the old text stays');
});

// RM-a-93 S3: one home writes, both read. The other home's copy (<state>/homes/<h>/code/summaries.json, the sync fetch) fills an area this
// home has no entry for, only at this home's input hash; this home's own entry wins; nothing is written into the copy.
const stored = (hash, text, o = {}) => ({ hash, at: '2026-12-01T10:00:00.000Z', commit: 'c'.repeat(40), model: 'm', effort: 'medium', cut: 600, text, sentences: [{ part: 'for', text, sources: [['engine/lib/q.mjs', 1, 1]] }], dropped: 0, tokens: { in: 1, out: 1 }, pinned: null, heads: {}, ...o });
function homesState() {
  const state = mkTmp('meta-summary-homes-'), put = (f, j) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(j)); };
  put(inputsFile(state), { v: 1, commit: 'c'.repeat(40), at: '2026-12-01T10:00:00.000Z', areas: { own: { hash: 'h-own', files: 4, lines: 400, heads: {} }, copied: { hash: 'h-copy', files: 3, lines: 300, heads: {} }, moved: { hash: 'h-now', files: 2, lines: 200, heads: {} }, none: { hash: 'h-none', files: 1, lines: 100, heads: {} } } });
  put(summaryFile(state), { v: 1, areas: { own: stored('h-own', 'Mine.') } });
  const copy = summaryFile(path.join(state, 'homes', 'b'));
  put(copy, { v: 1, areas: { own: stored('h-own', 'Theirs.'), copied: stored('h-copy', 'Written at b.'), moved: stored('h-old', 'Before the change.') } });
  return { state, copy, bytes: fs.readFileSync(copy, 'utf8') };
}

test('readSummaries (11): an area with no entry here reads the other home\'s fresh entry, marked written at home <h>; this home\'s own entry wins over a copy', async () => {
  const { state, copy, bytes } = homesState();
  const r = await readSummaries(state, new Map([['own', 'h-own'], ['copied', 'h-copy']]));
  assert.deepEqual([r.own.state, r.own.text, r.own.home], ['fresh', 'Mine.', null], 'own entry wins');
  assert.deepEqual([r.copied.state, r.copied.text, r.copied.home], ['fresh', 'Written at b.', 'b']);
  const a = Object.fromEntries((await readAreas(state)).map(x => [x.id, x]));
  assert.deepEqual([a.copied.state, a.copied.home, a.copied.sentences[0].text], ['fresh', 'b', 'Written at b.']);
  assert.deepEqual([a.own.home, a.own.text], [null, 'Mine.']);
  assert.equal(fs.readFileSync(copy, 'utf8'), bytes, 'nothing written into the copy');
});

test('readSummaries (12): a copy whose hash is not this input\'s is not shown; an area no home wrote is missing', async () => {
  const { state } = homesState();
  const r = await readSummaries(state, new Map([['moved', 'h-now'], ['none', 'h-none']]));
  assert.deepEqual(r.moved, { state: 'missing' }); assert.deepEqual(r.none, { state: 'missing' });
  const a = Object.fromEntries((await readAreas(state)).map(x => [x.id, x]));
  assert.deepEqual([a.moved.state, a.moved.text, a.moved.home], ['missing', null, null]);
});
