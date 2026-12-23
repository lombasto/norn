// controller-window H2 (RM-a-104, PLAN sec. 4 Deploy row): a project's deploy step, as code. project.json `deploy: { cmd, when: landing |
// order, timeout_min }` (no default command: no key, no deploy). Norn runs it after a landing (when = landing: main's tip moved to a commit
// no deploy has had) or on order (`norn deploy --run`, a card from the chat), in the project root, and records each one in
// <state>/deploy.jsonl: queue (commit, by, log) -> start (pid) -> end (result ok | failed | timeout, exit code). A failure mails the
// controller and is never retried by itself: a commit with a record is never deployed again by the tick. Before it a hand session
// deployed over ssh 48 times (PLAN 1.2); "is it deployed" is now the strip's fact (deployFact), no model.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { killTree } from './killtree.mjs';
import { running } from './procs.mjs';
import { sendMail } from './mail.mjs';
import { mainRef } from './intents.mjs';
import { deliverableConfig } from './deliverables.mjs';
import { spawnDetached } from './mergeq.mjs';
import { fwd } from './config.mjs';
import { leaveRunTemp } from './scratch.mjs';

export const deployFile = state => path.join(state, 'deploy.jsonl');
const logOf = (state, id) => fwd(path.join(state, 'logs', 'deploy', `${id}.log`));
const short = c => String(c ?? '?').slice(0, 7);
const DEFAULT_MIN = 30;   // the merge gate's default limit (mergeq.mjs runGate): a deploy is a command of the same kind
const LOST_MS = 10 * 60e3;   // a queued deploy whose child never started is no longer in flight after this
/** the project's deploy step, or null (no key: nothing is ever deployed) */
export const deployOf = p => (p?.deploy?.cmd ? p.deploy : null);

const textOf = state => { try { return fs.readFileSync(deployFile(state), 'utf8'); } catch { return ''; /* no deploy.jsonl yet (no deploy, not armed): no records, the next tick arms */ } };
const lines = t => t.split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });   // a torn last line (a crash mid-append) is skipped
const append = (state, e) => { fs.mkdirSync(state, { recursive: true }); const x = { ts: new Date().toISOString(), ...e }; fs.appendFileSync(deployFile(state), JSON.stringify(x) + '\n'); return x; };
/** every deploy, oldest first: { id, commit, by, log, queued_at, pid?, started_at?, result?, code?, ended_at?, mail? } (the arming line is no deploy) */
export const readDeploys = state => fold(textOf(state));
function fold(t) {
  const by = new Map();
  for (const l of lines(t)) {
    if (l.ev === 'queue') by.set(l.id, { id: l.id, commit: l.commit, by: l.by, log: l.log, queued_at: l.ts });
    const d = by.get(l.id); if (!d) continue;
    if (l.ev === 'start') Object.assign(d, { pid: l.pid, started_at: l.ts });
    if (l.ev === 'end') Object.assign(d, { result: l.result, code: l.code, ended_at: l.ts, ...(l.mail ? { mail: l.mail } : {}) });
  }
  return [...by.values()];
}
// in flight: not ended, and its process alive (started) or its child still due to start (queued); a dead one blocks nothing
const inFlight = (d, now = Date.now()) => !d.result && (d.pid ? running(d.pid) : now - Date.parse(d.queued_at) < LOST_MS);

/** queue a deploy of commit and start it detached (`norn deploy --exec <id>`); -> the queued deploy */
export function startDeploy(p, state, { commit, by, metaCmd, spawnFn }) {
  if (!deployOf(p)) throw new Error(`${p.name}: no deploy step (project.json deploy.cmd)`);
  const id = `${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${short(commit)}`;
  append(state, { ev: 'queue', id, commit, by, log: logOf(state, id) });
  const args = [metaCmd, 'deploy', '--exec', id, ...(p.file ? ['--project', p.file] : []), '--state', state];
  const r = spawnFn ? spawnFn(process.execPath, args) : spawnDetached(process.execPath, args, p.root);
  return { ...readDeploys(state).find(d => d.id === id), spawned: r?.pid ?? null };
}

/**
 * the tick's step: when = landing and main's tip (tip; else the project repo's origin main, as the tick last fetched it) is a commit no
 * deploy has had, start one. The first tick that sees the step only arms it at the tip: what was on main before the key is no landing.
 * One at a time: a newer tip waits for the deploy in flight. -> the tick log's words, or null (nothing to do)
 */
export function tickDeploy(p, state, { tip, metaCmd, spawnFn } = {}) {
  if (deployOf(p)?.when !== 'landing') return null;
  if (tip === undefined) { const c = deliverableConfig(p); tip = c.repo && fs.existsSync(c.repo) ? mainRef(c.repo, { main: c.main, remote: c.remote }).sha : null; }
  if (!tip) return null;
  const all = lines(textOf(state));
  if (all.some(l => l.commit === tip)) return null;   // deployed, failed or armed at this commit: never twice for one commit
  if (!all.length) { append(state, { ev: 'base', commit: tip, by: 'landing' }); return `deploy: armed at ${short(tip)} - the next landing deploys`; }
  const busy = readDeploys(state).find(d => inFlight(d));
  if (busy) return `deploy: ${busy.id} in flight - ${short(tip)} waits for it`;
  const d = startDeploy(p, state, { commit: tip, by: 'landing', metaCmd, spawnFn });
  return `deploy ${d.id} of ${short(tip)} started (pid ${d.spawned ?? '?'}, log ${d.log})`;
}

/**
 * run the queued deploy id in the foreground: its command in the project root (an argument list as given, a string through the shell;
 * windowsHide), NORN_DEPLOY_COMMIT = the commit, output to its log; past timeout_min the tree of the process it started is killed. A
 * result other than ok mails the controller. -> { id, commit, result, code, log, mail? }
 */
export async function runDeploy(p, state, id) {
  const c = deployOf(p);
  if (!c) throw new Error(`${p.name}: no deploy step (project.json deploy.cmd)`);
  const d = readDeploys(state).find(x => x.id === id);
  if (!d) throw new Error(`no deploy ${id} in ${fwd(deployFile(state))}`);
  if (d.started_at) throw new Error(`deploy ${id} already started at ${d.started_at}`);
  fs.mkdirSync(path.dirname(d.log), { recursive: true });
  const fd = fs.openSync(d.log, 'w'), min = c.timeout_min ?? DEFAULT_MIN, t0 = Date.now();
  fs.writeSync(fd, `norn: deploy ${id} of ${d.commit} (${d.by}) in ${fwd(p.root)}: ${Array.isArray(c.cmd) ? JSON.stringify(c.cmd) : c.cmd}\n`);
  // the child's env: Norn's own META_* stay out (a deploy is no run of this state), the commit goes in. What it starts can outlive a run that asked for it: no run's temp folder
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('META_'))), NORN_DEPLOY_COMMIT: d.commit };
  leaveRunTemp(env);
  const { code, timedOut, error } = await new Promise(resolve => {
    let child, late = false, done = false;
    const end = (code, error) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, timedOut: late, error }); };
    const timer = setTimeout(() => { late = true; killTree(child?.pid, { state, killer: `deploy ${id} pid ${process.pid}`, reason: `deploy past ${min} min: log ${d.log}` }); }, min * 60e3);
    // an argument list runs without a shell; a string runs through the project's shell
    const [exe, args, shell] = Array.isArray(c.cmd) ? [c.cmd[0], c.cmd.slice(1), false] : [c.cmd, [], true];
    try { child = spawn(exe, args, { cwd: p.root, windowsHide: true, shell, detached: process.platform !== 'win32', stdio: ['ignore', fd, fd], env }); } catch (e) { end(-1, e.message); return; }
    append(state, { ev: 'start', id, pid: child.pid ?? null });
    child.on('error', e => end(-1, e.message));
    child.on('exit', code => end(code ?? -1));
  });
  const secs = Math.round((Date.now() - t0) / 1000), result = timedOut ? 'timeout' : code === 0 ? 'ok' : 'failed';
  try { fs.writeSync(fd, `norn: ${result}${error ? ` - ${error}` : ''} (exit ${code}, ${secs} s)\n`); fs.closeSync(fd); } catch { /* the log only: the record below holds the result */ }
  let mail = null;
  if (result !== 'ok') {
    const why = timedOut ? `stopped past its ${min} min limit` : error ? `could not start: ${error}` : `exit ${code}`;
    mail = sendMail(state, { by: 'tick', to: 'role:controller', subject: `deploy failed: ${p.name} ${short(d.commit)} (${result})`,
      body: `Norn's deploy ${id} of ${d.commit} (${d.by}) ${why} after ${secs} s. Log: ${d.log}. Norn does not retry it: the next landing deploys, or norn deploy --run.` }).id;
  }
  append(state, { ev: 'end', id, result, code, secs, ...(mail ? { mail } : {}) });
  return { id, commit: d.commit, result, code, log: d.log, ...(mail ? { mail } : {}) };
}

/** the strip's fact: the newest finished deploy { commit, result, at } of a project with the step; null without the step or a deploy */
export const deployFact = (p, state) => (deployOf(p) ? factOf(readDeploys(state)) : null);
/** deployFact on fs.promises: the strip's GET (routes/shell.mjs headcountOf) never reads sync */
export async function deployFactA(p, state) {
  if (!deployOf(p)) return null;
  let t; try { t = await fs.promises.readFile(deployFile(state), 'utf8'); } catch { return null; /* no deploy.jsonl yet: no deploy to tell, the strip says nothing until the first one ends */ }
  return factOf(fold(t));
}
const factOf = ds => { const d = ds.filter(x => x.result).at(-1); return d ? { commit: d.commit, result: d.result, at: d.ended_at } : null; };
