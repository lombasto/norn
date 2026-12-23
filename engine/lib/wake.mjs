// orphan-loops S1: `norn wait`, the controller's one wake call (owner 2026-12-03: "watch loop spam" - a hand-written `while true; norn runs;
// gh pr list; git ls-remote; sleep 45` Monitor script outlived each Monitor, ~100 live at once). It blocks until the first event of the
// asked kinds, tells every event that arrived together, and returns; the controller acts and calls it again. Built so it cannot pile up:
//   reads    only Norn's state files, which the tick and the sync loop keep fresh: runs.jsonl (runs), records.jsonl (questions, the
//            owner's words in a thread), mail.jsonl (mail; each of them also under homes/<h>/ for the other homes' copies), branches.json
//            (main_sha, prs) and deliverables-pr.json (the PR answers). No gh, no git, no norn child; fs.watch on the dirs plus a slow
//            stat pass (fs.watch misses on Windows), never a tight poll. The one exception is mail's stale fetch (waitFetch below): the
//            tick's own fetch, run in-process only when nothing fetched the other homes for policy.sync.tick_fetch_min.
//   lease    one waiter per (project = state dir, role, home): <state>/wake/<role>@<home>.lease.json { pid, ppid, started }. A new waiter
//            writes it; an older one sees another pid there at its next look and returns "replaced by pid N".
//   ends     at its parent's death (looked at on each wake and each minute), at --timeout-min, and at policy.wake.cap_min whatever
//            --timeout-min says.
//   cursor   <state>/wake/<role>@<home>.cursor.json: where the last waiter that returned left each log and its PR / main snapshot, so an
//            event between two calls is told by the next one (the first waiter ever starts at the end: no replay of history).
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './atomic.mjs';
import { RecordError, homeOf, roleAddr, recordsFile, KINDS, loadState } from './records.mjs';
import { checkMail, formatMail } from './mail.mjs';
import { tickFetch as realTickFetch, alertLimits } from './sync.mjs';
import { notify as realNotify } from './notify.mjs';
import { ledgerConfig } from './ledger.mjs';
import { loadMachine, metaRoot } from './config.mjs';
import { withDefaults } from './policy.mjs';
import { watchDir } from './watchdir.mjs';
import { readJsonS as readJson } from './fsnap.mjs';   // a missing or half-written file = null: the next look reads it again

export const WAKE_KINDS = ['runs', 'prs', 'main', 'questions', 'owner', 'mail'];
export const STAT_MS = 15000;     // the stat fallback: a look at every file this often, whatever fs.watch said
export const CHECK_MS = 60000;    // the parent, the lease and mail's stale fetch: once a minute (and the lease / parent on each wake)
const SETTLE_MS = 150;            // a burst of writes (an event + its fold, a rename) is one wake: the events that arrived together
const MAX_LINES = 40;
export const WAIT_EXIT = { events: 0, timeout: 2, replaced: 3, parent: 3 };

const clip = (t, n = 160) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const sha7 = s => String(s ?? '-').slice(0, 7);
const writeJson = (f, j) => atomicWrite(f, JSON.stringify(j), { dir: true });
const sizeOf = f => { try { return fs.statSync(f).size; } catch { return 0; } };
const stamp = f => { try { const st = fs.statSync(f); return `${st.mtimeMs}:${st.size}`; } catch { return null; } };
/** the process whose pid this is answers (EPERM: it lives, not ours) */
export const pidAlive = pid => { if (!(pid > 0)) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

const homeDirs = state => { try { return fs.readdirSync(path.join(state, 'homes'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(state, 'homes', d.name)); } catch { return []; } };
const wakeDir = state => path.join(state, 'wake');
const keyOf = (state, by) => `${by}@${homeOf(state)?.id ?? 'local'}`;
export const leaseFile = (state, by = 'controller') => path.join(wakeDir(state), `${keyOf(state, by)}.lease.json`);
const cursorFile = (state, by) => path.join(wakeDir(state), `${keyOf(state, by)}.cursor.json`);

/** the logs a waiter tails for its kinds: [{ file, mail (a mail log: a growth = a look at the box) }] */
function logsOf(state, kinds) {
  const dirs = [state, ...homeDirs(state)], out = [];
  if (kinds.has('runs')) out.push({ file: recordsFile(state, 'run') });   // runs are not shared: this home's own
  if (kinds.has('questions') || kinds.has('owner')) for (const d of dirs) out.push({ file: recordsFile(d, 'question') });
  if (kinds.has('mail')) for (const d of dirs) out.push({ file: recordsFile(d, 'mail'), mail: true });
  return out;
}
/** the whole lines appended to f since byte `from`: { events, end } (a partial last line waits for its newline; a shorter file = rewritten: from its end) */
function tail(f, from) {
  let fd;
  try { fd = fs.openSync(f, 'r'); } catch { return { events: [], end: 0 }; }
  try {
    const size = fs.fstatSync(fd).size;
    if (size <= from) return { events: [], end: size };
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    const cut = buf.lastIndexOf(0x0a);
    if (cut < 0) return { events: [], end: from };
    const events = buf.subarray(0, cut).toString('utf8').split('\n').flatMap(l => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } });
    return { events, end: from + cut + 1 };
  } finally { fs.closeSync(fd); }
}
/** a run event's line, or null when it leaves the run's state as it was. run(id) = the run's folded record: only a start and a queue event carry the lane and the
 *  stage, so 32 of the 61 lines a controller got on 21 December were "run RUN-n exited (done)", and it had to ask what that was */
function runEventLine(e, run) {
  const d = e.data || {}, refused = e.ev === 'resume' && d.refused, to = refused ? 'is not resumed' : e.to ?? KINDS.run.events[e.ev]?.to;
  if (!to) return null;
  const r = run(e.id), { lane, stage } = r?.data ?? d, next = ['fill', 'withdraw'].includes(e.ev) ? d.next : e.ev === 'end' ? r?.resume?.next : null;
  return `run ${e.id} ${to}${d.outcome ? ` (${d.outcome})` : ''}${lane ? ` lane ${lane}${stage ? ' ' + stage : ''}` : ''}${d.resume_of ? `, resumes ${d.resume_of}` : ''}${next ? `, goes on as ${next}` : ''}${refused ? `: ${clip(d.refused)}` : ''}`;
}
const QWORD = { create: 'opened', reopen: 'reopened', answer: 'answered', withdraw: 'withdrawn', supersede: 'superseded' };
/** a question event's line for the asked kinds, or null: the owner's words in its thread are the kind owner, its opening and what became of it the kind questions */
function questionLine(e, kinds) {
  if (e.ev === 'say' && kinds.has('owner')) return `owner wrote in ${e.id}: ${clip(e.data?.text)}`;
  if (QWORD[e.ev] && kinds.has('questions')) return `question ${e.id} ${QWORD[e.ev]}${e.ev === 'create' && e.data?.title ? `: ${clip(e.data.title)}` : ''}${e.data?.choice ? ` (${e.data.choice})` : ''}`;
  return null;
}
/** one event's line for the asked kinds, or null */
const lineOf = (e, kinds, run) => (e.kind === 'run' && kinds.has('runs') ? runEventLine(e, run) : e.kind === 'question' ? questionLine(e, kinds) : null);
/** the PRs as Norn last saw them: { url: { n, state, head, sha } } - branches.json's list (open and recent) over deliverables-pr.json's answers, but a
 *  merge either holds stays one: the list is the older of the two after a merge, and the controller was told of 36 merges 16 min late at the median */
function prsOf(state) {
  const m = {}, num = u => String(u).match(/\/pull\/(\d+)/)?.[1] ?? u;
  for (const [url, v] of Object.entries(readJson(path.join(state, 'deliverables-pr.json')) || {})) m[url] = { n: num(url), state: String(v?.state ?? '').toLowerCase(), head: null, sha: null };
  for (const p of readJson(path.join(state, 'branches.json'))?.prs || []) { const k = p.url || `#${p.number}`, st = String(p.state ?? '').toLowerCase(); m[k] = { n: p.number ?? num(p.url), state: m[k]?.state === 'merged' ? 'merged' : st, head: p.head ?? null, sha: p.sha ?? null }; }
  return m;
}
function prLines(was, now) {
  const out = [];
  for (const [url, p] of Object.entries(now)) {
    const o = was[url], head = p.head ? ` (${p.head})` : '';
    if (!o) out.push(`pr #${p.n} ${p.state}${head}`);
    else if (o.state !== p.state) out.push(`pr #${p.n} ${o.state} -> ${p.state}${head}`);
    else if (p.state === 'open' && o.sha && p.sha && o.sha !== p.sha) out.push(`pr #${p.n} new head ${sha7(p.sha)}${head}`);
  }
  return out;
}
/** main's sha as the beat last fetched it (a minute old at most), then as the last branch scan saw it (up to a tick old, or newer: any fetch moves it) */
const mainsOf = state => [readJson(path.join(state, 'beat.json'))?.sha, readJson(path.join(state, 'branches.json'))?.main_sha].filter(Boolean);

/**
 * Wait for the first event of `kinds` in this state. o: { kinds (default all), by (the reader: its lease, cursor and mail box), timeoutMin
 * (null = the cap), capMin, fetch (mail's stale fetch or null), pid / ppid (this waiter, its parent), alive (pid -> bool), statMs, checkMs }.
 * -> Promise<{ why: events|timeout|replaced|parent, lines, by (the pid that replaced it / the parent that died), min, capped }>.
 */
export function wake(state, { kinds = WAKE_KINDS, by = 'controller', timeoutMin = null, capMin = 60, fetch = null, pid = process.pid, ppid = process.ppid, alive = pidAlive, statMs = STAT_MS, checkMs = CHECK_MS } = {}) {
  const want = new Set(kinds), lease = leaseFile(state, by), curF = cursorFile(state, by), to = roleAddr(by, state);
  const capped = timeoutMin === null || timeoutMin > capMin, min = capped ? capMin : timeoutMin;
  writeJson(lease, { pid, ppid, started: new Date().toISOString() });
  // the cursor: the last returned waiter's place in each log, else the log's end now; a log that appears later (a new home's copy) from its start
  const saved = readJson(curF), logs = {}, snap = { prs: saved?.prs ?? null, main: [saved?.main ?? []].flat(), stamps: {} };
  for (const { file } of logsOf(state, want)) logs[file] = saved?.logs && file in saved.logs ? saved.logs[file] : sizeOf(file);
  if (!saved) { snap.prs = prsOf(state); snap.main = mainsOf(state); }
  const place = f => logs[f] ?? 0;
  let firstMail = true;
  const look = () => {
    const lines = [];
    let mailGrew = firstMail;
    firstMail = false;
    for (const { file, mail } of logsOf(state, want)) {
      const t = tail(file, place(file));
      logs[file] = t.end;
      if (mail) { mailGrew ||= t.events.length > 0; continue; }
      for (const e of t.events) { const l = lineOf(e, want, id => loadState(state).items[id]); if (l) lines.push(l); }
    }
    if (want.has('prs') || want.has('main')) {
      const st = [...['branches.json', 'deliverables-pr.json'].map(f => stamp(path.join(state, f))), readJson(path.join(state, 'beat.json'))?.sha].join('|');   // the beat writes its file every minute: its sha, never its time
      if (st !== snap.stamps.json) {
        snap.stamps.json = st;
        const prs = prsOf(state), mains = mainsOf(state), main = mains.find(x => !snap.main.includes(x));
        if (want.has('prs') && snap.prs) lines.push(...prLines(snap.prs, prs));
        if (want.has('main') && snap.main.length && main) lines.push(`main moved ${sha7(snap.main[0])} -> ${sha7(main)}`);
        snap.prs = prs; if (mains.length) snap.main = mains;
      }
    }
    if (want.has('mail') && mailGrew) lines.push(...checkMail(state, { by, to, via: 'cli' }).map(formatMail));   // delivers, as norn mail check does
    return lines;
  };
  return new Promise(resolve => {
    const ws = [], timers = [];
    let settle = null, done = false;
    const finish = r => {
      if (done) return;
      done = true;
      for (const w of ws) w.close();
      for (const t of timers) clearTimeout(t), clearInterval(t);
      clearTimeout(settle);
      if (r.why === 'events' || r.why === 'timeout') try { writeJson(curF, { at: new Date().toISOString(), logs: { ...readJson(curF)?.logs, ...logs }, prs: snap.prs, main: snap.main }); } catch { /* the next waiter starts at the end */ }   // a waiter for some kinds keeps the others' places
      if (readJson(lease)?.pid === pid) try { fs.rmSync(lease, { force: true }); } catch { /* the next waiter overwrites it */ }
      const lines = r.lines || [];
      resolve({ min, capped, ...r, lines: lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `... and ${lines.length - MAX_LINES} more (norn runs, norn rec list, norn mail list)`] : lines });
    };
    // the lease and the parent first, on every look: a replaced or orphaned waiter tells nothing (its events stay for the next one)
    const ended = () => {
      const l = readJson(lease);
      if (l && l.pid !== pid) return finish({ why: 'replaced', by: l.pid }), true;
      if (!alive(ppid)) return finish({ why: 'parent', by: ppid }), true;
      return false;
    };
    const check = () => { if (done || ended()) return; const lines = look(); if (lines.length) finish({ why: 'events', lines }); };
    const soon = () => { if (!done && !settle) settle = setTimeout(() => { settle = null; check(); }, SETTLE_MS); };
    for (const d of [state, wakeDir(state), ...(want.has('questions') || want.has('owner') || want.has('mail') ? homeDirs(state) : [])]) {
      try { ws.push(watchDir(d, {}, soon)); } catch { /* the stat pass covers it (and once the folder goes: watchDir closes itself) */ }
    }
    timers.push(setInterval(check, statMs));
    timers.push(setInterval(async () => { if (done || ended()) return; if (fetch && want.has('mail')) await fetch(); check(); }, checkMs));
    timers.push(setTimeout(() => finish({ why: 'timeout' }), min * 60000));
    check();
  });
}

/**
 * The wait's fetch on a synced home (cfg: ledgerConfig's; null = no sync -> null, no fetch at all): one tickFetch per call (a pass only
 * when this home's own fetch is older than fetchMin), a failure printed once per distinct message, each urgent-arrival notice sent as
 * class alert; a notice that fails to send is printed, never thrown (the wait goes on).
 */
export function waitFetch({ cfg, machine = null, fetchMin, env, err, tickFetch = realTickFetch, notify = realNotify }) {
  if (!cfg) return null;
  const said = new Set();
  return async () => {
    let r; try { r = tickFetch(cfg, { min: fetchMin }); } catch (e) { r = { error: e.message }; }
    if (r?.error && !said.has(r.error)) { said.add(r.error); err(`fetch failed, the last copies stay: ${r.error}`); }
    for (const n of r?.notices || []) await notify({ title: n.title, body: n.body, cls: 'alert', machine, state: path.join(cfg.state_root, n.project), env }).catch(e => err(`urgent mail ${n.id}: notice not sent (${e.message})`));
  };
}

/** --for a,b -> the kinds (default all); an unknown kind throws a shape RecordError (the usage first) */
export function kindsOf(flag) {
  if (flag === undefined) return [...WAKE_KINDS];
  const ks = String(flag).split(',').map(k => k.trim()).filter(Boolean), bad = ks.find(k => !WAKE_KINDS.includes(k));
  if (bad || !ks.length) throw new RecordError(`--for: ${bad ? `unknown kind ${bad}` : 'no kind'} (${WAKE_KINDS.join(', ')})`, 2, { shape: true });
  return ks;
}

/**
 * `norn wait` for the CLI: a run (its hook brings its mail) and a check-in (it must not block) are refused with one line, exit 2; a
 * malformed --for / --timeout-min throws a shape RecordError (the usage path). Else -> a promise of the exit code (WAIT_EXIT): the events'
 * lines, or `nothing happened in N min`, `replaced by pid N`, `parent pid N gone`. o: the wake options a test fakes (tickFetch, notify, ...).
 */
export function waitCmd(state, { by, run, kinds: forFlag, timeoutMin, project, env, out, err, tickFetch, notify, ...o }) {
  if (run || by === 'checkin') { err(`error: norn wait is the controller session's: ${run ? `a run gets its mail from the hook (META_RUN_ID=${run})` : 'a check-in must not block'}; read mail with norn mail check`); return 2; }
  const kinds = kindsOf(forFlag), min = timeoutMin === undefined ? null : Number(timeoutMin);
  if (min !== null && !(String(timeoutMin).trim() && min >= 0)) throw new RecordError('--timeout-min wants minutes (a number >= 0)', 2, { shape: true });
  const pol = withDefaults({ policy: project?.policy || {} }).policy;
  let fetch = null;
  if (kinds.includes('mail')) {
    const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json'), machine = fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null;
    fetch = waitFetch({ cfg: ledgerConfig(machine, { metaRoot: root, machineFile: mf }), machine, fetchMin: alertLimits(project?.policy).fetch_min, env, err, tickFetch, notify });
  }
  return wake(state, { kinds, by, timeoutMin: min, capMin: pol.wake.cap_min, fetch, ...o }).then(r => {
    if (r.why === 'events') out(r.lines.join('\n'));
    else if (r.why === 'timeout') out(`nothing happened in ${r.min} min${r.capped && min !== null ? ` (the cap, policy.wake.cap_min ${r.min})` : ''}`);
    else out(r.why === 'replaced' ? `replaced by pid ${r.by}` : `parent pid ${r.by} gone`);
    return WAIT_EXIT[r.why];
  });
}
