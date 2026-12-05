// road-hang S1: `norn road show` / `road link` waited minutes on git. Every call re-asked the ownership questions of each deliverable
// whose branch moved past its DONE tip (dlvgit ownsWork: `merge-base --is-ancestor <done tip> <ref>`), because pruneCache kept only the
// answers against main. A fact about two commit ids never changes: a warm tree asks git none of them again. Fixture repos only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record } from '../engine/lib/records.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { buildTree } from '../engine/lib/roadmap.mjs';
import { boundedSync } from '../engine/lib/bounded.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, msg) => { fs.writeFileSync(path.join(repo, file), msg + '\n'); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
// every git question asked, as its first two words
const counting = () => { const asked = []; const git = makeGit((repo, args, env, input) => {
  asked.push(args.slice(0, 2).join(' '));
  const r = boundedSync('git', ['-C', repo, ...args], { timeout: 60000, input });
  if (r.error || r.status !== 0) throw Object.assign(r.error || new Error(`git ${args[0]} exited ${r.status}`), { status: r.status, stdout: r.stdout, stderr: r.stderr });
  return r.stdout;
}); return { git, asked }; };

test('a warm road tree asks git no ownership question again: three deliverables whose branches moved past their DONE tip', () => {
  const repo = mkTmp('road-hang-repo-'), state = mkTmp('road-hang-state-');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, 'README.md', 'init');
  const DONE = Date.parse('2026-11-01T12:00:00Z');
  for (const x of ['a', 'b', 'c']) {
    g(repo, 'checkout', '-q', '-b', 'lane/' + x, 'main');
    const tip = commit(repo, x + '.md', `feat(${x}): done`);
    const later = commit(repo, x + '-2.md', `fix(${x}): after the DONE`);   // the queue's update merge, a fix round: the ref moved on
    g(repo, 'update-ref', 'refs/remotes/origin/lane/' + x, later);
    record(state, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo, branch: 'lane/' + x, target: 'main', delivers: x, done_utc: new Date(DONE).toISOString(), tip, lane: x } },
      { now: () => new Date(DONE), views: false });
  }
  g(repo, 'checkout', '-q', 'main');
  const project = { name: 't', root: repo, lane_defaults: {}, deliverables: {} };
  const cold = counting();
  buildTree({ stateDir: state, project, git: cold.git });
  assert.ok(cold.asked.filter(a => a.startsWith('merge-base')).length >= 3, `the cold tree asks who holds each DONE tip: ${cold.asked.join(', ')}`);
  const warm = counting();
  buildTree({ stateDir: state, project, git: warm.git });
  assert.deepEqual(warm.asked.filter(a => a.startsWith('merge-base') || a.startsWith('for-each-ref --merged')), [], `asked again: ${warm.asked.join(', ')}`);
  assert.ok(warm.asked.length <= 4, `a warm tree is a few git calls, not one per deliverable: ${warm.asked.join(', ')}`);
});
