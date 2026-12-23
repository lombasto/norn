// RM-a-92 code-use: a machine layout for the counting rule (codeuse.mjs useHome) under a mkTmp folder. A root with local/machine.json
// registering one project `norn` whose repo root is `repo` (this repo by default, so the running engine is inside it), its state the
// default ${norn}/state/norn, and a folder `faketmp` beside the root that a child process is given as its temp folder (TEMP / TMP /
// TMPDIR): the layout is then not under the temp folder that child's node reports, so the rule passes there. countedEnv drops what marks a test.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempEnv } from '../../engine/lib/scratch.mjs';
import { mkTmp } from './tmp.mjs';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..').replace(/\\/g, '/');

/** repo: a path, or base => a path inside the layout -> { base, root, tmp, state, projectFile } */
export function useLayout({ repo = REPO, policy = {}, prefix = 'meta-cu-' } = {}) {
  const base = path.dirname(path.dirname(mkTmp(prefix))).replace(/\\/g, '/'), root = base + '/root', tmp = base + '/faketmp';
  fs.mkdirSync(root + '/local', { recursive: true }); fs.mkdirSync(tmp, { recursive: true });
  const projectFile = root + '/projects/norn.json';
  fs.mkdirSync(path.dirname(projectFile), { recursive: true });
  fs.writeFileSync(projectFile, JSON.stringify({ schema: 1, name: 'norn', title: 'Norn', root: typeof repo === 'function' ? repo(base) : repo, policy }, null, 2) + '\n');
  fs.writeFileSync(root + '/local/machine.json', JSON.stringify({ schema: 1, home: base, claude: { exe: 'claude', config_dir: base + '/.claude', projects_dir: base + '/.claude/projects' },
    node: process.execPath, scheduler: { kind: 'windows-task', name: 'norn-test', interval_min: 5 }, dash: { port: 0, bind: '127.0.0.1' }, projects: [{ name: 'norn', config: projectFile }] }, null, 2) + '\n');
  return { base, root, tmp, state: root + '/state/norn', projectFile };
}

/** the env of a process that counts: this one's without the test marks and run identity, META_ROOT = the layout, its temp elsewhere */
export function countedEnv(L, extra = {}) {
  const e = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(META_|NODE_TEST_CONTEXT$)/i.test(k)));
  return { ...e, META_ROOT: L.root, ...tempEnv(L.tmp), ...extra };
}

/** every line of every spool file under <state>/code/use/spool, parsed */
export function spoolLines(state) {
  const d = path.join(state, 'code', 'use', 'spool');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).sort().flatMap(f => fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
}
