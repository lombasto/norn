// remote-header S1 (PLAN section 1, RM-a-112, DIR-a-115): is phone access working? One pure fold, reachOf, over what the dashboard
// sampled - `tailscale status --json` (statusOf), `tailscale serve status --json` (serveOf), machine.json dash.remote, the paired
// devices and one self-probe of the address - into one of twelve states, the first row that applies winning. The server collects the
// facts (server.mjs the reach sampler, at most once a minute while a page is open); the header icon and the panel only draw the answer.
// Q-a-165 (owner): on with no device online is amber at once, no quiet 24 h. Read-only: nothing here runs or changes anything.
import { ageOf } from './codecard.mjs';

const ZERO = /^0001-/;   // an online peer's LastSeen is the zero time: "last seen" is said only when it is offline
const SIGNED_OUT = ['NeedsLogin', 'NeedsMachineAuth'];
const bare = d => String(d ?? '').replace(/\.$/, '').toLowerCase();
const json = text => { if (!String(text ?? '').trim()) return {}; try { const j = JSON.parse(text); return j && typeof j === 'object' ? j : null; } catch { return null; } };

/** `tailscale status --json` text -> { backend, version, host, login, user, key_expiry, peers: [{ name, os, online, last_seen, login, user,
 *  key_expiry, tagged }] }, or null (no JSON: not running). A peer's name is the first label of its DNSName (iOS says HostName localhost). */
export function statusOf(text) {
  const j = String(text ?? '').trim() ? json(text) : null;
  if (!j) return null;
  const users = j.User ?? {}, loginOf = id => users[String(id)]?.LoginName?.toLowerCase() ?? null;
  const peers = Object.values(j.Peer ?? {}).map(p => ({ name: bare(p.DNSName).split('.')[0] || String(p.HostName ?? '?'), os: String(p.OS ?? ''), online: p.Online === true,
    last_seen: p.LastSeen && !ZERO.test(p.LastSeen) ? p.LastSeen : null, login: loginOf(p.UserID), user: p.UserID ?? null, key_expiry: p.KeyExpiry ?? null, tagged: Array.isArray(p.Tags) && p.Tags.length > 0 }));
  return { backend: j.BackendState ?? null, version: String(j.Version ?? '').split('-')[0] || null, host: bare(j.Self?.DNSName) || null, login: loginOf(j.Self?.UserID),
    user: j.Self?.UserID ?? null, key_expiry: j.Self?.KeyExpiry ?? null, peers };
}
/** `tailscale serve status --json` text + this PC's host -> { handler (a "/" handler on <host>:443), proxy (where it points: Proxy, else
 *  Path), funnel (AllowFunnel on it) }; host null (status unread) = any :443 web entry. Serve off prints nothing or {}. null = no JSON. */
export function serveOf(text, host) {
  const j = json(text);
  if (!j) return null;
  const keys = Object.keys(j.Web ?? {}).filter(k => (host ? k.toLowerCase() === `${host}:443` : k.endsWith(':443')));
  const h = keys.map(k => j.Web[k]?.Handlers?.['/']).find(Boolean) ?? null;
  const fk = Object.keys(j.AllowFunnel ?? {}).filter(k => (host ? k.toLowerCase() === `${host}:443` : k.endsWith(':443')));
  return { handler: !!h, proxy: h ? h.Proxy ?? h.Path ?? (h.Text !== undefined ? 'a fixed text' : '?') : null, funnel: fk.some(k => j.AllowFunnel[k] === true) };
}

// the icon's words per state (after "Phone access: ") and the panel's one sentence
const SENT = {
  off: 'Off: this dashboard answers on this computer only. Turn it on here (or norn remote setup --apply).',
  funnel: 'Tailscale Funnel puts this address on the public internet. Norn refuses those requests, but turn Funnel off: tailscale funnel --https=443 off.',
  'no-tailscale': 'Phone access is switched on but Tailscale is not on this PC. Install it from https://tailscale.com/download (Norn never installs it).',
  'not-running': 'Tailscale is installed but not running. Open the Tailscale app on this PC and connect.',
  'signed-out': 'Tailscale on this PC is signed out. Sign in again in the Tailscale app on this PC.',
  'serve-off': 'Tailscale runs, but nothing serves this dashboard to your tailnet.',
  'serve-elsewhere': 'Tailscale Serve sends the address to something other than this dashboard.',
  'norn-refuses': 'Serve reaches this dashboard, but Norn refuses the address (machine.json dash.remote).',
  'no-answer': 'Everything is set up on this PC, but the address does not answer it.',
  'no-device': 'Phone access works on this PC; no device is paired yet. Pair a device below, then open the address on it.',
  'device-offline': 'Phone access works on this PC, but none of your devices is on your tailnet now: open the Tailscale app on your phone and switch it on.',
  ok: 'Phone access works: open the address on your phone.',
};
const TONE = { off: 'none', funnel: 'bad', ok: 'ok' };

/**
 * The fold. f = { remote (machine.json dash.remote, raw), port, exe (the tailscale CLI or null), status (statusOf), serve (serveOf),
 * probe ({ ok, ms, error } | undefined: not probed), paired (paired devices), pairedLogins (their logins), at (ms) } -> { state, tone, words,
 * sentence, trust, url, host, login, port, proxy (where Serve points now), devices, chain: [{ id, label, ok (true | false | null = not checked), fix }], probe (the address to probe when
 * rows 2-8 pass and f.probe is undefined, else null), at }
 */
export function reachOf(f) {
  const r = f.remote ?? null, enabled = r?.enabled === true, trust = r?.trust ?? 'tailscale', port = f.port ?? 8737, at = f.at ?? Date.now();
  const hosts = (r?.hosts ?? []).map(h => String(h).toLowerCase().replace(/:443$/, '')), logins = (r?.logins ?? []).map(l => String(l).toLowerCase());
  const S = f.status ?? null, sv = f.serve ?? { handler: false, proxy: null, funnel: false }, want = `http://127.0.0.1:${port}`, cf = trust === 'cloudflare-access';
  const host = S?.host ?? null, running = S?.backend === 'Running', signedOut = SIGNED_OUT.includes(S?.backend);
  const expired = t => !!t && Date.parse(t) < at, day = t => String(t).slice(0, 10);
  // remote-header S2: which tailnet device is paired. Not verified that Serve sends the device's tailnet address (PLAN S2 item 3), so a
  // device is marked by its login: only when that login has exactly one device here and a pairing; with two, neither is marked
  const mine = cf || !S ? [] : S.peers.filter(p => !p.tagged && (logins.length ? logins.includes(p.login) : p.user === S.user)), paired = new Set(f.pairedLogins ?? []);
  const devices = mine.map(p => ({ name: p.name, os: p.os, online: p.online, paired: paired.has(p.login) && mine.filter(q => q.login === p.login).length === 1,
    seen: p.online ? 'online' : p.last_seen ? `last seen ${ageOf(Math.max(0, Math.round((at - Date.parse(p.last_seen)) / 1000)))} ago` : 'not seen', expired: expired(p.key_expiry) }));
  const proxyOk = sv.handler && String(sv.proxy ?? '').replace(/\/$/, '') === want;
  const refuse = cf ? (!enabled ? 'dash.remote is off' : !hosts.length ? 'dash.remote.hosts is empty' : null)
    : !enabled ? 'dash.remote is off' : !hosts.includes(host) ? `dash.remote.hosts lacks ${host}` : logins.length && !logins.includes(S?.login) ? `dash.remote.logins lacks ${S?.login}` : null;
  const url = cf ? (hosts[0] ? `https://${hosts[0]}/` : null) : host ? `https://${host}/` : hosts[0] ? `https://${hosts[0]}/` : null;
  const ts = `tailscale serve --bg ${want}`;
  // the chain, one link each: ok true / false; the links past the first cross are not checked (null)
  const links = cf ? [] : [
    ['installed', `Tailscale installed${S?.version ? ` (${S.version})` : ''}`, !!f.exe, 'Install Tailscale from https://tailscale.com/download on this PC and on your phone, signed in with the same account (Norn never installs it).'],
    ['signed-in', `signed in${S?.login ? ` as ${S.login}` : ''}`, running, signedOut ? `Sign in again in the Tailscale app on this PC${expired(S?.key_expiry) ? ` (its key expired ${day(S.key_expiry)})` : ''}.` : 'Start Tailscale on this PC: open the app and connect.'],
    ['host', `this PC ${host ?? '(no name)'}`, !!host, 'Turn on MagicDNS for your tailnet (Tailscale admin console > DNS), so this PC has a name.'],
    ['serve', `Serve -> 127.0.0.1:${port}`, proxyOk && !sv.funnel, sv.funnel ? 'Turn Funnel off: tailscale funnel --https=443 off (the public internet).' : sv.handler ? `Serve points at ${sv.proxy}: point it here with ${ts}` : `Serve this dashboard to your tailnet: ${ts}`],
  ];
  links.push(['norn', 'Norn accepts it', !refuse, refuse === 'dash.remote is off' ? 'Switch Norn on for it: norn remote setup --apply (writes machine.json dash.remote).' : `${refuse}: run norn remote setup --apply again (the PC, the tailnet or the login was renamed).`]);
  links.push(['answers', `the address answers${f.probe?.ok ? ` (${f.probe.ms} ms)` : ''}`, f.probe === undefined ? null : !!f.probe?.ok, `${f.probe?.error ?? 'no answer'}: check that HTTPS certificates are on for your tailnet (Tailscale admin console > DNS > HTTPS) and that this PC reaches ${url ?? 'the address'}.`]);
  let cross = false;
  const chain = links.map(([id, label, ok, fix]) => { const c = { id, label, ok: cross ? null : ok, fix: !cross && ok === false ? fix : null }; if (ok === false) cross = true; return c; });
  const on = enabled || sv.handler, probeWanted = f.probe === undefined && !chain.some(c => c.ok === false);
  const offline = devices.filter(d => !d.online), probeFail = f.probe !== undefined && !f.probe?.ok;
  const state = sv.funnel ? 'funnel' : !on ? 'off'
    : cf ? (refuse ? 'norn-refuses' : probeFail ? 'no-answer' : 'ok')
    : !f.exe ? 'no-tailscale' : !S || !(running || signedOut) ? 'not-running' : signedOut ? 'signed-out'
    : !sv.handler ? 'serve-off' : !proxyOk ? 'serve-elsewhere' : refuse ? 'norn-refuses' : probeFail ? 'no-answer'
    : !f.paired ? 'no-device' : !devices.some(d => d.online) ? 'device-offline' : 'ok';
  const words = {
    off: 'off', funnel: 'the public internet (Tailscale Funnel) is on', 'no-tailscale': 'Tailscale is not installed', 'not-running': 'Tailscale is not running',
    'signed-out': `Tailscale is signed out${expired(S?.key_expiry) ? ` (key expired ${day(S.key_expiry)})` : ''}`, 'serve-off': 'Serve is off',
    'serve-elsewhere': `Serve points at ${sv.proxy}`, 'norn-refuses': `Norn refuses the address (${refuse})`, 'no-answer': `the address does not answer (${f.probe?.error ?? 'no answer'})`,
    'no-device': 'on, no device paired', 'device-offline': `on, no device online (${offline.length ? offline.slice(0, 2).map(d => `${d.name} ${d.seen}`).join(', ') : 'no device on your tailnet'})`,
    ok: 'on and working',
  }[state];
  return { state, tone: TONE[state] ?? 'warn', words: `Phone access: ${words}`, sentence: SENT[state], trust, url, host, login: S?.login ?? null, port, proxy: sv.proxy, devices, chain,
    probe: probeWanted && on && !sv.funnel ? url : null, at: new Date(at).toISOString() };
}
