// META-PROFILE-BUG R1 (owner DIR-60): a profile saved from Settings is recorded (the "caps profile" decision), shown at the top of
// Settings (the caps row a Lanes setup gap until one is on record), and Save writes only the keys the owner changed; Review lists each change in plain words and flags one that
// names a recorded ruling or picks a retired executor. Temp dirs only (dash fixture), no real claude / codex.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fixture, budget0, projectFile } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { loadProject } from '../engine/lib/config.mjs';
import { adoptStart, adoptDecide, adoptApply } from '../engine/lib/adopt.mjs';
import { renderTab, loadTab, stripCards } from '../engine/dash/ui.mjs';
import { record } from '../engine/lib/records.mjs';
import { getProfile, profileBudget, profileChanges, profileSays } from '../engine/lib/profiles.mjs';
import { profileNote } from '../engine/dash/pages/settings.mjs';

// Codex is installed (machine.codex.exe), Codex is open (max_codex 2) and codex-astra is retired (max_astra 0): the norn machine
const RETIRED = { ...budget0, max_codex: 2, max_sol: 2, max_astra: 0 };
const fx = async (budget = RETIRED) => {
  const f = await fixture({ dash: { machine: { home: 'unused', codex: { exe: 'codex.cmd' } } } });
  fs.writeFileSync(f.budgetFile, JSON.stringify(budget, null, 2) + '\n');
  return f;
};
const heavy = (g, cost = 'balanced') => g.profiles.find(p => p.name === 'heavy').changes[cost];
const getUi = f => async r => (await f.get(r)).data;

test('a profile saved from Settings is recorded as the caps profile decision; the Lanes caps row goes away', async () => {
  const f = await fx({ ...RETIRED, ...profileBudget(getProfile('try-it')) });   // the starter caps norn setup writes: nobody chose them yet
  try {
    const before = (await f.get('/api/strip?project=kestrel')).data;
    assert.equal(before.setup.caps_chosen, false);
    const html0 = stripCards('lanes', before);
    assert.match(html0, /Nobody chose them/);
    assert.doesNotMatch(html0, /scheduler stays off/i, 'the scheduler is not held off by the caps row');
    const g = (await f.get('/api/settings?project=kestrel')).data;
    const r = await f.post('/api/settings', { project: 'kestrel', version: g.version, changes: heavy(g), profile: { name: 'heavy', cost: 'balanced' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const recs = (await f.get('/api/records?project=kestrel&kind=decision')).data;
    const row = recs.decisions.find(x => /caps profile$/.test(x.title)), d = row && (await f.get(`/api/record?project=kestrel&id=${row.id}`)).data.record;   // the row's title; the drawer's GET has the data
    assert.ok(d, 'a caps profile decision');
    assert.equal(d.by, 'dashboard'); assert.equal(d.data.profile, 'heavy'); assert.equal(d.data.cost, 'balanced');
    assert.match(d.data.choice, /Heavy \(overnight\)/);
    const after = (await f.get('/api/strip?project=kestrel')).data;
    assert.equal(after.setup.caps_chosen, true);
    const html = stripCards('lanes', after);
    assert.doesNotMatch(html, /Nobody chose them/);
  } finally { await f.done(); }
});

test('the current profile shows at the top of Settings: saved / + own changes / no profile', async () => {
  const f = await fx();
  try {
    const se = async () => renderTab('settings', await loadTab('settings', 'kestrel', getUi(f)), { now: Date.now(), project: 'kestrel' });
    const line = (h, id) => (h.match(new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</(p|div)>`)) || [])[1] ?? '';
    assert.match(line(await se(), 'set-profile-now'), /your own settings \(no profile\)/);
    let g = (await f.get('/api/settings?project=kestrel')).data;
    assert.equal((await f.post('/api/settings', { project: 'kestrel', version: g.version, changes: heavy(g), profile: { name: 'heavy', cost: 'balanced' } })).status, 200);
    assert.match(line(await se(), 'set-profile-now'), /Heavy \(overnight\), saved /);
    g = (await f.get('/api/settings?project=kestrel')).data;   // one of the profile's keys changed by hand afterwards
    assert.equal((await f.post('/api/settings', { project: 'kestrel', version: g.version, changes: { max_claude_workers: 1 } })).status, 200);
    assert.match(line(await se(), 'set-profile-now'), /Heavy \(overnight\) \+ 1 of your own changes/);
    // a save from before a setting went: its decision still holds the key among the profile's values and the owner's own - no change of his to count
    const saved = own => record(f.pa.state, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'settings', question: 'caps profile', choice: 'Heavy (overnight) (balanced)', why: 'saved from Settings', profile: 'heavy', cost: 'balanced',
      values: { max_claude_workers: 1, desired_burn_pct_per_h: 0.5, 'policy.fallbacks.codex_down': 'implementer' }, own } });
    saved(['policy.speed_mode.B']);
    assert.match(line(await se(), 'set-profile-now'), /Heavy \(overnight\), saved /);
    // the rows a project adds are settings too: a typed executor's cap, a project's share, an agent's allowed classes
    saved(['policy.speed_mode.B', 'max_grok', 'project_workers.kestrel.reserve_claude_workers', 'policy.allowed_classes.kestrel-planner']);
    assert.match(line(await se(), 'set-profile-now'), /Heavy \(overnight\) \+ 3 of your own changes/);
  } finally { await f.done(); }
});

test('a profile never re-enables a retired executor (cap 0 while Codex is open) and routes to the Codex the machine has', async () => {
  const f = await fx();
  try {
    const ch = heavy((await f.get('/api/settings?project=kestrel')).data, 'quality');
    assert.equal(ch.max_astra, 0, 'codex-astra stays retired');
    assert.equal(ch.max_sol, 5); assert.equal(ch.max_codex, 5);
    for (const [k, v] of Object.entries(ch)) if (/^policy\.(executors\.[a-z_]+\.executor|fallbacks\.)/.test(k)) assert.notEqual(v, 'codex-astra', k);
    assert.equal(ch['policy.executors.review.executor'], 'codex-sol', 'codex-sol is installed and open: the profile keeps it');
  } finally { await f.done(); }
  const off = await fx({ ...budget0, max_codex: 0, max_sol: 0, max_astra: 0 });   // Codex not on yet (the starter caps): a profile turns it on
  try { assert.equal(heavy((await off.get('/api/settings?project=kestrel')).data).max_astra, 5); } finally { await off.done(); }
});

// "One Claude worker on Sonnet" where the worker minimum fills in Opus, "up to five Codex runs" on a PC without Codex, "check-ins every 15 min" that no profile sets
test('the profile bar says what Fill in puts into the form on this PC, at the cost level picked, and that the scheduled tick stays', async () => {
  const says = async budget => { const f = await fx(budget); try {
    const html = renderTab('settings', await loadTab('settings', 'kestrel', getUi(f)), { now: Date.now(), project: 'kestrel' }), un = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    const all = un(html.match(/data-set-profile data-says="([^"]*)"/)?.[1] ?? '{}'), pick = (name, cost) => profileNote(q => (q === '[data-set-cost]' ? { value: cost } : { value: name, dataset: { says: all } }));
    return { shown: un(html.match(/id="set-profile-note">([^<]*)</)[1]), pick };
  } finally { await f.done(); } };
  const tick = ' The scheduled tick stays as it is.';
  const here = await says({ ...budget0, max_codex: 0, max_sol: 0, max_astra: 0, worker_min_model: 'claude-opus-5-5', billing: 'api' });
  assert.equal(here.shown, `At most 1 Claude worker on Opus 5.5, no Codex runs, check-ins on Sonnet 5.5, weekly stop at 50 % (no effect with API billing).${tick}`, 'the default, before a pick');
  assert.equal(here.pick('heavy', 'cheap'), `At most 3 Claude workers on Opus 5.5, at most 5 Codex runs, check-ins on Sonnet 5.5, weekly stop at 95 % (no effect with API billing).${tick}`);
  const plan = await says(RETIRED);
  assert.equal(plan.pick('solo', 'balanced'), `At most 2 Claude workers on Sonnet 5.5 (Opus 5.5 for critical-path implementation and planning), at most 1 Codex run, check-ins on Sonnet 5.5, weekly stop at 80 %.${tick}`);
  assert.equal(plan.pick('solo', 'quality'), `At most 2 Claude workers on Opus 5.5, at most 1 Codex run, check-ins on Opus 5.5, weekly stop at 80 %.${tick}`);
  const none = profileSays(profileChanges(getProfile('heavy'), { found: ['claude'] }));
  assert.equal(none, 'At most 3 Claude workers on Opus 5.5 (Sonnet 5.5 for review, diagnosis, images, and docs), no Codex runs, check-ins on Opus 5.5, weekly stop at 95 %.', 'a PC without Codex: the classes of its runs go to Claude');
});

test('Save writes only the keys the owner changed: no defaults, no unchanged value written over the project', async () => {
  const f = await fx();
  try {
    const pol0 = JSON.parse(fs.readFileSync(f.pa.file, 'utf8')).policy;
    let g = (await f.get('/api/settings?project=kestrel')).data;
    const r = await f.post('/api/settings', { project: 'kestrel', version: g.version, changes: { 'policy.checkin.debounce_min': 20, 'policy.pr.auto_merge': true } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(JSON.parse(fs.readFileSync(f.pa.file, 'utf8')).policy, { ...pol0, checkin: { debounce_min: 20 } });
    g = (await f.get('/api/settings?project=kestrel')).data;
    const ch = heavy(g, 'quality');
    assert.equal((await f.post('/api/settings', { project: 'kestrel', version: g.version, changes: ch, profile: { name: 'heavy', cost: 'quality' } })).status, 200);
    const pol = JSON.parse(fs.readFileSync(f.pa.file, 'utf8')).policy;
    for (const k of ['guard', 'pr', 'voice', 'slop', 'delegate', 'mail', 'instructions', 'launch', 'context', 'iteration'])
      assert.equal(pol[k], undefined, `policy.${k}: a default is never written out`);
    // what is written = the profile's keys whose value differs from the one in force (here efforts: balanced routes as the defaults do), nothing else
    const flat = (o, at = 'policy', r = {}) => { for (const [k, v] of Object.entries(o)) v && typeof v === 'object' && !Array.isArray(v) ? flat(v, `${at}.${k}`, r) : (r[`${at}.${k}`] = v); return r; };
    const inForce = Object.fromEntries(g.settings.map(s => [s.key, s.value])), wrote = flat(pol);
    delete wrote['policy.checkin.debounce_min'];
    assert.ok(Object.keys(wrote).length > 0, 'the profile changed something');
    for (const [k, v] of Object.entries(wrote)) { assert.equal(v, ch[k], k); assert.notDeepEqual(v, inForce[k], `${k} was already ${v}`); }
  } finally { await f.done(); }
});

test('Review changes lists each change in plain words and flags a recorded ruling on the key and a retired executor', async () => {
  const f = await fx();
  try {
    record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'keep max_codex at 2 while the Codex plan is small', via: 'chat' } });
    const dir = Object.values(JSON.parse(JSON.stringify((await f.get('/api/records?project=kestrel&kind=directive')).data.directives))).find(x => /max_codex/.test(x.title));
    const g = (await f.get('/api/settings?project=kestrel')).data;
    const r = await f.post('/api/settings/review', { project: 'kestrel', version: g.version,
      changes: { max_codex: 4, max_astra: 1, 'policy.fallbacks.fable_unavailable': 'codex-astra', max_claude_workers: 1 } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const by = Object.fromEntries(r.data.lines.map(l => [l.key, l]));
    assert.equal(by.max_codex.text, 'Max Codex total: 2 -> 4');
    assert.ok(by.max_codex.flags.some(x => x.includes(dir.id)), JSON.stringify(by.max_codex.flags));
    assert.ok(by.max_astra.flags.some(x => /retired/.test(x) && /codex-astra/.test(x)), JSON.stringify(by.max_astra.flags));
    assert.ok(by['policy.fallbacks.fable_unavailable'].flags.some(x => /retired/.test(x)));
    assert.deepEqual(by.max_claude_workers.flags, []);
    // the check-in floor (Sonnet 5.5 at medium since Q-a-111): a check-in setting below it is flagged (a warning, not a refusal), one at
    // or above it is not. Sonnet 5.5 is the floor itself and the lowest model Settings offers, so only the low effort is flagged here
    const ck = await f.post('/api/settings/review', { project: 'kestrel', version: g.version, changes: { checkin_model: 'claude-sonnet-5-5', checkin_effort: 'low' } });
    assert.equal(ck.status, 200, JSON.stringify(ck.data));
    const cb = Object.fromEntries(ck.data.lines.map(l => [l.key, l]));
    assert.ok(cb.checkin_effort.flags.some(x => /below the check-in floor \(claude-sonnet-5-5, effort medium\)/.test(x)), JSON.stringify(cb.checkin_effort));
    assert.deepEqual(cb.checkin_model.flags, [], JSON.stringify(cb.checkin_model));
    const ok = await f.post('/api/settings/review', { project: 'kestrel', version: g.version, changes: { checkin_model: 'claude-sonnet-5-5', checkin_effort: 'high' } });
    assert.deepEqual(ok.data.lines.map(l => l.key).sort(), ['checkin_effort', 'checkin_model']);
    for (const l of ok.data.lines) assert.deepEqual(l.flags, [], JSON.stringify(l));
    assert.equal(fs.readFileSync(f.budgetFile, 'utf8'), JSON.stringify(RETIRED, null, 2) + '\n', 'review writes nothing');
  } finally { await f.done(); }
});

// L-04: adopt applies a picked profile through the same function as setup - the machine's Codex caps survive, a corrupt budget.json is refused
test('adopt applies a profile as setup does: Codex present keeps its caps; an unreadable budget.json is refused, never overwritten', async () => {
  const meta = mkTmp('meta-adpp-'), p = loadProject(projectFile(meta, 'demo'), { home: meta, meta });
  const git = (...a) => assert.equal(spawnSync('git', ['-C', p.root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', ...a], { windowsHide: true }).status, 0, a.join(' '));
  fs.writeFileSync(path.join(p.root, 'README.md'), '# demo\n'); git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'init');
  fs.mkdirSync(path.join(meta, 'local'), { recursive: true });
  fs.writeFileSync(path.join(meta, 'local', 'machine.json'), JSON.stringify({ schema: 1, home: meta, codex: { exe: 'codex.cmd' } }));
  const bf = path.join(meta, 'local', 'budget.json');
  adoptStart(p.state, { project: p, by: 'owner' });
  adoptDecide(p.state, { part: 'profile', verdict: 'approve', pick: 'heavy', by: 'owner' });
  fs.writeFileSync(bf, '{"max_codex": 0,');
  await assert.rejects(adoptApply(p.state, { project: p, by: 'owner', metaRoot: meta }), /budget\.json/);
  assert.equal(fs.readFileSync(bf, 'utf8'), '{"max_codex": 0,', 'a corrupt budget is left for the owner, not replaced');
  fs.writeFileSync(bf, '{}');
  await adoptApply(p.state, { project: p, by: 'owner', metaRoot: meta });
  const b = JSON.parse(fs.readFileSync(bf, 'utf8'));
  for (const k of ['max_codex', 'max_sol', 'max_astra']) assert.ok(b[k] > 0, `${k} = ${b[k]}: the machine has Codex`);
});
