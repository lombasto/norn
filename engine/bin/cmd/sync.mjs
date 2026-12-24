// `norn claim|sync|ledger` command handlers.
import fs from 'node:fs';
import path from 'node:path';
import { homeOf, HOME_RE } from '../../lib/records.mjs';
import { ConfigError, loadProject, loadMachine, metaRoot, fwd } from '../../lib/config.mjs';
import { RunError } from '../../lib/runerrors.mjs';
import { syncPolicy } from '../../lib/policy.mjs';
import { ledgerConfig, ledgerStatus, ledgerLog, ledgerRestore } from '../../lib/ledger.mjs';
import { publishHome, syncPass, syncStatus, homeIdOf, ringHome, loopOf, LOOP, doorbellOf, syncedDirs, syncJoin } from '../../lib/sync.mjs';
import { reconcile } from '../../lib/reconcile.mjs';
import { ClaimsError, fedOf } from '../../lib/claimsref.mjs';
import { syncCut, cutLines } from '../../lib/synccut.mjs';
import { localClaims, listClaims, allowPair, releaseWork, dropAllows, takeWork, observeClaims, readSync, updateSync, writeSync } from '../../lib/claims.mjs';
import { fail } from '../../lib/clierr.mjs';
import { where } from './shared.mjs';

// ---------- RM-46 S2a / S2b: norn claim list | allow | release | take (the claims branch of the ledger remote) ----------
export const CLAIM_USAGE = "norn claim list [--project P] | allow <home>/<lane> <home>/<lane> --project P [--why W] | release <lane> [--with-allow] --project P | take <home>/<lane> --project P  [--machine F]    (work claims on the ledger remote's claims branch: list every entry, let two homes' claims overlap (owner), CAS-delete this home's own claim (its allow files stay until the lane is done or archived; --with-allow deletes them too), take over another home's STALE claim (owner; stale = its nonce and n unchanged for lease_s + policy.sync.stale_grace_s on this home's clock); the home id is the project's home.json)";

export function claimCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {}, pos = [];
  const usage = msg => fail(err, msg, CLAIM_USAGE);
  if (!['list', 'allow', 'release', 'take'].includes(sub)) return usage(sub ? `unknown claim subcommand ${sub}` : 'missing subcommand');
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--with-allow') { if (sub !== 'release') return usage('--with-allow is for claim release'); f.withAllow = true; continue; }
    const k = { '--project': 'project', '--why': 'why', '--machine': 'machine' }[rest[i]];
    if (!k) { if (rest[i].startsWith('--')) return usage(`unexpected ${rest[i]}`); pos.push(rest[i]); continue; }
    if (rest[i + 1] === undefined) return usage(`${rest[i]} needs a value`);
    f[k] = rest[++i];
  }
  if (pos.length !== { list: 0, allow: 2, release: 1, take: 1 }[sub]) return usage(`claim ${sub}: wrong number of arguments`);
  if (sub !== 'list' && !f.project) return usage(`claim ${sub} needs --project`);
  try {
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    const cfg = ledgerConfig(fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, { metaRoot: root, machineFile: mf }), fe = fedOf(cfg);
    if (!fe) { err('error: claims need the ledger with a remote (machine.json ledger.remote)'); return 1; }
    if (sub === 'list') {
      const rows = Object.entries(listClaims(fe)).filter(([k]) => !f.project || k.split('/').includes(f.project)).sort(([a], [b]) => a.localeCompare(b));
      for (const [k, c] of rows) out(c?.kind === 'work' ? `${k}  n=${c.n} run=${c.run ?? '-'} renewed ${c.renewed_at}  items ${(c.items || []).join(',') || '-'}  scope ${(c.scope || []).join(' ')}` : k);
      if (!rows.length) out('no claims');
      return 0;
    }
    if (sub === 'allow') {
      const r = allowPair(fe, { project: f.project, a: pos[0], b: pos[1], why: f.why || '' });
      out(r.exists ? `already allowed: ${r.key}` : `allowed: ${r.key}`);
      return 0;
    }
    const state = path.join(cfg.state_root, f.project), home = homeOf(state)?.id;
    if (!home) { err(`error: project ${f.project} is not synced (no home.json in its state dir)`); return 1; }
    if (sub === 'take') {   // S2b (SPEC 4.5): only a stale claim; the observer's clock (claims-seen.json) is this home's, brought up to the fetched tip first
      const m = /^([a-z][a-z0-9]{0,7})\/(.+)$/.exec(pos[0]);
      if (!m) return usage(`claim take ${pos[0]}: want <home>/<lane>`);
      if (m[1] === home) { err(`error: ${pos[0]} is this home's own claim - norn claim release ${m[2]} --project ${f.project}`); return 1; }
      const claims = listClaims(fe), now = Date.now(), seen = updateSync(state, 'seen', cur => observeClaims(claims, cur, { home, now }));
      const r = takeWork(fe, { project: f.project, home: m[1], lane: m[2], seen, now, pol: syncPolicy(), by: 'owner' });
      if (r.gone) { out(`no claim ${r.key}`); return 0; }
      if (r.notStale) { err('error: ' + r.why); return 3; }
      if (r.busy) { err('error: ' + r.why); return 1; }
      const rows = readSync(state, 'rows');
      writeSync(state, 'rows', { ...rows, events: [...(rows.events || []), { kind: 'taken', id: r.key, why: `${pos[0]} taken over by the owner on ${home} (stale at n=${r.claim.n})`, ms: now, at: new Date(now).toISOString() }] });
      out(`taken over: ${r.key} (stale at n=${r.claim.n}); ${m[1]} stops its run at its next renew`);
      return 0;
    }
    const r = releaseWork(fe, { project: f.project, home, lane: pos[0] });
    if (r.busy) { err('error: ' + r.why); return 1; }
    out(r.gone ? `no claim ${r.key}` : `released: ${r.key}`);
    if (!f.withAllow) { for (const k of r.kept || []) out(`kept allow: ${k} (--with-allow deletes it)`); return 0; }
    // RM-b-87 S1: the owner takes the pass back now rather than at the lane's end (the tick's sweep)
    const d = dropAllows(fe, { project: f.project, home, lanes: [pos[0]], why: 'norn claim release --with-allow' });
    if (d.busy) { err('error: ' + d.why); return 1; }
    for (const k of Object.keys(d.removed)) out(`deleted allow: ${k}`);
    return 0;
  } catch (e) { if (e instanceof ClaimsError) { err('error: ' + e.message); return 2; } throw e; }
}

// ---------- RM-46 S1b: norn sync cut (multi-home SPEC sec. 6; the cut tool: engine/lib/synccut.mjs) ----------
const SYNC_CUT_USAGE = 'norn sync cut --project P --home <id> [--bare] [--apply] [--machine F]    (the one cut that makes this project a home of a synced project: a dry run by default that prints every rename; --apply registers the home on the claims branch, renames the lane branches (local + origin; an open PR keeps its), rewrites the logs, renames the files keyed by id and writes home.json + ID-MAP.md. --bare: the first home, which keeps its bare ids. Pre-conditions: the project paused, no run running or queued, the lane worktrees clean)';

function syncCutCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {};
  const usage = msg => fail(err, msg, SYNC_CUT_USAGE);
  if (sub !== 'cut') return usage(sub ? `unknown sync subcommand ${sub}` : 'missing subcommand');
  for (let i = 0; i < rest.length; i++) {
    if (['--bare', '--apply'].includes(rest[i])) { f[rest[i].slice(2)] = true; continue; }
    const k = { '--project': 'project', '--state': 'state', '--home': 'home', '--machine': 'machine' }[rest[i]];
    if (!k) return usage(`unexpected ${rest[i]}`);
    if (rest[i + 1] === undefined) return usage(`${rest[i]} needs a value`);
    f[k] = rest[++i];
  }
  if (!f.home) return usage('sync cut needs --home <id>');
  if (!HOME_RE.test(f.home)) return usage(`--home ${f.home}: want [a-z][a-z0-9]{0,7}`);
  try {
    const { project, state } = where(f, env);
    if (!project) return usage('sync cut needs --project (its repo holds the lane branches)');
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    const cfg = ledgerConfig(fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, { metaRoot: root, machineFile: mf });
    const r = syncCut({ state, project, home: f.home, bare: !!f.bare, apply: !!f.apply, ledger: cfg, machineFile: mf });
    for (const l of cutLines(r, { project: project.name, home: f.home, apply: !!f.apply })) out(l);
    return r.refused.length ? 1 : 0;
  } catch (e) { if (e instanceof RunError || e instanceof ConfigError || e instanceof ClaimsError) { err('error: ' + e.message); return 2; } throw e; }
}

// ---------- RM-46 S6b: norn sync join (multi-home SPEC 8 S6b; engine/lib/sync.mjs syncJoin calls the cut, register, publish + fetch stages) ----------
const SYNC_JOIN_USAGE = 'norn sync join --home <id> --ledger <remote> [--doorbell-topic t] [--i-checked-private] [--machine F]    (this machine joins the synced projects of the ledger remote as home <id>, in order: check access, check the ledger repo is private (a public one is refused; when gh cannot say, --i-checked-private), register the home, write machine.json ledger { remote, home_id, doorbell.topic }, cut each local project the ledger names (the dry run shown, then applied; a project not paused is paused for the cut and resumed at the end), the first publish + fetch, then print the collaborator step for the ledger owner. A taken id is refused; a re-join is a no-op)';

function syncJoinCmd(argv, env, out, err) {
  const f = {}, rest = argv.slice(1);
  const usage = msg => fail(err, msg, SYNC_JOIN_USAGE);
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--i-checked-private') { f.checked = true; continue; }
    const k = { '--home': 'home', '--ledger': 'ledger', '--doorbell-topic': 'topic', '--machine': 'machine' }[rest[i]];
    if (!k) return usage(`unexpected ${rest[i]}`);
    if (rest[i + 1] === undefined) return usage(`${rest[i]} needs a value`);
    f[k] = rest[++i];
  }
  if (!f.home || !f.ledger) return usage('sync join needs --home <id> and --ledger <remote>');
  if (!HOME_RE.test(f.home)) return usage(`--home ${f.home}: want [a-z][a-z0-9]{0,7}`);
  try {
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    if (!fs.existsSync(mf)) { err(`error: no machine.json at ${fwd(mf)}: install Norn first (SETUP.md)`); return 1; }
    const projects = [];
    for (const p of loadMachine(mf, { meta: root }).projects || []) { try { projects.push(loadProject(p.config, { meta: root })); } catch (e) { err(`warning: project ${p.name} skipped: ${e.message}`); } }
    const r = syncJoin({ home: f.home, remote: f.ledger, topic: f.topic || null, machineFile: mf, metaRoot: root, projects, iCheckedPrivate: !!f.checked });
    for (const l of r.lines) out(l);
    for (const w of r.refused) err('refused: ' + w);
    return r.refused.length ? 1 : 0;
  } catch (e) { if (e instanceof RunError || e instanceof ConfigError || e instanceof ClaimsError) { err('error: ' + e.message); return 2; } throw e; }
}

// ---------- RM-46 S1c + S4 + S5: norn sync status | publish | fetch | watch | ring | reconcile | cut (home/<id> on the ledger remote; SPEC 4.1-4.3) ----------
export const SYNC_USAGE = 'norn sync status [--json] | publish | fetch | watch | ring | reconcile [--dry-run] [--as <role>]  [--machine F]    (multi-home sync: publish this home\'s shared logs to home/<id> of the ledger remote and ring the doorbell; fetch every other home\'s into <state>/<project>/homes/<h>/ and record the claims seen; watch = the dashboard\'s sync loop without the dashboard (ls-remote every 30 s, a moved head = a fetch; machine.json ledger.doorbell { server?, topic } adds the ntfy doorbell); ring = ring the doorbell with the pushed head; status = one row per home (last push, last poll, what it holds of ours, our mail not acknowledged there, mail waiting here), exit 1 on a broken rule (a heartbeat past policy.sync.heartbeat_min, our mail unacked past policy.mail.unacked_alert_min). On with machine.json ledger.remote and a synced project: home.json { id } names the home; reconcile: one keep / merge / drop owner card per likely duplicate item, directive or decision across homes, the answered ones apply)' + '\n       ' + SYNC_CUT_USAGE + '\n       ' + SYNC_JOIN_USAGE;

export function syncCmd(argv, env, out, err) {
  if (argv[0] === 'cut') return syncCutCmd(argv, env, out, err);
  if (argv[0] === 'join') return syncJoinCmd(argv, env, out, err);
  const [sub, ...rest] = argv, f = {};
  for (let i = 0; i < rest.length; i++) {
    if (sub === 'reconcile' && rest[i] === '--dry-run') { f.dry = true; continue; }
    if (sub === 'reconcile' && rest[i] === '--as' && rest[i + 1] !== undefined) { f.as = rest[++i]; continue; }
    if (sub === 'status' && rest[i] === '--json') { f.json = true; continue; }
    if (rest[i] !== '--machine' || rest[i + 1] === undefined) return fail(err, `unexpected ${rest[i]}`, SYNC_USAGE);
    f.machine = rest[++i];
  }
  if (!['status', 'publish', 'fetch', 'watch', 'ring', 'reconcile'].includes(sub)) return fail(err, sub ? `unknown sync subcommand ${sub}` : 'missing subcommand', SYNC_USAGE);
  try {
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    const machine = fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, cfg = ledgerConfig(machine, { metaRoot: root, machineFile: mf });
    const id = cfg && homeIdOf(cfg);
    if (!id) { err('error: sync is off (it needs machine.json ledger.remote and a synced project: a state dir with home.json)'); return 1; }
    if (sub === 'status') {
      // HOME-MAIL S3 (REPORT 3.3): each project's limits come from its policy (machine.json projects[].config)
      const policyOf = name => { const e = (machine?.projects || []).find(p => p.name === name); try { return e ? loadProject(e.config, { meta: root }).policy : {}; } catch { return {}; } };   // unreadable project config: sync status uses default alert limits
      const s = syncStatus(cfg, { policyOf });
      if (f.json) { out(JSON.stringify(s, null, 2)); return s.broken.length ? 1 : 0; }
      out(`home ${s.home} remote set  published ${s.head ? s.head.slice(0, 10) : 'never'}${s.head && s.head !== s.pushed ? ' (not pushed yet)' : ''}`);
      if (s.stopped) out(`publish stopped: ${s.stopped}`);
      out(s.fetched_at ? `fetched ${s.fetched_at}` : 'never fetched');
      if (s.fetch_error) out(`stale since ${s.fetched_at || 'never'}: the fetch at ${s.failed_at} failed (${s.fetch_error})`);
      if (s.gone.length) out(`gone (copies kept): ${s.gone.join(' ')}`);
      const ago = (t, n) => t ? `${t}${n === null ? '' : ` (${n} min)`}` : 'unknown', box = b => `${b.count}${b.count ? ` (${b.unread} of them unread, oldest ${b.oldest_min} min)` : ''}`;
      for (const p of s.projects) for (const h of p.homes) out(`${p.project} home ${h.home}${h.own ? ' (this home)' : ''}: last push ${h.last_push || 'unknown'}, last poll ${ago(h.last_poll, h.heartbeat_min)}`
        + (h.own ? '' : `, has ${h.holds?.['mail.jsonl'] ?? 'unknown'} of our mail log's ${h.ours['mail.jsonl'] ?? 0} entries, our mail not acknowledged there ${box(h.unacked_there)}, waiting here ${box(h.waiting_here)}${h.gone ? ' (gone)' : ''}`));
      for (const p of s.projects.filter(x => x.error)) out(`${p.project}: no home rows (${p.error})`);
      for (const b of s.broken) out(`${b.rule === 'mail' ? 'late' : 'broken'}: ${b.project} ${b.why}`);
      return s.broken.length ? 1 : 0;
    }
    if (sub === 'reconcile') {   // S5: the likely duplicate pairs across homes -> one owner card each; the answered cards apply first
      const by = f.as || env.META_ROLE;
      if (!f.dry && !by) { err('error: no role: pass --as <role> or set META_ROLE'); return 2; }
      const claims = localClaims(fedOf(cfg));   // the last fetched claims; none = no claim pairs
      for (const { project, state } of syncedDirs(cfg)) {
        const r = reconcile(state, { by, claims, dry: f.dry });
        out(`${project}: ${r.pairs.length} likely duplicate pair${r.pairs.length === 1 ? '' : 's'} ${f.dry ? '(dry run, no card written)' : `, ${r.written.length} card${r.written.length === 1 ? '' : 's'} written (${r.written.join(' ') || '-'})`}; ${r.carded} asked before${r.applied.length ? `; applied ${r.applied.map(a => `${a.q} ${a.choice}`).join(', ')}` : ''}`);
        for (const p of r.pairs) out(`  ${p.kind} ${p.a} + ${p.b}: ${p.why}  "${p.ta.slice(0, 60)}" / "${p.tb.slice(0, 60)}"`);
      }
      return 0;
    }
    if (sub === 'publish') {
      const r = publishHome(cfg);
      if (r.error || r.refused || r.stopped || r.rejected) { err('error: ' + (r.error || r.stopped || r.rejected || `refused: a machine.json secret value in ${r.refused.join(', ')}`)); return 1; }
      out(r.noop ? 'nothing to publish' : `published home/${id}${r.sha ? ' ' + r.sha.slice(0, 10) : ''}, ${r.pushed ? 'pushed' : `not pushed (${r.offline}): the next pass retries`}`);
      return r.pushed && !r.heartbeat ? ringCli(cfg, out).then(() => 0) : 0;   // SPEC 4.3: after each push (HOME-MAIL S1: a heartbeat rings no doorbell)
    }
    if (sub === 'ring') return ringCli(cfg, out).then(r => (r.error ? 1 : 0));
    if (sub === 'watch') {   // long-running like norn dash: the same loop the dashboard server runs; Ctrl+C stops it
      const loop = loopOf(cfg, { log: s => out(`${new Date().toISOString()} ${s}`), timers: { setTimeout, clearTimeout } });
      out(`sync watch: home ${id}, ls-remote every ${LOOP.poll_s} s, doorbell ${doorbellOf(cfg) ? 'on' : 'off (poll only)'} (Ctrl+C stops)`);
      for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { loop.stop(); process.exitCode = 130; });
      loop.start();
      return undefined;
    }
    const r = syncPass(cfg);
    if (r.error) { err(`error: fetch failed, the last copies stay: ${r.error}`); return 1; }
    out(`fetched ${r.homes.length} home${r.homes.length === 1 ? '' : 's'} (${r.homes.join(' ') || '-'}), ${r.written.length} copies written`);
    if (r.gone.length) out(`gone (copies kept): ${r.gone.join(' ')}`);
    // HOME-MAIL S2: an urgent arrival for this home's controller reaches the owner at once (class alert); a failed send is a line, never a failed fetch
    if (!r.notices.length) return 0;
    return import('../../lib/notify.mjs').then(({ notify }) => Promise.all(r.notices.map(n => notify({ title: n.title, body: n.body, cls: 'alert', machine, state: path.join(cfg.state_root, n.project), env })
      .then(() => out(`urgent mail ${n.id}: owner notified`), e => out(`urgent mail ${n.id}: notice not sent (${e.message})`))))).then(() => 0);
  } catch (e) {
    err('error: ' + e.message);
    return e instanceof ConfigError ? 2 : 1;
  }
}

// the doorbell ring of the CLI: one line, never a failed publish (the other homes poll)
async function ringCli(cfg, out) {
  const r = await ringHome(cfg);
  if (r.rung) out(`doorbell rung (${r.rung.slice(0, 10)})`); else if (r.error) out(`doorbell not rung (the other homes poll): ${r.error}`); else if (r.nothing) out('doorbell: nothing pushed yet');
  return r;
}

// ---------- GTP-LEDGER: norn ledger status | log [-n N] | restore --at <sha> --to <scratch dir> (read-only on live state) ----------
export const LEDGER_USAGE = 'norn ledger status | log [-n N] | restore --at <sha> --to <scratch dir>  [--machine F]    (the git-backed Norn ledger; machine.json ledger slot)';

export function ledgerCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {};
  for (let i = 0; i < rest.length; i++) {
    const k = { '-n': 'n', '--at': 'at', '--to': 'to', '--machine': 'machine' }[rest[i]];
    if (!k || rest[i + 1] === undefined) return fail(err, `unexpected ${rest[i]}`, LEDGER_USAGE);
    f[k] = rest[++i];
  }
  if (!['status', 'log', 'restore'].includes(sub)) return fail(err, sub ? `unknown ledger subcommand ${sub}` : 'missing subcommand', LEDGER_USAGE);
  try {
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    const cfg = ledgerConfig(fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, { metaRoot: root, machineFile: mf });
    if (!cfg) { err('error: the ledger is off (no ledger slot in machine.json; add "ledger": {} to turn it on)'); return 1; }
    if (sub === 'status') {
      const s = ledgerStatus(cfg);
      out(`ledger ${s.dir} (work tree ${s.root}) branch ${s.branch} remote ${s.remote ? 'set' : 'none'}`);
      if (!s.exists) { out('no repo yet: the first tick pass creates it'); return 0; }
      out(s.head ? `head ${s.head.slice(0, 10)} ${s.date} ${s.subject}` : 'head none (no commit yet)');
      out(`tracked ${s.tracked} pending ${s.pending}${s.later.length ? ` over 5 MB, written once an hour: ${s.later.join(', ')}` : ''}${s.big.length ? ` skipped > 5 MB: ${s.big.join(', ')}` : ''}`);
      return 0;
    }
    if (sub === 'log') { for (const l of ledgerLog(cfg, f.n === undefined ? 20 : Number(f.n))) out(l); return 0; }
    const r = ledgerRestore(cfg, { at: f.at, to: f.to });
    out(`restored ${r.sha.slice(0, 10)} into ${r.to}`);
    return 0;
  } catch (e) {
    err('error: ' + e.message);
    return e instanceof ConfigError ? 2 : 1;
  }
}

// W9B (PLAN-W9 3.3): the commands of this module. norn.mjs loads the folder and merges every module's table, so a new command is one
// entry here and no line of norn.mjs
export const COMMANDS = {
  claim: { run: claimCmd, usage: CLAIM_USAGE, help: [['Plumbing', 100, 'norn claim                       the multi-home work claims (list, allow a pair, release, take over a stale one)']] },
  sync: { run: syncCmd, usage: SYNC_USAGE, help: [['Plumbing', 110, 'norn sync                        the multi-home sync (status, publish home/<id>, fetch the other homes\' copies)']] },
  ledger: { run: ledgerCmd, usage: LEDGER_USAGE, help: [['Machine', 70, 'norn ledger                      the git-backed ledger of the state']] },
};
