// doc-findings-view H3 (PLAN-HOMES s.3 "The one view"): Docs is one subviewPage with three views - Files (the list as a tree by home +
// the reader), Rules (every rule once: its home chip opens the reader at the line, delivery in words, its guarantor, the filter chips) and
// Guarantors (every check that backs a rule once) - its parts cut from the stored scan under the `other` budget (100 kB on a 300-rule
// fixture, the full count kept), and the Context ladder gone (no `ins-ladder` left in engine/dash). H6c: "Propose a guarantor" on a register
// row with no guarantor (the act in the page's one acts table), the row's proposal in flight / checked / its card, the phone row (CI).
// reads: engine/dash/routes/docs.mjs, engine/dash/pages/docs.mjs, engine/dash/pages/context-acts.mjs, engine/dash/docparts.mjs
// lists: engine/dash/pages/*-acts.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderTab, loadTab, pageState, pageQuery } from '../engine/dash/ui.mjs';
import { DOCS_SUBS, RULE_SHOW, RULES_CAP, COSTLY_N, docsList, firstDoc, rulesPart, guarantorsPart, showRules, docsSummary, proposeStates } from '../engine/dash/docparts.mjs';
import { pageActions } from '../engine/dash/shell.mjs';
import { auditCard } from '../engine/dash/cards.mjs';
import { insViewFile } from '../engine/lib/ctxitems.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { refusalsFile } from '../engine/lib/scope.mjs';
import { slopLogs } from '../engine/lib/slop/host.mjs';
import { record } from '../engine/lib/records.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KB = 1024;

// a scan of n rules over 7 files: every run, a folder (two of them), on demand, a role; long paths and long texts (the heavy case)
function scan(n = 300, o = {}) {
  const base = 'C:/code/workspace/projects/github/a-rather-long-project-name/packages/inner-folder';
  const rows = [
    { id: 'r-root', name: 'CLAUDE.md', path: `${base}/CLAUDE.md`, load: 'session', kind: 'repo', exists: true, tokens: 2400, standing_tokens: 2400, loads_day: 10, changed: '2026-12-01T00:00:00Z',
      measures: { days: 30, sections: [[1, 400, 2, 0], [40, 300, 3, 1]] } },
    { id: 'r-rules', name: 'RULES.md', path: `${base}/RULES.md`, load: 'session', kind: 'rules', exists: true, tokens: 1600, loads_day: 10, changed: '2026-10-01T00:00:00Z' },
    { id: 'r-tests', name: 'CLAUDE.md', path: `${base}/tests/CLAUDE.md`, load: 'on-read', folder: 'tests', kind: 'repo', exists: true, tokens: 500, loads_day: 0.43, record: { loaded: 3, runs: 30, days: 7 } },
    { id: 'r-apps', name: 'CLAUDE.md', path: `${base}/apps/ui/CLAUDE.md`, load: 'on-read', folder: 'apps/ui', kind: 'repo', exists: true, tokens: 300, loads_day: null },
    { id: 'r-apps2', name: 'AGENTS.md', path: `${base}/apps/ui/AGENTS.md`, load: 'on-read', folder: 'apps/ui', kind: 'repo', exists: true, tokens: 200, loads_day: null },
    { id: 'r-note', name: 'testing.md', path: `${base}/docs/agents/testing.md`, load: 'on-demand', kind: 'note', exists: true, tokens: 900, loads_day: null, index: { file: `${base}/CLAUDE.md`, line: 12, when: 'before you write a test' } },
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
    assert.match(html, /id="docs-sum"[^]*not measured[^]*tokens of instruction files a worker starts with[^]*>rules<[^]*rules with no guarantor[^]*not measured[^]*rules broken in 30 days/);
  }
  const s = docsSummary(v);
  assert.equal(s.worker_files, null, 'no worker run measured'); assert.equal(s.rules, 20); assert.equal(s.broken, null);
  assert.equal(s.unchecked, v.rules.rules.filter(r => r.state !== 'retired' && !r.register?.on).length);
  assert.match(renderTab('docs', { ...list, sub: 'nope' }, {}), /id="docs-sub-files"[^>]*aria-pressed="true"/, 'no alias: an unknown view opens Files');
});

// the first number was the sum of the files "every run loads": AGENTS.md (Codex) + CLAUDE.md (Claude) + the memory (check-ins and the chat), 3.0k that no
// run loads, and 50 where the workers load another folder's CLAUDE.md; what the newest measured worker session got is one number, not a sum of CLIs
test('the first number: the tokens of instruction files the newest measured worker session started with, never the sum of the files of several CLIs', () => {
  const parts = (...ps) => ({ measured: { parts: { worker: { run: 'RUN-9', total: 21860, parts: [{ key: 'base', tokens: 13457 }, ...ps] }, checkin: { run: 'RUN-10', total: 22568, parts: [{ key: 'claude_md', tokens: 99000 }] } } } });
  const num = o => { const v = scan(20, o); return renderTab('docs', { ...docsList({ v }), sub: 'files' }, {}).match(/id="docs-sum"[^]*?rules with no guarantor/)[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); };
  assert.match(num(parts({ key: 'claude_md', tokens: 1481 }, { key: 'memory', tokens: 0 })), /~1\.5k tokens of instruction files a worker starts with/);
  assert.match(num(parts({ key: 'claude_md', tokens: 1481 }, { key: 'memory', tokens: 600 })), /~2\.1k tokens of instruction files a worker starts with/, 'a worker with its memory on: the memory too');
  assert.match(num({}), /not measured tokens of instruction files a worker starts with/);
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
  // "every file the agents read": they read code too; "and the project's own docs" only when project.json names some
  const lead = docs => renderTab('docs', { ...docsList({ v, docs }), sub: 'files' }, {}).match(/id="docs-files-lead">([^<]*?) · by home/)[1];
  assert.deepEqual([[], [{ i: 0, tab: 'Guide', path: 'C:/p/docs/GUIDE.md', exists: true }]].map(lead), ['the instruction files the scan finds · 7 files', "the instruction files the scan finds, and the project's own docs · 8 files"]);
});

// every worker and merge run of one project started with the CLAUDE.md of the checkout its worktrees lie in (1.4k tokens): the first number counted it and no list on Docs had it
test('a CLAUDE.md of a folder above the work folders is listed under what a run loads, as another folder\'s and with who got it; no rule and no finding comes from it; the reader opens it, not the file beside it', async () => {
  const f = await fixture({ dash: { insTtlMs: 864e5 } });
  try {
    const fw = s => s.replace(/\\/g, '/'), host = `${fw(f.root)}/host`, own = `${fw(f.pa.root)}/sub/CLAUDE.md`, got = (name, source, loaded_in) => ({ kind: 'instruction file', name: path.normalize(name), source, part: 'claude_md', tokens: 1400, loaded_in });
    fs.mkdirSync(host); fs.writeFileSync(`${host}/CLAUDE.md`, '# Host\n\nNever push.\n'); fs.writeFileSync(`${host}/OTHER.md`, 'x\n');
    const role = (runs, n) => ({ runs, items: [got(`${host}/CLAUDE.md`, `folder above: ${host}`, n)] }), rows = [{ id: 'r1', name: 'CLAUDE.md', path: own, load: 'on-read', folder: 'sub', kind: 'repo', exists: true, tokens: 9 }];
    const v = { rows, findings: [], rules: { rules: [], cards: [], advisories: [] }, measured: { window_days: 7, items: { worker: role(140, 139), merge: role(69, 69), checkin: { runs: 8, items: [got(own, 'this worktree', 8)] } } } };
    fs.writeFileSync(insViewFile(f.pa.state), JSON.stringify({ v, paras: [], ages: [], at: new Date().toISOString(), hash: 'h' }));
    const list = (await f.get('/api/docs?project=kestrel')).data, open = async file => { const r = await f.get(`/api/docs?project=kestrel&part=file&file=${encodeURIComponent(file)}`); return [r.status, r.data.doc?.text, r.data.doc?.findings]; };
    assert.deepEqual(list.groups[0].rows.map(r => [r.name, r.note, r.tokens, r.rules, r.findings]), [['CLAUDE.md', "from host, a folder above the work folders, not this project's: 139 of 140 workers, 69 of 69 merge runs got it in 7 days", 1400, 0, 0]]);
    assert.deepEqual([list.groups[0].label, firstDoc(list)], ['Every run loads, by CLI', 'r1'], 'the page opens on a file of the project itself');
    // "the instruction files the scan finds - 17 files", said Docs with this one in it, while the scan found 16, as Context said
    const html = renderTab('docs', { ...list, sub: 'files' }, {}); assert.match(html, /id="docs-files-lead">the instruction files the scan finds, and the project's own docs · 3 files, and 1 from a folder above · by home/);
    assert.match(html, /id="docs-sub-files"[^]*?Files <span[^>]*>3</);
    const ctx = renderTab('context', { ...(await f.get('/api/instructions?project=kestrel')).data, ...(await f.get('/api/instructions?project=kestrel&part=files')).data, sub: 'file' }, {});
    assert.match(ctx, /<button class="fmblk st-measured" data-ins="path:[^"]*\/host\/CLAUDE\.md"[^>]*title="CLAUDE\.md from host, a folder above · ~1\.4k tokens per session · 139 of 140 workers, 69 of 69 merge runs"/);
    assert.match(ctx, /<tr class="ctxmeas"><td><button class="lnk" data-ins="path:[^"]*\/host\/CLAUDE\.md">CLAUDE\.md from host, a folder above<\/button>/, 'Context lists what every worker started with, too');
    assert.deepEqual([await open(list.groups[0].rows[0].key), (await open(`path:${host}/OTHER.md`))[0]], [[200, '# Host\n\nNever push.\n', []], 403]);
    assert.equal(docsList({ v: { ...v, rows: [...rows, { ...rows[0], id: 'r2', path: `${host}/CLAUDE.md`, load: 'session' }] } }).files, 2, 'the project whose own file it is lists it once');
  } finally { await f.done(); }
});

// the list said "3 findings" of CLAUDE.md and the reader beside it 9, and then Context > Per file 3 and Docs 9: a count that left out the rule ledger's
// findings and did not say so
test('a file has one number of findings, on Docs > Files and on Context > Per file: the ones its reader shows, the checks\' and the rule ledger\'s with a place in it, each once', async () => {
  const f = await fixture({ dash: { insTtlMs: 864e5 } });
  try {
    const at = n => `${f.pa.root.replace(/\\/g, '/')}/${n}`, on = (id, ...names) => ({ id, severity: 'low', why: id, places: names.map(n => ({ file: at(n), line: 1 })), fix: { action: 'x' } });
    fs.writeFileSync(at('CLAUDE.md'), '- Never push to main.\n');
    const v = { rows: [{ id: 'r1', name: 'CLAUDE.md', path: at('CLAUDE.md'), load: 'session', kind: 'repo', exists: true, tokens: 9, findings: 2 }], findings: [on('C-1', 'CLAUDE.md'), on('C-2', 'CLAUDE.md', 'PLAN.md')],
      rules: { rules: [], cards: [], advisories: [on('L-1', 'CLAUDE.md'), on('C-2', 'CLAUDE.md'), on('L-2', 'PLAN.md')] } };
    fs.writeFileSync(insViewFile(f.pa.state), JSON.stringify({ v, paras: [], ages: [], at: new Date().toISOString(), hash: 'h' }));
    const list = (await f.get('/api/docs?project=kestrel')).data;
    const said = async key => { const { doc } = (await f.get(`/api/docs?project=kestrel&part=file&file=${key}`)).data, html = renderTab('docs', { ...list, sub: 'files', file: key, doc }, {});
      return [html.match(new RegExp(`id="docf-${key}"[^]*?</button>`))[0], html.match(/id="docs-mode"[^]*?<\/div>/)[0]].map(s => s.replace(/<[^>]+>/g, ' ').match(/(\d+) findings?/)?.[1]); };
    assert.deepEqual([await said('r1'), await said('doc-0')], [['3', '3'], ['2', '2']], '[the list, the reader] of a scan file and of a project doc');
    const ins = async q => (await f.get(`/api/instructions?project=kestrel${q}`)).data, ctx = renderTab('context', { ...await ins(''), ...await ins('&part=files'), sub: 'file' }, {});
    assert.deepEqual([/class="fmblk [^>]*/, /id="ins-row-r1"[^]*?<\/tr>/, /id="ins-worst"[^]*?<\/ol>/].map(re => ctx.match(re)[0].match(/\d+ findings?(?: \w+)*/)?.[0]), Array(3).fill('3 findings'), 'Context: [the block\'s hover, the table, "Look at these first"]');
  } finally { await f.done(); }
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
  assert.equal(by('R-00000001'), 'every session');
  assert.equal(by('R-00000002'), 'when working in tests/ (3 of 30 runs got it in 7 days)');
  assert.equal(by('R-00000004'), 'when working in apps/ui/');
  assert.equal(by('R-00000005'), 'on demand: may not be read');
  assert.equal(by('D-rule-6'), "worker's runs");
  assert.match(html, /said again 2x/); assert.match(html, /in 2 places/);
  assert.ok(P.rules.length > 1 && P.rules.findIndex(r => r.g?.state === 'on') > P.rules.findLastIndex(r => r.g?.state !== 'on'), 'unchecked first (no rule is broken: not measured)');
});

// CHECKIN.md was said to go into "every check-in" (a minor one loads CHECKIN-MINOR.md in its place), AGENTS.md, a Codex file, and the memory, which
// workers start without, into "every run"
test('who loads a file: a Rules row and the list name the CLI, the full or the minor check-ins, the memory that is on', () => {
  const at = (cls, ...specs) => ({ load: cls, loads: specs.map(s => ({ class: cls, ...s })), harness: specs.flatMap(s => s.families || []) });
  const files = [['CLAUDE.md', at('session', { families: ['claude'] }), 'every Claude session'], ['AGENTS.md', at('session', { families: ['codex'] }, { families: ['agy'] }), 'every Codex or Antigravity session'],
    ['MEMORY.md', { ...at('session', { families: ['claude'], memory: true }), kind: 'memory', where: 'home' }, 'every Claude session with memory on'], ['CHAT-ELSEWHERE.md', { ...at('session', { families: ['claude'], memory: true }), kind: 'memory', where: 'home', chat_elsewhere: true }, 'every Claude session with memory on except the chat'], ['SKILL.md', { ...at('session', { families: ['claude'], part: 'description' }), kind: 'skill' }, 'every Claude session (its description)'],
    ['CHECKIN.md', at('checkin', { tick: 'major' }), 'every full check-in'], ['CHECKIN-MINOR.md', at('checkin', { tick: 'minor' }), 'every minor check-in'], ['RULES.md', at('checkin', {}), 'every check-in'],
    ['READ-WHOLE.md', { ...at('checkin', { tick: 'major' }), worker_opens: { n: 366, days: 30 } }, 'every full check-in; opened by 366 worker runs in 30 d'], ['ONE.md', { ...at('checkin', { tick: 'major' }), worker_opens: { n: 1, days: 30 } }, 'every full check-in; opened by 1 worker run in 30 d']];   // check-ins alone got it, said the page; the briefs name it
  const rows = files.map(([name, x], i) => ({ id: `w${i}`, name, path: `C:/p/${name}`, exists: true, tokens: 900, loads_day: 1, ...x }));
  const rules = rows.map(r => ({ id: `R-${r.name}`, text: `a rule of ${r.name}`, home: { path: r.path, line: 3, row: r.id }, homes: [], enforcement: { kind: 'prose' }, repeats: 0, state: 'prose' })), v = { rows, findings: [], rules: { rules, advisories: [], cards: [] } };
  assert.deepEqual(Object.fromEntries(rulesPart(v).rules.map(r => [r.home.name, r.deliver])), Object.fromEntries(files.map(([name, , who]) => [name, who])));
  const day = n => renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: rulesPart(v) }, {}).match(new RegExp(`id="drule-R-${n}"[^]*?data-k="tokens / day">([^]*?)</td>`))[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.deepEqual(['CHECKIN.md', 'READ-WHOLE.md'].map(day), ['~5', '~6 by check-ins'], 'the runs that opened the file are not in the figure');
  const said = renderTab('docs', { ...docsList({ v }), sub: 'files' }, {}).match(/id="docs-list"[^]*?<\/section>/)[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const w of ['Every run loads, by CLI 2', 'CLAUDE.md (Claude)', 'AGENTS.md (Codex, Antigravity)', 'CHECKIN.md (full check-ins)', 'CHECKIN-MINOR.md (minor check-ins)', 'RULES.md ~900', 'READ-WHOLE.md (full check-ins, opened by 366 worker runs in 30 d)', 'MEMORY.md (user)']) assert.ok(said.includes(w), `${w} in: ${said}`);
});

// "Never commit to the main branch" was said to be "not loaded: it generates a file", at ~0 tokens a day: it is in the prompt of every implementer run
test('a rule in the source of a role file goes to the runs that load the generated file; the source says whose loads it counts', () => {
  const src = { id: 's1', name: 'implementer.md', path: 'C:/p/agents/implementer.md', kind: 'agent-source', load: 'source', loads: [{ class: 'source' }], feeds: ['t1', 't2'], exists: true, tokens: 600, loads_day: 29.29, tokens_day: 17574 };
  const to = (id, fam) => ({ id, name: 'implementer.md', path: `C:/u/${fam}/implementer.md`, kind: 'agent', load: 'role', role: 'implementer', loads: [{ class: 'role', role: 'implementer', families: [fam] }], exists: true, tokens: 600, loads_day: 1 });
  const rule = { id: 'R-src', text: 'Never commit to the main branch.', home: { path: src.path, line: 9, row: 's1' }, homes: [], enforcement: { kind: 'prose' }, repeats: 0, state: 'prose' };
  const r = rulesPart({ rows: [src, to('t1', 'claude'), to('t2', 'grok')], findings: [], rules: { rules: [rule], advisories: [], cards: [] } }).rules[0];
  assert.deepEqual([r.deliver, r.tokens_day], ["implementer's runs", 234], '8 tokens x 29.29 loads');
  assert.match(renderTab('docs', { groups: [], files: 0, file: 's1', doc: { ...src, text: 'a', lines: 1, via: true } }, {}), /title="estimated: the loads of the files it generates, over the last 7 days">29\.29 loads a day/);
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

// a project with no register read "105 rules with no guarantor that is on", "0 checks" and "none" at every rule, while a hook that holds one of them had stopped 30 commands
test('without a rule register the tile, each row, the chip "unchecked" and Guarantors say that no register says which check backs which rule, not that no check is on; with one they count', () => {
  const v = scan(10), bare = { ...v, rules: { ...v.rules, advisories: [], rules: v.rules.rules.map(({ register: _r, unregistered: _u, ...r }) => r) } }, text = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const said = x => { const page = (sub, docShow) => renderTab('docs', { ...docsList({ v: x }), sub, rules: rulesPart(x), guarantors: guarantorsPart(x).guarantors }, { docShow }), all = page('rules');
    const cell = id => text(all.match(new RegExp(`id="drule-${id}">[^]*?data-k="guarantor">([^]*?)</td>`))[1]), less = page('rules', 'unchecked'), guar = page('guarantors').match(/id="docs-guarantors">([^]*)/)[1];
    return { tile: text(all.match(/id="docs-sum"([^]*?)rules broken/)[1]).match(/ 10 rules (.*) not measured$/)[1], rows: ['R-00000001', 'R-00000007'].map(cell), chip: text(less.match(/<button[^>]*data-show="unchecked"[^]*?<\/button>/)[0]), tip: less.match(/<button[^>]*data-show="unchecked"[^>]*?title="([^"]*)"/)?.[1] ?? null,
      list: text(less.match(/id="docs-rules">([^]*)/)[1]).split(' its home opens the reader at its line')[1].split(' rule home ')[0].trim(), guarantors: text(guar).split(' check stops ')[0] }; };
  const why = 'no register says yet which check backs which rule';
  assert.deepEqual(said(bare), { tile: 'not known which check backs which rule: no register says it yet', rows: ['not known', 'not known found, not registered: test tests/rule-7.test.mjs'], chip: 'unchecked', tip: why, list: why, guarantors: `Guarantors every check that backs a rule, once · ${why}` });
  assert.deepEqual(said(v), { tile: '8 rules with no guarantor that is on', rows: ['none', 'none found, not registered: test tests/rule-7.test.mjs'], chip: 'unchecked 8', tip: null, list: '· 8 unchecked', guarantors: 'Guarantors every check that backs a rule, once · 4 checks' });
  assert.equal(docsSummary({ ...bare, rules: { ...bare.rules, rules: [] } }).unchecked, 0, 'no rule at all: none is unchecked');
  // a register that is there and does not load was said not to be there, beside the finding that it does not load
  const torn = said({ ...bare, rules: { ...bare.rules, advisories: [{ id: 'A-2', key: 'register-unreadable', surface: 'register', severity: 'medium', places: [], why: 'register.json: not JSON', fix: { action: 'fix register.json' } }] } }), gone = 'the register does not load: which check backs which rule is not known';
  assert.deepEqual([torn.tile, torn.tip, torn.list, torn.guarantors], ['not known which check backs which rule: the register does not load', gone, gone, `Guarantors every check that backs a rule, once · ${gone}`]);
});

// "not measured" stood for a count of 0: the light-tests hook had refused nothing in 30 days, as its own row on Guarantors said
test('breaks 30 d: a rule whose check stopped nothing says 0, one whose check only watches what it saw, a rule that no record can speak for says not measured', () => {
  const v = scan(7); for (const [id, breaks, would] of [['D-rule-0', 0, 0], ['D-rule-3', 2, 1], ['D-rule-6', 0, 12]]) Object.assign(v.rules.rules.find(r => r.id === id), { breaks, would });
  const html = renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: rulesPart(v) }, {}), said = id => html.match(new RegExp(`id="drule-${id}">[^]*?data-k="breaks 30 d">([^<]*)<`))[1];
  assert.deepEqual(['D-rule-0', 'D-rule-3', 'D-rule-6', 'R-00000001'].map(said), ['0', '2 + 1 seen in watch', '12 seen in watch', 'not measured']);
});

// a draft was offered 18 days after it was made as "106 new rows", with no date: 38 of them quoted sentences that its file no longer had
test('Rules: the register draft says its day and how much of it still stands in its file; with nothing left there is nothing to apply', () => {
  const v = scan(3), said = x => { const [, card, acts] = renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: rulesPart(v), draft: { at: '2026-12-06T12:00:00Z', of: { rows: 106, prose: 359 }, dropped: [], sample: [], ...x } }, {}).match(/id="docs-reg-draft">([^]*?)<div class="row">([^]*?)<\/div>/);
    return [card.split('<ul>')[0], card.split('</ul>')[1].split('Apply adds the rows')[0], acts].map(s => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()); };
  assert.deepEqual(said({ rows: 68, prose: 61 }), ['Register draft 2026-12-06 · 68 new rows · 61 prose sentences', 'What it quotes has changed since: 68 of its 106 rows and 61 of its 359 prose sentences still stand. Apply adds only those.', 'Apply Discard']);
  assert.deepEqual(said({ rows: 106, prose: 359 }).slice(0, 2), ['Register draft 2026-12-06 · 106 new rows · 359 prose sentences', '']);
  assert.deepEqual(said({ rows: 0, prose: 0 }).slice(1), ['What it quotes has changed since: 0 of its 106 rows and 0 of its 359 prose sentences still stand. Nothing is left to apply.', 'Discard']);
});

test('each filter chip: all, unchecked, broken lately (not measured), costly, cold - its count over every rule, &show= picks it', t => {
  const v = scan(60), P = rulesPart(v);
  assert.deepEqual(RULE_SHOW.map(([k]) => k), ['all', 'unchecked', 'broken', 'costly', 'cold']);
  assert.equal(P.counts.all, 60);
  assert.equal(P.counts.unchecked, P.rules.filter(r => r.g?.state !== 'on').length); assert.ok(P.counts.unchecked > 0 && P.counts.unchecked < 60);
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
  const old = globalThis.history, urls = [];
  t.after(() => { if (old === undefined) delete globalThis.history; else globalThis.history = old; });
  globalThis.history = { replaceState: (a, b, url) => urls.push(url) };
  const state = pageState('docs', new URLSearchParams('sub=rules&show=unchecked'));
  assert.equal(state.docShow, 'unchecked'); assert.equal(pageQuery(state), '&sub=rules&show=unchecked');
  const show = pageActions({ count() {} })['docs-show'];
  for (const key of ['broken', 'unknown']) show({ dataset: { show: key } }, { S: state, tabUrl: () => pageQuery(state), render() {} });
  assert.deepEqual(urls, ['&sub=rules&show=broken', '&sub=rules']);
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
  const G = guarantorsPart(v, { what: { 'PH-no-stash': 'git stash is refused: its list is shared by every worktree' }, fired: new Map([['PH-no-stash', [1, 2, 3].map(d => ({ at: `2026-12-0${d}T00:00:00Z`, would: true }))]]) }).guarantors, by = id => G.find(g => g.id === id);
  assert.deepEqual(Object.fromEntries(G.map(g => [g.id, g.state])), { 'PH-no-stash': 'watch', 'PH-own': 'on', 'H-tests-browser': 'on', 'H-push-main': 'off', 'PH-lost': 'gone', K2: 'on' });
  assert.deepEqual([by('PH-no-stash').stopped, by('PH-no-stash').would, by('PH-no-stash').last], [0, 3, '2026-12-03T00:00:00Z']);
  assert.deepEqual([by('PH-own'), by('K2')].map(g => [g.stopped, g.would, g.last]), [[0, 0, null], [0, 0, null]], 'a hook and a slop rule with nothing on record: 0');
  const html = renderTab('docs', { ...docsList({ v }), sub: 'guarantors', guarantors: G }, {});
  const row = id => html.match(new RegExp(`<tr class="dguar" id="dguar-[a-z]+-${id}">[^]*?</tr>`))[0];
  assert.match(row('PH-no-stash'), /data-k="state"><span class="chip [a-z]+">watch</);
  assert.match(row('PH-no-stash'), /would have stopped 3 in 30 days/);
  assert.match(row('PH-lost'), /data-k="state"><span class="chip [a-z]+">gone</);
  assert.match(row('H-push-main'), /data-k="state"><span class="chip [a-z]+">off</);
  // "a new finding holds the lane's merge" stood beside "watch": such a check holds nothing
  const stops = id => row(id).match(/data-k="stops">([^<]*)</)[1];
  assert.deepEqual(['PH-own', 'PH-no-stash', 'H-push-main', 'PH-lost'].map(stops), ['the scope hook refuses the act and tells the run why', 'nothing while in watch; when on: git stash is refused: its list is shared by every worktree',
    'nothing while off; when on: the scope hook refuses the act and tells the run why', 'nothing: the check is gone']);
  // the switch: a PH- row on <-> watch, a built-in one on <-> off, a slop rule on <-> watch (slop-rules-ui S2: the same act, the route's slop branch); a gone one none
  assert.match(row('PH-no-stash'), /data-act="guarantor-switch" data-id="PH-no-stash" data-from="watch" data-to="on"/);
  assert.match(row('PH-own'), /data-act="guarantor-switch" data-id="PH-own" data-from="on" data-to="watch"/);
  assert.match(row('H-tests-browser'), /data-act="guarantor-switch" data-id="H-tests-browser" data-from="on" data-to="off"/);
  assert.doesNotMatch(row('PH-lost'), /guarantor-switch/);
  const tip = id => row(id).match(/<button [^>]*title="([^"]*)"/)[1];
  assert.equal(tip('PH-own'), 'switch PH-own watch: one file and one decision with your why; it keeps recording what it would have stopped');
  assert.equal(tip('H-tests-browser'), 'switch H-tests-browser off: one file and one decision with your why; off, it records nothing', 'a built-in hook that is off is not asked at all');
  assert.match(row('K2'), /data-act="guarantor-switch" data-id="K2" data-from="on" data-to="watch"/);
  const inWatch = { rows: [], findings: [], rules: { advisories: [], cards: [], rules: [{ ...v.rules.rules.at(-1), register: { class: 'mechanical', guarantor: { kind: 'slop', ids: ['K2'] }, how: null, on: false, ids: [{ id: 'K2', on: false, gone: false, mode: 'watch' }] } }] } }, w = guarantorsPart(inWatch).guarantors[0];
  assert.deepEqual([w.state, w.to, w.what], ['watch', 'on', "nothing while in watch; when on: a new finding holds the lane's merge"], 'a slop rule in watch (shadow) reads watch and switches on');
  const rules = renderTab('docs', { ...docsList({ v: inWatch }), sub: 'rules', rules: rulesPart(inWatch) }, {});
  assert.match(rules, /id="drule-D-k">[^]*?>slop · watch<\/span> <span class="small mono">K2</, 'the Rules row says watch too, not off');
  assert.match(rules.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), / 1 rules with no guarantor that is on /);
  // a register row that names the kind of check it needs and no check read "hook · off", as if a hook were switched off
  const bare = { rows: [], findings: [], rules: { advisories: [], cards: [], rules: ['hook', 'slop'].map(kind => rule(`D-no-${kind}`, { class: 'unchecked', guarantor: { kind, ids: [] }, how: 'nothing refuses it in a run today', on: false, ids: [] })) } };
  const cells = v => Object.fromEntries([...renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: rulesPart(v) }, {}).matchAll(/id="drule-([^"]*)"[^]*?data-k="guarantor">([^]*?)<\/td>/g)].map(m => [m[1], m[2].replace(/<[^>]+>/g, '')]));
  assert.deepEqual(cells(bare), { 'D-no-hook': 'none needs a hook', 'D-no-slop': 'none needs a slop rule' });
  assert.equal(rulesPart(bare).counts.unchecked, 2);
  assert.deepEqual(cells(v), { 'D-lost': 'hook · gone PH-lost', 'D-no-stash': 'hook · watch PH-no-stash', 'D-scope': 'hook · off H-push-main', 'D-browser': 'hook · on H-tests-browser', 'D-k': 'slop · on K2', 'D-own': 'hook · on PH-own' });
});

// every row said "last fired: not measured", and a hook that had stopped 25 commands said "none in 30 days": the scope refusals and the stored slop
// checks hold both numbers. K2: a finding that came to main as it was is none, as on Docs > Rules (one rule's check said 97 here and 11 there)
test('Guarantors: what a check stopped or found in 30 days and when last, from the refusals and the stored checks; "not measured" only for one that leaves no record', async () => {
  const f = await fixture({ dash: { insTtlMs: 864e5 } });
  try {
    const now = Date.now(), ago = d => new Date(now - d * 864e5).toISOString(), lines = (file, xs) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, xs.map(x => JSON.stringify(x) + '\n').join('')); };
    const at = { path: 'C:/p/CLAUDE.md', line: 3, row: 'r-root', kind: 'repo' }, rule = (kind, id, x = { on: true }) => ({ id: `D-${id}`, text: id, home: at, homes: [at], enforcement: { kind, target: id }, repeats: 0, state: 'enforced',
      register: { class: 'mechanical', guarantor: { kind, ids: [id] }, how: null, on: !!x.on, ids: [{ id, on: false, gone: false, ...x }] } });
    const v = { rows: [], findings: [], rules: { advisories: [], cards: [], rules: [rule('hook', 'H-tests-direct'), rule('hook', 'H-full-suite'), rule('hook', 'PH-own', { mode: 'watch' }), rule('slop', 'K16'), rule('slop', 'K2'), rule('slop', 'K22', { mode: 'watch' }), rule('test', 'tests/x.test.mjs')] } };
    fs.writeFileSync(insViewFile(f.pa.state), JSON.stringify({ v, paras: [], ages: [], at: ago(0), hash: 'h' }));
    const no = (rule, d, x = {}) => ({ at: ago(d), run: 'RUN-7', lane: 'gen', tool: 'Bash', target: 'node --test', rule, why: 'x', ...x });
    lines(refusalsFile(f.pa.state), [no('H-tests-direct', 40), no('H-tests-direct', 12), no('PH-own', 5, { watch: true }), no('H-tests-direct', 3), no(undefined, 1)]);
    const check = (d, ...fps) => ({ branch: 'norn/a/gen', lane: 'gen', run: 'RUN-8', at: ago(d), findings: fps.map(fp => ({ rule: 'K16/shim', level: 'BLOCK', fp, new: true })) });
    const landed = (d, ...fps) => ({ ...check(d), branch: 'feat/landed', findings: [...fps.map(fp => ({ rule: 'K2', level: 'BLOCK', fp, new: true })), { rule: 'K22', level: 'BLOCK', fp: 'seen', new: true, shadow: true }] });
    lines(slopLogs(f.pa.state).checks, [check(9, 'one'), landed(9, 'fixed', 'in-1', 'in-2'), check(8, 'one', 'two'), landed(7, 'in-1', 'in-2'), check(2, 'one')]);
    fs.writeFileSync(path.join(f.pa.state, 'branches.json'), JSON.stringify({ at: ago(1), refs: [{ name: 'feat/landed', merged: true }] }));
    const html = renderTab('docs', { ...docsList({ v }), sub: 'guarantors', ...(await f.get('/api/docs?project=kestrel&part=guarantors')).data }, { now });
    const said = id => { const tr = html.split('<tr class="dguar"').find(x => x.includes(`>${id}</span>`)), cell = k => tr.match(new RegExp(`data-k="${k}">([^]*?)</td>`))?.[1].replace(/<[^>]+>/g, ''); return [cell('stopped'), cell('last fired')]; };
    assert.deepEqual(said('H-tests-direct'), ['stopped 2 in 30 days', fmtTime(ago(3), now)]);
    assert.deepEqual(said('H-full-suite'), ['none in 30 days', 'none in 30 days']);
    assert.deepEqual(said('PH-own'), ['would have stopped 1 in 30 days', fmtTime(ago(5), now)]);
    assert.deepEqual(said('K16'), ['2 breaks in 30 days', fmtTime(ago(8), now)], 'a finding seen again counts once');
    assert.deepEqual(said('K2'), ['1 break in 30 days', fmtTime(ago(9), now)], 'the two that came to main as they were stopped nobody');
    assert.deepEqual(said('K22'), ['1 finding in watch in 30 days', fmtTime(ago(9), now)], 'a watching rule holds nothing: what it found came to main, and still counts');
    assert.deepEqual(said('tests/x.test.mjs'), ['not measured', 'not measured']);
  } finally { await f.done(); }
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
  const f = { id: 'A-1', check: 14, places: [{ file: 'C:/r/CLAUDE.md', line: 3 }, { record: 'DIR-43' }], severity: 'medium', surface: 'emphasis density', why: 'repeats DIR-43 of docs/RULES.md:7', fix: { action: 'bind it per DEC-2' } };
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
  const aud = auditCard({ id: 'AUD-1', severity: 'medium', places: [{ file: 'C:/v/CLAUDE.md', line: 3 }], why: 'repeats DIR-2 of RULES.md', run: 'RUN-b-1', fix: { patch: '' } }, 'p');
  assert.match(aud, /<b>CLAUDE.md:3<\/b> <span class="prose pinline">repeats <a class="rid r-dir" href="#" data-rid="DIR-2" data-project="p">DIR-2<\/a> of <span class="ppath"/, 'an audit card\'s why');
});

// H6c: a register row with no guarantor (register present, guarantor null) - the one row `norn register propose` takes
const freeRule = (v, id) => { const r0 = v.rules.rules[1]; v.rules.rules.push({ ...r0, id, text: `Rule ${id}: keep every temp folder under mkTmp`, enforcement: { kind: 'prose' }, state: 'prose', unregistered: undefined, register: { class: 'mechanical', guarantor: null, how: null, on: false, ids: [] } }); return v; };
const ruleRowOf = (html, id) => html.match(new RegExp(`<tr class="drule" id="drule-${id}">[^]*?</tr>`))?.[0] ?? '';
test('H6c: Propose a guarantor on a register row with no guarantor only; a row with a guarantor shows it as before; an unregistered rule has no act', () => {
  const v = freeRule(freeRule(scan(12), 'D-free'), 'D-free2'), P = rulesPart(v), by = id => P.rules.find(r => r.id === id);
  assert.equal(by('D-free').propose, true); assert.equal(by('D-free').g, undefined);
  assert.equal(by('D-rule-0').propose, undefined, 'a row with a guarantor'); assert.equal(by('R-00000001').propose, undefined, 'an unregistered rule: no register row to propose for');
  const page = proposals => renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: P, proposals }, {});
  let h = page({});
  assert.match(ruleRowOf(h, 'D-free'), /<button class="lnk small" data-act="rule-propose" data-id="D-free" title="[^"]+">Propose a guarantor<\/button>/);
  assert.doesNotMatch(ruleRowOf(h, 'D-rule-0'), /rule-propose/); assert.match(ruleRowOf(h, 'D-rule-0'), /hook · on/);
  assert.doesNotMatch(ruleRowOf(h, 'R-00000001'), /rule-propose/);
  assert.equal((h.match(/data-act="rule-propose"/g) || []).length, 2, 'one act per free row, nowhere else');
  h = page({ 'D-free': { state: 'queued', run: 'RUN-9' } });   // in flight: the row names its run; the other free row waits (one at a time)
  assert.match(ruleRowOf(h, 'D-free'), /proposing · RUN-9<\/span> queued/); assert.doesNotMatch(ruleRowOf(h, 'D-free'), /rule-propose/);
  assert.match(ruleRowOf(h, 'D-free2'), /data-act="rule-propose" data-id="D-free2" disabled title="RUN-9 is proposing for another rule: one proposal at a time"/);
  h = page({ 'D-free': { state: 'checking', run: 'RUN-9' } });
  assert.match(ruleRowOf(h, 'D-free'), /proposing · RUN-9<\/span> ended: its answer is checked on the next tick/); assert.doesNotMatch(ruleRowOf(h, 'D-free2'), /disabled/);
  h = page({ 'D-free': { state: 'card', id: 'PH-free' } });
  assert.match(ruleRowOf(h, 'D-free'), /data-go="docs" data-gosub="guarantors"[^>]*>proposed PH-free: decide on Guarantors<\/button>/);
  h = page({ 'D-free': { state: 'failed', run: 'RUN-9', why: 'the fixture fails: hit a.py finds nothing' } });
  assert.match(ruleRowOf(h, 'D-free'), /data-act="rule-propose" data-id="D-free"[^]*last proposal RUN-9: failed \(the fixture fails: hit a\.py finds nothing\)/, 'a checked answer with no card: the act again, its why');
});

test('H6c: proposeStates - a kept card wins; else the newest run: in flight, ended unchecked, checked with no card; a filled run and a gone card say nothing', () => {
  const job = (row, checked) => ({ row: { id: row }, ...(checked ? { checked } : {}) });
  const runs = [{ id: 'RUN-1', state: 'finished', end: true, at: '2026-12-01T00:00:00Z', job: job('D-a', { state: 'failed', why: 'no json' }) },
    { id: 'RUN-2', state: 'running', end: false, at: '2026-12-02T00:00:00Z', job: job('D-a') },
    { id: 'RUN-3', state: 'finished', end: true, at: '2026-12-02T00:00:00Z', job: job('D-b') },
    { id: 'RUN-4', state: 'finished', end: true, at: '2026-12-02T00:00:00Z', job: job('D-c', { state: 'not checkable', why: 'a review rule' }) },
    { id: 'RUN-5', state: 'finished', end: true, at: '2026-12-03T00:00:00Z', job: job('D-d', { state: 'card' }) },
    { id: 'RUN-6', state: 'filled', end: false, at: '2026-12-03T00:00:00Z', job: job('D-e') },
    { id: 'RUN-7', state: 'finished', end: true, at: '2026-12-03T00:00:00Z', job: job('D-f', { state: 'card' }) }, { id: 'RUN-8', state: 'queued', at: '2026-12-01T00:00:00Z', job: null }];
  assert.deepEqual(proposeStates(runs, [{ state: 'card', row: { id: 'D-f' }, rule: { id: 'PH-f' } }, { state: 'failed', row: { id: 'D-x' } }]), {
    'D-a': { state: 'running', run: 'RUN-2' }, 'D-b': { state: 'checking', run: 'RUN-3' }, 'D-c': { state: 'not checkable', run: 'RUN-4', why: 'a review rule' }, 'D-f': { state: 'card', id: 'PH-f' } });
});

test('H6c: rule-propose lives in the page\'s one acts table (context-acts.mjs, merged into index.html ACTS): it POSTs { project, row } with no why, drops the Docs part; a refusal shown, the button pressable again', async () => {
  const PAGES = path.join(ROOT, 'engine', 'dash', 'pages'), owners = fs.readdirSync(PAGES).filter(f => f.endsWith('-acts.mjs') && fs.readFileSync(path.join(PAGES, f), 'utf8').includes("'rule-propose':"));
  assert.deepEqual(owners, ['context-acts.mjs'], 'the act in one acts module');
  const acts = pageActions({ count() {} });
  const seen = [], errs = [], S = { project: 'kestrel', parts: { docs: { key: 'k', data: {} } } }; let renders = 0, answer = Promise.resolve({ ok: true, run: 'RUN-9' });
  const c = { S, post: (u, b) => { seen.push([u, b]); return answer; }, err: m => errs.push(m), render: () => { renders++; } }, b = { dataset: { id: 'D-free' }, disabled: false };
  await acts['rule-propose'](b, c);
  assert.deepEqual(seen, [['/api/docs/propose', { project: 'kestrel', row: 'D-free' }]]); assert.equal(S.parts.docs, undefined, 'the Docs part is fetched again'); assert.equal(renders, 1); assert.deepEqual(errs, []);
  answer = Promise.reject(new Error('proposal run RUN-9 is queued: one proposal at a time, start this one after it')); b.disabled = false;
  await acts['rule-propose'](b, c);
  assert.match(errs[0], /RUN-9 is queued: one proposal at a time/); assert.equal(b.disabled, false); assert.equal(renders, 1);
});

// the phone (CI: policy.tests.browser): a stored scan with free register rows, one proposal queued - the Rules rows stack, the act and the
// in-flight row stay inside 390 px and nothing scrolls sideways
test('H6c: at 390 px the Rules rows with the act and a proposal in flight do not scroll sideways', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture({ dash: { insTtlMs: 864e5 } }); let pg;
  try {
    const v = freeRule(freeRule(scan(40), 'D-free'), 'D-a-rather-long-register-row-id-that-must-wrap-on-a-phone');
    fs.writeFileSync(insViewFile(f.pa.state), JSON.stringify({ v, paras: [], ages: [], at: new Date().toISOString(), hash: 'h' }));
    const brief = path.join(f.pa.state, 'fixer', 'G-D-free-20261206T000000000.brief.md');
    fs.mkdirSync(path.dirname(brief), { recursive: true }); fs.writeFileSync(brief, '# brief\n'); fs.writeFileSync(brief.replace(/\.brief\.md$/, '.job.json'), JSON.stringify({ kind: 'guarantor', row: { id: 'D-free' } }));
    record(f.pa.state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'audit', executor: 'fake', lane: 'fixall', stage: 'guarantor', brief } });
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=docs&sub=rules`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'docs' && !!document.querySelector('#drule-D-free .dprop-run') && !!document.querySelector('#docs-rules-table [data-act=rule-propose]')`, 90000), 'the in-flight row and the act');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll');
    assert.ok(await pg.ev(`[...document.querySelectorAll('#docs-rules-table [data-act=rule-propose], #docs-rules-table .dprop-run')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.width > 0; })`), 'the act and the run inside the screen');
  } finally { await pg?.close(); await f.done(); }
});
