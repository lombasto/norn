// doc-findings-view H6d (RM-b-96, NOTES `## H7` "The defect"): `norn register draft` on a monorepo project (root = the monorepo, subdir
// = its folder) drafts from its own folder's steering file and offers only its own folder's tests as guarantor ids. Temp repo and state,
// a fake executor held queued by the budget cap: no model run starts.
// reads: engine/bin/cmd/quality.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const RULES = ['# App', '', 'Run tests only through `norn tests run`, never with node --test.', '', 'Never use `git stash` in any worktree.', ''].join('\n');
const fwd = s => s.split(path.sep).join('/');
/** a monorepo (no CLAUDE.md at its top): app/ and other/ each a project folder with tests; project `name` is the one at subdir */
function mono({ name = 'app', subdir = 'app', files = {} } = {}) {
  const root = mkTmp('reg-mono-'), state = path.join(root, 'state'), repo = path.join(root, 'repo'), pdir = path.join(root, 'proj'), pf = path.join(pdir, `${name}.json`), bf = path.join(root, 'budget.json');
  const tree = { 'README.md': '# mono\n', 'app/CLAUDE.md': RULES, 'app/tests/a.test.mjs': '// a\n', 'other/CLAUDE.md': '# Other\n\nNever touch the app folder from here.\n', 'other/tests/b.test.mjs': '// b\n', ...files };
  for (const [f, t] of Object.entries(tree)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); }
  for (const a of [['init', '-q'], ['add', '.']]) execFileSync('git', a, { cwd: repo, windowsHide: true, stdio: 'ignore' });   // the draft's sources are the tracked files
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name, title: name, root: fwd(repo), ...(subdir ? { subdir } : {}), policy: { lanes: {}, fixer: { batch: 40 }, executors: { docs: { executor: 'fake', model: 'm', effort: 'low' } } } }));
  fs.writeFileSync(bf, JSON.stringify({ max_claude_workers: 0 }));
  const o = [], e = [], run = argv => main([...argv, '--project', pf, '--state', state, '--budget', bf], { META_ROOT: root, META_ROLE: 'owner', META_NO_TICK: '1' }, s => o.push(s), s => e.push(s));
  const drafts = () => { try { return fs.readdirSync(path.join(state, 'fixer')).filter(f => /^register-.*\.draft\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(path.join(state, 'fixer', f), 'utf8'))); } catch { return []; /* no fixer folder: nothing drafted */ } };
  return { o, e, run, drafts };
}

test('H6d: a monorepo project drafts from its own folder\'s CLAUDE.md, named repo-relative (app/CLAUDE.md)', () => {
  const w = mono();
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), /QUEUED RUN-\d+ register draft of app: run 1 of 1, 2 sentence\(s\) of app\/CLAUDE\.md/);
  const [d] = w.drafts();
  assert.deepEqual([...new Set(d.draft.items.map(s => s.source))], ['app/CLAUDE.md'], 'the source path is repo-relative: register.mjs sourceFiles matches it against git ls-files of the root');
});

test('H6d: the draft\'s known guarantor ids are the project folder\'s tests only, never another project\'s of the same monorepo', () => {
  const w = mono();
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  assert.deepEqual(w.drafts()[0].known.test, ['app/tests/a.test.mjs']);
});

test('H6d: a project with no steering file says where it looked and exits non-zero; no draft', () => {
  const w = mono({ name: 'bare', subdir: 'bare', files: { 'bare/src/x.mjs': '// x\n' } });
  assert.notEqual(w.run(['register', 'draft', '--queue']), 0);
  assert.match(w.e.join('\n'), /no source file found \(looked for CLAUDE\.md \/ AGENTS\.md at bare\/\)/);
  assert.deepEqual(w.drafts(), []);
  const r = mono({ name: 'top', subdir: '', files: { 'app/CLAUDE.md': RULES } });
  assert.notEqual(r.run(['register', 'draft', '--queue']), 0, 'the whole repo: its top has no CLAUDE.md, a subfolder\'s is not its own');
  assert.match(r.e.join('\n'), /no source file found \(looked for CLAUDE\.md \/ AGENTS\.md at the repo root\)/);
});
