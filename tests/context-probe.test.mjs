// context-breakdown S4 (PLAN 4.1): `norn context probe` - the 20 calibration launches as a command. A fake Claude Code CLI (written
// here: its turn 1 is a sum of made-up costs of the switches it is given) stands in for the real one; the command prints the table,
// writes <state home>/context-probe.json with the CLI version, and skips nothing that has a target in the made-up config dir.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { main } from '../engine/bin/norn.mjs';
import { LAUNCH_PROBES, probeFile } from '../engine/lib/standing.mjs';

after(cleanTmp);

// the fake CLI: lean 21,000; the user setup +14,000; each extra deny -100; no skills -3,000; a plugin dir +3,000; a user plugin off -1,000
// (an @synced one: no effect); a bundled or user skill off -50 (a plugin's: no effect); an exclude -40; no bundled skills -2,500; no CLAUDE.md -1,700
const FAKE = `#!/usr/bin/env node
import fs from 'node:fs';
const a = process.argv.slice(2), has = f => a.includes(f), val = f => a[a.indexOf(f) + 1], user = !has('--setting-sources');
const s = has('--settings') ? JSON.parse(val('--settings')) : {};
let t = user ? 35000 : 21000;
if (has('--disallowedTools')) t -= 100 * (val('--disallowedTools').split(',').length - 4);
if (has('--disable-slash-commands')) t -= 3000;
if (has('--plugin-dir')) t += 3000;
t -= 1000 * Object.entries(s.enabledPlugins || {}).filter(([k, v]) => v === false && !k.endsWith('@synced')).length;
t -= 50 * Object.keys(s.skillOverrides || {}).filter(n => !n.includes(':')).length;
t -= 40 * (s.claudeMdExcludes || []).length;
if (s.disableBundledSkills) t -= 2500;
if (!fs.existsSync('CLAUDE.md')) t -= 1700;
const say = o => process.stdout.write(JSON.stringify(o) + '\\n');
say({ type: 'system', subtype: 'init', claude_code_version: '9.9.9', tools: ['Bash', 'Read', 'PowerShell'], mcp_servers: [],
  skills: user ? ['dataviz', 'claude-api', 'kestrel-local', 'otter:brainstorm'] : ['dataviz', 'claude-api'], agents: ['Explore', 'Plan', 'general-purpose', 'otter:rev'],
  plugins: user ? [{ name: 'otter' }, { name: 'cfs-org' }] : [] });
say({ type: 'assistant', message: { usage: { input_tokens: 2, cache_creation_input_tokens: t - 2, cache_read_input_tokens: 0 } } });
say({ type: 'result', subtype: 'success', total_cost_usd: 0.0015 });
`;
function fakeCli(dir) {
  const js = path.join(dir, 'fake-claude.mjs');
  fs.writeFileSync(js, FAKE);
  if (process.platform !== 'win32') { fs.chmodSync(js, 0o755); return js; }
  const cmd = path.join(dir, 'claude.cmd');   // an npm-style shim: resolveShim runs the script with node
  fs.writeFileSync(cmd, '@"%~dp0\\fake-claude.mjs" %*\r\n');
  return cmd;
}

test('norn context probe: the 20 probes on the fake CLI print a table and record each delta and the CLI version in the state home', () => {
  const root = mkTmp('meta-ctx-probe-'), fw = s => s.replace(/\\/g, '/'), cfg = path.join(root, '.claude'), cwd = path.join(root, 'repo'), state = path.join(root, 'state', 'p');
  const otter = path.join(cfg, 'plugins', 'cache', 'marsh', 'otter', '1.0');
  for (const d of [otter, cwd, state, path.join(root, 'local')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), '# made-up\n');
  fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ enabledPlugins: { 'otter@marsh': true } }));
  fs.writeFileSync(path.join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'otter@marsh': [{ scope: 'user', installPath: otter }] } }));
  const exe = fakeCli(root);
  fs.writeFileSync(path.join(root, 'local', 'machine.json'), JSON.stringify({ schema: 1, home: fw(root), node: fw(process.execPath), claude: { exe: fw(exe), config_dir: fw(cfg), projects_dir: fw(path.join(cfg, 'projects')) },
    codex: null, scheduler: { kind: 'cron', name: 'x', interval_min: 15 }, dash: { port: 8737, bind: '127.0.0.1' }, projects: [] }));
  const lines = [], errs = [];
  const code = main(['context', 'probe', '--state', state, '--cwd', cwd], { ...process.env, META_ROOT: root, META_PROJECT: '', META_STATE: '' }, s => lines.push(s), s => errs.push(s));
  assert.equal(code, 0, lines.concat(errs).join('\n'));
  assert.equal(LAUNCH_PROBES.length, 20);
  assert.match(lines[0], /^Claude Code 9\.9\.9 \(haiku\)/);
  const row = id => lines.find(l => l.startsWith(id + ' '))?.split(/\s+/);
  const want = { P0: ['21,000', '-'], P0b: ['21,000', '0'], P1: ['20,900', '-100'], P2: ['20,800', '-200'], P3: ['18,000', '-3,000'], P4: ['35,000', '+14,000'], P5: ['34,000', '-1,000'],
    P6: ['34,000', '0'], P10: ['20,700', '-300'], P14: ['24,000', '+3,000'], P15: ['20,960', '-40'], P15c: ['20,920', '-80'], P16: ['19,300', '-1,700'], P17: ['20,900', '-100'],
    P18: ['18,500', '-2,500'], P19: ['34,950', '-50'], P20: ['35,000', '0'] };
  for (const [id, [t1, d]] of Object.entries(want)) assert.deepEqual(row(id)?.slice(1, 3), [t1, d], `${id}: ${lines.find(l => l.startsWith(id + ' '))}`);
  assert.equal(lines.filter(l => /^P\d/.test(l)).length, 20, 'one line per probe');
  assert.ok(!lines.some(l => /skipped/.test(l)), 'every probe has a target here');
  const rec = JSON.parse(fs.readFileSync(probeFile(path.dirname(state)), 'utf8'));
  assert.equal(rec.version, '9.9.9'); assert.equal(rec.model, 'haiku'); assert.equal(rec.rows.length, 20);
  assert.deepEqual(rec.rows.find(r => r.id === 'P4'), { id: 'P4', what: rec.rows.find(r => r.id === 'P4').what, base: 'P0', flags: '--strict-mcp-config', turn1: 35000, delta: 14000, exit: 0,
    counts: { tools: 3, skills: 4, agents: 4, plugins: 2, mcp: 0 }, cost_usd: 0.0015 });
  assert.ok(rec.rows.find(r => r.id === 'P14').flags.endsWith(` --plugin-dir ${fw(otter)}`));
  // no user plugin in the config dir: the plugin probes are skipped, never guessed
  fs.writeFileSync(path.join(cfg, 'settings.json'), '{}');
  const l2 = [];
  assert.equal(main(['context', 'probe', '--state', state, '--cwd', cwd], { ...process.env, META_ROOT: root, META_PROJECT: '', META_STATE: '' }, s => l2.push(s), () => {}), 0);
  for (const id of ['P5', 'P6', 'P14']) assert.match(l2.find(l => l.startsWith(id + ' ')), /skipped: no target on this PC/, id);
});
