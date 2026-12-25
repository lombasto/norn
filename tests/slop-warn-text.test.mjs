// slop-warn-text S5 (RM-b-87): `norn slop check` in text mode lists its NEW non-BLOCK findings (a WARN rule's trial read nothing
// in the text and was taken for a miss), at most 20 rows, explained once per rule; old warnings are only a count on the summary line.
// The rule: K26 (a new CLAUDE.md sentence with no register row), a built-in WARN rule that needs no tool and no code. Synthetic repos.
// reads: engine/lib/slop/cli.mjs, engine/lib/slop/host.mjs, engine/lib/slop/rules/K26.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';
import { noToolRules } from './helpers/slop.mjs';

const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const rules = n => `# Rules\n\n- Never use the shared list.\n${Array.from({ length: n }, (_, i) => `- Always name step ${i + 1} in the notes.\n`).join('')}`;
// a repo whose branch adds n rule sentences to CLAUDE.md under one old one (K26: n new warnings, 1 old), checked with --ci on a no-tool project
function check(n, ...flags) {
  const repo = mkTmp('meta-slop-warn-'), root = mkTmp('meta-slop-warn-root-');
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't'); git(repo, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(repo, 'CLAUDE.md'), rules(0)); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'base');
  git(repo, 'checkout', '-q', '-b', 'feat/x'); fs.writeFileSync(path.join(repo, 'CLAUDE.md'), rules(n)); git(repo, 'commit', '-q', '-am', 'x');
  const pf = path.join(noToolRules(root), 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'kestrel', title: 'k', root: repo.replace(/\\/g, '/'), ledger: '${root}/L.md', briefs_dir: '${root}', policy: {} }));
  return spawnSync(process.execPath, [NORN, 'slop', 'check', '--ci', '--diff', 'main..HEAD', ...flags, '--project', pf], { cwd: repo, env: { ...process.env, META_ROOT: root }, encoding: 'utf8', windowsHide: true });
}

test('text: each new WARN finding is a row like a BLOCK row, explained once per rule, before the summary; the old one is only counted; exit 0', () => {
  const r = check(2), o = r.stdout;
  assert.equal(r.status, 0, 'a warning never makes the exit 1\n' + o + r.stderr);
  assert.match(o, /^WARN K26 `CLAUDE\.md:4` .* \[[0-9a-f]+\]$/m); assert.match(o, /^WARN K26 `CLAUDE\.md:5` /m);
  assert.doesNotMatch(o, /`CLAUDE\.md:3`/, 'the old warning (base already had it) is not listed');
  assert.equal(o.match(/^ {4}what: /gm)?.length, 1, 'the rule explained once, not per finding');
  assert.match(o, /^WARN K26 `CLAUDE\.md:4` .*\n {4}what: .*\n {4}why: .*\n {4}fix: .*\n {4}keep it: .*\nWARN K26 `CLAUDE\.md:5` /m);
  const sum = o.split('\n').findIndex(l => l.startsWith('slop check: ')), last = o.split('\n').findLastIndex(l => l.startsWith('WARN '));
  assert.ok(last >= 0 && last < sum, 'the rows come before the summary line');
  assert.match(o, /^slop check: 0 BLOCK on feat\/x [0-9a-f]{7}\.\.[0-9a-f]{7}, 1 file\(s\); ran: G2 G3 G4 HP1 K1 .*; warnings: 2 new \(listed above\), 1 old \(--json lists them\)$/m);
});

test('text: at most 20 new-warning rows, then one line naming the rest', () => {
  const o = check(23).stdout;
  assert.equal(o.match(/^WARN K26 /gm).length, 20);
  assert.match(o, /^WARN K26 `CLAUDE\.md:23` /m); assert.doesNotMatch(o, /`CLAUDE\.md:24`/);
  assert.match(o, /^WARN K26 `CLAUDE\.md:23` .*\n\+3 more new warnings \(--json lists all\)\nM1 M2 M3 M4 M5 M6: read at `norn done`, not here\nslop check: 0 BLOCK /m);
  assert.match(o, /; warnings: 23 new \(20 listed above\), 1 old/);
});

test('--json: the keys through ran, then unasked (the six model ids: a hand check routes no voice), files, size; every finding (new and old) in findings, no text rows', () => {
  const r = check(2, '--json'), j = JSON.parse(r.stdout);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(Object.keys(j), ['branch', 'base', 'head', 'hash', 'at', 'findings', 'blocks', 'ran', 'unasked', 'files', 'size']);
  assert.deepEqual(j.unasked, ['M1', 'M2', 'M3', 'M4', 'M5', 'M6'], 'a hand check routes no voice: every model rule is unasked, none a finding');
  assert.deepEqual(j.findings.filter(f => f.rule === 'K26').map(f => [f.line, f.new, f.level]), [[3, false, 'WARN'], [4, true, 'WARN'], [5, true, 'WARN']]);
  assert.doesNotMatch(r.stdout, /^WARN /m);
});
