// perf-decay D2 (RM-b-83, filed S3, DEC-b-183): the urge. A dashboard speed breach that names a cause - a route's count, KB or time with
// its census, an own loop stall with the step or request that ran, a decayed route of the daily bench - becomes ONE `speed-fix` lane,
// P2, never a second while one is live, the way a red main becomes the one ci-fix lane (lifecycle.mjs ciFixPlan); or the owner waives it
// 7 days. A breach with no cause (memory, the loop's p99, lock sleeps, a paint, a stall that named nothing of Norn's) queues nothing: a
// lane whose brief says "loop over 7" cannot end (PLAN.md option B). Pure, no I/O but the digest's one read of the breach log: the
// dashboard's speed routes (routes/speed.mjs) queue and waive, the watcher (speedwatch.mjs) and the digest fold the log here.
import fs from 'node:fs';
import { LIVE } from './runchain.mjs';

export const SPEED_FIX_LANE = 'speed-fix';
/** THE switch of the auto-queue (Q-b-157, decided DEC-b-396: at once, the owner's ruling of 1 Dec, DEC-b-183). Off, the Inbox row's
 *  "Queue a fix lane" stays as the one way (the stage's kill number: 2 lanes ending done with their budget still over in 7 days) */
export const AUTO_QUEUE = true;
export const WAIVE_DAYS = 7;

/** the breach log's text (<META_ROOT>/local/dash-speed.jsonl) -> { open: Map(budget -> row + worst, under_since, last_still, last_over (ms)),
 *  waived: Map(budget -> until ms) }. An open row's value is its worst so far; a still row says the value now, the worst and since when
 *  it is judged under; a waive drops the breach (it opens again at until, if still over). A torn line (a crash mid-append) is skipped */
export function foldSpeed(text) {
  const open = new Map(), waived = new Map();
  for (const l of String(text).split('\n')) { let r; try { r = JSON.parse(l); } catch { continue; /* a torn line (a crash mid-append) or the empty last one: the rows around it stand */ }
    const at = Date.parse(r.at), b = open.get(r.budget);
    if (r.ev === 'open') open.set(r.budget, { ...r, worst: r.value, under_since: null, last_still: at, last_over: at });
    else if (r.ev === 'still' && b) Object.assign(b, { ...r, worst: Math.max(b.worst, r.value, r.worst || 0), under_since: r.under_since ? Date.parse(r.under_since) : null, last_still: at, last_over: r.under_since ? b.last_over : at });
    else if (r.ev === 'clear') open.delete(r.budget);
    else if (r.ev === 'waive') { waived.set(r.budget, Date.parse(r.until)); open.delete(r.budget); } }
  return { open, waived };
}
/** the digest's read: the open breaches of the log, worst first (none when the file is missing). -> [{ budget, route, value, worst, limit, unit, since, and of the daily bench's:
 *  why, measured_at (the time of that bench) }] */
export function openBreaches(file) {
  let t; try { t = fs.readFileSync(file, 'utf8'); } catch { return []; /* no breach log (no dashboard ran here yet) or unreadable: the digest lists none, the page still shows them */ }
  const ratio = b => (b.limit ? b.worst / b.limit : 0);
  return [...foldSpeed(t).open.values()].sort((a, b) => ratio(b) - ratio(a)).map(b => ({ budget: b.budget, route: b.route ?? null, value: b.value, worst: b.worst, limit: b.limit, unit: b.unit, since: b.since, ...(b.run ? { why: b.why, measured_at: b.run } : {}) }));
}
// what a count (unit n) counts
const COUNTED = { starts: 'process start', log_reads: 'log read', loop_over: 'stall', lock_sleeps: 'lock wait', parity: 'store drift' };
/** a breach in words: "/api/lanes kb 398 KB now, worst 410 KB (budget 200 KB)", a count by what it counts: "/api/guard: 2 process starts now (budget 0)".
 *  now: over in the watcher's present window, or judged there; a row read back from the log, and one whose window has no or too few answers, holds an older value.
 *  A route the daily bench found slower says what the bench measured against what: a time of its night on its own sample, over the route's own week and not over its budget */
export function breachWords(b) {
  if (b.budget.startsWith('decay ')) return `daily bench: ${b.why}`;
  const who = b.route ?? 'The dashboard', k = b.budget.replace(`${b.route} `, ''), of = COUNTED[k], u = b.unit === 'n' || !b.unit ? '' : ' ' + b.unit;
  return `${who}${of ? `: ${b.value} ${of}${b.value === 1 ? '' : 's'}` : ` ${k} ${b.value}${u}`} ${b.over_now || b.judged ? 'now' : 'when last measured'}${b.worst > b.value ? `, worst ${b.worst}${u}` : ''} (budget ${b.limit}${u})`;
}

// a refresher step's module (server.mjs refresh: `agents`, `spend`, then per project `deliverables <p>`, `plan <p>` and `<route module> <p>`)
const STEP_FILE = { agents: 'runs', spend: 'spend', deliverables: 'lanes', plan: 'lanes' };
const stepFile = s => `engine/dash/routes/${STEP_FILE[s.split(' ')[0]] ?? s.split(' ')[0]}.mjs`;
const ROUTE_K = ['p95_ms', 'max_ms', 'kb', 'starts', 'log_reads'];
/** what a breach names as its cause, or why it names none. census: the watcher's per-route census (speedwatch census()); stalls: its own
 *  late ticks in the window ({ steps, requests }; starved ones are no breach and not there; a row's `waiting` steps are not read: they
 *  were awaiting a promise through the stall, so a fix lane sent at them would fix nothing, dash-process P2). -> { cause: { kind route | stall | decay,
 *  route, census, steps, requests } | null, why: null | the words the Inbox row shows } */
export function causeOf(b, { census = {}, stalls = [] } = {}) {
  if (b.budget.startsWith('decay ')) return { cause: { kind: 'decay', route: b.route, census: census[b.route] ?? null, steps: [], requests: [] }, why: null };
  if (b.route && ROUTE_K.includes(b.budget.slice(b.route.length + 1))) return { cause: { kind: 'route', route: b.route, census: census[b.route] ?? null, steps: [], requests: [] }, why: null };
  if (b.budget === 'loop_max_ms' || b.budget === 'loop_over') {
    const steps = [...new Set(stalls.flatMap(s => s.steps ?? []))], requests = [...new Set(stalls.flatMap(s => s.requests ?? []))].filter(u => !u.startsWith('/api/stream'));
    return steps.length || requests.length ? { cause: { kind: 'stall', route: null, census: null, steps, requests }, why: null }
      : { cause: null, why: 'its own stalls in the window name no step and no request but the open stream: nothing to point a fix lane at' };
  }
  if (b.budget.startsWith('paint ')) return { cause: null, why: "a paint names the tab, not the code: the budgets of the tab's own answer name that" };
  return { cause: null, why: `${b.budget} is the whole process's, it names no route or step: nothing to point a fix lane at` };
}
/** the one stage a breach is queued as: the budget and the minute it opened (a breach that opens again later is a new stage) */
export const stageOf = b => `SF-${b.budget.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${String(b.since).slice(5, 16).replace(/[-:]/g, '')}`;
/** the speed-fix lane's runs in a fold's items: the live one and the stages ever queued (the auto-queue queues a stage once: a lane that
 *  ended with the budget still over waits for the owner's tap, not for a loop of runs) */
export function fixRuns(items) {
  const rs = Object.values(items ?? {}).filter(r => r.kind === 'run' && r.data?.lane === SPEED_FIX_LANE);
  return { live: rs.find(r => LIVE.includes(r.state)) ?? null, stages: new Map(rs.map(r => [r.data.stage, r])) };
}
/** the route modules that answer a route: routeFiles(path -> text of engine/dash/routes/*.mjs) -> the files declaring `'GET <route>'`;
 *  `other` (any other /api/ GET) is the whole folder */
export const routeFilesOf = (route, files) => (route === 'other' ? ['engine/dash/routes/*.mjs'] : [...files].filter(([, t]) => t.includes(`'GET ${route}'`)).map(([f]) => f));
/** the brief's Scope: the files the cause names (the route's module, each stall step's module), the lane's notes, the budgets' test */
export function scopeOf(cause, files) {
  const own = cause.kind === 'stall' ? [...cause.steps.map(stepFile), ...cause.requests.flatMap(u => routeFilesOf(u.split('?')[0], files))] : routeFilesOf(cause.route, files);
  return [...new Set([...own, 'tests/dash-budgets.test.mjs'])];
}
/** the command that profiles a route: a second dashboard over the live projects, its counts and a CPU profile per request (engine/bin/dash-prof.mjs) */
export const profileCmd = (route, project, dir, root) => `node engine/bin/dash-prof.mjs "${route === 'other' ? '/api/<the slow route>' : route}${project ? `?project=${project}` : ''}" 5${root ? ` --root ${root}` : ''} --prof-dir ${dir}`;
const rowsOf = (xs, k) => (xs?.length ? xs.map(x => `  - \`${x[k]}\` x ${x.n}`) : ['  - (none)']);
/** the speed-fix brief, written from the breach: budget, value, limit, since, the census rows, the stall steps, the profile command, Scope */
export function briefText(b, cause, { stage, scope, others = [], project, notes, root }) {
  const c = cause.census, route = cause.route ?? cause.requests[0]?.split('?')[0] ?? null;
  return [`# speed-fix ${stage}: ${breachWords(b)}`, '',
    `Scope: ${scope.join(' ')}${notes ? ' ' + notes : ''}`,
    `Fix: ${breachWords(b)}`,
    'Tests: light (policy.tests): norn tests run on the test files that cover what you change (tests/dash-budgets.test.mjs holds the route budgets); no browser tests, never the full suite.', '',
    `The dashboard's speed watcher (engine/dash/speedwatch.mjs) opened this breach and queued this lane (perf-decay D2). Make the budget hold again by fixing the code that breaks it. Never raise the budget in engine/dash/budgets.json, never start a real lane or model run outside a test.`, '',
    '## The breach', `- budget: ${b.budget}`, `- value: ${b.value} ${b.unit} (worst ${b.worst ?? b.value} ${b.unit})`, `- limit: ${b.limit} ${b.unit}`, `- since: ${b.since}`,
    `- cause: ${cause.kind === 'stall' ? 'own loop stalls (this process used the CPU over them)' : cause.kind === 'decay' ? `the daily bench (${b.why ?? 'decayed against its 7-day median'})` : `the answers of ${cause.route}`}`,
    ...(others.length ? ['- also open: ' + others.join('; ')] : []), '',
    '## The census (the 15 min window: what the answers did)', ...(c ? [`- answers: ${c.answers}`, '- process starts, by command:', ...rowsOf(c.starts, 'cmd'), '- event-log reads:', ...rowsOf(c.log_reads, 'path'), '- other sync reads:', ...rowsOf(c.sync_reads, 'path')] : ['- (no start, no log read and no sync read in the window: the time or the KB is the answer\'s own build)']), '',
    ...(cause.kind === 'stall' ? ['## The stall steps', ...cause.steps.map(s => `- refresher step \`${s}\``), ...cause.requests.map(u => `- request \`${u}\``), ''] : []),
    '## Profile it', `\`${profileCmd(route ?? 'other', project, notes ? notes.replace(/[^/]*$/, 'prof') : 'prof', root)}\``,
    'It prints per request the process starts, the log reads and their KB, and writes a CPU profile of each request after the first.', '',
    '## Done', `- GET /api/speed on the fixture shows ${b.budget} under ${b.limit} ${b.unit}, and a test holds it (tests/dash-budgets.test.mjs for a count or KB).`,
    '- `norn slop check` 0 BLOCK. Notes: what was slow, what you changed, the before / after numbers of the profile.', ''].join('\n');
}
