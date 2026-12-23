// The Tests page's routes (PLAN-W9 3.4, stage D7): GET /api/tests - the summary (the tests view and the open Inbox questions the test
// machinery raised) or one sub-view's part (suite, costs with the merge queue's batches, impact of a lane's changed files, run time
// with the worker runs' wall / test split). The tests view with its stored advisories (testedView) is written here; the Guard reads
// it through cx.use('tests'). server.mjs loads it with every module of the folder. It imports neither server.mjs nor another route module.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { runSpeedA, isWorker } from '../../lib/speed.mjs';
import { runEnd } from '../../lib/runchain.mjs';
import { lanePaths } from '../../lib/lanenew.mjs';
import { existsA, prime } from '../../lib/fsnap.mjs';
import { testsView, testsFiles, suiteOf, testsPart, runtimePart, RUNTIME_DAYS } from '../../lib/testscli.mjs';
import { cacheLog, cacheDirOf } from '../../lib/testcache.mjs';
import { subdirOf, inDir } from '../../lib/monorepo.mjs';
import { storedFindings } from '../../lib/advisory.mjs';
import { SUB_CAP } from '../subviews.mjs';

export default cx => {
  const { one, stAsync, runsOf, policyOf, projectsDir, cache, fwdP } = cx;
  // doc-findings-view S2: the tests view with its stored advisories (tests/advisories.json) held to the places form - an old-form copy throws, naming the migration
  const testedView = (state, suite) => { const t = testsView(state, suite); storedFindings(t.advisories?.list, 'tests/advisories.json'); return t; };
  // TESTS-RUNTIME: the Tests tab = a summary (testsView + the open Inbox questions the test machinery raised: data.area 'tests') and the
  // chosen sub-view's part (?part=suite|costs|impact|trends&limit=). Impact takes &files=a,b or &lane=<name> (that lane's changed files:
  // its worktree against the merge base with the main branch, uncommitted work included); Costs adds the merge queue's batches.
  const gitCwd = (cwd, args) => new Promise((ok, no) => execFile('git', ['-C', cwd, ...args], { timeout: 10000, windowsHide: true, maxBuffer: 16 << 20 }, (e, out) => (e ? no(e) : ok(String(out).trim()))));
  async function laneFiles(p, lane) {
    const at = lanePaths(p, lane), wt = inDir(at.worktree, subdirOf(p)), main = p.ci?.branch || 'main';
    if (!(await existsA(at.worktree))) return { error: `lane ${lane} has no worktree (${fwdP(at.worktree)})` };
    try { const mb = await gitCwd(wt, ['merge-base', main, 'HEAD']); return { files: (await gitCwd(wt, ['diff', '--name-only', '--relative', mb])).split('\n').filter(Boolean).map(fwdP) }; }
    catch (e) { return { error: `git diff of lane ${lane} failed: ${String(e.message).split('\n')[0].slice(0, 200)}` }; }
  }
  async function mergeBatches(p) {
    const dir = path.join(p.state, 'mq'), names = (await fs.promises.readdir(dir).catch(() => [])).filter(f => /^batch-\d+\.json$/.test(f)).sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0])).slice(0, 12);
    const recs = await Promise.all(names.map(f => fs.promises.readFile(path.join(dir, f), 'utf8').then(JSON.parse, () => null)));
    return recs.filter(Boolean).map(b => ({ n: b.n, status: b.status, result: b.result ?? null, gate: b.gate ?? null, skipped: b.gate_skipped ?? null, built: b.built, done: b.done_at ?? null,
      members: (b.members || []).map(m => m.id ?? m.branch), runs: (b.runs || []).map(r => ({ label: r.label, ok: r.ok, ms: r.ms, timedOut: !!r.timedOut })), gate_ms: (b.runs || []).reduce((n, r) => n + (r.ms || 0), 0) }));
  }
  async function testsAt(p, url) {
    const name = url.searchParams.get('part'), lim = Number(url.searchParams.get('limit')), limit = Number.isInteger(lim) && lim > 0 ? lim : SUB_CAP;
    await prime({ files: testsFiles(p.state, name) });
    if (name === null) {
      const items = Object.values((await stAsync(p)).items);
      const alerts = items.filter(i => i.kind === 'question' && i.state === 'open' && i.data?.area === 'tests').map(q => ({ id: q.id, title: q.data.title, options: q.data.options ?? [], recommend: q.data.recommend ?? null, created: q.created }));
      return { project: p.name, ...testedView(p.state, await suiteOf(p)), alerts };
    }
    if (name === 'impact') {
      const lanes = Object.values((await stAsync(p)).items).filter(i => i.kind === 'lane' && i.state !== 'archived').map(i => i.id.slice(2)).sort();
      const lane = url.searchParams.get('lane'), files = (url.searchParams.get('files') || '').split(',').map(s => s.trim()).filter(Boolean);
      const lf = lane ? (lanes.includes(lane) ? await laneFiles(p, lane) : { error: `no lane ${lane} in ${p.name}` }) : null;
      return testsPart(p.state, 'impact', { picked: { lanes, lane, files: lf ? lf.files ?? [] : files, error: lf?.error ?? null } });
    }
    if (name === 'runtime') return { ...await testsRuntime(p), ...testsPart(p.state, 'runtime') };   // the per-run list + the per-case medians (Slowest tests)
    return testsPart(p.state, name, { limit, merges: name === 'costs' ? await mergeBatches(p) : [], case: url.searchParams.get('case'), sort: url.searchParams.get('sort') ?? undefined, q: url.searchParams.get('q') ?? '' });
  }
  // test-diet S1: the Run time view - the worker runs of the last RUNTIME_DAYS with their wall / test split (the Runs page's transcript
  // tail, speed.mjs runSpeedA), the machine's test-cache log and the project's policy.tests
  async function testsRuntime(p) {
    const now = Date.now(), since = now - RUNTIME_DAYS * 86400e3, ended = r => (r.state === 'running' ? null : runEnd(r)?.ts ?? r.updated);
    const ws = runsOf(await stAsync(p)).filter(r => isWorker(r) && (r.state === 'running' || Date.parse(ended(r)) >= since));
    const { txFind, txRun } = cx.use('runs'); await txFind(ws);
    const runs = await Promise.all(ws.map(async r => { const s = await runSpeedA(txRun(r), { projectsDir, cache, now }).catch(() => null);
      return { id: r.id, lane: r.data.lane ?? null, state: r.state, started: r.created, ended: ended(r), speed: s ? { wall_ms: s.wall_ms, test_ms: s.test_ms } : null }; }));
    return runtimePart({ runs, cache: cacheLog(cacheDirOf(p.state), { since }), policy: policyOf(p).policy, now });
  }
  return {
    routes: {
      'GET /api/tests': ({ url }) => testsAt(one(url), url),   // META-TEND TESTS; TESTS-RUNTIME: the summary or one sub-view's part
    },
    share: { testedView },   // the Guard's tests part (slop.mjs)
  };
};
