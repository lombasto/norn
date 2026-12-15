// Corrective launches: a synthetic unmerged branch, a fold, and the input a stand-in for each worker CLI receives.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';
import { emptyRepo, fastImport } from './helpers/git-fast.mjs';
import { runEnded } from './helpers/wait.mjs';
import { record } from '../engine/lib/records.mjs';
import { openCase, caseAction } from '../engine/lib/intents.mjs';
import { buildCommand, resumeSpec, startRun } from '../engine/lib/runs.mjs';
import { writeInput, PROMPT_ARG_MAX } from '../engine/lib/harness/common.mjs';
import { dodPrompt } from '../engine/lib/dod.mjs';
import { slopPrompt, slopList } from '../engine/lib/slop/runend.mjs';

const put = fs.writeFileSync;
// Stand in for each worker CLI. Follow the file references in the received arguments, not the command builder's input.
function receive(cmd, dir) {
  if (cmd.input !== undefined) writeInput(cmd, dir);
  const fd = cmd.stdin ? fs.openSync(cmd.stdin, 'r') : null;
  try {
    const stub = `const read = f => require('node:fs').readFileSync(f, 'utf8'), args = process.argv.slice(1);
      const stdin = read(0), files = [];
      for (const [i, a] of args.entries()) {
        if (a === '--prompt-file') files.push(read(args[i + 1]));
        const m = a.match(/in the file (.+)\\. Read that file in full/);
        if (m) files.push(read(m[1]));
      }
      const text = [...args, stdin, ...files].join('\\n'), brief = text.match(/^Your brief: (.+?\\.md)\\b/m);
      if (brief && !text.includes('Full brief (included here')) files.push(read(brief[1]));
      const handoff = read(text.match(/read its hand-off (.+?) first,/)[1]), list = read(text.match(/^The full list: (.+)$/m)[1]);
      process.stdout.write(JSON.stringify({ args, stdin, files, handoff, list }));`;
    const r = spawnSync(process.execPath, ['-e', stub, '--', ...cmd.args], { stdio: [fd ?? 'ignore', 'pipe', 'pipe'], encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.equal(r.status, 0, r.error?.message ?? r.stderr);
    return JSON.parse(r.stdout);
  } finally { if (fd !== null) fs.closeSync(fd); }
}

test('launch warnings join a supplied prompt and a corrective resume once across worker transports', async () => {
  const t = mkTmp('norn-input-'), lane = 'web-all', state = path.join(t, 'state', 'demo'), worktree = path.join(t, 'wt');
  const repo = emptyRepo(path.join(t, 'repo')), branch = 'norn/web-ux', ctx_from = path.join(t, 'project.json');
  const [, tip] = fastImport(repo, [{ ref: 'main', msg: 'base' }, { ref: branch, from: 0, msg: 'ux', files: { 'web/app.mjs': 'ux' } }]);
  fs.mkdirSync(worktree); fs.mkdirSync(state, { recursive: true });
  put(ctx_from, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: repo.split(path.sep).join('/'), policy: { collide: { auto: { land_wait_min: 0 } } } }));
  record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo, branch, tip, lane: 'web-ux', delivers: 'web-ux', source: 'run', done_utc: new Date().toISOString() } });
  const col = openCase(state, { kind: 'item', verdict: 'warn', other: 'old', why: 'one lane' }, { lane }, { lane: 'old' }, { door: 'run' });
  caseAction(state, col, 'fold', { by: 'controller', args: { lane: 'old', into: lane }, why: 'one lane' });
  const body = '# original task $&\r\nScope: web/**\r\nTests: t\r\nDone: d\r\nmode: stopped\r\n', brief = path.join(t, 'original brief.md');
  put(brief, body);
  const launch = async o => {
    const { run } = startRun(o);
    await runEnded(state, run);
    return JSON.parse(fs.readFileSync(path.join(state, 'runs', `${run}.spec.json`), 'utf8'));
  };
  const first = await launch({ state, ctx_from, lane, stage: 'S1', worktree, brief, locksDir: path.join(t, 'locks'), executor: 'fake', promptText: 'First instructions',
    budget_file: path.join(t, 'budget.json'), budget: {}, policy: { auto_resume_max: 0, trigger_on_exit: false, slop: { enabled: false } } });
  const listFile = path.join(t, 'blocks.md'), handoffFile = path.join(t, 'previous.md');
  const hits = [{ rule: 'K1', file: 'block.txt', line: 3, msg: 'remove this' }];
  put(listFile, slopList(hits)); put(handoffFile, 'Continue here\n## Read next\n- none\n');
  const promptText = [slopPrompt(hits, null, { listFile }), dodPrompt({ why: 'dirty', dirty: ['dirty.txt'], out_of_scope: [], tests: [], problems: [] }, null), `Your brief: ${brief}`].join('\n');
  const spec = await launch(resumeSpec(first, { resumeOf: first.run, dodOf: first.run, slopOf: first.run, handoffFile, promptText }));
  const warnings = ['lane web-ux changes web/app.mjs', 'Read FOLDED-old.md first.'], missing = [];
  const check = (via, text, parts) => {
    for (const part of parts) if (text.split(part).length !== 2) missing.push(`${via}: expected once: ${part}`);
  };
  check('direct', first.promptText, ['First instructions', ...warnings]);
  for (const via of ['codex-sol', 'stdin', 'file', 'claude', 'agy', 'claude-long', 'agy-long']) {
    const resultDir = path.join(t, 'capture', via), cli = ['stdin', 'file'].includes(via), long = via.endsWith('-long');
    const provider = cli ? { type: 'cli', brief: via, args: via === 'file' ? ['--prompt-file', '{brief}'] : [], modes: { w: { access: 'write', args: [] } } } : undefined;
    const cmd = buildCommand({ ...spec, resultDir, executor: cli ? 'custom' : via.split('-long')[0], provider, model: 'm', effort: 'high', session_id: 'sid',
      promptText: spec.promptText + (long ? '\n' + 'x'.repeat(PROMPT_ARG_MAX) : '') });
    const { args, stdin, files, handoff, list } = receive(cmd, resultDir);
    assert.match(handoff, /Continue here/); assert.equal(list, slopList(hits));
    assert.equal(!!stdin, ['codex-sol', 'stdin', 'claude-long'].includes(via), via);
    assert.ok(args.every(a => a.length <= PROMPT_ARG_MAX), via);
    check(via, [...args, stdin, ...files].join('\n'), [body, brief, handoffFile, listFile, 'remove this', 'dirty.txt', ...warnings]);
    assert.equal(fs.readFileSync(brief, 'utf8'), body);
  }
  assert.deepEqual(missing, []);
});
