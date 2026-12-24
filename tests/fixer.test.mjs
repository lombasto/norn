// META-UX-BUILD S7 (REPORT meta-ux-plan s.3 "End to end" 3-5, DIR-65 Q2 A): the fixer run of a Fix all directive - its plan (one
// bounded batch per approved run, never more than the tap approved), its generated brief, its answer (audit-format hunks + one line
// per finding) and `rec show` printing a long id list as its first ids + a count. Sandbox only (temp dirs, no live state).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixPlan, fixerBrief, fixerPrompt, fixResult, briefIds, briefRows, fixBatch, runsFor, keepFindings, findingsFile, tickFix, fixCards, fixerAt, verdictText, verdictIds,
  hunkMisfit, curateRow, curateId, curateGuard, CURATE_RULINGS, guarantorBrief, guarantorAnswer, proposalCard, keepProposal, proposalCards, installGuarantor,
  registerDraft, registerBrief, registerAnswer, applyRegisterDraft, registerDraftCard, jobFile, floorPick, unkept } from '../engine/lib/fixer.mjs';
import { guarantorKind } from '../engine/lib/slop/homes.mjs';
import { compileHookRule, hookRules, hookRulesDir, refusalsFile } from '../engine/lib/scope.mjs';
import { loadRegister, registerFile } from '../engine/lib/slop/register.mjs';
import { execFileSync } from 'node:child_process';
import { withDefaults } from '../engine/lib/policy.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fastRepo } from './helpers/git-fast.mjs';

const ids = n => Array.from({ length: n }, (_, i) => `I-c16-${String(i).padStart(3, '0')}`);
function world({ n = 90, runs = 0, decRuns, rest = 0 } = {}) {
  const items = { 'DEC-1': { id: 'DEC-1', kind: 'decision', state: 'in-force', created: '2026-11-17T05:57:00Z', data: { lane: 'fixall', findings: ids(n), ...(decRuns ? { runs: decRuns } : {}) } },
    'DIR-9': { id: 'DIR-9', kind: 'directive', state: 'active', created: '2026-11-17T05:57:01Z', data: { fixall: 'DEC-1', findings: ids(n), text: 'Fix all' } } };
  const briefs = {};
  for (let i = 0; i < runs; i++) {
    const id = `RUN-${i + 1}`, b = `/s/fixer/DIR-9-${i}.brief.md`;
    items[id] = { id, kind: 'run', state: 'ended', created: `2026-11-17T06:0${i}:00Z`, end: { outcome: 'done' }, data: { lane: 'fixall', kind: 'audit', brief: b } };
    briefs[b] = ids(n).slice(i * 40, i * 40 + 40).map(x => `- id: ${x}`).join('\n');
  }
  if (rest) items['DEC-2'] = { id: 'DEC-2', kind: 'decision', state: 'in-force', created: '2026-11-17T07:00:00Z', data: { lane: 'fixall', rest_of: 'DIR-9', runs: rest } };
  return { items, readBrief: r => briefs[r.data.brief] ?? '' };
}

test('the batch lives with the class limits (policy.fixer.batch) and a send of n needs ceil(n / batch) runs', () => {
  assert.equal(fixBatch(withDefaults({}).policy), 40);
  assert.deepEqual([runsFor(1, 40), runsFor(40, 40), runsFor(41, 40), runsFor(302, 40)], [1, 1, 2, 8]);
});

test('plan: no run yet = ONE bounded batch; a directive approved as one run runs ONE batch, then offers the rest as a new tap', () => {
  const w = world(), p0 = fixPlan(w.items['DIR-9'], w.items, { batch: 40, readBrief: w.readBrief });
  assert.deepEqual([p0.approved, p0.next.length, p0.next[0], p0.more], [1, 40, 'I-c16-000', 3], 'a decision without runs approved ONE run (a send made before the runs field)');
  const w1 = world({ runs: 1 }), p1 = fixPlan(w1.items['DIR-9'], w1.items, { batch: 40, readBrief: w1.readBrief });
  assert.equal(p1.next, null, 'never more than the tap approved');
  assert.deepEqual([p1.left.length, p1.more], [50, 2], 'n left: the rest needs m runs');
  const w2 = world({ runs: 1, rest: 2 }), p2 = fixPlan(w2.items['DIR-9'], w2.items, { batch: 40, readBrief: w2.readBrief });
  assert.deepEqual([p2.approved, p2.next[0], p2.next.length], [3, 'I-c16-040', 40], 'the rest tap approves more runs: the next batch starts after the first');
  const w3 = world({ decRuns: 3 }); w3.items['RUN-7'] = { id: 'RUN-7', kind: 'run', state: 'queued', created: '2026-11-17T06:00:00Z', data: { lane: 'fixall', brief: '/s/fixer/DIR-9-x.brief.md' } };
  assert.equal(fixPlan(w3.items['DIR-9'], w3.items, { batch: 40, readBrief: () => '' }).next, null, 'a queued or running fixer run: start nothing');
  const w4 = world(); w4.items['DIR-9'].state = 'done';
  assert.equal(fixPlan(w4.items['DIR-9'], w4.items, { batch: 40 }).next, null, 'a closed directive starts nothing');
});

test('the brief is generated: each id with its file:line, fix sentence, ready patch and picked way; briefIds reads the batch back', () => {
  const rows = [{ id: 'I-1', key: 'instr-c16', places: [{ file: 'C:\\r\\CLAUDE.md', line: 12 }], why: 'history in a rule file', action: 'move the history to a dated note' },
    { id: 'T-S-2', key: 'tighten-superseded', places: [{ file: 'C:/r/AGENTS.md', line: 30 }], why: 'cites DEC-1', action: 'delete it', patch: '@@ -30,1 +29,0 @@\n-old' },
    { id: 'R-3', key: 'rule-drift-claim', places: [{ file: 'C:/r/CLAUDE.md', line: 9 }], why: 'claims', action: 'add or drop' }];
  const b = fixerBrief({ project: 'kestrel', dir: 'DIR-9', dec: 'DEC-1', rows, picks: [{ key: 'rule-drift-claim|call', way: 'Drop the claim' }] });
  assert.match(b, /READ-ONLY/);
  assert.match(b, /- id: I-1\n  file: C:\/r\/CLAUDE\.md:12\n  finding: history in a rule file\n  fix: move the history to a dated note/);
  assert.match(b, /patch \(ready\):\n    @@ -30,1 \+29,0 @@\n    -old/);
  assert.match(b, /- id: R-3[\s\S]*the owner picked: Drop the claim/);
  assert.match(b, /- <id>: drafted` or `- <id>: skipped: <why>/);
  assert.deepEqual(briefIds(b), ['I-1', 'T-S-2', 'R-3']);
});

test('the answer: audit-format hunks + one line per finding; no parsable hunk = failed', () => {
  const text = ['### `CLAUDE.md:12` - medium - rewrite', '```diff', '--- a/CLAUDE.md', '+++ b/CLAUDE.md', '@@ -11,3 +11,3 @@', ' a', '-history 2026-10', '+See notes/history.md.', ' z', '```',
    '### `AGENTS.md:30` - medium - remove', '```diff', '--- a/AGENTS.md', '+++ b/AGENTS.md', '@@ -29,2 +29,1 @@', ' a', '-cites DEC-1', '```',
    '## Findings', '- I-1: drafted', '- `T-S-2`: drafted', '- R-3: skipped: no way picked'].join('\n');
  const files = { 'CLAUDE.md': 'a\n'.repeat(10) + 'a\nhistory 2026-10\nz\n', 'AGENTS.md': 'a\n'.repeat(29) + 'cites DEC-1\n' };
  const r = fixResult(text, ['I-1', 'T-S-2', 'R-3', 'X-4'], { readFile: f => files[f] ?? null });
  assert.equal(r.failed, false);
  assert.deepEqual(r.hunks.map(h => [h.file, h.line, h.applies]), [['CLAUDE.md', 11, true], ['AGENTS.md', 29, true]]);
  assert.match(r.hunks[0].id, /^[0-9a-f]{12}$/);
  assert.deepEqual(r.status.map(s => [s.id, s.state, s.why]), [['I-1', 'drafted', null], ['T-S-2', 'drafted', null], ['R-3', 'skipped', 'no way picked'], ['X-4', 'missing', null]]);
  assert.equal(fixResult('I could not read the files.', ['I-1']).failed, true);
});

test('rec show: a long id list prints as its first ids + a count; --full prints all', () => {
  const state = mkTmp('fixer-show-'), env = { META_STATE: state, META_ROLE: 'owner' }, o = [], e = [];
  const run = argv => main(argv, env, s => o.push(s), s => e.push(s));
  assert.equal(run(['rec', 'add', 'directive', '--text', 'Fix all '.padEnd(1200, 'x'), '--via', 'cli']), 0, e.join('\n'));
  const id = o.join('\n').match(/DIR-\d+/)[0], ev = fs.readdirSync(state).map(f => path.join(state, f)).find(f => /\.jsonl$/.test(f) && fs.readFileSync(f, 'utf8').includes(id));
  const lines = fs.readFileSync(ev, 'utf8').trim().split('\n'), first = JSON.parse(lines[0]);
  first.data.findings = ids(302); fs.writeFileSync(ev, [JSON.stringify(first), ...lines.slice(1)].join('\n') + '\n');
  o.length = 0; assert.equal(run(['rec', 'show', id]), 0, e.join('\n'));
  const short = o.join('\n');
  assert.match(short, /"I-c16-004","\+297 more \(--full prints all\)"/);
  assert.ok(!short.includes('I-c16-005'));
  assert.match(short, /\(\+\d+ chars, --full prints all\)/);
  o.length = 0; assert.equal(run(['rec', 'show', id, '--full']), 0);
  assert.ok(o.join('\n').includes('I-c16-301'));
  const full = o.join('\n');
  assert.ok(short.length * 4 < full.length, `the short show is a fraction of the full one (${short.length} vs ${full.length})`);
});

// ---- the start by code: the findings file the dash keeps, the tick's spawn, `norn fix start`; the result card ----
import { record, loadState } from '../engine/lib/records.mjs';

const tmp = p => mkTmp(p);
const guardRow = (id, extra = {}) => ({ id, type: 'instructions', kind: 'drafts', batch: 'instr-c16|drafts', places: [{ file: 'C:/r/CLAUDE.md', line: 3 }], why: `why ${id}`, action: 'move it', ...extra });

test('keepFindings: the rows of an active fixall directive, once; nothing for a directive without fixall', async () => {
  const state = tmp('fixer-keep-'), w = world({ n: 3 });
  w.items['DIR-5'] = { id: 'DIR-5', kind: 'directive', state: 'active', data: { text: 'plain' } };
  const rows = [guardRow('I-c16-000'), guardRow('I-c16-001', { patch: '@@ -1 +1 @@\n-a\n+b' }), guardRow('I-c16-002', { patch: true }), guardRow('OTHER')];
  assert.deepEqual(await keepFindings(state, w.items, rows), ['DIR-9']);
  const kept = JSON.parse(fs.readFileSync(findingsFile(state, 'DIR-9'), 'utf8')).rows;
  assert.deepEqual(kept.map(r => [r.id, r.key, r.places[0].line, r.patch ?? null]), [['I-c16-000', 'instr-c16|drafts', 3, null], ['I-c16-001', 'instr-c16|drafts', 3, '@@ -1 +1 @@\n-a\n+b'], ['I-c16-002', 'instr-c16|drafts', 3, null]]);
  assert.deepEqual(await keepFindings(state, w.items, rows), [], 'written once');
});

test('tickFix: one detached `norn fix start DIR-n --queue` per directive with a next batch and a findings file; a start stamp stops a second', async () => {
  const state = tmp('fixer-tick-'), w = world({ n: 3 }), calls = [], spawnFn = (exe, args) => { calls.push(args); return { pid: 7 }; };
  const p = { name: 'kestrel', file: 'C:/x/kestrel.json' };
  assert.deepEqual(tickFix(p, state, { metaCmd: 'norn.mjs', items: w.items, spawnFn }), [], 'no findings file yet: nothing');
  await keepFindings(state, w.items, [guardRow('I-c16-000')]);
  assert.equal(tickFix(p, state, { metaCmd: 'norn.mjs', items: w.items, spawnFn }).length, 1);
  assert.deepEqual(calls[0], ['norn.mjs', 'fix', 'start', 'DIR-9', '--queue', '--project', 'C:/x/kestrel.json', '--state', state]);
  assert.equal(tickFix(p, state, { metaCmd: 'norn.mjs', items: w.items, spawnFn }).length, 0, 'the stamp: no second spawn within 5 minutes');
  assert.equal(tickFix(p, state, { metaCmd: 'norn.mjs', items: w.items, spawnFn, now: Date.now() + 6 * 60000 }).length, 1);
  const w1 = world({ n: 3, runs: 1 });
  assert.equal(tickFix(p, tmp('fixer-tick2-'), { metaCmd: 'm', items: w1.items, spawnFn }).length, 0, 'the approved run ran: nothing more');
});

test('tickFix: another directive\'s fixer queued or running holds the lane: no doomed start (no orphan brief), a wait line; it starts once that run ended', async () => {
  const state = tmp('fixer-tick3-'), w = world({ n: 3 }), calls = [], spawnFn = (exe, args) => { calls.push(args); return { pid: 7 }; };
  const p = { name: 'kestrel', file: 'C:/x/kestrel.json' };
  await keepFindings(state, w.items, [guardRow('I-c16-000')]);
  w.items['RUN-4'] = { id: 'RUN-4', kind: 'run', state: 'queued', created: '2026-11-17T06:00:00Z', data: { lane: 'fixall', stage: 'fixer', kind: 'audit', brief: '/s/fixer/DIR-8-x.brief.md' } };
  assert.deepEqual(tickFix(p, state, { metaCmd: 'm', items: w.items, spawnFn }), ['fix: DIR-9 waits: fixer RUN-4 is queued (one fixer run at a time)']);
  assert.equal(calls.length, 0, 'no spawn');
  w.items['RUN-4'].state = 'ended';
  assert.equal(tickFix(p, state, { metaCmd: 'm', items: w.items, spawnFn }).length, 1);
  assert.equal(calls.length, 1);
});

test('norn fix start: says why nothing starts; refuses a directive that is not a Fix all one or has no findings file', () => {
  const root = tmp('fixer-start-'), state = path.join(root, 'state'), repo = path.join(root, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const pf = path.join(root, 'kestrel.json'), fwd = s => s.split(path.sep).join('/');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'kestrel', title: 'K', root: fwd(repo), policy: { lanes: {} } }));
  const env = { META_ROOT: root, META_ROLE: 'owner' }, o = [], e = [];
  const run = argv => main(argv, env, s => o.push(s), s => e.push(s));
  const dec = record(state, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'fixall', question: 'Fix all', choice: 'send', why: 'tap', findings: ['I-1'] } });
  const dir = record(state, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: 'Fix all', via: 'dashboard', findings: ['I-1'], fixall: dec.id } });
  const plain = record(state, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: 'plain', via: 'dashboard' } });
  assert.equal(run(['fix', 'start', plain.id, '--project', pf, '--state', state]), 2);
  assert.match(e.join('\n'), /not a Fix all directive/);
  e.length = 0;
  assert.equal(run(['fix', 'start', dir.id, '--project', pf, '--state', state]), 2);
  assert.match(e.join('\n'), /no findings file yet/);
  fs.mkdirSync(path.join(state, 'fixer'), { recursive: true });
  fs.writeFileSync(findingsFile(state, dir.id), JSON.stringify({ rows: [{ id: 'I-1', key: 'k', places: [{ file: 'CLAUDE.md', line: 2 }], why: 'w', action: 'a' }] }));
  const d2 = record(state, { kind: 'directive', ev: 'done', id: dir.id, by: 'checkin', data: { refs: [dec.id] } });
  o.length = 0; e.length = 0;
  assert.equal(run(['fix', 'start', dir.id, '--project', pf, '--state', state]), 0, e.join('\n') + String(d2.id));
  assert.match(o.join('\n'), /nothing to start \(the directive is done\)/);
});

test('norn fix start routes the fixer by the PROJECT policy (Settings, as the dash says), not the bare budget', () => {
  const root = tmp('fixer-route-'), state = path.join(root, 'state'), repo = path.join(root, 'repo'), fwd = s => s.split(path.sep).join('/');
  fs.mkdirSync(repo, { recursive: true });
  const pf = path.join(root, 'kestrel.json'), bf = path.join(root, 'budget.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'kestrel', title: 'K', root: fwd(repo), policy: { lanes: {}, executors: { docs: { executor: 'fake', model: 'm-proj', effort: 'low' } } } }));
  fs.writeFileSync(bf, JSON.stringify({ policy: { executors: { docs: { executor: 'no-such-budget' } } } }));
  const e = [], o = [], run = argv => main(argv, { META_ROOT: root, META_ROLE: 'owner' }, s => o.push(s), s => e.push(s));
  const dec = record(state, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'fixall', question: 'Fix all', choice: 'send', why: 'tap', findings: ['I-1'] } });
  const dir = record(state, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: 'Fix all', via: 'dashboard', findings: ['I-1'], fixall: dec.id } });
  fs.mkdirSync(path.join(state, 'fixer'), { recursive: true });
  fs.writeFileSync(findingsFile(state, dir.id), JSON.stringify({ rows: [{ id: 'I-1', key: 'k', places: [{ file: 'CLAUDE.md', line: 2 }], why: 'w', action: 'a' }] }));
  assert.equal(run(['fix', 'start', dir.id, '--project', pf, '--state', state, '--budget', bf]), 0, e.join(' '));
  assert.match(o.join('\n'), /docs class [(]fake m-proj low[)]/, 'the project policy routes the docs class');
  const sigs = fs.readdirSync(path.join(state, 'fixer')).filter(f => f.endsWith('.sigs.json'));
  assert.equal(sigs.length, 1, 'each finding\'s fingerprint is written beside the brief');
  assert.match(JSON.parse(fs.readFileSync(path.join(state, 'fixer', sigs[0]), 'utf8'))['I-1'], /^[0-9a-f]{12}$/);
});

test('norn fix start: another directive\'s fixer queued = refused before its brief is written (no orphan brief)', () => {
  const root = tmp('fixer-held-'), state = path.join(root, 'state'), repo = path.join(root, 'repo'), fwd = s => s.split(path.sep).join('/');
  fs.mkdirSync(repo, { recursive: true });
  const pf = path.join(root, 'kestrel.json'), bf = path.join(root, 'budget.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'kestrel', title: 'K', root: fwd(repo), policy: { lanes: {}, executors: { docs: { executor: 'fake', model: 'm', effort: 'low' } } } }));
  // a full worker cap holds the first fixer queued: --queue starts at once when no gate is shut, and the unpinned resource sample
  // (free RAM / CPU) was that gate - shut on a busy runner (QUEUED), open on an idle one (STARTED, CI-RED-F8E2980 windows)
  fs.writeFileSync(bf, JSON.stringify({ max_claude_workers: 0 }));
  const e = [], o = [], run = argv => main(argv, { META_ROOT: root, META_ROLE: 'owner', META_NO_TICK: '1' }, s => o.push(s), s => e.push(s));
  const dirs = ['I-1', 'I-2'].map(f => {
    const dec = record(state, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'fixall', question: 'Fix all', choice: 'send', why: 'tap', findings: [f] } });
    const dir = record(state, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: 'Fix all', via: 'dashboard', findings: [f], fixall: dec.id } });
    fs.mkdirSync(path.join(state, 'fixer'), { recursive: true });
    fs.writeFileSync(findingsFile(state, dir.id), JSON.stringify({ rows: [{ id: f, key: 'k', places: [{ file: 'CLAUDE.md', line: 2 }], why: 'w', action: 'a' }] }));
    return dir.id;
  });
  assert.equal(run(['fix', 'start', dirs[0], '--queue', '--project', pf, '--state', state, '--budget', bf]), 0, e.join(' '));
  assert.match(o.join('\n'), /QUEUED RUN-\d+ fixer of/);
  const briefs = () => fs.readdirSync(path.join(state, 'fixer')).filter(f => f.endsWith('.brief.md'));
  assert.equal(briefs().length, 1);
  assert.equal(run(['fix', 'start', dirs[1], '--queue', '--project', pf, '--state', state, '--budget', bf]), 2);
  assert.match(e.join('\n'), new RegExp(`${dirs[1]}: fixer RUN-\\d+ is queued \\(one fixer run at a time\\)`));
  assert.equal(briefs().length, 1, 'the refused start wrote no brief');
});

test('the result card: one per ended fixer run without a verdict - files with their hunks, the status lines; no hunk = failed', () => {
  const w = world({ n: 3, runs: 1 }), notes = '/s/fixer/DIR-9-0.md';
  w.items['RUN-1'].data.notes = notes;
  const text = ['### `CLAUDE.md:3` - medium - rewrite', '```diff', '--- a/CLAUDE.md', '+++ b/CLAUDE.md', '@@ -2,2 +2,2 @@', ' x', '-old', '+new', '```',
    '### `AGENTS.md:9` - medium - remove', '```diff', '--- a/AGENTS.md', '+++ b/AGENTS.md', '@@ -8,2 +8,1 @@', ' y', '-gone', '```', '## Findings', '- I-c16-000: drafted', '- I-c16-001: drafted', '- I-c16-002: skipped: no way picked'].join('\n');
  const files = { 'CLAUDE.md': 'x\nx\nold\n', 'AGENTS.md': 'y\n'.repeat(8) + 'gone\n' }, readFile = f => files[path.basename(f)] ?? null;
  const [c] = fixCards(w.items, { readNotes: () => text, readBrief: w.readBrief, root: '/r', readFile });
  assert.deepEqual([c.run, c.directive, c.state, c.n, c.files.map(f => f.file)], ['RUN-1', 'DIR-9', 'ready', 2, ['CLAUDE.md', 'AGENTS.md']]);
  assert.deepEqual(c.status.map(s => s.state), ['drafted', 'drafted', 'skipped']);
  assert.equal(fixCards(w.items, { readNotes: () => 'I could not.', readBrief: w.readBrief })[0].state, 'failed');
  assert.equal(fixCards(w.items, { readNotes: () => text, readBrief: w.readBrief, root: '/r', readFile: () => null })[0].fail, 'no hunk applies', 'the files are not there: nothing applies');
  w.items['DEC-3'] = { id: 'DEC-3', kind: 'decision', state: 'in-force', created: '2026-11-17T08:00:00Z', data: { lane: 'fixall-result', directive: 'DIR-9', run: 'RUN-1', ids: ['I-c16-000'], choice: 'apply' } };
  assert.equal(fixCards(w.items, { readNotes: () => text, readBrief: w.readBrief, root: '/r', readFile }).length, 0, 'a verdict: the card leaves');
  const t = verdictText(c, { choice: 'apply', skip: ['AGENTS.md'] });
  assert.match(t, /Apply the fixer hunks of RUN-1 \(Fix all DIR-9, DEC-1\): 1 hunk\(s\) in CLAUDE\.md\./);
  assert.match(t, /leave AGENTS\.md as it is/);
  assert.doesNotMatch(t, /rec done/, 'nobody is asked to close the Fix all: the tap that gives its last verdict does (fixall.test)');
  assert.equal(verdictText(c, { choice: 'discard' }), null, 'a discard: nothing to apply, no directive');
});

// the state and the run came from two cards: with a newer declined run beside it, a failed one was said under the declined run's number
test('fixerAt: a Fix all\'s live run, else the card to decide - ready first, then failed with its reason, then declined -, else starting or done', () => {
  const items = { 'RUN-1': { state: 'queued' }, 'RUN-2': { state: 'running' } }, at = (plan, ...cards) => fixerAt(plan, cards, items);
  const no = { run: 'RUN-5', state: 'declined', fail: null }, bad = { run: 'RUN-4', state: 'failed', fail: 'no hunk applies' }, ok = { run: 'RUN-3', state: 'ready', fail: null };
  assert.deepEqual([at({ live: 'RUN-1' }, bad), at({ live: 'RUN-2' })], [{ at: 'queued', run: 'RUN-1' }, { at: 'running', run: 'RUN-2' }]);
  assert.deepEqual(at({}, no, bad), { at: 'failed', run: 'RUN-4', fail: 'no hunk applies' });
  assert.deepEqual([at({}, no, bad, ok), at({}, no)], [{ at: 'card', run: 'RUN-3' }, { at: 'declined', run: 'RUN-5' }]);
  assert.deepEqual([at({ next: ['I-1'] }), at({ next: null })], [{ at: 'starting', run: null }, { at: 'done', run: null }]);
});

// R2 (controller ruling): "Apply all n" counts only hunks that apply to the file as it is now; one that does not shows "does not apply" with
// its reason, is left out of n and of the verdict, and its finding stays open (the plan offers it to a later batch).
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';

test('one hunk applies, one does not: the card counts 1, says why for the other, its finding stays open for a later batch', () => {
  const w = world({ n: 3, runs: 1 });
  w.items['RUN-1'].data.notes = '/s/fixer/DIR-9-0.md';
  const brief = ['- id: I-c16-000', '  file: CLAUDE.md:3', '- id: I-c16-001', '  file: AGENTS.md:9', '- id: I-c16-002', '  file: AGENTS.md:20'].join('\n');
  const files = { 'CLAUDE.md': 'x\r\nx\r\nold\r\n', 'AGENTS.md': 'y\n'.repeat(8) + 'gone\n' }, readFile = f => files[path.basename(f)] ?? null;
  const text = ['### `CLAUDE.md:3` - medium - rewrite', '```diff', '--- a/CLAUDE.md', '+++ b/CLAUDE.md', '@@ -2,2 +2,2 @@', ' x', '-old', '+new', '```',
    '### `AGENTS.md:9` - medium - remove', '```diff', '--- a/AGENTS.md', '+++ b/AGENTS.md', '@@ -9,1 +8,0 @@', '-gone', '```',
    '## Findings', '- I-c16-000: drafted', '- I-c16-001: drafted', '- I-c16-002: skipped: no way picked'].join('\n');
  const [c] = fixCards(w.items, { readNotes: () => text, readBrief: () => brief, root: '/r', readFile });
  assert.deepEqual([c.state, c.n, c.bad, c.open], ['ready', 1, 1, ['I-c16-001']], 'Apply all 1; the zero-context hunk does not apply; its finding stays open');
  const bad = c.files.find(f => f.file === 'AGENTS.md').hunks[0];
  assert.deepEqual([bad.applies, bad.why], [false, 'no context line (git apply refuses a zero-context hunk)']);
  assert.equal(c.files.find(f => f.file === 'CLAUDE.md').hunks[0].applies, true, 'CRLF file + exact context: applies');
  const page = inboxPanel('needs', { items: [{ type: 'fixresult', id: 'RUN-1', project: 'k', card: c }] }, { project: 'k' });
  assert.match(page, /Apply all <span[^>]*>1</);
  assert.match(page, /does not apply<\/span> <span class="prose pinline">no context line/, 'the reason reads in the line (inline prose, not a block inside the <p>)');
  const t = verdictText(c, { choice: 'apply' });
  assert.match(t, /: 1 hunk\(s\) in CLAUDE\.md\./); assert.match(t, /leave the block\(s\) that do not apply \(AGENTS\.md:9\)/);
  // the verdict records the open id: the plan gives it back to the rest (a later batch)
  w.items['DEC-3'] = { id: 'DEC-3', kind: 'decision', state: 'in-force', created: '2026-11-17T08:00:00Z', data: { lane: 'fixall-result', directive: 'DIR-9', run: 'RUN-1', ids: ['I-c16-000', 'I-c16-002'], open: ['I-c16-001'], choice: 'apply' } };
  assert.deepEqual(fixPlan(w.items['DIR-9'], w.items, { readBrief: () => brief }).left, ['I-c16-001']);
  assert.deepEqual(verdictIds(c), { ids: ['I-c16-000', 'I-c16-002'], open: ['I-c16-001'] });
  // a failed card (no hunk parses or applies): Discard resolves nothing, every finding stays open
  assert.deepEqual(verdictIds({ ...c, state: 'failed' }), { ids: [], open: ['I-c16-000', 'I-c16-001', 'I-c16-002'] });
});

test('hunkMisfit says why a hunk does not apply: wrong line, wrong counts, a line not as quoted, no file', () => {
  const f = 'a\nb\nc\nd\n', p = (h, ...l) => ['--- a/f', '+++ b/f', h, ...l].join('\n');
  assert.equal(hunkMisfit(p('@@ -2,2 +2,2 @@', ' b', '-c', '+C'), f), null);
  assert.equal(hunkMisfit(p('@@ -1,2 +1,2 @@', ' b', '-c', '+C'), f), 'the old lines are at line 2, not 1');
  assert.match(hunkMisfit(p('@@ -2,3 +2,2 @@', ' b', '-c', '+C'), f), /^the @@ header counts 3 old and 2 new line\(s\), the hunk has 2 and 2$/);
  assert.match(hunkMisfit(p('@@ -2,2 +2,2 @@', ' b', '-cc', '+C'), f), /^line 3 is not as the hunk quotes it/);
  assert.equal(hunkMisfit(p('@@ -2,2 +2,2 @@', ' b', '-c', '+C'), null), 'the file is not there');
});

test('the brief quotes the exact lines now around each finding, its path relative to the root', () => {
  const b = fixerBrief({ project: 'k', dir: 'DIR-9', dec: 'DEC-1', root: 'C:/r', rows: [{ id: 'I-1', places: [{ file: 'C:\\r\\docs\\CLAUDE.md', line: 6 }], why: 'w' }],
    readFile: () => '\uFEFF' + Array.from({ length: 12 }, (_, i) => `l${i + 1}`).join('\r\n') });
  assert.match(b, /- id: I-1\n  file: docs\/CLAUDE\.md:6\n/);
  assert.match(b, /lines now [^\n]*\n    2\| l2\n[^]*    10\| l10$/m);
  assert.doesNotMatch(b, / {4}1\| | {4}11\| /);
  assert.match(b, /EXACT CONTEXT/);
  assert.deepEqual(briefRows(b), [{ id: 'I-1', file: 'docs/CLAUDE.md', line: 6 }]);
  // a very long CONTEXT line is cut and says so (the real batch: 40 findings in memory files with 2000-char lines made a 329 kB brief);
  // the finding's own line stays whole (cut, the fixer skipped 10 of 40 findings "the line is cut, so I cannot quote it")
  const long = 'w'.repeat(2000), c = fixerBrief({ project: 'k', dir: 'DIR-9', dec: 'DEC-1', rows: [{ id: 'I-2', places: [{ file: 'C:/r/M.md', line: 1 }], why: 'w' }], readFile: () => `${'v'.repeat(2000)}\n${long}` });
  assert.match(c, /    1\| v{2000}\n/, 'the finding line: whole');
  assert.match(c, new RegExp(`    2\\| w{300}… \\[cut: 1700 more chars: Read line 2 in the file to quote it whole\\]`));
  assert.match(c, /never skip a finding because a line is cut/);
  assert.ok(c.length < 6000, 'the brief stays small');
  // the run's prompt is a pointer to the brief file, never the brief itself (a Windows command line holds ~32k chars)
  const pr = fixerPrompt('C:\\s\\fixer\\DIR-9-1.brief.md');
  assert.match(pr, /^Read C:\/s\/fixer\/DIR-9-1\.brief\.md /); assert.ok(pr.length < 400);
});

// doc-findings-view S5 (F2): an `also at:` place in a file comes with its lines now too (the edit of a rule said twice is at its OTHER
// places), at most 3 of them; a record place is named, never quoted
test('F2: every `also at:` file place quotes its lines now, capped at 3; the rest are named', () => {
  const files = { 'C:/r/CLAUDE.md': 'a\nb\nrule one\nc\n', 'C:/r/RULES.md': 'x\ny\nz\nrule one again\nw\n' }, readFile = f => files[f.replace(/\\/g, '/')] ?? null;
  const b = fixerBrief({ project: 'k', dir: 'DIR-9', dec: 'DEC-1', root: 'C:/r', readFile, rows: [{ id: 'I-1', why: 'said twice',
    places: [{ file: 'C:/r/CLAUDE.md', line: 3 }, { file: 'C:/r/RULES.md', line: 4 }, { record: 'DIR-7' }, ...[1, 2, 3].map(n => ({ file: 'C:/r/CLAUDE.md', line: n }))] }] });
  assert.match(b, /also at: RULES\.md:4, DIR-7, CLAUDE\.md:1, CLAUDE\.md:2, CLAUDE\.md:3/);
  assert.match(b, /lines now at RULES\.md:4:\n {4}2\| y\n {4}3\| z\n {4}4\| rule one again\n {4}5\| w/, 'the other file\'s lines, numbered');
  assert.match(b, /lines now at CLAUDE\.md:2:/); assert.doesNotMatch(b, /lines now at CLAUDE\.md:3:/, 'capped at 3 quoted places');
  assert.match(b, /\(1 more place\(s\) not quoted: Read them in their files\)/);
  assert.deepEqual(briefRows(b), [{ id: 'I-1', file: 'CLAUDE.md', line: 3 }], 'the first place is still the row');
});

// doc-findings-view S5 (PLAN 4 "Curation"): "Curate this file" = ONE curation row of one file down the Fix all path. Its brief holds the
// section table (tokens, share, age, cold), every finding with all its places and their lines now, the owner's rulings (Q1 A, Q2 A+C,
// Q3 A), and marks a keepIn section (hard stop / safety) never-move; a new file (a moved block's home) is a hunk that applies.
import { sectionsOf, keepSection } from '../engine/lib/instructions.mjs';
import { fixResultCard } from '../engine/dash/pages/slop.mjs';

test('the curation brief of one file: the section table, every finding with all its places and lines now, the rulings, never-move sections', () => {
  const text = ['# Repo', 'intro', '## Rules', 'never push main', 'run the tests', '## Hard stops', 'stop on a red build', '## State on 12 November 2026', ...Array.from({ length: 6 }, (_, i) => `- done ${i}`)].join('\n') + '\n';
  const files = { 'C:/r/sub/CLAUDE.md': text, 'C:/r/RULES.md': 'a\nb\nnever push main\nc\n' }, readFile = f => files[f.replace(/\\/g, '/')] ?? null;
  const f = { path: 'C:/r/sub/CLAUDE.md', text, lines: 14, tokens: 300, loads_day: 26, tokens_day: 7800, sections: sectionsOf(text),
    measures: { days: 14, sections: [[1, 10, 3, null], [3, 30, 40, 0], [6, 20, 5, null], [8, 240, 22, 1]] },
    findings: [{ id: 'I-twice', surface: 'same rule in 2 places', why: 'said twice', fix: { action: 'keep one home' }, places: [{ file: 'C:/r/sub/CLAUDE.md', line: 4 }, { file: 'C:/r/RULES.md', line: 3 }] },
      { id: 'I-hist', why: 'history line', places: [{ file: 'C:/r/sub/CLAUDE.md', line: 9 }] }] };
  const row = curateRow(f, { keep: (s, t) => keepSection(t, s) });   // the live wiring (server.mjs's curate branch)
  assert.equal(row.id, curateId('C:\\r\\sub\\CLAUDE.md'), 'one id per file, whatever the slashes');
  assert.deepEqual(row.places, [{ file: 'C:/r/sub/CLAUDE.md', line: null }]);
  assert.deepEqual(row.curate.sections.map(s => [s.line, s.title, s.tokens, s.share, s.age, s.cold, !!s.keep]),
    [[1, 'Repo', 10, 3, 3, null, false], [3, 'Rules', 30, 10, 40, 0, false], [6, 'Hard stops', 20, 7, 5, null, true], [8, 'State on 12 November 2026', 240, 80, 22, 1, false]]);
  const b = fixerBrief({ project: 'k', dir: 'DIR-9', dec: 'DEC-1', root: 'C:/r', rows: [JSON.parse(JSON.stringify(row))], readFile });   // as the findings file keeps it
  assert.deepEqual(briefIds(b), [row.id], 'ONE item: one run, one card');
  assert.deepEqual(briefRows(b), [{ id: row.id, file: 'sub/CLAUDE.md', line: null }]);
  assert.match(b, /READ-ONLY/); assert.match(b, /nothing lands before he taps Apply/);
  for (const r of CURATE_RULINGS) assert.ok(b.includes(r), `the ruling: ${r.slice(0, 20)}`);
  assert.match(b, /Q1 = A[^\n]*ONE diff/); assert.match(b, /Q2 = A \+ C[^\n]*on-demand file beside it[^\n]*nested CLAUDE\.md/); assert.match(b, /Q3 = A/);
  assert.match(b, /- L8-14 "State on 12 November 2026" · 240 tokens · 80% · 22 d · cold · may move/);
  assert.match(b, /- L3-5 "Rules" · 30 tokens · 10% · 40 d · warm · may move/);
  assert.match(b, /- L6-7 "Hard stops" · 20 tokens · 7% · 5 d · not measurable · NEVER MOVE \(it is in a hard-stop \/ safety section \(Hard stops\)\): trim in place/);
  assert.match(b, /- I-twice: said twice fix: keep one home\n {6}at: sub\/CLAUDE\.md:4, RULES\.md:3\n {6}lines now at sub\/CLAUDE\.md:4:\n[^]* {8}4\| never push main[^]*lines now at RULES\.md:3:\n[^]* {8}3\| never push main/);
  assert.match(b, /- I-hist: history line\n {6}at: sub\/CLAUDE\.md:9\n {6}lines now at sub\/CLAUDE\.md:9:/);
  assert.match(b, /may also create the one new home its move needs/);
  // the run's answer: the file's whole change - a block removed with a pointer, its new home a new file - ONE card, both files applying
  const notes = ['### `sub/CLAUDE.md:8` - medium - rewrite', '```diff', '--- a/sub/CLAUDE.md', '+++ b/sub/CLAUDE.md', '@@ -7,8 +7,3 @@', ' stop on a red build', '-## State on 12 November 2026',
    ...Array.from({ length: 6 }, (_, i) => `-- done ${i}`), '+## State', '+See docs/state-2026-11-12.md (read it when you need the status).', '```',
    '### `sub/docs/state-2026-11-12.md:1` - medium - rewrite', '```diff', '--- /dev/null', '+++ b/sub/docs/state-2026-11-12.md', '@@ -0,0 +1,2 @@', '+# State on 12 November 2026', '+- done 0', '```', '## Findings', `- ${row.id}: drafted`].join('\n');
  const res = fixResult(notes, [row.id], { rows: briefRows(b), readFile: x => files[`C:/r/${x}`] ?? null });
  assert.deepEqual(res.hunks.map(h => [h.file, h.applies, h.why]), [['sub/CLAUDE.md', true, null], ['sub/docs/state-2026-11-12.md', true, null]]);
  assert.deepEqual([res.failed, res.open], [false, []]);
  assert.match(hunkMisfit('--- /dev/null\n+++ b/x.md\n@@ -0,0 +1,1 @@\n+a\n', 'there'), /the file is there/, 'a new file never overwrites one');
  assert.match(hunkMisfit('--- /dev/null\n+++ b/x.md\n@@ -0,0 +1,2 @@\n+a\n', null), /2 "\+" line\(s\)/);
  // the result card says it is the curation of that file
  const items = { 'DEC-1': { id: 'DEC-1', kind: 'decision', state: 'in-force', created: '1', data: { lane: 'fixall', findings: [row.id] } },
    'DIR-9': { id: 'DIR-9', kind: 'directive', state: 'active', created: '2', data: { fixall: 'DEC-1', findings: [row.id] } },
    'RUN-1': { id: 'RUN-1', kind: 'run', state: 'ended', created: '3', end: { outcome: 'done' }, data: { lane: 'fixall', brief: '/s/fixer/DIR-9-1.brief.md', notes: '/s/n.md' } } };
  const [c] = fixCards(items, { readNotes: () => notes, readBrief: () => b, root: 'C:/r', readFile: x => files[x.replace(/\\/g, '/')] ?? null });
  assert.deepEqual([c.curate, c.state, c.n, c.files.map(x => x.file)], ['sub/CLAUDE.md', 'ready', 2, ['sub/CLAUDE.md', 'sub/docs/state-2026-11-12.md']]);
  // the card: "Curation of <file>", each file's whole change as ONE diff (two hunks of one file: one header), Apply all / Discard
  const two = { ...c, n: 3, files: [{ ...c.files[0], hunks: [c.files[0].hunks[0], { ...c.files[0].hunks[0], id: 'h2', line: 1, patch: '--- a/sub/CLAUDE.md\n+++ b/sub/CLAUDE.md\n@@ -1,2 +1,2 @@\n-# Repo\n+# The repo\n intro\n' }], n: 2 }, c.files[1]] };
  const html = fixResultCard(two, 'k');
  assert.match(html, /<b>Curation of sub\/CLAUDE\.md<\/b> <span class="small mute">RUN-1 · DIR-9/);
  const f0 = html.match(/<div class="fxfile" data-file="sub\/CLAUDE\.md"[^]*?<div class="fxfile"/)?.[0] ?? '';
  assert.equal((f0.match(/class="[^"]*fxdiff/g) || []).length, 1, 'ONE diff for the file');
  assert.match(f0, /the whole change: 2 hunks/); assert.equal((f0.match(/\+\+\+ b\/sub\/CLAUDE\.md/g) || []).length, 1, 'one header');
  assert.match(f0, /@@ -7,8 \+7,3 @@[^]*@@ -1,2 \+1,2 @@/, 'both hunks in it');
  assert.match(html, /data-act="fixresult" data-choice="apply"[^>]*>Apply all <span class="fx-kept">3<\/span>/); assert.match(html, /data-choice="discard"[^>]*>Discard</);
  assert.match(fixResultCard({ ...c, curate: null }, 'k'), /<b>Fixer result RUN-1<\/b>/, 'a Fix all card keeps its title');
});

test('curateGuard: the owner\'s home files, Norn\'s prompts and role files need his own tap; a project file does not', () => {
  assert.equal(curateGuard({ path: 'C:/r/CLAUDE.md' }), null);
  assert.match(curateGuard({ machine_only: true }), /owner's own home file/);
  assert.match(curateGuard({ norn_file: true }), /Norn's prompts/);
  assert.match(curateGuard({ generated: true }), /role file/);
});

// ---- the dash: Send -> the findings file + "starting"; a fixer run's end -> ONE result card in the Inbox; Apply (a skipped file) = ONE
// decision + ONE directive; the rest tap approves the runs the rest needs. The shared dash fixture (temp dirs), no browser.
import { fixture } from './helpers/dash-fixture.mjs';

test('the dash: Send keeps the findings file; a fixer run\'s end is ONE Inbox card; Apply / Discard and the rest tap write one record each', { timeout: 240000 }, async () => {
  const f = await fixture();
  try {
    let s = (await f.get('/api/guard?project=kestrel&part=summary')).data;
    for (let i = 0; s.pending && i < 1200; i++) { await new Promise(r => setTimeout(r, 100)); s = (await f.get('/api/guard?project=kestrel&part=summary')).data; }
    const sh = (await f.get('/api/guard?project=kestrel&part=sheet')).data.sheet, keys = sh.items.filter(i => i.kind !== 'call').map(i => i.key);   // the fixture findings are on Norn's own prompts: offered, never pre-ticked, so ticked by hand
    assert.equal(sh.usage.batch, 40, 'the sheet gets the batch: it says the real number of runs before the tap');
    const sent = await f.post('/api/fixall', { project: 'kestrel', sig: sh.sig, keys, picks: {} });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    const state = f.pa.state, dir = sent.data.directive;
    const s1 = (await f.get('/api/guard?project=kestrel&part=summary')).data;
    assert.equal(s1.sent[0].fixer.at, 'starting', 'sent, no run yet: the tick starts it');
    const kept = JSON.parse(fs.readFileSync(findingsFile(state, dir), 'utf8')).rows;
    assert.equal(kept.length, sent.data.n, 'the dash kept every sent row for the brief');
    // a fixer run of ONE finding (a batch of 1), ended with a two-file answer
    const fx = path.join(state, 'fixer'), brief = path.join(fx, `${dir}-1.brief.md`), notes = path.join(fx, `${dir}-1.md`), first = kept[0].id;
    fs.writeFileSync(brief, `- id: ${first}\n`);
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), 'x\nx\nold\n'); fs.writeFileSync(path.join(f.pa.root, 'AGENTS.md'), 'y\n'.repeat(8) + 'gone\n');
    fs.writeFileSync(notes, ['### `CLAUDE.md:3` - medium - rewrite', '```diff', '--- a/CLAUDE.md', '+++ b/CLAUDE.md', '@@ -2,2 +2,2 @@', ' x', '-old', '+new', '```',
      '### `AGENTS.md:9` - medium - remove', '```diff', '--- a/AGENTS.md', '+++ b/AGENTS.md', '@@ -8,2 +8,1 @@', ' y', '-gone', '```', '## Findings', `- ${first}: drafted`].join('\n'));
    const run = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { lane: 'fixall', kind: 'audit', executor: 'fake', brief, notes } });
    const s2 = (await f.get('/api/guard?project=kestrel&part=summary')).data;
    assert.deepEqual([s2.sent[0].fixer.at, s2.sent[0].fixer.run], ['running', run.id]);
    record(state, { kind: 'run', ev: 'end', id: run.id, by: 'launcher', data: { outcome: 'done', exit: 0 } });
    const inbox = (await f.get('/api/inbox?project=kestrel')).data.items.filter(x => x.type === 'fixresult');
    assert.equal(inbox.length, 1, 'ONE card');
    assert.deepEqual(inbox[0].card.files.map(x => [x.file, x.hunks.length]), [['CLAUDE.md', 1], ['AGENTS.md', 1]]);
    assert.equal((await f.get('/api/guard?project=kestrel&part=summary')).data.fixcards.length, 1, 'the same card on the Slop page (its summary, the lead)');
    // its files are rewritten: no hunk applies, and the Slop line gives the reason of the card, not a fixed one
    const at = async () => (await f.get('/api/guard?project=kestrel&part=summary')).data.sent[0].fixer, files = ['CLAUDE.md', 'AGENTS.md'].map(n => path.join(f.pa.root, n)), were = files.map(x => fs.readFileSync(x, 'utf8'));
    for (const x of files) fs.writeFileSync(x, 'rewritten since\n');
    assert.deepEqual(await at(), { at: 'failed', run: run.id, fail: 'no hunk applies' });
    files.forEach((x, i) => fs.writeFileSync(x, were[i]));
    assert.deepEqual(await at(), { at: 'card', run: run.id });
    const before = (await f.get('/api/records?project=kestrel')).data;
    const ap = await f.post('/api/fixresult', { project: 'kestrel', run: run.id, choice: 'apply', skip: ['AGENTS.md'] });
    assert.equal(ap.status, 200, JSON.stringify(ap.data));
    assert.equal(ap.data.closes, sent.data.n === 1);
    const after = (await f.get('/api/records?project=kestrel')).data;
    assert.equal(after.decisions.length, before.decisions.length + 1); assert.equal(after.directives.length, before.directives.length + 1);
    const whole = async id => (await f.get(`/api/record?project=kestrel&id=${id}`)).data.record;   // a Records row is the list part; the drawer's GET has the data
    assert.ok(after.decisions.some(x => x.id === ap.data.id) && after.directives.some(x => x.id === ap.data.directive), 'Records lists both');
    const v = await whole(ap.data.id), d = await whole(ap.data.directive);
    assert.deepEqual([v.data.lane, v.data.choice, v.data.ids, v.data.skipped_files], ['fixall-result', 'apply', [first], ['AGENTS.md']]);
    assert.match(d.data.text, new RegExp(`Apply the fixer hunks of ${run.id}[^]*1 hunk[^]*CLAUDE.md[^]*leave AGENTS.md as it is`));
    assert.equal((await f.post('/api/fixresult', { project: 'kestrel', run: run.id, choice: 'discard' })).status, 409, 'decided once');
    assert.equal((await f.get('/api/inbox?project=kestrel')).data.items.filter(x => x.type === 'fixresult').length, 0, 'the card leaves');
    if (sent.data.n > 1) {
      // its one approved run is decided: the Fix all is over. Its other findings are offered again; until 2026-12-23 they stayed with it for weeks, as "n left: send the fixer for the rest" with nothing to tap
      const s3 = (await f.get('/api/guard?project=kestrel&part=summary')).data, sh3 = (await f.get('/api/guard?project=kestrel&part=sheet')).data.sheet;
      assert.deepEqual([s3.sent, keys.filter(k => !sh3.items.some(i => i.key === k))], [[], []]);
      const anew = await f.post('/api/fixall', { project: 'kestrel', sig: sh3.sig, keys, picks: {} });
      assert.deepEqual([anew.status, anew.data.again, anew.data.directive === dir], [200, false, false], 'the same findings sent anew: an order of its own');
      const rest = await f.post('/api/fixall', { project: 'kestrel', rest: dir });
      assert.equal(rest.status, 200, JSON.stringify(rest.data));
      assert.deepEqual([rest.data.left, rest.data.runs], [sent.data.n - 1, Math.ceil((sent.data.n - 1) / 40)]);
      assert.equal((await f.get('/api/guard?project=kestrel&part=summary')).data.sent[0].fixer.at, 'starting', 'the rest tap: the tick starts the next batch');
    }
  } finally { await f.done(); }
});

// ---------- doc-findings-view H6 (PLAN-HOMES s.7 row H6): proposals - the guarantor brief, the checked answer, the register draft ----------
const STASH_ROW = { id: 'D-no-stash', source: 'CLAUDE.md', heading: 'Git', class: 'mechanical', text: 'Never use `git stash`: its list is shared by every worktree of this repo.' };
const bashCall = command => ({ tool_name: 'Bash', tool_input: { command } });
const STASH_RULE = { id: 'PH-no-stash', on: 'command', program: 'git', args: '^((-C|-c)\\s+\\S+\\s+|-\\S+\\s+)*stash(\\s|$)', needles: ['stash'], rule: 'D-no-stash', say: 'git stash is refused (CLAUDE.md, Git): commit on your branch instead',
  explain: 'every stash subcommand hits, its read-only list and show too: the sentence has no read-only exception',
  fixture: { hit: [bashCall('git stash'), bashCall('bash -c "git stash push -m x"'), bashCall('git -C . stash list')], miss: [bashCall('git log --grep stash'), bashCall('git status')] } };
const jsonAnswer = j => `Here it is.\n\n\`\`\`json\n${JSON.stringify(j, null, 2)}\n\`\`\`\n`;
const skip = (o, k) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
// a slop row and its pattern rule in the form the brief asks: a line start is (?<=^|\n), since ^ is the file's start (check.mjs patterns: flag g only)
const SLOP_ROW = { id: 'D-no-pyautogui', source: 'CLAUDE.md', class: 'mechanical', text: 'No `pyautogui` import in the repository.' };
const SLOP_RULE = { id: 'P-no-pyautogui', level: 'BLOCK', kind: 'pattern', title: 'pyautogui imported', patterns: ['(?<=^|\\n)\\s*(?:import|from)\\s+pyautogui\\b'], rule: 'D-no-pyautogui',
  explain: { what: 'a pyautogui import', why: 'CLAUDE.md: no pyautogui import', fix: 'drive the app through its test hooks' }, fixture: { hit: { head: { 'a.py': 'import pyautogui\n' } }, miss: { head: { 'a.py': '# pyautogui is not used\n' } } } };

test('H6: the guarantor brief - read-only, Ready lines, the row, its breaks, the kind picked by code, the schema in the loader\'s own words, the fixture asked', () => {
  const b = guarantorBrief({ project: 'kestrel', row: STASH_ROW, breaks: [{ run: 'RUN-7', at: '2026-12-01T10:00:00Z', tool: 'Bash', target: 'git stash list' }], floor: { model: 'claude-opus-5-5', effort: '' } });
  for (const l of [/^Scope: none$/m, /^Tests: none$/m, /^Builds on: none$/m, /^Done: your FINAL message is the answer/m, /READ-ONLY: write no file/, /worker floor \(claude-opus-5-5 or a stronger Claude model\)/]) assert.match(b, l);
  assert.match(b, /- id: D-no-stash\n {2}source: CLAUDE\.md \(heading "Git"\)\n {2}class: mechanical/);
  assert.match(b, /RUN-7 2026-12-01T10:00Z: Bash `git stash list` \(refused\)/, 'its breaks are the fixture\'s real cases');
  assert.match(b, /## The kind: a hook rule on a command \(on: command\)/, 'the kind is picked by code and stated');
  for (const k of ['say', 'needles', 'fixture', 'program', 'explain']) {
    let m = null; try { compileHookRule({ ...skip(STASH_RULE, k), mode: 'on' }, 'PH-no-stash'); } catch (e) { m = e.message; }
    assert.ok(m && b.includes(m), `the schema line of ${k} is compileHookRule's own message: ${m}`);
  }
  assert.doesNotMatch(b, /- `mode`:/, 'no mode in the answer: Install sets it'); assert.match(b, /No `mode`: Install sets it/);
  for (const l of [/bash -c/, /cmd \/c/, /env X=1/, /git -C <dir>/, /PowerShell/, /read-only form/, /<program> log --grep <word>/, /names the rule's home \(file and heading\)/, /No home path, user name or email/, /run the act the rule forbids "to see"/, /not checkable: <why>/]) assert.match(b, l);
  assert.equal(guarantorKind('Run tests only through the test runner, never by hand.'), null, 'a behaviour names nothing a check matches: not checkable');
  assert.equal(guarantorKind('No `pyautogui` import in the repository.'), 'slop');
});

test('H6: a draft whose fixture fails never becomes a card; a passing one is ONE card (Install on only for an exact-match hard stop, Q1)', () => {
  const state = mkTmp('h6-prop-'), row = STASH_ROW;
  const wrongHit = guarantorAnswer(jsonAnswer({ ...STASH_RULE, fixture: { ...STASH_RULE.fixture, hit: [...STASH_RULE.fixture.hit, bashCall('git status --short')] } }), { row });
  assert.deepEqual([wrongHit.state, proposalCard(wrongHit), keepProposal(state, wrongHit)], ['failed', null, null], 'failed: no card, nothing kept');
  assert.match(wrongHit.why, /^PH-no-stash: the fixture fails: hit .*git status --short.* does not hit/, 'installHookRule\'s message: the first wrong hit');
  const wrongMiss = guarantorAnswer(jsonAnswer({ ...STASH_RULE, fixture: { ...STASH_RULE.fixture, miss: [bashCall('git stash show -p')] } }), { row });
  assert.match(wrongMiss.why, /the fixture fails: miss .*git stash show -p.* hits/, 'then the first wrong miss');
  assert.match(guarantorAnswer(jsonAnswer({ ...STASH_RULE, mode: 'on' }), { row }).why, /names a mode/);
  assert.match(guarantorAnswer(jsonAnswer({ ...STASH_RULE, say: 'see ' + ['C:', 'Users', 'someone', 'CLAUDE.md'].join('/') }), { row }).why, /home path, user name or email/);
  assert.match(guarantorAnswer(jsonAnswer(skip(STASH_RULE, 'needles')), { row }).why, /needles must be/);
  assert.match(guarantorAnswer(jsonAnswer({ ...STASH_RULE, on: 'path', paths: ['x/**'] }), { row }).why, /the kind is command/);
  assert.match(guarantorAnswer(jsonAnswer(STASH_RULE) + jsonAnswer(STASH_RULE), { row }).why, /not ONE fenced JSON block \(2\)/);
  const nc = guarantorAnswer('not checkable: it is about what the program does at run time', { row: { ...row, text: 'The app never opens a window in tests.' } });
  assert.deepEqual([nc.state, nc.why], ['not-checkable', 'it is about what the program does at run time']);
  const ok = guarantorAnswer(jsonAnswer(STASH_RULE), { row });
  assert.equal(ok.state, 'card', ok.why);
  assert.deepEqual(proposalCard(ok).actions, ['watch', 'discard'], 'not a hard stop: it starts in watch');
  assert.match(proposalCard(ok).fixture, /3 hit\(s\) hit, 2 miss\(es\) miss/);
  const hard = guarantorAnswer(jsonAnswer(STASH_RULE), { row: { ...row, heading: 'Hard stops' } });
  assert.deepEqual(proposalCard(hard).actions, ['watch', 'on', 'discard'], 'an exact-match hard stop may go on at once (Q1 = A)');
  assert.ok(keepProposal(state, ok)); assert.deepEqual(proposalCards(state).map(c => [c.row, c.id]), [['D-no-stash', 'PH-no-stash']], 'ONE card');
  // a slop rule: its fixture as the check runs it, then the replay of the last 50 merges; unreplayed it is no card
  const srow = SLOP_ROW, P = SLOP_RULE;
  assert.match(guarantorAnswer(jsonAnswer({ ...P, fixture: { ...P.fixture, miss: { head: { 'a.py': 'from pyautogui import x\n' } } } }), { row: srow, replay: () => [] }).why, /P-no-pyautogui: the fixture fails: miss a\.py finds line 1/);
  assert.match(guarantorAnswer(jsonAnswer(P), { row: srow }).why, /no replay of the last 50 merges ran/);
  const s = guarantorAnswer(jsonAnswer(P), { row: srow, replay: r => (assert.equal(r.id, 'P-no-pyautogui'), [{ old: ['a.py:1'] }, { old: [] }, { old: [] }]) });
  assert.deepEqual([s.state, proposalCard(s).would, proposalCard(s).actions], ['card', 'would have stopped 1 of the last 3 merges', ['watch', 'discard']]);
});

test('H6: install writes the rule file and the row\'s link in the project folder, nothing in the repo', () => {
  const proj = mkTmp('h6-proj-'), repo = mkTmp('h6-repo-'), regF = path.join(proj, 'rules', 'slop', 'register.json');
  fs.writeFileSync(path.join(repo, 'CLAUDE.md'), '# Git\n\nNever use `git stash`: its list is shared by every worktree of this repo.\n');
  fs.mkdirSync(path.dirname(regF), { recursive: true });
  fs.writeFileSync(regF, JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [{ id: 'D-no-stash', source: 'CLAUDE.md', text: STASH_ROW.text, class: 'mechanical' }] }));
  const snap = d => fs.readdirSync(d, { recursive: true }).sort().map(f => [f, fs.statSync(path.join(d, f)).isFile() ? fs.readFileSync(path.join(d, f), 'utf8') : '/']);
  const before = snap(repo), a = guarantorAnswer(jsonAnswer(STASH_RULE), { row: STASH_ROW });
  assert.throws(() => installGuarantor(proj, a, { mode: 'on' }), /starts in watch: only an exact-match hard stop/);
  assert.throws(() => installGuarantor(proj, wrongOf(a)), /the fixture fails/, 'Install checks again: a tampered proposal is refused');
  const r = installGuarantor(proj, a, { mode: 'watch' });
  assert.deepEqual([r.id, r.kind, r.mode], ['PH-no-stash', 'hook', 'watch']);
  const rf = JSON.parse(fs.readFileSync(path.join(hookRulesDir(proj), 'PH-no-stash.json'), 'utf8'));
  assert.deepEqual([rf.mode, rf.rule], ['watch', 'D-no-stash'], 'the rule file, in watch');
  assert.deepEqual(hookRules(proj).map(x => [x.id, x.mode]), [['PH-no-stash', 'watch']], 'the hook loads it');
  assert.deepEqual(loadRegister(proj).rows[0].guarantor, { kind: 'hook', ids: ['PH-no-stash'] }, 'the row\'s link');
  assert.ok(r.written.every(f => f.startsWith(proj.split(path.sep).join('/'))), `every file written is in the project folder: ${r.written.join(', ')}`);
  assert.deepEqual(snap(repo), before, 'nothing in the repo');
  assert.throws(() => installGuarantor(proj, { ...a, row: { ...a.row, id: 'D-gone' } }), /no register row D-gone/);
});
function wrongOf(a) { return { ...a, rule: { ...a.rule, fixture: { ...a.rule.fixture, miss: [bashCall('git stash')] } } }; }

test('H6: a home move names every file, a new one too; the card lists both', () => {
  const root = mkTmp('h6-move-');
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# Rules\n\nKeep `engine/lib/x.mjs` pure.\n');
  fs.mkdirSync(path.join(root, 'tests')); fs.writeFileSync(path.join(root, 'tests', 'CLAUDE.md'), '# Tests\n');
  const row = (id, action) => ({ id, key: 'rule-home-folder', places: [{ file: path.join(root, 'CLAUDE.md'), line: 3 }], why: 'every path it names lies under engine/', action });
  const b = fixerBrief({ project: 'kestrel', dir: 'DIR-9', dec: 'DEC-1', root, rows: [row('H5-a', 'move it to engine/CLAUDE.md'), row('H5-b', 'move it to tests/CLAUDE.md'), row('H5-c', 'move it to docs/agents/<topic>.md and leave one index line')] });
  assert.match(b, /- id: H5-a\n {2}file: CLAUDE\.md:3[\s\S]*?move to: engine\/CLAUDE\.md \(a new file: create it with --- \/dev\/null/, 'the new home is named');
  assert.match(b, /- id: H5-b[\s\S]*?move to: tests\/CLAUDE\.md \(it exists: add to it/);
  assert.match(b, /- id: H5-c[\s\S]*?move to: docs\/agents\/<topic>\.md \(a new file: name it/);
  assert.match(b, /a `file:`, an `also at:` or a `move to:` line names it/);
  const notes = ['### `CLAUDE.md:3` - medium - rewrite', '```diff', '--- a/CLAUDE.md', '+++ b/CLAUDE.md', '@@ -1,3 +1,2 @@', ' # Rules', ' ', '-Keep `engine/lib/x.mjs` pure.', '```',
    '### `engine/CLAUDE.md:1` - medium - rewrite', '```diff', '--- /dev/null', '+++ b/engine/CLAUDE.md', '@@ -0,0 +1,1 @@', '+Keep `engine/lib/x.mjs` pure.', '```', '## Findings', '- H5-a: drafted', '- H5-b: skipped: x', '- H5-c: skipped: y'].join('\n');
  const res = fixResult(notes, ['H5-a', 'H5-b', 'H5-c'], { readFile: f => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch { return null; } }, rows: briefRows(b) });
  assert.deepEqual(res.hunks.map(h => [h.file, h.applies]), [['CLAUDE.md', true], ['engine/CLAUDE.md', true]], 'the card lists the old home and the new one');
});

test('H6: the register draft - found links by code, the rest briefed in batches per file, every quote checked, rows only added, ONE Apply in the project folder', () => {
  const proj = mkTmp('h6-reg-'), repo = mkTmp('h6-regrepo-');
  const claude = ['# Rules', '', 'Run tests only through `norn tests run`, never with node --test.', '', 'Never use `git stash` in any worktree.', '', 'This file was split on 3 December 2026.', '', '## Hard stops', '', 'Never edit the uplinkhub folder by hand.', ''].join('\n');
  fs.writeFileSync(path.join(repo, 'CLAUDE.md'), claude);
  const regF = path.join(proj, 'rules', 'slop', 'register.json'); fs.mkdirSync(path.dirname(regF), { recursive: true });
  fs.writeFileSync(regF, JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [{ id: 'D-never-use-git-stash', source: 'CLAUDE.md', text: 'Never use `git stash` in any worktree.', class: 'mechanical' }] }));
  const known = { hook: ['H-tests-direct', 'PH-no-stash'], slop: ['K16'], test: [], ci: [] }, reg = loadRegister(proj);
  const rules = [{ id: 'R-1', unregistered: true, home: { path: path.join(repo, 'CLAUDE.md'), line: 3 }, enforcement: { kind: 'hook', target: 'H-tests-direct' } }];
  const d = registerDraft({ files: [{ source: 'CLAUDE.md', side: 'repo', text: claude }], reg, rules, known, batch: 1 });
  assert.deepEqual(d.filled.map(w => [w.text.slice(0, 20), w.guarantor]), [['Run tests only throu', { kind: 'hook', ids: ['H-tests-direct'] }]], 'the found link is filled by code');
  assert.deepEqual(d.items.map(x => [x.id, x.line, x.hard]), [['S-1', 7, false], ['S-2', 11, true]], 'the rest: uncovered sentences only (a covered one has its row)');
  assert.equal(d.runs, 2, 'batches of policy.fixer.batch, per file');
  const b = registerBrief({ project: 'kestrel', items: d.batches[1], known, taken: d.taken, run: 2, runs: d.runs });
  assert.deepEqual(briefIds(b), ['S-2']);
  for (const l of [/^Scope: none$/m, /^Tests: none$/m, /^Builds on: none$/m, /READ-ONLY/, /The draft is 2 run\(s\); the owner's Send approves all 2, never more/, /hard stop: always a rule/, /- hook: H-tests-direct, PH-no-stash/, /Never invent one/, /not one of: D-never-use-git-stash/, /file: CLAUDE\.md:11/, /never a file of the repo/]) assert.match(b, l);
  const answer = ['- S-1: prose', '- S-2: prose'].join('\n');
  const a = registerAnswer(answer, { items: d.items, filled: d.filled, taken: d.taken, texts: { 'CLAUDE.md': claude }, known });
  assert.deepEqual(a.prose, { 'CLAUDE.md': ['This file was split on 3 December 2026.'] }, 'a dated note is prose');
  assert.deepEqual(a.rows.map(w => [w.class, w.text.slice(0, 16)]), [['mechanical', 'Run tests only t'], ['unchecked', 'Never edit the u']], 'a hard stop answered prose stays a rule');
  const bad = registerAnswer(['- S-1: rule D-never-use-git-stash proxy how: x', '- S-2: rule D-uplinkhub mechanical hook PH-made-up how: a hook'].join('\n'), { items: d.items, filled: [], taken: d.taken, texts: { 'CLAUDE.md': claude.replace('Never edit the uplinkhub', 'Do not edit the uplinkhub') }, known });
  assert.deepEqual(bad.dropped.map(x => x.id + ': ' + x.why), ['S-1: the id D-never-use-git-stash is taken', 'S-2: the quote is not in CLAUDE.md now'], 'a taken id and a quote that is gone are dropped by name');
  const inv = registerAnswer('- S-2: rule D-uplinkhub mechanical hook PH-made-up how: a hook', { items: d.items.slice(1), texts: { 'CLAUDE.md': claude }, known });
  assert.deepEqual([inv.rows[0].guarantor, inv.dropped[0].why], [undefined, 'guarantor PH-made-up is not a listed id: the row keeps no guarantor'], 'an invented id is never a guarantor');
  const before = fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8'), out = applyRegisterDraft(proj, a), after = loadRegister(proj);
  assert.deepEqual([out.added, out.prose], [2, 1]);
  assert.deepEqual(after.rows.map(w => w.id), ['D-never-use-git-stash', a.rows[0].id, a.rows[1].id], 'rows only added; the old row as it was');
  assert.ok(a.rows.every(w => /^D-[\w-]+$/.test(w.id)));
  assert.equal(fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8'), before, 'nothing in the repo');
  assert.throws(() => applyRegisterDraft(proj, a), /has D-.* already: a draft only adds rows/);
});

test('H6e: the ledger is line-grained, the draft sentence-grained - a ledger rule fills a row only for the one sentence that starts on its line', () => {
  const repo = mkTmp('h6e-reg-'), known = { hook: [], slop: [], test: ['tests/test_plots.py'], ci: [] };
  const doc = ['# Plots', '', 'Ranges are tested. Code-made ranges never draw cheap. Also fixed: x now calls y.', '', 'Plot ranges never jump on a redraw.', ''].join('\n');
  const rules = [3, 5].map((line, i) => ({ id: `R-${i}`, unregistered: true, home: { path: path.join(repo, 'CLAUDE.md'), line }, enforcement: { kind: 'test', target: 'tests/test_plots.py' } }));
  const d = registerDraft({ files: [{ source: 'CLAUDE.md', side: 'repo', text: doc }], rules, known });
  assert.deepEqual(d.filled.map(w => [w.text, w.guarantor]), [['Plot ranges never jump on a redraw.', { kind: 'test', ids: ['tests/test_plots.py'] }]], 'a line with one sentence fills from the ledger as before');
  assert.deepEqual(d.items.map(x => [x.line, x.text]), [[3, 'Ranges are tested.'], [3, 'Code-made ranges never draw cheap.'], [3, 'Also fixed: x now calls y.']], 'three sentences on the ledger line: none takes its guarantor, the run classes them');
});

test('the register draft fills a row with the test its sentence names; one that names a conftest.py goes to the run, which says how it guards or that it does not', () => {
  const known = { hook: [], slop: [], test: ['tests/conftest.py', 'tests/test_plots.py'], ci: [] };
  const d = registerDraft({ files: [{ source: 'CLAUDE.md', side: 'repo', text: 'Fonts come from `tests/conftest.py`.\n\nPlots are held by `tests/test_plots.py`.\n' }], known });
  assert.deepEqual([d.filled.map(w => w.how), d.items.map(x => x.text)], [['found by the scan: test tests/test_plots.py'], ['Fonts come from `tests/conftest.py`.']]);
});

// ---------- doc-findings-view H6b: the launcher - `norn register draft | propose <row>` start the read-only run on the fixer's queue path;
// its end is `norn fix keep RUN-n` (the tick spawns it once): the answer checked by code, ONE card kept; the run held to the worker floor ----------
const H6B_CLAUDE = ['# Rules', '', 'Run tests only through `norn tests run`, never with node --test.', '', 'Never use `git stash` in any worktree.', '', 'This file was split on 3 December 2026.', '', '## Hard stops', '', 'Never edit the uplinkhub folder by hand.', ''].join('\n');
const H6B_ROW = 'D-never-use-git-stash';
function h6world({ budget = { max_claude_workers: 0 }, guarantor = null, claude = false, doc = H6B_CLAUDE, rows = [], history = null } = {}) {
  const root = tmp('h6b-'), state = path.join(root, 'state'), repo = path.join(root, 'repo'), pdir = path.join(root, 'proj'), fwd = s => s.split(path.sep).join('/');
  fs.mkdirSync(repo, { recursive: true });
  if (history) fastRepo(repo, history, { autocrlf: false });   // a history with merges: a slop rule's replay reads them
  else { fs.writeFileSync(path.join(repo, 'CLAUDE.md'), doc); for (const a of [['init', '-q'], ['add', '.']]) execFileSync('git', a, { cwd: repo, windowsHide: true, stdio: 'ignore' }); }   // the register's repo sources are the tracked files
  const pf = path.join(pdir, 'kestrel.json'), bf = path.join(root, 'budget.json');
  fs.mkdirSync(path.dirname(registerFile(pdir)), { recursive: true });
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'kestrel', title: 'K', root: fwd(repo), policy: { lanes: {}, fixer: { batch: 2 }, executors: { docs: { executor: 'fake', model: 'm', effort: 'low' } } } }));
  fs.writeFileSync(bf, JSON.stringify(budget));
  if (claude) {   // a run on claude needs its exe in machine.json (the cap holds it queued: nothing is spawned)
    fs.mkdirSync(path.join(root, 'local'), { recursive: true });
    fs.writeFileSync(path.join(root, 'local', 'machine.json'), JSON.stringify({ schema: 1, home: fwd(root), claude: { exe: fwd(process.execPath), config_dir: fwd(path.join(root, '.claude')), projects_dir: fwd(path.join(root, '.claude', 'projects')) }, node: fwd(process.execPath), scheduler: { kind: 'cron', name: 'meta', interval_min: 5 }, dash: { port: 0, bind: '127.0.0.1' }, projects: [] }));
  }
  fs.writeFileSync(registerFile(pdir), JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [{ id: H6B_ROW, source: 'CLAUDE.md', text: 'Never use `git stash` in any worktree.', class: 'mechanical', ...(guarantor ? { guarantor } : {}) }, ...rows] }));
  const o = [], e = [], run = argv => main([...argv, '--project', pf, '--state', state, '--budget', bf], { META_ROOT: root, META_ROLE: 'owner', META_NO_TICK: '1' }, s => o.push(s), s => e.push(s));
  const files = re => { try { return fs.readdirSync(path.join(state, 'fixer')).filter(f => re.test(f)).sort().map(f => path.join(state, 'fixer', f)); } catch { return []; /* no fixer folder yet: nothing launched, no file */ } };
  const queued = () => Object.values(loadState(state).items).filter(i => i.kind === 'run' && i.state === 'queued');
  // the queue fills a queued run as a new run with the same brief; here the queued one is withdrawn and its run recorded started + ended
  const end = (brief, answer) => {
    for (const q of queued()) record(state, { kind: 'run', ev: 'withdraw', id: q.id, by: 'owner', data: { why: 'the test runs it' } });
    const notes = brief.replace(/\.brief\.md$/, '.md'); fs.writeFileSync(notes, answer);
    const r = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { lane: 'fixall', stage: path.basename(brief).startsWith('G-') ? 'guarantor' : 'register', kind: 'audit', executor: 'fake', brief, notes } });
    record(state, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { outcome: 'done', exit: 0 } });
    return r.id;
  };
  return { root, state, repo, pdir, pf, project: { state, root: repo, project_dir: pdir }, o, e, run, files, queued, end };
}

test('H6b: norn register draft starts ONE read-only register run on the fixer\'s queue path - a generated brief per batch, a job file, lane fixall stage register; a second start waits', () => {
  const w = h6world();
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), /QUEUED RUN-\d+ register draft of kestrel: run 1 of 2, 2 sentence\(s\) of CLAUDE\.md, read-only, docs class \(fake m low\)/);
  const briefs = w.files(/^register-.*\.brief\.md$/);
  assert.equal(briefs.length, 1, 'one run at a time: the next batch starts at this one\'s end');
  const b = fs.readFileSync(briefs[0], 'utf8');
  assert.deepEqual(briefIds(b), ['S-1', 'S-2']);
  for (const l of [/^Scope: none$/m, /worker floor \(none\)/, /not one of: D-never-use-git-stash/, /- hook: .*H-tests-direct/]) assert.match(b, l);
  const job = JSON.parse(fs.readFileSync(jobFile(briefs[0]), 'utf8'));
  assert.deepEqual([job.kind, job.batch], ['register', 0]);
  const q = w.queued();
  assert.deepEqual(q.map(r => [r.data.lane, r.data.stage, r.data.kind]), [['fixall', 'register', 'audit']]);
  assert.equal(w.run(['register', 'draft', '--queue']), 2);
  assert.match(w.e.join('\n'), /register run RUN-\d+ is queued \(one at a time\)/);
  assert.equal(w.files(/^register-.*\.brief\.md$/).length, 1, 'the refused start wrote no brief');
});

test('H6b: a register run\'s end is `norn fix keep RUN-n` (the tick spawns it once): the answer joins the draft, the next batch starts, the last checks all and keeps ONE draft card', () => {
  const w = h6world();
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  const r1 = w.end(w.files(/^register-.*-1\.brief\.md$/)[0], '- S-1: rule D-tests-runner mechanical hook H-tests-direct how: the test hook refuses node --test\n- S-2: prose\n');
  const calls = [], spawnFn = (exe, args) => { calls.push(args); return { pid: 1 }; }, tick = (now = Date.now()) => tickFix({ file: w.pf }, w.state, { metaCmd: 'norn.mjs', items: loadState(w.state).items, spawnFn, now });
  assert.equal(tick().length, 1);
  assert.deepEqual(calls[0], ['norn.mjs', 'fix', 'keep', r1, '--project', w.pf, '--state', w.state]);
  assert.equal(tick().length, 0, 'the stamp: no second spawn within 5 minutes');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r1]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${r1}: register draft run 1 of 2 answered\\nQUEUED RUN-\\d+ register draft of kestrel: run 2 of 2, 1 sentence\\(s\\) of CLAUDE\\.md`));
  assert.equal(registerDraftCard(w.project), null, 'no card before the last batch');
  assert.equal(tick(Date.now() + 6 * 60000).length, 0, 'a checked run is not kept again');
  const r2 = w.end(w.files(/^register-.*-2\.brief\.md$/)[0], '- S-3: prose\n');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r2]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), /register draft checked: 2 row\(s\), 1 prose, 0 dropped: ONE card on Docs > Rules/);
  const c = registerDraftCard(w.project);
  assert.deepEqual([c.rows, c.prose], [2, 1]);
  assert.deepEqual(c.sample.map(x => [x.id, x.class, x.guarantor]), [['D-tests-runner', 'mechanical', { kind: 'hook', ids: ['H-tests-direct'] }], [c.sample[1].id, 'unchecked', null]], 'a hard stop answered prose stays a rule');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r2]), 0);
  assert.match(w.o.join('\n'), new RegExp(`${r2}: already checked`));
});

// H6f (DEC-b-377): between a batch's end and its keep no run is in flight, so the open draft file itself holds a second start
test('H6f: a second register draft is refused while the first is open (its run ended, not kept: fewer answers than batches), naming the open draft and n of m answered', () => {
  const w = h6world();
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  w.end(w.files(/^register-.*-1\.brief\.md$/)[0], '- S-1: prose\n- S-2: prose\n');
  assert.equal(w.queued().length, 0, 'no run in flight: the in-flight check alone lets a second start through');
  const open = path.basename(w.files(/^register-.*\.draft\.json$/)[0]);
  assert.equal(w.run(['register', 'draft', '--queue']), 2);
  assert.match(w.e.join('\n'), new RegExp(`register draft of kestrel: draft ${open.replace(/\./g, '\\.')} is open \\(0 of 2 answered\\)`));
  assert.equal(w.files(/^register-.*\.draft\.json$/).length, 1, 'the refused start wrote no draft');
});

test('H6f: norn register draft --drop marks the open draft dropped - its keep chains no next batch and keeps no card; a new draft then starts', () => {
  const w = h6world(), drafts = () => w.files(/^register-.*\.draft\.json$/);
  assert.equal(w.run(['register', 'draft', '--drop']), 2);
  assert.match(w.e.join('\n'), /register draft of kestrel: no open draft to drop/);
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  const r1 = w.end(w.files(/^register-.*-1\.brief\.md$/)[0], '- S-1: prose\n- S-2: prose\n'), f1 = drafts()[0];
  w.o.length = 0;
  assert.equal(w.run(['register', 'draft', '--drop']), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`register draft of kestrel: dropped ${path.basename(f1).replace(/\./g, '\\.')} \\(0 of 2 answered\\)`));
  assert.ok(JSON.parse(fs.readFileSync(f1, 'utf8')).dropped, 'the draft file records the drop');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r1]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${r1}: register draft run 1 of 2 answered; the draft was dropped: no next batch, no card`));
  assert.deepEqual([w.queued().length, w.files(/^register-.*-2\.brief\.md$/).length, registerDraftCard(w.project)], [0, 0, null]);
  // the last batch of a draft dropped after its run ended: no card either
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  const f2 = drafts().find(f => f !== f1), b = s => w.files(new RegExp(`^${path.basename(f2, '.draft.json')}-${s}\\.brief\\.md$`))[0];
  assert.equal(w.run(['fix', 'keep', w.end(b(1), '- S-1: prose\n- S-2: prose\n')]), 0, w.e.join('\n'));
  const r2 = w.end(b(2), '- S-3: prose\n');
  assert.equal(w.run(['register', 'draft', '--drop']), 0, w.e.join('\n'));
  assert.equal(w.run(['fix', 'keep', r2]), 0, w.e.join('\n'));
  assert.equal(registerDraftCard(w.project), null, 'a dropped draft keeps no card');
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
});

test('H6b: norn register propose <row> starts the guarantor run of ONE register row (its place, its breaks); its end keeps ONE card, a failing answer none', () => {
  const w = h6world({ guarantor: { kind: 'hook', ids: ['PH-no-stash'] } });
  fs.mkdirSync(path.dirname(refusalsFile(w.state)), { recursive: true });
  fs.writeFileSync(refusalsFile(w.state), JSON.stringify({ at: new Date().toISOString(), run: 'RUN-7', tool: 'Bash', target: 'git stash list', rule: 'PH-no-stash', why: 'w', watch: true }) + '\n');
  assert.equal(w.run(['register', 'propose', 'D-gone', '--queue']), 2);
  assert.match(w.e.join('\n'), /no register row D-gone/);
  assert.equal(w.run(['register', 'propose', H6B_ROW, '--queue']), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`QUEUED RUN-\\d+ guarantor proposal of ${H6B_ROW}: a hook rule on a command \\(on: command\\), read-only, docs class \\(fake m low\\)`));
  const brief = w.files(new RegExp(`^G-${H6B_ROW}-.*\\.brief\\.md$`))[0], b = fs.readFileSync(brief, 'utf8');
  for (const l of [new RegExp(`# Guarantor proposal - kestrel, rule ${H6B_ROW}`), /places: CLAUDE\.md:5/, /RUN-7 .*Bash `git stash list` \(watch: would have stopped\)/]) assert.match(b, l);
  const rule = { ...STASH_RULE, rule: H6B_ROW };
  const bad = w.end(brief, jsonAnswer({ ...rule, fixture: { ...rule.fixture, hit: [...rule.fixture.hit, bashCall('git status --short')] } }));
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', bad]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${bad}: guarantor proposal of ${H6B_ROW} failed: PH-no-stash: the fixture fails: hit .*git status --short`));
  assert.deepEqual(proposalCards(w.state), [], 'a failing answer is no card');
  assert.equal(w.run(['register', 'propose', H6B_ROW, '--queue']), 0, w.e.join('\n'));
  const brief2 = w.files(new RegExp(`^G-${H6B_ROW}-.*\\.brief\\.md$`)).find(f => f !== brief), ok = w.end(brief2, jsonAnswer(rule));
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', ok]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${ok}: guarantor proposal PH-no-stash of ${H6B_ROW}: ONE card on Docs > Guarantors`));
  assert.deepEqual(proposalCards(w.state).map(c => [c.row, c.id, c.actions]), [[H6B_ROW, 'PH-no-stash', ['watch', 'discard']]]);
});

test('H6b: the run is raised to the worker floor whatever the docs class routes - a lower Claude model raised, another family on claude at the floor; the brief says the same floor', () => {
  const f = { model: 'claude-opus-5-5', effort: 'high' };
  assert.deepEqual(floorPick({ executor: 'codex', model: 'gpt-5' }, f), { executor: 'claude', model: 'claude-opus-5-5', effort: 'high' }, 'a family the floor cannot rank runs on claude at the floor');
  assert.deepEqual(floorPick({ executor: 'claude', model: 'claude-haiku-5-5', effort: 'low' }, f), { executor: 'claude', model: 'claude-opus-5-5', effort: 'high' });
  assert.deepEqual(floorPick({ executor: 'claude', model: 'claude-opus-5-5', effort: 'xhigh' }, f), { executor: 'claude', model: 'claude-opus-5-5', effort: 'xhigh' }, 'at or above the floor: as routed');
  assert.deepEqual(floorPick({ executor: 'fake', model: 'm' }, null), { executor: 'fake', model: 'm' }, 'no floor: as routed');
  const w = h6world({ budget: { max_claude_workers: 0, worker_min_model: 'claude-opus-5-5', worker_min_effort: 'high' }, claude: true });
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), /docs class \(claude claude-opus-5-5 high\)/);
  assert.match(fs.readFileSync(w.files(/^register-.*\.brief\.md$/)[0], 'utf8'), /worker floor \(claude-opus-5-5 or a stronger Claude model, effort high or higher\)/);
});

test('H6b: the switch asks in the card\'s words - Install off (watch) / on and Discard for a proposal, Apply / Discard for the register draft, Switch a -> b for a guarantor row', async () => {
  const { acts } = await import('../engine/dash/pages/context-acts.mjs');
  const asked = [], sent = [], was = globalThis.prompt, c = { S: { project: 'kestrel', parts: {} }, post: async (u, b) => { sent.push(b); return {}; }, err: () => {}, render: () => {} };
  globalThis.prompt = q => { asked.push(q); return 'why'; };
  try {
    for (const [id, from, to] of [['PH-no-stash', 'proposed', 'watch'], ['PH-no-stash', 'proposed', 'on'], ['PH-no-stash', 'proposed', 'discard'], ['register', 'drafted', 'apply'], ['register', 'drafted', 'discard'], ['PH-no-stash', 'watch', 'on']]) await acts['guarantor-switch']({ dataset: { id, from, to }, disabled: false }, c);
  } finally { globalThis.prompt = was; }
  assert.deepEqual(asked.map(q => q.replace(/: your reason.*$/, '')), ['Install PH-no-stash off (watch)', 'Install PH-no-stash on', 'Discard the proposed guarantor PH-no-stash', 'Apply the register draft', 'Discard the register draft', 'Switch PH-no-stash watch -> on']);
  assert.deepEqual(sent.map(b => [b.from, b.to]), [['proposed', 'watch'], ['proposed', 'on'], ['proposed', 'discard'], ['drafted', 'apply'], ['drafted', 'discard'], ['watch', 'on']], 'the route gets the same from / to');
});

// ---------- doc-findings-view H6-FIX (NOTES `## H6-CHECK` points 2, 4, 7, 12): the answer side and the slop brief, before the first real run ----------
test('H6-FIX: a rule line that does not parse is dropped by name (C10); `none` (C3) and ids with ", " (C4) are read; the made row only for a hard stop answered prose', () => {
  const doc = ['# Rules', '', 'Never use `git stash` in any worktree.', '', 'Prefer short commits.', '', 'Keep the docs plain.', '', '## Hard stops', '', 'Never edit the uplinkhub folder by hand.', ''].join('\n');
  const known = { hook: ['H-tests-direct', 'PH-no-stash'], slop: [], test: [], ci: [] }, d = registerDraft({ files: [{ source: 'CLAUDE.md', side: 'repo', text: doc }], known });
  const S = Object.fromEntries(d.items.map(x => [x.text.split(' ').slice(0, 2).join(' '), x.id])), sid = k => S[k] ?? assert.fail(`no item for ${k}: ${JSON.stringify(S)}`);
  const b = registerBrief({ project: 'kestrel', items: d.items, known, taken: d.taken });
  for (const l of [/no guarantor: leave that part out/, /read the lines around it/]) assert.match(b, l);
  const answer = [`- ${sid('Never use')}: rule D-no-stash mechanical hook PH-no-stash, H-tests-direct how: two hooks`, `- ${sid('Prefer short')}: rule D-short-commits voice none how: a reader judges it`,
    `- ${sid('Keep the')}: rule mechanical hook PH-no-stash how: the hook`, `- ${sid('Never edit')}: prose`].join('\n');
  const a = registerAnswer(answer, { items: d.items, taken: d.taken, texts: { 'CLAUDE.md': doc }, known });
  assert.deepEqual(a.rows.map(w => [w.id, w.class, w.guarantor ?? null, w.how]), [['D-no-stash', 'mechanical', { kind: 'hook', ids: ['PH-no-stash', 'H-tests-direct'] }, 'two hooks'],
    ['D-short-commits', 'voice', null, 'a reader judges it'], [a.rows[2].id, 'unchecked', null, 'a hard stop: always a rule (the run said prose)']]);
  assert.deepEqual(a.dropped, [{ id: sid('Keep the'), why: 'the rule line does not parse: "mechanical hook PH-no-stash how: the hook"' }], 'the run\'s class is never replaced by a made row');
  const hardBad = registerAnswer(`- ${sid('Never edit')}: rule uplinkhub hard`, { items: d.items.filter(x => x.hard), texts: { 'CLAUDE.md': doc }, known });
  assert.deepEqual([hardBad.rows, hardBad.dropped.map(x => x.why)], [[], ['the rule line does not parse: "uplinkhub hard"']], 'a hard stop whose rule line does not parse is dropped by name too');
});

test('H6-FIX: a slop pattern that does not compile is a failed answer, never a throw; a ^ pattern that fires on line 1 only fails its fixture; the card counts the merges it could not run on', () => {
  let bad; assert.doesNotThrow(() => { bad = guarantorAnswer(jsonAnswer({ ...SLOP_RULE, patterns: ['import pyautogui('] }), { row: SLOP_ROW, replay: () => [] }); });
  assert.deepEqual([bad.state, proposalCard(bad)], ['failed', null]);
  assert.match(bad.why, /^P-no-pyautogui: the fixture fails: it could not run \(Invalid regular expression/);
  const anchored = guarantorAnswer(jsonAnswer({ ...SLOP_RULE, patterns: ['^\\s*(?:import|from)\\s+pyautogui\\b'] }), { row: SLOP_ROW, replay: () => [] });
  assert.deepEqual([anchored.state, anchored.why], ['failed', 'P-no-pyautogui: the fixture fails: hit a.py finds nothing'], 'every hit is checked with a line before it: ^ is the file\'s start');
  const ok = guarantorAnswer(jsonAnswer(SLOP_RULE), { row: SLOP_ROW, replay: () => [{ old: ['a.py:2'], unrun: [] }, { old: [], unrun: ['P-no-pyautogui could not run'] }, { old: [], unrun: [] }] });
  assert.equal(proposalCard(ok).would, 'would have stopped 1 of the last 3 merges (it could not run on 1)');
  // the slop brief: the slop lines, none of the command rule's; "none recorded" only where breaks were measured
  const g = guarantorBrief({ project: 'kestrel', row: SLOP_ROW, floor: null });
  for (const l of [/## Its breaks in the last 30 days \(not measured\)/, /`\^` is the file's start/, /\(\?<=\^\|\\n\)/, /`files` and `exclude` do not apply to the fixture/, /`explain\.why` names the rule's home \(file and heading\)/, /no URL/,
    /If this kind cannot express the rule, answer "not checkable: <the kind that could>"/]) assert.match(g, l);
  for (const l of [/bash -c/, /read-only form/, /<program> log --grep/, /`say` names/, /none recorded/]) assert.doesNotMatch(g, l);
  assert.match(guarantorBrief({ project: 'kestrel', row: SLOP_ROW, breaks: [] }), /\(0\)[^\n]*\n {2}- none recorded/);
  assert.match(guarantorBrief({ project: 'kestrel', row: SLOP_ROW, breaks: [{ run: 'RUN-5', at: '2026-12-01T10:00:00Z', target: 'b.py:2 import pyautogui', found: true }] }), /RUN-5 2026-12-01T10:00Z: `b\.py:2 import pyautogui` \(a slop finding\)/);
});

const PY_ROW = { id: SLOP_ROW.id, source: 'CLAUDE.md', text: SLOP_ROW.text, class: 'mechanical' }, PY_DOC = H6B_CLAUDE.replace('## Hard stops', `${SLOP_ROW.text}\n\n## Hard stops`);
test('H6-FIX: a slop proposal through `norn fix keep` - its breaks are the row\'s slop findings, keep replays the rule over the repo\'s merges and keeps ONE card', () => {
  const py = 'import os\nimport pyautogui\n';
  const w = h6world({ rows: [{ ...PY_ROW, guarantor: { kind: 'slop', ids: ['K-pyautogui'] } }], history: [{ ref: 'main', msg: 'base', files: { 'CLAUDE.md': PY_DOC } },
    { ref: 'feat/x', from: 0, msg: 'x', files: { 'a.py': py } }, { ref: 'main', from: 0, merge: [1], msg: 'merge x', files: { 'a.py': py } }] });
  fs.mkdirSync(path.join(w.state, 'slop'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'slop', 'checks.jsonl'), JSON.stringify({ branch: 'norn/b/x', run: 'RUN-5', at: new Date().toISOString(), findings: [{ rule: 'K-pyautogui', file: 'b.py', line: 2, snippet: 'import pyautogui', fp: 'f1', new: true }, { rule: 'K-other', file: 'c.py', line: 1, snippet: 'x', fp: 'f2', new: true }, { rule: 'K-pyautogui', file: '*', line: 0, snippet: 'could-not-run', fp: 'f3', new: true, unrun: true }] }) + '\n');
  assert.equal(w.run(['register', 'propose', PY_ROW.id, '--queue']), 0, w.e.join('\n'));
  const brief = w.files(/^G-D-no-pyautogui-.*\.brief\.md$/)[0], b = fs.readFileSync(brief, 'utf8');
  for (const l of [/## Its breaks in the last 30 days \(1\)/, /RUN-5 .*`b\.py:2 import pyautogui` \(a slop finding\)/, /## The kind: a slop pattern rule/]) assert.match(b, l);
  const r = w.end(brief, jsonAnswer(SLOP_RULE));
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${r}: guarantor proposal P-no-pyautogui of D-no-pyautogui: ONE card on Docs > Guarantors \\(would have stopped 1 of the last 1 merges\\)`));
  assert.deepEqual(proposalCards(w.state).map(c => [c.row, c.id, c.would]), [['D-no-pyautogui', 'P-no-pyautogui', 'would have stopped 1 of the last 1 merges']]);
});

test('H6-FIX: a check that throws in `norn fix keep` marks the job failed, so the tick never spawns keep for it again; a row with no guarantor has its breaks not measured', () => {
  const w = h6world({ rows: [PY_ROW], doc: PY_DOC });   // a repo with no commit: the replay's git log throws
  assert.equal(w.run(['register', 'propose', PY_ROW.id, '--queue']), 0, w.e.join('\n'));
  const brief = w.files(/^G-D-no-pyautogui-.*\.brief\.md$/)[0];
  assert.match(fs.readFileSync(brief, 'utf8'), /## Its breaks in the last 30 days \(not measured\)\n {2}- not measured: the row has no hook or slop guarantor/);
  const r = w.end(brief, jsonAnswer(SLOP_RULE));
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r]), 1);
  assert.match(w.o.join('\n'), new RegExp(`${r}: guarantor proposal of D-no-pyautogui: the check threw: git log`));
  assert.deepEqual([JSON.parse(fs.readFileSync(jobFile(brief), 'utf8')).checked.state, proposalCards(w.state)], ['failed', []]);
  assert.deepEqual(unkept(loadState(w.state).items), [], 'checked: the tick spawns no second keep');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r]), 0);
  assert.match(w.o.join('\n'), /already checked .*: failed\)/);
});

// slop-rules-ui S2 row 6: one writer of overrides.json - Install of a slop proposal and the switch route go through check.mjs overridePlan
test('S2: installGuarantor and the switch route leave the same bytes in overrides.json for the same change (one writer)', async () => {
  const seed = dir => { const d = path.join(dir, 'rules', 'slop'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'overrides.json'), '{"K16":{"level":"WARN"}}');
    fs.writeFileSync(registerFile(dir), JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [SLOP_ROW] })); return path.join(d, 'overrides.json'); };
  const a = guarantorAnswer(jsonAnswer(SLOP_RULE), { row: SLOP_ROW, replay: () => [] });
  assert.equal(a.state, 'card', a.why);
  const proj = mkTmp('s2-one-writer-'), of = seed(proj);
  installGuarantor(proj, a, { mode: 'watch' });
  const viaInstall = fs.readFileSync(of, 'utf8');
  assert.deepEqual(JSON.parse(viaInstall), { K16: { level: 'WARN' }, 'P-no-pyautogui': { shadow: true } });
  const f = await fixture();
  try {
    const of2 = seed(f.pa.project_dir);
    installGuarantor(f.pa.project_dir, { ...a, on_ok: true }, { mode: 'on' });
    assert.equal(JSON.parse(fs.readFileSync(of2, 'utf8'))['P-no-pyautogui'], undefined, 'on is the rule file\'s own state: no patch entry');
    const r = await f.post('/api/guarantor', { project: 'kestrel', id: 'P-no-pyautogui', from: 'on', to: 'watch', why: 'watch it first' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(fs.readFileSync(of2, 'utf8'), viaInstall, 'the same bytes');
  } finally { await f.done(); }
});
