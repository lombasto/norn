// META-UX-BUILD S3: Docs = the one reader (REPORT s.2). The list = the project's docs + every file the ONE instruction scan finds,
// grouped by who loads it, each group capped; a file is its own part; Rendered / Source with each finding beside its paragraph / line;
// a phone shows the list, a tap opens the reader with Back; old Instructions file links land here.
// Sandbox only: pure renders, the shared dash fixture (temp dirs, no real ~/.claude) and a private headless browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DOC_GROUPS, docsList, firstDoc, findingsByLine, docKey, fileLines, lineUnits, unitSource, expandAges, lightFind, litOf } from '../engine/dash/docparts.mjs';
import { mdParses } from '../engine/dash/docs.mjs';
import { sectionsOf } from '../engine/lib/instructions.mjs';
import { renderTab, loadTab, loadParts, partsKey } from '../engine/dash/ui.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const n = k => Array.from({ length: k }, (_, i) => i);
const row = (id, name, load, kind, extra = {}) => ({ id, name, load, kind, path: `C:/r/${name}`, exists: true, tokens: 100, findings: 0, harness: ['claude'], ...extra });
/** an instruction view as the scan builds it: one row of each kind, a MEMORY.md index + 45 topic files (one in no index) */
function view() {
  const rows = [row('s1', 'CLAUDE.md', 'session', 'repo', { findings: 2 }), row('s2', 'AGENTS.md', 'session', 'user', { where: 'home', harness: ['codex'] }),
    row('c1', 'CHECKIN.md', 'checkin', 'prompt'), row('h1', 'CHAT.md', 'chat', 'prompt'), row('r1', 'impl.md', 'role', 'agent', { role: 'implementer' }),
    row('o1', 'common-rules.txt', 'on-demand', 'rules'), row('m0', 'MEMORY.md', 'session', 'memory'),
    ...n(45).map(i => row(`t${i}`, `topic-${i}.md`, 'on-demand', 'memory-topic')), row('k1', 'SKILL.md', 'session', 'skill'), row('x1', 'gen.md', 'source', 'agent-source'),
    row('p1', 'PLAN.md', 'on-demand', 'repo')];
  return { rows, findings: [{ id: 'A-1', places: [{ file: 'C:/r/CLAUDE.md', line: 3 }], severity: 'medium', why: 'a never line nothing enforces' }, { id: 'A-2', places: [{ file: 'C:/r/ROADMAP.md', line: 2 }], severity: 'low', why: 'x' },
    { id: 'A-4', places: [{ file: 'C:/r/CLAUDE.md', line: 9 }, { file: 'C:/r/ROADMAP.md', line: 4 }], severity: 'low', why: 'a rule in two places' }],
    memory_map: { lines: 69, kb: 12.9, max_lines: 200, max_kb: 25, topics: n(45).map(i => ({ id: `t${i}`, name: `topic-${i}.md`, linked: i === 7 ? 0 : 1 })), orphans: [{ id: 't7' }], broken: [] } };
}
const DOCS = [{ i: 0, tab: 'Plan', path: 'C:/r/PLAN.md', exists: true }, { i: 1, tab: 'Roadmap', path: 'C:/r/ROADMAP.md', exists: true }, { i: 2, tab: 'Gone', path: 'C:/r/gone.md', exists: false }];

test('the list: project docs + every scanned file, grouped by who loads it, each group capped with its count; the Memory group carries the gauge', () => {
  const l = docsList({ v: view(), docs: DOCS });
  assert.equal(l.files, 55 + 2, 'every scanned file + the project docs the scan does not list (PLAN.md shows once)');
  assert.deepEqual(l.groups.map(g => g.id), ['session', 'on-demand', 'checkin', 'chat', 'role', 'memory', 'skills', 'source', 'project'], 'the homes first (H3), then the existing groups');
  assert.deepEqual(l.groups.map(g => g.label), DOC_GROUPS.filter(([k]) => k !== 'on-read').map(x => x[1]), 'every group but in-a-folder (no nested file here), in order');
  const g = id => l.groups.find(x => x.id === id);
  assert.deepEqual(g('session').rows.map(r => [r.key, r.findings, r.note]), [['s1', 2, 'Claude'], ['s2', 0, 'user, Codex']]);
  assert.equal(g('role').rows[0].note, 'role implementer');
  assert.equal(g('memory').n, 46); assert.equal(g('memory').rows.length, 40, 'capped (SUB_CAP)');
  assert.equal(g('memory').rows[0].key, 'm0', 'the index first'); assert.equal(g('memory').rows.find(r => r.key === 't7').linked, 0);
  assert.deepEqual(g('on-demand').rows.map(r => r.key), ['o1', 'p1'], 'a project doc the scan lists stays in its load group');
  assert.deepEqual(g('project').rows.map(r => [r.key, r.findings, r.exists]), [[docKey(1), 2, true], [docKey(2), 0, false]], 'findings count on each project doc they have a place in (ROADMAP.md: its own and a copy)');
  assert.deepEqual(l.memory, { lines: 69, kb: 12.9, max_lines: 200, max_kb: 25, topics: 45, orphans: 1, broken: 0 });
  assert.equal(docsList({ v: view(), docs: DOCS, limit: 80 }).groups.find(x => x.id === 'memory').rows.length, 46);
  assert.equal(firstDoc(l), 's1');
  const pending = docsList({ v: null, docs: DOCS });
  assert.deepEqual(pending.groups.map(x => x.id), ['project'], 'before the first scan lands: the project docs');
});

test('findings sit beside each of their lines in this file; no line here (or past the end) = about the whole file', () => {
  const F = 'C:/r/A.md', at = (...ls) => ls.map(line => ({ file: F, line }));
  const b = findingsByLine([{ id: 1, places: at(5) }, { id: 2, places: at(3) }, { id: 3, places: [{ file: F, line: null }] }, { id: 4, places: at(1) }, { id: 5, places: at(9) },
    { id: 6, places: [{ file: 'C:/r/B.md', line: 2 }, ...at(2, 4)] }], 6, 'c:\\r\\a.md');
  assert.deepEqual([...b.at.keys()].sort(), [1, 2, 3, 4, 5]); assert.deepEqual(b.whole.map(x => x.id), [3, 5]);
  assert.deepEqual([b.at.get(2), b.at.get(4)].map(xs => xs.map(x => x.id)), [[6], [6]], 'two copies in one file: the finding on both lines; the other file\'s line is not this file\'s');
  const s = findingsByLine([{ id: 7, places: [{ file: F, line: 2, end: 4 }, { file: F, line: 5, end: 9 }] }], 6, F);   // S3: what a hover or a pin lights
  assert.deepEqual([...s.at.keys()], [2, 5], 'the marker on each place\'s first line');
  assert.deepEqual([...s.lit.keys()], [2, 3, 4, 5, 6], 'every line of each place lit, cut at the file\'s end');
});

// doc-findings-view S1: a 60-line prompt file with every unit kind - frontmatter, headings, a two-line paragraph, nested items, a fence
// inside a list, ordered items (10 keeps its number), a quote, a table, a rule, a four-backtick fence holding a fence, an indented code
// block, a tilde fence, a run of blank lines
const SIXTY = ['---', 'name: fixture', 'description: every unit kind', '---', '# Rules', '', 'A paragraph of one line.', 'A second line of the same paragraph.', '',
  '- a list item', '  that wraps onto a lazy line', '  - a nested item', '    - deeper still', '- back at the top, with a fence inside:', '', '  ```sh', '  norn tests run', '  ```', '',
  '1. first', '2. second', '10. tenth', '', '> a quote', '> on two lines', '', '| a | b |', '|---|---|', '| 1 | 2 |', '| 3 | 4 |', '', '---', '', '## Code', '',
  '````md', '```js', 'inner fence', '```', '````', '', '    an indented code block', '    of two lines', '', '## Last section', '', 'Text with `code` and a [link](https://example.com).',
  '### Deeper heading', '- item', '* another item', '+ third', '', '~~~', 'tilde fence', '~~~', 'Closing paragraph.', '', '', '', 'The end.'].join('\n') + '\n';

test('line units: every line of the file in exactly one unit, in order, joined back the file; nested items keep their depth, a fence in a list, frontmatter', () => {
  const lines = fileLines(SIXTY), u = lineUnits(lines);
  assert.equal(lines.length, 60, 'a final newline opens no 61st line');
  assert.deepEqual(['', '\n', 'a', 'a\n', null].map(x => fileLines(x).length), [0, 1, 1, 1, 0], 'an empty file has no line');
  assert.deepEqual(u.flatMap(x => Array.from({ length: x.end - x.line + 1 }, (_, i) => x.line + i)), Array.from({ length: 60 }, (_, i) => i + 1), 'each line once, in order');
  assert.equal(u.map(x => lines.slice(x.line - 1, x.end).join('\n')).join('\n') + '\n', SIXTY, 'the units put back together are the file');
  const at = n => u.find(x => x.line === n);
  assert.deepEqual([at(1).kind, at(2).kind, at(2).lang, at(4).kind], ['mark', 'code', 'yaml', 'mark'], 'frontmatter: a fenced block, each marker line its own row');
  assert.deepEqual([at(7).kind, at(7).end], ['para', 8]);
  assert.deepEqual([10, 12, 13, 14].map(n => [at(n).kind, at(n).depth]), [['item', 0], ['item', 1], ['item', 2], ['item', 0]]);
  assert.equal(at(10).end, 11, 'a lazy line stays with its item');
  assert.deepEqual([16, 17, 18].map(n => [at(n).kind, at(n).depth]), [['mark', 1], ['code', 1], ['mark', 1]], 'a fence inside a list: its depth, its two marker rows');
  assert.equal(unitSource(at(17), lines), '```sh\nnorn tests run\n```');
  assert.equal(unitSource(at(13), lines), '- deeper still', 'a nested item alone loses its indent (4 spaces would be a code block)');
  assert.deepEqual([at(27).kind, at(27).end], ['table', 30], 'the separator line is in the table');
  assert.deepEqual([at(32).kind, at(36).kind, at(37).kind, at(37).end, at(40).kind, at(42).kind], ['rule', 'mark', 'code', 39, 'mark', 'code']);
  assert.equal(unitSource(at(37), lines), '````md\n```js\ninner fence\n```\n````', 'the body fence outruns the fence inside');
  assert.deepEqual([at(57).kind, at(57).end], ['blank', 59]);
  // the lib's sections and the browser's units agree: every section after the preamble starts on a heading unit
  for (const s of sectionsOf(SIXTY).filter(x => x.depth)) assert.equal(at(s.line)?.kind, 'heading', `section at ${s.line}`);
});

const SIXTY_DOC = { key: 'x60', name: 'SIXTY.md', path: 'C:/r/SIXTY.md', load: 'session', lines: 60, text: SIXTY, sections: sectionsOf(SIXTY),
  ages: [[2, 7], [70, 1], [null, 52]], findings: [{ id: 'A-1', places: [{ file: 'C:/r/SIXTY.md', line: 13 }], severity: 'medium', surface: 'deep', why: 'a finding on a nested item' }] };
const numbersIn = (html, re) => { const c = new Map(); for (const m of html.matchAll(re)) c.set(+m[1], (c.get(+m[1]) || 0) + 1); return c; };

test('the reader numbers every line once in both modes; bands alternate at headings; each number carries its own line\'s age; one parse per render', () => {
  const base = { project: 'kestrel', groups: [], files: 1, pending: false, file: 'x60', picked: true, doc: SIXTY_DOC, parts_loading: false };
  const p0 = mdParses.n, md = renderTab('docs', base, {});
  assert.equal(mdParses.n - p0, 1, 'one Markdown parse for the whole file');
  const p1 = mdParses.n; assert.equal(renderTab('docs', base, {}), md); assert.equal(mdParses.n - p1, 0, 'a repaint of the same text parses nothing');
  for (const [html, re, mode] of [[md, /id="docl-(\d+)"/g, 'Rendered'], [renderTab('docs', { ...base, src: true }, {}), /<tr id="docl-(\d+)"/g, 'Source']]) {
    const c = numbersIn(html, re);
    assert.deepEqual([...c.keys()].sort((a, b) => a - b), Array.from({ length: 60 }, (_, i) => i + 1), `${mode}: 60 numbers`);
    assert.ok([...c.values()].every(k => k === 1), `${mode}: each once`);
  }
  const gut = n => md.match(new RegExp(`<div class="dgut([^"]*)">(?:(?!</div><div class="dtext">).)*id="docl-${n}"`))?.[1];
  assert.deepEqual([1, 5, 33, 34, 45, 48, 60].map(gut), [' band0', ' band1', ' band1', ' band0', ' band1', ' band0', ' band0'], 'a section\'s cells share a band; it alternates at each heading');
  assert.match(md, /<span class="dln gage-new dhead" id="docl-5" title="line 5 · 2 d old">5<\/span>/, 'a heading\'s number is bold');
  assert.match(md, /<span class="dln gage-new" id="docl-7" title="line 7 · 2 d old">7<\/span><\/span><span class="dl"><span class="dln gage-old" id="docl-8" title="line 8 · 70 d old">8<\/span>/, 'two lines of one paragraph: two numbers, each its own age');
  assert.match(md, /<div class="dunit k-item dd2" data-f="A-1"><div class="dgut band1"><span class="dl" data-f="A-1"><details class="dmark" data-pop="13"><summary class="chip warn" aria-label="1 finding on line 13">/, 'a nested item: its depth, its finding beside its number');
  assert.match(md, /<div class="dunit k-item"><div class="dgut band1"><span class="dl"><span class="dln gage-unk" id="docl-22"[^]*?<ol start="10">/, 'an ordered item keeps its own number');
  assert.match(md, /<div class="dunit k-mark dd1"><div class="dgut band1">(?:(?!dtext).)*<\/div><div class="dtext"><code class="dfence">```sh<\/code>/, 'a fence\'s marker line is a row');
  assert.match(md, /<div class="dunit k-code"><div class="dgut band0">(?:<span class="dl"><span [^>]*>\d+<\/span><\/span>){3}<\/div><div class="dtext"><pre class="code"><code class="hljs language-md">/, 'a code body: one number per line');
  assert.doesNotMatch(md, /<h1 id="name/, 'frontmatter is not a heading');
  assert.match(renderTab('docs', { ...base, src: true }, {}), /<tr id="docl-5" class=""><td class="ln mute band1"><span class="dln gage-new dhead" title="line 5 · 2 d old">5<\/span><\/td>/, 'Source: the same gutter cell');
  assert.equal(expandAges(SIXTY_DOC.ages).length, 60);
});

const FILE = { key: 's1', name: 'CLAUDE.md', path: 'C:/r/CLAUDE.md', load: 'session', tokens: 1234, loads_day: 12, lines: 7, text: '# Rules\n\nNever push to main.\n\nRun the tests.\n\nEnd.',
  ages: [[2, 2], [70, 1], [null, 4]], sections: [{ line: 1, end: 7, depth: 1 }],
  paras: [{ anchor: 'p1', line: 1, end: 1, age_days: 2, changed: '2026-11-12T00:00:00Z' }, { anchor: 'p3', line: 3, end: 3, age_days: 70, stale: true, changed: '2026-09-01T00:00:00Z' }, { anchor: 'p5', line: 5, end: 5 }, { anchor: 'p7', line: 7, end: 7 }],
  findings: [{ id: 'A-1', check: 14, places: [{ file: 'C:/r/CLAUDE.md', line: 3 }], severity: 'medium', surface: 'emphasis density', why: 'a never line nothing enforces', fix: { action: 'bind it with a hook', kind: 'call', ways: ['Bind it with a hook or gate', 'Accept it as prose'] } },
    { id: 'A-3', check: 15, places: [{ file: 'C:/r/CLAUDE.md', line: 3 }], severity: 'low', surface: 'dated-model phrases', why: 'names a dated model', fix: { action: 'drop the date', kind: 'drafts' } },
    { id: 'A-9', check: 16, places: [{ file: 'C:/r/CLAUDE.md', line: null }], severity: 'low', surface: 'history in an always-loaded file', why: 'history in an always-loaded file', fix: { action: 'move it', kind: 'drafts', tier: 'flag' } }] };

test('the Docs page: the grouped list beside the reader; line numbers in the gutter, a line\'s findings one gutter marker whose popover names each rule and sends it to the fixer', () => {
  const l = docsList({ v: view(), docs: DOCS });
  const base = { project: 'kestrel', ...l, pending: false, sig: 's', limit: 40, file: 's1', picked: false, doc: FILE, parts_loading: false };
  const html = renderTab('docs', base, { project: 'kestrel' });
  for (const id of ['docs-list', 'docs-reader', 'docs-g-session', 'docs-g-memory', 'docs-memory', 'doc-head', 'docs-mode', 'doc-body', 'doc-toc', 'doc-file-findings', 'docf-s1']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(!/lists no docs/.test(html));
  assert.match(html, /57 files/);
  assert.match(html, /id="docf-s1"[^>]*data-docfile="s1" aria-current="true"/);
  assert.match(html, /docs-g-memory[^]*showing 40 of 46[^]*data-act="sub-more"/);
  assert.match(html, /<div class="dgut band0"><span class="dl" data-f="A-1 A-3"><details class="dmark" data-pop="3"><summary class="chip warn" aria-label="2 findings on line 3">2<\/summary><div class="dpop"[^>]*>[^]*<b>emphasis density<\/b><\/button> <span class="small mute">check 14<\/span>\s*<div class="dplaces small"><button class="lnk dplace" data-act="doc-place" data-pin="A-1" data-line="3"[^>]*>L3<\/button><\/div>[^]*a never line nothing enforces[^]*Fix:<\/span> <span class="prose pinline">bind it with a hook[^]*<\/details><span class="dln gage-old" id="docl-3" title="line 3 · 70 d old">3<\/span><\/span><\/div>/, 'the gutter: one marker for the line, then its number (coloured by its own age)');
  assert.match(html, /id="docl-3"[^>]*>3<\/span><\/span><\/div><div class="dtext"><p>Never push to main\.<\/p>\s*<\/div><\/div>/, 'the text itself carries no line number and no finding');
  assert.doesNotMatch(html, /<aside class="docfind">|class="small mute">L\d/, 'nothing inline any more');
  assert.match(html, /data-act="doc-fix" data-id="A-1" data-way="Bind it with a hook or gate"[^]*data-act="doc-fix" data-id="A-1" data-way="Accept it as prose"/, 'your call: one button per way');
  assert.match(html, /data-act="doc-fix" data-id="A-3"[^>]*>Send to the fixer</, 'a drafts finding: one button');
  assert.doesNotMatch(html, /data-act="doc-fix" data-id="A-9"/, 'a finding outside the project (tier flag) has no button');
  assert.match(html, /id="ins-strip"[^]*loaded whole by every session: ~12 loads a day/, 'bug 4: an always-loaded file is read on every load');
  assert.doesNotMatch(html, /read 0x/);
  assert.match(html, /id="doc-file-findings"[^]*history in an always-loaded file/, 'a finding with no line: about the whole file');
  assert.match(html, /data-act="doc-view" data-view="md" aria-pressed="true"/);
  assert.match(html, /data-act="doc-back"/);
  assert.match(html, /<h1 id="rules">Rules<\/h1>/);
  const src = renderTab('docs', { ...base, src: true }, { project: 'kestrel' });
  assert.match(src, /id="doc-src"/); assert.match(src, /id="docl-3" class="" data-f="A-1 A-3"><td class="ln mute band0"><details class="dmark" data-pop="3">[^]*<\/details><span class="dln gage-old" title="line 3 · 70 d old">3<\/span><\/td><td class="lt"><code>Never push to main\.<\/code><\/td><\/tr>/, 'Source: the marker beside the line number, no third column');
  assert.match(src, /data-view="src" aria-pressed="true"/);
  assert.match(renderTab('docs', { ...base, doc: null, parts_loading: true }, {}), /id="docs-loading"/);
  assert.match(renderTab('docs', { ...base, picked: true }, {}), /class="docsplit picked"/, 'a picked file: the phone shows the reader');
  assert.match(renderTab('docs', { ...base, file: null, doc: null }, {}), /id="docs-none"/, 'a phone with no pick: the list only, no file fetched');
  assert.match(renderTab('docs', { ...base, line: 3 }, {}), /<div class="dunit k-para focus" data-focus="1" data-f="A-1 A-3"><div class="dgut band0"><span class="dl" data-f="A-1 A-3"><details[^]*?id="docl-3"/, 'a link with a line lands on its row');
  assert.match(html, /id="ins-strip"[^]*href="#docl-3"/, 'the strip links a paragraph to its first line');
});

// doc-findings-view S2: a finding is shown on every file it has a place in, naming its other places
test('the reader shows a finding on a copy\'s file too, with its lines there and its other places', () => {
  const copy = { id: 'A-7', check: '5.0-5', places: [{ file: 'C:/r/RULES.md', line: 7, note: 'home' }, { file: 'C:/r/CLAUDE.md', line: 5, note: 'copy' }, { file: 'C:/r/CLAUDE.md', line: 7, note: 'copy' }],
    severity: 'medium', surface: 'rule', why: 'the same rule in 3 places', fix: { action: 'keep it in RULES.md', kind: 'drafts' } };
  const l = docsList({ v: view(), docs: DOCS });
  const html = renderTab('docs', { project: 'kestrel', ...l, pending: false, sig: 's', limit: 40, file: 's1', picked: false, doc: { ...FILE, findings: [copy] }, parts_loading: false }, { project: 'kestrel' });
  for (const n of [5, 7]) assert.match(html, new RegExp(`aria-label="1 finding on line ${n}"`), `the copy on line ${n} has its marker`);
  assert.match(html, /<b>rule<\/b><\/button>[^]*?<div class="dplaces small">[^]*?>RULES\.md:7<\/button> [^]*?>L5<\/button> [^]*?>L7<\/button><\/div>/, 'every place a chip, in its order: the home, then its lines here');
  assert.doesNotMatch(html, /aria-label="1 finding on line 3"/, 'RULES.md:7 is not this file\'s line 7 or any other');
});

// doc-findings-view S3: the owner's case (A-09a274ed5e: CLAUDE.md:19 | RULES.md:7 | DIR-43) on the 7-line FILE - its copy here spans
// lines 5-6, its home is another file, its ledger home a record
const OWN = { id: 'A-7', check: '5.0-5', places: [{ file: 'C:/r/CLAUDE.md', line: 5, end: 6, note: 'copy' }, { file: 'C:/r/docs/RULES.md', line: 7, note: 'home' }, { record: 'DIR-43' }],
  severity: 'medium', surface: 'same rule in 3 places', why: 'one rule in CLAUDE.md, RULES.md and a directive', fix: { action: 'keep it in RULES.md', kind: 'drafts' } };
const pinned = (ctx = {}, d = {}, extra = []) => renderTab('docs', { project: 'kestrel', groups: [], files: 1, pending: false, sig: 's', limit: 40, file: 's1', picked: true,
  doc: { ...FILE, findings: [...FILE.findings, OWN, ...extra] }, parts_loading: false, ...d }, { project: 'kestrel', ...ctx });
/** each gutter line of the Rendered reader -> its classes ('' or ' pin pin-<colour>') */
const dlPins = html => new Map([...html.matchAll(/<span class="dl([^"]*)"(?: data-f="[^"]*")?>(?:<details[^]*?<\/details>)?<span class="dln[^"]*" id="docl-(\d+)"/g)].map(m => [Number(m[2]), m[1]]));

test('a pinned finding (&find=) lights exactly its lines, a marker on every place, a bar that names it "place 1 of 3" and walks its places', () => {
  const html = pinned({ find: 'A-7' });
  const pins = dlPins(html);
  assert.equal(pins.size, 7, 'every line drawn');
  assert.deepEqual([...pins].filter(([, c]) => c).map(([n, c]) => [n, c]), [[5, ' pin pin-warn'], [6, ' pin pin-warn']], 'its lines 5-6 lit in its colour (medium: --warn-bg), no other line');
  assert.equal((html.match(/<div class="dunit[^"]* pin pin-warn"/g) || []).length, 2, 'the rows of lines 5 and 6 lit too');
  assert.match(html, /<div class="dunit k-para pin pin-warn" data-f="A-7"><div class="dgut band0"><span class="dl pin pin-warn" data-f="A-7"><details class="dmark" data-pop="5">/, 'the copy\'s first line carries the marker');
  assert.match(html, /aria-label="1 finding on line 5"/); assert.doesNotMatch(html, /aria-label="1 finding on line 7"/, 'RULES.md:7 is not this file\'s line 7');
  const bar = html.match(/<div class="dpinbar pin-warn" id="doc-pinbar" role="status">[^]*?<\/div>/)?.[0] ?? '';
  assert.match(bar, /<b class="dpname">same rule in 3 places<\/b> <span class="small">place 1 of 3<\/span> <span class="small mute">L5<\/span>/, 'the bar: its name, the place it is at');
  assert.match(bar, /<a class="rid r-dir dstep" href="#" data-rid="DIR-43"[^>]*>‹ previous<\/a>/, 'previous (wrapping): the record place opens the record');
  assert.match(bar, /<button class="lnk dstep" data-go="docs" data-goins="path:C:\/r\/docs\/RULES\.md" data-goline="7" data-gofinding="A-7"[^>]*>next ›<\/button>/, 'next: the other file opens at its line with the same pin');
  assert.match(bar, /data-act="doc-unpin"/, 'close');
  const side = html.match(/id="doc-finds"[^]*?<nav/)?.[0] ?? '';
  assert.match(side, /<div class="insfind dfind pinned" data-find="A-7" data-lit="warn"><button class="lnk dpin" data-act="doc-pin" data-pin="A-7" aria-pressed="true"/, 'the side list: the pinned finding marked, its name the pin');
  assert.match(side, /data-act="doc-place" data-pin="A-7" data-line="5"[^>]*>L5<\/button> <button class="lnk dplace" data-go="docs" data-goins="path:C:\/r\/docs\/RULES\.md" data-goline="7" data-gofinding="A-7"[^>]*>RULES\.md:7<\/button> <a class="rid r-dir dplace" href="#" data-rid="DIR-43"/, 'every place a chip: a line here, another file with the pin, the record');
  assert.doesNotMatch(side, /data-find="A-9"/, 'a whole-file finding stays in its own card above the text');
  const src = pinned({ find: 'A-7' }, { src: true });
  assert.match(src, /<tr id="docl-5" class="pin pin-warn" data-f="A-7">/); assert.match(src, /<tr id="docl-6" class="pin pin-warn" data-f="A-7">/); assert.match(src, /<tr id="docl-7" class="">/, 'Source: the same lines lit');
  assert.match(src, /id="doc-pinbar"/); assert.match(src, /id="doc-finds"/, 'Source keeps the findings beside it');
  const none = pinned();
  assert.doesNotMatch(none, /pin pin-|id="doc-pinbar"/, 'no pin: nothing lit, no bar');
  assert.match(none, /<div class="insfind dfind" data-find="A-7" data-lit="warn">/, 'hover hooks: the finding carries its id and colour');
  assert.doesNotMatch(pinned({ find: 'A-nope' }), /pin pin-|id="doc-pinbar"/, 'a pin of a finding not on this file draws nothing');
});

test('the bar counts from the URL\'s line; a step in this file scrolls there; an open popover and the pin survive a repaint that renders nothing again', () => {
  const two = { id: 'A-8', places: [{ file: 'C:/r/CLAUDE.md', line: 3 }, { file: 'C:/r/CLAUDE.md', line: 7 }, { file: 'C:/r/AGENTS.md', line: 2 }], severity: 'high', surface: 'twin rule', why: 'w' };
  const html = pinned({ find: 'A-8' }, { line: 7 }, [two]);
  assert.match(html, /<div class="dpinbar pin-bad" id="doc-pinbar"[^]*?place 2 of 3<\/span> <span class="small mute">L7<\/span>/, 'at line 7: place 2 of 3, in the high colour');
  assert.match(html, /<button class="lnk dstep" data-act="doc-place" data-pin="A-8" data-line="3"[^>]*>‹ previous<\/button>/, 'previous: line 3 of this file (scroll)');
  assert.match(html, /data-goins="path:C:\/r\/AGENTS\.md" data-goline="2" data-gofinding="A-8"[^>]*>next ›/);
  assert.deepEqual([...dlPins(html)].filter(([, c]) => c).map(([n]) => n), [3, 7]);
  const p0 = mdParses.n, a = pinned({ find: 'A-7', pop: 5 }), b = pinned({ find: 'A-7', pop: 5 });
  assert.equal(a, b, 'the same page drawn twice'); assert.ok(mdParses.n - p0 <= 1, 'the second render parses nothing');
  assert.match(b, /<details class="dmark" data-pop="5" open>/, 'the open popover is drawn open again');
  assert.doesNotMatch(b, /data-pop="3" open/, 'only that one');
  assert.match(b, /id="doc-pinbar"/);
});

// S4: Contents = the section table; the head line = tokens, loads per day, tokens per day
const SECT = { ...FILE, text: 'Intro.\n# Rules\n\nNever push to main.\n\n## State\n\nRun the tests.', lines: 8, ages: [[5, 8]],
  sections: [{ line: 1, end: 1, depth: 0 }, { line: 2, end: 5, depth: 1 }, { line: 6, end: 8, depth: 2 }], loads_day: 3.71, tokens_day: 4578, record: { loaded: 26, runs: 30, days: 7 },
  measures: { days: 9, covered_days: 9, transcripts: 12, git: true, sections: [[1, 10, 40, null], [2, 300, 3, 0], [6, 690, 5, 1]] } };
test('S4: Contents is the section table - tokens, share, age, findings and the cold mark per section; "not measurable" with no path; the head line\'s loads', () => {
  for (const src of [false, true]) {
    const html = renderTab('docs', { project: 'kestrel', groups: [], files: 1, pending: false, sig: 's', limit: 40, file: 's1', picked: true, doc: SECT, src, parts_loading: false }, { project: 'kestrel' });
    const toc = html.match(/<nav class="dtoc" id="doc-toc"[^]*?<\/nav>/)?.[0] ?? '';
    const lis = [...toc.matchAll(/<li class="dsec">([^]*?)<\/li>/g)].map(m => m[1]);
    assert.equal(lis.length, 3, `one row per section (${src ? 'Source' : 'Rendered'})`);
    assert.match(lis[0], /href="#docl-1">before the first heading<\/a><span class="dsecm small mute">~10 · 1% · 40 d <span class="dsecnm"[^>]*>not measurable<\/span>/);
    assert.match(lis[1], /class="toc1" href="#docl-2">Rules<\/a><span class="dsecm small mute">~300 · 30% · 3 d · <b>2 findings<\/b><\/span>/, 'A-1 and A-3 (line 3) are in Rules; warm: no mark');
    assert.match(lis[2], /class="toc2" href="#docl-6">State<\/a>[^]*~690 · 69% · 5 d <span title="no commit on main and no run read or edited a path it names in 9 days \(the transcripts cover 9\)"><span class="chip warn">cold<\/span>/);
    assert.match(toc, /cold: no commit on main and no run read or edited a path it names in 9 days/, 'the window, said once');
    assert.match(html, /id="doc-loads" title="measured: loaded by 26 of 30 runs in 7 days \(the load record\)">3\.71 loads a day · ~4\.6k tokens a day<\/span>/);
  }
  const est = renderTab('docs', { project: 'kestrel', groups: [], files: 1, pending: false, sig: 's', limit: 40, file: 's1', picked: true, doc: { ...SECT, record: undefined, measures: undefined }, parts_loading: false }, { project: 'kestrel' });
  assert.match(est, /title="estimated: its load class x the sessions of the last 7 days">3\.71 loads a day · ~4\.6k tokens a day \(est\.\)/);
  assert.match(est, /href="#docl-2">Rules<\/a><span class="dsecm small mute"><b>2 findings<\/b><\/span>/, 'not measured yet: the title and the findings only');
});
test('who loads the open file: its chip and its strip say full or minor check-ins, the CLI, the memory that is on', () => {
  const page = x => renderTab('docs', { project: 'kestrel', groups: [], files: 1, pending: false, sig: 's', limit: 40, file: 's1', picked: true, doc: { ...FILE, loads_day: 5, ...x }, parts_loading: false }, { project: 'kestrel' });
  for (const [load, spec, who] of [['checkin', { tick: 'major' }, 'every full check-in'], ['checkin', { tick: 'minor' }, 'every minor check-in'], ['session', { families: ['codex'] }, 'every Codex session'], ['session', { families: ['claude'], memory: true }, 'every Claude session with memory on']]) {
    const html = page({ load, loads: [{ class: load, ...spec }] });
    assert.match(html, new RegExp(`id="doc-head"[^]*?<span class="chip[^"]*">${who}</span>`)); assert.match(html, new RegExp(`id="ins-strip"[^]*loaded whole by ${who}: ~5 loads a day`));
  }
});
test('a file a run gets in its folder: the strip, the class chip and the head line say who loads it and how often; one nothing counts is "not measured", never 0', () => {
  const nest = { ...FILE, paras: FILE.paras.map(x => ({ ...x, tokens: 10 })), load: 'on-read', folder: 'web', class_from: 'measured', loads_day: 18.29, tokens_day: 22570, record: { loaded: 128, runs: 554, days: 7 } };
  const page = doc => renderTab('docs', { project: 'kestrel', groups: [], files: 1, pending: false, sig: 's', limit: 40, file: 's1', picked: true, doc, parts_loading: false }, { project: 'kestrel' });
  const html = page(nest);
  assert.match(html, /id="ins-strip"[^]*title="L1-1 [^"]*loaded by every run that reads in web\/ \(~18\.29 loads a day\)[^]*loaded whole by every run that reads in web\/: ~18\.29 loads a day/);
  assert.match(html, /id="doc-class" title="128 of 554 runs got it in 7 days \(the load record\)"><span class="chip[^"]*">in a folder<\/span>/);
  assert.match(html, /id="doc-loads" title="measured: loaded by 128 of 554 runs in 7 days \(the load record\)">18\.29 loads a day · ~22\.6k tokens a day<\/span>/);
  const codex = page({ ...nest, name: 'AGENTS.md', class_from: undefined, record: undefined, loads_day: null, tokens_day: null });
  assert.match(codex, /loaded whole by every run that reads in web\/: loads a day not measured/); assert.match(codex, /id="doc-loads">loads a day not measured<\/span>/);
  const rule = page({ ...nest, folder: undefined, loads: [{ class: 'on-read', families: ['claude'], paths: ['web/**/*.js'] }] });
  assert.match(rule, /loaded whole by every Claude run that reads in web\/\*\*\/\*\.js: /, 'a .claude/rules file: the paths it names');
  // the page draws the scan kept on disk until the next one lands: one from before the row had its record (24 December) broke the page of that file
  const kept = page({ ...nest, record: undefined, turn1: { loaded: 0, runs: 536, days: 7 } });
  assert.match(kept, /id="doc-head"[^]*?<span class="chip[^"]*">in a folder<\/span>/); assert.doesNotMatch(kept, /id="doc-class"/, 'no share is told');
  assert.doesNotMatch(html + codex + rule + kept, /undefined|[^.\d]0 loads/);
});

// S5 (PLAN 4 "Curation", Q3 A): "Curate this file" in the reader's head - a scan file or a project doc; the owner's home files and
// Norn's prompts are offered too and say so (the tap carries tap); a code file or a path-only file is not offered
test('S5: "Curate this file" in the head; Norn\'s prompts and home files say so and carry their own tap; no button on a code file', () => {
  const head = doc => (renderTab('docs', { project: 'kestrel', groups: [], files: 1, pending: false, sig: 's', limit: 40, file: doc.key, picked: true, doc, parts_loading: false }, { project: 'kestrel' })
    .match(/<div class="dochd" id="doc-head">[^]*?<\/div>/)?.[0] ?? '');
  const own = head({ ...SECT, id: 's1' });
  assert.match(own, /<button class="ghost" id="doc-curate" data-act="doc-curate" data-file="s1" title="a read-only fixer run drafts this file[^"]*whole change by your rulings; you apply or discard its one card in Slop">Curate this file<\/button><\/div>$/);
  assert.match(head({ ...SECT, key: 'doc-0' }), /data-act="doc-curate" data-file="doc-0"/, 'a project doc');
  assert.deepEqual([1, 2, 1200].map(lines => head({ ...SECT, lines }).match(/[\d,]+ lines?\b/)?.[0]), ['1 line', '2 lines', '1,200 lines']);
  for (const [flag, says] of [['norn_file', "one of Norn's prompts"], ['machine_only', 'your own home file'], ['generated', 'a role file Norn generates']]) {
    const h = head({ ...SECT, id: 's1', [flag]: true });
    assert.match(h, /data-act="doc-curate" data-file="s1" data-tap="1"/, `${flag}: the tap is his own`);
    assert.match(h, new RegExp(`Curate this file <span class="small mute">\\(${says.replace("'", "(?:'|&#39;)")}\\)</span>`), `${flag}: says ${says}`);
  }
  assert.doesNotMatch(head({ ...SECT, id: 's1', path: 'C:/r/x.json', text: '{}' }), /doc-curate/, 'a JSON file: no curation');
  assert.doesNotMatch(head({ ...SECT, key: 'path:C:/w/x.md' }), /doc-curate/, 'a file outside the scan and the docs list');
});

test('lightFind: a hover lights every element carrying the finding, in its colour; the next hover or none puts them out', () => {
  const el = f => { const cls = new Set(); return { cls, dataset: f ? { f } : {}, classList: { add: (...c) => c.forEach(x => cls.add(x)), remove: (...c) => c.forEach(x => cls.delete(x)) } }; };
  const els = [el('A-1 A-7'), el('A-7'), el('A-1'), el('A-77'), el(null)], seen = () => els.map(e => [...e.cls].sort().join(' '));
  const root = { querySelectorAll: s => (s === '.lit' ? els.filter(e => e.cls.has('lit')) : s === '[data-f]' ? els.filter(e => e.dataset.f) : []) };
  assert.equal(lightFind(root, 'A-7', 'warn'), 2); assert.deepEqual(seen(), ['lit lit-warn', 'lit lit-warn', '', '', ''], 'exactly its elements (A-77 is another id)');
  assert.equal(lightFind(root, 'A-1', 'bad'), 2); assert.deepEqual(seen(), ['lit lit-bad', '', 'lit lit-bad', '', ''], 'the last one put out');
  assert.equal(lightFind(root, 'A-7', 'nonsense'), 2); assert.deepEqual(seen(), ['lit lit-soft', 'lit lit-soft', '', '', ''], 'an unknown colour: --soft');
  assert.equal(lightFind(root, null), 0); assert.deepEqual(seen(), ['', '', '', '', '']);
  assert.deepEqual([litOf({ severity: 'high' }), litOf({ severity: 'medium' }), litOf({ severity: 'low' }), litOf({})], ['bad', 'warn', 'soft', 'soft']);
});

test('GET /api/docs: the grouped list from the one scan (pending at first); ?part=file opens one file with its paragraphs and findings; the loader', { timeout: 180000 }, async () => {
  const f = await fixture();
  try {
    const get = async r => { const x = await f.get(r); if (x.status !== 200) throw new Error(`${r}: ${x.status}`); return x.data; };
    let d = await get('/api/docs?project=kestrel');
    for (let i = 0; d.pending && i < 1200; i++) { await new Promise(r => setTimeout(r, 100)); d = await get('/api/docs?project=kestrel'); }
    assert.ok(d.sig && Number.isInteger(d.files) && d.files >= 3, JSON.stringify(d).slice(0, 300));
    const project = d.groups.find(g => g.id === 'project');
    assert.deepEqual(project.rows.map(r => [r.key, r.name, r.exists]), [['doc-0', 'Plan', true], ['doc-1', 'Missing', false]]);
    assert.ok(d.groups.some(g => g.id === 'checkin'), 'the scan files join the list');
    const withF = d.groups.flatMap(g => g.rows).find(r => r.findings);
    const file = (await get(`/api/docs?project=kestrel&part=file&file=${withF.key}`)).doc;
    assert.equal(file.key, withF.key); assert.ok(file.paras.length && file.text.length);
    assert.equal(file.findings.length >= withF.findings, true);
    assert.ok(findingsByLine(file.findings, file.lines, file.path).at.size > 0, 'a finding of the real scan sits beside its line');
    assert.equal(expandAges(file.ages).length, fileLines(file.text).length, 'every line has its own age from the scan');
    assert.ok(file.sections.length && file.sections.at(-1).end === fileLines(file.text).length, 'the sections cover the file');
    assert.deepEqual(file.measures.sections.map(x => x[0]), file.sections.map(s => s.line), 'S4: the scan measured every section (by its first line)');
    assert.ok(file.measures.sections.every(x => Number.isInteger(x[1]) && [0, 1, null].includes(x[3])) && file.measures.days === 14, 'tokens; cold 1 / 0 / null; the 14-day window');
    assert.ok(Number.isFinite(file.loads_day) && Number.isFinite(file.tokens_day), 'the head line\'s loads and tokens per day');
    const bytes = Buffer.byteLength(JSON.stringify((await get(`/api/docs?project=kestrel&part=file&file=${withF.key}`))));
    assert.ok(bytes < 100 * 1024, `the file part stays within other (100 kB): ${bytes}`);
    const plan = (await get('/api/docs?project=kestrel&part=file&file=doc-0')).doc;
    assert.match(plan.text, /step one/); assert.equal(plan.paras[0].line, 1); assert.equal(plan.sections[0].line, 1);
    assert.equal((await f.get('/api/docs?project=kestrel&part=file&file=doc-1')).status, 404, 'a missing doc');
    assert.equal((await f.get('/api/docs?project=kestrel&part=file&file=nope')).status, 404);
    assert.equal((await f.get('/api/docs?project=kestrel&part=nope')).status, 400);
    const t = await loadTab('docs', 'kestrel', get, { wide: true });
    assert.equal(t.file, firstDoc(t)); assert.equal(t.parts_loading, true);
    const parts = await loadParts('docs', 'kestrel', t, get);
    const t2 = await loadTab('docs', 'kestrel', get, { wide: true, parts: { docs: { key: partsKey('docs', 'kestrel', t), data: parts } } });
    assert.equal(t2.parts_loading, false); assert.equal(t2.doc.key, t.file);
    const phone = await loadTab('docs', 'kestrel', get, {});
    assert.equal(phone.file, null, 'a phone with no file in the URL: the list only'); assert.equal(phone.parts_loading, false);
  } finally { await f.done(); }
});

test('the phone: the list, a tap opens the reader with Back (pushed), Back returns; an Instructions file link lands on the Docs reader', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const shown = sel => `(() => { const e = document.querySelector('${sel}'); return !!e && e.getClientRects().length > 0; })()`;
    await pg.go(`${f.url}/?project=kestrel&tab=docs`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'docs' && document.querySelector('#docs-g-checkin')`, 90000), 'the scan files are listed');
    assert.ok(await pg.ev(shown('#docs-list'))); assert.ok(!(await pg.ev(shown('#docs-reader'))), 'the phone shows the list first');
    const key = await pg.ev(`document.querySelector('#docs-g-checkin [data-docfile]').dataset.docfile`);
    await pg.ev(`document.querySelector('#docs-g-checkin [data-docfile]').click()`);
    assert.ok(await pg.until(`document.querySelector('#doc-body') && document.querySelector('.docsplit.picked')`, 60000), 'the reader');
    assert.ok(!(await pg.ev(shown('#docs-list'))), 'the reader replaces the list'); assert.ok(await pg.ev(shown('[data-act=doc-back]')));
    assert.match(await pg.ev('location.search'), new RegExp(`[?&]doc=${key}`));
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll (reader)');
    await pg.ev(`document.querySelector('[data-act=doc-view][data-view=src]').click()`);
    assert.ok(await pg.until(`!!document.querySelector('#doc-src')`, 20000), 'Source');
    await pg.ev(`document.querySelector('[data-act=doc-back]').click()`);
    assert.ok(await pg.until(`!document.querySelector('.docsplit.picked') && ${shown('#docs-list')}`, 20000), 'Back: the list');
    await pg.ev('history.back()');
    assert.ok(await pg.until(`!!document.querySelector('.docsplit.picked #doc-head')`, 20000), 'browser Back: the file again');
    await pg.go(`${f.url}/?project=kestrel&tab=context&sub=file`);   // Context, Per file
    assert.ok(await pg.until(`!!document.querySelector('#ins-table [data-ins]:not([disabled])')`, 60000));
    await pg.ev(`document.querySelector('#ins-table [data-ins]:not([disabled])').click()`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'docs' && !!document.querySelector('.docsplit.picked #doc-head')`, 60000), 'a Context file link opens the Docs reader');
    assert.match(await pg.ev('location.search'), /tab=docs&doc=/);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll (list)');
  } finally { await pg?.close(); await f.done(); }
});

// doc-findings-view S3 (CI): a phone has no hover - the findings sit above the text, a tap on a finding's name pins it (in the URL, its
// lines lit, the bar), Back removes it; one hover step lights its lines; nothing scrolls sideways at 390 px
test('the pin on a phone: a tap pins (the URL, its lines lit, the bar), Back unpins; a hover lights; no sideways scroll', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(); let pg;
  try {
    const get = async r => (await f.get(r)).data;
    let d = await get('/api/docs?project=kestrel');
    for (let i = 0; d.pending && i < 1200; i++) { await new Promise(r => setTimeout(r, 100)); d = await get('/api/docs?project=kestrel'); }
    let key = null;
    for (const r of d.groups.flatMap(g => g.rows).filter(r => r.findings)) {
      const x = (await get(`/api/docs?project=kestrel&part=file&file=${encodeURIComponent(r.key)}`)).doc;
      if (!/\.json$/i.test(x.path) && !x.code && findingsByLine(x.findings, fileLines(x.text).length, x.path).at.size) { key = r.key; break; }
    }
    assert.ok(key, 'the fixture scan has a finding on a line of a Markdown file');
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=docs&doc=${encodeURIComponent(key)}`);
    const pin = '#doc-finds [data-act=doc-pin]';
    assert.ok(await pg.until(`!!document.querySelector('${pin}') && !!document.querySelector('#doc-body')`, 90000), 'the reader with its findings');
    assert.ok(await pg.ev(`document.querySelector('#doc-finds').getBoundingClientRect().top < document.querySelector('#doc-body').getBoundingClientRect().top`), 'the findings above the text');
    assert.ok(await pg.ev(`document.querySelector('${pin}').getBoundingClientRect().height >= 44`), 'a 44 px target');
    const id = await pg.ev(`document.querySelector('${pin}').dataset.pin`);
    await pg.ev(`document.querySelector('${pin}').click()`);
    assert.ok(await pg.until(`!!document.querySelector('#doc-pinbar') && document.querySelectorAll('#doc-body .pin').length > 0`, 20000), 'pinned: the bar, its lines lit');
    assert.match(await pg.ev('location.search'), new RegExp(`[?&]find=${id}`));
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll (pinned)');
    await pg.ev('history.back()');
    assert.ok(await pg.until(`!document.querySelector('#doc-pinbar') && !document.querySelector('#doc-body .pin')`, 20000), 'Back removes the pin');
    await pg.ev(`document.querySelector('#doc-finds .dfind[data-find]').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
    assert.ok(await pg.until(`document.querySelectorAll('#doc-body .lit').length > 0`, 5000), 'a hover lights its lines');
  } finally { await pg?.close(); await f.done(); }
});
