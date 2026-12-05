// RM-a-73: the dashboard re-reads a registered project's project.json when it changes on disk (an `adopt apply` from the CLI, a docs key
// added by hand), not only when local/machine.json changes or after its own writes - a stale Set it would overwrite the real gate.
// The dash fixture's two projects, registered in a machine.json under its root by a second dashboard with that metaRoot; the check rides
// GET /api/projects, where machine.json's is checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { createDashboard } from '../engine/dash/server.mjs';

const fwdp = p => p.replace(/\\/g, '/');
const json = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const put = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n');
/** the fixture plus a dashboard on its root as META_ROOT, machine.json registering kestrel and other */
async function registered() {
  const f = await fixture(), mf = path.join(f.root, 'local', 'machine.json');
  put(mf, { schema: 1, home: fwdp(f.root), claude: { exe: 'claude', config_dir: fwdp(path.join(f.root, 'cfg')), projects_dir: fwdp(path.join(f.root, 'claude-projects')) }, node: 'node',
    scheduler: { kind: 'cron', name: 'norn', interval_min: 30 }, dash: { port: 0, bind: '127.0.0.1' }, projects: [{ name: 'kestrel', config: fwdp(f.pa.file) }, { name: 'other', config: fwdp(f.pb.file) }] });
  const app = createDashboard({ projects: [f.pa, f.pb], machine: { home: f.root }, metaRoot: f.root, budgetFile: f.budgetFile, platform: { tick: async () => ({ pid: 1 }), setInterval: async () => ({ ok: true }) },
    projectsDir: path.join(f.root, 'claude-projects'), codexDir: path.join(f.root, 'codex-sessions'), artDir: path.join(f.root, 'art') });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${app.server.address().port}`, get = async r => { const x = await fetch(url + r); const d = await x.json(); assert.ok(x.ok, `${r}: ${x.status} ${d.error}`); return d; };
  return { f, mf, get, done: async () => { await app.feeds.close(); await app.close(); await f.done(); } };
}
// a write that moves the file's mtime:size (a same-millisecond rewrite of the same length is what the signature cannot see)
const later = async () => new Promise(r => setTimeout(r, 20));

test('a project.json changed on disk by another process (merge.gate.cmd set) shows on the next request without touching machine.json', async () => {
  const d = await registered();
  try {
    assert.deepEqual((await d.get('/api/projects')).projects.map(p => p.name), ['kestrel', 'other']);
    assert.equal((await d.get('/api/strip?project=kestrel')).setup.gate, null, 'not gated yet');
    const m0 = fs.statSync(d.mf).mtimeMs;
    await later(); put(d.f.pa.file, { ...json(d.f.pa.file), merge: { gate: { cmd: 'cargo test' } } });   // norn adopt apply, from the CLI
    await d.get('/api/projects');
    assert.equal((await d.get('/api/strip?project=kestrel')).setup.gate, 'cargo test', 'the gate on disk, not the stale copy');
    assert.equal(fs.statSync(d.mf).mtimeMs, m0, 'machine.json untouched');
  } finally { await d.done(); }
});

test('a docs key added to project.json by hand shows on the Docs page data on the next request', async () => {
  const d = await registered();
  try {
    await d.get('/api/projects');
    const tabs = async () => (await d.get('/api/docs?project=kestrel')).groups.flatMap(g => g.rows.map(r => r.name));
    assert.ok(!(await tabs()).includes('Notes'));
    fs.writeFileSync(path.join(d.f.pa.root, 'NOTES.md'), '# Notes\n');
    const p = json(d.f.pa.file);
    await later(); put(d.f.pa.file, { ...p, docs: [...p.docs, { tab: 'Notes', path: '${root}/NOTES.md' }] });
    await d.get('/api/projects');
    assert.ok((await tabs()).includes('Notes'), JSON.stringify(await tabs()));
  } finally { await d.done(); }
});

test('no change on disk: no reload (the signature is stable)', async () => {
  const d = await registered(), f = d.f.pa.file, T = 1.7e9;   // whole seconds: an mtime restored exactly
  try {
    fs.utimesSync(f, T, T);
    await d.get('/api/projects');
    // a rewrite that keeps mtime:size is invisible by design, so the copy loaded first stays: nothing re-read it
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"KESTREL"', '"KESTRAL"')); fs.utimesSync(f, T, T);
    for (let i = 0; i < 3; i++) assert.equal((await d.get('/api/projects')).projects.find(p => p.name === 'kestrel').title, 'KESTREL', 'same mtime:size: no reload');
  } finally { await d.done(); }
});
