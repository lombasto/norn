// context-breakdown S6 (PLAN 4.3): ctxsetup.mjs - the role's items + policy + ticks -> the changes, the kept and dropped and why, the
// predicted turn 1 as a range; "Keep what the runs used" never drops an item a run called and proposes nothing under 20 runs.
// Pure: fixtures in memory, no file, no launch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupOf, keepUsed, ticksNow, switchOf, setupLines, setupDecision, withLaunch, MIN_RUNS, SMALL, WEBFETCH_NET } from '../engine/lib/ctxsetup.mjs';

const it = (kind, name, source, tokens, called_in = 0, extra = {}) => ({ kind, name, source, tokens, loaded_in: 400, called_in, calls: called_in, ...extra });
// one role, 400 ended runs: PowerShell called once in 400 runs, Bash in every run
const ITEMS = [
  it('prompt part', 'system prompt', 'harness', 5000, null),
  it('tool', 'tool Bash', 'built-in', 1200, 400),
  it('tool', 'tool PowerShell', 'built-in', 3880, 1),
  it('tool', 'tool Artifact', 'built-in', 2500, 0),
  it('tool', 'Agent', 'built-in', 1500, 6),
  it('deferred tool', 'WebSearch', 'built-in', 40, 0),
  it('deferred tool', 'Monitor', 'built-in', 60, 30),
  it('skill', 'deep-research', 'bundled', 300, 0),
  it('skill', 'anthropic-skills:docx', 'account-synced', 200, 0),
  it('skill', 'cfs-streng:fea', 'cfs-streng@cfs-marketplace', 150, 0),
  it('agent type', 'web-fetch', 'built-in', 900, 0),
  it('agent type', 'Explore', 'built-in', 196, 5),
  it('agent type', 'planner', 'user', 200, 0),
  it('MCP server', 'norn', 'norn', 500, 300),
  it('MCP server', 'claude.ai Gmail', 'connector (claude.ai)', 800, 0),
  it('instruction file', 'C:/w/Documents/Github/CLAUDE.md', 'folder above: C:/w/Documents/Github', 400, null),
  it('hook', 'SessionStart', 'cfs-streng@cfs-marketplace', 100, null),
];
const part = (runs = 400, items = ITEMS) => ({ runs, n: items.length, items, use: { runs, cells: [{ profile: 'full', runs, rate_1k_week: 0.5 }] } });
const CELLS = [{ profile: 'full', runs: 400, fresh: 400, median_turn1: 40000, newest: true }];
const POL = { launch: { roles: { worker: 'full' }, memory: { worker: 'off' } }, lanes: {} };

test('Keep what the runs used: nothing a run called is dropped (PowerShell: 1 call in 400 runs), lean when it keeps every called item', () => {
  const k = keepUsed({ part: part(), policy: POL, role: 'worker' });
  assert.equal(k.profile, 'lean', k.why); assert.equal(k.runs, 400);
  for (const x of ITEMS.filter(x => x.called_in > 0)) assert.ok(!k.drop.includes(`${x.kind}:${x.name}`), `${x.name} was called: never dropped`);
  assert.ok(!k.drop.includes('tool:tool PowerShell'));
  assert.ok(k.drop.includes('skill:deep-research') && k.drop.includes('agent type:web-fetch'), 'an uncalled item with a switch goes');
  assert.ok(!k.drop.includes('deferred tool:WebSearch'), `under ${SMALL} tokens it stays`);
  assert.ok(k.drop.includes('instruction file:C:/w/Documents/Github/CLAUDE.md'), "another project's instruction file is excluded");
  assert.ok(k.drop.includes('plugin:cfs-streng@cfs-marketplace') && k.drop.includes('agent type:planner'), 'lean loads an uncalled plugin or user agent by name only: it stays out');
  const r = setupOf({ part: part(), cells: CELLS, policy: POL, role: 'worker', ticks: k });
  for (const x of r.rows.filter(x => x.called_in > 0)) assert.equal(x.tick, 'kept', `${x.name} kept in the review`);
  assert.equal(r.rows.find(x => x.name === 'tool PowerShell').called_in, 1);
  const L = r.next.launch;
  assert.equal(L.roles.worker, 'lean'); assert.deepEqual(L.memory, { worker: 'off' }, 'the keys it does not change stay');
  assert.deepEqual(L.items.worker, { agent_types_off: ['web-fetch'], skills_off: ['deep-research'] }, 'only the switches a line of policy needs (lean drops the user setup itself)');
  // Claude Code loads the AGENTS.md beside an excluded CLAUDE.md in its place: one exclude writes both names of that folder
  const MD = 'C:/w/Documents/Github/CLAUDE.md', AG = 'C:/w/Documents/Github/AGENTS.md', EXL = 'policy.launch.claude_md_excludes';
  assert.deepEqual(L.claude_md_excludes, [MD, AG]);
  const exLine = r.lines.find(l => l.key === EXL); assert.ok(exLine && exLine.text.includes(MD) && exLine.text.includes(AG), `the change names both: ${exLine?.text}`);
  assert.deepEqual(r.next.lanes, {}, 'the rest of the policy is untouched');
  // the saved policy, reviewed with the file kept: both go again
  const kept = setupOf({ part: part(), cells: CELLS, policy: r.next, role: 'worker', ticks: { ...k, drop: k.drop.filter(d => d !== `instruction file:${MD}`) } });
  assert.equal(kept.next.launch.claude_md_excludes, undefined, 'ticked back on: neither name stays excluded');
  assert.ok(kept.lines.find(l => l.key === EXL)?.text.includes(AG), 'the change names the sibling it removes');
  // a policy that holds both already: the file counts as off, and keeping it dropped is no change, no line
  const both = { ...POL, launch: { ...POL.launch, claude_md_excludes: [AG, MD] } };
  assert.ok(ticksNow({ items: ITEMS, policy: both, role: 'worker' }).drop.includes(`instruction file:${MD}`));
  const again = setupOf({ part: part(), cells: CELLS, policy: both, role: 'worker', ticks: k });
  assert.deepEqual(again.next.launch.claude_md_excludes, [AG, MD], 'the list keeps its order'); assert.ok(!again.lines.some(l => l.key === EXL), 'no line for the excludes');
});

test('Keep what the runs used: a called item lean would drop keeps the role on full, named; the drops are switched one by one', () => {
  const items = ITEMS.map(x => (x.name === 'claude.ai Gmail' ? { ...x, called_in: 2, calls: 3 } : x));
  const k = keepUsed({ part: part(400, items), policy: POL, role: 'worker' });
  assert.equal(k.profile, 'full'); assert.match(k.why, /claude\.ai Gmail \(2 of 400 runs\)/);
  assert.ok(k.drop.includes('skill:anthropic-skills:docx') && k.drop.includes('plugin:cfs-streng@cfs-marketplace') && k.drop.includes('agent type:planner'));
  const r = setupOf({ part: part(400, items), cells: CELLS, policy: POL, role: 'worker', ticks: k });
  assert.deepEqual(r.next.launch.items.worker, { agent_types_off: ['planner', 'web-fetch'], plugins: [], skills_off: ['anthropic-skills:docx', 'deep-research'], tools_off: ['Artifact'] });
  assert.equal(r.rows.find(x => x.name === 'cfs-streng:fea').by, 'plugin cfs-streng@cfs-marketplace'); assert.equal(r.rows.find(x => x.name === 'cfs-streng:fea').tick, 'dropped', 'it goes with its plugin');
  assert.ok(r.no_switch.some(x => x.name === 'claude.ai Gmail' && /MCP server/.test(x.why)), 'an item without a switch is listed with the reason');
  assert.ok(r.predict.wide, 'a skill dropped under the user setup: the range covers a saving of 0');
});

test(`under ${MIN_RUNS} runs "Keep what the runs used" proposes nothing and says how many are measured`, () => {
  const k = keepUsed({ part: part(19), policy: POL, role: 'worker' });
  assert.equal(k.drop, undefined); assert.equal(k.profile, undefined); assert.match(k.none, /^19 of 20 runs/);
  assert.match(keepUsed({ part: null, policy: POL, role: 'worker' }).none, /^0 of 20/);
});

test('the prediction: the median less what goes, +-10 %, WebFetch counted back; a skill over its budget may save 0', () => {
  // full -> full, PowerShell (3,880) and web-fetch (900) off: WebFetch comes back (900 - 629 net)
  const t = { profile: 'full', drop: ['tool:tool PowerShell', 'agent type:web-fetch'] }, r = setupOf({ part: part(), cells: CELLS, policy: POL, role: 'worker', ticks: t });
  const back = 900 - WEBFETCH_NET, all = 3880 + 900;
  assert.deepEqual([r.predict.median, r.predict.mid, r.predict.back, r.predict.saved], [40000, 40000 - all + back, back, all - back]);
  assert.deepEqual([r.predict.lo, r.predict.hi], [Math.round(40000 - 1.1 * all + back), Math.round(40000 - 0.9 * all + back)]);
  assert.equal(r.predict.wide, false); assert.equal(r.usd_week, Math.round(((all - back) / 1000) * 0.5 * 100) / 100);
  // a skill dropped under full: the top of the range is as if it saved 0
  const s = setupOf({ part: part(), cells: CELLS, policy: POL, role: 'worker', ticks: { profile: 'full', drop: ['skill:deep-research'] } });
  assert.equal(s.predict.wide, true); assert.equal(s.predict.hi, 40000); assert.equal(s.predict.lo, Math.round(40000 - 1.1 * 300));
  // the whole Agent tool: its agent types go with it, WebFetch comes back
  const a = setupOf({ part: part(), cells: CELLS, policy: POL, role: 'worker', ticks: { profile: 'full', drop: ['tool:Agent'] } });
  assert.equal(a.rows.find(x => x.name === 'Explore').by, 'the Agent tool'); assert.equal(a.predict.back, back);
  assert.equal(a.predict.mid, 40000 - (1500 + 900 + 196 + 200) + back); assert.deepEqual(a.next.launch.items.worker, { tools_off: ['Agent'] });
  // lean -> full: what full adds is not in lean's runs, so no prediction unless full is measured
  const lean = { launch: { roles: { worker: 'lean' } } }, lc = [{ profile: 'lean', median_turn1: 20000, newest: true }];
  assert.equal(setupOf({ part: part(), cells: lc, policy: lean, role: 'worker', ticks: { profile: 'full', drop: [] } }).predict, null);
  // full -> lean: the profile's options give lean's turn 1 from full's median less the user setup
  const o = setupOf({ part: part(), cells: CELLS, policy: POL, role: 'worker' }).profile.options;
  assert.deepEqual(o.map(x => x.name), ['full', 'lean']); assert.equal(o[0].turn1, 40000); assert.ok(o[1].turn1 < 40000 && !o[1].measured);
  // (the cases above: ITEMS carry no cells, so nothing is known per cell and every row that goes counts in full)
  // lean, 40 ended runs: Alpha loaded in 38 (the median run holds it), Beta in 1 (it does not); both go, only Alpha moves the median
  const li = [it('prompt part', 'system prompt', 'harness', 5000, null), it('tool', 'tool Alpha', 'built-in', 700, 0, { cells: { lean: [38, 0, 0] } }), it('tool', 'tool Beta', 'built-in', 1300, 0, { cells: { lean: [1, 0, 0] } })];
  const lp = { runs: 40, n: li.length, items: li, use: { runs: 40, cells: [{ profile: 'lean', runs: 40, rate_1k_week: 0.5 }] } }, lpol = { launch: { roles: { worker: 'lean' } } };
  const lk = keepUsed({ part: lp, policy: lpol, role: 'worker' }), lr = setupOf({ part: lp, cells: lc, policy: lpol, role: 'worker', ticks: lk });
  assert.equal(lr.rows.find(x => x.name === 'tool Alpha').tick, 'dropped'); assert.equal(lr.rows.find(x => x.name === 'tool Beta').tick, 'dropped', 'loaded in 1 run, never called: still dropped');
  assert.deepEqual(lr.next.launch.items.worker.tools_off, ['Alpha', 'Beta'], 'both are written off');
  assert.deepEqual([lr.predict.saved, lr.predict.mid], [700, 20000 - 700], 'Beta was not in the median run: dropping it does not move the turn 1');
});

test('the ticks of the policy now; off-lists keep the names the window did not measure; no change, no line', () => {
  const pol = { launch: { roles: { worker: 'full' }, items: { worker: { tools_off: ['PowerShell', 'Gone'], skills_off: ['deep-research'] } } } };
  const now = ticksNow({ items: ITEMS, policy: pol, role: 'worker' });
  assert.deepEqual(now, { profile: 'full', drop: ['tool:tool PowerShell', 'skill:deep-research'] });
  const same = setupOf({ part: part(), cells: CELLS, policy: pol, role: 'worker' });
  assert.equal(same.changed, false); assert.deepEqual(same.lines, []); assert.deepEqual(same.next, pol);
  const back = setupOf({ part: part(), cells: CELLS, policy: pol, role: 'worker', ticks: { profile: 'full', drop: ['skill:deep-research'] } });
  assert.deepEqual(back.next.launch.items.worker, { tools_off: ['Gone'], skills_off: ['deep-research'] }, 'PowerShell back, Gone (not measured) kept');
  assert.deepEqual(back.lines.map(l => l.text), ['workers: tools off: PowerShell, Gone -> Gone (- PowerShell)']);
  assert.equal(back.predict.mid, 40000 + 3880, 'an item switched back on comes back into the turn 1');
  // a policy without launch: no change writes no launch key
  assert.deepEqual(setupOf({ part: part(), cells: CELLS, policy: { lanes: {} }, role: 'worker' }).next, { lanes: {} });
});

test('switches by kind: a plugin skill, an MCP server, a hook have none; an organisation plugin only under lean', () => {
  assert.deepEqual(switchOf(it('skill', 'anthropic-skills:pdf', 'account-synced', 1)), { key: 'skills_off', value: 'anthropic-skills:pdf' });
  assert.match(switchOf(it('skill', 'p:x', 'p@m', 1)).why, /plugin p@m/);
  assert.deepEqual(switchOf(it('tool', 'Skill', 'built-in', 1)), { key: 'skills', value: false });
  assert.match(switchOf(it('MCP server', 'norn', 'norn', 1)).why, /Norn's own/);
  assert.match(switchOf(it('hook', 'h', 'user settings', 1)).why, /no switch of its own/);
  assert.match(switchOf({ kind: 'plugin', name: 'cfs-security@synced' }).why, /organisation plugin/);
  assert.deepEqual(switchOf({ kind: 'plugin', name: 'cfs-security@synced' }, { lean: true }), { key: 'plugins', value: 'cfs-security@synced' });
});

test('the command lines and the decision record carry the review\'s numbers; Undo restores policy.launch as it was', () => {
  const r = setupOf({ part: part(), cells: CELLS, policy: POL, role: 'worker', ticks: keepUsed({ part: part(), policy: POL, role: 'worker' }) });
  const lines = setupLines(r).join('\n');
  for (const n of [r.predict.median, r.predict.lo, r.predict.hi, r.predict.saved]) assert.ok(lines.includes(String(n)), `${n} in the command's lines`);
  assert.ok(lines.includes(`$${r.usd_week.toFixed(2)} / week`)); assert.match(lines, /Launch profile of workers: full -> lean/);
  const d = setupDecision(r, { sigBefore: 'aaa', sigAfter: 'bbb' });
  assert.deepEqual(d.data.launch_sig, { before: 'aaa', after: 'bbb' }); assert.equal(d.data.median_before, 40000);
  assert.deepEqual(d.data.from, POL.launch); assert.deepEqual(d.data.to, r.next.launch); assert.deepEqual(d.data.predicted, { lo: r.predict.lo, hi: r.predict.hi, mid: r.predict.mid });
  assert.deepEqual(withLaunch(r.next, d.data.from), POL); assert.deepEqual(withLaunch({ a: 1, launch: {} }, null), { a: 1 });
});
