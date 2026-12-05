// A monorepo project (subdir): the steering-file scan keeps to its own folder - the repo root's file loads every session, every nested
// file (the folders down to the subdir, the project's own file, files under it) is on-read with its folder (doc-findings-view H2:
// delivered when a run reads there, its share of runs measured, not assumed), and the repo's other folders (other projects) are left
// out (their CLAUDE.md was scanned, flagged and sent to the fixer as this project's). Norn's own prompts are marked as Norn's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { discover } from '../engine/lib/instructions.mjs';
import { guardRows } from '../engine/lib/guardview.mjs';

after(cleanTmp);
const put = (f, t = '# x\n') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

test('subdir project: the root every session, the folders down to the subdir and under it on-read with their folder, other folders left out', () => {
  const root = mkTmp('mono-'), state = mkTmp('mono-state-'), home = mkTmp('mono-home-');
  for (const f of ['CLAUDE.md', 'apps/CLAUDE.md', 'apps/shack/CLAUDE.md', 'apps/shack/ui/CLAUDE.md', 'apps/other/CLAUDE.md', 'tools/CLAUDE.md']) put(path.join(root, f));
  const rel = r => path.relative(root, r.path).replace(/\\/g, '/');
  const rows = discover({ name: 'shack', root, subdir: 'apps/shack', state }, { home, git: false }).filter(r => r.kind === 'repo');
  const by = Object.fromEntries(rows.map(r => [rel(r), [r.load, r.folder ?? null]]));
  assert.deepEqual(by, { 'CLAUDE.md': ['session', null], 'apps/CLAUDE.md': ['on-read', 'apps'], 'apps/shack/CLAUDE.md': ['on-read', 'apps/shack'], 'apps/shack/ui/CLAUDE.md': ['on-read', 'apps/shack/ui'] });
  // without a subdir the whole repo is the project, as before
  const all = discover({ name: 'mono', root, state }, { home, git: false }).filter(r => r.kind === 'repo').map(rel).sort();
  assert.deepEqual(all, ['CLAUDE.md', 'apps/CLAUDE.md', 'apps/other/CLAUDE.md', 'apps/shack/CLAUDE.md', 'apps/shack/ui/CLAUDE.md', 'tools/CLAUDE.md']);
});

test("Norn's own prompts are marked norn_file and a finding on one is never ticked by a project's Fix all", () => {
  const root = mkTmp('mono2-'), state = mkTmp('mono2-state-'), home = mkTmp('mono2-home-');
  const rows = discover({ name: 'p', root, state }, { home, git: false });
  const ck = rows.find(r => r.name === 'CHECKIN.md');
  assert.ok(ck?.norn_file, 'the check-in prompt is Norn\'s');
  const g = guardRows({ ins: { rows, findings: [{ id: 'A-1', key: 'instr-c16', check: 16, severity: 'medium', surface: 's', places: [{ file: ck.path, line: 3 }], why: 'w', source: 's', fix: { action: 'a', kind: 'drafts' } }] } });
  assert.equal(g.find(r => r.id === 'A-1').owner_file, true);
});
