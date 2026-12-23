// controller-window H3 (RM-a-104, PLAN sec. 4 Pictures / Pairs row): a picture or a benchmark pair is an ORDER. A hand session made
// them with its raw shell (94 pictures, 51 pairs); Norn's chat has none, so an order queues ONE runner run that runs the project's own
// command (project.json tools.pictures / tools.bench_pair: cmd, timeout_min, out - no default command) under the project's GPU lock and
// QUIET rule, from a brief Norn writes from engine/prompts/ORDER-*.md. Its outputs land in the order's notes folder (Norn's state, never
// a repository). attachOrder reads a finished order: the pictures by option folder (they go on the question's options, I2 draws them),
// a pair's two numbers from pair.json, only when both sides ran the same command. Records: <state>/orders.jsonl, queue then attach.
import fs from 'node:fs';
import path from 'node:path';
import { ENGINE, fwd, expandLate } from './config.mjs';
import { ActError, insideRoots } from './chatact.mjs';
import { loadState } from './records.mjs';
import { quietFlag } from './tick.mjs';
import { LIVE } from './runchain.mjs';
import { jsonLines, appendLines } from './jsonl.mjs';

export const ORDER_KINDS = { pictures: { template: 'ORDER-PICTURES.md', lane: 'shots' }, bench_pair: { template: 'ORDER-BENCH-PAIR.md', lane: 'pair' } };
export const TIMEOUT_MIN = 30;   // a tool with no timeout_min: one run of its command may take this long (the deploy step's default)
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;   // what /api/file serves as a picture (routes/controller.mjs IMAGE)
const KEY = /^[A-Za-z0-9_-]{1,40}$/;   // an option key names its pictures' folder
const NOT_ENDED = [...LIVE, 'lost'];   // a lost run may come back, or its relaunch goes on for it on the order's lane: its outputs wait for that end
export const ordersFile = state => path.join(state, 'orders.jsonl');

/** the orders of a state dir, one per queued run: the queue line, plus { attached, images | numbers, units } once attached */
export function readOrders(state) {
  let text; try { text = fs.readFileSync(ordersFile(state), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const by = new Map();
  for (const l of jsonLines(text)) {
    if (l.ev === 'queue') by.set(l.run, { ...l });
    else if (l.ev === 'attach' && by.has(l.run)) Object.assign(by.get(l.run), { attached: l.ts, images: l.images, numbers: l.numbers, units: l.units });
  }
  return [...by.values()];
}
const append = (state, l) => appendLines(ordersFile(state), [{ ts: new Date().toISOString(), ...l }]);

/** the project's tool for an order kind -> { cmd, timeout_min, out }; none = refused, naming the key to set (Norn has no default command) */
export function toolOf(p, kind) {
  if (!ORDER_KINDS[kind]) throw new ActError(`norn_order: kind is ${Object.keys(ORDER_KINDS).join(' | ')} (got ${JSON.stringify(kind)})`);
  const t = p?.tools?.[kind], who = p?.name ?? 'this project';
  if (!t?.cmd?.length) throw new ActError(`${who} has no tools.${kind}: set tools.${kind} in its project.json - { "cmd": the project's own command (a string or an argument list), "timeout_min": its time limit, "out": the folder it writes into }. Norn has no default command`);
  if (kind === 'pictures' && !t.out) throw new ActError(`tools.pictures of ${who} has no out: set tools.pictures.out in its project.json (the folder its command writes the pictures into)`);
  return { cmd: t.cmd, timeout_min: t.timeout_min ?? TIMEOUT_MIN, out: t.out ?? null };
}
const arg = s => (/[\s"]/.test(s) || s === '' ? JSON.stringify(s) : s);
/** the command line as the runner runs it and as pair.json echoes it: a string as written, an argument list quoted where needed */
export const cmdLine = (cmd, args = []) => [Array.isArray(cmd) ? cmd.map(arg).join(' ') : String(cmd), ...args.map(arg)].join(' ');
const fill = (name, v) => fs.readFileSync(path.join(ENGINE, 'prompts', name), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => { if (!(k in v)) throw new Error(`${name}: unknown placeholder {{${k}}}`); return v[k]; });
const stamp = now => now.toISOString().slice(2, 19).replace(/\D/g, '');   // yymmddhhmmss: an order's lane is its own

/**
 * The order planned and its brief written: p the project, a the chat's order { kind, q?, what?, shots? [{ option, at?, args? }] (pictures),
 * a?, b? (the pair's two folders), args? (the pair's extra arguments) }, o { roots (the folders the chat may name: chatact showRoots), now }.
 * -> { kind, q, lane, notes, brief, worktree, line, budget_min, argv (the `norn run --queue` argument list) }
 */
export function planOrder(p, state, a, { roots, now = new Date() }) {
  const tool = toolOf(p, a.kind), kind = ORDER_KINDS[a.kind];
  const folder = (f, what) => {
    const r = typeof f === 'string' && path.isAbsolute(f) ? insideRoots(roots, f, true) : null;
    if (!r || !fs.statSync(r, { throwIfNoEntry: false })?.isDirectory()) throw new ActError(`norn_order: ${what} ${JSON.stringify(f ?? null)} is outside the project's folders or no folder (an absolute path: the project root, its state, a run / lane worktree)`);
    return fwd(r);
  };
  let q = null;
  if (a.q !== undefined) {
    q = loadState(state).items[a.q];
    if (q?.kind !== 'question') throw new ActError(`norn_order: ${a.q} is not a question`);
    if (q.state !== 'open') throw new ActError(`norn_order: ${a.q} is ${q.state}: an order's results go to an open question`);
  }
  const taken = new Set(readOrders(state).map(o => o.lane));
  let lane = `${kind.lane}-${stamp(now)}`;
  for (let n = 2; taken.has(lane); n++) lane = `${kind.lane}-${stamp(now)}-${n}`;
  const notes = fwd(p.lane_defaults?.notes ? expandLate(p.lane_defaults.notes, { lane }) : path.join(state, 'notes', lane, 'NOTES.md')), dir = path.posix.dirname(notes);
  const lock = p.gpu_lock_file ? `${fwd(p.gpu_lock_file)}. Before each run of the command, wait while that file exists (look every 30 s); then write it yourself, its first line \`<your run id ($META_RUN_ID)> <UTC time>\`, run the command, and delete the file the moment the command ends, also when it fails. Never delete a lock you did not write.`
    : 'none: this project names no GPU lock (gpu_lock_file in project.json), so the command runs without one.';
  const v = { lane, project: p.name, norn: `node "${fwd(p.meta || path.join(ENGINE, '..'))}/engine/bin/norn.mjs"`, notes, dir, what: String(a.what ?? '').trim() || '(no words beyond the order)',
    timeout: String(tool.timeout_min), lock, quiet: fwd(quietFlag(p)), out: tool.out ?? '(none named)', scope: [tool.out, `${dir}/**`].filter(Boolean).join(' ') };
  let worktree, line, runs, text;
  if (a.kind === 'pictures') {
    if (!Array.isArray(a.shots) || !a.shots.length) throw new ActError('norn_order: a picture order needs shots: [{ option, at?, args? }], one per option to picture');
    const keys = (q?.data.options ?? []).map(x => x.key);
    const shots = a.shots.map(s => {
      if (!KEY.test(s?.option ?? '')) throw new ActError(`norn_order: shots[].option ${JSON.stringify(s?.option ?? null)} must be a key (letters, digits, _ -): it names the pictures' folder`);
      if (q && !keys.includes(s.option)) throw new ActError(`norn_order: ${a.q} has no option ${s.option} (its options: ${keys.join(', ') || 'none'})`);
      return { option: s.option, at: s.at === undefined ? fwd(p.root) : folder(s.at, `shots[${s.option}].at`), line: cmdLine(tool.cmd, s.args) };
    });
    if (new Set(shots.map(s => s.option)).size !== shots.length) throw new ActError('norn_order: each option once in shots');
    worktree = shots[0].at; line = cmdLine(tool.cmd); runs = shots.length;
    text = fill(kind.template, { ...v, q: a.q ?? 'the chat', cmd: line, at: worktree,
      steps: shots.map(s => `- option ${s.option}: in ${s.at}, run \`${s.line}\`; its pictures go to ${dir}/${s.option}/`).join('\n') });
    Object.assign(v, { shots });
  } else {
    const sides = { a: folder(a.a, 'side a'), b: folder(a.b, 'side b') };
    worktree = sides.a; line = cmdLine(tool.cmd, a.args); runs = 2;
    text = fill(kind.template, { ...v, ...sides, cmd: line, for_q: a.q ? ` for ${a.q}` : '', and_q: a.q ? ` and says them in ${a.q}'s thread` : '',
      out_files: tool.out ? ` Files the command writes into \`${tool.out}\` go to ${dir}/a/ and ${dir}/b/; delete them from the side's folder after.` : '' });
    Object.assign(v, { sides });
  }
  fs.mkdirSync(dir, { recursive: true });
  const brief = `${dir}/BRIEF.md`, budget = runs * tool.timeout_min + 15;   // each run of the command at its limit, plus the copying and NOTES
  fs.writeFileSync(brief, text);
  return { kind: a.kind, q: a.q ?? null, lane, notes, brief, worktree, line, budget_min: budget, ...(v.shots ? { shots: v.shots } : { sides: v.sides }),
    argv: ['run', '--queue', '--executor', 'claude', '--agent', 'runner', '--class', 'chores', '--lane', lane, '--brief', brief, '--worktree', worktree, '--notes', notes, '--budget-min', String(budget)] };
}
/** the queued order recorded under its run id (what the chat attaches by) */
export function recordOrder(state, plan, run) {
  const { argv, brief, ...keep } = plan;
  append(state, { ev: 'queue', run, ...keep, brief });
  return { run, ...keep };
}

const picturesIn = d => { let names; try { names = fs.readdirSync(d); } catch { return []; /* no folder: the run made no pictures for that option, so it gets none (orderResult refuses when none got any) */ } return names.filter(n => IMAGE.test(n)).sort().map(n => fwd(fs.realpathSync.native(path.join(d, n)))); };
function pairOf(o) {
  const f = `${path.posix.dirname(o.notes)}/pair.json`;
  let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new ActError(`${o.run}: no readable ${f} (${e.code ?? e.message}) - the run's NOTES say why`); }
  for (const s of ['a', 'b']) {
    if (typeof j?.[s]?.value !== 'number' || !Number.isFinite(j[s].value)) throw new ActError(`${o.run}: pair.json has no number for side ${s}`);
    if (j[s].cmd !== o.line) throw new ActError(`${o.run}: side ${s} ran \`${j[s].cmd}\`, not the order's \`${o.line}\` - a pair runs the same command on both sides: no pair recorded`);
  }
  return { numbers: { a: j.a.value, b: j.b.value }, units: { a: String(j.a.unit ?? ''), b: String(j.b.unit ?? '') } };
}
/**
 * A finished order's results, read once its run ended: { order, images: { option: [real paths] } } (pictures) | { order, numbers, units }
 * (a pair). Nothing is written: the caller records the question's reply, then markAttached.
 */
export function orderResult(state, run) {
  const o = readOrders(state).find(x => x.run === run);
  if (!o) throw new ActError(`${run} is no order (norn_order queued none by that id)`);
  if (o.attached) throw new ActError(`${run}: already attached (${o.attached})`);
  const rs = Object.values(loadState(state).items).filter(i => i.kind === 'run' && i.data?.lane === o.lane), busy = rs.find(i => NOT_ENDED.includes(i.state));
  if (busy || !rs.some(i => ['exited', 'killed'].includes(i.state))) throw new ActError(`${run}: the order's run has not ended (${busy ? `${busy.id} is ${busy.state}` : `no run of lane ${o.lane} yet`}) - attach once it ends`);
  if (o.kind === 'bench_pair') return { order: o, ...pairOf(o) };
  const dir = path.posix.dirname(o.notes), images = Object.fromEntries(o.shots.map(s => [s.option, picturesIn(`${dir}/${s.option}`)]).filter(([, l]) => l.length));
  if (!Object.keys(images).length) throw new ActError(`${run}: no pictures in ${dir}/<option>/ - nothing to attach (the run's NOTES say why)`);
  return { order: o, images };
}
export const markAttached = (state, r) => append(state, { ev: 'attach', run: r.order.run, ...(r.images ? { images: r.images } : { numbers: r.numbers, units: r.units }) });
