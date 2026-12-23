// The cut needs recoverable bytes even when the machine ledger has nothing new to commit. Both remotes are disposable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { syncCut } from '../engine/lib/synccut.mjs';
import { BIG_BYTES, commitLedger, ledgerConfig } from '../engine/lib/ledger.mjs';
import { registerProject } from '../engine/lib/claims.mjs';
import { fedOf } from '../engine/lib/claimsref.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const git = (...args) => execFileSync('git', args, { windowsHide: true, encoding: 'utf8' }).trim();
const opts = { push: false, gc: false };
function rig() {
  const state = mkTmp('meta-cut-backup-', 'demo'), metaRoot = path.dirname(path.dirname(state));
  const machineFile = path.join(metaRoot, 'local', 'machine.json'), root = path.join(metaRoot, 'repo');
  const origin = path.join(metaRoot, 'origin.git'), remote = path.join(metaRoot, 'remote.git');
  for (const d of [origin, remote]) git('init', '-q', '--bare', d);
  git('init', '-q', '-b', 'main', root);
  git('-C', root, 'remote', 'add', 'origin', origin);
  fs.mkdirSync(path.dirname(machineFile));
  const machine = { ledger: { dir: path.join(metaRoot, 'ledger.git'), reviews: path.join(metaRoot, 'reviews'), remote } };
  fs.writeFileSync(machineFile, JSON.stringify(machine));
  const ledger = ledgerConfig(machine, { metaRoot, machineFile });
  fs.writeFileSync(path.join(state, 'PAUSED'), 'drain');
  const file = path.join(state, 'mail.jsonl');
  fs.writeFileSync(file, '{"to":"role:checkin","text":"old"}\r\n');
  const cut = (home = 'a') => syncCut({ state, project: { name: 'demo', root }, home, bare: home === 'a', apply: true, machineFile, ledger, ledgerOpts: opts });
  return { state, machineFile, file, ledger, origin, remote, root, cut };
}

test('a large rewritten log and a renamed result tree are recoverable even when the ledger retains an old blob', () => {
  const { state, file, ledger, origin, cut } = rig();
  const old = commitLedger(ledger, 'small', opts);
  assert.ok(old.sha);
  fs.appendFileSync(file, ' '.repeat(BIG_BYTES));
  assert.ok(commitLedger(ledger, 'large', opts).sha);
  fs.appendFileSync(file, '\n{"to":"role:checkin","text":"new"}\n');
  const bytes = fs.readFileSync(file), result = Buffer.from([0, 255, 13, 10]);
  fs.mkdirSync(path.join(state, 'results', 'RUN-1'), { recursive: true });
  fs.writeFileSync(path.join(state, 'results', 'RUN-1', 'out'), result);
  assert.equal(commitLedger(ledger, 'within the hour', opts).noop, true);
  assert.ok(registerProject(fedOf(ledger), { project: 'demo', repo: origin.split(path.sep).join('/'), bare_home: 'a' }).ok);
  const r = cut('b');
  assert.deepEqual(r.refused, []);
  assert.ok(r.applied && fs.existsSync(path.join(state, 'results', 'RUN-b-1', 'out')));
  assert.ok(r.backup, 'cut applied without a snapshot of the skipped inputs');
  assert.ok(fs.readFileSync(path.join(r.backup, 'state', 'mail.jsonl')).equals(bytes));
  assert.deepEqual(fs.readFileSync(path.join(r.backup, 'state', 'results', 'RUN-1', 'out')), result);
});

test('an exact ledger no-op still permits the cut and preserves the pre-cut bytes', () => {
  const { file, ledger, machineFile, cut } = rig(), bytes = fs.readFileSync(file), machine = fs.readFileSync(machineFile);
  assert.ok(commitLedger(ledger, 'current', opts).sha);
  assert.ok(commitLedger(ledger, 'unchanged', opts).noop);
  const r = cut();
  assert.deepEqual(r.refused, []);
  assert.match(fs.readFileSync(file, 'utf8'), /role:checkin@a/);
  assert.ok(r.backup);
  assert.deepEqual(fs.readFileSync(path.join(r.backup, 'state', 'mail.jsonl')), bytes);
  assert.deepEqual(fs.readFileSync(path.join(r.backup, 'machine.json')), machine);
});

for (const fault of ['unreadable', 'changed']) test(`a planned input becomes ${fault}: no registration, branch move or rewrite`, () => {
  const { state, machineFile, file, ledger, remote, root, cut } = rig();
  git('-C', root, '-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '--allow-empty', '-qm', 'init');
  git('-C', root, 'branch', 'norn/x');
  fs.writeFileSync(path.join(state, 'records.jsonl'), '{"kind":"lane","id":"L:x","data":{}}\n');
  assert.ok(commitLedger(ledger, 'old', opts).sha);
  fs.appendFileSync(file, '\n');
  const machine = fs.readFileSync(machineFile), read = fs.readFileSync;
  let planned = false, r;
  fs.readFileSync = (p, ...args) => {
    if (p !== file) return read(p, ...args);
    if (planned && fault === 'unreadable') throw Object.assign(new Error('EACCES mail.jsonl'), { code: 'EACCES' });
    const bytes = read(p, ...args);
    if (!planned && fault === 'changed') fs.appendFileSync(file, '{"text":"later"}\n');
    planned = true;
    return bytes;
  };
  try { r = cut(); } finally { fs.readFileSync = read; }
  assert.equal(planned, true);
  assert.equal(r.applied, false);
  assert.match(r.refused.join(' '), /mail\.jsonl/);
  assert.equal(git('--git-dir', remote, 'for-each-ref', 'refs/heads/claims'), '');
  assert.equal(git('-C', root, 'branch', '--list', 'norn/*', '--format=%(refname:short)'), 'norn/x');
  assert.deepEqual(read(machineFile), machine);
  assert.ok(!fs.existsSync(path.join(state, 'home.json')));
  assert.doesNotMatch(read(file, 'utf8'), /checkin@a/);
  if (fault === 'changed') assert.match(read(file, 'utf8'), /later/);
});
