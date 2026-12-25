// SloppaChoppa stage F (RM-43): the second voice - the `model` rule kind. Temp git repos; the model is the fake executor (FAKE_RESULT =
// the canned answer) or a recorded answer: no real model call. The quote check, the docs / test-only skips, the ranked budget, the
// routing, the findings' way back to their author; RM-a-68: the risk gate that spends short reads on the riskiest diffs; no-shim S1 (RM-38): M2's
// question, its leads, and a short day's reads spent on shim-like diffs first.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRules, slopCheck, fingerprint, matchAny, replay } from '../engine/lib/slop/check.mjs';
import { renderDaily, blindSpots } from '../engine/lib/slop/daily.mjs';
import { makeTool } from '../engine/lib/slop/tools.mjs';
import { VOICE, voicePrompt, parseHunks, voiceRoute, voiceCall, askVoice, branchClass, voiceGate, VOICE_GATE, leadLines } from '../engine/lib/slop/voice.mjs';
import { codeIndex } from '../engine/lib/codeindex.mjs';
import { codeSignals, writeSignals } from '../engine/lib/codesignals.mjs';
import { SETTINGS, applySettings, sectionOf } from '../engine/lib/policy.mjs';
import { hostWrite, voiceReadsToday, slopChecks, slopAnswers, handedOf, asksOn } from '../engine/lib/slop/host.mjs';
import { endCheck } from '../engine/lib/slop/runend.mjs';
import { doorCheck } from '../engine/lib/slop/door.mjs';
import { slopCmd } from '../engine/lib/slop/cli.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { localMidnight } from '../engine/lib/clock.mjs';
import { noToolRules } from './helpers/slop.mjs';

const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
function repoOf(base, head) {
  const dir = mkTmp('slop-voice-'), put = files => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'core.autocrlf', 'false');
  put(base); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', 'base'); git(dir, 'checkout', '-q', '-b', 'feat/v');
  put(head); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'head');
  return dir;
}
const MODEL = loadRules().filter(r => r.kind === 'model');
const isModel = f => MODEL.some(m => m.id === f.rule);
const answer = findings => JSON.stringify({ findings });
// a tool that records the model prompts it got and answers with `text`
const asking = text => { const asked = []; const tool = (rule, _side) => { if (rule.kind !== 'model') return null; asked.push(rule); return text; }; tool.asked = asked; return tool; };
// f() with the fake voice answering from the file ans
const faked = (ans, f) => { const was = process.env.FAKE_RESULT; process.env.FAKE_RESULT = ans; try { return f(); } finally { if (was === undefined) delete process.env.FAKE_RESULT; else process.env.FAKE_RESULT = was; } };

test('the six questions ship as model rules at WARN, so their findings go to the author; M4 (a hunk the brief does not ask for) is in watch', () => {
  assert.deepEqual(MODEL.map(r => r.id), ['M1', 'M2', 'M3', 'M4', 'M5', 'M6']);
  for (const r of MODEL) { assert.equal(!!r.shadow, r.id === 'M4', r.id); assert.equal(r.level, 'WARN', r.id); assert.ok(r.question.length > 20, r.id); }
  assert.deepEqual(MODEL.filter(r => r.on.includes('tests')).map(r => r.id), ['M3'], 'a test-only branch asks question 3 alone');
});

test('the quote check: a finding stays only when its quote is an added line of its file; fingerprint = rule + file + quote; at most 10', () => {
  const added = Array.from({ length: 12 }, (_, i) => `export const v${i} = ${i};`);
  const repo = repoOf({ 'src/a.mjs': 'export const old = 1;\n' }, { 'src/a.mjs': ['export const old = 1;', ...added].join('\n') + '\n', 'src/b.mjs': 'export const b = 2;\n' });
  const tool = asking(answer([
    { rule: 'M1', file: 'src/a.mjs', quote: 'export const old = 1;', why: 'a base line: invented' },
    { rule: 'M1', file: 'src/a.mjs', quote: 'export const nowhere = 0;', why: 'no such line' },
    { rule: 'M1', file: 'src/b.mjs', quote: 'export const v1 = 1;', why: 'the right line in the wrong file' },
    { rule: 'M9', file: 'src/a.mjs', quote: 'export const v1 = 1;', why: 'a rule nobody asked' },
    { rule: 'M6', file: 'src/a.mjs', quote: '   export  const v0 = 0;  ', why: 'whitespace aside, an added line' },
    ...added.slice(1).map(q => ({ rule: 'M1', file: 'src/a.mjs', quote: q, why: 'one' })),
  ]));
  const r = slopCheck({ repo, base: 'main', rules: MODEL, tool });
  assert.equal(tool.asked.length, 1, 'ONE call for all six questions');
  assert.equal(r.findings.length, VOICE.max_findings);
  assert.ok(r.findings.every(f => f.file === 'src/a.mjs' && added.includes(f.snippet) && !f.shadow && f.voice && f.new && f.level === 'WARN'));
  const m6 = r.findings.find(f => f.rule === 'M6');
  assert.equal(m6.line, 2, 'the line of the quoted added line');
  assert.equal(m6.fp, fingerprint('M6', 'src/a.mjs', 'export const v0 = 0;'));
  assert.deepEqual(r.blocks, [], 'a WARN never holds');
});

test('a docs-only branch is not read; a test-only branch asks question 3 alone; a code branch asks all six', () => {
  const docs = asking(answer([]));
  slopCheck({ repo: repoOf({ 'README.md': 'a\n' }, { 'README.md': 'b\n', 'docs/x.md': 'c\n' }), base: 'main', rules: MODEL, tool: docs });
  assert.equal(docs.asked.length, 0);
  const tests = asking(answer([]));
  slopCheck({ repo: repoOf({ 'tests/a.test.mjs': 'a\n' }, { 'tests/a.test.mjs': 'b\n', 'README.md': 'c\n' }), base: 'main', rules: MODEL, tool: tests });
  assert.equal(tests.asked.length, 1);
  assert.match(tests.asked[0].prompt, /^M3: /m);
  assert.doesNotMatch(tests.asked[0].prompt, /^M[124-6]: /m);
  const code = asking(answer([]));
  slopCheck({ repo: repoOf({ 'src/a.mjs': 'a\n' }, { 'src/a.mjs': 'b\n' }), base: 'main', rules: MODEL, tool: code });
  assert.equal(code.asked[0].id, 'M1+M2+M3+M4+M5+M6');
});

test('the input is ranked and capped: rule-hit hunks first, then code, then tests; what does not fit is listed by name', () => {
  const big = 'x'.repeat(Math.floor(VOICE.diff_tokens * VOICE.bytes_per_token * 0.6));
  const hunk = (file, line, text) => ({ file, text: `@@ -0,0 +${line},1 @@\n+${text}`, added: [{ line, text }] });
  const hunks = [hunk('tests/t.test.mjs', 1, big), hunk('src/plain.mjs', 1, big), hunk('src/hit.mjs', 7, big)];
  const p = voicePrompt({ rules: MODEL.filter(r => r.id === 'M1'), hunks, hits: [{ rule: 'K19', file: 'src/hit.mjs', line: 7, msg: 'drops the error', snippet: 'catch { return null; }' }],
    brief: 'Intro\nScope: src/**\n1. add the hit\n2. nothing else\nprose', context: [], match: matchAny });
  assert.deepEqual(p.shown, ['src/hit.mjs'], 'the hunk with a rule hit wins the budget');
  assert.deepEqual(p.listed.sort(), ['src/plain.mjs', 'tests/t.test.mjs']);
  assert.match(p.prompt, /K19 src\/hit\.mjs:7 drops the error/);
  assert.match(p.prompt, /Scope: src\/\*\*\n1\. add the hit\n2\. nothing else/);
  assert.doesNotMatch(p.prompt, /Intro|prose/);
  const q = voicePrompt({ rules: MODEL.filter(r => r.id === 'M1'), hunks: [hunk('tests/t.test.mjs', 1, 'x'), hunk('src/plain.mjs', 1, 'y')], match: matchAny });
  assert.ok(q.prompt.indexOf('--- src/plain.mjs') < q.prompt.indexOf('--- tests/t.test.mjs'), 'code before tests');
  assert.equal(branchClass(['docs/a.md', 'tests/b.test.mjs'], matchAny), 'tests');
  assert.equal(parseHunks('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d\n').map(h => h.added.map(a => a.line)).join(), '2,3');
});

// no-shim S1 (RM-38): M2's question carries the three cases the hand check found wrong or unclear, and its leads (rule data, never
// findings) put a shim-like hunk first when the budget cuts
const M2 = MODEL.find(r => r.id === 'M2');
test('M2 asks with the three cases: a stale name is no shim, a second source current code still writes is no shim, quote the line that keeps the old form', () => {
  const p = voicePrompt({ rules: [M2], hunks: [], match: matchAny }).prompt;
  for (const re of [/a name that is merely stale[^.]*is no shim/i, /a second source that current code still writes is no shim/i, /quote the line that keeps the old form alive, not its caller/i]) { assert.match(M2.question, re); assert.match(p, re); }
});

test('M2\'s leads: a hunk with a two-key ?? on one object, words for an old format or a name alternation goes before a plain hunk when the budget cuts; a lead is never a finding', () => {
  const big = 'x'.repeat(Math.floor(VOICE.diff_tokens * VOICE.bytes_per_token * 0.6));
  const hunk = (file, line, text) => ({ file, text: `@@ -0,0 +${line},1 @@\n+${text}`, added: [{ line, text }] });
  for (const lead of ['const key = o.key ?? o.k;', '// a log from before the origin field: plain text is the owner\'s', 'const re = /^(norn|meta) tests/;']) {
    const p = voicePrompt({ rules: [M2], hunks: [hunk('src/plain.mjs', 1, big), hunk('src/inbox.mjs', 3, `${lead} // ${big}`)], match: matchAny });
    assert.deepEqual(p.shown, ['src/inbox.mjs'], lead);
  }
  const plain = voicePrompt({ rules: [M2], hunks: [hunk('src/plain.mjs', 1, big), hunk('src/inbox.mjs', 3, `const key = o.key ?? fallback; // ${big}`)], match: matchAny });
  assert.deepEqual(plain.shown, ['src/plain.mjs'], 'two objects: no lead, arrival order');
  assert.deepEqual(leadLines([hunk('tests/a.test.mjs', 1, 'const k = o.key ?? o.k;'), hunk('docs/a.md', 1, 'a file from before the field'), hunk('src/a.mjs', 4, 'const k = o.key ?? o.k;')], [M2], matchAny),
    [{ rule: 'M2', file: 'src/a.mjs', line: 4, text: 'const k = o.key ?? o.k;' }], 'code lines only: a test or a doc is no lead');
  const repo = repoOf({ 'src/a.mjs': 'export const a = 1;\n' }, { 'src/a.mjs': 'export const a = 1;\nexport const k = o => o.key ?? o.k;\n' });
  const r = slopCheck({ repo, base: 'main', rules: [M2], tool: asking(answer([])) });
  assert.deepEqual(r.findings, [], 'the lead orders the input; only the model makes a finding');
});

test('the run end calls the routed executor once, no tools (the fake executor); with no route a model rule is not asked: no finding, named in unasked', () => {
  const repo = repoOf({ 'src/a.mjs': 'export const a = 1;\n' }, { 'src/a.mjs': 'export const a = 1;\nexport const t = () => new Promise(r => setTimeout(r, 45000));\n' });
  const ans = path.join(mkTmp('slop-voice-ans-'), 'answer.md');
  fs.writeFileSync(ans, 'Here it is:\n```json\n' + answer([{ rule: 'M6', file: 'src/a.mjs', quote: 'export const t = () => new Promise(r => setTimeout(r, 45000));', why: 'a timeout the owner tunes' }]) + '\n```\n');
  const route = voiceRoute({ project: { policy: { slop: { voice_reader: 'fake' } } }, author: 'claude' });
  assert.equal(route.executor, 'fake');
  const r = slopCheck({ repo, base: 'main', rules: MODEL, tool: makeTool({ voice: route, env: { ...process.env, FAKE_RESULT: ans } }) });
  assert.ok(!r.findings.some(f => f.unrun), 'every model rule ran');
  assert.deepEqual(r.findings.map(f => [f.rule, f.line]), [['M6', 2]]);
  assert.match(r.findings[0].msg, /a timeout the owner tunes/);
  assert.deepEqual(r.unasked, [], 'a voice is routed: every model rule was asked');
  const none = slopCheck({ repo, base: 'main', rules: MODEL, tool: makeTool() });
  assert.deepEqual(none.findings.filter(isModel), [], 'no route by design: no model rule is asked, so none is a finding');
  assert.deepEqual(none.unasked, MODEL.map(m => m.id), 'the result names them');
  assert.deepEqual(none.blocks, []);
});

test('a run end with no route is a finding, and says so', () => {
  const repo = repoOf({ 'src/a.mjs': 'export const a = 1;\n' }, { 'src/a.mjs': 'export const a = 2;\n' });
  const state = mkTmp('slop-voice-noroute-'), pd = noToolRules(mkTmp('slop-voice-proj-'));
  const c = endCheck({ repo, state, projectDir: pd, voice: null });
  assert.deepEqual(c.result.findings.filter(isModel).map(f => [f.rule, f.level, f.msg, f.unrun]), MODEL.map(m => [m.id, 'WARN', 'could not run: no second voice is routed for this run', true]));
  assert.deepEqual(c.result.unasked, [], 'a run end asks: its tool is the wrapper');
});

test('a replay of a model rule says it was not asked', () => {
  const repo = repoOf({ 'src/a.mjs': 'export const a = 1;\n' }, { 'src/a.mjs': 'export const a = 2;\n' });
  git(repo, 'checkout', '-q', 'main'); git(repo, 'merge', '-q', '--no-ff', '-m', 'merge feat/v', 'feat/v');
  const rows = replay({ repo, old: 'M2', as: ['M2'], last: 5 });
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].unrun, rows[0].old, rows[0].new], [['M2 not asked: a replay has no second voice'], [], []]);
});

test('with no reader set the route is the author family at another model of the policy table, no tools; never another family', () => {
  const project = { policy: {} };   // the defaults: review = codex-sol, critical_implementation = implementer at Opus, docs = runner at Sonnet
  const opus = voiceRoute({ project, author: 'claude', authorModel: 'claude-opus-5-5' });
  assert.deepEqual([opus.executor, opus.family, opus.mode, opus.model, opus.cap], ['claude', 'claude', 'no-tools', 'claude-sonnet-5-5', 15], 'an Opus branch is read by the Sonnet row');
  assert.equal(voiceRoute({ project, author: 'claude', authorModel: 'claude-sonnet-5-5' }).model, 'claude-opus-5-5', 'and the reverse');
  const all = c => ({ policy: { executors: Object.fromEntries(['implementation', 'critical_implementation', 'review', 'diagnosis', 'planning', 'chores', 'passfail', 'images', 'docs'].map(k => [k, c])) } });
  const same = voiceRoute({ project: all({ executor: 'claude', model: 'claude-x', effort: 'low' }), author: 'claude', authorModel: 'claude-x' });
  assert.deepEqual([same.executor, same.mode, same.model], ['claude', 'no-tools', 'claude-x'], 'the table names no other model: the same one');
  const withFake = { policy: { executors: { review: { executor: 'fake', model: '', effort: '' } } } };
  assert.equal(voiceRoute({ project: withFake, author: 'claude', authorModel: 'claude-opus-5-5' }).family, 'claude', 'another family with no-tools is never the default');
  const typed = { executors: { tp: { type: 'openai-compatible', base_url: 'http://127.0.0.1:1/v1', model: 'tp-1', key_env: 'TP_KEY' } }, policy: { executors: { chores: { executor: 'tp', model: 'tp-1', effort: '' } } } };
  assert.equal(voiceRoute({ project: typed, author: 'claude', authorModel: 'claude-opus-5-5' }).family, 'claude', 'a typed executor on another account is never the default');
  assert.equal(voiceRoute({ project: all({ executor: 'claude', model: 'claude-x', effort: 'low' }), author: 'claude' }).model, 'claude-x', 'the author model unknown: the first row of the family');
  assert.equal(voiceRoute({ project, author: 'codex-sol', authorModel: 'gpt-x' }), null, 'the author family has no no-tools mode: no default read (never another vendor)');
});

test('a named reader: allowed for review or never routed (the save refuses it, 400); read-only when its family has no no-tools mode', () => {
  const named = voiceRoute({ project: { policy: { slop: { voice_reader: 'codex-sol gpt-x' } } }, author: 'claude', authorModel: 'claude-opus-5-5' });
  assert.deepEqual([named.executor, named.mode, named.model], ['codex-sol', 'read-only', 'gpt-x'], 'a named reader with its model');
  assert.equal(voiceRoute({ project: { policy: { slop: { voice_reader: 'codex-sol' } } }, author: 'claude' }).model, 'gpt-6.1-sol', 'no model named: its row of the policy table');
  const typed = { executors: { tp: { type: 'openai-compatible', base_url: 'http://127.0.0.1:1/v1', model: 'tp-1', key_env: 'TP_KEY' } } };
  assert.equal(voiceRoute({ project: { ...typed, policy: { slop: { voice_reader: 'tp' } } }, author: 'claude' }), null, 'a typed executor does chores and pass/fail only: never a reader');
  assert.equal(voiceRoute({ project: { ...typed, policy: { slop: { voice_reader: 'tp' }, allowed_classes: { tp: ['review'] } } }, author: 'claude' })?.executor, 'tp', 'allowed for review: routed');
  const extra = { providers: ['tp'] };
  assert.throws(() => applySettings({ policy: {} }, { 'policy.slop.voice_reader': 'tp' }, extra), e => e.status === 400 && /not allowed to do review/.test(e.message));
  assert.throws(() => applySettings({ policy: {} }, { 'policy.slop.voice_reader': 'nobody' }, extra), e => e.status === 400, 'an unknown executor');
  assert.throws(() => applySettings({ policy: { slop: { voice_reader: 'tp' }, allowed_classes: { tp: ['review'] } } }, { 'policy.allowed_classes.tp': ['chores'] }, extra), e => e.status === 400, 'narrowing the reader out of review is refused too');
  assert.equal(applySettings({ policy: {} }, { 'policy.slop.voice_reader': 'codex-sol gpt-x' }, extra).policy.slop.voice_reader, 'codex-sol gpt-x');
  assert.equal(applySettings({ policy: { slop: { voice_reader: 'codex-sol' } } }, { 'policy.slop.voice_reader': 'default' }, extra).policy.slop.voice_reader, 'default');
  const row = SETTINGS.find(s => s.key === 'policy.slop.voice_reader');
  assert.deepEqual([row.label, sectionOf(row).join('/'), SETTINGS.indexOf(row) - SETTINGS.findIndex(s => s.key === 'policy.slop.voice_reads_per_day')], ['Second voice: reader', 'voice/onoff', 1], 'beside the cap');
});

test('a read runs lean in its own empty folder: the prompt on stdin, no memory, skills, hooks or MCP servers; read-only in the empty folder', () => {
  const route = voiceRoute({ project: { policy: {} }, author: 'claude', authorModel: 'claude-opus-5-5' });
  const at = mkTmp('slop-voice-call-'), c = voiceCall({ ...route, exe: 'claude' }, at), a = c.cmd.args;
  for (const flag of ['--strict-mcp-config', '--disable-slash-commands', '--exclude-dynamic-system-prompt-sections']) assert.ok(a.includes(flag), flag);
  assert.equal(a[a.indexOf('--setting-sources') + 1], 'project,local', 'no user setup: no user memory, hooks, plugins');
  assert.equal(a[a.indexOf('--tools') + 1], '', 'no tools');
  assert.ok(!a.includes('--mcp-config') && !a.includes('--agent'), a.join(' '));
  // every claude run carries --settings (harness/claude.mjs NO_ATTRIBUTION): no hooks in it, only attribution off
  assert.deepEqual(JSON.parse(a[a.indexOf('--settings') + 1]), { hooks: {}, attribution: { commit: '', pr: '' } });
  assert.deepEqual(a.flatMap((x, i) => (x === '--add-dir' ? [a[i + 1]] : [])), [c.cwd], 'the empty folder only');
  assert.deepEqual(fs.readdirSync(c.cwd), [], 'nothing in the folder the voice reads');
  assert.ok(!c.brief.startsWith(c.cwd) && !c.final.startsWith(c.cwd));
  const ro = voiceCall({ ...voiceRoute({ project: { policy: { slop: { voice_reader: 'codex-sol' } } }, author: 'claude' }), exe: 'codex' }, at);
  assert.ok(ro.cmd.args.includes('read-only') && !ro.cmd.args.includes('workspace-write'), ro.cmd.args.join(' '));
  assert.equal(voiceCall({ executor: 'fake', family: 'fake', model: 'fake', effort: 'low', mode: 'no-tools' }, at).cmd.args.includes('--read-only'), false);
});

test('a reader whose exe is a Windows npm .cmd shim spawns (node + its entry, no shell)', { skip: process.platform !== 'win32' }, () => {
  const bin = mkTmp('slop-voice-shim-');
  fs.writeFileSync(path.join(bin, 'cli.js'), "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(JSON.stringify({result:s.length?'{\"findings\":[]}':'no stdin'})));\n");
  fs.writeFileSync(path.join(bin, 'claude.cmd'), '@ECHO off\r\n"%_prog%"  "%dp0%\\cli.js" %*\r\n');
  const route = { ...voiceRoute({ project: { policy: {} }, author: 'claude', authorModel: 'claude-opus-5-5' }), exe: path.join(bin, 'claude.cmd') };
  assert.equal(askVoice(route, 'the prompt'), '{"findings":[]}');
});

test('a cli entry is picked only in a mode it declares, and its call carries the entry', () => {
  const cli = modes => ({ type: 'cli', exe: 'tool.exe', model: 'm-1', effort: 'low', brief: 'file', args: ['--prompt-file', '{brief}', '{mode}', '-m', '{model}'], modes });
  const project = modes => ({ executors: { other: cli(modes) }, policy: { allowed_classes: { other: ['review'] }, slop: { voice_reader: 'other' } } });
  const r = voiceRoute({ project: project({ rw: { access: 'write', args: ['--all'] }, quiet: { access: 'no-tools', args: ['--no-tools'] } }), author: 'claude' });
  assert.deepEqual([r.executor, r.family, r.mode, r.model], ['other', 'cli', 'no-tools', 'm-1']);
  assert.ok(voiceCall(r, mkTmp('slop-voice-cli-')).cmd.args.includes('--no-tools'));
  assert.equal(voiceRoute({ project: project({ rw: { access: 'write', args: ['--all'] } }), author: 'claude' }), null, 'a cli entry with neither no-tools nor read-only is never picked');
});

test('the daily cap: the reads of the day are counted from the stored checks; over it each model rule is the WARN could-not-run, no call', () => {
  const repo = repoOf({ 'src/a.mjs': 'export const a = 1;\n' }, { 'src/a.mjs': 'export const a = 2;\n' });
  const state = mkTmp('slop-voice-cap-'), ans = path.join(mkTmp('slop-voice-ans-'), 'answer.md'), pd = noToolRules(mkTmp('slop-voice-proj-'));   // the installed tools off (DEC-a-810)
  fs.writeFileSync(ans, answer([]));
  const route = { ...voiceRoute({ project: { policy: { slop: { voice_reader: 'fake' } } }, author: 'claude' }), cap: 2 };
  hostWrite(state, { type: 'check', branch: 'feat/old', base: 'b'.repeat(40), head: 'o'.repeat(40), hash: 'x', blocks: [], findings: [], voice_reads: 1, at: new Date(localMidnight() - 1000).toISOString() });
  hostWrite(state, { type: 'check', branch: 'feat/w', base: 'b'.repeat(40), head: 'w'.repeat(40), hash: 'x', blocks: [], findings: [], voice_reads: 1 });
  assert.equal(voiceReadsToday(state), 1, 'only today counts, from this PC\'s midnight');
  faked(ans, () => {
    const one = endCheck({ repo, state, projectDir: pd, voice: route });
    assert.ok(!one.result.findings.some(f => f.unrun && isModel(f)), 'under the cap: read');   // the model rules: K27 (no signals here) is not the voice
    assert.equal(one.check.voice_reads, 1);
    assert.equal(voiceReadsToday(state), 2);
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'again');
    const over = endCheck({ repo, state, projectDir: pd, voice: route }), unrun = over.result.findings.filter(f => f.unrun && isModel(f));
    assert.deepEqual(unrun.map(f => [f.rule, f.level, f.msg]), MODEL.map(m => [m.id, 'WARN', 'could not run: daily cap 2 reached']));
    assert.equal(over.check.voice_reads, undefined, 'no call: no read counted');
    assert.deepEqual(over.result.blocks, []);
  });
});

// ---------- RM-a-68: the risk gate (coderisk.mjs's percentile decides which diffs a short day's reads go to) ----------
const DAY = 864e5, NOON = Date.parse('2026-11-20T12:00:00Z');
const runChecks = (perDay, now) => Array.from({ length: perDay * VOICE_GATE.history_days }, (_, i) => ({ run: `RUN-${i}`, voice_routed: true, at: new Date(Math.floor(now / DAY) * DAY - (1 + (i % VOICE_GATE.history_days)) * DAY + 36e5).toISOString() }));
test('the gate: enough reads left -> read; fewer than the diffs expected -> only a diff at or over the bar 100 x (1 - left / expected); n/a reads in arrival order', () => {
  // a run's second check, a door check (no run), a stopped end (no voice) and an old run count for nothing
  const day = NOON - DAY, at = t => new Date(t).toISOString();
  const checks = [...runChecks(10, NOON), ...runChecks(10, NOON), { voice_routed: true, at: at(day) }, { run: 'RUN-stop', at: at(day) }, { run: 'RUN-old', voice_routed: true, at: at(NOON - 30 * DAY) }];
  const hi = { pct: 90, line: 'riskier than 90 % of the last 100 landings (x)' }, lo = { pct: 10, line: 'riskier than 10 % of the last 100 landings (y)' };
  assert.deepEqual(voiceGate({ risk: lo, cap: 15, used: 0, checks, now: NOON }), { read: true, left: 15, expected: 5, bar: null, why: '15 reads left, ~5 diffs expected today: read' }, '10 a day, half the day left');
  const short = voiceGate({ risk: lo, cap: 15, used: 13, checks, now: NOON });
  assert.deepEqual([short.read, short.left, short.expected, short.bar], [false, 2, 5, 60]);
  assert.equal(short.why, 'skipped by the risk rank: riskier than 10 % of the last 100 landings (y), under the bar 60 % (2 reads left, ~5 diffs expected today)');
  const read = voiceGate({ risk: hi, cap: 15, used: 13, checks, now: NOON });
  assert.deepEqual([read.read, read.bar], [true, 60]);
  assert.match(read.why, /riskier than 90 % .*, at or over the bar 60 %: read$/);
  const na = voiceGate({ risk: { pct: null, line: 'risk rank n/a: no code signals stored yet' }, cap: 15, used: 13, checks, now: NOON });
  assert.deepEqual([na.read, na.why], [true, '2 reads left, ~5 diffs expected today; risk rank n/a: no code signals stored yet: read in arrival order']);
  assert.equal(voiceGate({ risk: lo, cap: 15, used: 15, checks, now: NOON }).read, true, 'at the cap the cap itself refuses (makeTool)');
  assert.equal(voiceGate({ risk: lo, cap: null, used: 99, checks, now: NOON }).read, true, 'no cap: always read');
  assert.equal(voiceGate({ risk: lo, cap: 1, used: 0, checks: [], now: NOON }).expected, 1, 'no history: this diff is the one expected');
  const lead = { rule: 'M2', file: 'src/inbox.mjs', line: 31, text: 'const key = o.key ?? o.k;' }, first = voiceGate({ risk: lo, cap: 15, used: 13, checks, now: NOON, lead });
  assert.deepEqual([first.read, first.bar], [true, 60], 'no-shim S1 (Q-b-150): a short day spends its reads on a shim-like diff first, under the bar');
  assert.equal(first.why, '2 reads left, ~5 diffs expected today; a shim-like line (src/inbox.mjs:31), M2 reads it first: read');
  assert.equal(voiceGate({ risk: lo, cap: 15, used: 15, checks, now: NOON, lead }).why, 'daily cap 15 reached', 'the cap stays: a lead never buys a read over it');
});

test('the run end: a low-rank diff on a short day is skipped with the gate\'s words and no call; a high-rank one is read; the run end says the rank line', () => {
  const repo = repoOf({ 'src/a.mjs': 'export const a = 1;\n' }, { 'x.txt': 'x\n' }), state = mkTmp('slop-voice-gate-'), ans = path.join(mkTmp('slop-voice-ans-'), 'answer.md');
  const pd = noToolRules(mkTmp('slop-voice-proj-'));   // the installed tools off (DEC-a-810)
  fs.writeFileSync(ans, answer([]));
  git(repo, 'checkout', '-q', 'main');
  for (let i = 0; i < 12; i++) { fs.writeFileSync(path.join(repo, `n${i}.md`), 'one\ntwo\nthree\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', `docs: note ${i}`); }
  writeSignals(state, codeSignals(repo, codeIndex(repo, { now: NOON }), { now: NOON }));
  const branch = (name, text) => { git(repo, 'checkout', '-q', '-b', name, 'main'); fs.writeFileSync(path.join(repo, 'src/a.mjs'), text); git(repo, 'commit', '-q', '-am', `feat: ${name}`); };
  for (const c of runChecks(10, NOON)) hostWrite(state, { type: 'check', branch: 'feat/old', lane: 'old', run: c.run, base: 'b'.repeat(40), head: 'o'.repeat(40), hash: 'x', blocks: [], findings: [], voice_routed: true, at: c.at });
  const route = { ...voiceRoute({ project: { policy: { slop: { voice_reader: 'fake' } } }, author: 'claude' }), cap: 2 };
  faked(ans, () => {
    branch('feat/low', 'export const a = 2;\n');
    const low = endCheck({ repo, state, projectDir: pd, voice: route, now: NOON }), unrun = low.result.findings.filter(f => f.unrun && isModel(f));
    assert.equal(low.gate.read, false, low.gate.why);
    assert.deepEqual([low.gate.left, low.gate.expected, low.gate.bar], [2, 5, 60]);
    assert.deepEqual(unrun.map(f => [f.rule, f.level]), MODEL.map(m => [m.id, 'WARN']));
    assert.equal(unrun[0].msg, `could not run: ${low.gate.why}`);
    assert.match(low.gate.why, /^skipped by the risk rank: riskier than \d+ % of the last 13 landings \(.*\), under the bar 60 % \(2 reads left, ~5 diffs expected today\)$/);
    assert.equal(low.check.voice_reads, undefined, 'skipped: no read spent');
    assert.match(low.risk, /^riskier than \d+ % of the last 13 landings/);
    branch('feat/high', Array.from({ length: 60 }, (_, i) => `export const a${i} = ${i};\n`).join(''));
    const high = endCheck({ repo, state, projectDir: pd, voice: route, now: NOON });
    assert.equal(high.gate.read, true, high.gate.why);
    assert.ok(!high.result.findings.some(f => f.unrun && isModel(f)), 'read');
    assert.equal(high.check.voice_reads, 1);
    assert.match(high.risk, /^riskier than \d+ % of the last 13 landings/);
    assert.equal(endCheck({ repo, state, projectDir: pd, voice: route, now: NOON }).risk, high.risk, 'the stored check reused: the rank line still said');
    branch('feat/shim', 'export const a = o => o.key ?? o.k;\n');
    const shim = endCheck({ repo, state, projectDir: pd, voice: route, now: NOON });
    assert.equal(shim.gate.read, true, shim.gate.why);
    assert.match(shim.gate.why, /^1 reads left, ~5 diffs expected today; a shim-like line \(src\/a\.mjs:1\), M2 reads it first: read$/);
    assert.equal(shim.check.voice_reads, 1, 'a low-rank diff with a shim-like line is read on a short day');
  });
});

// ---------- the findings go back to their author (runend.mjs secondVoice; host.mjs asksOn, handedOf) ----------
const WAIT = 'export const wait = 45000;', GET = 'export const get = f => { try { return f(); } catch { return null; } };', rulesOf = list => list.map(f => f.rule).sort();
// a branch with the two lines; says(...): the fake voice's next answer, so a read a check should not make shows by its finding
function handed() {
  const repo = repoOf({ 'src/a.mjs': 'export const a = 1;\n' }, { 'src/a.mjs': `export const a = 1;\n${WAIT}\n${GET}\n` }), src = path.join(repo, 'src/a.mjs');
  const state = mkTmp('slop-voice-handed-'), pd = noToolRules(mkTmp('slop-voice-proj-')), ans = path.join(mkTmp('slop-voice-ans-'), 'answer.md');
  const route = voiceRoute({ project: { policy: { slop: { voice_reader: 'fake' } } }, author: 'claude' });
  const says = (...list) => fs.writeFileSync(ans, answer(list.map(([rule, quote]) => ({ rule, file: 'src/a.mjs', quote, why: `${rule} says so` }))));
  const edit = (from, to) => { fs.writeFileSync(src, fs.readFileSync(src, 'utf8').split(from).join(to)); git(repo, 'commit', '-q', '-am', 'edit'); };
  const check = (run, o = {}) => faked(ans, () => endCheck({ repo, state, projectDir: pd, voice: route, lane: 'v', run, ...o }));
  const byHand = () => { const out = []; slopCmd(['check', '--repo', repo], { env: {}, out: l => out.push(l), err: l => out.push(l), where: () => ({ project: { project_dir: pd }, state }) }); return out.join('\n'); };
  return { repo, state, route, ans, says, edit, check, byHand, door: () => doorCheck({ state, repo, branch: 'feat/v', head: 'HEAD', projectDir: pd }) };
}

test('one run, one read: a finding stays with the branch until it is fixed or answered; the run that finishes this one is not read, the next one is', () => {
  const { state, says, edit, check } = handed();
  says(['M6', WAIT], ['M1', GET], ['M4', WAIT]);
  const one = check('RUN-1');
  assert.deepEqual([rulesOf(one.asks), one.check.voice_reads, rulesOf(one.check.findings.filter(isModel))], [['M1', 'M6'], 1, ['M1', 'M4', 'M6']], 'M4 is recorded, handed to nobody');
  says(['M5', 'export const wait = WAIT_MS;']);
  edit(WAIT, 'export const wait = WAIT_MS;');
  hostWrite(state, { type: 'answer', branch: 'feat/v', fp: one.asks.find(f => f.rule === 'M1').fp, why: 'no file is no error here', run: 'RUN-1' });
  const two = check('RUN-1');
  assert.deepEqual([two.asks, rulesOf(two.check.findings.filter(isModel)), two.check.voice_reads], [[], ['M1'], undefined], 'M6 is fixed, M1 answered, nothing read again');
  edit('export const a = 1;', 'export const a = 2;');
  assert.deepEqual(check('RUN-2', { after: 'RUN-1' }).asks, [], 'the resume that finishes RUN-1');
  edit('export const a = 2;', 'export const a = 3;');
  const next = check('RUN-3');
  assert.deepEqual([rulesOf(next.asks), next.check.voice_reads], [['M5'], 1], 'the next run is read; what was answered is not asked again');
  assert.deepEqual(asksOn(state, 'feat/v', next.check.findings).map(f => [f.rule, f.answer]), [['M1', 'no file is no error here'], ['M5', null]], 'the pull request lists both');
  const came = handedOf(slopChecks(state), slopAnswers(state)), row = o => ({ n: 1, fixed: 0, answered: 0, open: 0, ...o });
  assert.deepEqual(Object.fromEntries(came), { M1: row({ answered: 1 }), M5: row({ open: 1 }), M6: row({ fixed: 1 }) });
  assert.throws(() => hostWrite(state, { type: 'answer', branch: 'feat/v', fp: 'f'.repeat(16), why: 'x' }), /no finding f{16} of the second voice on feat\/v/);
});

test('an open finding outlives an end that is not read (stopped) and a read that cannot be made (the cap, a bad answer), which still says so', () => {
  const { route, ans, says, edit, check } = handed(), unrun = c => c.check.findings.filter(f => f.unrun && isModel(f)).map(f => f.msg);
  says(['M6', WAIT]);
  assert.deepEqual(rulesOf(check('RUN-1').asks), ['M6']);
  edit('export const a = 1;', 'export const a = 2;');
  const stopped = check('RUN-2', { voice: false });
  assert.deepEqual([stopped.asks, rulesOf(stopped.check.findings.filter(isModel)), stopped.result.unasked, stopped.result.ran.filter(id => MODEL.some(m => m.id === id)), stopped.check.voice_routed], [[], ['M6'], MODEL.map(m => m.id), [], undefined], 'kept in the check, handed to nobody');
  edit('export const a = 2;', 'export const a = 3;');
  const over = check('RUN-3', { voice: { ...route, cap: 1 } });
  assert.deepEqual([rulesOf(over.asks), unrun(over)], [['M6'], MODEL.map(() => 'could not run: daily cap 1 reached')]);
  edit('export const a = 3;', 'export const a = 4;');
  fs.writeFileSync(ans, 'I found nothing.');
  const bad = check('RUN-4');
  assert.deepEqual([rulesOf(bad.asks), bad.check.voice_reads], [['M6'], 1]); assert.match(unrun(bad)[0], /^could not run: the voice's answer is not the JSON form/);
  says(['M1', GET]); edit('export const a = 4;', 'export const a = 5;');
  assert.deepEqual(rulesOf(check('RUN-4').asks), ['M1', 'M6'], 'a read that failed is no read: the next DONE of the run is read');
});

test('a check with no voice of its own keeps what the branch has open: one by hand, stored in the place of the run\'s, and the merge door\'s at a new head, for the pull request', () => {
  const { state, says, edit, check, byHand, door } = handed();
  says(['M6', WAIT], ['M1', GET]);
  const one = check('RUN-1'), told = c => c.asks.map(f => [f.rule, f.answer]);
  assert.match(byHand(), /^WARN M1 [^]*^WARN M6 [^]*M1 M2 M3 M4 M5 M6: read at `norn done`, not here/m);
  assert.deepEqual([rulesOf(check('RUN-1').asks), slopChecks(state).length], [['M1', 'M6'], 2], 'the DONE after it reads the check by hand');
  hostWrite(state, { type: 'answer', branch: 'feat/v', fp: one.asks.find(f => f.rule === 'M1').fp, why: 'no file is no error here', run: 'RUN-1' });
  assert.doesNotMatch(byHand(), /^WARN M1 /m, 'what its author has answered is not said again');
  edit('export const a = 1;', 'export const a = 2;');
  const d = door();
  assert.deepEqual([d.ran, told(d)], [true, [['M1', 'no file is no error here'], ['M6', null]]]);
  edit(WAIT, 'export const wait = WAIT_MS;');
  assert.deepEqual(told(door()), [['M1', 'no file is no error here']], 'fixed: the pull request says it no more');
});

test('a line of more than 200 characters: its finding stays open over a commit that leaves it alone, and is fixed by an edit at its end', () => {
  const { says, edit, check } = handed(), long = `export const table = [${Array.from({ length: 60 }, (_, i) => 1000 + i).join(', ')}];`;
  edit(WAIT, long); says(['M6', long]);
  assert.deepEqual(rulesOf(check('RUN-1').asks), ['M6']);
  edit('export const a = 1;', 'export const a = 2;');
  assert.deepEqual(rulesOf(check('RUN-1').asks), ['M6']);
  edit('1059];', 'LAST];');
  assert.deepEqual(check('RUN-1').asks, []);
});

test('a branch set back to a head with an open finding: its author can still answer it', () => {
  const { repo, state, says, edit, check } = handed();
  says(['M6', WAIT]);
  const [{ fp }] = check('RUN-1').asks;
  edit(WAIT, 'export const wait = WAIT_MS;');
  assert.deepEqual(check('RUN-1').asks, []);
  git(repo, 'reset', '-q', '--hard', 'HEAD^');
  assert.deepEqual(check('RUN-1').asks.map(f => f.fp), [fp]);
  hostWrite(state, { type: 'answer', branch: 'feat/v', fp, why: 'w', run: 'RUN-1' });
  assert.deepEqual(check('RUN-1').asks, []);
});

// RM-a-69 follow-up (secrets-voice): a hunk with a secrets-rule (LS) finding never reaches the voice's model. The key is built at test
// time from harmless parts and random hex (no string in a key format in the repo); LS's scan is a recorded SARIF, the voice a recording tool.
const LS = loadRules().find(r => r.id === 'LS');
const testKey = () => ['g', 'hp', '_'].join('') + crypto.randomBytes(18).toString('hex');
const sarifAt = (file, line) => JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'gitleaks' } }, results: line ? [{ ruleId: 'github-pat', message: { text: 'gitleaks found a secret (github-pat); the value is never shown' },
  locations: [{ physicalLocation: { artifactLocation: { uri: file }, region: { startLine: line, endLine: line } } }] }] : [] }] });
// a tool that answers LS with `scan(side)` (a throw: the scanner could not run) and every model read with no finding, recording the prompts
const scanned = scan => { const prompts = []; const tool = (rule, side) => { if (rule.id === 'LS') return scan(side); if (rule.kind !== 'model') return null; prompts.push(rule.prompt); return answer([]); }; tool.prompts = prompts; return tool; };
function keyRepo(key) {
  const pad = Array.from({ length: 20 }, (_, i) => `export const p${i} = ${i};`);
  return repoOf({ 'src/conf.mjs': ['export const host = "example.test";', ...pad, ''].join('\n'), 'src/b.mjs': 'export const b = 1;\n' },
    { 'src/conf.mjs': ['export const host = "example.test";', `export const token = "${key}";`, ...pad, 'export const port = 8080;', ''].join('\n'), 'src/b.mjs': 'export const b = 1;\nexport const c = 2;\n' });
}

test('a hunk with an LS finding is never in the voice prompt: its file is named as withheld; a hunk of that file without a finding is shown', () => {
  const key = testKey(), repo = keyRepo(key), tool = scanned(side => (side === 'head' ? sarifAt('src/conf.mjs', 2) : sarifAt()));
  const r = slopCheck({ repo, base: 'main', rules: [LS, ...MODEL], tool });
  assert.deepEqual(r.blocks.map(b => [b.rule, b.file, b.line]), [['LS/github-pat', 'src/conf.mjs', 2]], 'LS ran and holds the merge');
  assert.equal(tool.prompts.length, 1, 'the voice read once');
  const p = tool.prompts[0];
  assert.ok(!p.includes(key) && !p.includes('export const token'), 'neither the key nor its hunk');
  assert.match(p, /^Withheld by the secrets rule: src\/conf\.mjs$/m);
  assert.match(p, /^\+export const port = 8080;$/m, 'the other hunk of that file is shown');
  assert.match(p, /^\+export const c = 2;$/m, 'another file is shown as before');
  assert.ok(!JSON.stringify(r).includes(key), 'no key in the result');
});

test('LS could not run: no voice prompt is built and each model rule says why; LS off: the voice reads as today', () => {
  const key = testKey(), repo = keyRepo(key), down = scanned(() => { throw new Error('gitleaks: no network'); });
  const r = slopCheck({ repo, base: 'main', rules: [LS, ...MODEL], tool: down });
  assert.equal(down.prompts.length, 0, 'no prompt built');
  const unrun = r.findings.filter(isModel);
  assert.deepEqual(unrun.map(f => [f.rule, f.level, f.unrun]), MODEL.map(m => [m.id, 'WARN', true]));
  assert.ok(unrun.every(f => /^could not run: the secrets rule LS could not run \(gitleaks: no network\)/.test(f.msg)), unrun[0].msg);
  assert.ok(r.blocks.some(b => b.rule === 'LS' && b.unrun), 'LS itself is the BLOCK could-not-run');
  const off = scanned(() => assert.fail('LS is off: never scanned'));
  slopCheck({ repo, base: 'main', rules: MODEL, tool: off });
  assert.equal(off.prompts.length, 1);
  assert.ok(off.prompts[0].includes('+export const token') && !/Withheld/.test(off.prompts[0]), 'LS off: every hunk shown, nothing withheld');
  // git() trims; the check's ctx.diff keeps git's last newline, so today's prompt is built from the untrimmed diff
  const hunks = parseHunks(git(repo, 'diff', '-U3', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', 'main', 'feat/v') + '\n');
  assert.equal(off.prompts[0], voicePrompt({ rules: MODEL, hunks, match: matchAny }).prompt, 'the prompt of today');
});

// the daily says what the gate could NOT see in the week's run-end checks: a voice that could not run (every reason, by kind, with its
// count), Rust with no clippy log; door checks (no run) do not count (slop-unrun S1: moved here from slop-gate - it reads no gate rig)
test('daily: the digest line and the report name the run ends the voice could not read by every reason, and the Rust heads with no clippy log, each only when k > 0', () => {
  const state = mkTmp('meta-slop-blind-'), now = Date.parse('2026-11-09T06:00:00Z'), at = d => new Date(now - d * 864e5).toISOString();
  const unrun = why => ({ rule: 'M1', level: 'WARN', file: '*', line: 0, msg: `could not run: ${why}`, snippet: 'could-not-run', fp: 'a'.repeat(16) });
  const rust = { rule: 'LR/no-evidence', level: 'WARN', file: '*', line: 0, msg: 'no clippy evidence for this head', snippet: 'no-evidence', fp: 'b'.repeat(16) };
  const rank = p => `skipped by the risk rank: riskier than ${p} % of the last 100 landings (x), under the bar 60 % (3 reads left, ~9 diffs expected today)`;
  const put = (run, d, findings) => hostWrite(state, { type: 'check', branch: null, run, base: 'b', head: 'h', hash: 'x', blocks: [], findings, at: at(d) });
  put('RUN-1', 1, [unrun(rank(25)), rust]); put('RUN-2', 2, [unrun(rank(38))]); put('RUN-3', 3, [unrun('daily cap 40 reached')]); put('RUN-4', 4, []);
  put(null, 1, [unrun(rank(25)), rust]);   // a door check: no voice by design
  put('RUN-0', 9, [unrun('old'), rust]);      // outside the 7 days
  const b = blindSpots(slopChecks(state), now);
  assert.deepEqual(b, { n: 4, voice: { k: 3, whys: [['skipped by the risk rank', 2], ['daily cap reached', 1]] }, rust: { k: 1 } });
  const loc = { ref: 'main', head: 'abcdef0123', totals: { code: 1, tests: 0, docs: 0, config: 0 }, apart: { generated: 0, vendored: 0, fixtures: 0 }, areas: {}, series: [], landings: [] };
  const sw = { real: [], empty: [], dead: [], at_risk: [], remote_merged: [], unrelated: [] };
  const { markdown, line } = renderDaily(loc, sw, { day: '2026-11-09', blind: b });
  assert.match(line, /; second voice: could not run 3 of 4 \(2 skipped by the risk rank, 1 daily cap reached\); Rust unchecked: 1 of 4 run ends touched \*\.rs with no clippy log$/);
  assert.match(markdown, /^## What the gate could not see in 7 d\n\n- second voice: could not run 3 of 4 \(2 skipped by the risk rank, 1 daily cap reached\)\n- Rust unchecked: 1 of 4 run ends touched \*\.rs with no clippy log$/m);
  const none = renderDaily(loc, sw, { day: '2026-11-09', blind: { n: 4, voice: { k: 0, whys: [] }, rust: { k: 0 } } });
  assert.doesNotMatch(none.line, /second voice|Rust unchecked/); assert.doesNotMatch(none.markdown, /could not see/);
  const voiceOnly = renderDaily(loc, sw, { day: '2026-11-09', blind: { ...b, rust: { k: 0 } } });
  assert.match(voiceOnly.line, /second voice: could not run 3 of 4/); assert.doesNotMatch(voiceOnly.line, /Rust unchecked/);
});
