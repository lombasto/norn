// Shared dashboard fixture (S6 tests + S7 UI tests): two projects on temp-dir state, trimmed transcripts, fake platform.
import { AsyncResource } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDashboard } from '../../engine/dash/server.mjs';
import { loadProject } from '../../engine/lib/config.mjs';
import { record } from '../../engine/lib/records.mjs';
import { readingFile, readingStamp } from '../../engine/lib/liveusage.mjs';
import { mkTmp } from './tmp.mjs';
import { timed } from './race.mjs';
export const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ENGINE = path.join(HERE, '..', 'engine');
export const FIX = path.join(HERE, 'fixtures', 'agents');
export const SID = '11111111-2222-4333-8444-555555555555';
export const CSID = '01a18ee7-ebab-72f0-8d34-66a0b62f4a01';
export const budget0 = { max_claude_workers: 2, max_codex: 5, max_astra: 5, max_sol: 5, usage_rate_cap_pct_per_h: 0.43, claude_model: 'claude-opus-5-5',
  claude_effort: 'medium', checkin_model: 'claude-opus-5-5', checkin_effort: 'medium', codex_astra_effort: 'xhigh', codex_sol_effort: 'medium',
  calib_pct: 54, usd_per_pct: 8.18, weekly_stop_pct: 95, reset: '2026-11-04T08:00 local' };
// usage-week S1 (CI 48256110815): budget0's week turns on the RUNNER's Wednesday 08:00 local; a row that reads a figure "of this week" from
// data at now minus something places the week around its data: fixture({ budget: { reset: localReset(t) } }) starts the week at t (the
// budget's 'YYYY-MM-DDTHH:MM local' form, parseReset's: a local wall time, the minute floored)
const p2 = n => String(n).padStart(2, '0');
export const localReset = t => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())} local`; };

// The chat's program in a fixture: the fake chat runs on node and starts; a vendor's CLI never does, it fails as on a CI runner, which has none. With no default the open page of a row with an owner
// line in a thread started the `claude` of PATH, the owner's signed-in one: 173 starts and 5 model turns in 16 days on one PC (22 December). A row with a chat of its own passes chatSpawnFn
export const noVendorCli = (exe, args, opts) => spawn(exe === process.execPath ? exe : path.join(HERE, 'no-vendor-cli'), args, opts);

export function walkFiles(d, out = []) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walkFiles(p, out); else out.push(p); } return out; }

export function projectFile(root, name, extra = {}) {
  const f = path.join(root, 'projects', name + '.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ schema: 1, name, title: name.toUpperCase(), root: path.join(root, 'repo-' + name).replace(/\\/g, '/'),
    ledger: '${root}/progress.md', docs: [{ tab: 'Plan', path: '${root}/PLAN.md' }, { tab: 'Missing', path: '${root}/nope.md' }], policy: { lanes: {} }, ...extra }, null, 2) + '\n');
  fs.mkdirSync(path.join(root, 'repo-' + name), { recursive: true });
  return f;
}

// RM-46 S3: kestrel as a synced project - home a, the bare home (its bare ids stay), with a synthetic copy from home b as the fetch
// writes it (homes/b/: the shared logs + copy/runs.jsonl, copy/deliverables.jsonl): lane b/slop, its open question Q-b-1, a theme RM-b-1
// with item RM-b-2 linking the lane, a running RUN-b-1 on it and DLV-b-1. Written by record() in b's own state dir, so the bytes are real.
export function homeCopy(S, root, t = new Date(Date.now() - 3600e3).toISOString().replace(/\.\d{3}Z$/, 'Z')) {
  fs.writeFileSync(path.join(S, 'home.json'), JSON.stringify({ id: 'a', bare_home: 'a', cut_at: t }) + '\n');
  const B = path.join(root, 'home-b', 'kestrel'), now = () => new Date(t), R = e => record(B, e, { now, views: false });
  fs.mkdirSync(B, { recursive: true });
  fs.writeFileSync(path.join(B, 'home.json'), JSON.stringify({ id: 'b', bare_home: 'a', cut_at: t }) + '\n');
  R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: 'slop' } });
  R({ kind: 'question', ev: 'create', by: 'controller', data: { title: 'pick a slop door', lane: 'slop', options: [{ key: 'a', text: 'one door' }, { key: 'b', text: 'two doors' }], recommend: { key: 'a', why: 'small' } } });
  const th = R({ kind: 'item', ev: 'create', by: 'controller', data: { title: 'Slop', kind: 'theme' } });
  R({ kind: 'item', ev: 'create', by: 'controller', data: { title: 'slop door', kind: 'item', parent: th.id, links: ['lane:slop'] } });
  R({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'slop' } });
  R({ kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'owner/demo', branch: 'norn/b/slop', lane: 'slop', delivers: 'the slop door' } });
  const to = path.join(S, 'homes', 'b');
  for (const [from, rel] of [['home.json', 'home.json'], ['records.jsonl', 'records.jsonl'], ['roadmap.jsonl', 'roadmap.jsonl'], ['runs.jsonl', 'copy/runs.jsonl'], ['deliverables.jsonl', 'copy/deliverables.jsonl']]) {
    fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true }); fs.copyFileSync(path.join(B, from), path.join(to, rel));
  }
  return { B, to };
}
// away-lanes S2: on a synced fixture, home b gets lane ship (a landed DLV: its work is on main) and lane wait (no DLV), copied as the fetch does
export function homeShipped(f) {
  const B = path.join(f.root, 'home-b', 'kestrel'), R = e => record(B, e, { views: false }), to = path.join(f.pa.state, 'homes', 'b');
  for (const name of ['ship', 'wait']) R({ kind: 'lane', ev: 'create', by: 'controller', data: { name } });
  const d = R({ kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'owner/demo', branch: 'norn/b/ship', lane: 'ship', delivers: 'the ship door' } }).id;
  R({ kind: 'deliverable', ev: 'merged', id: d, by: 'controller', data: { how: 'pr', pr: 51 } });
  for (const [from, rel] of [['records.jsonl', 'records.jsonl'], ['deliverables.jsonl', 'copy/deliverables.jsonl']]) fs.copyFileSync(path.join(B, from), path.join(to, rel));
  return { dlv: d };
}

// browser-failfast S3 (CI 48333516819): a browser row that makes its fixture and then opens its page (one const) before its try skips
// f.done() when openPage throws (49 rows in 22 files): the dashboard's server held the file's loop to the 600 s cap after its rows. The
// fixtures made and not yet closed are kept; ONE root `after`, registered at the first fixture() (a file that never makes one waits on
// nothing), closes each still open with its own done() and its bounds, and says so on stderr. The row is already red by its own error:
// the hook adds no red (a close that fails is said on the same line). The AsyncResource is made at import, outside every test: `after`
// called in a row's context would attach to that row, not to the root
const open = new Set(), outside = new AsyncResource('dash-fixture');
let hooked = false;
const cut2 = s => String(s).replace(/(?:file:\/+)?(?:[A-Za-z]:)?[\\/][^\s'"()]*/g, p => p.replace(/^file:\/+/, '').split(/[\\/]+/).filter(Boolean).slice(-2).join('/'));
// the caller's file:line, cut to its last two parts (no home path in a CI log): the first frame outside this helper
const madeAt = () => { const l = new Error().stack.split('\n').slice(1).find(x => !x.includes('dash-fixture.mjs'))?.match(/\(?((?:file:\/+)?[^\s()]+):(\d+):\d+\)?$/); return l ? `${cut2(l[1])}:${l[2]}` : '?'; };
const closeLeft = async () => { for (const x of [...open]) { let why = '';
  try { await x.done(); } catch (e) { why = `; its close failed: ${cut2(String(e?.message ?? e).split('\n')[0])}`; }
  process.stderr.write(`dash-fixture: closed a fixture its row left open (made at ${x.at})${why}\n`); } };

export async function fixture(extra = {}) {
  const at = madeAt(), root = mkTmp('meta-dash-');
  if (!hooked) { hooked = true; outside.runInAsyncScope(() => after(closeLeft)); }
  const pa = loadProject(projectFile(root, 'kestrel', extra.project || {}), { home: root, meta: root });
  const pb = loadProject(projectFile(root, 'other'), { home: root, meta: root });
  fs.writeFileSync(path.join(pa.root, 'progress.md'), Array.from({ length: 30 }, (_, i) => `p${i + 1}`).join('\n') + '\n');
  fs.writeFileSync(path.join(pa.root, 'PLAN.md'), '# Plan\n- step one\n');
  const budgetFile = path.join(root, 'local', 'budget.json');
  fs.mkdirSync(path.dirname(budgetFile), { recursive: true });
  const B = { ...budget0, ...extra.budget };   // extra.budget: fields over budget0 (reset: localReset(t))
  fs.writeFileSync(budgetFile, JSON.stringify(B, null, 2) + '\n');
  const projectsDir = path.join(root, 'claude-projects'), codexDir = path.join(root, 'codex-sessions', '2026', '10', '30');
  fs.cpSync(path.join(FIX, 'claude'), path.join(projectsDir, 'C--fx-wt'), { recursive: true });
  fs.mkdirSync(codexDir, { recursive: true });
  for (const f of fs.readdirSync(path.join(FIX, 'codex'))) fs.copyFileSync(path.join(FIX, 'codex', f), path.join(codexDir, f));
  // records: kestrel has a question blocking lane gen, a lane render whose latest run is codex, a STOPPED unreviewed run, DEC + DIR
  const S = pa.state;
  for (const n of ['gen', 'render', 'seabed']) record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
  record(S, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'choose a relief model', lane: 'gen', options: [{ key: 'a', text: 'wait' }, { key: 'b', text: 'go' }], recommend: { key: 'a', why: 'cheap' }, blocks: ['gen'] } });
  record(S, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'render', question: 'q', choice: 'c', why: 'w' } });
  record(S, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'keep going', via: 'chat' } });
  fs.mkdirSync(path.join(S, 'logs'), { recursive: true });
  const log = path.join(S, 'logs', 'seabed.log');
  fs.writeFileSync(log, Array.from({ length: 230 }, (_, i) => `line ${i + 1}`).join('\n'));
  const clog = path.join(S, 'logs', 'render.log');
  fs.writeFileSync(clog, ['OpenAI Codex', '--------', 'model: gpt-5.4', 'reasoning effort: high', `session id: ${CSID}`, '--------'].join('\n'));
  // the machine's crew: two dwarves by their generated names (the runs name them by id; loadState gives each run its dwarf's name)
  fs.mkdirSync(path.join(path.dirname(S), 'crew'), { recursive: true });
  fs.writeFileSync(path.join(path.dirname(S), 'crew', 'crew.jsonl'), [['harvald-marblekeg', 'Harvald Marblekeg'], ['vondrak-torchgrip', 'Vondrak Torchgrip']]
    .map(([id, name], i) => JSON.stringify({ v: 1, seq: i + 1, at: '2026-10-30T00:00:00Z', id, kind: 'dwarf', ev: 'hire', by: 'launcher', data: { name } }) + '\n').join(''));
  record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'seabed', dwarf: 'harvald-marblekeg', log, session_id: SID } });
  record(S, { kind: 'run', ev: 'end', id: 'RUN-1', by: 'launcher', data: { exit: 0, outcome: 'stopped', why: 'red test' } });
  record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'codex', executor: 'codex-sol', lane: 'render', dwarf: 'vondrak-torchgrip', log: clog, budget_min: 90 } });
  fs.mkdirSync(path.join(S, 'hb'), { recursive: true }); fs.writeFileSync(path.join(S, 'hb', 'RUN-2.hb'), '{}');
  fs.writeFileSync(readingFile(path.dirname(S)), JSON.stringify({ v: 1, at: new Date().toISOString(), stamp: readingStamp(B), weekly: 60, rate: 0.1, cap: 0.43, rateOK: true, models: [], uncalibrated: [], next: null, ...extra.reading }) + '\n');   // extra.reading: fields of the account reading (models: STATUS's model readings)
  record(pb.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'other project question', lane: 'x' } });
  if (extra.synced) homeCopy(S, root);
  const liveUsage = path.join(root, 'live-usage.json');
  fs.writeFileSync(liveUsage, JSON.stringify({ seven_day_pct: 96, at_utc: new Date().toISOString() }));
  const target = path.join(root, 'kestrel-implementer.md'), rules = path.join(root, 'DECISION-RULES.md');
  fs.writeFileSync(target, 'a\nHANDOFF: old <!-- policy:context.implementer -->\nb\n'); fs.writeFileSync(rules, 'D. old <!-- policy:iteration -->\n');
  pa.policy_targets = [target, rules, path.join(root, 'missing.md')];
  const counts = { ticks: 0, intervals: [] };
  const platform = { tick: async () => ({ pid: ++counts.ticks }), setInterval: async m => { counts.intervals.push(m); return { ok: true, interval: 'PT' + m + 'M' }; } };
  const quietFile = path.join(root, 'common-rules.txt'); fs.writeFileSync(quietFile, 'QUIET: no GPU while the owner plays\n');
  const ledgerDir = path.join(root, 'ledger.git');   // RM-46 S3: a synced fixture's ledger (the test builds the repo; nothing is pushed)
  const machine = { home: root, ...(extra.synced ? { ledger: { dir: ledgerDir, state_root: path.dirname(S), remote: 'file:///nowhere-synthetic' } } : {}) };
  const dashOpts = { projects: [pa, pb], machine, budgetFile, platform, projectsDir, codexDir: path.join(root, 'codex-sessions'), liveUsage, quietFile, chatSpawnFn: noVendorCli, ...(extra.dash || {}) };
  let app = createDashboard(dashOpts);
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port, url = `http://127.0.0.1:${port}`;
  // inbox-live S4: the dashboard restarted on the same port and state, as `norn dash restart` does (f.app is the new one)
  // CI-46573686249: a close that does not end fails here with what holds it (and cuts it, so done() still ends) - an await without an
  // end ran the test into its timeout, past its finally: the browser and the server stayed up to the 600 s per-file cap
  // fixture-bounds S1 (CI 47894681053): the feed hub's close waited on a tick or join that never settled - the same hang, one step earlier.
  // It fails in closeMs naming what was open when it began. 15 s: app.close's bound, which drains every read the server has in flight
  // (the feed hub's are one run's log polls); extra.closeMs only shortens it for the fixture's own test
  const closeMs = extra.closeMs ?? 15000;
  const feedsClosed = async step => { const open = `${app.feeds.tailers()} tailer(s) polling, ${app.feeds.clients()} feed client(s)`;
    if (!await timed(app.feeds.close().then(() => true), closeMs, false)) throw new Error(`${step}: the feed hub did not close within ${closeMs / 1000} s: a tick or join still mid-read (${open} when the close began)`); };
  // dash-close-kids S1 (RM-b-107): done() awaited app.close() with no bound - a child whose `close` never came held a file to the cap
  // with no row named. Both fail in closeMs naming the children still in the dashboard's kids, by their command, and the connections,
  // and close the server (its listener would hold the file)
  const appClosed = async step => { if (await timed(app.close().then(() => true), closeMs, false)) return;
    const n = await new Promise(r => app.server.getConnections((e, c) => r(c))), ks = [...app.kids].map(c => cut2([path.basename(c.spawnfile).replace(/\.exe$/i, ''), ...c.spawnargs.slice(1)].join(' ')).slice(0, 80));
    app.server.closeAllConnections(); app.server.close();
    throw new Error(`${step}: the dashboard did not close within ${closeMs / 1000} s: ${ks.length} child(ren) still running (${ks.join('; ') || 'none'}), ${n} connection(s) still open on it`); };
  const restart = async () => { await feedsClosed('restart'); await appClosed('restart');
    app = createDashboard(dashOpts);
    await new Promise((r, j) => { app.server.once('error', j); app.server.listen(port, '127.0.0.1', r); }); };
  // CI-44593815866: one connection per request (agent: false), never a pooled one - this server shares the test's event loop, so a
  // step that stalls it past the server's keep-alive timeout (5 s) left fetch's idle socket due for the server's close: the next request was reset
  const req = (r, o = {}) => new Promise((res, rej) => { const q = http.request(url + r, { agent: false, method: o.method ?? 'GET', headers: o.headers }, x => {
    let t = ''; x.setEncoding('utf8'); x.on('data', c => { t += c; }); x.on('end', () => { try { res({ status: x.statusCode, headers: x.headers, data: JSON.parse(t) }); } catch (e) { rej(e); } }); x.on('error', rej); });
    q.on('error', rej); q.end(o.body); });
  const get = r => req(r);
  const post = (r, b, headers = {}) => req(r, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dash-token': app.token, ...headers }, body: JSON.stringify(b) });
  let closing = null;
  const done = () => closing ??= (async () => { open.delete(left);
    // CI-46277363497: the feed hub's close settles once no tick / join is mid-read under state/ (app.close does not wait for it yet).
    // One that does not settle fails done() after the server is closed (its listener would hold the file to the cap); the read it
    // still holds would fail the rmSync on Windows (EPERM), so the dir is left (a file's after(cleanTmp) removes it). inbox-hang S2 (CI
    // 48201374648, the rmSync EPERM on state/kestrel after both had ended): the stream hub's poll mid-read was not awaited; app.close now awaits it (stream.mjs close)
    // CI-49851104273: an app.close past its bound too (a refresher's road show child on a slow runner) threw its own error and lost the feed hub's: both are named, the hub first
    const e = await feedsClosed('done').then(() => null, x => x), a = await appClosed('done').then(() => null, x => x);
    if (e || a) throw new Error([e, a].filter(Boolean).map(x => x.message).join('; '));
    // CI-51373925819: both had closed and the folder was held for a moment still (a scanner, the browser on its way out). That is no red: this process removes it at its exit (tmp.mjs)
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the exit's */ } })();
  const left = { at, done }; open.add(left);
  return { get app() { return app; }, restart, root, pa, pb, url, ledgerDir, get, post, counts, budgetFile, target, rules, done };
}
