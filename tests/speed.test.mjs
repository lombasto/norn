// worker-speed: a run's tok/s and wall split from its transcript, the workers running beside it, the CPU samples, the grouped summary
// and `norn speed` (engine/lib/speed.mjs), on a hand-made transcript whose timestamps give known numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { speedInit, onSpeed, speedOf, runSpeed, workersDuring, workerSpans, cpuDuring, speedReport, formatSpeed, speedWords, isWorker, tickSpeed, READING_H } from '../engine/lib/speed.mjs';
import { noteCpu, readCpu, cpuLogFile, noteCpuA, loadPath, sweptCpu, cpuTotals, busyPct } from '../engine/lib/cpu.mjs';
import { speedLine } from '../engine/dash/cells.mjs';
import { record } from '../engine/lib/records.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
test.after(cleanTmp);
const T0 = Date.parse('2026-11-19T10:00:00Z'), at = s => new Date(T0 + s * 1000).toISOString();
const usage = (out, ctx = 1000) => ({ input_tokens: 2, cache_read_input_tokens: ctx - 2, cache_creation_input_tokens: 0, output_tokens: out });
const asst = (s, mid, req, ref, content, out) => ({ type: 'assistant', timestamp: at(s), requestId: req, ...(ref ? { requestRef: ref } : {}), message: { id: mid, model: 'claude-opus-5-5', usage: usage(out), content } });
const result = (s, id) => ({ type: 'user', timestamp: at(s), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
// requests: 2 -> 7 s (200 out; a test command 7 -> 67 s), 68 -> 73 s (300 out; Read 73 -> 83 s), 84 -> 94 s (500 out), and one with no
// api-request line: from the user line before it, 120 -> 124 s (100 out). A synthetic line counts nothing.
const LINES = [
  { type: 'user', timestamp: at(1), message: { role: 'user', content: 'Read the brief' } },
  { type: 'api-request', id: 'r1', timestamp: at(2) },
  asst(5, 'm1', 'q1', 'r1', [{ type: 'thinking', thinking: '' }], 120),
  asst(7, 'm1', 'q1', 'r1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'node --test tests/speed.test.mjs' } }], 200),
  result(67, 't1'),
  { type: 'api-request', id: 'r2', timestamp: at(68) },
  asst(73, 'm2', 'q2', 'r2', [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'a.mjs' } }], 300),
  result(83, 't2'),
  { type: 'api-request', id: 'r3', timestamp: at(84) },
  asst(94, 'm3', 'q3', 'r3', [{ type: 'text', text: 'done' }], 500),
  { type: 'user', timestamp: at(120), message: { role: 'user', content: 'more' } },
  asst(124, 'm4', 'q4', null, [{ type: 'text', text: 'ok' }], 100),
  { type: 'assistant', timestamp: at(125), message: { id: 'syn', model: '<synthetic>', usage: usage(999), content: [{ type: 'text', text: 'x' }] } },
];
const fold = (lines = LINES) => { const c = speedInit(); for (const j of lines) onSpeed(c, j); return c; };

test('speedOf: tok/s of generation time, the wall split model / tools / tests / idle, tokens per wall hour', () => {
  const s = speedOf(fold(), { from: T0, to: T0 + 200000 });
  assert.equal(s.requests, 4);
  assert.equal(s.out, 1100, 'a request counts once at its largest usage; the synthetic line not at all');
  assert.equal(s.model_ms, 24000);
  assert.equal(s.tok_s, 1100 / 24, '1100 output tokens in 5 + 5 + 10 + 4 s');
  assert.deepEqual([s.test_ms, s.tool_ms, s.idle_ms], [60000, 10000, 106000]);
  assert.deepEqual(s.pct, { model: 12, tests: 30, build: 0, git: 0, agent: 0, wait: 0, tools: 5, idle: 53 });
  assert.deepEqual(s.waits, {});
  assert.equal(s.out_per_h, 1100 * 18);
  assert.equal(s.ctx_per_h, 4000 * 18);
  assert.equal(speedWords(s), 'tok/s 46 · model 12 % · tests 30 %');
});

test('speedOf: a window counts the requests that ended in it and the part of each call in it; an open call runs to the window end', () => {
  const c = fold(LINES.slice(0, 4));   // the test command is still running
  const s = speedOf(c, { from: T0 + 30000, to: T0 + 50000 });
  assert.equal(s.requests, 0); assert.equal(s.tok_s, null);
  assert.deepEqual(s.pct, { model: 0, tests: 100, build: 0, git: 0, agent: 0, wait: 0, tools: 0, idle: 0 }, 'the test command still running is test time');
  assert.deepEqual(speedOf(fold([...LINES.slice(0, 3), asst(7, 'm1', 'q1', 'r1', [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }], 200)]), { from: T0 + 30000, to: T0 + 50000 }).pct.tools, 100);
  const w = speedOf(fold(), { from: T0 + 60000, to: T0 + 100000 });
  assert.equal(w.requests, 2); assert.equal(w.model_ms, 15000); assert.equal(w.test_ms, 7000); assert.equal(w.tool_ms, 10000);
});

test('runSpeed reads the run\'s transcript once through the tail cache; a live run adds its last 10 min', () => {
  const t = mkTmp('norn-speed-'), projects = path.join(t, 'projects'), dir = path.join(projects, 'C--wt');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'sid-1.jsonl');
  fs.writeFileSync(f, LINES.map(j => JSON.stringify(j)).join('\n') + '\n');
  const ended = { id: 'RUN-1', kind: 'run', state: 'exited', created: at(0), history: [{ ev: 'end', ts: at(200) }], data: { kind: 'worker', session_id: 'sid-1' } };
  const cache = new Map(), s = runSpeed(ended, { projectsDir: projects, cache });
  assert.equal(s.tok_s, 1100 / 24); assert.equal(s.wall_ms, 200000); assert.equal(s.last10, undefined);
  assert.equal(runSpeed(ended, { projectsDir: projects, cache }).out, 1100, 'the second read parses nothing new and counts the same');
  const live = runSpeed({ ...ended, state: 'running', history: [] }, { projectsDir: projects, cache, now: T0 + 130000 });
  assert.equal(live.last10.out, 1100, 'all four requests ended in the last 10 min'); assert.equal(live.last10.wall_ms, 130000, 'clipped to the run start');
  assert.equal(runSpeed({ ...ended, data: { kind: 'worker', session_id: 'none' } }, { projectsDir: projects, cache }), null);
});

test('workersDuring: the worker runs running at once over a window, this one included; isWorker leaves out helpers, check-ins and queue entries', () => {
  const spans = [{ from: 0, to: 100 }, { from: 50, to: 150 }, { from: 60, to: 70 }];
  assert.deepEqual(workersDuring(spans, 0, 100), { min: 1, avg: 1.6, max: 3 });
  assert.deepEqual(workersDuring(spans, 100, 150), { min: 1, avg: 1, max: 1 });
  assert.deepEqual(workersDuring(spans, 5, 5), { min: null, avg: null, max: null });
  const r = (id, state, data = {}) => ({ id, kind: 'run', state, created: at(0), history: state === 'running' ? [] : [{ ev: 'end', ts: at(60) }], data: { kind: 'worker', ...data } });
  const runs = [r('RUN-1', 'exited'), r('RUN-2', 'running'), r('RUN-3', 'queued'), r('RUN-4', 'exited', { role: 'helper' }), r('RUN-5', 'exited', { kind: 'checkin' })];
  assert.deepEqual(runs.filter(isWorker).map(x => x.id), ['RUN-1', 'RUN-2']);
  assert.deepEqual(workerSpans(runs, T0 + 120000), [{ from: T0, to: T0 + 60000 }, { from: T0, to: T0 + 120000 }]);
});

test('dashboard samples share the machine log; the sweep sample expires after five minutes', async () => {
  const root = mkTmp('norn-speed-cpu-'), file = cpuLogFile(root);
  assert.equal(file, path.join(root, 'local', 'cpu.jsonl'));
  await noteCpuA(42.36, 'dash', { file, now: T0 });
  assert.deepEqual(readCpu({ file }), [{ t: T0, cpu: 42.4, src: 'dash' }]);
  assert.equal(loadPath(root), path.join(root, 'hb', 'load.json'));
  const read = f => f === loadPath(root) ? { ts: at(0), cpu_pct: 92 } : null;
  assert.equal(sweptCpu(root, { now: T0 + 300000, read }), 92);
  assert.equal(sweptCpu(root, { now: T0 + 300001, read }), null);
});

test('how busy the PC was between two looks: the share of all cores that was not idle, 0 when no time passed', () => {
  assert.equal(busyPct({ idle: 100, all: 200 }, { idle: 125, all: 300 }), 75); assert.equal(busyPct({ idle: 5, all: 9 }, { idle: 5, all: 9 }), 0);
  const t = cpuTotals(); assert.ok(t.all >= t.idle && t.all > 0, JSON.stringify(t));
});
test('cpu samples: noteCpu appends, readCpu reads a window, cpuDuring averages; the log keeps its newer half past 1 MB', () => {
  const t = mkTmp('norn-speed-cpu-'), file = path.join(t, 'local', 'cpu.jsonl');
  noteCpu(40, 'dash', { file, now: T0 }); noteCpu(60, 'fill', { file, now: T0 + 1000 }); noteCpu(NaN, 'dash', { file, now: T0 + 2000 });
  const s = readCpu({ file });
  assert.deepEqual(s, [{ t: T0, cpu: 40, src: 'dash' }, { t: T0 + 1000, cpu: 60, src: 'fill' }]);
  assert.deepEqual(cpuDuring(s, T0, T0 + 5000), { avg: 50, n: 2 });
  assert.deepEqual(cpuDuring(s, T0 + 5000, T0 + 9000), { avg: null, n: 0 });
  assert.deepEqual(readCpu({ file: path.join(t, 'none.jsonl') }), []);
  fs.writeFileSync(file, `${JSON.stringify({ ts: at(0), cpu: 1, src: 'dash' })}\n`.repeat(25000));
  noteCpu(99, 'dash', { file, now: T0 + 60000 });
  const after = readCpu({ file });
  assert.ok(fs.statSync(file).size < 1 << 20 && after.length > 5000, 'trimmed to about half');
  assert.deepEqual(after.at(-1), { t: T0 + 60000, cpu: 99, src: 'dash' }, 'the newest sample kept, every line whole');
});

test('speedReport: one row per ended worker run in the window, grouped by workers running; formatSpeed prints the table', () => {
  const t = mkTmp('norn-speed-rep-'), projects = path.join(t, 'projects'), dir = path.join(projects, 'C--wt');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sid-a.jsonl'), LINES.map(j => JSON.stringify(j)).join('\n') + '\n');
  const H = 3600000, run = (id, from, to, data = {}, outcome = 'done') => ({ id, kind: 'run', state: to === null ? 'running' : 'exited', created: new Date(T0 + from).toISOString(),
    history: to === null ? [] : [{ ev: 'end', ts: new Date(T0 + to).toISOString() }], end: to === null ? undefined : { outcome }, data: { kind: 'worker', lane: id.toLowerCase(), model: 'claude-opus-5-5', effort: 'medium', ...data } });
  // hour 0: RUN-1 alone (A: the transcript); hour 1: RUN-2 + RUN-3 together; RUN-4 still running; RUN-5 ended before the window
  const items = [run('RUN-1', 0, 200000, { session_id: 'sid-a' }), run('RUN-2', H, 2 * H), run('RUN-3', H, 2 * H, {}, 'handoff'), run('RUN-4', 2 * H + 60000, null), run('RUN-5', -30 * H, -29 * H)];
  const cpu = [{ t: T0 + 1000, cpu: 30 }, { t: T0 + H + 1000, cpu: 80 }];
  const rep = speedReport([{ project: 'demo', items }], { now: T0 + 3 * H, hours: 24, projectsDir: projects, cpu });
  assert.deepEqual(rep.rows.map(x => x.run), ['RUN-2', 'RUN-3', 'RUN-1'], 'newest end first; the running and the old run are no rows');
  const r1 = rep.rows.find(x => x.run === 'RUN-1');
  assert.deepEqual(r1.workers, { min: 1, avg: 1, max: 1 }); assert.deepEqual(r1.cpu, { avg: 30, n: 1 }); assert.equal(r1.speed.tok_s, 1100 / 24);
  assert.deepEqual(rep.rows[0].workers, { min: 2, avg: 2, max: 2 }); assert.equal(rep.rows[0].speed, null, 'no transcript: no speed');
  assert.deepEqual(rep.groups.map(g => [g.workers, g.runs, g.tok_s, g.cpu]), [[1, 1, 1100 / 24, 30], [2, 2, null, 80]]);
  // the clock hours of the window: 10:00 (RUN-1 ran 200 s of it: 0.06 workers, rounds to 0: no group) .. 12:00 (RUN-4: 1 from 12:01)
  const h = Object.fromEntries(rep.hourly.map(x => [x.from.slice(11, 16), x]));
  assert.equal(h['11:00'].workers, 2); assert.equal(h['11:00'].done, 0, 'RUN-2 ended done at 12:00, in the next hour');
  assert.equal(h['12:00'].done, 1); assert.ok(Math.abs(h['12:00'].workers - 59 / 60) < 1e-9);
  assert.deepEqual(rep.groups.map(g => [g.workers, g.hours, g.runs_done_per_clock_h]), [[1, 1, 1], [2, 1, 0]]);
  assert.deepEqual(rep.groups[0].shares, { model: 12, tests: 30, build: 0, git: 0, agent: 0, wait: 0, tools: 5, idle: 53 }); assert.deepEqual(rep.groups[0].waits, {});
  assert.equal(rep.verdict, null, 'no group of 3 runs');
  const txt = formatSpeed(rep);
  assert.match(txt, /RUN-1 +run-1 +opus-5-5 +medium +1\/1\.0\/1 +30 +46 +12 +30 +0 +0 +0 +0 +5 +53 +3 +1k +done/);
  assert.match(txt, /RUN-2 .* no transcript/);
  assert.match(txt, /^2 +2 +- +- +- +- +- +- +- +- +- +80 +1 +0\.0$/m);
  assert.doesNotMatch(txt, /demo:RUN-1/, 'one project: bare run ids');
});

// tool-wait S1 (RM-a-133): one tool call from s0 to s1 s (no model request: the wall is tool time and idle only), its result text
const call = (s0, s1, id, name, input, text = 'ok') => [{ type: 'assistant', timestamp: at(s0), message: { id: 'c' + id, content: [{ type: 'tool_use', id, name, input }] } },
  { type: 'user', timestamp: at(s1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }] } }];
const W100 = { from: T0, to: T0 + 100000 };

test('a shell call whose result says `Blocking waiting for file lock on build directory` counts as wait:cargo-build, not tools', () => {
  const s = speedOf(fold([...call(0, 60, 'b1', 'Bash', { command: 'cargo build --release' }, '    Blocking waiting for file lock on build directory\n   Compiling x v0.1.0')]), W100);
  assert.deepEqual(s.waits, { 'cargo-build': 60000 });
  assert.deepEqual([s.pct.wait, s.pct.build, s.pct.tools, s.pct.idle], [60, 0, 0, 40], 'a sign without a duration: the whole call is the wait (upper bound)');
  const c = speedOf(fold([...call(0, 20, 'b2', 'Bash', { command: 'cargo check' }, 'Blocking waiting for file lock on package cache')]), W100);
  assert.deepEqual(c.waits, { 'cargo-cache': 20000 });
  const g = speedOf(fold([...call(0, 10, 'g1', 'Bash', { command: 'git commit -m x' }, 'fatal: Unable to create \'.git/index.lock\': File exists.\nAnother git process seems to be running')]), W100);
  assert.deepEqual([g.waits, g.pct.git], [{ git: 10000 }, 0]);
  // the project's GPU lock: a wait line naming its gpu_lock_file's base name, read when the fold is given the name
  const gpu = call(0, 30, 'p1', 'PowerShell', { command: '.\\run_bench.ps1' }, 'waiting for GPU.lock (held by bench 10:02)');
  assert.deepEqual(speedOf(fold(gpu), W100).waits, {}, 'no GPU lock named: no GPU wait');
  const cg = speedInit(['GPU.lock']); for (const j of gpu) onSpeed(cg, j);
  assert.deepEqual(speedOf(cg, W100).waits, { gpu: 30000 });
  assert.deepEqual(speedOf(fold(call(0, 10, 'r1', 'Read', { file_path: 'log.txt' }, 'Blocking waiting for file lock on build directory')), W100).waits, {}, 'a file that quotes a sign is no wait: shell results only');
});

test('`gate lock: taken after 3.0 min` counts 3 min as wait:gate and the rest of the call as its own bin', () => {
  const s = speedOf(fold(call(0, 600, 't1', 'Bash', { command: 'norn tests run tests/a.test.mjs' }, 'gate lock: held by pid 1 (ci-suite) - waiting\ngate lock: taken after 3.0 min\nℹ pass 3')), { from: T0, to: T0 + 600000 });
  assert.deepEqual(s.waits, { gate: 180000 });
  assert.deepEqual([s.wait_ms, s.test_ms, s.tool_ms], [180000, 420000, 0]);
  assert.deepEqual([s.pct.wait, s.pct.tests], [30, 70]);
});

test('a `cargo build` call is build, a `git fetch` is git, an Agent / Task call is agent, a Read is other; the shares sum to ~100', () => {
  const s = speedOf(fold([...call(0, 10, 'a', 'Bash', { command: 'cargo build --release' }), ...call(10, 20, 'b', 'Bash', { command: 'cd repo && git fetch origin' }),
    ...call(20, 40, 'c', 'Agent', { prompt: 'x' }), ...call(40, 50, 'd', 'Task', { prompt: 'y' }), ...call(50, 60, 'e', 'Read', { file_path: 'a.mjs' }),
    ...call(60, 65, 'f', 'PowerShell', { command: 'npm run build' }), ...call(65, 70, 'g', 'Bash', { command: 'cargo test --no-run' })]), W100);
  assert.deepEqual(s.pct, { model: 0, tests: 0, build: 20, git: 10, agent: 30, wait: 0, tools: 10, idle: 30 });
  assert.equal(Object.values(s.pct).reduce((a, b) => a + b, 0), 100);
  // an open call is binned by its name and command too: a subagent still running is agent time
  assert.equal(speedOf(fold(call(0, 50, 'x', 'Agent', { prompt: 'z' }).slice(0, 1)), W100).pct.agent, 100);
});

// N worker runs side by side over [0, 100 s], each with a transcript of one call that waited `waitS` s on `sign`
function sideBySide(t, n, waitS, sign = 'Blocking waiting for file lock on build directory') {
  const projects = path.join(t, 'projects'), dir = path.join(projects, 'C--wt'); fs.mkdirSync(dir, { recursive: true });
  const items = Array.from({ length: n }, (_, i) => {
    fs.writeFileSync(path.join(dir, `sid-${i}.jsonl`), call(0, waitS, 'w' + i, 'Bash', { command: 'cargo build' }, sign).concat(call(waitS, 90, 'r' + i, 'Read', { file_path: 'a' })).map(j => JSON.stringify(j)).join('\n') + '\n');
    return { id: `RUN-${i + 1}`, kind: 'run', state: 'exited', created: at(0), history: [{ ev: 'end', ts: at(100) }], end: { outcome: 'done' }, data: { kind: 'worker', session_id: `sid-${i}` } };
  });
  return { projects, items };
}

test('groups carry the median share of each bin and each lock by workers running', () => {
  const { projects, items } = sideBySide(mkTmp('norn-speed-grp-'), 3, 30);
  const rep = speedReport([{ project: 'demo', items }], { now: T0 + 3600000, hours: 24, projectsDir: projects });
  const g = rep.groups.find(x => x.workers === 3);
  assert.equal(g.runs, 3);
  assert.deepEqual(g.shares, { model: 0, tests: 0, build: 0, git: 0, agent: 0, wait: 30, tools: 60, idle: 10 });
  assert.deepEqual(g.waits, { 'cargo-build': { ms: 30000, pct: 30 } });
});

test('a lock whose median wait share at the top workers group is >= 15 % of wall gives `rep.verdict`; none, no verdict', () => {
  const a = sideBySide(mkTmp('norn-speed-vd-'), 3, 22);
  const rep = speedReport([{ project: 'demo', items: a.items }], { now: T0 + 3600000, hours: 24, projectsDir: a.projects });
  assert.deepEqual(rep.verdict, { lock: 'cargo-build', pct: 22, workers: 3, runs: 3 });
  assert.match(formatSpeed(rep), /^cargo-build waits are 22 % of wall at 3 workers \(3 runs\): set the cap on this, or /m);
  const b = sideBySide(mkTmp('norn-speed-vd-'), 3, 10);
  const low = speedReport([{ project: 'demo', items: b.items }], { now: T0 + 3600000, hours: 24, projectsDir: b.projects });
  assert.equal(low.verdict, null); assert.match(formatSpeed(low), /^no lock waits over 15 % of wall at 3 workers \(3 runs\)$/m);
  const c = sideBySide(mkTmp('norn-speed-vd-'), 2, 50);
  assert.equal(speedReport([{ project: 'demo', items: c.items }], { now: T0 + 3600000, hours: 24, projectsDir: c.projects }).verdict, null, 'under 3 runs at the top group: no verdict');
});

test('formatSpeed prints `runs done per clock hour (all workers)`, never `done/h`', () => {
  const a = sideBySide(mkTmp('norn-speed-lbl-'), 1, 5), txt = formatSpeed(speedReport([{ project: 'demo', items: a.items }], { now: T0 + 3600000, hours: 24, projectsDir: a.projects }));
  assert.match(txt, /runs done per clock hour \(all workers\)/); assert.doesNotMatch(txt, /done\/h/);
  assert.match(txt, /model% {2}tests% {2}build% {2}git% {2}agent% {2}wait% {2}tools% {2}idle%/);
});

test('the Runs line: the server\'s words, a live run marked as its last 10 min', () => {
  assert.equal(speedLine(null), '');
  const html = speedLine({ line: 'tok/s 42 · model 35 % · tests 40 %', rolling: true });
  assert.match(html, /class="speed small mute"/); assert.match(html, /tok\/s 42 · model 35 % · tests 40 % \(10 min\)/);
  assert.doesNotMatch(speedLine({ line: 'tok/s 1 · model 1 % · tests 1 %', rolling: false }), /10 min/);
});

test('norn speed: the table and --json from the records, the transcripts and the CPU log; bad flags exit 2', () => {
  const t = mkTmp('norn-speed-cli-'), root = path.resolve(t, '..', '..'), state = t, projects = path.join(root, 'claude', 'projects'), dir = path.join(projects, 'C--wt');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sid-c.jsonl'), LINES.map(j => JSON.stringify(j)).join('\n') + '\n');
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', session_id: 'sid-c', model: 'claude-opus-5-5', effort: 'medium' } }, { now: () => new Date(T0) });
  record(state, { kind: 'run', ev: 'end', id: 'RUN-1', by: 'launcher', data: { exit: 0, outcome: 'done' } }, { now: () => new Date(T0 + 200000) });
  noteCpu(55, 'dash', { file: path.join(root, 'local', 'cpu.jsonl'), now: T0 + 100000 });
  const env = { ...process.env, META_ROOT: root, CLAUDE_CONFIG_DIR: path.join(root, 'claude') };
  const run = (...a) => spawnSync(process.execPath, [META, 'speed', '--state', state, '--now', at(3600), ...a], { encoding: 'utf8', timeout: 60000, env });
  const txt = run();
  assert.equal(txt.status, 0, txt.stderr);
  assert.match(txt.stdout, /RUN-1 +gen +opus-5-5 +medium +1\/1\.0\/1 +55 +46 +12 +30 +0 +0 +0 +0 +5 +53/);
  const j = JSON.parse(run('--json', '--hours', '2').stdout);
  assert.equal(j.hours, 2); assert.equal(j.rows[0].speed.out, 1100); assert.equal(j.rows[0].cpu.avg, 55); assert.match(j.method, /api-request/);
  // the reading STATUS shows: at the state root (the state dir's parent), the last run's window and verdict
  const reading = JSON.parse(fs.readFileSync(path.join(path.dirname(state), 'speed-reading.json'), 'utf8'));
  assert.deepEqual([reading.v, reading.at, reading.hours, reading.verdict, reading.groups.map(g => [g.workers, g.runs])], [1, at(3600), 2, null, [[1, 1]]]);
  assert.equal(reading.groups[0].shares.tests, 30);
  assert.equal(run('--hours', '0').status, 2); assert.equal(run('--bogus').status, 2);
});

// tool-wait S2: the tick keeps the reading fresh - one detached `norn speed --hours 168` per state root a day (spawnFn stands in)
const spy = () => { const calls = []; const fn = (exe, args) => { calls.push({ exe, args }); return { pid: 4242 }; }; return { calls, fn }; };
const putReading = (root, atMs) => { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, 'speed-reading.json'), JSON.stringify({ v: 1, at: new Date(atMs).toISOString(), hours: 168, projects: ['demo'], verdict: null, groups: [] })); };

test('a tick with no speed reading, or one over 24 h old, starts one detached `norn speed --hours 168` for the state root', () => {
  const root = mkTmp('norn-speed-tick-'), state = path.join(root, 'demo'), s = spy(), now = T0 + 100 * 3600000;
  fs.mkdirSync(state, { recursive: true });
  assert.match(tickSpeed(state, { metaCmd: META, spawnFn: s.fn, now }), /^speed reading: started pid 4242$/);
  assert.equal(s.calls.length, 1); assert.equal(s.calls[0].exe, process.execPath);
  assert.deepEqual(s.calls[0].args, [META, 'speed', '--hours', '168']);
  const later = now + 3 * 3600000;   // past the started mark's gap
  putReading(root, later - 1 * 3600000);
  assert.equal(tickSpeed(state, { metaCmd: META, spawnFn: s.fn, now: later }), null, 'a reading 1 h old: none');
  putReading(root, later - (READING_H.due + 1) * 3600000);
  assert.match(tickSpeed(state, { metaCmd: META, spawnFn: s.fn, now: later }), /started/, 'a reading 25 h old: one');
  assert.equal(s.calls.length, 2);
});

test('a second tick within the gap starts none (the started mark); two projects of one state root share it', () => {
  const root = mkTmp('norn-speed-gap-'), a = path.join(root, 'a'), b = path.join(root, 'b'), s = spy(), now = T0;
  for (const d of [a, b]) fs.mkdirSync(d, { recursive: true });
  assert.ok(tickSpeed(a, { metaCmd: META, spawnFn: s.fn, now }));
  assert.equal(tickSpeed(a, { metaCmd: META, spawnFn: s.fn, now: now + 60000 }), null, 'the same project a minute later');
  assert.equal(tickSpeed(b, { metaCmd: META, spawnFn: s.fn, now: now + 60000 }), null, 'the other project of the root');
  assert.equal(s.calls.length, 1);
  assert.ok(fs.existsSync(path.join(root, 'speed-reading.started')), 'the mark is at the state root');
});

test('the reading covers every project of the state root, as `norn speed` with no --project does', () => {
  const root = mkTmp('norn-speed-all-'), state = path.join(root, 'demo'), s = spy();
  fs.mkdirSync(state, { recursive: true });
  tickSpeed(state, { metaCmd: META, spawnFn: s.fn, now: T0 });
  const args = s.calls[0].args;
  for (const f of ['--project', '--state', '--machine', '--json']) assert.ok(!args.includes(f), `no ${f}: speedCmd loads every project in machine.json`);
});
