// RM-46 S2a (SPEC 3.6, 4.4, 5): multi-home work claims on the shared `claims` branch (CAS core: claimsref.mjs). One JSON file per entry:
// homes/<id>.json (a home's registration; ids are unique), projects/<p>.json (its bare home), work/<p>/<home>/<lane>.json (a lane that
// writes), allow/<p>/<h~lane>+<h~lane>.json (an owner's pass for one pair; RM-b-87 S1: it outlives every release of either claim and ends
// when one of its lanes is done or archived - that lane's home deletes it, dropAllows). claimWork is the core startRun calls (S2b: runs.mjs claimDoor);
// S2b adds renew (renewWork), the observer's stale clock (observeClaims / isStale) and the owner's take over (takeWork); the home's own
// bookkeeping (its claims, the nonce and n it saw per foreign claim, the runs a claim holds, the digest rows) lives in <state>/sync/*.json. Two claims of different homes overlap by item, branch or scope (collide.mjs overlapOf): item and
// branch refuse, scope queues. Own claims never block own dispatch. Every CAS round re-reads and re-checks overlap: a rejected push is
// never retried blind (a retry would hide a lost race), and a rejected-looking push that landed is found by nonce + n.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { atomicWrite } from './atomic.mjs';
import { reason } from './runerrors.mjs';
import { ClaimsError, fetchRefs, readClaims, casClaims, under } from './claimsref.mjs';
import { overlapOf, wholeRepo, verdict } from './collide.mjs';
import { syncPolicy } from './policy.mjs';

const ROUNDS = 3, TOUCHED_MAX = 500;
const HOME = /^[a-z][a-z0-9]{0,7}$/, NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/, LANE = /^([a-z][a-z0-9]{0,7})\/([A-Za-z0-9][A-Za-z0-9_.-]*)$/;
const want = (re, v, what) => { if (!re.test(String(v ?? ''))) throw new ClaimsError(`${what} ${JSON.stringify(v)}: not a valid ${what}`); return v; };

export const workKey = (project, home, lane) => `work/${want(NAME, project, 'project')}/${want(HOME, home, 'home')}/${want(NAME, lane, 'lane')}.json`;
export const homeKey = id => `homes/${want(HOME, id, 'home')}.json`;
export const projectKey = project => `projects/${want(NAME, project, 'project')}.json`;
/** the merge leader of a project (SPEC 4.8): one exclusive key, no overlap test */
export const leaderKey = project => `leader/${want(NAME, project, 'project')}/merge.json`;
// the overlap model lives in collide.mjs (lane-collide S1a: one model for lanes and homes); a claim's overlap is part of this module's API
export { overlapOf };
/** the allow file of a pair of `home/lane` refs, either order */
export const allowKey = (project, a, b) => `allow/${want(NAME, project, 'project')}/${[want(LANE, a, 'lane ref'), want(LANE, b, 'lane ref')].sort().map(x => x.replace('/', '~')).join('+')}.json`;

/** past TOUCHED_MAX paths, `touched` keeps one <top dir>/** entry per top folder (a root file stays itself) */
const capTouched = t => (t.length <= TOUCHED_MAX ? t : [...new Set(t.map(p => (p.includes('/') ? p.split('/')[0] + '/**' : p)))]);
/** the other homes' work claims of the project that overlap `me`, minus allowed pairs; item / branch hits first */
function hitsOf(me, claims) {
  const mine = `${me.home}/${me.lane}`, out = [];
  for (const [key, c] of Object.entries(claims)) {
    if (!key.startsWith(`work/${me.project}/`) || c?.kind !== 'work') continue;
    const o = overlapOf(me, c);
    if (!o || claims[allowKey(me.project, mine, `${c.home}/${c.lane}`)]) continue;
    out.push({ key, home: c.home, lane: c.lane, ...o, noScope: wholeRepo(c), ...(c.scope_why ? { scopeWhy: c.scope_why } : {}) });
  }
  return out.sort((x, y) => (x.kind === 'scope') - (y.kind === 'scope'));
}
const owned = c => c?.kind === 'work' || c?.kind === 'leader';
const who = c => (c.kind === 'leader' ? `${c.home}/${c.role} leader` : `${c.home}/${c.lane}`);
const sameSet = (a = [], b = []) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const unchanged = (c, me) => c?.kind === 'work' && c.home === me.home && c.branch === me.branch && sameSet(c.items, me.items) && sameSet(c.scope, me.scope) && !!c.none === !!me.none && (c.scope_why ?? null) === (me.scope_why ?? null) && sameSet(c.touched, me.touched);
const netErr = e => e instanceof ClaimsError && ['fetch', 'push'].includes(e.operation);
const UNREACHABLE = 'claim: ledger unreachable', BUSY = 'claims branch busy (3 rejected rounds); the next fill pass tries again';

// up to ROUNDS CAS rounds under the caller's lock. step(claims) -> a result (done, no push) | { edits, msg, ok, landed(claims) }.
// A push that fails on the wire is an unclear end like a rejection: fetch, and landed() decides. o.fetched: the caller fetched just now (the push
// compares and swaps: what changed since is a rejection)
function rounds(f, step, o) {
  let fetched = !!o.fetched;
  for (let i = 0; i < ROUNDS; i++) {
    if (!fetched) fetchRefs(f);
    fetched = false;
    const { tip, claims } = readClaims(f), s = step(claims);
    if (!s.edits) return s;
    let r;
    try { r = casClaims(f, tip, s.edits, s.msg, o); } catch (e) { if (!netErr(e)) throw e; r = { rejected: e.message }; }
    if (r.ok) return s.ok;
    fetchRefs(f);
    fetched = true;
    if (s.landed(readClaims(f).claims)) return s.ok;
  }
  return { queued: true, busy: true, why: BUSY };
}

const meOf = me0 => ({ ...me0, items: me0.items || [], scope: me0.none ? [] : me0.scope?.length ? me0.scope : ['**'], touched: capTouched(me0.touched || []) });
function decideOn(claims, me, key) {
  const mine = claims[key];
  if (unchanged(mine, me)) return { won: true, again: true, key, n: mine.n, claim: mine };
  const [h] = hitsOf(me, claims);
  return h ? verdict(h) : { mine };
}
/**
 * claimWork's no-network pre-check alone, on `claims` (readClaims(f).claims: the last fetched tip): { hit, why } when another home's
 * claim holds `me0` (claimWork would answer { queued } without a fetch), else null. The queue walk's claim term (runs.mjs claimTerm).
 */
export function claimHold(claims, me0) {
  const me = meOf(me0), d = decideOn(claims, me, workKey(me.project, me.home, me.lane));
  return d.hit && !d.won ? { hit: d.hit, why: d.why } : null;
}
/**
 * claimWork(f, me ={ project, home, lane, branch, items, scope, touched, run }, o = { lease_s, now, precheck, beforePush })
 * -> { won, key, n, claim, again? } | { refused, hit, why } (item / branch) | { queued, why, hit? } (scope, busy, unreachable).
 * The pre-check reads the last fetched claims with no network: an overlap holds, an unchanged own claim is won again.
 */
export function claimWork(f, me0, o = {}) {
  const me = meOf(me0);
  const key = workKey(me.project, me.home, me.lane), now = o.now ?? Date.now();
  return under(f, () => {
    const decide = claims => decideOn(claims, me, key);
    if (o.precheck !== false) {
      let local = null;
      try { local = readClaims(f).claims; } catch { /* no fetched claims yet */ }
      const d = local && decide(local);
      if (d?.won) return d;
      if (d?.hit) return { queued: true, hit: d.hit, why: d.why };   // hold, no network: keeps the fill quiet
    }
    try {
      return rounds(f, claims => {
        const d = decide(claims);
        if (!('mine' in d)) return d;
        const at = new Date(now).toISOString(), mine = d.mine?.kind === 'work' ? d.mine : null;
        const claim = { v: 1, kind: 'work', project: me.project, home: me.home, lane: me.lane, branch: me.branch ?? null, items: me.items, scope: me.scope, ...(me.none ? { none: true } : {}), ...(me.scope_why ? { scope_why: me.scope_why } : {}),
          touched: me.touched, run: me.run ?? null, nonce: mine?.nonce || crypto.randomUUID(), n: (mine?.n || 0) + 1, claimed_at: mine?.claimed_at || at,
          renewed_at: at, lease_s: o.lease_s ?? mine?.lease_s ?? syncPolicy().lease_s };
        return { edits: { [key]: claim }, msg: `claim ${me.home}/${me.lane} (${me.project}) n=${claim.n}`, ok: { won: true, key, n: claim.n, claim },
          landed: c => c[key]?.nonce === claim.nonce && c[key]?.n === claim.n };
      }, o);
    } catch (e) { if (netErr(e)) return { queued: true, why: UNREACHABLE }; throw e; }
  });
}

// create-once entries (registration, allow): exists = { exists, claim } | the CAS create
const createOnce = (f, key, body, msg, o) => under(f, () => rounds(f, claims => (claims[key] ? { exists: true, key, claim: claims[key] }
  : { edits: { [key]: body }, msg, ok: { ok: true, key, claim: body }, landed: c => JSON.stringify(c[key]) === JSON.stringify(body) }), o));
/** a home registers its id: homes/<id>.json, CAS-created once (a taken id = { exists }) */
export const registerHome = (f, { id, branch, projects = [], now = Date.now() }, o = {}) =>
  createOnce(f, homeKey(id), { v: 1, kind: 'home', id, branch: branch || `home/${id}`, projects, joined_at: new Date(now).toISOString() }, `register home ${id}`, o);
// NORN-DASH-1123 item 6: a home's display name (the id stays the key everywhere). 1-24 chars of ASCII letters, digits, space, - and _.
const HOME_NAME = /^[A-Za-z0-9 _-]{1,24}$/;
/** the trimmed name, or a ClaimsError naming the rule */
export const homeNameOf = v => { const n = String(v ?? '').trim(); if (!HOME_NAME.test(n)) throw new ClaimsError(`home name ${JSON.stringify(v)}: 1-24 letters, digits, spaces, - or _`); return n; };
/** any home names any home: CAS-update homes/<id>.json with { name, named_by, named_at } (last write wins by the CAS order) ->
 *  { ok, key, claim } | { unchanged } | { unknown, why } (no such home) | { queued, busy } */
export function setHomeName(f, { id, name, by, now = Date.now() }, o = {}) {
  const key = homeKey(id), n = homeNameOf(name), at = new Date(now).toISOString();
  return under(f, () => rounds(f, claims => {
    const c = claims[key];
    if (c?.kind !== 'home') return { unknown: true, key, why: `no home ${id} on the ledger` };
    if (c.name === n) return { ok: true, unchanged: true, key, claim: c };
    const claim = { ...c, name: n, named_by: by ?? null, named_at: at };
    return { edits: { [key]: claim }, msg: `name home ${id} "${n}" by ${by ?? '-'}`, ok: { ok: true, key, claim }, landed: x => x[key]?.name === n && x[key]?.named_at === at };
  }, o));
}
/** { id: name } of every named home, from the claims as last fetched (no network) */
export const homeNames = f => Object.fromEntries(Object.values(localClaims(f)).filter(c => c?.kind === 'home' && c.name && HOME.test(c.id)).map(c => [c.id, c.name]).sort(([x], [y]) => (x < y ? -1 : 1)));
/** a synced project names its repo and bare home: projects/<p>.json, CAS-created once */
export const registerProject = (f, { project, repo, bare_home }, o = {}) =>
  createOnce(f, projectKey(project), { v: 1, kind: 'project', project, repo, bare_home: want(HOME, bare_home, 'home') }, `register project ${project}`, o);
/** the owner lets two claims overlap: allow/<p>/<pair>.json (an existing pass = { exists }) */
export function allowPair(f, { project, a, b, by = 'owner', why = '', now = Date.now() }, o = {}) {
  const key = allowKey(project, a, b), pair = [a, b].sort();
  if (pair[0].split('/')[0] === pair[1].split('/')[0]) throw new ClaimsError(`allow ${a} ${b}: one home's claims never block each other`);
  return createOnce(f, key, { v: 1, kind: 'allow', pair, by, at: new Date(now).toISOString(), why }, `allow ${pair.join(' ')} by ${by}`, o);
}
/** the allow keys of the project that name lane `home/lane` (either side of the pair) */
export function allowsOf(claims, project, home, lane) {
  const ref = `${home}~${lane}`, pre = `allow/${project}/`;
  return Object.keys(claims).filter(k => k.startsWith(pre) && k.slice(pre.length, -'.json'.length).split('+').includes(ref)).sort();
}
/** CAS-delete a home's own work claim, the file only: the allow files that name it stay (RM-b-87 S1: a lane's next stage needs its pass
 *  again) -> { ok, key, kept: [allow keys] } | { gone } (no such claim) */
export function releaseWork(f, { project, home, lane }, o = {}) {
  const key = workKey(project, home, lane);
  return under(f, () => rounds(f, claims => {
    if (!claims[key]) return { gone: true, key };
    return { edits: { [key]: null }, msg: `release ${home}/${lane} (${project})`, ok: { ok: true, key, kept: allowsOf(claims, project, home, lane) }, landed: c => !c[key] };
  }, o));
}
/** RM-b-87 S1: the end of the allow files that name `lanes` of `home` (the tick's sweep of its done / archived lanes, `norn claim release
 *  --with-allow`), ONE CAS commit -> { ok, removed: { key: lane } } (nothing named = removed {}, no commit) */
export function dropAllows(f, { project, home, lanes, why = 'lane ended' }, o = {}) {
  return under(f, () => rounds(f, claims => {
    const removed = Object.fromEntries(lanes.flatMap(l => allowsOf(claims, project, home, l).map(k => [k, l])));
    if (!Object.keys(removed).length) return { ok: true, removed };
    return { edits: Object.fromEntries(Object.keys(removed).map(k => [k, null])), msg: `allow ended: ${Object.keys(removed).join(' ')} (${why})`, ok: { ok: true, removed },
      landed: c => Object.keys(removed).every(k => !c[k]) };
  }, o));
}

// ---------- S2b (SPEC 4.5): renew, the observer's stale clock, take over ----------
/**
 * renewWork(f, own = { key: { nonce, run?, touched? } }, o = { now, fetched }) -> { ok, renewed: { key: n }, gone: [keys], drift: [{ key, hit, why }] }
 * | { offline, why } | { queued, busy, why }. ONE CAS commit bumps n (+ renewed_at, run, touched) of every own claim still ours; a file that
 * is gone or carries another nonce was taken over (gone). New overlap found through touched is drift: a digest row, never a refusal.
 */
export function renewWork(f, own, o = {}) {
  const keys = Object.keys(own), at = new Date(o.now ?? Date.now()).toISOString();
  if (!keys.length) return { ok: true, renewed: {}, gone: [], drift: [] };
  try {
    return under(f, () => rounds(f, claims => {
      const gone = keys.filter(k => !owned(claims[k]) || claims[k].nonce !== own[k].nonce), edits = {}, drift = [];
      for (const k of keys.filter(x => !gone.includes(x))) {
        const c = claims[k];
        if (c.kind === 'leader') { edits[k] = { ...c, n: c.n + 1, renewed_at: at }; continue; }   // exclusive by key: no drift
        const next = { ...c, n: c.n + 1, renewed_at: at, run: own[k].run ?? c.run, touched: own[k].touched ? capTouched(own[k].touched) : c.touched };
        const before = new Set(hitsOf(c, claims).map(h => h.key));
        for (const h of hitsOf(next, claims)) if (!before.has(h.key)) drift.push({ key: k, hit: h, why: `scope drift: ${c.home}/${c.lane} now changes files ${h.home}/${h.lane} claims (${h.what.join(' ')})` });
        edits[k] = next;
      }
      const renewed = Object.fromEntries(Object.entries(edits).map(([k, c]) => [k, c.n])), res = { ok: true, renewed, gone, drift };
      if (!Object.keys(edits).length) return res;
      return { edits, msg: `renew ${Object.values(edits).map(c => `${who(c)} n=${c.n}`).join(' ')}`, ok: res,
        landed: c => Object.entries(renewed).every(([k, n]) => c[k]?.nonce === own[k].nonce && c[k]?.n === n) };
    }, o));
  } catch (e) { if (netErr(e)) return { offline: true, why: UNREACHABLE }; throw e; }
}
// A release can go unseen between fetches. The next claim starts again at n=1 but has a new nonce.
const sameObservation = (seen, c) => typeof c?.nonce === 'string' && c.nonce.length > 0 && Number.isSafeInteger(c.n)
  && seen?.nonce === c.nonce && seen.n === c.n && Number.isFinite(seen.first_seen_ms);
/** the observer's clock (SPEC 4.5): a new acquisition or renewal restarts the timer, a gone file leaves */
export function observeClaims(claims, seen = {}, { home, now = Date.now() }) {
  const out = {};
  for (const [k, c] of Object.entries(claims)) if (owned(c) && c.home !== home)
    out[k] = sameObservation(seen[k], c) ? seen[k] : { nonce: c.nonce, n: c.n, first_seen_ms: now };
  return out;
}
const staleAfterS = (c, pol) => (c.lease_s ?? pol.lease_s) + pol.stale_grace_s;
/** stale = the same nonce and n for lease_s + stale_grace_s on THIS home's clock (clock offset cancels out) */
export const isStale = (seen, c, now, pol = syncPolicy()) => sameObservation(seen, c) && now - seen.first_seen_ms >= staleAfterS(c, pol) * 1000;
/** the owner takes over another home's STALE work claim: { ok, key, claim } | { gone } | { notStale, why } (CAS delete of the claim file;
 *  its allow files stay, as at a release) */
export function takeWork(f, { project, home, lane, seen = {}, now = Date.now(), pol = syncPolicy(), by = 'owner' }, o = {}) {
  const key = workKey(project, home, lane);
  return under(f, () => rounds(f, claims => {
    const c = claims[key];
    if (!c) return { gone: true, key };
    if (!isStale(seen[key], c, now, pol)) {
      const forS = sameObservation(seen[key], c) ? Math.floor((now - seen[key].first_seen_ms) / 1000) : 0;
      return { notStale: true, key, why: `${home}/${lane} is not stale: n=${c.n} unchanged for ${forS} s on this home's clock (stale after ${staleAfterS(c, pol)} s)` };
    }
    return { edits: { [key]: null }, msg: `take over ${home}/${lane} (${project}) by ${by}: stale at n=${c.n}`, ok: { ok: true, key, claim: c }, landed: x => !x[key] };
  }, o));
}
// ---------- S6a (SPEC 4.8): the merge leader - the same CAS, renew (renewWork), fence and stale clock as a work claim ----------
/**
 * claimLeader(f, { project, home, seen, now, pol, lease_s }) -> { won, key, n, claim, took? } | { follower, holder, why } | { queued, why }.
 * A free key is created; this home's own file (a lost own record) is adopted with n+1; another home's STALE leader is taken over at once
 * (no owner step: opening PRs is idempotent), in one commit that names the stale holder.
 */
export function claimLeader(f, { project, home, seen = {}, now = Date.now(), pol = syncPolicy(), lease_s }, o = {}) {
  const key = leaderKey(project), at = new Date(now).toISOString();
  try {
    return under(f, () => rounds(f, claims => {
      const c = claims[key]?.kind === 'leader' ? claims[key] : null;
      if (c && c.home !== home && !isStale(seen[key], c, now, pol)) return { follower: true, key, holder: c.home, why: `merge leader is ${c.home}` };
      const mine = c?.home === home ? c : null, claim = { v: 1, kind: 'leader', role: 'merge', project, home, nonce: mine?.nonce || crypto.randomUUID(),
        n: (c?.n || 0) + 1, claimed_at: mine?.claimed_at || at, renewed_at: at, lease_s: lease_s ?? pol.lease_s };
      const took = c && !mine ? c.home : null;
      return { edits: { [key]: claim }, msg: took ? `take over ${took}/merge leader (${project}) by ${home}: stale at n=${c.n}` : `claim ${home}/merge leader (${project}) n=${claim.n}`,
        ok: { won: true, key, n: claim.n, claim, ...(took ? { took } : {}) }, landed: x => x[key]?.nonce === claim.nonce && x[key]?.n === claim.n };
    }, o));
  } catch (e) { if (netErr(e)) return { queued: true, why: UNREACHABLE }; throw e; }
}
/** may this home run the merge queue now (local only: its leader record, confirmed within fence_s)? null = yes | the why it may not */
export function leaderWhy(state, f, { project, now = Date.now(), pol = syncPolicy() }) {
  const l = readSync(state, 'leader'), key = leaderKey(project);
  if (l.key === key && now - l.confirmed_ms <= pol.fence_s * 1000) return null;
  if (l.key === key) return reason('leader', `merge leader claim not confirmed for ${Math.floor((now - l.confirmed_ms) / 1000)} s (fenced)`, l.home ? { home: l.home } : undefined);
  const c = localClaims(f)[key];
  return c?.kind === 'leader' ? reason('leader', `merge leader is ${c.home}`, { home: c.home }, false) : reason('leader', 'no merge leader confirmed yet (the tick claims it)');
}
/** the claims as last fetched (no network; {} with no ledger endpoint f, before its repo exists or before a first fetch). A git failure
 *  throws: read as {} it restarted every foreign claim's stale timer */
export const localClaims = f => (f && fs.existsSync(path.join(f.dir, 'HEAD')) ? readClaims(f).claims : {});

// ---------- the home's own bookkeeping: <state>/sync/<file> (local, never published) ----------
// own: { key: { project, home, lane, nonce, n, confirmed_ms } } (confirmed_ms = this clock when a claim / renew push landed: the fence);
// seen: the observer's clock; holds: { RUN-n: { why, home, lane, kind } } (queued runs a claim holds); rows: { rows: [digest rows] };
// leader: { key, project, home, nonce, n, confirmed_ms } (this home's merge leader claim, S6a); prs: { branch: { tip, status, why, url } }
// (a non-leader's PRs of its DONE lane branches, so an opened PR costs no gh call per tick)
export const SYNC_FILES = { own: 'claims-own.json', seen: 'claims-seen.json', holds: 'claim-holds.json', rows: 'claims-digest.json', leader: 'leader.json', prs: 'leader-prs.json' };
const syncPath = (state, name) => path.join(state, 'sync', SYNC_FILES[name]);
// none yet = {}; a corrupt one throws (read as {} the home forgot its own claims and stopped renewing them)
export const readSync = (state, name) => { try { return JSON.parse(fs.readFileSync(syncPath(state, name), 'utf8')) || {}; } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } };
export function writeSync(state, name, v) { atomicWrite(syncPath(state, name), JSON.stringify(v, null, 1), { dir: true }); }
/** read-modify-write of one sync file -> the new value */
export const updateSync = (state, name, fn) => { const v = fn(readSync(state, name)); writeSync(state, name, v); return v; };
/** fetch + read every entry of the claims branch: { key: entry } */
export const listClaims = f => under(f, () => { fetchRefs(f); return readClaims(f).claims; });
