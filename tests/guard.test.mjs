// META-GUARD R1 (DIR-23 / DIR-30): Norn guards the tokens - the live runaway watch (k x the peers' median, over the hand-off line),
// the context growth of a run split by source (tool output by tool, the model's own text, injected text) and the tool-spam hint;
// alarms are GRD records the check-in rules (never a kill), a run chip, a "usage" notice class (batched unless pushed). Synthetic
// transcripts only: a normal run, a RUN-576-shaped runaway, a run over the hand-off line, a run whose context is test-runner output.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { record, readEvents, recordsFile, fold } from '../engine/lib/records.mjs';
import { transcriptTrace, toolKey, cmdLine } from '../engine/lib/standing.mjs';
import { contextSources, fileReads, guardScan, guardWatch, guardProbe, guardChips, GUARD_DEFAULTS } from '../engine/lib/guard.mjs';
import { notify } from '../engine/lib/notify.mjs';
import { loadMail } from '../engine/lib/mail.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { renderDigest } from '../engine/lib/views.mjs';
import { main } from '../engine/bin/norn.mjs';

after(cleanTmp);
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const L = o => JSON.stringify(o);
const asst = (i, ts, { cr, cc = 0, input = 0, out = 100, text = '', tool = null }) => L({ type: 'assistant', timestamp: ts, requestId: 'q' + i,
  message: { id: 'm' + i, model: 'claude-opus-5-5', content: [...(text ? [{ type: 'text', text }] : []), ...(tool ? [{ type: 'tool_use', id: 'tu' + i, name: tool.name, input: tool.input }] : [])],
    usage: { input_tokens: input, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: out } } });
const res = (i, ts, chars) => L({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu' + i, content: 'x'.repeat(chars) }] } });
const T0 = Date.parse('2026-11-13T10:00:00Z'), ts = i => new Date(T0 + i * 10000).toISOString();
const READ = { name: 'Read', input: { file_path: 'a' } }, TESTS = { name: 'Bash', input: { command: 'node --test tests/x.test.mjs' } };
/** n API calls; context ctx0 + i * grow (each call writes `grow` new tokens to the cache); one tool result of `result` chars after each */
function runFile(pdir, sid, { n, ctx0 = 20000, grow = 500, tool = READ, result = 1000, big = null }) {
  const lines = [];
  for (let i = 0; i < n; i++) {
    const ctx = ctx0 + i * grow, cc = i ? grow : ctx0;
    lines.push(asst(i, ts(i), { cr: ctx - cc, cc, tool }), res(i, ts(i), big && big.at === i ? big.chars : result));
  }
  return w(path.join(pdir, 'proj-x', sid + '.jsonl'), lines.join('\n') + '\n');
}

test('trace + sources: each turn\'s context growth split into tool output by tool (test runners apart), the model\'s text and injected text; the share of cache reads each causes', () => {
  assert.equal(toolKey('Bash', { command: 'cd x && uv run --no-sync pytest tests/a.py -q' }), 'test runner');
  assert.equal(toolKey('Bash', { command: 'git status' }), 'git');
  assert.equal(toolKey('mcp__norn__norn_status', {}), 'MCP');
  const dir = mkTmp('meta-guard-src-');
  const f = w(path.join(dir, 's.jsonl'), [
    asst(1, ts(1), { cc: 10000, cr: 0, text: 'y'.repeat(400), tool: READ }), res(1, ts(1), 4000),
    asst(2, ts(2), { cc: 1200, cr: 10000, tool: TESTS }), res(2, ts(2), 8000),
    asst(2, ts(2), { cc: 1200, cr: 10000 }),                                                    // the same message in a second line: once
    L({ type: 'user', timestamp: ts(3), message: { role: 'user', content: 'MAIL-4 from the controller: ' + 'z'.repeat(372) } }),
    asst(3, ts(3), { cc: 2200, cr: 11200 }), asst(4, ts(4), { cr: 13400 })].join('\n') + '\n');
  const t = transcriptTrace(f);
  assert.equal(t.e.length, 4);
  const s = contextSources(t);
  assert.equal(s.turns, 4); assert.equal(s.cache_read, 10000 + 11200 + 13400);
  const by = Object.fromEntries(s.sources.map(x => [x.key, x]));
  assert.deepEqual([by['tool:Read'].tokens, by['tool:Read'].reread], [931, 1862], 'tokensOf of 4,000 x; written after call 1: cached by call 2, read by calls 3 and 4');
  assert.deepEqual([by['tool:test runner'].tokens, by['tool:test runner'].reread], [1860, 1860]);
  assert.deepEqual([by.injected.tokens, by.injected.reread], [99, 99]);
  assert.equal(by.model.cls, 'model'); assert.equal(by['tool:Read'].cls, 'tool'); assert.equal(by.injected.cls, 'injected');
  assert.ok(Math.abs(by['tool:test runner'].share - 1860 / 34600) < 1e-9);
  assert.deepEqual(s.standing, { tokens: 10000, reread: 30000, share: 30000 / 34600 });
  assert.deepEqual(s.max, { tool: 'test runner', tokens: 1860, at: 2 });
  assert.ok(Math.abs(s.tool_share - (1862 + 1860) / 34600) < 1e-9);
});

test('trace + files: a Read result carries its file and whether it was whole; fileReads sums reads, whole reads, tokens and the cache reads they caused per file', () => {
  const dir = mkTmp('meta-guard-files-'), A = 'C:/w/src/a.rs', B = 'C:/w/src/b.rs';
  const rd = (file_path, more = {}) => ({ name: 'Read', input: { file_path, ...more } });
  const f = w(path.join(dir, 's.jsonl'), [
    asst(1, ts(1), { cc: 10000, cr: 0, tool: rd(A) }), res(1, ts(1), 4000),
    asst(2, ts(2), { cc: 1000, cr: 10000, tool: rd(A, { offset: 10, limit: 20 }) }), res(2, ts(2), 400),
    asst(3, ts(3), { cc: 1000, cr: 11000, tool: rd(B) }), res(3, ts(3), 4000),
    asst(4, ts(4), { cc: 1000, cr: 12000, tool: TESTS }), res(4, ts(4), 4000),
    asst(5, ts(5), { cr: 13000 })].join('\n') + '\n');
  const t = transcriptTrace(f), reads = t.items.filter(x => x[1] === 'tool:Read');
  assert.deepEqual(reads.map(x => [x[0], x[3], x[4]]), [[1, A, true], [2, A, false], [3, B, true]]);
  assert.ok(t.items.filter(x => !x[1].startsWith('tool:')).every(x => x.length === 3), 'the model\'s and injected text carry nothing more');
  assert.deepEqual(t.items.filter(x => x[1] === 'tool:test runner').map(x => x.slice(3)), [['node --test tests/x.test.mjs']], 'a shell result carries its command (runs-look S1)');
  const by = Object.fromEntries(fileReads(t).map(x => [x.file, x]));
  assert.deepEqual(Object.keys(by), [A, B], 'ranked by the cache reads caused');
  const s = contextSources(t), read = s.sources.find(x => x.key === 'tool:Read');
  assert.equal(by[A].reads, 2); assert.equal(by[A].whole, 1); assert.equal(by[B].whole, 1);
  assert.equal(by[A].tokens + by[B].tokens, read.tokens); assert.equal(by[A].reread + by[B].reread, read.reread, 'the same arithmetic as the source');
  assert.equal(by[B].reread, by[B].tokens * 1, 'written after call 3: cached by 4, read by 5');
  assert.ok(Math.abs(by[A].share - by[A].reread / s.cache_read) < 1e-12);
  const st = mkTmp('meta-guard-files-st-'), id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'water', transcript: f } }).id, o = [], e = [];
  const env = { ...process.env, META_ROOT: path.dirname(st) }, cli = (...a) => main(['guard', 'sources', id, '--state', st, ...a], env, x => o.push(x), x => e.push(x));
  assert.equal(cli(), 0, e.join('\n'));
  assert.match(o.join('\n'), /files read most[^\n]*\n- C:\/w\/src\/a\.rs: 2 reads \(1 whole\), ~\S+ tokens written -> \S+ cache reads \(~[\d.]+ % of the run's\)\n- C:\/w\/src\/b\.rs: 1 read \(1 whole\)/);
  o.length = 0; assert.equal(cli('--json'), 0);
  assert.deepEqual(JSON.parse(o.join('\n')).files_read.map(x => x.file), [A, B]);
});

// runs-look S1 (DIR-a-112): "69 % tool output (Bash 64 %)" did not say which commands - the trace keeps each shell result's command,
// normalised (cmdLine: the statement that printed, its program and first 3 args, the cut a pipe applies), never its output
test('trace + commands: per command (program + first args) and per file, with calls, tokens, cache reads caused and share; the largest single results with their call numbers; top 10 each', () => {
  assert.equal(cmdLine("cd /w && node --test tests/a.test.mjs 2>&1", 'test runner'), 'node --test tests/a.test.mjs');
  assert.equal(cmdLine('grep -rn "foo bar" engine/lib --include=*.mjs | head -50', 'search'), 'grep -rn foo bar engine/lib | head');
  assert.equal(cmdLine("git log -3 && sed -n '1,400p' src/big.rs > /tmp/x", 'file read'), 'sed -n 1,400p src/big.rs');
  assert.equal(cmdLine('Get-ChildItem -Recurse engine | Select-String -Pattern guardScan', 'search'), 'select-string -Pattern guardScan');
  assert.ok(cmdLine('echo ' + 'y'.repeat(500), 'other').length <= 100, 'bounded');
  const dir = mkTmp('meta-guard-cmds-'), sh = command => ({ name: 'Bash', input: { command } }), A = 'C:/w/src/a.rs';
  const f = w(path.join(dir, 's.jsonl'), [
    asst(1, ts(1), { cc: 10000, cr: 0, tool: sh('cd /w && node --test tests/a.test.mjs 2>&1') }), res(1, ts(1), 8000),
    asst(2, ts(2), { cc: 2000, cr: 10000, tool: sh('grep -rn foo engine/') }), res(2, ts(2), 4000),
    asst(3, ts(3), { cc: 1000, cr: 12000, tool: sh('node --test tests/a.test.mjs') }), res(3, ts(3), 8000),
    asst(4, ts(4), { cc: 2000, cr: 13000, tool: { name: 'Read', input: { file_path: A } } }), res(4, ts(4), 2000),
    asst(5, ts(5), { cc: 1000, cr: 15000, tool: { name: 'Grep', input: { pattern: 'guardScan', path: 'engine' } } }), res(5, ts(5), 400),
    asst(6, ts(6), { cr: 16000 })].join('\n') + '\n');
  const s = contextSources(transcriptTrace(f));
  assert.deepEqual(s.commands.map(x => [x.key, x.cmd, x.calls]), [['test runner', 'node --test tests/a.test.mjs', 2], ['search', 'grep -rn foo engine/', 1], ['Grep', 'Grep guardScan engine', 1]], 'ranked by the cache reads caused; the same command twice is one row of 2 calls');
  const tr = s.sources.find(x => x.key === 'tool:test runner');
  assert.equal(s.commands[0].tokens, tr.tokens); assert.equal(s.commands[0].reread, tr.reread); assert.equal(tr.calls, 2);
  assert.ok(Math.abs(s.commands[0].share - tr.reread / s.cache_read) < 1e-12);
  assert.deepEqual(s.files.map(x => [x.file, x.reads, x.whole]), [[A, 1, 1]], 'per file: the Read results');
  assert.deepEqual(s.largest.map(x => [x.tool, x.what, x.at]), [['test runner', 'node --test tests/a.test.mjs', 1], ['test runner', 'node --test tests/a.test.mjs', 3], ['search', 'grep -rn foo engine/', 2], ['Read', A, 4], ['Grep', 'Grep guardScan engine', 5]]);
  const many = w(path.join(dir, 'm.jsonl'), Array.from({ length: 14 }, (_, i) => [asst(i, ts(i), { cc: 500, cr: 1000 * i, tool: sh(`cat f${i}.txt`) }), res(i, ts(i), 400)]).flat().join('\n') + '\n');
  const m = contextSources(transcriptTrace(many));
  assert.equal(m.commands.length, 10); assert.equal(m.largest.length, 5, 'top 10 commands, top 5 results');
});

// one project: 4 ended peers (worker / kestrel-implementer / opus / high, 6M cache reads, 60 turns), one other-agent run and one Fable run (not peers), and four live runs
function fixture(peerReads = 6e6) {
  const st = mkTmp('meta-guard-'), pdir = path.join(path.dirname(st), 'projects-' + path.basename(st)), at = t => ({ now: () => new Date(t), run: null });
  const start = (sid, created, data = {}) => record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'water', stage: 'S1', agent: 'kestrel-implementer', model: 'claude-opus-5-5', effort: 'high', session_id: sid, ...data } }, at(created)).id;
  for (let i = 0; i < 4; i++) {
    const fin = w(path.join(st, 'finals', `p${i}.json`), L({ num_turns: 60 }));
    const id = start('p' + i, `2026-11-1${i}T08:00:00Z`, { final: fin });
    record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0, usage: { cache_read_input_tokens: peerReads, input_tokens: 10, output_tokens: 5000, cache_creation_input_tokens: 2e5 } } }, at(`2026-11-1${i}T09:00:00Z`));
  }
  const pl = start('pl', '2026-11-12T08:00:00Z', { agent: 'kestrel-planner' });
  record(st, { kind: 'run', ev: 'end', id: pl, by: 'launcher', data: { outcome: 'done', exit: 0, usage: { cache_read_input_tokens: 90e6 } } }, at('2026-11-12T09:00:00Z'));
  const fab = start('fab', '2026-11-12T08:00:00Z', { model: 'fable' });   // usage-context S7b: same role, agent and effort, but it ran on Fable
  record(st, { kind: 'run', ev: 'end', id: fab, by: 'launcher', data: { outcome: 'done', exit: 0, model: 'claude-fable-5-2', usage: { cache_read_input_tokens: 90e6 } } }, at('2026-11-12T09:00:00Z'));
  runFile(pdir, 'normal', { n: 30 });
  runFile(pdir, 'runaway', { n: 227, ctx0: 60000, grow: 1100 });
  runFile(pdir, 'over', { n: 12, ctx0: 305000, grow: 300 });
  runFile(pdir, 'spam', { n: 42, ctx0: 5000, grow: 2500, tool: TESTS, result: 10000, big: { at: 3, chars: 160000 } });
  const ids = { normal: start('normal', '2026-11-13T09:59:00Z', { lane: 'docs' }), runaway: start('runaway', '2026-11-13T09:59:00Z'),
    over: start('over', '2026-11-13T09:59:00Z', { lane: 'map' }), spam: start('spam', '2026-11-13T09:59:00Z', { lane: 'tests' }) };
  return { st, pdir, ids, o: { projectsDir: pdir, now: Date.parse('2026-11-13T11:00:00Z') } };
}

test('a zero peer cache median still allows a turns alert and the next run is scanned', () => {
  const { st, ids, o } = fixture(0), { runs } = guardScan(st, {}, o);
  const flag = runs.find(r => r.id === ids.runaway).flags.find(f => f.cls === 'runaway');
  assert.match(flag.why, /227 turns \(3\.8x the median 60/);
  assert.equal(flag.detail.metric, 'turns');
  assert.equal(flag.detail.ratio, null);
  assert.ok(runs.find(r => r.id === ids.over).flags.some(f => f.cls === 'over-handoff'));
});

test('runaway watch: a RUN-576-shaped run passes k x its peers\' median (same kind + agent + model family + effort: an Opus and a Fable run at one effort are not peers); a run over the hand-off line; tool spam; a normal run is quiet', () => {
  const { st, ids, o } = fixture();
  const s = guardScan(st, { policy: {} }, o);
  const run = id => s.runs.find(r => r.id === id), cls = id => run(id).flags.map(f => f.cls).sort();
  assert.deepEqual(s.policy, GUARD_DEFAULTS);
  assert.equal(s.runs.length, 4, 'only live runs are watched');
  assert.deepEqual(cls(ids.normal), []);
  const r = run(ids.runaway);
  assert.equal(r.turns, 227); assert.equal(r.peers.n, 4, 'the planner run and the Fable run are no peers'); assert.equal(r.peers.median_cr, 6e6); assert.equal(r.peers.median_turns, 60);
  assert.ok(r.cache_read > 40e6 && r.ratio > 6, `ratio ${r.ratio}`);
  assert.ok(cls(ids.runaway).includes('runaway'));
  assert.match(r.flags.find(f => f.cls === 'runaway').why, /x the median 6\.0M of 4 peers \(worker \/ kestrel-implementer \/ opus \/ high\); 227 turns \(median 60\)/);
  assert.deepEqual(cls(ids.over), ['over-handoff']);
  assert.match(run(ids.over).flags[0].why, /above the hand-off line \(300k\) for the last 12 calls/);
  assert.deepEqual(cls(ids.spam), ['tool-spam']);
  assert.match(run(ids.spam).flags[0].why, /% of its cache reads are tool output \(test runner \d+ %\); one test runner result ~37k tokens/);
  // k and the floor are policy: k 10 quiets the runaway; a 100M floor too
  assert.ok(!guardScan(st, { policy: { guard: { k: 10 } } }, o).runs.find(x => x.id === ids.runaway).flags.some(f => f.cls === 'runaway'));
  assert.ok(!guardScan(st, { policy: { guard: { floor_m: 100 } } }, o).runs.find(x => x.id === ids.runaway).flags.some(f => f.cls === 'runaway'));
});

// runs-look S1: each flag carries what was measured and against what; a tool-spam flag its breakdown, its stage peers' median tool share
// (ended runs of the same role and work class, with a transcript) and the fixes its commands call for; the GRD keeps it, the chip hands it on
test('a flag\'s detail: tool-spam names classes, commands, files, the largest results, the peers\' median tool share ("above its peers" / "expected for this stage") and fixes; runaway and over-handoff their numbers', () => {
  const { st, pdir, ids, o } = fixture();
  for (let i = 0; i < 4; i++) runFile(pdir, 'p' + i, { n: 30, result: 400 });   // the peers' transcripts: little tool output
  const s = guardScan(st, { policy: {} }, o), run = id => s.runs.find(r => r.id === id), flag = (id, c) => run(id).flags.find(f => f.cls === c);
  const d = flag(ids.spam, 'tool-spam').detail;
  assert.ok(d.tool_share > 0.4);
  assert.deepEqual(d.classes.map(x => x.key), ['test runner']);
  assert.deepEqual(d.commands.map(x => [x.key, x.cmd, x.calls]), [['test runner', 'node --test tests/x.test.mjs', 42]]);
  assert.deepEqual(d.largest[0], { tool: 'test runner', what: 'node --test tests/x.test.mjs', tokens: d.largest[0].tokens, at: 4 });
  assert.ok(d.largest[0].tokens > 36000);
  assert.equal(d.peers.n, 4); assert.equal(d.peers.group, 'worker'); assert.ok(d.peers.median_share < d.tool_share - 0.1, `peers ${d.peers.median_share}`);
  assert.equal(d.verdict, 'above its peers');
  assert.match(d.fixes.join('\n'), /node --test tests\/x\.test\.mjs \(42 calls[^)]*\): log to a file[^\n]*tail/, 'a test runner with no cut: tail it');
  assert.match(d.fixes.join('\n'), /call 4: one test runner result ~\d+k tokens/, 'the biggest result by its call number');
  const ra = flag(ids.runaway, 'runaway').detail;
  assert.deepEqual([ra.peers.n, ra.peers.median_cr, ra.peers.median_turns, ra.peers.key, ra.k], [4, 6e6, 60, 'worker / kestrel-implementer / opus / high', 3]);
  assert.equal(ra.turns, 227);
  const oh = flag(ids.over, 'over-handoff').detail;
  assert.deepEqual([oh.handoff_k, oh.above, oh.limit], [300, 12, GUARD_DEFAULTS.over_handoff_turns]);
  // the peers spam as much: expected for this stage
  for (let i = 0; i < 4; i++) runFile(pdir, 'p' + i, { n: 42, ctx0: 5000, grow: 2500, tool: TESTS, result: 10000, big: { at: 3, chars: 160000 } });
  const e = guardScan(st, { policy: {} }, o).runs.find(r => r.id === ids.spam).flags[0].detail;
  assert.equal(e.verdict, 'expected for this stage');
  // the watch keeps it on the GRD and the chip hands it on; a flag already raised is not measured against its peers again
  const a = guardWatch(st, { name: 'x', policy: {} }, o), g = a.raised.find(x => x.run === ids.spam);
  const rec = fold(readEvents(recordsFile(st, 'guard'))).items[g.id];
  assert.equal(rec.data.detail.verdict, 'expected for this stage');
  assert.equal(guardChips(st).get(ids.spam)[0].detail.commands[0].cmd, 'node --test tests/x.test.mjs');
  assert.ok(JSON.stringify(rec.data).length < 6000, 'bounded on the record');
  assert.equal(guardScan(st, { policy: {} }, { ...o, known: new Set([`${ids.spam}|tool-spam`]) }).runs.find(r => r.id === ids.spam).flags[0].detail.peers, null);
});

test('alarms are GRD records: raised once per run + class, a probe fact wakes the check-in, a run chip, the digest row; closed when the run ends; never a kill', () => {
  const { st, ids, o } = fixture();
  const p = { name: 'x', policy: {} };
  const a = guardWatch(st, p, o);
  assert.deepEqual(a.raised.map(x => `${x.run} ${x.cls}`).sort(), [`${ids.over} over-handoff`, `${ids.runaway} over-handoff`, `${ids.runaway} runaway`, `${ids.spam} tool-spam`].sort());
  assert.ok(a.raised.every(x => /^GRD-\d+$/.test(x.id)));
  assert.equal(guardWatch(st, p, o).raised.length, 0, 'the next watch raises nothing new');
  const items = Object.values(fold(readEvents(recordsFile(st, 'guard'))).items);
  assert.ok(items.every(i => i.kind === 'guard' && i.state === 'open'));
  const run = fold(readEvents(recordsFile(st, 'run'))).items[ids.runaway];
  assert.equal(run.state, 'running', 'the watch never kills');
  assert.deepEqual(guardProbe(st)({ at: Date.now() + 1000 }).sort(), items.map(i => 'guard:' + i.id).sort());
  const chips = guardChips(st);
  assert.deepEqual(chips.get(ids.runaway).map(c => c.cls).sort(), ['over-handoff', 'runaway']);
  const d = digest(st, { name: 'x' }, { now: o.now, dlv: [] });
  assert.equal(d.sections.guard.length, 4);
  assert.match(renderDigest(d), /## 8 Usage guard \(4\)[\s\S]*GRD-\d+ RUN-\d+ runaway/);
  // the check-in rules one: let it run / mail it / stop it
  const g = a.raised.find(x => x.cls === 'runaway').id;
  const cli = args => { const out = [], err = []; const code = main(args, { ...process.env, META_ROLE: 'checkin' }, s => out.push(s), s => err.push(s)); return { code, out: out.join('\n'), err: err.join('\n') }; };
  assert.equal(cli(['guard', 'rule', g, '--action', 'shrug', '--why', 'w', '--state', st]).code, 2);
  const r = cli(['guard', 'rule', g, '--action', 'mail', '--why', 'asked it to hand off', '--state', st]);
  assert.equal(r.code, 0, r.err);
  assert.equal(fold(readEvents(recordsFile(st, 'guard'))).items[g].state, 'ruled');
  // the run ends: its open alarms close
  record(st, { kind: 'run', ev: 'end', id: ids.over, by: 'launcher', data: { outcome: 'handoff', exit: 0 } });
  const b = guardWatch(st, p, o);
  assert.deepEqual(b.closed.length, 1);
  assert.equal(guardChips(st).has(ids.over), false);
  const j = JSON.parse(cli(['guard', '--json', '--state', st]).out);
  assert.ok(Array.isArray(j.open) && j.open.length === 2);
});

// usage-context S2: the tool-spam alarm reaches the run itself - one mail with the rule of its top class, the check-in still rules the GRD
test('a new tool-spam alarm mails its run once, never twice for one GRD', () => {
  const { st, pdir, ids, o } = fixture(), p = { name: 'x', policy: {} };
  const SED = { name: 'Bash', input: { command: "sed -n '1,400p' src/big.rs" } };
  runFile(pdir, 'sedspam', { n: 42, ctx0: 5000, grow: 2500, tool: SED, result: 10000 });
  const sed = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'reads', stage: 'S1', agent: 'kestrel-implementer', effort: 'high', session_id: 'sedspam' } }, { now: () => new Date('2026-11-13T09:59:00Z'), run: null }).id;
  const mails = () => Object.values(loadMail(st)), to = run => mails().filter(m => m.data.to === run);
  const a = guardWatch(st, p, o), spam = a.raised.find(x => x.run === ids.spam), reads = a.raised.find(x => x.run === sed);
  assert.equal(spam.cls, 'tool-spam'); assert.equal(reads.cls, 'tool-spam');
  assert.equal(to(ids.spam).length, 1); assert.equal(to(sed).length, 1);
  assert.equal(mails().length, 2, 'the runaway and over-handoff alarms mail nobody: the check-in rules those');
  const [ms, mr] = [to(ids.spam)[0], to(sed)[0]];
  assert.match(ms.data.subject, new RegExp(`^${spam.id} tool-spam: test runner output`));
  assert.match(ms.data.body, /log to a file[^\n]*tail[^\n]*failures/i, 'build / test: log to a file, print the tail or the failures');
  assert.match(mr.data.subject, new RegExp(`^${reads.id} tool-spam: file read output`));
  assert.match(mr.data.body, /by line range \(the Read tool's offset \/ limit, or a sed line range\)/); assert.match(mr.data.body, /never a whole file you already read/);
  assert.equal(ms.data.from, 'role:tick'); assert.equal(spam.mail, ms.id);
  assert.equal(guardWatch(st, p, o).raised.length, 0);
  assert.equal(guardWatch(st, p, o).raised.length, 0);
  assert.equal(to(ids.spam).length, 1, 'never twice for one GRD'); assert.equal(to(sed).length, 1);
  assert.equal(fold(readEvents(recordsFile(st, 'guard'))).items[spam.id].state, 'open', 'the check-in still rules the GRD');
  // policy guard.mail_tool_spam off: the alarm, no mail
  const f = fixture(), q = guardWatch(f.st, { name: 'x', policy: { guard: { mail_tool_spam: false } } }, f.o);
  assert.ok(q.raised.some(x => x.cls === 'tool-spam')); assert.equal(Object.values(loadMail(f.st)).length, 0);
});

test('notice class "usage": batched into the FYI digest by default (off for the phone), pushed only with policy guard.push', async () => {
  const st = mkTmp('meta-guard-n-');
  const r = await notify({ title: 'RUN-7 runaway', body: 'GRD-1: 43.5M cache reads = 6.1x', cls: 'usage', machine: { notify: { backend: 'none' } }, state: st });
  assert.equal(r.batched, true); assert.equal(r.sent, false);
  const log = fs.readFileSync(path.join(st, 'notify.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(log.at(-1).class, 'usage');
  const p = await notify({ title: 'RUN-7 runaway', body: 'GRD-1', cls: 'usage', push: true, machine: { notify: { backend: 'none' } }, state: st });
  assert.notEqual(p.batched, true);
});

// the ended runs are read as a live run's peers only: with none live each tick read all their transcripts (3.6 GB over two projects) for no answer
test('with no live run no transcript is read, and the alarms of the ended ones close', () => {
  const { st, ids, o } = fixture(), p = { name: 'x', policy: {} }, scan = () => { const cache = new Map(); return [guardWatch(st, p, { ...o, cache }), cache.size]; };
  const [first, read] = scan();
  assert.ok(first.raised.length > 0); assert.ok(read > 0, 'live runs: their transcripts are read');
  for (const id of Object.values(ids)) record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0 } });
  const [s, none] = scan();
  assert.equal(none, 0); assert.deepEqual(s.scan.runs, []); assert.deepEqual(s.scan.policy, GUARD_DEFAULTS);
  assert.equal(s.closed.length, first.raised.length, 'every alarm of a run that ended closes');
});

test('L-20: a records error is an error - the scan and the watch throw; no alarm is closed as "run gone" or raised again', () => {
  const { st, o } = fixture(), p = { name: 'x', policy: {} };
  const open = guardWatch(st, p, o).raised.length, guards = () => Object.values(fold(readEvents(recordsFile(st, 'guard'))).items).filter(g => g.state === 'open').length;
  assert.ok(open > 0);
  fs.appendFileSync(recordsFile(st, 'run'), '{ torn\n');
  assert.throws(() => guardScan(st, p, o), /runs\.jsonl/, 'no runs is not what the records say');
  assert.throws(() => guardWatch(st, p, o), /runs\.jsonl/);
  assert.equal(guards(), open, 'every alarm stays open');
});
