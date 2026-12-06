// doc-findings-view H3 (PLAN-HOMES s.3 "The one view"): Docs is one subviewPage with three views - Files (the list as a tree by home +
// the reader), Rules (every rule once: its home chip opens the reader at the line, delivery in words, its guarantor, the filter chips) and
// Guarantors (every check that backs a rule once) - its parts cut from the stored scan under the `other` budget (100 kB on a 300-rule
// fixture, the full count kept), and the Context ladder gone (no `ins-ladder` left in engine/dash).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderTab, loadTab } from '../engine/dash/ui.mjs';
import { DOCS_SUBS, RULE_SHOW, RULES_CAP, COSTLY_N, docsList, rulesPart, guarantorsPart, showRules, docsSummary } from '../engine/dash/docparts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KB = 1024;

// a scan of n rules over 7 files: every run, a folder (two of them), on demand, a role; long paths and long texts (the heavy case)
function scan(n = 300, o = {}) {
  const base = 'C:/code/workspace/projects/github/a-rather-long-project-name/packages/inner-folder';
  const rows = [
    { id: 'r-root', name: 'CLAUDE.md', path: `${base}/CLAUDE.md`, load: 'session', kind: 'repo', exists: true, tokens: 2400, standing_tokens: 2400, loads_day: 10, changed: '2026-12-01T00:00:00Z',
      measures: { days: 30, sections: [[1, 400, 2, 0], [40, 300, 3, 1]] } },
    { id: 'r-rules', name: 'RULES.md', path: `${base}/RULES.md`, load: 'session', kind: 'rules', exists: true, tokens: 1600, loads_day: 10, changed: '2026-10-01T00:00:00Z' },
    { id: 'r-tests', name: 'CLAUDE.md', path: `${base}/tests/CLAUDE.md`, load: 'on-read', folder: 'tests', kind: 'repo', exists: true, tokens: 500, loads_day: 0, turn1: { loaded: 3, runs: 30, days: 7 } },
    { id: 'r-apps', name: 'CLAUDE.md', path: `${base}/apps/ui/CLAUDE.md`, load: 'on-read', folder: 'apps/ui', kind: 'repo', exists: true, tokens: 300, loads_day: 0 },
    { id: 'r-apps2', name: 'AGENTS.md', path: `${base}/apps/ui/AGENTS.md`, load: 'on-read', folder: 'apps/ui', kind: 'repo', exists: true, tokens: 200, loads_day: 0 },
    { id: 'r-note', name: 'testing.md', path: `${base}/docs/agents/testing.md`, load: 'on-demand', kind: 'note', exists: true, tokens: 900, loads_day: 0, index: { file: `${base}/CLAUDE.md`, line: 12, when: 'before you write a test' } },
    { id: 'r-role', name: 'impl.md', path: `${base}/roles/impl.md`, load: 'role', role: 'worker', kind: 'role', exists: true, tokens: 700, loads_day: 4 },
  ];
  const at = i => rows[i % rows.length];
  const rules = Array.from({ length: n }, (_, i) => {
    const row = at(i), line = i % 5 === 0 ? 45 : 3 + (i % 30), reg = i % 3 === 0 ? { class: 'hard', guarantor: { kind: i % 2 ? 'slop' : 'hook', ids: [i % 2 ? `K${i % 11}` : 'H-no-stash'] }, how: null, on: i % 6 === 0, ids: [{ id: i % 2 ? `K${i % 11}` : 'H-no-stash', on: i % 6 === 0, gone: false }] } : null;
    const homes = [{ path: row.path, line, row: row.id, kind: row.kind }, ...(i % 4 === 0 ? [{ path: at(i + 1).path, line: 7, row: at(i + 1).id, kind: 'repo' }] : [])];
    return { id: reg ? `D-rule-${i}` : `R-${String(i).padStart(8, '0')}`, text: `Never let rule number ${i} slip: ${'a long instruction sentence that goes on '.repeat(8)}`.slice(0, 300), home: homes[0], homes,
      enforcement: reg ? { kind: reg.guarantor.kind, target: reg.guarantor.ids.join(', '), path: null, guarantor: true } : i % 7 === 0 ? { kind: 'test', target: `tests/rule-${i}.test.mjs`, path: null } : { kind: 'prose' },
      fired: null, repeats: i % 9 === 0 ? 2 : 0, cluster: null, state: reg?.on ? 'enforced' : 'prose', ...(reg ? { register: reg } : { unregistered: true }) };
  });
  rules.push({ id: 'R-retired1', text: 'Never push to main', home: rules[0].home, homes: [rules[0].home], enforcement: { kind: 'prose' }, fired: null, repeats: 0, cluster: null, state: 'retired', retired_at: '2026-11-01' });
  return { rows, findings: [], rules: { rules, advisories: [{ id: 'A-1', key: 'enforcement-unexplained', surface: 'hook', subject: 'H-tests-budget', severity: 'low', places: [], why: 'x', fix: { action: 'y' } }], cards: [] }, ...o };
}

test('three views: Files, Rules, Guarantors in one subviewPage (no fourth); the summary numbers once; broken in 30 days "not measured"', () => {
  assert.deepEqual(DOCS_SUBS.map(([k]) => k), ['files', 'rules', 'guarantors']);
  const v = scan(20), list = docsList({ v, now: Date.parse('2026-12-05T00:00:00Z') });
  for (const [sub, id] of [['files', 'docs-split'], ['rules', 'docs-rules'], ['guarantors', 'docs-guarantors']]) {
    const html = renderTab('docs', { ...list, sub, rules: rulesPart(v), guarantors: guarantorsPart(v).guarantors }, {});
    assert.equal((html.match(/data-act="sub" data-sub="/g) || []).length, 3, `${sub}: three view buttons`);
    assert.match(html, new RegExp(`id="docs-sub-${sub}"[^>]*aria-pressed="true"`));
    assert.match(html, new RegExp(`id="${id}"`), `${sub} draws its view`);
    assert.match(html, /id="docs-sum"[^]*tokens in every run[^]*>rules<[^]*rules with no guarantor[^]*not measured[^]*rules broken in 30 days/);
  }
  const s = docsSummary(v);
  assert.equal(s.every_run, 2400 + 1600); assert.equal(s.rules, 20); assert.equal(s.broken, null);
  assert.equal(s.unchecked, v.rules.rules.filter(r => r.state !== 'retired' && !r.register?.on).length);
  assert.match(renderTab('docs', { ...list, sub: 'nope' }, {}), /id="docs-sub-files"[^>]*aria-pressed="true"/, 'no alias: an unknown view opens Files');
});

test('Files: a tree by home - every run, in a folder (each folder once, its files one indent under it), on demand (a note with its "when"), then the rest', () => {
  const v = scan(20), list = docsList({ v, now: Date.parse('2026-12-05T00:00:00Z') });
  assert.deepEqual(list.groups.map(g => g.id), ['session', 'on-read', 'on-demand', 'role']);
  const html = renderTab('docs', { ...list, sub: 'files' }, {});
  assert.deepEqual([...html.matchAll(/<li class="docfold small mono">([^<]*)<\/li>/g)].map(m => m[1]), ['apps/ui/', 'tests/'], 'each folder once');
  assert.equal((html.match(/<li class="dind">/g) || []).length, 3, 'the three in-a-folder files are indented');
  assert.match(html, /testing\.md[^]*when: before you write a test/);
  const root = list.groups[0].rows.find(r => r.key === 'r-root');
  assert.equal(root.age_days, 4); assert.ok(root.rules > 0, 'a file row counts its rules');
  assert.match(html, /id="docf-r-root"[^]*?rules?<\/span>[^]*?under 7 d/);
});

test('Rules: every rule once (retired left out), capped at 300 with the full count; its home chip opens the reader at the line; delivery in words', () => {
  const v = scan(320), P = rulesPart(v);
  assert.equal(P.n, 320); assert.equal(P.rules.length, RULES_CAP);
  assert.equal(new Set(P.rules.map(r => r.id)).size, P.rules.length, 'each rule once');
  assert.ok(!P.rules.some(r => r.id === 'R-retired1'));
  const dup = scan(5); dup.rules.rules.push({ ...dup.rules.rules[0] });
  assert.equal(rulesPart(dup).n, 5, 'a rule the ledger lists twice shows once');
  const html = renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: P }, {});
  assert.equal((html.match(/<tr class="drule"/g) || []).length, RULES_CAP); assert.match(html, /showing 300 of 320 rules/);
  const r1 = P.rules.find(r => r.id === 'R-00000001');
  assert.deepEqual(r1.home, { key: 'r-rules', name: 'RULES.md', line: 4 });
  assert.match(html, /<tr class="drule" id="drule-R-00000001">[^]*?<button class="lnk dhome" data-go="docs" data-goins="r-rules" data-goline="4"/, 'the home chip: the reader, the file, the line');
  const by = id => P.rules.find(r => r.id === id).deliver;
  assert.equal(by('R-00000001'), 'every run');
  assert.equal(by('R-00000002'), 'when working in tests/ (in a folder: 3 of 30 runs)');
  assert.equal(by('R-00000004'), 'when working in apps/ui/');
  assert.equal(by('R-00000005'), 'on demand: may not be read');
  assert.equal(by('D-rule-6'), "worker's runs");
  assert.match(html, /said again 2x/); assert.match(html, /in 2 places/);
  assert.ok(P.rules.length > 1 && P.rules.findIndex(r => r.g?.on) > P.rules.findLastIndex(r => !r.g?.on), 'unchecked first (no rule is broken: not measured)');
});

test('DEC-b-303: an unregistered rule has no guarantor - it is unchecked; what the scan finds is "found, not registered"', () => {
  const P = rulesPart(scan(10)), r7 = P.rules.find(r => r.id === 'R-00000007');
  assert.equal(r7.g, undefined, 'no guarantor'); assert.equal(r7.found, 'test tests/rule-7.test.mjs');
  assert.ok(showRules(P.rules, 'unchecked').includes(r7));
  const html = renderTab('docs', { ...docsList({ v: scan(10) }), sub: 'rules', rules: P }, {});
  assert.match(html, /id="drule-R-00000007">[^]*?chip[^"]*">none<\/span> <span[^>]*>found, not registered: test tests\/rule-7\.test\.mjs/);
  assert.match(html, /id="drule-D-rule-0">[^]*?hook · on<\/span> <span class="small mono">H-no-stash/);
  assert.match(html, /id="drule-D-rule-3">[^]*?slop · off/);
});

test('each filter chip: all, unchecked, broken lately (not measured), costly, cold - its count over every rule, &show= picks it', () => {
  const v = scan(60), P = rulesPart(v);
  assert.deepEqual(RULE_SHOW.map(([k]) => k), ['all', 'unchecked', 'broken', 'costly', 'cold']);
  assert.equal(P.counts.all, 60);
  assert.equal(P.counts.unchecked, P.rules.filter(r => !r.g?.on).length); assert.ok(P.counts.unchecked > 0 && P.counts.unchecked < 60);
  assert.equal(P.counts.broken, null, 'broken lately: not measured until the breaks join (H5)');
  assert.equal(P.counts.costly, COSTLY_N);
  const costly = showRules(P.rules, 'costly');
  assert.ok(costly.every((r, i) => r.tokens_day > 0 && (!i || costly[i - 1].tokens_day >= r.tokens_day)), 'most tokens per day first');
  assert.ok(P.counts.cold > 0); assert.ok(showRules(P.rules, 'cold').every(r => r.home.key === 'r-root' && r.home.line === 45), 'cold: the home line sits in a cold section');
  const page = show => renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: P }, { docShow: show });
  for (const [k] of RULE_SHOW) assert.match(page(k), new RegExp(`data-act="docs-show" data-show="${k}" aria-pressed="true"`), `${k} is on`);
  assert.equal((page('unchecked').match(/<tr class="drule"/g) || []).length, P.counts.unchecked);
  assert.equal((page('cold').match(/<tr class="drule"/g) || []).length, P.counts.cold);
  assert.match(page('broken'), /id="docs-rules-empty">not measured: no rule has a hook or slop guarantor that leaves a record</, 'counts.broken null: not measured, said why');
  const none = renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: { ...P, counts: { ...P.counts, broken: 0 } } }, { docShow: 'broken' });
  assert.match(none, /id="docs-rules-empty">no rule broke in 30 days</, 'counts.broken 0: measured, none broke');
  assert.doesNotMatch(none + page('broken'), /not built yet/);
  assert.match(page('all'), /data-show="broken" aria-pressed="false" title="not measured"/);
  assert.match(page('bogus'), /data-show="all" aria-pressed="true"/, 'an unknown filter is all');
  const idx = fs.readFileSync(path.join(ROOT, 'engine/dash/index.html'), 'utf8');
  assert.match(idx, /S\.tab === 'docs' && S\.sub === 'rules' && S\.docShow !== 'all' \? '&show=' \+ S\.docShow/, 'the chip lives in the URL as Lanes keeps its own');
  assert.match(idx, /d\.act === 'docs-show'/);
});

test('Guarantors: every check once with the rules it backs, what it stops, who it binds; a check no rule explains is a row with that mark', () => {
  const v = scan(60), G = guarantorsPart(v, { what: { 'H-no-stash': 'git stash is refused' } }).guarantors;
  assert.equal(new Set(G.map(g => `${g.kind}:${g.id}`)).size, G.length, 'each check once');
  const ns = G.find(g => g.id === 'H-no-stash');
  assert.equal(ns.what, 'git stash is refused'); assert.equal(ns.binds, "Norn's claude write runs"); assert.equal(ns.on, true);
  assert.equal(ns.n, v.rules.rules.filter(r => r.register?.ids.some(i => i.id === 'H-no-stash')).length); assert.ok(ns.rules.length <= 20);
  assert.equal(G.find(g => g.id === 'H-tests-budget').unexplained, true);
  const html = renderTab('docs', { ...docsList({ v }), sub: 'guarantors', guarantors: G }, {});
  assert.equal((html.match(/<tr class="dguar"/g) || []).length, G.length);
  assert.match(html, /id="dguar-hook-H-tests-budget">[^]*no rule explains it/);
  assert.match(html, /id="dguar-hook-H-no-stash">[^]*git stash is refused[^]*Norn&#39;s claude write runs[^]*>on<[^]*D-rule-0/);
});

// H4b: the state cell (on / watch / off / gone, from guarantorOf's ids: mode on a PH- id), a PH- row's words from its file's explain (the
// server passes them in `what`), "would have stopped N in 30 days" from the watch refusals of that rule, and the switch on a hook row
test('Guarantors: a state cell per check, a PH- row\'s explain words, its watch count, and the switch on a hook row', () => {
  const reg = (id, x) => ({ class: 'mechanical', guarantor: { kind: 'hook', ids: [id] }, how: null, on: !!x.on, ids: [{ id, gone: false, ...x }] });
  const home = { path: 'C:/p/CLAUDE.md', line: 3, row: 'r-root', kind: 'repo' };
  const rule = (id, g) => ({ id, text: `rule ${id}`, home, homes: [home], enforcement: { kind: 'hook', target: g.guarantor.ids[0], path: null, guarantor: true }, fired: null, repeats: 0, cluster: null, state: g.on ? 'enforced' : 'prose', register: g });
  const v = { rows: [], findings: [], rules: { advisories: [], cards: [], rules: [
    rule('D-no-stash', reg('PH-no-stash', { on: false, mode: 'watch' })), rule('D-own', reg('PH-own', { on: true, mode: 'on' })), rule('D-browser', reg('H-tests-browser', { on: true })),
    rule('D-scope', reg('H-push-main', { on: false })), rule('D-lost', reg('PH-lost', { on: false, gone: true })),
    { id: 'D-k', text: 'k', home, homes: [home], enforcement: { kind: 'slop', target: 'K2', path: null, guarantor: true }, fired: null, repeats: 0, cluster: null, state: 'enforced', register: { class: 'mechanical', guarantor: { kind: 'slop', ids: ['K2'] }, how: null, on: true, ids: [{ id: 'K2', on: true, gone: false }] } }] } };
  const G = guarantorsPart(v, { what: { 'PH-no-stash': 'git stash is refused: its list is shared by every worktree' }, watched: { 'PH-no-stash': 3 } }).guarantors, by = id => G.find(g => g.id === id);
  assert.deepEqual(Object.fromEntries(G.map(g => [g.id, g.state])), { 'PH-no-stash': 'watch', 'PH-own': 'on', 'H-tests-browser': 'on', 'H-push-main': 'off', 'PH-lost': 'gone', K2: 'on' });
  assert.equal(by('PH-no-stash').what, 'git stash is refused: its list is shared by every worktree'); assert.equal(by('PH-no-stash').watched, 3);
  assert.equal(by('PH-own').watched, 0, 'a hook row with no watch refusal: 0'); assert.equal(by('K2').watched, null, 'a slop row: not this record');
  const html = renderTab('docs', { ...docsList({ v }), sub: 'guarantors', guarantors: G }, {});
  const row = id => html.match(new RegExp(`<tr class="dguar" id="dguar-[a-z]+-${id}">[^]*?</tr>`))[0];
  assert.match(row('PH-no-stash'), /data-k="state"><span class="chip [a-z]+">watch</);
  assert.match(row('PH-no-stash'), /git stash is refused: its list is shared by every worktree/);
  assert.match(row('PH-no-stash'), /would have stopped 3 in 30 days/);
  assert.match(row('PH-lost'), /data-k="state"><span class="chip [a-z]+">gone</);
  assert.match(row('H-push-main'), /data-k="state"><span class="chip [a-z]+">off</);
  // the switch: a PH- row on <-> watch, a built-in one on <-> off; a gone one and a slop one have none here
  assert.match(row('PH-no-stash'), /data-act="guarantor-switch" data-id="PH-no-stash" data-from="watch" data-to="on"/);
  assert.match(row('PH-own'), /data-act="guarantor-switch" data-id="PH-own" data-from="on" data-to="watch"/);
  assert.match(row('H-tests-browser'), /data-act="guarantor-switch" data-id="H-tests-browser" data-from="on" data-to="off"/);
  assert.doesNotMatch(row('PH-lost'), /guarantor-switch/); assert.doesNotMatch(row('K2'), /guarantor-switch/);
});

test('both parts under the `other` budget (100 kB) on a 300-rule fixture, with the full count', () => {
  const v = scan(300), P = rulesPart(v), G = guarantorsPart(v);
  assert.equal(P.n, 300); assert.equal(P.rules.length, 300);
  const kb = x => Buffer.byteLength(JSON.stringify(x)) / KB;
  assert.ok(kb({ rules: P }) < 100, `rules part ${kb({ rules: P }).toFixed(1)} kB`);
  assert.ok(kb({ guarantors: G.guarantors }) < 100, `guarantors part ${kb({ guarantors: G.guarantors }).toFixed(1)} kB`);
  assert.ok(kb(docsList({ v })) < 100, 'the list too');
});

test('loadTab: Rules and Guarantors fetch their part with the list and open no file; Files opens one', async () => {
  const asked = [], get = async u => { asked.push(u); return u.includes('part=rules') ? { rules: { rules: [], n: 0, counts: {} } } : u.includes('part=guarantors') ? { guarantors: [] } : { groups: [{ id: 'session', label: 'x', n: 1, rows: [{ key: 'a', exists: true }] }], files: 1, sig: 's' }; };
  const r = await loadTab('docs', 'kestrel', get, { sub: 'rules', wide: true });
  assert.deepEqual(asked, ['/api/docs?project=kestrel&limit=40', '/api/docs?project=kestrel&part=rules']);
  assert.equal(r.sub, 'rules'); assert.equal(r.file, null); assert.equal(r.parts_loading, false); assert.deepEqual(r.rules.n, 0);
  asked.length = 0; const g = await loadTab('docs', 'kestrel', get, { sub: 'guarantors', wide: true });
  assert.deepEqual(asked, ['/api/docs?project=kestrel&limit=40', '/api/docs?project=kestrel&part=guarantors']); assert.deepEqual(g.guarantors, []);
  asked.length = 0; const f = await loadTab('docs', 'kestrel', get, { wide: true });
  assert.deepEqual(asked, ['/api/docs?project=kestrel&limit=40']); assert.equal(f.sub, 'files'); assert.equal(f.file, 'a'); assert.equal(f.parts_loading, true);
});

test('the ladder is gone: no ins-ladder, no ladder board, no link to the checks page by it anywhere in engine/dash; Slop > Rules links Docs > Rules', () => {
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(mjs|html|css|json)$/.test(e.name) ? [path.join(d, e.name)] : []));
  const hits = walk(path.join(ROOT, 'engine/dash')).filter(f => /ins-ladder|LADDER_(?:ORDER|STATES)|insLadder|jump: 'ins-ladder'/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(hits.map(f => path.relative(ROOT, f)), []);
  const slop = fs.readFileSync(path.join(ROOT, 'engine/dash/pages/slop.mjs'), 'utf8');
  assert.match(slop, /goAttrs\(\{ tab: 'docs', sub: 'rules' \}\)/);
});

// readable-text S6: a Docs or Context finding's why and fix go through the one inline renderer; a record place is the page's idChip
test('readable-text S6: a Docs finding and a Context finding - their why and fix through the inline renderer, a record place an idChip', () => {
  const ctx = { project: 'kestrel', prose: { kestrel: { lanes: ['gen'], homes: [], repo: null } } };
  const f = { id: 'A-1', check: 14, places: [{ file: 'C:/r/CLAUDE.md', line: 3 }, { record: 'DIR-43' }], severity: 'medium', surface: 'emphasis density', why: 'repeats DIR-43 of docs/RULES.md:7', fix: { action: 'bind it per DEC-2', kind: 'drafts' } };
  const doc = { key: 's1', name: 'CLAUDE.md', path: 'C:/r/CLAUDE.md', load: 'session', tokens: 10, lines: 3, text: '# Rules\n\nNever push.', ages: [[null, 3]], sections: [{ line: 1, end: 3, depth: 1 }],
    paras: [{ anchor: 'p1', line: 1, end: 1 }, { anchor: 'p3', line: 3, end: 3 }], findings: [f] };
  const h = renderTab('docs', { project: 'kestrel', groups: [], files: 1, pending: false, sig: 's', limit: 40, file: 's1', picked: true, doc, parts_loading: false }, ctx);
  const side = h.slice(h.indexOf('id="doc-finds"'));
  assert.match(side, /<a class="rid r-dir dplace" href="#" data-rid="DIR-43" data-project="kestrel" title="DIR-43">DIR-43<\/a>/, 'the record place: idChip with its class');
  assert.match(side, /<div><span class="prose pinline">repeats <a class="rid r-dir" href="#" data-rid="DIR-43" data-project="kestrel">DIR-43<\/a> of <span class="ppath" data-path="docs\/RULES.md" data-project="kestrel" data-line="7">/, 'the why');
  assert.match(side, /<span class="mute">Fix:<\/span> <span class="prose pinline">bind it per <a class="rid r-dec" href="#" data-rid="DEC-2" data-project="kestrel">DEC-2<\/a><\/span>/, 'the fix');
  const c = { id: 'C-1', check: 3, row: 'r1', severity: 'medium', surface: 'stale path', places: [{ file: 'C:/r/CLAUDE.md', line: 4 }], why: 'names tools/old.mjs, gone since RUN-b-3', fix: { action: 'drop it per DIR-8' } };
  const cx = renderTab('context', { sub: 'checks', rows: [], findings: [c, { ...c, id: 'C-2', places: [{ file: 'C:/r/CLAUDE.md', line: 9 }], fix: { action: 'or keep lane gen' } }] }, ctx);
  assert.match(cx, /<li class="insfind">[^]*?<span class="prose pinline">names <span class="ppath" data-path="tools\/old.mjs"[^]*?<a class="rid r-run" href="#" data-rid="RUN-b-3" data-project="kestrel">RUN-b-3<\/a><\/span>/, 'a Context finding\'s why');
  assert.match(cx, /fix: <i><span class="prose pinline">drop it per <a class="rid r-dir" href="#" data-rid="DIR-8" data-project="kestrel">DIR-8<\/a><\/span><\/i>/, 'its fix');
  assert.match(cx, /fix: <i><span class="prose pinline">or keep lane <a class="rid r-l" href="#" data-rid="L:gen" data-project="kestrel">gen<\/a><\/span><\/i>/, 'each fix of a check with two');
});
