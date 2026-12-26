// The Tests page's routes (PLAN-W9 3.4, stage D7): GET /api/tests - the summary (the tests view and the open Inbox questions the test
// machinery raised) or one sub-view's part (suite, impact of a lane's changed files, run time with the worker runs' wall / test
// split). The tests view with its stored advisories (testedView) is written here; the Slop header part reads
// it through cx.use('tests'). server.mjs loads it with every module of the folder. It imports neither server.mjs nor another route module.
import { execFile } from 'node:child_process';
import { runSpeedA, isWorker } from '../../lib/speed.mjs';
import { runEnd } from '../../lib/runchain.mjs';
import { LaneError, lanePaths } from '../../lib/lanenew.mjs';
import { homeOf, laneNameIn } from '../../lib/records.mjs';
import { existsA, prime } from '../../lib/fsnap.mjs';
import { testsView, testsFiles, suiteOf, testsPart, runtimePart, RUNTIME_DAYS } from '../../lib/testscli.mjs';
import { cacheLog, cacheDirOf } from '../../lib/testcache.mjs';
import { subdirOf, inDir } from '../../lib/monorepo.mjs';
import { storedFindings } from '../../lib/advisory.mjs';
import { SUB_CAP } from '../subviews.mjs';

export default cx => {
  const { one, stAsync, runsOf, policyOf, projectsDir, cache, foreign, fwdP } = cx;
  // doc-findings-view S2: the tests view with its stored advisories (tests/advisories.json) held to the places form - an old-form copy throws, naming the migration
  const testedView = (state, suite) => { const t = testsView(state, suite); storedFindings(t.advisories?.list, 'tests/advisories.json'); return t; };
  // TESTS-RUNTIME: the Tests tab = a summary (testsView + the open Inbox questions the test machinery raised: data.area 'tests') and the
  // chosen sub-view's part (?part=suite|impact|runtime&limit=). Impact takes &files=a,b or &lane=<name> (that lane's changed files:
  // its worktree against the merge base with the main branch, uncommitted work included).
  const gitCwd = (cwd, args) => new Promise((ok, no) => execFile('git', ['-C', cwd, ...args], { timeout: 10000, windowsHide: true, maxBuffer: 16 << 20 }, (e, out) => (e ? no(e) : ok(String(out).trim()))));
  async function laneFiles(p, lane) {
    let at; try { at = lanePaths(p, lane); } catch (e) { if (e instanceof LaneError) return { error: e.message }; throw e; }   // no lane_defaults.worktree in project.json
    const wt = inDir(at.worktree, subdirOf(p)), main = p.ci?.branch || 'main';
    if (!(await existsA(at.worktree))) return { error: `lane ${lane} has no worktree (${fwdP(at.worktree)})` };
    try { const mb = await gitCwd(wt, ['merge-base', main, 'HEAD']); return { files: (await gitCwd(wt, ['diff', '--name-only', '--relative', mb])).split('\n').filter(Boolean).map(fwdP) }; }
    catch (e) { return { error: `git diff of lane ${lane} failed: ${String(e.message).split('\n')[0].slice(0, 200)}` }; }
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
      // this home's lanes, by the name their folder goes by (b/x is x here): another home's have no folder on this machine
      const s = await stAsync(p), home = homeOf(p.state)?.id, lanes = Object.values(s.items).filter(i => i.kind === 'lane' && i.state !== 'archived' && !foreign(p, s, i.id).home).map(i => laneNameIn(i.id, home)).sort();
      const lane = url.searchParams.get('lane'), files = (url.searchParams.get('files') || '').split(',').map(s => s.trim()).filter(Boolean);
      const lf = lane ? (lanes.includes(lane) ? await laneFiles(p, lane) : { error: `no lane ${lane} in ${p.name}` }) : null;
      return testsPart(p.state, 'impact', { picked: { lanes, lane, files: lf ? lf.files ?? [] : files, error: lf?.error ?? null } });
    }
    if (name === 'runtime') return { ...await testsRuntime(p), ...testsPart(p.state, 'runtime') };   // the per-run list + the per-case medians (Slowest tests)
    return testsPart(p.state, name, { limit, case: url.searchParams.get('case'), sort: url.searchParams.get('sort') ?? undefined, q: url.searchParams.get('q') ?? '' });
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
    share: { testedView },   // the Tests colour of the header (slop.mjs)
  };
};
