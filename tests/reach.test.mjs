// remote-header S1 (PLAN section 1, RM-a-112, DIR-a-115): is phone access working? reachOf folds what the dashboard sampled (the
// tailscale CLI's two JSON answers, machine.json dash.remote, the paired devices, the self-probe) into one of twelve states; the header
// icon (shell.mjs renderReach) and the panel (pages/settings.mjs reachPanel, DEC-a-922) draw it. Pure: fixture JSON, no tailscale.
// Q-a-165: no device online is amber at once (no quiet 24 h).
import test from 'node:test';
import assert from 'node:assert/strict';
import { reachOf, statusOf, serveOf } from '../engine/lib/reach.mjs';
import { renderReach } from '../engine/dash/shell.mjs';
import { reachPanel } from '../engine/dash/pages/settings.mjs';

const HOST = 'pc.tail1234.ts.net', LOGIN = 'owner@example.com', AT = Date.parse('2026-12-05T12:00:00Z'), ZERO = '0001-01-01T00:00:00Z';
const peer = (name, o = {}) => ({ DNSName: `${name}.tail1234.ts.net.`, HostName: 'localhost', OS: 'iOS', Online: true, LastSeen: ZERO, UserID: 7, KeyExpiry: '2027-05-01T00:00:00Z', ...o });
const status = (o = {}, peers = { a: peer('iphone-15-pro-max') }) => JSON.stringify({ Version: '1.104.7-t1234', BackendState: 'Running', Health: [],
  Self: { DNSName: `${HOST}.`, Online: true, UserID: 7, KeyExpiry: '2027-05-01T00:00:00Z' }, User: { 7: { LoginName: LOGIN }, 9: { LoginName: 'other@example.com' } }, Peer: peers, ...o });
const serve = (proxy = 'http://127.0.0.1:8737', o = {}) => JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: proxy } } } }, ...o });
const REMOTE = { enabled: true, trust: 'tailscale', hosts: [HOST], logins: [LOGIN] };
// the facts the server hands reachOf: every row passes unless a test changes one
const facts = (o = {}) => ({ remote: REMOTE, port: 8737, exe: '/x/tailscale', status: statusOf(status()), serve: serveOf(serve(), HOST), probe: { ok: true, ms: 120 }, paired: 1, at: AT, ...o });
const state = o => reachOf(facts(o)).state;

test('reachOf: every row of PLAN section 1, first row that applies wins; the tone of each (Q-a-165: no device online is amber)', () => {
  const rows = [
    ['ok', {}, 'ok'],
    ['off', { remote: { ...REMOTE, enabled: false }, serve: serveOf('{}', HOST) }, 'none'],
    ['off', { remote: null, serve: serveOf('{}', HOST), exe: null, status: null }, 'none'],
    ['funnel', { serve: serveOf(serve(undefined, { AllowFunnel: { [`${HOST}:443`]: true } }), HOST) }, 'bad'],
    ['funnel', { remote: null, serve: serveOf(serve(undefined, { AllowFunnel: { [`${HOST}:443`]: true } }), HOST) }, 'bad'],
    ['no-tailscale', { exe: null, status: null, serve: null }, 'warn'],
    ['not-running', { status: null, serve: null }, 'warn'],
    ['not-running', { status: statusOf(status({ BackendState: 'Stopped' })) }, 'warn'],
    ['signed-out', { status: statusOf(status({ BackendState: 'NeedsLogin' })) }, 'warn'],
    ['serve-off', { serve: serveOf('{}', HOST) }, 'warn'],
    ['serve-elsewhere', { serve: serveOf(serve('http://127.0.0.1:3000'), HOST) }, 'warn'],
    ['norn-refuses', { remote: { ...REMOTE, enabled: false } }, 'warn'],
    ['norn-refuses', { remote: { ...REMOTE, hosts: ['old-pc.tail1234.ts.net'] } }, 'warn'],
    ['norn-refuses', { remote: { ...REMOTE, logins: ['someone@example.com'] } }, 'warn'],
    ['no-answer', { probe: { ok: false, ms: 4000, error: 'ENOTFOUND' } }, 'warn'],
    ['no-device', { paired: 0 }, 'warn'],
    ['device-offline', { status: statusOf(status({}, { a: peer('iphone-15-pro-max', { Online: false, LastSeen: '2026-11-25T12:00:00Z' }) })) }, 'warn'],
    ['ok', { status: statusOf(status({}, { a: peer('iphone-15-pro-max', { LastSeen: ZERO }) })) }, 'ok'],
  ];
  for (const [want, o, tone] of rows) { const r = reachOf(facts(o)); assert.equal(r.state, want, JSON.stringify(o).slice(0, 120)); assert.equal(r.tone, tone, want); assert.match(r.words, /^Phone access: /); }
  // the words carry what the owner needs: the expiry, the foreign target, the error, the device and its age
  assert.match(reachOf(facts({ status: statusOf(status({ BackendState: 'NeedsLogin', Self: { DNSName: `${HOST}.`, UserID: 7, KeyExpiry: '2026-12-01T00:00:00Z' } })) })).words, /signed out.*key expired 2026-12-01/);
  assert.match(reachOf(facts({ serve: serveOf(serve('http://127.0.0.1:3000'), HOST) })).words, /127\.0\.0\.1:3000/);
  assert.match(reachOf(facts({ probe: { ok: false, ms: 4000, error: 'ENOTFOUND' } })).words, /ENOTFOUND/);
  const off = reachOf(facts({ status: statusOf(status({}, { a: peer('iphone-15-pro-max', { Online: false, LastSeen: '2026-11-25T12:00:00Z' }) })) }));
  assert.equal(off.words, 'Phone access: on, no device online (iphone-15-pro-max last seen 10 d ago)');
  assert.match(off.sentence, /open the Tailscale app on your phone/i, 'Q-a-165: the amber state says what to do');
  // switched off: row 1 whatever Tailscale does (not installed, not running) - off by choice is no alarm
  assert.equal(state({ remote: null, exe: null, status: null, serve: null }), 'off');
  assert.equal(state({ remote: { ...REMOTE, enabled: false }, status: null, serve: null }), 'off');
  // switched on by Serve alone (a handler on :443) with dash.remote off = Norn refuses, not off
  assert.equal(state({ remote: null }), 'norn-refuses');
  // no logins set: the peers of this PC's own user count
  assert.equal(state({ remote: { ...REMOTE, logins: [] } }), 'ok');
});

test('reachOf: the devices - allowed logins only, no tagged node, the name from DNSName (iOS HostName is localhost), last seen only when offline', () => {
  const peers = { a: peer('iphone-15-pro-max'), b: peer('ipad', { Online: false, LastSeen: '2026-12-05T09:00:00Z', OS: 'iOS' }), c: peer('build-box', { Tags: ['tag:ci'] }),
    d: peer('their-phone', { UserID: 9 }), e: peer('old-laptop', { Online: false, LastSeen: '2026-11-01T00:00:00Z', KeyExpiry: '2026-11-30T00:00:00Z', OS: 'windows' }) };
  const r = reachOf(facts({ status: statusOf(status({}, peers)) }));
  assert.deepEqual(r.devices.map(d => d.name).sort(), ['ipad', 'iphone-15-pro-max', 'old-laptop'], 'tagged and another user\'s peers are left out');
  const by = Object.fromEntries(r.devices.map(d => [d.name, d]));
  assert.equal(by['iphone-15-pro-max'].seen, 'online'); assert.equal(by.ipad.seen, 'last seen 3 h ago'); assert.equal(by['old-laptop'].expired, true); assert.equal(by.ipad.expired, false);
  assert.equal(r.state, 'ok');
  // a peer of the other login counts once it is allowed
  assert.ok(reachOf(facts({ remote: { ...REMOTE, logins: [LOGIN, 'other@example.com'] }, status: statusOf(status({}, peers)) })).devices.some(d => d.name === 'their-phone'));
});

test('reachOf: the chain - a tick or a cross per link, a fix on each cross, the links past the first cross not checked; cloudflare-access: config and the probe only', () => {
  const ok = reachOf(facts());
  assert.deepEqual(ok.chain.map(c => c.id), ['installed', 'signed-in', 'host', 'serve', 'norn', 'answers']);
  assert.ok(ok.chain.every(c => c.ok === true)); assert.match(ok.chain[0].label, /1\.104\.7/); assert.match(ok.chain[1].label, new RegExp(LOGIN)); assert.match(ok.chain[5].label, /120 ms/);
  assert.equal(ok.url, `https://${HOST}/`);
  const so = reachOf(facts({ serve: serveOf('{}', HOST) })), s = so.chain.find(c => c.id === 'serve');
  assert.equal(s.ok, false); assert.match(s.fix, /tailscale serve --bg http:\/\/127\.0\.0\.1:8737/);
  assert.equal(so.chain.find(c => c.id === 'answers').ok, null, 'past the first cross: not checked');
  for (const o of [{ exe: null, status: null }, { status: null }, { status: statusOf(status({ BackendState: 'NeedsLogin' })) }, { remote: { ...REMOTE, hosts: ['old.x'] } }, { probe: { ok: false, error: 'certificate' } }]) {
    const r = reachOf(facts(o)), x = r.chain.find(c => c.ok === false);
    assert.ok(x && x.fix, `${r.state}: the cross has a fix`);
  }
  // rows 2-8 pass and no probe yet: reachOf asks for one (the server probes the address, then folds again)
  assert.equal(reachOf(facts({ probe: undefined })).probe, `https://${HOST}/`); assert.equal(reachOf(facts({ serve: serveOf('{}', HOST), probe: undefined })).probe, null);
  const cf = { remote: { enabled: true, trust: 'cloudflare-access', hosts: ['norn.example.com'] }, exe: null, status: null, serve: null };
  assert.equal(state(cf), 'ok'); assert.equal(reachOf(facts(cf)).devices.length, 0);
  assert.equal(state({ ...cf, remote: { ...cf.remote, hosts: [] } }), 'norn-refuses');
  assert.equal(state({ ...cf, probe: { ok: false, error: '403' } }), 'no-answer');
  assert.deepEqual(reachOf(facts(cf)).chain.map(c => c.id), ['norn', 'answers']);
});

test('statusOf / serveOf: no JSON = null; a Path handler is a foreign target; host unknown = any :443 handler', () => {
  assert.equal(statusOf('not json'), null); assert.equal(statusOf(''), null);
  assert.deepEqual(serveOf('', HOST), { handler: false, proxy: null, funnel: false }, 'tailscale serve status --json prints nothing when Serve is off');
  assert.equal(serveOf(JSON.stringify({ Web: { [`${HOST}:443`]: { Handlers: { '/': { Path: 'C:/site' } } } } }), HOST).proxy, 'C:/site');
  assert.equal(serveOf(serve(), null).handler, true);
  assert.equal(statusOf(status()).version, '1.104.7');
});

test('renderReach: #reach beside the cog - its title and label say the state, each tone its own dot shape, off muted, not sampled yet says so', () => {
  const shapes = new Set();
  for (const o of [{}, { serve: serveOf(serve(undefined, { AllowFunnel: { [`${HOST}:443`]: true } }), HOST) }, { paired: 0 }]) {
    const r = reachOf(facts(o)), h = renderReach(r);
    assert.match(h, /^<button type="button" id="reach" /); assert.ok(h.includes(`aria-label="${r.words}"`) && h.includes(`title="${r.words}"`), r.state);
    assert.match(h, /aria-controls="reach-pop"/); assert.match(h, new RegExp(`tone-${r.tone}`));
    shapes.add(h.match(/<g class="rdot">([^]*?)<\/g>/)[1]);
  }
  assert.equal(shapes.size, 3, 'ok, warn and bad: three dot shapes (never colour alone)');
  const off = renderReach(reachOf(facts({ remote: null, serve: serveOf('{}', HOST) })));
  assert.match(off, /tone-none/); assert.doesNotMatch(off, /class="rdot"/);
  assert.match(renderReach(null), /aria-label="Phone access: not checked yet"/);
  assert.match(renderReach(reachOf(facts()), { open: true }), /aria-expanded="true"/);
});

test('reachPanel: the state, the address, the chain with a fix on each cross, the devices with the offline hint, Check again, Pair a device on the desktop, checked HH:MM:SS', () => {
  const r = reachOf(facts({ status: statusOf(status({}, { a: peer('iphone-15-pro-max', { Online: false, LastSeen: '2026-11-25T12:00:00Z' }) })) }));
  const h = reachPanel(r, { remote: { on: true, viewer: null } });
  assert.match(h, /no device online/); assert.ok(h.includes(`href="https://${HOST}/"`)); assert.match(h, /data-act="reach-check"/); assert.match(h, /data-act="remote-pair"/);
  assert.match(h, /iphone-15-pro-max/); assert.match(h, /last seen 10 d ago/); assert.match(h, /open the Tailscale app on it/);
  assert.match(h, /checked \d\d:\d\d:\d\d/); assert.match(h, /setcat=notify/, 'a link to Settings > Notifications, which keeps Revoke');
  assert.doesNotMatch(h, /data-act="remote-on"/, 'working: nothing to turn on'); assert.match(h, /data-act="remote-off"/);
  const so = reachPanel(reachOf(facts({ serve: serveOf('{}', HOST) })), { remote: { on: true, viewer: null } });
  assert.match(so, /tailscale serve --bg http:\/\/127\.0\.0\.1:8737/, 'the fix on the cross');
  assert.doesNotMatch(reachPanel(reachOf(facts()), { remote: { on: true, viewer: 'dev-0a1b2c3d' } }), /data-act="remote-pair"/, 'a paired phone makes no code');
  assert.doesNotMatch(reachPanel(reachOf(facts({ remote: null, serve: serveOf('{}', HOST) })), { remote: { on: false } }), /data-act="remote-pair"/, 'off: nothing to pair with');
  assert.match(reachPanel(null, {}), /not checked yet/);
});

// ---------- remote-header S2 (PLAN 3.1-3.2): Turn on / Turn off in the panel; the same panel in Settings (with Revoke) ----------
test('reachPanel S2: Turn on when off; disabled with the missing step (PLAN table rows 3-5); Funnel: no Turn on, the command to copy; a paired phone sees both greyed "on the computer only"', () => {
  const off = reachPanel(reachOf(facts({ remote: null, serve: serveOf('{}', HOST) })), { remote: { on: false } });
  assert.ok(off.includes("<button class=\"strong\" data-act=\"remote-on\" data-host=\"pc.tail1234.ts.net\" data-login=\"owner@example.com\" data-proxy=\"\">Turn on</button>"), off); assert.doesNotMatch(off, /data-act="remote-off"/);
  for (const [why, o, fix] of [['not installed', { exe: null, status: null, serve: null }, /Install Tailscale/], ['not running', { status: null, serve: null }, /Start Tailscale/],
    ['signed out', { status: statusOf(status({ BackendState: 'NeedsLogin' })), serve: null }, /Sign in again/]]) {
    const h = reachPanel(reachOf(facts({ remote: null, ...o })), { remote: { on: false } });
    assert.match(h, /data-act="remote-on"[^>]* disabled>Turn on/, why); assert.match(h, new RegExp('Turn on needs this first: ' + fix.source), why);
  }
  const fun = reachPanel(reachOf(facts({ serve: serveOf(serve(undefined, { AllowFunnel: { [`${HOST}:443`]: true } }), HOST) })), { remote: { on: true } });
  assert.doesNotMatch(fun, /data-act="remote-on"/); assert.ok(fun.includes("<code class=\"mono\">tailscale funnel --https=443 off</code>"));
  const away = reachPanel(reachOf(facts({ serve: serveOf(serve('http://127.0.0.1:3000'), HOST) })), { remote: { on: true } });
  assert.ok(away.includes("data-proxy=\"http://127.0.0.1:3000\""), 'row 7: the confirmation names what Serve points at now');
  const phone = reachPanel(reachOf(facts({ remote: { ...REMOTE, enabled: false } })), { remote: { on: false, viewer: 'dev-0a1b2c3d' } });
  assert.match(phone, /data-act="remote-on"[^>]* disabled title="on the computer only">Turn on/); assert.match(phone, /data-act="remote-off" disabled title="on the computer only">Turn off/);
});

test('reachPanel S2: the last switch: its steps with a tick or a cross, the done line with Undo after on only; a failed step says it', () => {
  const r = reachOf(facts()), st = [{ what: 'Serve on', cmd: 'tailscale serve --bg http://127.0.0.1:8737', ok: true, said: 'Available within your tailnet' }, { what: 'Norn accepts the address', cmd: null, ok: true, said: 'machine.json dash.remote' }];
  const on = reachPanel(r, { remote: { on: true }, switched: { ok: true, on: true, steps: st } });
  assert.ok(on.includes("Serve on: tailscale serve --bg http://127.0.0.1:8737")); assert.ok(on.includes("done: phone access turned on</span> <button class=\"lnk\" data-act=\"remote-off\" data-project=\"\">Undo</button>"), 'Undo after on');
  const off = reachPanel(reachOf(facts({ remote: { ...REMOTE, enabled: false }, serve: serveOf('{}', HOST) })), { remote: { on: false }, switched: { ok: true, on: false, steps: st } });
  assert.ok(off.includes("done: phone access turned off</span></p>"), 'off closes a door: no Undo');
  const bad = reachPanel(r, { remote: { on: false }, switched: { ok: false, on: false, steps: [{ what: 'Serve on', cmd: 'tailscale serve --bg x', ok: false, said: 'failed (exit 1): no HTTPS' }] } });
  assert.match(bad, /aria-label="fails"/); assert.ok(bad.includes("not done: failed (exit 1): no HTTPS"));
});

test('reachPanel S2: a paired device is marked by its login only when that login has one device on the tailnet', () => {
  const one = reachOf(facts({ pairedLogins: [LOGIN] }));
  assert.equal(one.devices[0].paired, true); assert.match(reachPanel(one, { remote: { on: true } }), /class="chip ok">paired<\/span>/);
  const two = reachOf(facts({ pairedLogins: [LOGIN], status: statusOf(status({}, { a: peer('iphone-15-pro-max'), b: peer('ipad') })) }));
  assert.deepEqual(two.devices.map(d => d.paired), [false, false], 'two devices of one login: the pairing cannot say which');
  assert.equal(reachOf(facts()).devices[0].paired, false);
});
