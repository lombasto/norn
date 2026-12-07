// META-CONTROLLER C6 (SPEC sec. 5, DEC-140): reach the dashboard from your phone through a private network YOU run - Tailscale Serve
// first (your own tailnet; Serve sets the Tailscale-User-Login identity header), Cloudflare Access second (documented in SETUP.md).
// The dashboard keeps listening on 127.0.0.1 only: the tunnel agent connects locally. Norn never installs, embeds or starts a
// tunnel by itself; `norn remote setup` prints the commands and runs `tailscale serve` only with --apply (or the dashboard's Turn on). Tailscale FUNNEL (the
// public internet) is refused: its requests carry no identity header and are marked Tailscale-Funnel-Request.
// machine.json dash.remote = { enabled, trust: tailscale | cloudflare-access, hosts: [host names], logins: [allowed logins] }.
// Off (absent or enabled false) = the dashboard behaves exactly as before C6.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { which } from './paths.mjs';
import { updateMachineAsync } from './config.mjs';

export class RemoteError extends Error { constructor(msg, status = 403) { super(msg); this.status = status; } }
const deny = msg => new RemoteError(msg, 403);

/** trust source -> the identity header the proxy sets (lower case, as node reads it) */
export const TRUST = {
  tailscale: { header: 'tailscale-user-login', label: 'Tailscale Serve' },
  'cloudflare-access': { header: 'cf-access-authenticated-user-email', label: 'Cloudflare Access' },
};
export const COOKIE = 'norn_device';
export const CODE_TTL_MS = 10 * 60000, CLAIM_TRIES = 5, POSTS_PER_MIN = 120;
const COOKIE_AGE_S = 365 * 24 * 3600;
// headers a reverse proxy adds: on the local address they mean "a proxy that rewrote Host" - never the desktop
const PROXY_MARKERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'x-real-ip', 'tailscale-user-login', 'tailscale-user-name',
  'tailscale-funnel-request', 'cf-access-authenticated-user-email', 'cf-access-jwt-assertion', 'cf-connecting-ip'];

/** machine -> { trust, header, label, hosts, logins, url } when dash.remote.enabled is true, else null (remote off). An unknown trust
 * source throws: remote silently off would read as "enabled is false" in doctor. */
export function remoteOf(machine) {
  const r = machine?.dash?.remote;
  if (!r || r.enabled !== true) return null;
  const trust = r.trust ?? 'tailscale', t = TRUST[trust];
  if (!t) throw new Error(`dash.remote.trust ${trust}: not one of ${Object.keys(TRUST).join(', ')}`);
  const hosts = (r.hosts || []).map(h => String(h).toLowerCase().replace(/:443$/, ''));
  return { trust, header: t.header, label: t.label, hosts, logins: (r.logins || []).map(l => String(l).toLowerCase()), url: hosts.length ? `https://${hosts[0]}/` : null };
}
/** The dashboard's remote address (https://<first host>/) when remote is on, else null - the ntfy "view" link. */
export const remoteUrl = machine => remoteOf(machine)?.url ?? null;

/**
 * Where a request comes from. headers (node, lower-case names), cfg = remoteOf(machine), localHost = '127.0.0.1:<port>'.
 * -> { remote: false } (the desktop: the caller keeps today's origin check) | { remote: true, host, origin, login }; throws RemoteError 403.
 */
export function classify(h, cfg, localHost) {
  const host = String(h.host ?? '').toLowerCase();
  if (host === localHost) {
    if (PROXY_MARKERS.some(k => h[k] !== undefined)) throw deny('A proxied request on the local address is refused: a remote device comes in by its host name (dash.remote.hosts)');
    return { remote: false };
  }
  const bare = host.replace(/:443$/, '');
  if (!bare || !cfg.hosts.includes(bare)) throw deny('Host not allowed: use the 127.0.0.1 dashboard address, or a host name in dash.remote.hosts');
  if (h['tailscale-funnel-request'] !== undefined) throw deny('Tailscale Funnel (the public internet) is refused: Norn serves your own tailnet only (tailscale serve)');
  const login = String(h[cfg.header] ?? '').trim();
  if (!login) throw deny(`No identity header (${cfg.header}): remote access goes through ${cfg.label} only`);
  if (cfg.logins.length && !cfg.logins.includes(login.toLowerCase())) throw deny('This login is not allowed (dash.remote.logins)');
  const origin = `https://${bare}`;
  if (h.origin !== undefined && h.origin !== origin) throw deny('Cross-origin request refused');
  return { remote: true, host: bare, origin, login };
}

/** the device cookie of a request (or '') */
export function cookieOf(h) {
  for (const part of String(h.cookie ?? '').split(';')) { const [k, ...v] = part.trim().split('='); if (k === COOKIE) return v.join('='); }
  return '';
}
export const setCookie = value => `${COOKIE}=${value}; Max-Age=${COOKIE_AGE_S}; Path=/; HttpOnly; Secure; SameSite=Strict`;

// ---------- device pairing ----------
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no I L O 0 1: read off a screen, typed on a phone
function newCode(rand) {
  let s = '';
  while (s.length < 8) for (const b of rand(16)) if (b < 248 && s.length < 8) s += ALPHA[b % ALPHA.length];   // 248 = 31 * 8: unbiased
  return s;
}
const norm = c => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const sha = s => createHash('sha256').update(s).digest('hex');
const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const PUBLIC = d => ({ id: d.id, name: d.name, login: d.login, created: d.created, last_seen: d.last_seen });

/**
 * The paired devices (file = <meta>/local/remote-devices.json: ids, names, logins, sha256 of the secret - never the secret) and the
 * one open pairing code (memory only: a dashboard restart drops it). -> { open, pending, claim, verify, touch, list, revoke }
 * claim, touch and revoke write on fs.promises and return Promises: they run on the dashboard's request thread (dash-speed S8b1).
 */
export function createPairing({ file, now = Date.now, rand = randomBytes }) {
  let code = null;
  const parse = t => JSON.parse(t).devices ?? [], none = e => { if (e.code === 'ENOENT') return []; throw e; };
  let devices; try { devices = parse(fs.readFileSync(file, 'utf8')); } catch (e) { devices = none(e); }   // once, as the dashboard turns remote on
  const load = () => fs.promises.readFile(file, 'utf8').then(parse, none);
  const save = async () => {
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify({ schema: 1, devices }, null, 1) + '\n'); await fs.promises.rename(tmp, file);
  };
  // one change at a time: two saves share the tmp name, and a claim's re-read of the file must not miss a revoke still being saved
  let q = Promise.resolve();
  const turn = fn => { const p = q.then(fn); q = p.catch(() => { /* the caller of this change gets its error from p; the next change still runs */ }); return p; };
  const iso = t => new Date(t).toISOString();
  return {
    /** a new single-use code (replaces an open one): { code: 'ABCD-EFGH', expires } */
    open() { code = { code: newCode(rand), expires: now() + CODE_TTL_MS, tries: 0 }; return { code: `${code.code.slice(0, 4)}-${code.code.slice(4)}`, expires: iso(code.expires) }; },
    pending() { return code && now() < code.expires ? { expires: iso(code.expires) } : null; },
    /** a phone's claim: the code once, within its 10 min; 5 wrong tries burn it. -> { device, cookie } */
    async claim(input, { name, login }) {   // the code is checked and spent before the first await: a second claim never finds it open
      if (!code || now() >= code.expires) { code = null; throw deny('No pairing code is open: press "Pair a device" on the desktop dashboard'); }
      if (!eq(norm(input), code.code)) { if (++code.tries >= CLAIM_TRIES) code = null; throw deny('Wrong pairing code'); }
      code = null;
      const id = 'dev-' + rand(4).toString('hex'), secret = rand(32).toString('base64url'), t = iso(now());
      const d = { id, name: String(name ?? '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 40) || 'phone', login: String(login).toLowerCase(), created: t, last_seen: t, hash: sha(secret) };
      return turn(async () => { devices = [...(await load()).filter(x => x.id !== id), d]; await save(); return { device: PUBLIC(d), cookie: `${id}.${secret}` }; });
    },
    /** cookie value + the request's login -> the device, or null (unknown, revoked, wrong secret, another login) */
    verify(value, login) {
      const m = /^(dev-[0-9a-f]{8})\.([A-Za-z0-9_-]{43})$/.exec(String(value ?? ''));
      if (!m) return null;
      const d = devices.find(x => x.id === m[1]);
      if (!d || !eq(sha(m[2]), d.hash) || d.login !== String(login ?? '').toLowerCase()) return null;
      return PUBLIC(d);
    },
    /** last seen, written at most every 10 min per device */
    touch(id) {
      return turn(async () => { const d = devices.find(x => x.id === id); if (d && now() - Date.parse(d.last_seen) > 10 * 60000) { d.last_seen = iso(now()); await save(); } });
    },
    list() { return devices.map(PUBLIC); },
    /** -> Promise<true>; Promise<false> for an unknown id (the route's 404) */
    revoke(id) { return turn(async () => { const n = devices.length; devices = devices.filter(x => x.id !== id); if (devices.length === n) return false; await save(); return true; }); },
  };
}
export const devicesFile = meta => path.join(meta, 'local', 'remote-devices.json');
export function deviceCount(meta) { try { return (JSON.parse(fs.readFileSync(devicesFile(meta), 'utf8')).devices ?? []).length; } catch { return 0; } }

// ---------- tailscale (found, version, this PC's name + login; `serve` only on --apply or the dashboard's Turn on / Turn off) ----------
const DEFAULT_EXE = { win32: 'C:/Program Files/Tailscale/tailscale.exe', darwin: '/Applications/Tailscale.app/Contents/MacOS/Tailscale' };
/** the tailscale CLI: META_TAILSCALE (tests: a fake), else PATH, else the installer's default place; null = not found */
export function findTailscale(env = process.env, platform = process.platform) {
  if (env.META_TAILSCALE) return fs.existsSync(env.META_TAILSCALE) ? env.META_TAILSCALE : null;
  return which('tailscale', { env, platform }) ?? (DEFAULT_EXE[platform] && fs.existsSync(DEFAULT_EXE[platform]) ? DEFAULT_EXE[platform] : null);
}
/** the one tailscale runner (the CLI, doctor and the dashboard): execFile, never blocking the dashboard's event loop (`status --json` took 0.9 s,
 *  `serve status --json` 3.0 s on the owner's PC). -> Promise<{ status, out, err }>, never rejects; o.kids: the dashboard's child set (its close kills them) */
export function tailscaleA(exe, args, { env = process.env, timeout = 30000, kids } = {}) {
  const [cmd, argv] = /\.m?js$/.test(exe) ? [process.execPath, [exe, ...args]] : [exe, args];
  return new Promise(res => { const c = execFile(cmd, argv, { encoding: 'utf8', timeout, windowsHide: true, env }, (e, out, err) => { kids?.delete(c); res({ status: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: out ?? '', err: err || (e?.message ?? '') }); }); kids?.add(c); });
}
/** read-only facts: { version, host, login, running } (`tailscale version` and `tailscale status --json`, side by side) */
export async function tailscaleFacts(exe, o) {
  const [v, s] = await Promise.all([tailscaleA(exe, ['version'], o), tailscaleA(exe, ['status', '--json'], o)]), version = v.status === 0 ? v.out.trim().split(/\r?\n/)[0] : null;
  let host = null, login = null, running = false;
  try {
    const j = JSON.parse(s.out);
    running = j.BackendState === 'Running';
    host = String(j.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase() || null;
    login = j.User?.[String(j.Self?.UserID)]?.LoginName ?? null;
  } catch { /* not signed in / not running */ }
  return { version, host, login, running };
}
export const serveCmd = port => ['serve', '--bg', `http://127.0.0.1:${port}`];
export const serveOffCmd = () => ['serve', '--https=443', 'off'];
const tsLine = a => `tailscale ${a.join(' ')}`, said = r => (r.status === 0 ? [r.out, r.err] : [r.err, r.out]).map(x => String(x).trim()).find(Boolean)?.split(/\r?\n/)[0] ?? '';   // its first non-blank line

/**
 * remote-header S2 (PLAN 3.1 option 1): THE switch, one async core for `norn remote setup / off --apply` and the dashboard's Turn on / Turn off.
 * on: Serve on, then machine.json dash.remote (nothing is written unless Serve came up). off: Norn refuses first (dash.remote.enabled false),
 * then Serve off - a failed `serve off` still leaves the door shut on Norn's side, and its step says the command to run by hand. Paired
 * devices stay paired. machine.json is written on fs.promises (updateMachineAsync): Turn on / off run on the dashboard's thread (dash-speed S8).
 * o: { on, machineFile, port (the dashboard's), host?, login? (setup's overrides), env, kids, facts? (already read) }
 * -> { ok, steps: [{ what, cmd (the command line or null), ok, said }], remote (dash.remote as written, or null when nothing was) }
 */
export function remoteApply(a) {
  const steps = [], step = (what, cmd, ok, s) => { steps.push({ what, cmd, ok, said: s }); return ok; };
  return (a.on ? applyOn : applyOff)({ ...a, exe: findTailscale(a.env ?? process.env), o: { env: a.env ?? process.env, kids: a.kids }, steps, step });
}
async function applyOff({ machineFile, exe, o, steps, step }) {
  const m = await updateMachineAsync(machineFile, raw => (raw.dash?.remote ? { dash: { ...raw.dash, remote: { ...raw.dash.remote, enabled: false } } } : {}));
  step('Norn refuses the address', null, true, m.dash?.remote ? 'machine.json dash.remote.enabled = false' : 'dash.remote was not set');
  if (!exe) step('Serve off', null, true, 'tailscale not found - nothing to stop there');
  else { const r = await tailscaleA(exe, serveOffCmd(), o); step('Serve off', tsLine(serveOffCmd()), r.status === 0, r.status === 0 ? said(r) || 'stopped' : `failed (exit ${r.status}): ${said(r)} - run it yourself: ${tsLine(serveOffCmd())}`); }
  return { ok: steps.every(s => s.ok), steps, remote: m.dash?.remote ?? null };
}
async function applyOn({ machineFile, port, host = null, login = null, facts = null, exe, o, steps, step }) {
  if (!step('Tailscale installed', null, !!exe, exe ? fwdExe(exe) : 'tailscale not found - install it from https://tailscale.com/download (Norn never installs it)')) return { ok: false, steps, remote: null };
  const f = facts ?? await tailscaleFacts(exe, o), H = (host ?? f.host)?.toLowerCase().replace(/\.$/, '') ?? null, L = login ?? f.login;
  if (!step('Signed in', null, !!H, H ? `this PC is ${H}${L ? `, signed in as ${L}` : ''}` : 'not signed in or not running - open Tailscale and sign in (or pass --host <pc>.<tailnet>.ts.net --login <you>)')) return { ok: false, steps, remote: null };
  const r = await tailscaleA(exe, serveCmd(port), o);
  if (!step('Serve on', tsLine(serveCmd(port)), r.status === 0, r.status === 0 ? said(r) || 'serving' : `failed (exit ${r.status}): ${said(r)}`)) return { ok: false, steps, remote: null };
  const remote = { enabled: true, trust: 'tailscale', hosts: [H], logins: L ? [L] : [] };
  await updateMachineAsync(machineFile, raw => ({ dash: { ...(raw.dash ?? { port, bind: '127.0.0.1' }), remote } }));
  step('Norn accepts the address', null, true, `machine.json dash.remote: https://${H}/ for ${L ?? 'any login of your tailnet'}`);
  return { ok: true, steps, remote };
}
const fwdExe = exe => exe.replace(/\\/g, '/');
const printSteps = (steps, out) => { for (const s of steps) out(`${s.ok ? 'ok' : 'FAILED'} ${s.what}${s.cmd ? `: ran ${s.cmd}` : ''} - ${s.said}`); };

/**
 * norn remote setup [--apply] [--host H] [--login L]: check for tailscale, print the plan (each command + what it does); with --apply
 * remoteApply({ on: true }). A running dashboard takes the new dash.remote from machine.json by itself. -> exit code (0 ok, 1 not ready).
 */
export async function remoteSetup({ machineFile, machine, apply = false, host = null, login = null, env = process.env, out }) {
  const port = machine.dash?.port ?? 8737;
  out('remote setup: Tailscale Serve - your own private tailnet, never the public internet');
  const exe = findTailscale(env);
  if (!exe) {
    out('tailscale not found - install it yourself from https://tailscale.com/download on this PC and on your phone, sign in with the same account, then run this again.');
    out('(Norn never installs network software; the second option, Cloudflare Access, is in SETUP.md "Reach Norn from your phone".)');
    return 1;
  }
  const f = await tailscaleFacts(exe, { env });
  out(`ok tailscale ${f.version ?? '(version unknown)'} (${fwdExe(exe)})`);
  const H = (host ?? f.host)?.toLowerCase().replace(/\.$/, '') ?? null, L = login ?? f.login;
  if (f.running && H) out(`ok tailnet: signed in${L ? ` as ${L}` : ''}; this PC is ${H}`);
  else out('note tailnet: not signed in or not running - open Tailscale and sign in (or pass --host <pc>.<tailnet>.ts.net --login <you>)');
  const remote = { enabled: true, trust: 'tailscale', hosts: H ? [H] : [], logins: L ? [L] : [] };
  out(`The plan${apply ? '' : ' - nothing runs and nothing is written until you add --apply (or press Turn on in the dashboard: the phone icon beside the cog)'}:`);
  out(`  1. ${tsLine(serveCmd(port))}`);
  out(`     serves the dashboard at ${H ? `https://${H}/` : 'https://<pc>.<tailnet>.ts.net/'} to devices signed in to YOUR tailnet only (--bg: it stays on after a restart).`);
  out('     The dashboard itself keeps listening on 127.0.0.1; Serve adds the Tailscale-User-Login header Norn checks.');
  out(`  2. machine.json dash.remote = ${JSON.stringify(remote)}`);
  out(`     Norn then answers that host name only, for ${L ? L : 'any login of your tailnet'} only; every page but the pairing page needs a paired device. A running dashboard takes it at once.`);
  out('Then: the phone icon beside the cog (or Settings > Notifications > Reach Norn from your phone) > Pair a device (a single-use code), open the address on your phone, enter it.');
  out(`Check: ${tsLine(['serve', 'status'])}    Undo: norn remote off --apply (dash.remote off, then ${tsLine(serveOffCmd())})`);
  out('Never: tailscale funnel - that is the public internet; Norn refuses Funnel requests.');
  if (!apply) return 0;
  const r = await remoteApply({ on: true, machineFile, port, host, login, env, facts: f });
  printSteps(r.steps, out);
  out(r.ok ? `wrote ${fwdExe(machineFile)} (dash.remote)` : 'not applied: nothing was written');
  return r.ok ? 0 : 1;
}

/** norn remote off [--apply]: remoteApply({ on: false }) - dash.remote.enabled = false, then `tailscale serve --https=443 off`. */
export async function remoteOff({ machineFile, machine, apply = false, env = process.env, out }) {
  out(`remote access is ${remoteOf(machine) ? 'on' : 'off'}. The plan${apply ? '' : ' - nothing runs until you add --apply'}:`);
  out('  1. machine.json dash.remote.enabled = false    (a running dashboard refuses the address at once)');
  out(`  2. ${tsLine(serveOffCmd())}    (stops serving the dashboard to your tailnet)`);
  if (!apply) return 0;
  const r = await remoteApply({ on: false, machineFile, port: machine.dash?.port ?? 8737, env });
  printSteps(r.steps, out);
  return 0;
}

/** doctor rows: [kind ('ok' | 'note' | 'PROBLEM'), text] */
export async function remoteDoctor({ machine, meta, env = process.env }) {
  const raw = machine?.dash?.remote, cfg = remoteOf(machine);
  if (!cfg) return [['note', `remote access: off${raw ? ' (dash.remote.enabled is false)' : ''} - reach Norn from your phone: the phone icon beside the dashboard's cog, or norn remote setup (SETUP.md "Reach Norn from your phone")`]];
  const rows = [];
  if (!cfg.hosts.length) rows.push(['PROBLEM', 'remote access: no hosts in dash.remote.hosts - nothing can reach it (norn remote setup)']);
  else { const n = deviceCount(meta), k = cfg.logins.length;
    rows.push(['ok', `remote access: on (${cfg.trust}, ${cfg.hosts.join(' ')}, ${k ? `${k} login${k === 1 ? '' : 's'}` : 'any login'}, ${n} paired device${n === 1 ? '' : 's'})`]); }
  if ((machine.dash?.bind || '127.0.0.1') !== '127.0.0.1') rows.push(['PROBLEM', `remote access: dash.bind is ${machine.dash.bind} - keep 127.0.0.1 (the tunnel connects locally)`]);
  if (cfg.trust === 'tailscale') {
    const exe = findTailscale(env);
    if (!exe) rows.push(['PROBLEM', 'remote access: tailscale not found - install it from https://tailscale.com/download (Norn never installs it) or norn remote off --apply']);
    else { const v = await tailscaleA(exe, ['version'], { env }); rows.push(v.status === 0 ? ['ok', `tailscale ${v.out.trim().split(/\r?\n/)[0]}`] : ['PROBLEM', `remote access: tailscale version failed (exit ${v.status})`]); }
  }
  return rows;
}
