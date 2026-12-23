// controller-window H2 (RM-a-104, PLAN sec. 4 Deploy row): a project's deploy step, run by Norn after a landing or on order, and
// recorded (commit, result, log). The tick's trigger takes main's tip as given and its spawn as a function, so no git and no detached
// child here: the test runs the queued deploy itself, as `norn deploy --exec` does.
// reads: engine/bin/cmd/deploy.mjs, engine/schema/project.schema.json, engine/dash/routes/shell.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tickDeploy, runDeploy, readDeploys, deployFactA, startDeploy, deployFile } from '../engine/lib/deploy.mjs';
import { loadMail } from '../engine/lib/mail.mjs';
import { tierOf, drain } from '../engine/lib/chatact.mjs';
import { handle, context } from '../engine/lib/mcp.mjs';
import { headcount } from '../engine/lib/headcount.mjs';
import { workersBox } from '../engine/dash/widgets.mjs';
import { checkProject } from '../engine/lib/config.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const A = 'a'.repeat(40), B = 'b'.repeat(40);
const projectOf = (dir, deploy) => ({ name: 'p', root: dir, file: path.join(dir, 'project.json'), ...(deploy ? { deploy } : {}) });
const node = code => [process.execPath, '-e', code];
const spawns = calls => (exe, args) => { calls.push(args); return { pid: 4242 }; };
const idOf = args => args[args.indexOf('--exec') + 1];

test('a landing with deploy.when = landing runs the command once and records commit, result and log', async () => {
  const s = mkTmp('meta-deploy-'), p = projectOf(s, { cmd: node('console.log("shipping " + process.env.NORN_DEPLOY_COMMIT)'), when: 'landing' }), calls = [];
  // the first tick that sees the step arms it at main's tip: what was on main before the key is no landing
  assert.match(tickDeploy(p, s, { tip: A, metaCmd: 'norn.mjs', spawnFn: spawns(calls) }), /armed at aaaaaaa/);
  assert.equal(calls.length, 0, 'arming deploys nothing');
  assert.match(tickDeploy(p, s, { tip: A, metaCmd: 'norn.mjs', spawnFn: spawns(calls) }) ?? '', /^$/, 'the armed tip is no landing');
  // a landing: main moved to B
  assert.match(tickDeploy(p, s, { tip: B, metaCmd: 'norn.mjs', spawnFn: spawns(calls) }), /deploy .* of bbbbbbb started/);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['norn.mjs', 'deploy']);
  const r = await runDeploy(p, s, idOf(calls[0]));
  assert.equal(r.result, 'ok');
  // never twice for one commit: the next ticks on the same tip start nothing
  assert.equal(tickDeploy(p, s, { tip: B, metaCmd: 'norn.mjs', spawnFn: spawns(calls) }), null);
  assert.equal(tickDeploy(p, s, { tip: B, metaCmd: 'norn.mjs', spawnFn: spawns(calls) }), null);
  assert.equal(calls.length, 1, 'the command ran once');
  const ds = readDeploys(s).filter(d => d.commit === B);
  assert.equal(ds.length, 1);
  assert.deepEqual([ds[0].commit, ds[0].result, ds[0].by, ds[0].code], [B, 'ok', 'landing', 0]);
  assert.match(fs.readFileSync(ds[0].log, 'utf8'), new RegExp(`shipping ${B}`), 'the log holds the command output');
  assert.equal(loadMail(s) && Object.values(loadMail(s)).length, 0, 'an ok deploy mails no one');
  // when = order: a landing never deploys
  const o = mkTmp('meta-deploy-'), po = projectOf(o, { cmd: node(''), when: 'order' }), oc = [];
  for (const tip of [A, B]) assert.equal(tickDeploy(po, o, { tip, metaCmd: 'norn.mjs', spawnFn: spawns(oc) }), null);
  assert.equal(oc.length, 0);
});

test('a failed deploy is recorded and mailed to the controller, never retried by itself', async () => {
  const s = mkTmp('meta-deploy-'), p = projectOf(s, { cmd: node('console.error("ssh: refused"); process.exit(3)'), when: 'landing' }), calls = [];
  tickDeploy(p, s, { tip: A, metaCmd: 'norn.mjs', spawnFn: spawns(calls) });
  tickDeploy(p, s, { tip: B, metaCmd: 'norn.mjs', spawnFn: spawns(calls) });
  const r = await runDeploy(p, s, idOf(calls[0]));
  assert.deepEqual([r.result, r.code], ['failed', 3]);
  const d = readDeploys(s).find(x => x.commit === B);
  assert.deepEqual([d.result, d.code], ['failed', 3]);
  assert.match(fs.readFileSync(d.log, 'utf8'), /ssh: refused/);
  const mail = Object.values(loadMail(s));
  assert.equal(mail.length, 1);
  assert.match(mail[0].data.to, /^role:controller/);
  assert.match(mail[0].data.subject, /deploy failed.*bbbbbbb/);
  assert.match(mail[0].data.body, /exit 3/); assert.match(mail[0].data.body, new RegExp(d.log.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  for (let i = 0; i < 3; i++) assert.equal(tickDeploy(p, s, { tip: B, metaCmd: 'norn.mjs', spawnFn: spawns(calls) }), null, 'a failed commit is not deployed again by the tick');
  assert.equal(calls.length, 1);
  assert.equal(Object.values(loadMail(s)).length, 1, 'mailed once');
  // the time limit: the command is stopped and the deploy recorded as timed out (mailed as a failure)
  const t = mkTmp('meta-deploy-'), pt = projectOf(t, { cmd: node('setTimeout(() => {}, 60000)'), when: 'order', timeout_min: 0.01 });
  const q = startDeploy(pt, t, { commit: A, by: 'order', metaCmd: 'norn.mjs', spawnFn: spawns([]) });
  const rt = await runDeploy(pt, t, q.id);
  assert.equal(rt.result, 'timeout');
  assert.equal(readDeploys(t)[0].result, 'timeout');
  assert.match(Object.values(loadMail(t))[0].data.subject, /deploy failed/);
});

test('`norn deploy --run` from the chat shows a card', async () => {
  assert.equal(tierOf('norn_cli', { args: ['deploy', '--run'] }), 2);
  assert.equal(tierOf('norn_cli', { args: ['deploy'] }), 0);
  assert.equal(tierOf('norn_cli', { args: ['deploy', 'status'] }), 0);
  assert.throws(() => tierOf('norn_cli', { args: ['deploy', '--exec', 'x'] }), /not on the chat's list/, 'the started deploy is Norn\'s own');
  const s = mkTmp('meta-deploy-'), calls = [];
  const ctx = context({ state: s, project: null, profile: 'chat', client: 'chat', env: {}, cli: argv => { calls.push(argv); return 0; }, approvalMs: 80, pollMs: 10, notifyFn: () => {} });
  const r = (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'norn_cli', arguments: { args: ['deploy', '--run'] } } }, ctx)).result;
  assert.ok(r.isError, 'no tap: denied');
  assert.equal(calls.length, 0, 'nothing deployed without the tap');
  const card = (await drain(s)).find(e => e.kind === 'approval');
  assert.ok(card, 'a card was shown');
  assert.match(card.title, /norn deploy/);
});

test('a project with no deploy key deploys nothing and the strip says nothing', async () => {
  const s = mkTmp('meta-deploy-'), p = projectOf(s, null), calls = [];
  for (const tip of [A, B]) assert.equal(tickDeploy(p, s, { tip, metaCmd: 'norn.mjs', spawnFn: spawns(calls) }), null);
  assert.equal(calls.length, 0);
  assert.equal(readDeploys(s).length, 0, 'nothing recorded');
  await assert.rejects(runDeploy(p, s, 'x'), /no deploy step/);
  assert.equal(await deployFactA(p, s), null);
  // the strip: the fact only on a project with the step
  const now = Date.parse('2026-12-07T12:00:00Z'), h = headcount({ now, staleMs: 60e3, budget: {}, projects: [
    { name: 'shipped', runs: [], deploy: { commit: B, result: 'ok', at: '2026-12-07T09:55:00Z' } },
    { name: 'broken', runs: [], deploy: { commit: A, result: 'failed', at: '2026-12-07T11:00:00Z' } },
    { name: 'plain', runs: [], deploy: null }] });
  assert.equal('deploy' in h.norn.projects.find(r => r.project === 'plain'), false);
  const order = ['broken', 'plain', 'shipped'];
  assert.match(workersBox(h, { project: 'shipped', order, now }), /deployed bbbbbbb 2h05/);
  assert.match(workersBox(h, { project: 'broken', order, now }), /deploy failed/);
  assert.doesNotMatch(workersBox(h, { project: 'plain', order, now }), /deploy/);
  // the fact from the records: the newest finished deploy of a project with the step
  const d = mkTmp('meta-deploy-'), pd = projectOf(d, { cmd: node(''), when: 'order' });
  assert.equal(await deployFactA(pd, d), null, 'no deploy yet: nothing to say');
  const q = startDeploy(pd, d, { commit: B, by: 'order', metaCmd: 'norn.mjs', spawnFn: spawns([]) });
  await runDeploy(pd, d, q.id);
  const fact = await deployFactA(pd, d);
  assert.deepEqual([fact.commit, fact.result], [B, 'ok']);
});

test('project.json validates the deploy key: cmd and when required, no default command', () => {
  const base = { schema: 1, name: 'p', title: 'P', root: '.' }, ok = deploy => checkProject({ ...base, deploy }).deploy;
  assert.deepEqual(ok({ cmd: 'x', when: 'landing' }), { cmd: 'x', when: 'landing' });
  assert.deepEqual(ok({ cmd: ['a', 'b'], when: 'order', timeout_min: 5 }).cmd, ['a', 'b']);
  assert.throws(() => ok({ when: 'landing' }), /deploy\.cmd is required/);
  assert.throws(() => ok({ cmd: 'x', when: 'push' }), /deploy\.when must be one of/);
  assert.throws(() => ok({ cmd: 'x', when: 'order', dir: 'y' }), /deploy\.dir is not allowed/);
});

test('/api/strip: the headcount row carries the deploy fact for a project with the step, no key for one without', async () => {
  const f = await fixture({ project: { deploy: { cmd: 'x', when: 'order' } } });
  try {
    const at = '2026-12-07T09:55:00Z', line = e => JSON.stringify(e) + '\n';
    fs.writeFileSync(deployFile(f.pa.state), line({ ts: at, ev: 'queue', id: 'D1', commit: B, by: 'order' }) + line({ ts: at, ev: 'end', id: 'D1', result: 'ok', code: 0 }));
    const rows = (await f.get('/api/strip?project=kestrel')).data.headcount.norn.projects, row = n => rows.find(r => r.project === n);
    assert.deepEqual(row('kestrel').deploy, { commit: B, result: 'ok', at });
    assert.equal('deploy' in row('other'), false, 'no step: the strip says nothing');
  } finally { await f.done(); }
});
