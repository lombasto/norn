// "Curate this file" (the Docs reader's head): one tap = one decision and one order, whose ONE read-only run the tick starts by code; the run drafts the
// file's whole change and edits nothing, and its result waits on ONE card in the Inbox (Apply all, Skip this file, Discard). Here: when that run
// starts, its brief, its answer checked against the files as they are, the card, the owner's verdict. Sandbox only (temp folders, the shared
// dashboard fixture, a private headless browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { curationOf, curateGuard, curateBrief, curationFile, writeCuration, CURATE_RULINGS, startsNow, tickFix, fixResult, fixCards, verdictText, hunkMisfit, answerPrompt } from '../engine/lib/fixer.mjs';
import { sectionsOf, keepSection } from '../engine/lib/instructions.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { inboxPanel, curationCard } from '../engine/dash/pages/inbox.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const fwd = s => s.split(path.sep).join('/'), at = n => `2026-11-17T06:0${n}:00Z`;
const order = (n = 9, state = 'active') => ({ id: `DIR-${n}`, kind: 'directive', state, created: at(0), data: { curate: 'CLAUDE.md', fixall: 'DEC-1', text: 'Curate CLAUDE.md' } });
const run = (n, dir, state, outcome) => ({ id: `RUN-${n}`, kind: 'run', state, created: at(n), updated: at(n), ...(outcome ? { end: { outcome } } : {}), data: { lane: 'fixall', stage: 'fixer', kind: 'audit', brief: `/s/fixer/${dir}-${n}.brief.md`, notes: `/s/fixer/${dir}-${n}.md` } });
const fold = (...xs) => Object.fromEntries(xs.map(x => [x.id, x]));
const NOTES = ['### `CLAUDE.md:3` - medium - rewrite', '```diff', '--- a/CLAUDE.md', '+++ b/CLAUDE.md', '@@ -2,2 +2,2 @@', ' x', '-old', '+new', '```',
  '### `AGENTS.md:9` - medium - remove', '```diff', '--- a/AGENTS.md', '+++ b/AGENTS.md', '@@ -8,2 +8,1 @@', ' y', '-gone', '```', 'Result: drafted'].join('\n');
const FILES = { 'CLAUDE.md': 'x\r\nx\r\nold\r\n', 'AGENTS.md': 'y\n'.repeat(8) + 'gone\n' }, readFile = f => FILES[path.basename(f)] ?? null;
const cardsOf = (notes, more = {}) => fixCards(fold(order(), run(1, 'DIR-9', 'exited', 'done')), { readNotes: () => notes, root: '/r', readFile, ...more });
const inInbox = card => inboxPanel('needs', { items: [{ type: 'fixresult', id: card.run, project: 'kestrel', card, created: at(9) }] }, { project: 'kestrel', now: Date.parse(at(9)) });

test('an order starts one run; a run that crashed starts again, twice at most; a finished, live or closed one starts nothing', () => {
  const starts = (...runs) => startsNow(order(), fold(order(), ...runs)), crash = n => run(n, 'DIR-9', 'exited', 'crash');
  assert.deepEqual([starts(), starts(run(1, 'DIR-9', 'queued')), starts(run(1, 'DIR-9', 'running')), starts(run(1, 'DIR-9', 'exited', 'done'))], [true, false, false, false]);
  assert.deepEqual([starts(crash(1)), starts(crash(1), crash(2)), starts(crash(1), crash(2), crash(3))], [true, true, false]);
  assert.equal(starts(run(1, 'DIR-8', 'exited', 'done')), true, 'another order\'s run is not its own');
  assert.equal(startsNow(order(9, 'done'), {}), false);
  assert.equal(startsNow({ ...order(), data: { fixall: 'DEC-1', findings: ['I-1'] } }, {}), false, 'an old Fix all order starts nothing');
});

test('the tick: one detached `norn fix start DIR-n --queue` per order with its file; a stamp stops a second; another order\'s run holds the lane', async () => {
  const state = mkTmp('curate-tick-'), calls = [], spawnFn = (exe, args) => { calls.push(args); return { pid: 7 }; }, p = { name: 'kestrel', file: 'C:/x/kestrel.json' }, items = fold(order());
  const tick = (now, its = items) => tickFix(p, state, { metaCmd: 'norn.mjs', items: its, spawnFn, ...(now ? { now } : {}) });
  assert.deepEqual(tick(), [], 'no curation file yet: nothing');
  await writeCuration(state, 'DIR-9', { file: 'CLAUDE.md' });
  assert.deepEqual(tick(null, fold(order(), run(4, 'DIR-8', 'queued'))), ['fix: DIR-9 waits: fixer RUN-4 is queued (one fixer run at a time)']);
  assert.equal(calls.length, 0, 'a doomed start would leave a brief behind');
  assert.equal(tick().length, 1);
  assert.deepEqual(calls[0], ['norn.mjs', 'fix', 'start', 'DIR-9', '--queue', '--project', 'C:/x/kestrel.json', '--state', state]);
  assert.equal(tick().length, 0, 'the stamp: no second start within 5 minutes');
  assert.equal(tick(Date.now() + 6 * 60000).length, 1);
});

/** a project of its own with `n` curation orders -> the command, the orders' ids and what it printed */
function starter({ n = 1, budget = {}, docs = { executor: 'fake', model: 'm-proj', effort: 'low' } } = {}) {
  const root = mkTmp('curate-start-'), state = path.join(root, 'state'), repo = path.join(root, 'repo'), pf = path.join(root, 'kestrel.json'), bf = path.join(root, 'budget.json'), o = [], e = [];
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'kestrel', title: 'K', root: fwd(repo), policy: { lanes: {}, executors: { docs } } })); fs.writeFileSync(bf, JSON.stringify(budget));
  const add = (kind, data) => record(state, { kind, ev: 'create', by: 'dashboard', data }).id;
  const dirs = Array.from({ length: n }, (_, i) => add('directive', { via: 'dashboard', text: `Curate F${i}.md`, curate: `F${i}.md`, fixall: add('decision', { lane: 'fixall', question: 'Curate', choice: 'draft it', why: 'tap' }) }));
  const say = argv => { o.length = 0; e.length = 0; return main([...argv, '--project', pf, '--state', state, '--budget', bf], { META_ROOT: root, META_ROLE: 'owner', META_NO_TICK: '1' }, s => o.push(s), s => e.push(s)); };
  const cur = file => ({ file, days: 14, why: 'why', sections: [], findings: [] });
  return { state, dirs, add, say, o, e, keep: async i => writeCuration(state, dirs[i], cur(`F${i}.md`)), briefs: () => fs.readdirSync(path.join(state, 'fixer')).filter(f => f.endsWith('.brief.md')) };
}
test('norn fix start: the project\'s own docs class; it says why nothing starts, and refuses an order that is no curation or has no file', async () => {
  const w = starter(), [dir] = w.dirs, plain = w.add('directive', { text: 'plain', via: 'dashboard' });
  assert.equal(w.say(['fix', 'start', plain]), 2); assert.match(w.e.join('\n'), /DIR-\d+ is no "Curate this file" order/);
  assert.equal(w.say(['fix', 'start', dir]), 2); assert.match(w.e.join('\n'), /no curation file[^]*the tap on "Curate this file" writes it/);
  await w.keep(0);
  assert.equal(w.say(['fix', 'start', dir]), 0, w.e.join(' '));
  assert.match(w.o.join('\n'), new RegExp(`RUN-\\d+ fixer of ${dir}: curate F0\\.md, read-only, docs class \\(fake m-proj low\\)`));
  record(w.state, { kind: 'directive', ev: 'done', id: dir, by: 'checkin', data: { refs: [loadState(w.state).items[dir].data.fixall] } });
  assert.equal(w.say(['fix', 'start', dir]), 0); assert.match(w.o.join('\n'), /nothing to start \((RUN-\d+ is \w+|the directive is done)\)/);
});

test('norn fix start: another order\'s run queued = refused before its brief is written', async () => {
  // no worker slot: --queue starts at once when no gate is shut, and the free memory of a busy machine is one of the gates
  const w = starter({ n: 2, budget: { max_claude_workers: 0 } }); await w.keep(0); await w.keep(1);
  assert.equal(w.say(['fix', 'start', w.dirs[0], '--queue']), 0, w.e.join(' ')); assert.match(w.o.join('\n'), /QUEUED RUN-\d+ fixer of/);
  assert.equal(w.briefs().length, 1);
  assert.equal(w.say(['fix', 'start', w.dirs[1], '--queue']), 2); assert.match(w.e.join('\n'), new RegExp(`${w.dirs[1]}: fixer RUN-\\d+ is queued \\(one fixer run at a time\\)`));
  assert.equal(w.briefs().length, 1, 'the refused start wrote no brief');
});

test('the brief of one file: its section table, every finding with all its places and their lines now, the owner\'s rulings, what never moves', () => {
  const text = ['# Repo', 'intro', '## Rules', 'never push main', 'run the tests', '## Hard stops', 'stop on a red build', '## State on 12 November 2026', ...Array.from({ length: 6 }, (_, i) => `- done ${i}`)].join('\n') + '\n';
  const files = { 'C:/r/sub/CLAUDE.md': text, 'C:/r/RULES.md': 'a\nb\nnever push main\nc\n' }, read = f => files[f.replace(/\\/g, '/')] ?? null;
  const cur = curationOf({ path: 'C:\\r\\sub\\CLAUDE.md', text, lines: 14, tokens: 300, loads_day: 26, tokens_day: 7800, sections: sectionsOf(text), measures: { days: 14, sections: [[1, 10, 3, null], [3, 30, 40, 0], [6, 20, 5, null], [8, 240, 22, 1]] },
    findings: [{ id: 'I-twice', surface: 'same rule in 2 places', why: 'said twice', fix: { action: 'keep one home' }, places: [{ file: 'C:/r/sub/CLAUDE.md', line: 4 }, { file: 'C:/r/RULES.md', line: 3 }] },
      { id: 'I-hist', why: 'history line', places: [{ file: 'C:/r/sub/CLAUDE.md', line: 9 }] }, { id: 'I-nowhere', why: 'no place', places: [] }] }, { keep: (s, t) => keepSection(t, s) });
  assert.equal(cur.file, 'C:/r/sub/CLAUDE.md');
  assert.deepEqual(cur.sections.map(s => [s.line, s.title, s.tokens, s.share, s.age, s.cold, !!s.keep]),
    [[1, 'Repo', 10, 3, 3, null, false], [3, 'Rules', 30, 10, 40, 0, false], [6, 'Hard stops', 20, 7, 5, null, true], [8, 'State on 12 November 2026', 240, 80, 22, 1, false]]);
  assert.deepEqual(cur.findings.map(x => x.id), ['I-twice', 'I-hist'], 'a finding with no place in a file has nothing to change');
  const b = curateBrief({ project: 'k', dir: 'DIR-9', dec: 'DEC-1', cur: JSON.parse(JSON.stringify(cur)), root: 'C:/r', readFile: read });   // as its file keeps it
  assert.match(b, /^# Curate sub\/CLAUDE\.md - k, DIR-9 \(approved by DEC-1\)/); assert.match(b, /You are READ-ONLY: draft every change, edit nothing\./); assert.match(b, /EXACT CONTEXT/); assert.match(b, /Result: skipped: <why>/);
  for (const r of CURATE_RULINGS) assert.ok(b.includes(r), `the ruling: ${r.slice(0, 20)}`);
  assert.match(b, /- L8-14 "State on 12 November 2026" · 240 tokens · 80% · 22 d · cold · may move/);
  assert.match(b, /- L3-5 "Rules" · 30 tokens · 10% · 40 d · warm · may move/);
  assert.match(b, /- L6-7 "Hard stops" · 20 tokens · 7% · 5 d · not measurable · NEVER MOVE \(it is in a hard-stop \/ safety section \(Hard stops\)\): trim in place/);
  assert.match(b, /- I-twice: said twice fix: keep one home\n {6}at: sub\/CLAUDE\.md:4, RULES\.md:3\n {6}lines now at sub\/CLAUDE\.md:4:\n[^]* {8}4\| never push main[^]*lines now at RULES\.md:3:\n[^]* {8}3\| never push main/);
  assert.match(b, /- I-hist: history line\n {6}at: sub\/CLAUDE\.md:9\n {6}lines now at sub\/CLAUDE\.md:9:/);
  // the run gets a pointer to the brief, never the brief itself: a Windows command line holds about 32,000 characters
  const pr = answerPrompt('C:\\s\\fixer\\DIR-9-1.brief.md'); assert.match(pr, /^Read C:\/s\/fixer\/DIR-9-1\.brief\.md /); assert.ok(pr.length < 400);
});

test('the lines the brief quotes: a finding\'s own line whole, a long line beside it cut, three places at most, the rest named', () => {
  const brief = (places, read) => curateBrief({ project: 'k', dir: 'DIR-9', dec: 'DEC-1', root: 'C:/r', cur: { file: 'C:/r/M.md', days: 14, why: 'w', sections: [], findings: [{ id: 'I-1', why: 'w', places }] }, readFile: read });
  const b = brief([{ file: 'C:/r/M.md', line: 1 }], () => `${'v'.repeat(2000)}\n${'w'.repeat(2000)}`);
  assert.match(b, / 1\| v{2000}\n/, 'cut, the run cannot quote it, and it skipped 10 of 40 findings');
  assert.match(b, / 2\| w{300}… \[cut: 1700 more chars: Read line 2 in the file to quote it whole\]/);
  const c = brief([1, 2, 3, 4].map(n => ({ file: 'C:/r/M.md', line: n })), () => 'a\nb\nc\nd\n');
  assert.match(c, /lines now at M\.md:3:/); assert.doesNotMatch(c, /lines now at M\.md:4:/); assert.match(c, /\(1 more place\(s\) not quoted: Read them in their files\)/);
});

test('the owner\'s home files, Norn\'s prompts and role files need the owner\'s own tap; a project file does not', () => {
  assert.equal(curateGuard({ path: 'C:/r/CLAUDE.md' }), null);
  assert.match(curateGuard({ machine_only: true }), /owner's own home file/); assert.match(curateGuard({ norn_file: true }), /Norn's prompts/); assert.match(curateGuard({ generated: true }), /role file/);
});

test('hunkMisfit says why a hunk does not apply: wrong line, wrong counts, a line not as quoted, no file; a new file never overwrites one', () => {
  const f = 'a\nb\nc\nd\n', p = (h, ...l) => ['--- a/f', '+++ b/f', h, ...l].join('\n'), made = (h, ...l) => ['--- /dev/null', '+++ b/x.md', h, ...l].join('\n');
  assert.equal(hunkMisfit(p('@@ -2,2 +2,2 @@', ' b', '-c', '+C'), f), null);
  assert.equal(hunkMisfit(p('@@ -1,2 +1,2 @@', ' b', '-c', '+C'), f), 'the old lines are at line 2, not 1');
  assert.match(hunkMisfit(p('@@ -2,3 +2,2 @@', ' b', '-c', '+C'), f), /^the @@ header counts 3 old and 2 new line\(s\), the hunk has 2 and 2$/);
  assert.match(hunkMisfit(p('@@ -2,2 +2,2 @@', ' b', '-cc', '+C'), f), /^line 3 is not as the hunk quotes it/);
  assert.equal(hunkMisfit(p('@@ -2,2 +2,2 @@', ' b', '-c', '+C'), null), 'the file is not there');
  assert.equal(hunkMisfit(made('@@ -0,0 +1,1 @@', '+a'), null), null);
  assert.match(hunkMisfit(made('@@ -0,0 +1,1 @@', '+a'), 'there'), /the file is there/); assert.match(hunkMisfit(made('@@ -0,0 +1,2 @@', '+a'), null), /2 "\+" line\(s\)/);
});

test('the answer: ready with a hunk that applies; declined when it changes nothing and says why; else failed', () => {
  const of = (t, read = f => readFile(f)) => { const r = fixResult(t, { readFile: read }); return [r.state, r.why, r.hunks.map(h => h.applies)]; };
  assert.deepEqual(of(NOTES), ['ready', null, [true, true]]);
  assert.deepEqual(of(NOTES, () => null), ['failed', 'no hunk applies', [false, false]]);
  assert.deepEqual(of('I read it whole.\n\nResult: skipped: every worker reads RULES.md whole'), ['declined', 'every worker reads RULES.md whole', []]);
  assert.deepEqual(of('**Result:** skipped: `x` stays'), ['declined', '`x` stays', []]);
  assert.deepEqual(of('Result: drafted'), ['failed', 'no parsable hunk', []], 'it meant to change something');
  assert.deepEqual(of('Result: skipped'), ['failed', 'no parsable hunk', []], 'no reason, no decline');
});

test('the card: one per ended run without a verdict; what applies is counted, what does not says why and stays out of Apply all', () => {
  const [c] = cardsOf(NOTES);
  assert.deepEqual([c.run, c.directive, c.dec, c.curate, c.state, c.n, c.bad, c.files.map(f => [f.file, f.n])], ['RUN-1', 'DIR-9', 'DEC-1', 'CLAUDE.md', 'ready', 2, 0, [['CLAUDE.md', 1], ['AGENTS.md', 1]]]);
  const page = inInbox(c);
  assert.equal((page.match(/class="fxcard/g) || []).length, 1); assert.match(page, /id="inbox-fixer"[^]*<b>Curation of CLAUDE\.md<\/b> <span class="small mute">RUN-1 · DIR-9 · DEC-1 · 2 hunks in 2 files/);
  for (const f of ['CLAUDE.md', 'AGENTS.md']) assert.match(page, new RegExp(`data-act="fx-skip"[^>]*data-file="${f}"`));
  for (const t of ['-old', '+new', '-gone']) assert.ok(page.includes(t), t);
  assert.match(page, /data-act="fixresult"[^>]*data-choice="apply"[^>]*>Apply all <span[^>]*>2</); assert.match(page, /data-choice="discard"[^>]*>Discard</);
  // a hunk with no context line beside a good one
  const [d] = cardsOf(NOTES.replace('@@ -8,2 +8,1 @@\n y\n', '@@ -9,1 +8,0 @@\n')), html = inInbox(d);
  assert.deepEqual([d.state, d.n, d.bad, d.files[1].hunks[0].why], ['ready', 1, 1, 'no context line (git apply refuses a zero-context hunk)']);
  assert.match(html, /Apply all <span[^>]*>1</); assert.match(html, /does not apply<\/span> <span class="prose pinline">no context line/); assert.match(html, /1 hunk does not apply/);
  assert.match(verdictText(d, { choice: 'apply' }), /: 1 hunk\(s\) in CLAUDE\.md\.[^]*leave the block\(s\) that do not apply \(AGENTS\.md:9\)/);
  // decided: the card leaves
  const verdict = { id: 'DEC-3', kind: 'decision', state: 'in-force', created: at(8), data: { lane: 'fixall-result', directive: 'DIR-9', run: 'RUN-1', choice: 'apply' } };
  assert.equal(fixCards(fold(order(), run(1, 'DIR-9', 'exited', 'done'), verdict), { readNotes: () => NOTES, root: '/r', readFile }).length, 0);
});

test('two hunks of one file are ONE diff; a moved block\'s new home is a file of its own', () => {
  const notes = [NOTES.split('### `AGENTS')[0].trim(), '### `CLAUDE.md:1` - low - rewrite', '```diff', '--- a/CLAUDE.md', '+++ b/CLAUDE.md', '@@ -1,2 +1,2 @@', '-x', '+X', ' x', '```',
    '### `docs/state.md:1` - medium - rewrite', '```diff', '--- /dev/null', '+++ b/docs/state.md', '@@ -0,0 +1,2 @@', '+# State', '+- done 0', '```'].join('\n');
  const [c] = cardsOf(notes), html = curationCard(c, 'k'), f0 = html.match(/<div class="fxfile" data-file="CLAUDE\.md"[^]*?<div class="fxfile"/)?.[0] ?? '';
  assert.deepEqual([c.n, c.files.map(f => [f.file, f.hunks.length])], [3, [['CLAUDE.md', 2], ['docs/state.md', 1]]]);
  assert.equal((f0.match(/class="[^"]*fxdiff/g) || []).length, 1); assert.match(f0, /the whole change: 2 hunks/); assert.equal((f0.match(/\+\+\+ b\/CLAUDE\.md/g) || []).length, 1, 'one header');
  assert.match(f0, /@@ -2,2 \+2,2 @@[^]*@@ -1,2 \+1,2 @@/, 'both hunks in it');
});

test('a run that changed nothing: declined says its reason and is closed, failed can only be discarded', () => {
  const [no] = cardsOf('Result: skipped: moving the hard stops out of RULES.md is unsafe'), a = inInbox(no), [bad] = cardsOf('I could not read it.'), b = inInbox(bad);
  assert.deepEqual([no.state, bad.state], ['declined', 'failed']);
  assert.match(a, />declined<\/span>/); assert.match(a, /moving the hard stops out of/); assert.match(a, /data-choice="discard"[^>]*data-declined="1"[^>]*>Close</);
  assert.match(b, /failed: no parsable hunk/); assert.match(b, /Curate this file \(Docs\) starts a new run/);
  for (const html of [a, b]) assert.doesNotMatch(html, /data-choice="apply"/);
  assert.equal(verdictText(bad, { choice: 'discard' }), null, 'a discard asks nobody for anything');
});

test('the dashboard: one tap = ONE decision + ONE order; its run is read-only and its card decides once; Apply asks for the kept files and closes the order', { timeout: 240000 }, async () => {
  const f = await fixture({ project: { policy: { lanes: {}, executors: { docs: { executor: 'fake', model: 'm', effort: 'low' } } } } });   // a fake docs executor: norn fix start needs no claude here
  try {
    const S = f.pa.state, docs = async q => (await f.get(`/api/docs?project=kestrel${q}`)).data, curate = b => f.post('/api/curate', { project: 'kestrel', ...b });
    let d = await docs(''); for (let i = 0; d.pending && i < 1200; i++) { await new Promise(r => setTimeout(r, 100)); d = await docs(''); }
    let prompt = null;
    for (const r of d.groups.flatMap(g => g.rows).filter(x => x.exists !== false && !/^doc-/.test(x.key))) { const x = (await docs(`&part=file&file=${r.key}`)).doc; if (x.norn_file) { prompt = x; break; } }
    assert.ok(prompt, 'the fixture scan lists one of Norn\'s prompts');
    const bytes = fs.readFileSync(prompt.path), of = kind => Object.values(loadState(S).items).filter(i => i.kind === kind), count = () => of('decision').length + of('directive').length, n0 = count();
    const no = await curate({ file: prompt.key });
    assert.equal(no.status, 403, JSON.stringify(no.data)); assert.match(no.data.error, /one of Norn's prompts: it is curated only on your own tap/); assert.equal(count(), n0, 'refused: nothing written');
    const yes = await curate({ file: prompt.key, tap: true }); assert.equal(yes.status, 200, JSON.stringify(yes.data));
    const dec = loadState(S).items[yes.data.id], dir = loadState(S).items[yes.data.directive];
    assert.equal(count(), n0 + 2);
    assert.deepEqual([dec.data.lane, dec.data.tap, dec.data.curate, dir.data.curate, dir.data.fixall], ['fixall', "one of Norn's prompts", fwd(prompt.path), fwd(prompt.path), dec.id]);
    assert.match(dec.data.why, /approves ONE read-only run \(docs work: fake m low;[^]*edits nothing; it lands only on Apply/);
    const cur = JSON.parse(fs.readFileSync(curationFile(S, dir.id), 'utf8'));
    assert.deepEqual([cur.sections.length, cur.findings.length], [prompt.sections.length, prompt.findings.filter(x => x.id && x.places?.length).length], 'its sections, and every finding with a place');
    const again = await curate({ file: prompt.key, tap: true }); assert.deepEqual([again.status, again.data.again, again.data.directive], [200, true, dir.id], 'a second tap: the order it has');
    assert.equal((await curate({ file: 'doc-0' })).status, 200, 'a project doc needs no tap of its own'); assert.equal((await curate({ file: 'doc-1' })).status, 404, 'a missing doc');
    // the run, started as the tick starts it (no worker slot: it stays queued)
    fs.writeFileSync(f.budgetFile, JSON.stringify({ max_claude_workers: 0 }));
    const o = [], e = [];
    assert.equal(main(['fix', 'start', dir.id, '--queue', '--project', path.join(f.root, 'projects', 'kestrel.json'), '--state', S, '--budget', f.budgetFile], { META_ROOT: f.root, META_ROLE: 'owner', META_NO_TICK: '1' }, s => o.push(s), s => e.push(s)), 0, e.join(' '));
    const queued = o.join('\n').match(/QUEUED (RUN-\d+) fixer of/)?.[1]; assert.ok(queued, o.join('\n'));
    const r = loadState(S).items[queued].data; assert.equal(fs.readFileSync(r.brief, 'utf8'), curateBrief({ project: 'kestrel', dir: dir.id, dec: dec.id, cur, root: f.pa.root }));
    // its end: one card, checked against the files as they are at each look
    for (const [n, t] of Object.entries(FILES)) fs.writeFileSync(path.join(f.pa.root, n), t);
    fs.writeFileSync(r.notes, NOTES);
    const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { lane: r.lane, stage: r.stage, kind: 'audit', executor: 'fake', brief: r.brief, notes: r.notes, from_queue: queued } }).id;   // as the fill starts it
    record(S, { kind: 'run', ev: 'fill', id: queued, by: 'launcher', data: { next: id } }); record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0 } });
    const cards = async () => (await f.get('/api/inbox?project=kestrel')).data.items.filter(x => x.type === 'fixresult').map(x => x.card);
    assert.deepEqual((await cards()).map(c => [c.run, c.state, c.n]), [[id, 'ready', 2]]);
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), 'rewritten since\n'); fs.writeFileSync(path.join(f.pa.root, 'AGENTS.md'), 'rewritten since\n');
    assert.deepEqual((await cards()).map(c => [c.state, c.why]), [['failed', 'no hunk applies']]);
    for (const [n, t] of Object.entries(FILES)) fs.writeFileSync(path.join(f.pa.root, n), t);
    const tap = b => f.post('/api/fixresult', { project: 'kestrel', run: id, ...b });
    const ap = await tap({ choice: 'apply', skip: ['AGENTS.md'] }); assert.equal(ap.status, 200, JSON.stringify(ap.data));
    const it = loadState(S).items, v = it[ap.data.id], todo = it[ap.data.directive];
    assert.deepEqual([v.data.lane, v.data.choice, v.data.run, v.data.skipped_files], ['fixall-result', 'apply', id, ['AGENTS.md']]);
    assert.match(todo.data.text, new RegExp(`^Apply the fixer hunks of ${id} \\(${dir.id}, ${dec.id}: curate [^)]+\\): 1 hunk\\(s\\) in CLAUDE\\.md\\.[^]*leave AGENTS\\.md as it is`), 'what is left to do is an order of its own');
    assert.deepEqual([it[dir.id].state, it[dir.id].done.refs], ['done', [v.id]], 'its order is closed by the tap that decides');
    assert.equal((await tap({ choice: 'discard' })).status, 409, 'decided once'); assert.deepEqual(await cards(), []);
    assert.ok(fs.readFileSync(prompt.path).equals(bytes), 'Norn itself edited nothing');
  } finally { await f.done(); }
});

test('a phone: the card in the Inbox without sideways scroll, Apply and Discard in reach; Skip this file takes its hunks out of Apply all', { timeout: 240000, skip: skipWhy || false }, async () => {
  const f = await fixture(), S = f.pa.state, fx = path.join(S, 'fixer'), long = 'a long rule line that would push a narrow screen sideways if the diff did not wrap '.repeat(3);
  let pg = null;
  try {
    fs.mkdirSync(fx, { recursive: true }); for (const [n, t] of Object.entries(FILES)) fs.writeFileSync(path.join(f.pa.root, n), t.replace('old', long));
    const dec = record(S, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'fixall', question: 'Curate CLAUDE.md', choice: 'draft it', why: 'tap' } }).id;
    const dir = record(S, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: 'Curate CLAUDE.md', via: 'dashboard', curate: 'CLAUDE.md', fixall: dec } }).id, notes = path.join(fx, `${dir}-1.md`);
    fs.writeFileSync(notes, NOTES.replace('-old', '-' + long));
    const r = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { lane: 'fixall', stage: 'fixer', kind: 'audit', executor: 'fake', brief: path.join(fx, `${dir}-1.brief.md`), notes } }).id;
    record(S, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { outcome: 'done', exit: 0 } });
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`); await pg.ev(`document.querySelector('#needs-btn').click(), true`);   // the cards are the controller window's panel: the needs button opens it
    assert.ok(await pg.until(`document.querySelector('.fxcard [data-choice=apply]')`, 60000), 'the card shows');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390);
    assert.ok(await pg.ev(`['apply', 'discard'].every(c => { const r = document.querySelector('.fxcard [data-choice=' + c + ']').getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.width > 0; })`));
    const kept = () => pg.ev(`document.querySelector('.fxcard [data-choice=apply] .fx-kept').textContent`);
    assert.equal(await kept(), '2');
    const skip = `document.querySelector('.fxcard [data-act=fx-skip][data-file="AGENTS.md"]')`; await pg.ev(`${skip}.click()`);
    assert.equal(await kept(), '1');
    const q = record(S, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'another thing for you', lane: 'gen' } }).id;
    assert.equal(await pg.until(`document.querySelector('#q-${q}') && ${skip}.getAttribute('aria-pressed')`, 60000), 'true', 'the panel drawn again keeps the mark');
    assert.equal(await kept(), '1');
  } finally { await pg?.close(); await f.done(); }
});
