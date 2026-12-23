// S8 + META-GTP-CI 3 CI workflow lint (no actionlint on this machine; Node built-ins only): `norn smoke` runs on Windows and ubuntu on
// a push to main, also on macOS nightly and on demand. A lane branch push must start no hosted run (spending is owner-only).
// META-PR-FAST (RM-29): a pull request runs only pr.yml's fast check; the full suite runs on a push to main and nightly (ci.yml).
// reads: .github/workflows/*, engine/bin/ci-rust.mjs, engine/lib/slop/tools.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';
import { TOOL_SETS, lockHash } from '../engine/lib/slop/toolset.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflows = path.join(REPO, '.github', 'workflows');
const WF = n => fs.readFileSync(path.join(workflows, n), 'utf8');
const CI_RUST = 'node engine/bin/ci-rust.mjs';   // every job's Rust step: Norn's own part build (rustbin ensurePart)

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

function jobLines(t, name) {
  const jobs = block(t, 'jobs'), i = jobs.indexOf(`  ${name}:`);
  assert.ok(i >= 0, `no job ${name}`);
  const end = jobs.findIndex((l, k) => k > i && /^ {2}\S/.test(l));
  return jobs.slice(i + 1, end < 0 ? undefined : end).map(l => l.trim());
}

test('ci.yml: smoke runs on the Rust matrix; a failed leg fails suite (Q-b-218)', () => {
  const t = WF('ci.yml'), smoke = jobLines(t, 'smoke'), suite = jobLines(t, 'suite');
  assert.equal(matrixChoice(t, 'smoke'), matrixChoice(t, 'rust'));
  assert.ok(smoke.includes('fail-fast: false') && smoke.includes('runs-on: ${{ matrix.os }}'));
  assert.ok(smoke.includes('timeout-minutes: 15') && smoke.includes('node-version: 22'));
  assert.deepEqual(smoke.filter(l => l.startsWith('run: ')), ['run: node engine/bin/norn.mjs smoke', 'run: node --test tests/guide.test.mjs']);
  const gate = suite.slice(suite.indexOf('ok=0'), suite.indexOf('exit $ok'));
  assert.ok(gate.includes('if ("${{ needs.smoke.result }}" !== "success") gates.push("smoke");') && gate.includes("process.exit(red);' || ok=1"), 'the join counts smoke even with if: always()');
});

// ---------- ci.yml + nightly.yml on GitHub-hosted runners ----------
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
  assert.deepEqual(block(t, 'jobs').filter(l => /^ {2}\S/.test(l)).map(l => l.trim()), ['rust:', 'shard:', 'smoke:', 'suite:']);
  const at = jobs.indexOf('run: node engine/bin/ci-suite.mjs --shard "${{ matrix.shard }}/${{ matrix.of }}" --json "$RUNNER_TEMP/shard.json" $CENSUS');
  assert.ok(at > 0 && jobs[at - 1] === "CENSUS: ${{ github.event_name == 'workflow_dispatch' && inputs.census && '--census' || '' }}", 'the census only on a dispatch asking for it');
  const up = jobs.indexOf("- name: upload the shard's report");
  assert.deepEqual(jobs.slice(up + 1, up + 6), ['if: always()', 'uses: actions/upload-artifact@v4', 'with:',
    'name: shard-${{ matrix.os }}-${{ matrix.shard }}', 'path: ${{ runner.temp }}/shard.json'], 'each shard report uploaded, red or green');
  assert.ok(up > at);
  const j = jobs.indexOf('suite:');
  assert.equal(jobs.slice(jobs.indexOf('shard:'), j).find(l => l.startsWith('timeout-minutes:')), 'timeout-minutes: 25', 'Q-b-208: a stuck shard ends while its runner answers, with its log');
  assert.deepEqual(jobs.slice(j + 1, j + 3), ['needs: [rust, shard, smoke]', 'if: always()'], 'the join waits for every shard, Rust and smoke, and runs when one failed');
  for (const os of ['windows-latest', 'ubuntu-latest']) {
    const u = jobs.indexOf(`name: ci-times-${os}`);
    assert.ok(u > j && jobs[u + 1] === `path: \${{ runner.temp }}/times/${os}/ci-times.json` && jobs[u - 3] === 'if: always()', `${os}: the times JSON uploaded, red or green`);
  }
  const inp = on.map(l => l.trim()), ci = inp.indexOf('census:');
  assert.deepEqual(inp.slice(ci + 1, ci + 4).filter(l => !l.startsWith('description:')), ['type: boolean', 'default: false']);
});

// DEF1: keep the PowerShell body intact, stopping at the next step or YAML comment.
const shardJob = /^ {2}shard:\r?\n(?: {4}.*\r?\n)*/m;
const first = 'name: Hold Defender versions', last = 'name: Check Defender versions';
const shardSteps = () => WF('ci.yml').match(shardJob)[0].replaceAll('\r', '').split(/^ {6}- /m).slice(1);
function defenderScript(name) {
  const step = shardSteps().find(s => s.startsWith(name + '\n'));
  assert.ok(step, `missing shard step: ${name}`);
  const [head, body] = step.split('        run: |\n');
  assert.deepEqual(head.trim().split('\n').map(l => l.trim()), [name,
    `if: ${name === last ? 'always() && ' : ''}runner.os == 'Windows'`, 'continue-on-error: true', 'shell: powershell']);
  return body.split(/\n {6}\S/)[0].replace(/^ {10}/gm, '');
}

test('ci.yml: hold Defender versions first, before checkout, and check after the suite on Windows', () => {
  const steps = shardSteps(), suite = steps.findIndex(s => s.includes('run: node engine/bin/ci-suite.mjs --shard '));
  assert.equal(steps[0].split('\n')[0], first);
  assert.ok(steps.findIndex(s => s.startsWith('uses: actions/checkout@v4\n')) > 0);
  assert.match(defenderScript(first), /Set-MpPreference -SignatureFallbackOrder FileShares\b/);
  assert.ok(suite > 0 && steps.findIndex(s => s.startsWith(last + '\n')) > suite);
  assert.match(defenderScript(last), /Get-MpComputerStatus/);
});

test('workflows: only ci.yml shard touches Defender; no service or scheduled task changes', () => {
  for (const n of fs.readdirSync(workflows).filter(n => /\.ya?ml$/.test(n))) {
    const t = WF(n);
    assert.doesNotMatch(t, /\b(Stop-Service|Set-Service|Disable-ScheduledTask)\b/i, n);
    assert.doesNotMatch(n === 'ci.yml' ? t.replace(shardJob, '') : t, /\b(Set-MpPreference|Get-MpComputerStatus)\b/i, n);
  }
});

const windows = { skip: process.platform !== 'win32' && 'needs Windows PowerShell 5.1' };
const versions = engine => `product 4.18.1 engine ${engine} signatures 1.2.3`;
const before = versions('1.1.0'), after = versions('1.1.1');
function runDefender(name, { engine = '1.1.0', fail = false, missing = false }, ...expected) {
  const dir = mkTmp('ci-defender-'), file = path.join(dir, 'defender.txt');
  if (name === last && !missing) fs.writeFileSync(file, before + '\r\n');
  // Both functions shadow the cmdlets in the same script, even on the missing-file path.
  const ps = `
    function Get-MpComputerStatus {
      [pscustomobject]@{ AMProductVersion='4.18.1'; AMEngineVersion='${engine}'; AntivirusSignatureVersion='1.2.3' }
    }
    function Set-MpPreference {
      [IO.File]::AppendAllText("$env:RUNNER_TEMP/call.txt", ($args -join ' '))
      ${fail ? "throw 'setting refused'" : ''}
    }
    ${defenderScript(name)}`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
    { windowsHide: true, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: dir } });
  assert.deepEqual([r.status, r.stderr, ...r.stdout.replace(/\r?\n$/, '').split(/\r?\n/)], [0, '', ...expected]);
  if (name === first) {
    assert.equal(fs.readFileSync(path.join(dir, 'call.txt'), 'utf8'), '-SignatureFallbackOrder FileShares');
    assert.equal(fs.readFileSync(file, 'utf8'), before + '\r\n');
  }
}
test('Defender: record versions and select only file shares', windows, () => runDefender(first, {}, before));
test('Defender: keep versions and warn if the preference fails', windows, () =>
  runDefender(first, { fail: true }, before, '::warning::Defender update source: setting refused'));
test('Defender: unchanged', windows, () => runDefender(last, {}, `Defender did not change during the job: ${before}`));
test('Defender: warn with both versions on an engine change', windows, () =>
  runDefender(last, { engine: '1.1.1' }, `::warning::Defender changed during the job: ${before} -> ${after}`));
test('Defender: warn without a baseline', windows, () =>
  runDefender(last, { missing: true }, '::warning::The first step left no Defender versions'));

test('ci.yml: rust runs on Windows and ubuntu on push; schedule and workflow_dispatch add macOS', () => {
  const [push, other] = lists(matrixChoice(WF('ci.yml'), 'rust'));
  assert.deepEqual(push, ['windows-latest', 'ubuntu-latest'], 'push');
  assert.deepEqual(other, ['windows-latest', 'ubuntu-latest', 'macos-latest'], 'schedule and workflow_dispatch');
});

for (const job of ['rust', 'smoke']) test(`ci.yml: the ${job === 'rust' ? 'Rust' : job} gate expects the same legs as the matrix for every event`, () => {
  const t = WF('ci.yml'), suite = t.slice(t.indexOf('\n  suite:'));
  const choice = suite.match(/^ {10}RUST_OS: \$\{\{ (.+) \}\}$/m)?.[1];
  assert.equal(choice, matrixChoice(t, job));
  assert.ok(suite.includes('JSON.parse(process.env.RUST_OS)'));
});

// RM-26 S2 (DEC-a-651): one Rust build per job and one way to build. The parts are built through rustbin ensurePart (cached by their
// sources, as pr.yml) before the suite, so its rustReady builds nothing; norn-code's cargo checks run in ensurePart's target dir; no
// other cargo build; macOS builds norn-code only. ci-shards S1: the cargo checks run once per OS (`rust`); a shard restores the same bin
// cache and its ensurePart builds only on a miss, before its suite.
test('ci.yml: each Rust part is built once per job through ensurePart, and norn-code\'s cargo checks reuse its target dir', () => {
  const t = WF('ci.yml'), s = block(t, 'jobs');
  const key = "key: rust-hook-code-jobguard-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('engine/hook-rs/**', '!engine/hook-rs/target/**', 'engine/code-rs/**', '!engine/code-rs/target/**', 'engine/jobguard-rs/**', '!engine/jobguard-rs/target/**') }}";
  for (const [n, parts, check] of [['rust', "PARTS: ${{ matrix.os == 'macos-latest' && 'code' || 'hook code jobguard' }}", null],
    ['shard', 'PARTS: hook code jobguard', '- name: suite shard (fails only on a red not in tests/KNOWN-REDS.txt)']]) {
    const j = jobLines(t, n), c = j.indexOf('path: .git/norn/rust/bin'), b = j.findIndex(l => l.startsWith("- name: Norn's Rust parts")), at = check ? j.indexOf(check) : Infinity;
    assert.ok(c > 0 && j[c - 2] === '- uses: actions/cache@v4' && j[c + 1] === key, `${n}: the store's bin/ cached by the parts' sources`);
    assert.ok(j.indexOf('- uses: actions/setup-node@v4') < b && j[j.indexOf('- uses: actions/setup-node@v4') + 1] === 'with:', `${n}: node (ensurePart is Node), before the build`);
    assert.ok(b > c && b < at, `${n}: the build step runs after the cache restore, before the suite`);
    assert.deepEqual(j.slice(b + 1, b + 5), ['env:', parts, 'shell: bash', 'run: |'], n);
    const e = j.findIndex((l, k) => k > b && l.startsWith('- ')), body = j.slice(b + 5, e < 0 ? undefined : e);
    assert.ok(body.includes(CI_RUST), `${n}: Norn's part build`);
    const tgt = body.indexOf('export CARGO_TARGET_DIR="$(node --input-type=module -e \'import { targetOf } from "./engine/lib/rustbin.mjs"; console.log(targetOf("code"))\')"');
    if (n === 'rust') assert.ok(tgt > body.indexOf(CI_RUST) && body.slice(tgt + 1).join('\n') === ['cd engine/code-rs', 'cargo test --locked', 'cargo fmt --check', 'cargo clippy --locked --all-targets -- -D warnings'].join('\n'), 'the cargo checks in ensurePart\'s target dir');
    else assert.ok(tgt < 0 && !body.some(l => /^cargo (test|fmt|clippy)/.test(l)), 'a shard runs no cargo check: the gate runs once per OS');
  }
  assert.ok(!s.some(l => /cargo build/.test(l)), 'no second way to build');
});

// RM-5 + SMOKE2: run the join after two green shard joins, including the shell's exit, against a local jobs and annotations API.
test('ci.yml: Rust and smoke warn only for a macOS leg GitHub gave no runner; every other bad end stays red', async ctx => {
  const t = WF('ci.yml'), lines = t.split(/\r?\n/);
  const sj = lines.indexOf('  suite:'), perm = lines.indexOf('    permissions:', sj);
  assert.deepEqual(lines.slice(perm + 1, perm + 4).map(l => l.trim()), ['contents: read', 'actions: read', 'checks: read'], 'suite reads the job list and annotations with the run token');
  const echo = lines.findIndex(l => l.trim() === 'echo "smoke: ${{ needs.smoke.result }}"'), end = lines.indexOf('          exit $ok', echo);
  assert.ok(echo > sj && end > echo && lines.slice(sj, echo).includes('          ok=0'));
  const script = ['ok=0', ...lines.slice(echo, end + 1)].join('\n');
  const [push, other] = lists(lines.slice(sj, echo).find(l => l.trim().startsWith('RUST_OS:')));
  assert.ok(lines.slice(sj, echo).some(l => l.trim() === 'GH_TOKEN: ${{ github.token }}'), 'the run token');
  const macs = JSON.parse(fs.readFileSync(path.join(REPO, 'tests', 'fixtures', 'ci', 'macos-not-acquired.json'), 'utf8')).jobs;
  const ran = (name, conclusion = 'success') => ({ id: name.length, name, status: 'completed', conclusion, steps: [{ name: 'Set up job', conclusion: 'success' }], runner_name: 'GitHub Actions 1' });
  const { default: http } = await import('node:http'), { spawn } = await import('node:child_process');
  let jobs, reads;
  const srv = http.createServer((q, r) => {
    const list = q.url === '/repos/o/r/actions/runs/7/attempts/2/jobs?per_page=100';
    if (list) reads++;
    const body = list && jobs ? { total_count: jobs.length, jobs }
      : macs.some(m => q.url === `/repos/o/r/check-runs/${m.id}/annotations`) ? [{ annotation_level: 'notice', message: 'capacity' }, { annotation_level: 'failure', message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }] : null;
    r.writeHead(body ? 200 : 500, { 'content-type': 'application/json' }).end(JSON.stringify(body || { message: 'down' }));
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const gitBash = path.join(process.env.ProgramFiles || '', 'Git', 'bin', 'bash.exe');
  const bash = process.platform === 'win32' && fs.existsSync(gitBash) ? gitBash : 'bash';
  const gate = (title, records, { rust = 'success', smoke = 'success', os = other }, code, ...messages) => ctx.test(title, async () => {
    jobs = records; reads = 0;
    const sh = script.replaceAll('${{ needs.rust.result }}', rust).replaceAll('${{ needs.smoke.result }}', smoke);
    const p = spawn(bash, ['-ec', sh], { cwd: REPO, windowsHide: true,
      env: { ...process.env, RUST_OS: JSON.stringify(os), GITHUB_API_URL: `http://127.0.0.1:${srv.address().port}`, GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '7', GITHUB_RUN_ATTEMPT: '2', GH_TOKEN: 'x' } });
    let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    const exit = await new Promise((ok, fail) => { p.on('error', fail); p.on('close', ok); });
    assert.deepEqual([exit, ...out.trim().split(/\r?\n/)], [code, `smoke: ${smoke}`, `rust gate (${JSON.stringify(os)}): ${rust}`, ...messages]);
    assert.equal(reads, rust === 'success' && smoke === 'success' ? 0 : 1);
  });
  try {
    const pair = job => push.map(os => ran(`${job} (${os})`));
    const warning = m => `::warning::${m.name}: not run - GitHub gave no runner (The job was not acquired by Runner of type hosted even after multiple attempts)`;
    await gate('both green: no jobs read', null, {}, 0);
    await gate('17 Dec: both macOS jobs not run', [...pair('rust'), ...pair('smoke'), ...macs], { rust: 'abandoned', smoke: 'abandoned' }, 0, ...macs.map(warning));
    for (const [job, mac] of [['rust', macs[0]], ['smoke', macs[1]]]) {
      const legs = pair(job), bad = { [job]: 'failure' }, gap = { [job]: 'abandoned' };
      await gate(`${job}: push expects no macOS`, legs, { ...bad, os: push }, 0);
      await gate(`${job}: otherwise macOS is required`, legs, bad, 1, `${mac.name}: no job record`);
      await gate(`${job}: no runner on macOS`, [...legs, mac], gap, 0, warning(mac));
      await gate(`${job}: macOS ran and failed`, [...legs, ran(mac.name, 'failure')], bad, 1, `${mac.name}: failure`);
      for (const leg of legs) await gate(`${leg.name}: no runner`, [...legs.map(l => l === leg ? { ...mac, name: l.name } : l), ran(mac.name)], gap, 1,
        `${leg.name}: cancelled - no runner, and only macOS may go unchecked`);
      await gate(`${job}: missing ubuntu beside a gap`, [legs[0], mac], gap, 1, `${legs[1].name}: no job record`, warning(mac));
      await gate(`${job}: unreadable jobs`, null, bad, 1, `${job} gate: the job list cannot be read (actions/runs/7/attempts/2/jobs?per_page=100: HTTP 500)`);
    }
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
// parts' sources (target/ left out) and saved on main under that key (the next test), so a PR that does not touch Rust builds nothing.
test('pr.yml: slop, smoke and the test shards build their Rust parts through ensurePart before their check, cached by the parts\' sources', () => {
  const lines = WF('pr.yml').split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#')).map(l => l.trim());
  const job = n => { const i = lines.indexOf(`${n}:`), j = lines.findIndex((l, k) => k > i && /^(slop|smoke|plan|shard|windows|node26|tests):$/.test(l)); return lines.slice(i + 1, j < 0 ? undefined : j); };
  const key = parts => `key: rust-${parts.join('-')}-\${{ runner.os }}-\${{ runner.arch }}-\${{ hashFiles(${parts.map(p => `'engine/${p}-rs/**', '!engine/${p}-rs/target/**'`).join(', ')}) }}`;
  for (const [n, parts, check] of [['slop', ['hook', 'code', 'jobguard'], "- name: slop check of the PR's diff from its merge base"], ['smoke', ['hook', 'code', 'jobguard'], '- name: norn smoke'],
    ['shard', ['hook', 'code', 'jobguard'], "- name: the tests of the changed files, this shard's share (fails only on a red not in tests/KNOWN-REDS.txt)"],
    ['windows', ['hook', 'code', 'jobguard'], "- name: the Windows-sensitive tests of the changed files, this shard's share (fails only on a red not in tests/KNOWN-REDS.txt)"],
    ['node26', ['hook', 'code', 'jobguard'], "- name: the Node-26-only tests of the changed files, this shard's share (fails only on a red not in tests/KNOWN-REDS.txt)"]]) {
    const s = job(n), c = s.indexOf('path: .git/norn/rust/bin'), b = s.findIndex(l => l.startsWith("- name: Norn's Rust parts")), at = s.indexOf(check);
    assert.ok(c > 0 && s[c - 2] === '- uses: actions/cache@v4' && s[c + 1] === key(parts), `${n}: the store's bin/ cached by the parts' sources`);
    assert.ok(b > c && b < at, `${n}: the build step runs after the cache restore, before the check`);
    assert.deepEqual(s.slice(b + 1, b + 5), ['env:', `PARTS: ${parts.join(' ')}`, 'shell: bash', 'run: |'], n);
    const body = s.slice(b + 5, at);
    assert.ok(body.includes(CI_RUST), `${n}: Norn's part build`);
  }
});

// The step calls a file of the repository, so its job has checked it out and set up Node first, on every OS; no workflow holds a build of its own.
test('every workflow: a job that runs ci-rust.mjs has the repository and Node before it; no other part build', () => {
  const at = [];
  for (const f of fs.readdirSync(workflows)) for (const l of block(WF(f), 'jobs')) {
    assert.doesNotMatch(l, /ensurePart\(/, `${f}: a second copy of the build`);
    const n = /^ {2}([\w-]+):$/.exec(l)?.[1], j = n ? jobLines(WF(f), n) : [], b = j.indexOf(CI_RUST);
    if (b < 0) continue;
    at.push(`${f} ${n}`);
    const checkout = j.indexOf('- uses: actions/checkout@v4'), node = j.indexOf('- uses: actions/setup-node@v4');
    assert.ok(checkout >= 0 && checkout < node && node < b, `${f} ${n}: the checkout, then Node, then the build`);
  }
  assert.deepEqual(at, ['ci.yml rust', 'ci.yml shard', 'nightly.yml node26', 'pr.yml slop', 'pr.yml smoke', 'pr.yml shard', 'pr.yml windows', 'pr.yml node26']);
});
// what the script says and how it ends, beside a stand-in for rustbin.mjs (a real part's build and its reasons: rustbin.test.mjs)
test('ci-rust.mjs: a line per part, built or cached; the first part that cannot be had ends the step with its reason; PARTS that names none is an error', () => {
  const t = mkTmp('norn-ci-rust-'), run = (root, PARTS) => spawnSync(process.execPath, [path.join(root, 'engine', 'bin', 'ci-rust.mjs')], { encoding: 'utf8', windowsHide: true, env: { ...process.env, PARTS } });
  assert.equal(run(REPO, ' ').status, 2, 'beside the real rustbin.mjs, which exports what it imports');
  for (const d of ['bin', 'lib']) fs.mkdirSync(path.join(t, 'engine', d), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'engine', 'bin', 'ci-rust.mjs'), path.join(t, 'engine', 'bin', 'ci-rust.mjs'));
  fs.writeFileSync(path.join(t, 'engine', 'lib', 'rustbin.mjs'), `export const binOf = p => 'store/' + p;
export const ensurePart = (p, { err, start }) => { if (p === 'gone') { err('cargo said no'); return { ok: false, why: 'gone cannot build' }; } if (p === 'new') start(); return { ok: true, built: p === 'new' }; };\n`);
  const ok = run(t, 'new old'), bad = run(t, 'old gone new');
  assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /^building new\nnew: store\/new built in \d+\.\d s\nold: store\/old cached in \d+\.\d s\n$/);
  assert.equal(bad.status, 1); assert.match(bad.stderr, /cargo said no\ngone cannot build\n/); assert.match(bad.stdout, /^old: [^\n]+\n$/, 'no part after it');
});
// GitHub gives a pull request its own caches and main's, never another PR's. Two keys of the slop job were saved by no run on main (Dec 2026): each PR built
// norn-code again and installed the tools again, and their copies were 600 of the 650 caches, 9.1 of the 10 GB GitHub keeps.
// steps with a cache: { uses, path, key, if }, per job
const caches = (t, job) => jobLines(t, job).join('\n').split(/^- /m).filter(s => s.startsWith('uses: actions/cache')).map(s => Object.fromEntries(s.trim().split('\n').filter(l => l !== 'with:').map(l => l.match(/^(\w+): (.*)$/).slice(1))));
test('pr.yml: every cache a pull request reads is saved by a job of ci.yml on main, under the same path and key; the tools are only read', () => {
  const pr = WF('pr.yml'), ci = WF('ci.yml'), saved = ['rust', 'shard'].flatMap(j => caches(ci, j));
  let n = 0;
  for (const job of block(pr, 'jobs').filter(l => /^ {2}\S/.test(l)).map(l => l.trim().slice(0, -1))) for (const c of caches(pr, job)) {
    const os = jobLines(pr, job).find(l => l.startsWith('runs-on: ')).slice(9), on = saved.filter(s => s.uses === 'actions/cache@v4' && s.path === c.path && s.key === c.key);
    assert.ok(on.some(s => !s.if || s.if === `matrix.os == '${os}'`), `${job}: no job of ci.yml saves ${c.key} for ${os}`); n++;
    assert.equal(c.uses, c.path.endsWith('/tools') ? 'actions/cache/restore@v4' : 'actions/cache@v4', `${job}: ${c.path}`);
  }
  assert.ok(n >= 6, `the cache steps were read (${n})`);
});
test('ci.yml: the rust job fills the cache of the slop check\'s tools through toolHome and binHome, with every lock its key names; a tool that cannot be had fails the step', () => {
  const t = WF('ci.yml'), j = jobLines(t, 'rust'), at = j.findIndex(l => l.startsWith("- name: the slop check's locked tools")), c = caches(t, 'rust').find(x => x.path.endsWith('/tools'));
  assert.deepEqual(j.slice(at + 1, at + 6), ["if: matrix.os == 'ubuntu-latest'", 'env:', 'META_ROOT: ${{ runner.temp }}/norn', 'shell: bash', 'run: |']);
  assert.equal(c.if, "matrix.os == 'ubuntu-latest'");
  assert.deepEqual([...c.key.matchAll(/'tools\/(\w+)\/([\w.-]+)'/g)].map(m => [m[1], m[2]]), [['lint', 'package-lock.json'], ['ast', 'package-lock.json'], ['gitleaks', 'lock.json']]);
  // its own script on a cache that holds the three sets, then on an empty one (NORN_NO_TOOL_INSTALL: a test installs nothing)
  const script = j.slice(at + 7).join('\n').replace(/'$/, ''), root = mkTmp('ci-tools-'), home = (s, f) => path.join(root, 'state', 'tools', s, lockHash(fs.readFileSync(path.join(TOOL_SETS, s, f))));
  const run = META_ROOT => spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: REPO, encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROOT, NORN_NO_TOOL_INSTALL: '1' } });
  const os = `${process.platform}-${process.arch}`, bin = path.join(home('gitleaks', 'lock.json'), os, JSON.parse(fs.readFileSync(path.join(TOOL_SETS, 'gitleaks', 'lock.json'), 'utf8')).assets[os].bin);
  for (const s of ['lint', 'ast']) fs.mkdirSync(path.join(home(s, 'package-lock.json'), 'node_modules'), { recursive: true });
  fs.mkdirSync(path.dirname(bin), { recursive: true }); fs.writeFileSync(bin, '');
  const ok = run(root);
  assert.deepEqual([ok.status, ok.stdout.trim().split(/\r?\n/)], [0, [`lint: ${home('lint', 'package-lock.json')}`, `ast: ${home('ast', 'package-lock.json')}`, `gitleaks: ${bin}`]], ok.stderr);
  const none = run(mkTmp('ci-tools-'));
  assert.equal(none.status, 1); assert.match(none.stderr, /lint is not in the tool cache/);
});

// A workflow-level env (indent 0) or job-level env (indent 4) offers only github, needs, strategy, matrix, vars, secrets and inputs:
// naming runner, job, steps or env there makes GitHub reject the whole file and start nothing (pr.yml from 11-20 to META-PR-YML-ENV).
test('every workflow: no workflow- or job-level env names a context GitHub does not offer there (runner, job, steps, env)', () => {
  const bad = [];
  for (const n of fs.readdirSync(workflows).filter(n => /\.ya?ml$/.test(n))) {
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
  const on = fs.readdirSync(workflows).filter(n => /\.ya?ml$/.test(n) && block(WF(n), 'on').some(l => /^ {2}pull_request(_target)?:/.test(l)));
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
  assert.ok(b > c && j.slice(b + 1, b + 5).join('|') === 'env:|PARTS: hook code jobguard|shell: bash|run: |' && j.indexOf(CI_RUST) > b, 'ensurePart after the cache');
  const sb = j.indexOf('- name: configure the browsers\' SUID sandbox helper (Linux)'), s = j.indexOf('- name: suite on Node 26 under the read recorder (fails only on a red not in tests/KNOWN-REDS.txt)');
  assert.ok(sb > b && s > sb, 'the SUID sandbox step, then the suite');
  const step = j.slice(s + 1), body = step.slice(step.indexOf('run: |') + 1);
  assert.deepEqual(body.slice(0, 3), [`rec=$(node -p "require('url').pathToFileURL('engine/lib/readrec.mjs').href")`, 'export NODE_OPTIONS="--import $rec"', 'node engine/bin/ci-suite.mjs'],
    'NODE_OPTIONS holds the recorder\'s file URL built on the runner, then the whole suite (no shard, no --changed)');
  assert.doesNotMatch(lines.filter(l => !l.trim().startsWith('#')).join('\n'), /retry|retries|continue-on-error/i, 'never retries');
});
