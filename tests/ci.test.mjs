// S8 + META-GTP-CI 3 CI workflow lint (no actionlint on this machine; Node built-ins only): `norn smoke` runs on Windows and ubuntu on
// a push to main, also on macOS nightly and on demand. A lane branch push must start no hosted run (spending is owner-only).
// META-PR-FAST (RM-29): a pull request runs only pr.yml's fast check; the full suite runs on a push to main and nightly (ci.yml).
// reads: .github/workflows/*.yml
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const F = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.github', 'workflows', 'smoke.yml');

// top-level block of a 2-space YAML file: the lines under `key:` until the next unindented key
function block(text, key) {
  const lines = text.split(/\r?\n/), i = lines.findIndex(l => l === key + ':');
  assert.ok(i >= 0, `no top-level ${key}:`);
  const out = [];
  for (const l of lines.slice(i + 1)) { if (/^\S/.test(l)) break; if (l.trim() && !l.trim().startsWith('#')) out.push(l); }
  return out;
}

const OS_CHOICE = `github.event_name == 'push' && '["windows-latest","ubuntu-latest"]' || '["windows-latest","ubuntu-latest","macos-latest"]'`;
const OS_MATRIX = `os: \${{ fromJSON(${OS_CHOICE}) }}`;
function matrixChoice(t, job) {
  const jobs = block(t, 'jobs'), i = jobs.indexOf(`  ${job}:`), m = jobs.indexOf('      matrix:', i);
  assert.ok(i >= 0 && m > i && !jobs.slice(i + 1, m).some(l => /^ {2}\S/.test(l)), `${job} matrix`);
  assert.equal(jobs[m + 1], `        ${OS_MATRIX}`);
  return jobs[m + 1].match(/fromJSON\((.+)\)/)[1];
}
const lists = choice => [...choice.matchAll(/'(\[.*?\])'/g)].map(m => JSON.parse(m[1]));

test('smoke workflow: push to main runs norn smoke on Windows and ubuntu; schedule and workflow_dispatch add macOS', () => {
  const t = fs.readFileSync(F, 'utf8');
  assert.ok(!t.includes('\t'), 'tabs in YAML');
  const on = block(t, 'on');
  assert.deepEqual(on, ['  workflow_dispatch:', '  push:', '    branches: [main]', '  schedule:', "    - cron: '17 6 * * *'"]);
  assert.doesNotMatch(t, /^\s*(pull_request|workflow_run|pull_request_target):/m);
  assert.deepEqual(block(t, 'concurrency'), [
    "  group: smoke-${{ github.event_name == 'push' && github.ref || github.run_id }}",
    '  cancel-in-progress: true'
  ]);
  const jobs = block(t, 'jobs');
  matrixChoice(t, 'smoke');
  assert.ok(jobs.some(l => l.trim() === 'runs-on: ${{ matrix.os }}'));
  assert.ok(jobs.some(l => l.trim() === 'run: node engine/bin/norn.mjs smoke'));
  assert.ok(jobs.some(l => /node-version: (2[2-9]|[3-9]\d)\b/.test(l)), 'node >= 22 (setup requires it)');
  assert.deepEqual(block(t, 'permissions').map(l => l.trim()), ['contents: read']);
});

test('smoke.yml: pushes share a group per ref; each schedule and workflow_dispatch run has its own group', () => {
  const [group] = block(fs.readFileSync(F, 'utf8'), 'concurrency');
  const choice = group.match(/github\.event_name == 'push' && (\S+) \|\| (\S+)/);
  assert.equal(choice?.[1], 'github.ref', 'push');
  assert.equal(choice?.[2], 'github.run_id', 'schedule and workflow_dispatch');
});

// ---------- ci.yml + nightly.yml on GitHub-hosted runners ----------
const WF = n => fs.readFileSync(path.join(path.dirname(F), n), 'utf8');
function common(t, name, conc = [`group: ${name}-\${{ github.ref }}`, 'cancel-in-progress: true'], os = 'os: [windows-latest, ubuntu-latest]') {
  assert.ok(!t.includes('\t'), `${name}: tabs in YAML`);
  assert.deepEqual(block(t, 'permissions').map(l => l.trim()), ['contents: read'], name);
  assert.deepEqual(block(t, 'concurrency').map(l => l.trim()), conc, name);
  const jobs = block(t, 'jobs');
  assert.ok(jobs.some(l => l.trim() === os), `${name}: Windows + Linux hosted legs`);
  assert.ok(jobs.some(l => l.trim() === 'runs-on: ${{ matrix.os }}'), name);
  assert.doesNotMatch(t, /self-hosted/, `${name}: no self-hosted runner`);
  assert.ok(jobs.some(l => l.trim() === '- uses: actions/setup-node@v4') && /node-version: (2[2-9]|[3-9]\d)\b/.test(t), `${name}: node >= 22`);
  return jobs.map(l => l.trim());
}

// RM-26 S0 (DEC-a-651 Q6): a dispatch is its own concurrency group and nothing cancels a running suite; the per-file time JSON is an
// artifact on both legs; the census runs only on a dispatch that asks for it (census input), never on a push or the nightly.
// ci-shards S1: the suite runs in shards (Windows 4, ubuntu 2), each uploads its report red or green, and the join `suite` (needs every
// shard, runs always) uploads the per-OS times; tests/ci-shards.test.mjs pins the shard counts against the join.
test('ci.yml: push to main + nightly + dispatch, never a pull request; the full suite via ci-suite shards on both hosted legs, one join', () => {
  const t = WF('ci.yml');
  const on = block(t, 'on');
  assert.deepEqual(on.filter(l => /^ {2}\S/.test(l)).map(l => l.trim()), ['push:', 'schedule:', 'workflow_dispatch:']);
  assert.ok(on.some(l => l.trim() === 'branches: [main]') && on.some(l => l.trim() === "- cron: '0 6 * * *'"));
  assert.doesNotMatch(t, /^\s*(pull_request|pull_request_target):/m);
  const jobs = common(t, 'ci', ["group: ci-${{ github.event_name == 'workflow_dispatch' && github.run_id || github.ref }}", 'cancel-in-progress: false'],
    OS_MATRIX);
  assert.deepEqual(block(t, 'jobs').filter(l => /^ {2}\S/.test(l)).map(l => l.trim()), ['rust:', 'shard:', 'suite:']);
  const at = jobs.indexOf('run: node engine/bin/ci-suite.mjs --shard "${{ matrix.shard }}/${{ matrix.of }}" --json "$RUNNER_TEMP/shard.json" $CENSUS');
  assert.ok(at > 0 && jobs[at - 1] === "CENSUS: ${{ github.event_name == 'workflow_dispatch' && inputs.census && '--census' || '' }}", 'the census only on a dispatch asking for it');
  const up = jobs.indexOf("- name: upload the shard's report");
  assert.deepEqual(jobs.slice(up + 1, up + 6), ['if: always()', 'uses: actions/upload-artifact@v4', 'with:',
    'name: shard-${{ matrix.os }}-${{ matrix.shard }}', 'path: ${{ runner.temp }}/shard.json'], 'each shard report uploaded, red or green');
  assert.ok(up > at);
  const j = jobs.indexOf('suite:');
  assert.equal(jobs.slice(jobs.indexOf('shard:'), j).find(l => l.startsWith('timeout-minutes:')), 'timeout-minutes: 25', 'Q-b-208: a stuck shard ends while its runner answers, with its log');
  assert.deepEqual(jobs.slice(j + 1, j + 3), ['needs: [rust, shard]', 'if: always()'], 'the join waits for every shard and the Rust gate, and runs when one failed');
  for (const os of ['windows-latest', 'ubuntu-latest']) {
    const u = jobs.indexOf(`name: ci-times-${os}`);
    assert.ok(u > j && jobs[u + 1] === `path: \${{ runner.temp }}/times/${os}/ci-times.json` && jobs[u - 3] === 'if: always()', `${os}: the times JSON uploaded, red or green`);
  }
  const inp = on.map(l => l.trim()), ci = inp.indexOf('census:');
  assert.deepEqual(inp.slice(ci + 1, ci + 4).filter(l => !l.startsWith('description:')), ['type: boolean', 'default: false']);
});

test('ci.yml: rust runs on Windows and ubuntu on push; schedule and workflow_dispatch add macOS', () => {
  const [push, other] = lists(matrixChoice(WF('ci.yml'), 'rust'));
  assert.deepEqual(push, ['windows-latest', 'ubuntu-latest'], 'push');
  assert.deepEqual(other, ['windows-latest', 'ubuntu-latest', 'macos-latest'], 'schedule and workflow_dispatch');
});

test('ci.yml: the Rust gate expects the same legs as the matrix for every event', () => {
  const t = WF('ci.yml'), suite = t.slice(t.indexOf('\n  suite:'));
  const choice = suite.match(/^ {10}RUST_OS: \$\{\{ (.+) \}\}$/m)?.[1];
  assert.equal(choice, matrixChoice(t, 'rust'));
  assert.ok(suite.includes('legVerdicts(jobs, "rust (*)", JSON.parse(process.env.RUST_OS))'));
});

// RM-26 S2 (DEC-a-651): one Rust build per job and one way to build. The parts are built through rustbin ensurePart (cached by their
// sources, as pr.yml) before the suite, so its rustReady builds nothing; norn-code's cargo checks run in ensurePart's target dir; no
// other cargo build; macOS builds norn-code only. ci-shards S1: the cargo checks run once per OS (`rust`); a shard restores the same bin
// cache and its ensurePart builds only on a miss, before its suite.
test('ci.yml: each Rust part is built once per job through ensurePart, and norn-code\'s cargo checks reuse its target dir', () => {
  const s = WF('ci.yml').split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#')).map(l => l.trim());
  const job = n => { const i = s.indexOf(`${n}:`), j = s.findIndex((l, k) => k > i && /^(rust|shard|suite):$/.test(l)); return s.slice(i + 1, j < 0 ? undefined : j); };
  const key = "key: rust-hook-code-jobguard-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('engine/hook-rs/**', '!engine/hook-rs/target/**', 'engine/code-rs/**', '!engine/code-rs/target/**', 'engine/jobguard-rs/**', '!engine/jobguard-rs/target/**') }}";
  for (const [n, parts, check] of [['rust', "PARTS: ${{ matrix.os == 'macos-latest' && 'code' || 'hook code jobguard' }}", null],
    ['shard', 'PARTS: hook code jobguard', '- name: suite shard (fails only on a red not in tests/KNOWN-REDS.txt)']]) {
    const j = job(n), c = j.indexOf('path: .git/norn/rust/bin'), b = j.findIndex(l => l.startsWith("- name: Norn's Rust parts")), at = check ? j.indexOf(check) : Infinity;
    assert.ok(c > 0 && j[c - 2] === '- uses: actions/cache@v4' && j[c + 1] === key, `${n}: the store's bin/ cached by the parts' sources`);
    assert.ok(j.indexOf('- uses: actions/setup-node@v4') < b && j[j.indexOf('- uses: actions/setup-node@v4') + 1] === 'with:', `${n}: node (ensurePart is Node), before the build`);
    assert.ok(b > c && b < at, `${n}: the build step runs after the cache restore, before the suite`);
    assert.deepEqual(j.slice(b + 1, b + 5), ['env:', parts, 'shell: bash', 'run: |'], n);
    const e = j.findIndex((l, k) => k > b && l.startsWith('- ')), body = j.slice(b + 5, e < 0 ? undefined : e);
    assert.ok(body.includes('import { ensurePart, binOf } from "./engine/lib/rustbin.mjs";') && body.some(l => /ensurePart\(p, /.test(l)) && body.some(l => l.includes('process.exit(1)')), `${n}: Norn's part build; a part that cannot be had fails the step`);
    const tgt = body.indexOf('export CARGO_TARGET_DIR="$(node --input-type=module -e \'import { targetOf } from "./engine/lib/rustbin.mjs"; console.log(targetOf("code"))\')"');
    if (n === 'rust') assert.ok(tgt > 0 && body.slice(tgt + 1).join('\n') === ['cd engine/code-rs', 'cargo test --locked', 'cargo fmt --check', 'cargo clippy --locked --all-targets -- -D warnings'].join('\n'), 'the cargo checks in ensurePart\'s target dir');
    else assert.ok(tgt < 0 && !body.some(l => /^cargo (test|fmt|clippy)/.test(l)), 'a shard runs no cargo check: the gate runs once per OS');
  }
  assert.ok(!s.some(l => /cargo build/.test(l)), 'no second way to build');
});

// RM-5 macos-not-run: a macOS leg GitHub never gave a runner made `suite` red with no test red (8 Dec, 8 ci runs). The gate keeps its
// line and, when the Rust result is not success, reads this attempt's jobs (ciwatch legVerdicts): a not-run macOS leg passes with a
// ::warning:: naming the gap; a red leg, a not-run Windows/ubuntu leg or an unreadable list stays red. The script runs here against a
// local stand-in for the API, fed the 8 Dec job record (tests/fixtures/ci/macos-not-acquired.json).
test('ci.yml: the Rust gate passes a macOS leg GitHub gave no runner with a warning; every other bad end stays red', async () => {
  const t = WF('ci.yml'), lines = t.split(/\r?\n/);
  const sj = lines.indexOf('  suite:'), perm = lines.indexOf('    permissions:', sj);
  assert.deepEqual(lines.slice(perm + 1, perm + 4).map(l => l.trim()), ['contents: read', 'actions: read', 'checks: read'], 'suite reads the job list and annotations with the run token');
  const echo = lines.findIndex(l => l.trim() === 'echo "rust gate ($RUST_OS): ${{ needs.rust.result }}"');
  assert.ok(echo > sj && lines[echo + 1].trim() === '[ "${{ needs.rust.result }}" = success ] || node --input-type=module -e \'', 'the gate line stays; the job list is read only when the Rust result is not success');
  const end = lines.findIndex((l, k) => k > echo && l.trim() === "process.exit(red);' || ok=1"), js = lines.slice(echo + 2, end).join('\n') + '\nprocess.exit(red);';
  const [push, other] = lists(lines.slice(sj, echo).find(l => l.trim().startsWith('RUST_OS:')));
  assert.ok(lines.slice(sj, echo).some(l => l.trim() === 'GH_TOKEN: ${{ github.token }}'), 'the run token');
  const [mac] = JSON.parse(fs.readFileSync(path.join(path.dirname(F), '..', '..', 'tests', 'fixtures', 'ci', 'macos-not-acquired.json'), 'utf8')).jobs;
  const ran = (o, conclusion = 'success') => ({ id: o.length, name: `rust (${o})`, status: 'completed', conclusion, steps: [{ name: 'Set up job', conclusion: 'success' }], runner_name: 'GitHub Actions 1' });
  const { default: http } = await import('node:http'), { spawn } = await import('node:child_process');
  let jobs = null;
  const srv = http.createServer((q, r) => {
    const body = q.url.startsWith('/repos/o/r/actions/runs/7/attempts/2/jobs') && jobs ? { total_count: jobs.length, jobs }
      : q.url === `/repos/o/r/check-runs/${mac.id}/annotations` ? [{ annotation_level: 'notice', message: 'capacity' }, { annotation_level: 'failure', message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }] : null;
    r.writeHead(body ? 200 : 500, { 'content-type': 'application/json' }).end(JSON.stringify(body || { message: 'down' }));
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const gate = (os = other) => new Promise(ok => { const p = spawn(process.execPath, ['--input-type=module', '-e', js], { cwd: path.join(path.dirname(F), '..', '..'), windowsHide: true,
    env: { ...process.env, RUST_OS: JSON.stringify(os), GITHUB_API_URL: `http://127.0.0.1:${srv.address().port}`, GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '7', GITHUB_RUN_ATTEMPT: '2', GH_TOKEN: 'x' } });
    let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; }); p.on('close', code => ok({ code, out })); });
  try {
    jobs = [ran('windows-latest'), ran('ubuntu-latest')];
    let g = await gate(push);
    assert.deepEqual([g.code, g.out], [0, ''], 'a push expects no macOS job');
    g = await gate(); assert.deepEqual([g.code, g.out.trim()], [1, 'rust (macos-latest): no job record'], 'otherwise macOS is required');
    jobs = [ran('windows-latest'), ran('ubuntu-latest'), mac, { id: 9, name: 'suite', status: 'in_progress', conclusion: null, steps: [], runner_name: '' }];
    g = await gate();
    assert.equal(g.code, 0, g.out);
    assert.equal(g.out.trim(), '::warning::rust (macos-latest): not run - GitHub gave no runner (The job was not acquired by Runner of type hosted even after multiple attempts)');
    jobs = [ran('windows-latest'), ran('ubuntu-latest'), ran('macos-latest', 'failure')];
    g = await gate(); assert.deepEqual([g.code, g.out.trim()], [1, 'rust (macos-latest): failure'], 'a macOS leg that ran and failed is red');
    jobs = [ran('windows-latest'), { ...mac, name: 'rust (ubuntu-latest)' }, ran('macos-latest')];
    g = await gate(); assert.deepEqual([g.code, g.out.trim()], [1, 'rust (ubuntu-latest): cancelled - no runner, and only macOS may go unchecked']);
    jobs = [ran('windows-latest'), mac];
    g = await gate(); assert.deepEqual([g.code, g.out.split('\n')[0]], [1, 'rust (ubuntu-latest): no job record']);
    jobs = null;
    g = await gate(); assert.deepEqual([g.code, g.out.trim()], [1, 'rust gate: the job list cannot be read (actions/runs/7/attempts/2/jobs?per_page=100: HTTP 500)']);
  } finally { srv.close(); }
});

// ci-shards S1: the tests check is plan (the pick, sized), shard (1 or 3, each its share) and tests (the join): slop and smoke wait for nothing.
// pr-windows S1: windows runs the pick's Windows share (listed or changed here, win-pick S1) on windows-latest when it has one; tests joins it too.
// ci-node26 S2: node26 runs the pick's Node-26-only share on Node 26 when it has one (every other job stays on 24); tests joins it too.
test('pr.yml: pull_request only; slop of the diff, norn smoke and ci-suite --changed --max all (planned, sharded, joined) side by side on Linux, the Windows share on Windows, the Node-26-only share on Node 26; no full suite', () => {
  const t = WF('pr.yml');
  assert.ok(!t.includes('\t'), 'tabs in YAML');
  assert.deepEqual(block(t, 'on').map(l => l.trim()), ['pull_request:']);
  assert.deepEqual(block(t, 'permissions').map(l => l.trim()), ['contents: read']);
  assert.deepEqual(block(t, 'concurrency').map(l => l.trim()), ['group: pr-${{ github.ref }}', 'cancel-in-progress: true']);
  const jobs = block(t, 'jobs'), names = jobs.filter(l => /^ {2}\S/.test(l)).map(l => l.trim());
  assert.deepEqual(names, ['slop:', 'smoke:', 'plan:', 'shard:', 'windows:', 'node26:', 'tests:']);
  assert.deepEqual(jobs.map(l => l.trim()).filter(l => l.startsWith('needs:')), ['needs: plan', 'needs: plan', 'needs: plan', 'needs: [plan, shard, windows, node26]'], 'slop and smoke start at once; the shards wait for the plan, the join for them');
  assert.equal(jobs.filter(l => l.trim() === 'runs-on: ubuntu-latest').length, 6); assert.equal(jobs.filter(l => l.trim() === 'runs-on: windows-latest').length, 1);
  const runs = jobs.map(l => l.trim()).filter(l => l.startsWith('run: '));
  assert.deepEqual(runs.filter(l => /norn\.mjs|ci-suite/.test(l)), ['run: node engine/bin/norn.mjs smoke',
    'run: node engine/bin/ci-suite.mjs --changed "${{ needs.plan.outputs.base }}" --max all --concurrency 4 --shard "${{ matrix.shard }}/${{ needs.plan.outputs.shards }}" --json "$RUNNER_TEMP/shard.json"',
    'run: node engine/bin/ci-suite.mjs --changed "${{ needs.plan.outputs.base }}" --max all --windows --shard "${{ matrix.shard }}/${{ needs.plan.outputs.wshards }}" --json "$RUNNER_TEMP/shard.json"',
    'run: node engine/bin/ci-suite.mjs --changed "${{ needs.plan.outputs.base }}" --max all --node26 --shard "${{ matrix.shard }}/${{ needs.plan.outputs.nshards }}" --json "$RUNNER_TEMP/shard.json"'],
    'DEC-a-713: every importer of a changed file runs (no cap of 20)');
  // the node26 job alone runs Node 26; the rest stay on 24 (ci.yml's runners and the homes' 26 meet only through this leg and the nightly)
  const nv = jobs.map((l, i) => [l.trim(), i]).filter(([l]) => l.startsWith('node-version:')), at26 = jobs.findIndex(l => l === '  node26:'), atT = jobs.findIndex(l => l === '  tests:');
  assert.deepEqual(nv.filter(([l]) => l !== 'node-version: 24').map(([l, i]) => [l, i > at26 && i < atT]), [['node-version: 26', true]]); assert.equal(nv.length, 7);
  // the join: the ubuntu shards always, the windows and node26 shards when the plan started them; any red fails the check
  assert.ok(jobs.some(l => l.trim() === 'node engine/bin/ci-suite.mjs --join "$RUNNER_TEMP/shards/shard-*/shard.json" --shards "${{ needs.plan.outputs.shards }}" || ok=1'));
  assert.ok(jobs.some(l => l.trim() === 'node engine/bin/ci-suite.mjs --join "$RUNNER_TEMP/shards/windows-*/shard.json" --shards "${{ needs.plan.outputs.wshards }}" || ok=1'));
  assert.ok(jobs.some(l => l.trim() === 'node engine/bin/ci-suite.mjs --join "$RUNNER_TEMP/shards/node26-*/shard.json" --shards "${{ needs.plan.outputs.nshards }}" || ok=1'));
  assert.ok(jobs.some(l => l.trim() === `node engine/bin/ci-suite.mjs --changed "$base" --max all --plan | tee /dev/stderr | grep -E '^[wn]?(files|shards|matrix)=' >> "$GITHUB_OUTPUT"`), 'the plan: the same pick, sized');
  const tj = jobs.slice(jobs.findIndex(l => l.trim() === 'shard:')).map(l => l.trim());
  assert.equal(tj.find(l => l.startsWith('timeout-minutes:')), 'timeout-minutes: 20', 'shard: room for a hub diff (nearly the whole suite)');
  // slop (d3afd1fe): a `run: |` block - the PR head's diff from its merge base with the target, --ci (no machine-only rules)
  const s = jobs.map(l => l.trim()), at = s.indexOf('- name: slop check of the PR\'s diff from its merge base');
  assert.deepEqual(s.slice(at + 1, at + 7), ['env:', 'META_ROOT: ${{ runner.temp }}/norn', 'shell: bash', 'run: |', 'base=$(git merge-base "origin/${{ github.base_ref }}" HEAD)',
    'node engine/bin/norn.mjs slop check --ci --diff "$base..HEAD"']);
  assert.ok(jobs.some(l => l.trim() === 'ref: ${{ github.event.pull_request.head.sha }}'), 'slop checks out the PR head');
  assert.equal(jobs.filter(l => l.trim() === 'fetch-depth: 0').length, 5, 'slop, plan, shard, windows and node26 diff against the base: full history');
  const code = t.split(/\r?\n/).filter(l => !l.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(code, /retry|retries|continue-on-error/i, 'never retries');
});

// NORN-CI-SLOP-BUILD: the slop check reads the code graph (K10), so norn-code must exist in the clone's store before it runs, built by
// Norn's own part build (rustbin ensurePart), never skipped; smoke shares the step pattern for both parts, and so does tests
// (NORN-CI-TESTS-PARTS: its pick can hold the graph tests, slop-lang / slop-kinds, red without norn-code). The cache is keyed by the
// parts' sources (target/ left out), so a PR that does not touch Rust builds nothing.
test('pr.yml: slop, smoke and the test shards build their Rust parts through ensurePart before their check, cached by the parts\' sources', () => {
  const lines = WF('pr.yml').split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#')).map(l => l.trim());
  const job = n => { const i = lines.indexOf(`${n}:`), j = lines.findIndex((l, k) => k > i && /^(slop|smoke|plan|shard|windows|node26|tests):$/.test(l)); return lines.slice(i + 1, j < 0 ? undefined : j); };
  const key = parts => `key: rust-${parts.join('-')}-\${{ runner.os }}-\${{ runner.arch }}-\${{ hashFiles(${parts.map(p => `'engine/${p}-rs/**', '!engine/${p}-rs/target/**'`).join(', ')}) }}`;
  for (const [n, parts, check] of [['slop', ['code'], "- name: slop check of the PR's diff from its merge base"], ['smoke', ['hook', 'code', 'jobguard'], '- name: norn smoke'],
    ['shard', ['hook', 'code', 'jobguard'], "- name: the tests of the changed files, this shard's share (fails only on a red not in tests/KNOWN-REDS.txt)"],
    ['windows', ['hook', 'code', 'jobguard'], "- name: the Windows-sensitive tests of the changed files, this shard's share (fails only on a red not in tests/KNOWN-REDS.txt)"],
    ['node26', ['hook', 'code', 'jobguard'], "- name: the Node-26-only tests of the changed files, this shard's share (fails only on a red not in tests/KNOWN-REDS.txt)"]]) {
    const s = job(n), c = s.indexOf('path: .git/norn/rust/bin'), b = s.findIndex(l => l.startsWith("- name: Norn's Rust parts")), at = s.indexOf(check);
    assert.ok(c > 0 && s[c - 2] === '- uses: actions/cache@v4' && s[c + 1] === key(parts), `${n}: the store's bin/ cached by the parts' sources`);
    assert.ok(b > c && b < at, `${n}: the build step runs after the cache restore, before the check`);
    assert.deepEqual(s.slice(b + 1, b + 5), ['env:', `PARTS: ${parts.join(' ')}`, 'shell: bash', 'run: |'], n);
    const body = s.slice(b + 5, at);
    assert.ok(body.some(l => l === 'import { ensurePart, binOf } from "./engine/lib/rustbin.mjs";') && body.some(l => /ensurePart\(p, /.test(l)), `${n}: Norn's part build`);
    assert.ok(body.some(l => l.includes('process.exit(1)')), `${n}: a part that cannot be had fails the step`);
  }
});

// A workflow-level env (indent 0) or job-level env (indent 4) offers only github, needs, strategy, matrix, vars, secrets and inputs:
// naming runner, job, steps or env there makes GitHub reject the whole file and start nothing (pr.yml from 11-20 to META-PR-YML-ENV).
test('every workflow: no workflow- or job-level env names a context GitHub does not offer there (runner, job, steps, env)', () => {
  const bad = [];
  for (const n of fs.readdirSync(path.dirname(F)).filter(n => /\.ya?ml$/.test(n))) {
    const lines = WF(n).split(/\r?\n/);
    lines.forEach((l, i) => {
      const m = /^( {0}| {4})env:\s*$/.exec(l); if (!m) return;
      if (m[1].length === 4 && lines.slice(0, i).reverse().find(x => /^\S/.test(x) && !x.startsWith('#')) !== 'jobs:') return;
      for (let j = i + 1; j < lines.length; j++) {
        const x = lines[j]; if (!x.trim() || x.trim().startsWith('#')) continue;
        if (x.length - x.trimStart().length <= m[1].length) break;
        if (/\$\{\{[^}]*\b(runner|job|steps|env)\./.test(x)) bad.push(`${n}:${j + 1}: ${x.trim()}`);
      }
    });
  }
  assert.deepEqual(bad, [], 'a workflow- or job-level env names a context it does not have; set it on the step instead');
  // pr.yml's META_ROOT sits inside a step (indent 8 or more), where `runner` exists
  const mr = WF('pr.yml').split(/\r?\n/).filter(l => /^\s*META_ROOT:/.test(l));
  assert.equal(mr.length, 1); assert.match(mr[0], /^ {8,}META_ROOT: \$\{\{ runner\.temp \}\}\/norn$/);
});

test('only pr.yml runs on a pull request (DIR-2: no second job runs the full suite on a PR)', () => {
  const on = fs.readdirSync(path.dirname(F)).filter(n => /\.ya?ml$/.test(n) && block(WF(n), 'on').some(l => /^ {2}pull_request(_target)?:/.test(l)));
  assert.deepEqual(on, ['pr.yml']);
});

test('nightly.yml: cron 06:00 UTC + dispatch; e2e, norn smoke, the load-flaky set 3x on both legs; no retries', () => {
  const t = WF('nightly.yml');
  assert.deepEqual(block(t, 'on').map(l => l.trim()), ['schedule:', "- cron: '0 6 * * *'", 'workflow_dispatch:']);
  const jobs = common(t, 'nightly');
  assert.ok(jobs.includes('run: node --test "tests/e2e/*.test.mjs"'), 'e2e');
  assert.ok(jobs.includes('run: node engine/bin/norn.mjs smoke'), 'norn smoke');
  assert.ok(jobs.some(l => /--test-concurrency=3 tests\/agnostic\.test\.mjs tests\/delegate\.test\.mjs tests\/queue\.test\.mjs \|\| exit 1/.test(l)), 'load-flaky set 3x');
  const code = t.split(/\r?\n/).filter(l => !l.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(code, /retry|retries|continue-on-error/i, 'never retries');
});

// RM-a-91 (MAIL-b-291): a Node-version red shows in CI first. A machine's `norn tests run` gives every test file NODE_OPTIONS=--import
// of the read recorder (testcache.mjs withRecorder), and on Node 26 that import sends `node x.txt` through the ESM loader
// (ERR_UNKNOWN_FILE_EXTENSION); ci-suite adds no recorder, so the job sets NODE_OPTIONS itself, its URL built on the runner.
test('nightly.yml: a node26 job runs the whole suite on Node 26 under the read recorder\'s --import, Rust parts through ensurePart; no retry', () => {
  const t = WF('nightly.yml'), lines = t.split(/\r?\n/), i = lines.indexOf('  node26:');
  assert.ok(i > 0 && lines.indexOf('jobs:') < i, 'a node26 job');
  const e = lines.findIndex((l, k) => k > i && /^ {0,2}\S/.test(l)), j = lines.slice(i + 1, e < 0 ? undefined : e).filter(l => l.trim() && !l.trim().startsWith('#')).map(l => l.trim());
  assert.ok(j.includes('runs-on: ubuntu-latest') && j.includes('timeout-minutes: 60') && !j.some(l => /^(needs|continue-on-error|strategy):/.test(l)), 'ubuntu, 60 min, needs nothing');
  const n = j.indexOf('- uses: actions/setup-node@v4');
  assert.deepEqual(j.slice(n, n + 3), ['- uses: actions/setup-node@v4', 'with:', 'node-version: 26'], 'Node 26');
  const key = WF('ci.yml').split(/\r?\n/).map(l => l.trim()).find(l => l.startsWith('key: rust-hook-code-jobguard-'));
  const c = j.indexOf('path: .git/norn/rust/bin'), b = j.findIndex(l => l.startsWith("- name: Norn's Rust parts"));
  assert.ok(c > n && j[c - 2] === '- uses: actions/cache@v4' && j[c + 1] === key, 'the Rust bin cache, ci.yml shard\'s key');
  assert.ok(b > c && j.slice(b + 1, b + 5).join('|') === 'env:|PARTS: hook code jobguard|shell: bash|run: |' && j.includes('import { ensurePart, binOf } from "./engine/lib/rustbin.mjs";'), 'ensurePart after the cache');
  const sb = j.indexOf('- name: configure the browsers\' SUID sandbox helper (Linux)'), s = j.indexOf('- name: suite on Node 26 under the read recorder (fails only on a red not in tests/KNOWN-REDS.txt)');
  assert.ok(sb > b && s > sb, 'the SUID sandbox step, then the suite');
  const step = j.slice(s + 1), body = step.slice(step.indexOf('run: |') + 1);
  assert.deepEqual(body.slice(0, 3), [`rec=$(node -p "require('url').pathToFileURL('engine/lib/readrec.mjs').href")`, 'export NODE_OPTIONS="--import $rec"', 'node engine/bin/ci-suite.mjs'],
    'NODE_OPTIONS holds the recorder\'s file URL built on the runner, then the whole suite (no shard, no --changed)');
  assert.doesNotMatch(lines.filter(l => !l.trim().startsWith('#')).join('\n'), /retry|retries|continue-on-error/i, 'never retries');
});
