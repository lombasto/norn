// X1a: the CLI hands the file to the real chat hub. The fake executor records the first message it actually saw.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../engine/bin/norn.mjs';
import { readThread } from '../engine/lib/chat.mjs';
import { chatDir, threadFile, cliPlan, CLI_ALLOWED } from '../engine/lib/chatact.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { budget0, projectFile, walkFiles } from './helpers/dash-fixture.mjs';

const md = '## Open threads\r\n- Q-4: count the jars\r\n## Promises to the owner\r\n- report at noon\r\n## Holds\r\n- none\r\n## Next step\r\n- count the red ones\r\n';
function fixture({ text = md, busy = false } = {}) {
  const state = mkTmp('meta-carry-', 'p'), root = path.dirname(path.dirname(state)), dir = chatDir(state), file = path.join(root, 'hand off.md');
  const exec = { type: 'claude-compatible', runner: 'fake', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY', model: 'other-model' };
  const config = projectFile(root, 'p', { executors: { other: exec } });
  fs.mkdirSync(path.join(root, 'local'), { recursive: true });
  fs.writeFileSync(path.join(root, 'local', 'machine.json'), JSON.stringify({ schema: 1, home: root, node: process.execPath,
    scheduler: { kind: 'cron', name: 'norn-tick', interval_min: 15 }, dash: { port: 8737, bind: '127.0.0.1' }, projects: [{ name: 'p', config }] }));
  fs.writeFileSync(path.join(root, 'local', 'budget.json'), JSON.stringify({ ...budget0, controller_executors: ['other'], chat_effort: 'high' }));
  fs.mkdirSync(dir, { recursive: true });
  const old = [{ kind: 'handoff', phase: 'done', n: 1 }, { kind: 'segment', n: 2, executor: 'other', session_id: 'old', handoff: 1 }];
  if (busy) old.push({ kind: 'owner', seg: 2, text: 'still waiting' });
  fs.writeFileSync(threadFile(state), old.map(l => JSON.stringify(l) + '\n').join(''));
  fs.writeFileSync(path.join(dir, 'handoff-1.md'), 'previous');
  if (text !== null) fs.writeFileSync(file, text);
  const run = async (project = 'p') => {
    const err = [], env = { ...process.env, META_ROOT: root, NORN_TEST_KEY: 'fixture' };
    const code = await main(['chat', 'carry', '--project', project, '--file', file], env, () => {}, s => err.push(s));
    return { code, err: err.join('\n') };
  };
  return { run, dir, state };
}

test('chat carry: one fresh segment, its first message the carry-over of the file, never owner words', async () => {
  const { run, dir, state } = fixture(), r = await run();
  assert.equal(r.code, 0, r.err);
  const lines = readThread(state).items, segs = lines.filter(l => l.kind === 'segment'), s = segs.at(-1);
  assert.deepEqual(segs.map(l => l.n), [2, 3]);
  assert.notEqual(s.session_id, 'old');
  assert.deepEqual([s.handoff, s.executor, s.effort], [2, 'other', 'high']);
  assert.equal(fs.readFileSync(path.join(dir, 'handoff-1.md'), 'utf8'), 'previous');
  assert.equal(fs.readFileSync(path.join(dir, 'handoff-2.md'), 'utf8'), md);
  assert.ok(!lines.some(l => l.kind === 'owner'));
  const { messages } = JSON.parse(fs.readFileSync(path.join(dir, 'fake-sessions', `${s.session_id}.json`)));
  assert.equal(messages.length, 1);
  assert.match(messages[0], /^NORN CARRY-OVER/);
  assert.ok(messages[0].includes(md.trim()));
});

for (const [why, opts, words] of [
  ['unknown project', { project: 'absent' }, /project absent.*registered/i],
  ['missing file', { text: null }, /hand off\.md.*(missing|not found|no such)|no such file.*hand off\.md/i],
  ['empty file', { text: ' \r\n ' }, /empty/i],
  ['missing headings', { text: '## Open threads\r\n- none\r\n### Holds\r\n## Next step later\r\n' }, /Promises to the owner.*Holds.*Next step/],
  ['no open threads heading', { text: md.slice(2) }, /Open threads/],
  ['turn running', { busy: true }, /turn.*running/i],
]) test(`chat carry refuses ${why} without changing the thread or its segments`, async () => {
  const { run, dir } = fixture(opts), snapshot = () => walkFiles(dir).sort().map(f => [f, fs.readFileSync(f)]);
  const before = snapshot(), r = await run(opts.project);
  assert.deepEqual(snapshot(), before);
  assert.notEqual(r.code, 0);
  assert.match(r.err, words);
});

test('chat carry is a tier 2 card; no other chat verb is granted', () => {
  assert.equal(cliPlan(['chat', 'carry', '--file', 'handoff.md']).tier, 2);
  assert.ok(CLI_ALLOWED.includes('chat carry'));
  assert.throws(() => cliPlan(['chat', 'clear']), /not on the chat's list/);
});
