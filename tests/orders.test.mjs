// controller-window H3 (RM-a-104, PLAN sec. 4 Pictures / Pairs row): a picture or a benchmark pair is an order from the chat that queues
// ONE runner run with the project's own command (tools.pictures / tools.bench_pair) under the GPU lock; the finished run's pictures
// attach to the question's options, a pair's two numbers are recorded. The CLI is a stub here: the queue itself is `norn run --queue`'s.
// reads: engine/prompts/ORDER-PICTURES.md, engine/prompts/ORDER-BENCH-PAIR.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { handle, context } from '../engine/lib/mcp.mjs';
import { tierOf } from '../engine/lib/chatact.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { readOrders } from '../engine/lib/orders.mjs';
import { checkProject, ConfigError } from '../engine/lib/config.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5f20000000049454e44ae426082', 'hex');
const fwd = p => String(p).replace(/\\/g, '/');
function setup(tools = {}) {
  const s = mkTmp('meta-h3-'), root = path.join(s, 'repo'), state = path.join(s, 'state');
  fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(state, { recursive: true });
  const p = { name: 'p', root, file: path.join(root, 'project.json'), state, gpu_lock_file: path.join(s, 'GPU.lock'), lane_defaults: { notes: `${fwd(state)}/notes/\${lane}/NOTES.md` }, tools };
  const calls = [], cli = (argv, env, out) => { calls.push(argv); if (argv[0] === 'run') out(`QUEUED RUN-${calls.length} lane ${argv[argv.indexOf('--lane') + 1]} claude sonnet medium position 1 (cap)`); return 0; };
  const ctx = context({ state, project: p, profile: 'chat', client: 'chat', env: {}, cli, approvalMs: 80, pollMs: 10, notifyFn: () => {} });
  const call = async (name, args) => (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ctx)).result;
  const q = record(state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which relief look?', lane: 'gen', options: [{ key: 'a', text: 'soft' }, { key: 'b', text: 'sharp' }] } }).id;
  return { s, root, state, p, calls, call, q };
}
const runs = calls => calls.filter(a => a[0] === 'run');
const flag = (argv, f) => argv[argv.indexOf(f) + 1];
// the order's run as the launcher writes it: started on the order's lane, then ended (what the queue and the fill do for real)
const finish = (state, lane) => { const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane } }, { views: false }).id; record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { views: false }); return id; };
const SHOT = { cmd: ['node', 'tools/shot.mjs', '--view', 'relief'], timeout_min: 10, out: 'out/owner' };

test('H3 a picture order queues ONE runner run with the project\'s command and the GPU lock', async () => {
  const t = setup({ pictures: SHOT });
  assert.equal(tierOf('norn_order', { kind: 'pictures' }), 1, 'an order costs a run: tier 1, recorded');
  const r = await t.call('norn_order', { kind: 'pictures', q: t.q, shots: [{ option: 'a' }, { option: 'b', args: ['--seed', '2'] }] });
  assert.ok(!r.isError, r.content?.[0]?.text);
  const rs = runs(t.calls);
  assert.equal(rs.length, 1, 'ONE run for the whole order');
  const argv = rs[0];
  assert.ok(argv.includes('--queue'), 'queued, never started past the cap');
  assert.equal(flag(argv, '--agent'), 'runner');
  assert.equal(fwd(flag(argv, '--worktree')), fwd(t.root), 'the command runs in the project root when no folder is named');
  const brief = fs.readFileSync(flag(argv, '--brief'), 'utf8');
  assert.match(brief, /node tools\/shot\.mjs --view relief/, 'the project\'s own command');
  assert.match(brief, /node tools\/shot\.mjs --view relief --seed 2/, 'an option\'s own arguments after it');
  assert.ok(brief.includes(fwd(t.p.gpu_lock_file)), 'the GPU lock file is named');
  assert.match(brief, /^Scope: /m); assert.match(brief, /^Tests: /m); assert.match(brief, /^Done: /m);
  const notes = flag(argv, '--notes');
  assert.ok(fwd(notes).startsWith(fwd(t.state) + '/notes/'), 'the outputs land in the project\'s notes folder (Norn\'s state), never the repository');
  assert.equal(r.structuredContent.run, 'RUN-1');
  const o = readOrders(t.state);
  assert.equal(o.length, 1); assert.equal(o[0].kind, 'pictures'); assert.equal(o[0].q, t.q); assert.equal(o[0].run, 'RUN-1');
});

test('H3 its pictures attach to the question\'s options', async () => {
  const t = setup({ pictures: SHOT });
  const r = await t.call('norn_order', { kind: 'pictures', q: t.q, shots: [{ option: 'a' }, { option: 'b' }] });
  const o = readOrders(t.state)[0], dir = path.dirname(o.notes);
  const early = await t.call('norn_order', { attach: r.structuredContent.run });
  assert.ok(early.isError, 'nothing to attach before the run ended'); assert.match(early.content[0].text, /not ended|queued|running/);
  fs.mkdirSync(path.join(dir, 'a'), { recursive: true }); fs.writeFileSync(path.join(dir, 'a', 'relief.png'), PNG);
  fs.mkdirSync(path.join(dir, 'b'), { recursive: true }); fs.writeFileSync(path.join(dir, 'b', 'relief.png'), PNG); fs.writeFileSync(path.join(dir, 'b', 'log.txt'), 'not a picture');
  finish(t.state, o.lane);
  const a = await t.call('norn_order', { attach: r.structuredContent.run });
  assert.ok(!a.isError, a.content?.[0]?.text);
  const opts = loadState(t.state).items[t.q].data.options;
  assert.deepEqual(opts.map(x => x.key), ['a', 'b'], 'the options stay as they were');
  assert.deepEqual(opts[0].images, [fwd(fs.realpathSync.native(path.join(dir, 'a', 'relief.png')))]);
  assert.deepEqual(opts[1].images, [fwd(fs.realpathSync.native(path.join(dir, 'b', 'relief.png')))], 'pictures only, by the option\'s folder');
  const again = await t.call('norn_order', { attach: r.structuredContent.run });
  assert.ok(again.isError, 'an order attaches once'); assert.match(again.content[0].text, /already attached/);
});

test('H3 a project with no tools.pictures refuses the order and says which key to set', async () => {
  const t = setup({});
  const r = await t.call('norn_order', { kind: 'pictures', q: t.q, shots: [{ option: 'a' }] });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /tools\.pictures/); assert.match(r.content[0].text, /project\.json/);
  assert.equal(runs(t.calls).length, 0, 'nothing queued'); assert.equal(readOrders(t.state).length, 0, 'nothing recorded');
  const p2 = await t.call('norn_order', { kind: 'bench_pair', a: t.root, b: t.root });
  assert.ok(p2.isError); assert.match(p2.content[0].text, /tools\.bench_pair/);
});

test('H3 a bench pair order runs both sides with the same command and records both numbers', async () => {
  const t = setup({ bench_pair: { cmd: 'node tools/bench.mjs --frames 300', timeout_min: 20 } });
  const b = path.join(t.state, 'wt', 'lane-b'); fs.mkdirSync(b, { recursive: true });
  const r = await t.call('norn_order', { kind: 'bench_pair', q: t.q, a: t.root, b });
  assert.ok(!r.isError, r.content?.[0]?.text);
  assert.equal(runs(t.calls).length, 1, 'ONE run holds both sides');
  const brief = fs.readFileSync(flag(runs(t.calls)[0], '--brief'), 'utf8'), line = 'node tools/bench.mjs --frames 300';
  assert.equal(brief.split(line).length - 1 >= 2, true, 'the same command for each side');
  const real = d => fwd(fs.realpathSync.native(d));
  assert.ok(brief.includes(`Side A, in ${real(t.root)}`) && brief.includes(`Side B, in ${real(b)}`), 'both sides\' folders named (real paths)');
  const o = readOrders(t.state)[0], dir = path.dirname(o.notes);
  finish(t.state, o.lane);
  fs.writeFileSync(path.join(dir, 'pair.json'), JSON.stringify({ a: { cmd: line, value: 12.5, unit: 'ms' }, b: { cmd: line + ' --fast', value: 11, unit: 'ms' } }));
  const bad = await t.call('norn_order', { attach: r.structuredContent.run });
  assert.ok(bad.isError, 'sides that ran different commands are no pair'); assert.match(bad.content[0].text, /same command/);
  fs.writeFileSync(path.join(dir, 'pair.json'), JSON.stringify({ a: { cmd: line, value: 12.5, unit: 'ms' }, b: { cmd: line, value: 11, unit: 'ms' } }));
  const ok = await t.call('norn_order', { attach: r.structuredContent.run });
  assert.ok(!ok.isError, ok.content?.[0]?.text);
  const done = readOrders(t.state)[0];
  assert.deepEqual(done.numbers, { a: 12.5, b: 11 }, 'both numbers recorded');
  const reply = loadState(t.state).items[t.q].history.findLast(h => h.ev === 'reply');
  assert.match(reply.data.text, /12\.5 ms/); assert.match(reply.data.text, /11 ms/);
  const out = await t.call('norn_order', { kind: 'bench_pair', a: t.root, b: path.join(t.s, '..', 'elsewhere') });
  assert.ok(out.isError, 'a side outside the project\'s folders is refused'); assert.match(out.content[0].text, /outside/);
});

test('H3 project.json takes tools.pictures / tools.bench_pair (command, time limit, output folder) and refuses a malformed one', () => {
  const P = tools => ({ schema: 1, name: 'p', title: 'p', root: '/r', tools });
  assert.equal(checkProject(P({ pictures: { cmd: ['node', 'x'], out: 'o', timeout_min: 5 }, bench_pair: { cmd: 'node b' } })).tools.bench_pair.cmd, 'node b');
  for (const [why, tools] of [['a picture tool with no out', { pictures: { cmd: 'node x' } }], ['a pair tool with no cmd', { bench_pair: { out: 'o' } }],
    ['an unknown tool', { shots: { cmd: 'node x', out: 'o' } }], ['an unknown key', { pictures: { cmd: 'node x', out: 'o', gpu: true } }]])
    assert.throws(() => checkProject(P(tools)), ConfigError, why);
});
