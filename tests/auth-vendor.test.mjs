// META-AUTH-VENDOR R1: a vendor outage is not "your login expired". 2026-11-13 09:47-10:19Z: 10 runs ended `auth` on
// "Failed to authenticate. API Error: 403 Attention Required! | Cloudflare" (an edge block during Anthropic's own incident) and the
// owner was told to log in again ~5 times for nothing. Now an auth exit has a class (login | vendor, executors data rows); both hold
// and resume as before; the notice / dashboard row / doctor name the vendor incident (its status page, a fake endpoint here) and say
// no login is needed. auth_line / limit_line keep the matched text with a little context. Temp dirs + a local fake endpoint only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startRun, classifyLimit } from '../engine/lib/runs.mjs';
import { authPatterns, limitPatterns, AUTH_PATTERNS } from '../engine/lib/executors.mjs';
import { classifyAuth, markAuthDown, authNoticeDue, readAuth, loginHolds, authDoctorLines, authRefusal, probeAuth, probeBackoffMs, AUTH_NOTICE_MIN } from '../engine/lib/authguard.mjs';
import { fetchStatusJson, openIncident, vendorIncident, statusSource } from '../engine/lib/vendorstatus.mjs';
import { loadState } from '../engine/lib/records.mjs';
import { tick } from '../engine/lib/tick.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { laneFixture, NOW } from './helpers/lane-fixture.mjs';
import { laneSnap, laneState, laneWorld } from '../engine/lib/lanestate.mjs';
import { waitEndWords } from '../engine/bin/cmd/run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const fixture = n => fs.readFileSync(path.join(HERE, 'fixtures', 'auth', n), 'utf8');
const VENDOR = fixture('vendor-403-checkin-20261113-094900.json');   // the real final of 11-13 09:49Z (ids scrubbed)
const LOGIN = fixture('login-oauth-checkin-20261112-202440.json');   // the real final of 11-12 20:24Z (ids scrubbed)
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 20000) {
  const t0 = performance.now();
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); }
}
function sandbox() {
  const t = mkTmp('meta-authv-');
  const d = { t, state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), notes: path.join(t, 'NOTES.md') };
  for (const k of ['state', 'locks']) fs.mkdirSync(d[k], { recursive: true });
  d.wt = n => { const w = path.join(t, 'wt' + n); fs.mkdirSync(w, { recursive: true }); return w; };
  d.brief = (body, name = 'brief.md') => { const f = path.join(t, name); fs.writeFileSync(f, body); return f; };
  d.runs = () => Object.values(loadState(d.state).items).filter(i => i.kind === 'run');
  d.item = id => loadState(d.state).items[id];
  d.opts = (o = {}) => ({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt(1), notes: d.notes, hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0 }, budget: { max_claude_workers: 2 }, tick: null, ...o });
  d.ended = id => waitFor(() => { const it = d.item(id); return settled(it) && it; });
  return d;
}
// a fake Statuspage endpoint in its own process (the sync probe blocks this one): GET -> body, every request's headers logged
function fakeStatus(t, { body, hang = false } = {}) {
  const log = path.join(t, 'hits.jsonl'), port = path.join(t, 'port');
  const src = `const http=require('http'),fs=require('fs');const s=http.createServer((q,r)=>{fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(q.headers)+'\\n');`
    + `${hang ? '' : `r.writeHead(200,{'content-type':'application/json'});r.end(${JSON.stringify(JSON.stringify(body ?? {}))});`}});`
    + `s.listen(0,'127.0.0.1',()=>fs.writeFileSync(${JSON.stringify(port)},String(s.address().port)));`;
  const p = spawn(process.execPath, ['-e', src], { stdio: 'ignore' });
  return waitFor(() => fs.existsSync(port) && fs.readFileSync(port, 'utf8')).then(n => ({
    url: `http://127.0.0.1:${n}/api/v2/incidents/unresolved.json`,
    hits: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []),
    stop: () => p.kill(),
  }));
}
const INCIDENT_PAGE = { page: { name: 'Claude' }, incidents: [
  { name: 'Elevated errors on claude.ai, Claude Code, and platform.claude.com', status: 'investigating', created_at: '2026-11-13T09:58:58.057Z',
    started_at: '2026-11-13T09:58:58.049Z', resolved_at: null, impact: 'major' }] };

// ---------- the two classes: data rows per harness, the real lines as fixtures ----------
test('auth classes: the 11-13 edge 403 is vendor, the 11-12 OAuth expiry is login; 5xx / overloaded are vendor; rows are data', () => {
  const claude = authPatterns('claude');
  assert.ok(Array.isArray(claude.vendor) && claude.vendor.length, 'claude has a vendor row');
  assert.equal(classifyAuth(VENDOR, claude).cls, 'vendor');
  assert.equal(classifyAuth(LOGIN, claude).cls, 'login');
  assert.equal(classifyAuth(VENDOR, authPatterns('fake')).cls, 'vendor', 'the fake stands in for claude');
  for (const s of ['API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}',
    '"api_error_status":503,"result":"API Error: 503 Service Unavailable"', 'Failed to authenticate. API Error: 502 Bad Gateway', 'Failed to authenticate'])
    assert.equal(classifyAuth(s, claude)?.cls, 'vendor', s);
  for (const s of ['Invalid API key · Please run /login', 'OAuth token revoked · Please run /login', 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error"}}'])
    assert.equal(classifyAuth(s, claude)?.cls, 'login', s);
  for (const s of ['TypeError: boom', 'Claude AI usage limit reached|1762970000', 'the server returned 500 rows'])
    assert.equal(classifyAuth(s, claude), null, s);
  // codex: GUESS vendor rows (no codex edge block seen yet); its login rows stay login
  const codex = authPatterns('codex-sol');
  assert.ok(codex.vendor?.length);
  assert.equal(classifyAuth('stream error: unexpected status 503 Service Unavailable', codex)?.cls, 'vendor');
  assert.equal(classifyAuth('ERROR: Your access token could not be refreshed. Please log out and sign in again.', codex)?.cls, 'login');
  // a project row with only `match` (the old shape) is login
  assert.equal(classifyAuth('custom gone', { match: ['custom gone'] }).cls, 'login');
  // status sources are data: claude = Anthropic's Statuspage, codex = OpenAI's (checked 11-13); the fake never has one
  assert.match(statusSource('claude').url, /^https:\/\/status\.claude\.com\/api\/v2\//);
  assert.equal(statusSource('claude').vendor, 'Anthropic');
  assert.match(statusSource('codex').url, /^https:\/\/status\.openai\.com\/api\/v2\//);
  assert.equal(statusSource('fake'), null, 'tests never reach a real endpoint');
  assert.equal(AUTH_PATTERNS.fake.status, undefined);
});

// ---------- the vendor status: a fake endpoint, short timeout, cached, no credentials ----------
const PAGE = { incidents: [{ name: 'Old', status: 'resolved', started_at: '2026-11-12T08:52:35Z', resolved_at: '2026-11-12T09:25:12Z' }, ...INCIDENT_PAGE.incidents] };
// CI 48390129123: this row read the page through a real request (a node child, 5 s) and went null on a loaded runner. The pick and the
// cache are facts about an answer, so they get the answer through vendorIncident's fetch option: no process, no clock.
test('vendor status: the open incident of a Statuspage answer; resolved ones skipped; cached for the window; cacheOnly never fetches', () => {
  const d = sandbox();
  assert.deepEqual(openIncident(PAGE), { name: 'Elevated errors on claude.ai, Claude Code, and platform.claude.com', since: '2026-11-13T09:58:58.049Z' });
  assert.equal(openIncident({ incidents: [PAGE.incidents[0]] }), null);
  assert.equal(openIncident(null), null);
  const src = { vendor: 'Anthropic', url: 'http://127.0.0.1:9/api/v2/incidents/unresolved.json' }, calls = [];
  const o = { source: src, fetch: u => { calls.push(u); return PAGE; } };
  const now = Date.parse('2026-11-13T10:10:00Z');
  const i1 = vendorIncident(d.state, 'claude', { ...o, now });
  assert.equal(i1.name, PAGE.incidents[1].name);
  assert.deepEqual(calls, [src.url]);
  assert.deepEqual(vendorIncident(d.state, 'claude', { ...o, now: now + 60000 }), i1, 'cached');
  assert.equal(calls.length, 1, 'no second fetch within the cache window');
  assert.deepEqual(vendorIncident(d.state, 'claude', { ...o, now: now + 3600000, cacheOnly: true }), i1, 'cacheOnly: the last answer, never a fetch');
  assert.equal(calls.length, 1);
  assert.deepEqual(vendorIncident(d.state, 'claude', { ...o, now: now + 3600000 }), i1, 'past the window: asked again');
  assert.equal(calls.length, 2);
});

// the one real request: a load-sensitive row (a node child within timeoutMs), so the file runs in ci-suite's SERIAL phase
test('vendor status: a real request to a fake Statuspage endpoint sends no credentials and returns its answer; a hang times out', async () => {
  const d = sandbox();
  const srv = await fakeStatus(d.t, { body: PAGE });
  try {
    assert.deepEqual(fetchStatusJson(srv.url, { timeoutMs: 5000 }), PAGE);
    const h = srv.hits()[0];
    for (const k of ['authorization', 'cookie', 'x-api-key', 'anthropic-api-key']) assert.equal(h[k], undefined, k);
  } finally { srv.stop(); }
  const hang = await fakeStatus(mkTmp('meta-authv-hang-'), { hang: true });
  try {
    const t0 = performance.now();
    assert.equal(fetchStatusJson(hang.url, { timeoutMs: 1500 }), null);
    assert.ok(performance.now() - t0 < 8000, 'short timeout');
  } finally { hang.stop(); }
});

// ---------- the notice per class, one per episode ----------
test('auth notice: vendor class names the incident and says no login; login class is today\'s text; one notice per episode', () => {
  const d = sandbox();
  const t0 = Date.parse('2026-11-13T09:49:29Z');
  markAuthDown(d.state, { harness: 'claude', cls: 'vendor', line: 'Failed to authenticate. API Error: 403 Attention Required! | Cloudflare', run: 'RUN-1', now: t0 });
  assert.equal(readAuth(d.state).claude.cls, 'vendor');
  const inc = { name: 'Elevated errors on claude.ai, Claude Code, and platform.claude.com', since: '2026-11-13T09:58:58.049Z' };
  const n = authNoticeDue(d.state, { now: t0 + 11 * 60000, incident: () => inc, held: () => 3 });
  assert.ok(n);
  assert.equal(n.body.split('. Norn')[0], `Anthropic reports an incident: ${inc.name} (since 09:58Z)`);
  assert.match(n.body, /Norn holds 3 runs and resumes them when it clears\. You do NOT need to log in\./);
  assert.doesNotMatch(`${n.title} ${n.body}`, /login has expired|run claude auth login/);
  assert.equal(authNoticeDue(d.state, { now: t0 + 30 * 60000, incident: () => inc, held: () => 3 }), null, 'one per episode');
  // no incident on the status page (yet / unreachable): still a vendor notice, never "log in"
  const e = sandbox();
  markAuthDown(e.state, { harness: 'claude', cls: 'vendor', line: 'API Error: 529 Overloaded', run: 'RUN-1', now: t0 });
  const m = authNoticeDue(e.state, { now: t0 + 11 * 60000, incident: () => null, held: () => 1 });
  assert.match(m.body, /You do NOT need to log in\./);
  assert.match(m.body, /Norn holds 1 run and/);
  assert.match(m.body, /09:49Z/);
  // login class: today's text
  const f = sandbox();
  markAuthDown(f.state, { harness: 'claude', line: 'Failed to authenticate: OAuth session expired', run: 'RUN-1', now: t0 });
  const l = authNoticeDue(f.state, { now: t0 + 11 * 60000, incident: () => { throw new Error('a login episode never asks the status page'); } });
  assert.match(l.title, /the claude login has expired - run claude auth login/);
});

test('dashboard row + doctor: a vendor hold says the incident and no login; a login hold names the command', () => {
  const d = sandbox();
  markAuthDown(d.state, { harness: 'fake', cls: 'vendor', line: 'Attention Required! | Cloudflare', run: 'RUN-1', now: Date.parse('2026-11-13T09:49:29Z') });
  const runs = [{ id: 'RUN-2', kind: 'run', state: 'queued', data: { executor: 'fake' } }];
  const [h] = loginHolds(d.state, runs, { incident: () => ({ name: 'Elevated errors', since: '2026-11-13T09:58:58Z' }) });
  assert.equal(h.cls, 'vendor');
  assert.match(h.title, /Elevated errors/);
  assert.match(h.title, /no login needed|do NOT need to log in/i);
  assert.doesNotMatch(h.title, /Log in/);
  const dl = authDoctorLines(d.state, { incident: () => null });
  assert.equal(dl.length, 1);
  assert.equal(dl[0].level, 'note');
  assert.match(dl[0].text, /You do NOT need to log in/);
  const e = sandbox();
  markAuthDown(e.state, { harness: 'fake', line: 'OAuth session expired', run: 'RUN-1' });
  const [g] = loginHolds(e.state, runs);
  assert.equal(g.cls, 'login');
  assert.match(g.title, /^Log in to fake again: run claude auth login/);
  const el = authDoctorLines(e.state);
  assert.equal(el[0].level, 'bad');
  assert.match(el[0].text, /claude auth login/);
  assert.deepEqual(authDoctorLines(sandbox().state), [], 'no episode: nothing to say');
});

// ---------- LC1: the 2026-12-14 expired login (04:04Z, 14.5 h read as a vendor outage) ----------
// the CLI's own words, quoted whole (public wording)
const EXPIRED = 'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again, or use `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN for unattended jobs';
const T14 = Date.parse('2026-12-14T04:04:00Z');
const vendorEp = d => markAuthDown(d.state, { harness: 'fake', cls: 'vendor', line: 'Failed to authenticate', run: 'RUN-1', now: T14 });
// a vendor episode whose probe the CLI answers "logged out" (decision 3)
const reclassed = d => { vendorEp(d); return authRefusal(d.state, 'fake', { now: T14 + probeBackoffMs(0), probe: () => false }); };
test('LC1 (a) the 12-14 text is login; the 11-12 text login, the 11-13 edge text vendor, a bare "Failed to authenticate" vendor, no signature null', () => {
  const claude = authPatterns('claude');
  assert.equal(classifyAuth(EXPIRED, claude)?.cls, 'login');
  for (const s of ['this login reached its time limit', 'Failed to authenticate. Run `claude auth login` to sign in again']) assert.equal(classifyAuth(s, claude)?.cls, 'login', s);
  assert.equal(classifyAuth(LOGIN, claude)?.cls, 'login');
  assert.equal(classifyAuth(VENDOR, claude)?.cls, 'vendor');
  assert.equal(classifyAuth('Failed to authenticate', claude)?.cls, 'vendor');
  assert.equal(classifyAuth('TypeError: boom', claude), null);
});
test('LC1 (b) a vendor episode whose probe says logged out becomes a login episode: same since, line, run; one more try', () => {
  const d = sandbox(), before = vendorEp(d), at = T14 + probeBackoffMs(0);
  assert.match(authRefusal(d.state, 'fake', { now: at, probe: () => false }), /^auth: fake login down since /);
  const e = readAuth(d.state).fake;
  assert.deepEqual({ cls: e.cls, reclassed: e.reclassed, since: e.since, line: e.line, run: e.run, tries: e.tries },
    { cls: 'login', reclassed: new Date(at).toISOString(), since: before.since, line: before.line, run: 'RUN-1', tries: before.tries + 1 });
});
test('LC1 (c) no answer (null) changes no class; a login episode stays login on false and on null', () => {
  const d = sandbox(), at = T14 + probeBackoffMs(0);
  vendorEp(d);
  assert.match(authRefusal(d.state, 'fake', { now: at, probe: () => null }), /^auth: fake vendor outage since .*probe failed \(1\)/);
  const e = readAuth(d.state).fake;
  assert.deepEqual([e.cls, e.tries, e.reclassed, Date.parse(e.next_probe)], ['vendor', 1, undefined, at + probeBackoffMs(1)]);
  for (const ans of [false, null]) {
    const l = sandbox();
    markAuthDown(l.state, { harness: 'fake', line: 'OAuth session expired', run: 'RUN-1', now: T14 });
    assert.match(authRefusal(l.state, 'fake', { now: at, probe: () => ans }), /^auth: fake login down since /);
    const x = readAuth(l.state).fake;
    assert.deepEqual([x.cls, x.tries, x.reclassed], ['login', 1, undefined], String(ans));
  }
});
test('LC1 (d) after the reclass the doctor line is bad and names the command; the dashboard hold says log in', () => {
  const d = sandbox();
  reclassed(d);
  const [dl] = authDoctorLines(d.state, { incident: () => null });
  assert.equal(dl.level, 'bad');
  assert.match(dl.text, /run: claude auth login/);
  const [h] = loginHolds(d.state, [{ id: 'RUN-2', kind: 'run', state: 'queued', data: { executor: 'fake' } }], { incident: () => null });
  assert.equal(h.cls, 'login');
  assert.match(h.title, /^Log in to fake again: run claude auth login/);
});
test('LC1 (e) a vendor notice, then the reclass: the login notice goes once', () => {
  const d = sandbox(), at = T14 + AUTH_NOTICE_MIN * 60000 + 60000;
  vendorEp(d);
  assert.equal(authNoticeDue(d.state, { now: at, incident: () => null, held: () => 1 })?.cls, 'vendor');
  authRefusal(d.state, 'fake', { now: at, probe: () => false });
  const n = authNoticeDue(d.state, { now: at + 60000, incident: () => null });
  assert.equal(n?.cls, 'login');
  assert.match(n.title, /the fake login has expired - run claude auth login/);
  assert.equal(authNoticeDue(d.state, { now: at + 120000, incident: () => null }), null, 'once');
});
// the row gives probeAuth its command through the spec's `auth` entry, which replaces the executor's row (authPatterns(executor, { auth }))
test('LC1 (f) probeAuth: true = logged in, false = the CLI says logged out, null = no answer (no JSON, no exe)', () => {
  const t = mkTmp('meta-authv-probe-');
  let n = 0;
  const ask = (probe, exe = process.execPath) => probeAuth({ executor: 'fake', exe, auth: { match: [], probe } });
  const script = src => { const f = path.join(t, `p${n++}.js`); fs.writeFileSync(f, src); return f; };
  const json = src => ask({ args: [script(src)], json: 'loggedIn' }), plain = src => ask({ args: [script(src)] });
  assert.equal(json(`console.log('{"loggedIn":true}')`), true);
  assert.equal(json(`console.log('{"loggedIn":false}'); process.exit(1)`), false);
  assert.equal(json(`console.log('Not logged in')`), null);
  assert.equal(ask({ args: ['auth', 'status', '--json'], json: 'loggedIn' }, path.join(t, 'no-such-cli.exe')), null);
  assert.equal(ask({ args: ['auth', 'status'] }, path.join(t, 'no-such-cli.exe')), null);
  assert.equal(plain('process.exit(0)'), true);
  assert.equal(plain('process.exit(3)'), false);
});

// ---------- LC2 (DEC-b-786): an open episode's class words the runs that ended auth; a login episode never turns back ----------
// lane x on executor fake (its harness fake, its login claude auth login): RUN-1 ended auth as vendor, RUN-2 its re-queue (no walk row)
const ended = (requeue = false) => laneFixture(b => { b.lane('x'); const r1 = b.run('x', null, { h: -1, data: { executor: 'fake' } }); b.end(r1, 'auth', -0.5, { exit: 1, auth_class: 'vendor' }); if (requeue) b.queue('x', { data: { executor: 'fake', requeue_of: r1 }, h: -0.4 }); });
const laneSays = fx => { const s = laneState(laneSnap(laneWorld(fx.state, { now: NOW, policy: fx.world.policy }), 'x')); return [s.reason, s.who]; };
const waitSays = fx => waitEndWords(fx.state, loadState(fx.state).items['RUN-1'], 'fake');
test('LC2 (a) a run ended vendor, the open episode reclassed login: the lane says the login, with the command', () => {
  const fx = ended(); reclassed(fx);
  assert.deepEqual(laneSays(fx), ['RUN-1 failed: login needed - run `claude auth login`', 'you']);
});
test('LC2 (b) its re-queue with no walk row: held for the login, with the command', () => {
  const fx = ended(true); reclassed(fx);
  assert.deepEqual(laneSays(fx), ['Queued: RUN-2 (stage S1), held for login (RUN-1 exited: auth) - run `claude auth login`', 'you']);
});
test('LC2 (c) norn run --wait: the login is down, not "not the login"', () => {
  const fx = ended(); reclassed(fx);
  assert.equal(waitSays(fx), 'exited: auth - the login is down: run claude auth login (held runs resume by themselves)');
});
test('LC2 (d) no open episode (none, or its probe passed): the three places word the run by its own auth_class', () => {
  for (const open of [false, true]) {
    const fx = ended(), fq = ended(true);
    if (open) for (const d of [fx, fq]) { reclassed(d); authRefusal(d.state, 'fake', { now: T14 + probeBackoffMs(0) + probeBackoffMs(1), probe: () => true }); }
    assert.deepEqual(laneSays(fx), ['RUN-1 failed: a vendor outage, no login needed', 'Norn'], String(open));
    assert.deepEqual(laneSays(fq), ['Queued: RUN-2 (stage S1), held for a vendor outage (RUN-1 exited: auth), no login needed', 'Norn'], String(open));
    assert.equal(waitSays(fx), 'exited: auth - a vendor outage, not the login (held runs resume by themselves; no login needed)', String(open));
  }
});
test('LC2 (e) a vendor-class failure on an open login episode keeps it login, since unchanged; a reclassed one keeps its reclassed time', () => {
  const d = sandbox(), first = markAuthDown(d.state, { harness: 'fake', line: 'OAuth session expired', run: 'RUN-1', now: T14 });
  const e = markAuthDown(d.state, { harness: 'fake', cls: 'vendor', line: 'Failed to authenticate', run: 'RUN-2', now: T14 + 60000 });
  assert.deepEqual([e.cls, e.since], ['login', first.since]);
  const r = sandbox(); reclassed(r);
  const was = readAuth(r.state).fake, x = markAuthDown(r.state, { harness: 'fake', cls: 'vendor', line: 'Failed to authenticate', run: 'RUN-3', now: T14 + 600000 });
  assert.deepEqual([x.cls, x.since, x.reclassed], ['login', was.since, was.reclassed]);
});
test('LC2 (f) probeAuth json: only the field exactly false is false; absent or not a boolean is no answer (null)', () => {
  const t = mkTmp('meta-authv-probe2-');
  const json = (out, n) => { const f = path.join(t, `q${n}.js`); fs.writeFileSync(f, `console.log('${out}')`); return probeAuth({ executor: 'fake', exe: process.execPath, auth: { match: [], probe: { args: [f], json: 'loggedIn' } } }); };
  assert.deepEqual(['{"loggedIn":false}', '{}', '{"loggedIn":"no"}', '{"loggedIn":true}'].map(json), [false, null, null, true]);
});

// ---------- the run: a vendor exit holds and resumes as a login exit does ----------
test('auth exit, vendor class: outcome auth with auth_class vendor, gate marked vendor, re-queued and held', async () => {
  const d = sandbox();
  const r = startRun(d.opts({ brief: d.brief('mode: crash\nsay: Failed to authenticate. API Error: 403 Attention Required! | Cloudflare\nresumed_mode: done\n') }));
  const it = await d.ended(r.run);
  assert.equal(it.end.outcome, 'auth');
  assert.equal(it.end.auth_class, 'vendor');
  assert.match(it.end.auth_line, /Attention Required/);
  assert.equal(readAuth(d.state).fake.cls, 'vendor');
  const rq = await waitFor(() => d.runs().find(x => x.data.requeue_of === r.run));
  assert.equal(rq.state, 'queued', 'held like a login exit');
});

test('tick: a vendor episode holds the check-in and sends the vendor notice once, counting the held runs (no real endpoint)', () => {
  const d = sandbox();
  const root = d.wt('root');
  const project = { name: 'demo', root, state: d.state, ledger: path.join(d.t, 'progress.md'), briefs_dir: d.t, checkin: { cwd: root } };
  const fixtureB = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), 'utf8').replace(/^﻿/, ''));
  const o = { project, machine: { claude: { exe: 'x', projects_dir: path.join(d.t, 'none') } }, budget: { ...fixtureB, max_claude_workers: 1, calib_time_utc: new Date().toISOString() },
    budgetFile: path.join(d.t, 'budget.json'), reason: 'test', dry: true, hbMs: 150, staleMs: 3000, fakeMs: 200 };
  markAuthDown(d.state, { harness: 'fake', cls: 'vendor', line: 'Failed to authenticate. API Error: 403 Attention Required! | Cloudflare', run: 'RUN-0', now: Date.now() - 11 * 60000 });
  const e = readAuth(d.state);
  e.fake.next_probe = new Date(Date.now() + 3600000).toISOString();
  fs.writeFileSync(path.join(d.t, 'state', 'auth-down.json'), JSON.stringify(e));
  const q = startRun(d.opts({ brief: d.brief('mode: done\n', 'q.md'), lane: 'q', queue: true }));
  assert.equal(q.queued, true);
  assert.match(q.why, /^auth: fake vendor outage since/);
  const r1 = tick(o);
  assert.equal(r1.code, 0, r1.msg);
  assert.equal(r1.notice?.cls, 'vendor');
  assert.match(r1.notice.body, /Norn holds 1 run and resumes them when it clears\. You do NOT need to log in\./);
  assert.doesNotMatch(`${r1.notice.title} ${r1.notice.body}`, /auth login/);
  assert.equal(tick(o).notice, undefined, 'once');
});
