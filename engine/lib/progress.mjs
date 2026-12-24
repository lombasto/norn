// RM-39: how far a run is in its own brief, its pace, why it is slow and what its usage alarms mean - in plain words, from evidence.
// Owner: "i really can't see how far along in its own task it is, or why it is taking so long / runaway".
// Pure (no fs, no DOM): the caller hands in the brief and notes text, the lane's mails, the run records, the guard chips, a CPU sample
// and the transcript fold (workInit / onWork: the dash tails it with agents.mjs tailA, so only appended lines are parsed again).
//   checklist  a running run's: the items of the brief's "## Checklist" list (a mail to the lane is a slow reason, never an item).
//              done / skipped = the run's NOTES state it ("N. done - ..." / "N. not done - ..."), so the live count is checklistCounts,
//              the one rule `norn done` and the lane state count by (Q-b-129 a); doing = evidence on an unstated item: a commit whose
//              subject names it (its words or "item N"), a NOTES line that says it is done, a passing test file or a file edited in the
//              last STALE_MIN minutes named like it. An ended run's count is its record's (end.stated: what `norn done` counted in
//              its notes at its end), never the notes as they read today; a queued run has none (lane-state S4a, PLAN 2.3 rules 3 to 5).
//              Before 24 December the count was kept as end.checklist, read from whichever checklist stood last in the lane's notes:
//              another stage's in at least 39 of 234 runs, so no reader shows it
//   pace       elapsed (the run's own chain: the sessions it resumes, each from its start to its end - never a queue entry's wait or
//              an earlier round of its stage, lane-state S4a) vs the brief's time budget and vs the median of similar ended runs (the
//              lane's own first, else the same agent's); stalled = no commit, edit or test change for stall_min minutes AND no test
//              running now (testRunning: an open test call in the transcript, else a live test process under the run's pid); a run in
//              one long test reads "running a test for 17 min, limit 25 min", not stalled; a run waiting on its foreground subagents
//              (an open Agent / Task call) reads "delegating (n subagents)", and its subagents' moves and tests count as its own
//   why slow   the share of the last hour in test runs, the same test re-run k times, the machine's CPU (now: a running run's
//              only), hand-offs, mails that added scope while it ran
//   alarms     guard.mjs's runaway / over-handoff / tool-spam flags as what they mean, their numbers and what the owner can do
// Lane feed-activity (RM-36, engine/dash/activity.mjs) folds the same transcript for the feed drawer's activity view; when both are on
// main the tool-call fold here can be its activityAdd (NOTES of lane run-progress).
import { classify, isTest } from './testcmd.mjs';
import { runEndMs } from './runchain.mjs';

const STALE_MIN = 30, MAX_CALLS = 4000;
const fwd = s => String(s ?? '').replace(/\\/g, '/');
const base = s => fwd(s).split('/').pop();
const mins = ms => Math.max(0, Math.round(ms / 60000));
const median = xs => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const num = id => Number(String(id).match(/(\d+)$/)?.[1] ?? 0);
export const fmtMin = m => !Number.isFinite(m) ? '-' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')} min`;

// ---------- words: an item, a commit subject, a NOTES line and a file are compared by their word stems (3+ letters, a plural s off,
// the first 5 letters) ----------
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'each', 'every', 'its', 'their', 'them', 'they', 'what', 'when',
  'which', 'where', 'while', 'than', 'then', 'also', 'only', 'more', 'most', 'some', 'show', 'shows', 'shown', 'add', 'adds', 'added', 'make',
  'item', 'items', 'test', 'tests', 'mjs', 'feat', 'fix', 'docs', 'refactor', 'chore', 'style', 'engine', 'lib', 'dash', 'index', 'html',
  'one', 'two', 'per', 'not', 'all', 'own', 'new', 'old', 'now', 'has', 'have', 'are', 'was', 'can', 'get', 'gets', 'use', 'uses', 'its',
  'you', 'your', 'out', 'off', 'any', 'how', 'why', 'who', 'but', 'via', 'see', 'set', 'yet', 'else', 'does', 'did', 'done', 'just', 'there']);
const stem = w => (w.length >= 4 && /[^s]s$/.test(w) ? w.slice(0, -1) : w).slice(0, 5);
const stems = s => [...new Set(String(s ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/)
  .filter(w => w.length >= 3 && !STOP.has(w)).map(stem))];
const hits = (a, b) => { const B = new Set(b); return a.filter(x => B.has(x)).length; };
/**
 * the items a piece of evidence (a commit subject, a NOTES line) names: "item N" / "items 2 and 3", else by words - every item whose
 * text shares 3+ stems with it and is within one of the best match (one commit often works on two items)
 */
function named(s, its) {
  const t = String(s ?? ''), byNo = its.filter(it => new RegExp(`\\bitems?\\s+(?:\\d+\\s*(?:,|and|&)\\s*)*${it.n}\\b`, 'i').test(t));
  if (byNo.length) return byNo;
  const w = stems(t), h = its.map(it => hits(w, it.words)), best = Math.max(0, ...h);
  return best < 3 ? [] : its.filter((_, i) => h[i] >= best - 1 && h[i] >= 3);
}
/** the ONE item a file (an edited path, a test file) is named like: every word of its base name is in that item's title (none or two = none) */
const fileItem = (f, its) => { const w = stems(base(f).replace(/\.(test\.)?[a-z]+$/i, '')), m = w.length ? its.filter(it => hits(w, it.tw) === w.length) : []; return m.length === 1 ? m[0] : null; };

// ---------- the brief ----------
const plain = s => String(s ?? '').replace(/\*\*/g, '').replace(/`/g, '').trim();
const CHECK_HEAD = /^#+\s*checklist\s*$/i;
/** the lines under heading line i, up to the next heading ([] with i < 0: no such heading) */
const under = (lines, i) => { if (i < 0) return []; const j = lines.findIndex((l, k) => k > i && /^#+\s/.test(l)); return lines.slice(i + 1, j < 0 ? undefined : j); };

// ---------- whose notes: a lane's stages share one NOTES file, or keep their own beside it ----------
/** the stages of a lane by its runs ({ id: record }): what a heading of its NOTES can name */
export const laneStages = (runs, lane) => [...new Set(Object.values(runs).filter(r => r.kind === 'run' && r.data?.lane === lane && r.data.stage).map(r => r.data.stage))];
/** the files a run of a stage may state its work in: the lane's NOTES file and, with a stage, the stage's own NOTES-<stage>.md beside it */
export const notesFiles = (file, stage) => (!file ? [] : !stage ? [file] : [file, fwd(file).replace(/[^/]*$/, () => `NOTES-${stage}.md`)]);
/**
 * the one of them it does -> { file, notes, stage }: the stage's own file once it holds a checklist (all of it is the stage's: stage null), else the
 * lane's, where the stage's part stands under its heading. read(path) -> text | null
 */
export function stageNotes(file, stage, read) {
  const own = notesFiles(file, stage)[1], text = own && read(own);
  return text?.split(/\r?\n/).some(l => CHECK_HEAD.test(l.trim())) ? { file: own, notes: text, stage: null } : { file, notes: file ? read(file) : null, stage };
}
/**
 * a stage's own lines of a NOTES text. A line belongs to the stage that the last heading above it names: a title anywhere ("# lane x / S2 notes"), any
 * other heading as its first word ("## S2 (RUN-7)", not "## For S2"; "S2" is not "S20"). A deeper heading ("### S1") starts no other stage's part, nor
 * does one that names a stage called by a plain word ("## Fix"). No heading names the stage = none, never the file's last checklist (MAIL-b-489: that is
 * some other stage's); no stage = every line
 */
function ownLines(notes, stage, stages) {
  const lines = String(notes ?? '').split(/\r?\n/); if (!stage) return lines;
  const names = [stage, ...stages.filter(s => /[\d-]/.test(s))].map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), re = new RegExp(`(?<![\\w-])(${names.join('|')})(?![\\w-])`, 'i');
  let on = false, depth = Infinity;
  return lines.filter(l => {
    const [, marks, head] = plain(l).match(/^(#+)\s+(.*)/) ?? [], m = head?.match(re), n = marks?.length, mine = m?.[0].toLowerCase() === stage.toLowerCase();
    if (m && (n === 1 || !m.index) && (mine || n <= depth)) { on = mine; depth = Math.max(n, 2); }
    return on;
  });
}
/**
 * briefPlan(text) -> { items [{ n, title, text }], budget_min | null, done: the Done line | null }. The items are the numbered list
 * under the brief's heading "Checklist" (any level, the word alone, any case; 1., 2., ... in order, up to the next heading); no such
 * heading = no items (run-closure S2: a reading list or start steps are not work items). The title is the bold lead ("**Pace**: ...")
 * or the words up to the first colon / dash.
 */
export function briefPlan(text) {
  const items = [], lines = String(text ?? '').split(/\r?\n/);
  for (const l of under(lines, lines.findIndex(l => CHECK_HEAD.test(l.trim())))) {
    const m = l.match(/^ {0,2}(\d+)[.)]\s+(.+)$/);
    if (!m) continue;
    const n = Number(m[1]);
    if (n !== items.length + 1) continue;
    const t = m[2], bold = t.match(/^\*\*(.+?)\*\*/);
    const title = plain(bold ? bold[1] : t.split(/:\s|\s[-–]\s/)[0]).replace(/[:.]$/, '').slice(0, 80);
    items.push({ n, title, text: plain(t) });
  }
  const budget = String(text ?? '').match(/time budget[:\s]*(\d+)\s*min/i), done = lines.find(l => /^Done:\s*/i.test(l));
  return { items, budget_min: budget ? Number(budget[1]) : null, done: done ? done.replace(/^Done:\s*/i, '').trim() : null };
}

// ---------- the transcript fold: the tool calls with their time, the commits, the tests ----------
const COMMIT_RE = /\bgit\s+(?:-C\s+\S+\s+)?commit\b/;
const resultText = b => typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map(x => x?.text ?? '').join('\n') : '';
/** pass / fail counts of a test run's output (node --test spec and TAP summaries, summed; pytest's line; ci-suite's red line) | null */
export function testCounts(text) {
  const t = String(text ?? ''), sum = re => { let n = null; for (const m of t.matchAll(re)) n = (n ?? 0) + Number(m[1]); return n; };
  const ci = t.match(/ci-suite: (\d+) listed red\(s\), (\d+) new, (\d+) leak\(s\), (\d+) hang\(s\)/);
  if (ci) return { pass: null, fail: Number(ci[2]) + Number(ci[3]) + Number(ci[4]) };
  const py = t.match(/=+ (?:(\d+) failed, )?(\d+) passed/);
  if (py) return { pass: Number(py[2]), fail: Number(py[1] ?? 0) };
  const pass = sum(/^\s*ℹ pass (\d+)/gm) ?? sum(/^# pass (\d+)/gm), fail = sum(/^\s*ℹ fail (\d+)/gm) ?? sum(/^# fail (\d+)/gm);
  return pass === null && fail === null ? null : { pass: pass ?? 0, fail: fail ?? 0 };
}
export const workInit = () => ({ open: {}, calls: [], commits: [], seen: new Set(), first: null, last: null });
/** fold one transcript record (a parsed JSONL line) into the work state; a call counts once its result is there */
export function onWork(c, j) {
  const ts = j.timestamp ?? null, m = j.message;
  if (ts) { if (!c.first || ts < c.first) c.first = ts; if (!c.last || ts > c.last) c.last = ts; }
  if (!m || !Array.isArray(m.content)) return;
  if (j.type === 'assistant') {
    for (const b of m.content) if (b?.type === 'tool_use' && b.id) c.open[b.id] = { name: String(b.name ?? 'tool'), ts, cmd: b.input?.command ?? null, to: b.input?.timeout ?? null, file: b.input?.file_path ?? b.input?.notebook_path ?? null };
    return;
  }
  if (j.type !== 'user') return;
  for (const b of m.content) {
    if (b?.type !== 'tool_result' || !c.open[b.tool_use_id]) continue;
    const u = c.open[b.tool_use_id], text = resultText(b), ok = !b.is_error;
    delete c.open[b.tool_use_id];
    const shell = u.name === 'Bash' || u.name === 'PowerShell', cmd = shell ? String(u.cmd ?? '') : '';
    const tc = shell ? classify(cmd) : null, kind = /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(u.name) ? 'edit' : tc && (tc.kind === 'test' || tc.kind === 'full') ? 'test' : shell && COMMIT_RE.test(cmd) ? 'commit' : 'other';
    const files = kind === 'test' ? tc.files : kind === 'edit' && u.file ? [fwd(u.file)] : [];
    const bg = /running in background with ID|moved to the background/i.test(text);
    const call = { kind, name: u.name, ts: u.ts, end: ts, ok, files };
    if (kind === 'test') { call.key = files.length ? files.slice().sort().join(' ') : cmd.replace(/^cd\s+\S+\s*&&\s*/, '').slice(0, 120); call.counts = bg ? null : testCounts(text); if (bg) call.bg = true; }
    c.calls.push(call);
    if (c.calls.length > MAX_CALLS) c.calls.splice(0, c.calls.length - MAX_CALLS);
    // a commit's sha + subject: git's "[branch sha] subject" line, else (a quiet `commit -q && git log --oneline -n`) the log's lines
    // from the top that the run had not printed before (newest first: they stop at the first older commit it had seen); every sha a
    // result prints is remembered, so a base commit listed earlier never counts as the run's
    const shas = [...text.matchAll(/^(?:\[[^\]\s]+(?: \([^)]*\))? ([0-9a-f]{7,40})\]|([0-9a-f]{7,40})) (\S.*)$/gm)].map(x => [(x[1] ?? x[2]).slice(0, 7), x[3].trim(), !!x[1]]);
    if (shell && ok && COMMIT_RE.test(cmd)) {   // a test-then-commit line is a test call that also commits
      const mine = sha => c.commits.some(x => x.sha === sha), made = shas.filter(x => x[2]);
      if (made.length) for (const [sha, subject] of made) { if (!mine(sha)) c.commits.push({ sha, subject, ts }); }
      else for (const [sha, subject] of shas) { if (mine(sha)) continue; if (c.seen.has(sha)) break; c.commits.push({ sha, subject, ts }); }
    }
    for (const [sha] of shas) c.seen.add(sha);
  }
}

// ---------- the checklist ----------
const DONE_LINE = /\b(done|finished|complete[d]?|landed|passes|green)\b|✓|✔|\[x\]/i, DONE_HEAD = /\b(built|done|shipped|landed|finished|complete[d]?)\b/i;
/** the NOTES lines that say something is done: a line with a done word, or any bullet under a "What was built" / "Done" heading */
export function doneLines(notes) {
  const out = []; let under = false;
  for (const l of String(notes ?? '').split(/\r?\n/)) {
    const h = l.match(/^#+\s*(.*)$/);
    if (h) { under = DONE_HEAD.test(h[1]) && !/^(DONE|HANDOFF|STOPPED)\b/.test(h[1].trim()); continue; }
    if ((under && /^\s*[-*]\s+\S/.test(l)) || (DONE_LINE.test(l) && l.trim())) out.push(l.trim());
  }
  return out;
}
/**
 * statedTicks(notes, stage, stages) -> { ticks: Map n -> [state, evidence], rest: the stage's lines without that section }: the worker's own word on each
 * item, the last section "Checklist" of its stage's own lines (ownLines): "N. done - <evidence>" (done) or "N. not done - <why>" (skipped).
 * stages: the lane's (laneStages)
 */
export function statedTicks(notes, stage = null, stages = []) {
  const lines = ownLines(notes, stage, stages), sec = under(lines, lines.findLastIndex(l => CHECK_HEAD.test(l.trim()))), ticks = new Map();
  for (const l of sec) { const m = l.match(/^\s*(\d+)[.)]\s+(not\s+done|done)\b\s*(?:[-–—:]\s*)?(.*)$/i); if (m && !ticks.has(Number(m[1]))) ticks.set(Number(m[1]), [/^not/i.test(m[2]) ? 'skipped' : 'done', m[3].trim() || null]); }
  return { ticks, rest: lines.filter(l => !sec.includes(l)).join('\n') };
}
/** unstatedItems(brief, notes, stage, stages) -> the brief's declared checklist items [{ n, title, text }] with no stated line in the stage's NOTES checklist (run-closure S5: the gate of `norn done`) */
export const unstatedItems = (brief, notes, stage = null, stages = []) => { const { ticks } = statedTicks(notes, stage, stages); return briefPlan(brief).items.filter(it => !ticks.has(it.n)); };
/** checklistCounts(brief, notes, stage, stages) -> { done, total, not_done, not_stated } | null (the brief declares no checklist): the worker's own
 * word on each declared item at this moment. `norn done` writes it into the run's result and the end record keeps it (end.stated):
 * the lane's one notes file goes on to the next stage, so an ended run's count is read from its record (lane-state S4a) */
export function checklistCounts(brief, notes, stage = null, stages = []) {
  const items = briefPlan(brief).items, { ticks } = statedTicks(notes, stage, stages), of = s => items.filter(it => ticks.get(it.n)?.[0] === s).length;
  return items.length ? { done: of('done'), total: items.length, not_done: of('skipped'), not_stated: items.filter(it => !ticks.has(it.n)).length } : null;
}
// a run with no count (queued, or ended with none in its record): 0 of 0
const NO_COUNT = { done: 0, total: 0, not_done: 0, not_stated: 0 };
/**
 * checklist({ plan, work, notes, stage, stages, now }) -> [{ n, title, state: done | doing | todo | skipped, evidence, stated? }]: the brief's
 * items. notes: the run's NOTES text; its stated lines (statedTicks, of the run's stage) alone make an item done or skipped (Q-b-129 a:
 * the count is checklistCounts'); the commit / NOTES / test / edit evidence makes an unstated item doing, with that evidence.
 */
export function checklist({ plan, work = workInit(), notes = '', stage = null, stages = [], now = Date.now() } = {}) {
  const its = (plan?.items || []).map(x => ({ n: x.n, title: x.title, words: stems(x.text), tw: stems(x.title) }));
  const { ticks, rest } = statedTicks(notes, stage, stages), ev = new Map([...ticks].filter(([n]) => its.some(it => it.n === n))), put = (it, e) => { if (!ev.has(it.n)) ev.set(it.n, e); };
  for (const c of work.commits) for (const it of named(c.subject, its)) put(it, ['doing', `commit ${c.sha.slice(0, 7)} "${c.subject.slice(0, 70)}"`]);
  for (const l of doneLines(rest)) for (const it of named(l, its)) put(it, ['doing', `NOTES: "${l.replace(/^[-*]\s+/, '').slice(0, 70)}"`]);
  for (const x of work.calls) if (x.kind === 'test' && x.ok && x.counts && x.counts.fail === 0 && x.counts.pass > 0)
    for (const f of x.files) { const it = fileItem(f, its); if (it) put(it, ['doing', `passing ${f}`]); }
  const edits = work.calls.filter(x => x.kind === 'edit' && x.ok && Date.parse(x.end) >= now - STALE_MIN * 60000).reverse();
  for (const x of edits) for (const it of x.files.map(f => fileItem(f, its)).filter(Boolean)) put(it, ['doing', `editing ${base(x.files[0])} ${fmtMin(mins(now - Date.parse(x.end)))} ago`]);
  return its.map(it => { const [state, evidence] = ev.get(it.n) ?? ['todo', null]; return out(it, state, evidence, ticks.has(it.n)); });
}
const out = (it, state, evidence, stated) => ({ n: it.n, title: it.title, state, evidence, ...(stated ? { stated: true } : {}) });

/** what the run is doing now: its newest call (the open one if it has one) -> 'testing' | 'editing' | 'committing' | null, + its files */
function nowDoing(work, now) {
  const open = Object.values(work.open).filter(x => x.ts).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0];
  if (open) {
    const sh = open.name === 'Bash' || open.name === 'PowerShell', cmd = String(open.cmd ?? '');
    if (sh && isTest(cmd)) return { verb: 'testing', files: classify(cmd).files };
    if (/^(Edit|Write|MultiEdit)$/.test(open.name)) return { verb: 'editing', files: open.file ? [open.file] : [] };
  }
  const last = work.calls.filter(x => x.kind === 'test' || x.kind === 'edit').at(-1);
  if (!last || Date.parse(last.end) < now - 10 * 60000) return null;
  return { verb: last.kind === 'test' ? 'testing' : 'editing', files: last.files };
}

// ---------- pace ----------
const isLanding = d => /^(merge\d*|resolve)$/i.test(String(d?.stage ?? '')) || d?.kind === 'merge';
// the run index of one records fold, built once (NORN-UI-PERF: the per-run scans of every run were O(tree x done x runs), 75 % of a
// big project's /api/agents). Keyed on the runs object itself: a records change folds a NEW object, so an index never outlives its fold.
const IDX = new WeakMap();
function indexOf(runs) {
  let x = IDX.get(runs); if (x) return x;
  const all = Object.values(runs).filter(r => r.kind === 'run').map(r => [num(r.id), r]).sort((a, b) => a[0] - b[0]);
  const done = all.map(([, r]) => r).filter(r => r.state === 'exited' && r.end?.outcome === 'done' && !isLanding(r.data) && r.data?.role !== 'helper');
  IDX.set(runs, x = { done, whole: new Map() });
  return x;
}
// a run that never ran: a queue entry (waiting, withdrawn, or filled into the run that carries its fields on)
const NEVER_RAN = ['queued', 'withdrawn', 'filled'];
/** the sessions of this run's own chain, oldest first, this run last: the run it resumes (data.resume_of: a hand-off's next session,
 * or the same session taken up again after a red Done check or a nudge), and the run that one resumed. A run's age is its own (PLAN
 * 2.3 rule 6, C1 8.1): the lane + stage rule this replaces counted every run of the stage with a lower id, so RUN-b-1472, 30 min old,
 * read 5 h 07 min - an earlier round's 44 min and the 3 h 53 min a queue entry waited. A queue entry never ran and is no session (the
 * run that filled it names the run it resumes itself); another round of the stage is another run's time. A check-in or an audit
 * resumes nothing, so each is its own (issue #153) */
export function sessionsOf(run, runs) {
  const out = [run];
  for (let p = runs[run.data?.resume_of]; p && !out.includes(p) && out.length < 100; p = runs[p.data?.resume_of]) if (!NEVER_RAN.includes(p.state)) out.unshift(p);
  return out;
}
/** the median minutes of finished work like it: the lane's own ended stages (2 at least), else the same agent's done runs */
function estimate(run, runs) {
  const ix = indexOf(runs), done = ix.done.filter(r => r.data?.kind === run.data?.kind && r.id !== run.id);
  // a piece of work's whole time = its sessions (the hand-offs before the done run); one sum per run and fold
  const whole = r => ix.whole.get(r.id) ?? ix.whole.set(r.id, sessionsOf(r, runs).reduce((s, x) => s + (runEndMs(x) - Date.parse(x.created) || 0), 0) / 60000).get(r.id);
  const lane = done.filter(r => r.data?.lane === run.data?.lane), similar = done.filter(r => (r.data?.agent ?? null) === (run.data?.agent ?? null));
  const pick = lane.length >= 2 ? ['the lane\'s own stages', lane] : similar.length >= 2 ? [`similar runs (${run.data?.agent ?? 'no agent'})`, similar] : null;
  if (!pick) return null;
  const m = median(pick[1].map(whole).filter(x => x > 0));
  return m === null ? null : { min: Math.round(m), n: pick[1].length, from: pick[0] };
}

/** the last time the run moved: a commit, an edit, or a test whose counts differ from that test's previous run */
function lastMove(work) {
  let t = null; const prev = new Map(), at = x => { const v = x.end ?? x.ts; if (v && (!t || v > t)) t = v; };
  for (const c of work.commits) at(c);
  for (const x of work.calls) {
    if (x.kind === 'edit' && x.ok) at(x);
    if (x.kind === 'test' && x.counts) { const k = JSON.stringify(x.counts); if (prev.get(x.key) !== k) at(x); prev.set(x.key, k); }
  }
  return t;
}

// ---------- why slow ----------
export const pctOf = x => `${Math.round(x * 100)} %`;
/** share of [from, to] (ms) covered by the calls of a kind (overlaps counted once) */
function share(calls, from, to) {
  const iv = calls.map(x => [Math.max(from, Date.parse(x.ts)), Math.min(to, Date.parse(x.end))]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  let tot = 0, cur = null;
  for (const [a, b] of iv) { if (!cur || a > cur[1]) { if (cur) tot += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b); }
  if (cur) tot += cur[1] - cur[0];
  return to > from ? tot / (to - from) : 0;
}

// ---------- alarms ----------
const M = x => !Number.isFinite(x) ? '-' : x >= 1e6 ? (x / 1e6).toFixed(1) + 'M' : Math.round(x / 1e3) + 'k';
// mail: the address is the bare run id and S / B are MAIL_USAGE's placeholders, so the command is accepted once the owner fills them in
const ACT = { 'let-run': 'nothing needed - let it run', mail: 'mail it (norn mail send --to <id> --subject S --body B)', stop: 'stop it (the Stop button)', feed: 'open its Feed: the last calls show what it is on',
  pause: 'pause it (Pause: it stops at a clean point and hands off)' };
// runs-look S1 (DIR-a-112): every reason a run needs a look has one shape - words, numbers (what was measured), against (the line it
// crossed and what it is compared with; null when the alarm kept no detail: nothing is made up), fine (why it may be fine), fixes (the
// changes its own numbers call for; tool-spam), act (the owner's moves, the suggested one first)
const movingWords = m => `it is still moving: a commit, an edit or a changed test result in the last ${m} min`;
function spamAgainst(d) {
  if (!d) return null;
  const line = `the alarm line: tool output over ${d.limit_pct} % of the cache reads, or one result over ${d.result_k}k tokens`, p = d.peers;
  if (!p) return line;
  return `${line}; ${p.n && Number.isFinite(p.median_share) ? `its stage peers (${p.n} ended ${p.group} runs) spend a median ${pctOf(p.median_share)} on tool output${d.verdict ? `: ${d.verdict}` : ''}` : `no ended ${p.group} runs with a transcript to compare with`}`;
}
/**
 * alarmWords(chip, { test_share, ctx, moving, stall_min }) -> { cls, words, numbers, against, fine, fixes, act: [the owner's moves, the suggested one
 * first], ruled, detail, at (when it was raised) }. chip: guardChips' { id, cls, why, state, action, at?, detail? }; the numbers come from the alarm's detail, else its why.
 */
export function alarmWords(g, { test_share = null, ctx = null, moving = false, stall_min = STALE_MIN } = {}) {
  const why = String(g.why ?? ''), d = g.detail ?? null, ratio = d?.ratio ?? g.ratio ?? Number(why.match(/= ([\d.]+)x the median/)?.[1] ?? NaN);
  const ruled = g.action ? `ruled: ${ACT[g.action] ?? g.action}` : null, base = { cls: g.cls, ruled, detail: d, fixes: [], at: g.at ?? null };
  if (g.cls === 'runaway') {
    const med = why.match(/the median ([\d.]+[kM]) of (\d+) peers/), cr = why.match(/^([\d.]+[kM]) cache reads/), p = d?.peers, c = d?.ctx ?? ctx;
    const cause = test_share !== null && test_share >= 0.4 ? ' - most of it re-reading a long context while waiting on tests'
      : ctx && ctx >= 100000 ? ` - most of it re-reading a ${M(ctx)} context on every call` : '';
    return { ...base, words: `uses ${Number.isFinite(ratio) ? ratio.toFixed(1) + 'x' : 'far more than'} the tokens of similar runs${cause}`,
      numbers: `${cr ? cr[1] : M(g.cache_read)} cache reads vs a median ${med ? `${med[1]} of ${med[2]} ended runs` : 'of its peers'} of the same kind, agent and effort (usage guard: runaway)`,
      against: p ? `the alarm line: ${d.k}x the median of ${p.n} ended runs of the same kind, agent and effort (${p.key}): ${M(p.median_cr)} cache reads, ${p.median_turns ?? '-'} turns; above a ${d.floor_m}M floor` : null,
      fine: [moving ? movingWords(stall_min) : null, test_share !== null && test_share >= 0.2 ? `${pctOf(test_share)} of the last hour in test runs: each call while it waits re-reads the context, which is no new work` : null,
        c && c >= 100000 ? `a ${M(c)} context makes every call cost more; a hand-off resets it` : null, 'a brief bigger than its peers\' work costs more than their median'].filter(Boolean).join('; '),
      act: moving ? [ACT['let-run'], ACT.mail, ACT.stop] : [ACT.mail, ACT.stop, ACT['let-run']] };
  }
  if (g.cls === 'over-handoff') {
    const m = why.match(/context ([\d.]+[kM]) above the hand-off line \((\d+)k\) for the last (\d+) calls/);
    return { ...base, words: `its context is past the size where it should hand off${m ? ` (${m[1]} vs ${m[2]}k, ${m[3]} calls)` : ''} and it has not handed off yet`,
      numbers: d ? `context ${M(d.ctx)} for the last ${d.above} calls, no HANDOFF yet` : why, against: d ? `the hand-off line of its role: ${d.handoff_k}k, for ${d.limit} calls in a row` : null,
      fine: 'it may be finishing one item: a hand-off in mid-edit makes the next session read it all again, so it hands off at its next clean point', act: [ACT.mail, ACT['let-run'], ACT.stop] };
  }
  if (g.cls === 'tool-spam') return { ...base, words: `tool output fills most of what it re-reads every call${why.match(/^(\d+ %)/) ? ` (${why.match(/^(\d+ %)/)[1]})` : ''}`, numbers: why,
    against: spamAgainst(d), fixes: d?.fixes ?? [],
    fine: d?.verdict === 'expected for this stage' ? 'its stage peers do the same: reading code and running tests is this stage\'s work; it costs only where the same output is printed again'
      : 'a first read of a big module or a test suite it must run is mostly tool output by nature; it is a habit to fix when the same output is printed again, or a whole log or file where a part would do',
    act: [ACT.mail, ACT['let-run'], ACT.stop] };
  return { ...base, words: why, numbers: '', against: null, fine: null, act: [ACT['let-run'], ACT.stop] };
}
/** a live run's pace as a look reason (stalled or slow; else null), in alarmWords' shape: its numbers, the line it crossed, why it may be fine */
function paceLook(pace, slow, { stall_min, moving }) {
  const where = slow.reasons.length ? `where the time went: ${slow.reasons.join('; ')}` : null;
  if (pace.state === 'stalled') return { cls: 'stalled', words: `no move for ${fmtMin(pace.still_min)}`, numbers: `no commit, edit or test change for ${fmtMin(pace.still_min)}${pace.last_move ? ` (last move ${pace.last_move.slice(11, 16)}Z)` : ''}`,
    against: `the stall line: ${stall_min} min with no move and no test running`, fine: [where, 'a long read or plan before a big edit, or work its transcript does not show (a background process, a slow tool call)'].filter(Boolean).join('; '),
    fixes: [], act: [ACT.feed, ACT.mail, ACT.stop] };
  if (pace.state !== 'slow') return null;
  const e = pace.estimate;
  return { cls: 'slow', words: 'over its time', numbers: `${fmtMin(pace.elapsed_min)}${pace.budget_min ? ` of a ${fmtMin(pace.budget_min)} budget` : ''}`,
    against: [pace.budget_min ? `its budget ${fmtMin(pace.budget_min)}` : null, e ? `similar work took ${fmtMin(e.min)} (median of ${e.n}, ${e.from}): slow past 1.5x` : null].filter(Boolean).join('; '),
    fine: [moving ? movingWords(stall_min) : null, where, 'a brief bigger than its budget says'].filter(Boolean).join('; '), fixes: [], act: moving ? [ACT['let-run'], ACT.mail, ACT.pause] : [ACT.mail, ACT.pause, ACT['let-run']] };
}

/**
 * ownSubs(run, work, subs) -> { mine, waiting, live }: the run's own subagents (mine: one that started before the run was left by an
 * earlier session of the chain and is dead, never counted), the foreground ones a running run waits on (waiting: unfinished, and its
 * launch call - the main fold's open Agent / Task call - has no result; no id = not waited on) and its unfinished ones (live: the
 * background ones and the waited-on). A run that is not running has none waiting and none live
 */
function ownSubs(run, work, subs) {
  const on = run.state === 'running', mine = subs.filter(s => !(Date.parse(s.first) < Date.parse(run.created)));
  const waiting = on ? mine.filter(s => s.foreground && !s.finished && /^(Agent|Task)$/.test(work.open[s.tool_use_id]?.name ?? '')) : [];
  return { mine, waiting, live: on ? mine.filter(s => !s.finished && (!s.foreground || waiting.includes(s))) : [] };
}
/**
 * runProgress(run, { runs, brief, notes, notes_stage, notes_at, mails, work, subs, guard, cpu, ctx, now, stall_min }) -> { line, items, done, total, now, pace, slow, alarms, subagents }.
 * runs = loadState().items; brief / notes = their text | null; notes_stage = whose part of the notes to read (stageNotes; not given = the
 * run's stage); notes_at = when the notes file was last written (ms or ISO) | null;
 * mails = the lane's mail records; work = the transcript fold; subs = its subagents [{ id, foreground, finished, tool_use_id, first,
 * last, work: that subagent's fold }] (one that started before the run is an earlier session's: never counted); guard = the run's
 * guard chips; cpu = the machine's CPU busy % now | null; ctx = the run's context now (tokens) | null.
 * A run's own facts stay its own (lane-state S4a, PLAN 2.3 rules 3 to 5): the lane's stages share one notes file, so the notes speak
 * only for a running run and only when written since its chain started (notes_at; not given = not known = they say nothing). An ended
 * run's count is its record's (end.stated, written by `norn done`); a run that ended with none in its record, or never ended by
 * its own result (lost, killed), has no count and no line. A queued run has not started: no line, no item, no minute.
 */
export function runProgress(run, { runs = {}, brief = null, notes = null, notes_stage = run.data?.stage ?? null, notes_at = null, mails = [], work = workInit(), subs = [], guard = [], cpu = null, ctx = null, procs = null, pid = null, now = Date.now(), stall_min = STALE_MIN } = {}) {
  const sess = sessionsOf(run, runs), first = sess[0], live = run.state === 'running', waits = NEVER_RAN.includes(run.state);
  const { mine, waiting, live: subLive } = ownSubs(run, work, subs), works = [work, ...mine.map(s => s.work)], deleg = waiting.length > 0;
  const subLast = subLive.map(s => s.last).filter(Boolean).sort().at(-1) ?? null;
  const plan = briefPlan(brief), end = live ? now : runEndMs(run) || now, at = typeof notes_at === 'string' ? Date.parse(notes_at) : notes_at;
  // a mail to the lane while the chain ran is a slow reason (scope it added), never an item; a later one is not this run's (RUN-821 ended on 5 December
  // and read "2 mails added scope", both of 17 December). A check-in has no brief Scope: none
  const during = m => Date.parse(m.created) >= Date.parse(first.created) && Date.parse(m.created) <= end, added = run.data?.kind === 'checkin' ? [] : mails.filter(during).sort((a, b) => num(a.id) - num(b.id));
  const own = live && Number.isFinite(at) && at >= Date.parse(first.created) ? notes : '', rec = live || waits ? null : run.end?.stated ?? null, stages = laneStages(runs, run.data?.lane);
  // an ended run's items are the stated lines of its stage's notes section, shown only while they still count as its record does (a
  // later round writes a new section under the same stage); no evidence guess is added after the end
  const stated = rec ? checklist({ plan, notes, stage: notes_stage, stages, now: end }) : [], agrees = stated.length === rec?.total && stated.filter(x => x.state === 'done').length === rec.done && stated.filter(x => !x.stated).length === rec.not_stated;
  const items = live ? checklist({ plan, work, notes: own, stage: notes_stage, stages, now: end }) : agrees ? stated : [];
  // the count: an ended run's record, a live run's stated ticks in its own notes (checklistCounts, the rule `norn done` writes the record by)
  const { done, not_done: skipped, not_stated: unstated, total: n } = rec ?? (live ? checklistCounts(brief, own, notes_stage, stages) : null) ?? NO_COUNT;
  const doing = live ? nowDoing(work, now) : null;
  const tw = items.map(it => ({ ...it, tw: stems(it.title) })), which = doing && doing.files.map(f => fileItem(f, tw)).find(it => it && it.state !== 'done');
  // an ended run's line (run-closure S2) is what the worker stated at its end, from its record: never a guessed part count, never
  // today's notes; no count in the record = no line. A run that ended without DONE leads with its outcome
  const said = [skipped ? `${skipped} not done` : null, unstated ? `${unstated} not stated` : null];
  const line = live ? (n ? `${done} of ${n} items done` : 'no numbered items in the brief') + (deleg ? `, ${delegatingWords(waiting.length)}` : doing ? `, ${doing.verb}${which ? ` item ${which.n}` : ''}` : '')
    : !rec ? '' : run.end.outcome !== 'done' ? [`${run.end.outcome} at ${done} of ${n}`, ...said].filter(Boolean).join(' · ')
    : done === n ? `${n} of ${n}` : [`${done} of ${n}`, ...said].filter(Boolean).join(' · ');
  // pace: the sessions of the run's own chain, each from its start to its end; a queued run has run for no minute. The budget is the
  // brief's (else the run's own)
  const elapsed = waits ? 0 : sess.reduce((s, x) => s + ((x.id === run.id ? end : runEndMs(x) || end) - Date.parse(x.created)), 0) / 60000;
  // a subagent's commit, edit or changed test result is a move of the run (a finished one's too)
  const budget = plan.budget_min ?? run.data?.budget_min ?? null, est = estimate(run, runs), moved = works.map(lastMove).filter(Boolean).sort().at(-1) ?? null;
  // the stall clock starts no earlier than this run's own start: an earlier session's last move is not this run's silence (issue #153)
  const since = Math.max(Date.parse(moved ?? '') || 0, Date.parse(run.created)), quiet = live && mins(now - since) >= stall_min ? mins(now - since) : null;
  // a run in one long test is not stalled: the test is its activity (a test past its limit reads as such, warn); the test may be a
  // live subagent's (its earliest open test call); the process path is the main session's pid
  const testing = quiet !== null || deleg ? testRunning(work, { procs, pid, now }) ?? subLive.map(s => testRunning(s.work, { now })).filter(Boolean).sort((a, b) => b.min - a.min)[0] ?? null : null;
  const still = deleg || testing ? null : quiet, over = (budget && elapsed > budget) || (est && elapsed > est.min * 1.5);
  // waiting on its foreground subagents wins: the main session is silent by design while they work
  const state = deleg ? 'delegating' : still !== null ? 'stalled' : testing ? 'testing' : over ? 'slow' : 'on track', label = deleg ? delegatingWords(waiting.length) : state;
  const handoffs = sess.filter(x => x.id !== run.id && x.end?.outcome === 'handoff').length, subQuiet = subLast ? mins(now - Date.parse(subLast)) : null;
  const tword = testing && `${testWords(testing)}${testing.limit_min && testing.min > testing.limit_min ? ' - past its limit' : ''}`;
  const pace = { state, label, subagents: waiting.length, elapsed_min: Math.round(elapsed), budget_min: budget, sessions: sess.length, handoffs, estimate: est, last_move: moved, still_min: still, test: testing,
    words: [...(deleg ? [label, tword || (subQuiet !== null && subQuiet >= stall_min ? `no subagent output for ${fmtMin(subQuiet)}` : null)]
      : [state === 'stalled' ? `stalled: no commit, edit or test change for ${fmtMin(still)}` : tword || state]),
      `${fmtMin(elapsed)}${budget ? ` of a ${fmtMin(budget)} budget` : ''}`, sess.length > 1 ? `session ${sess.length} (${handoffs} hand-off${handoffs === 1 ? '' : 's'})` : null,
      est ? `similar work took ${fmtMin(est.min)} (median of ${est.n}, ${est.from})` : null].filter(Boolean).join(' · ') };
  // why slow: the last hour (or the run, if shorter) of this session
  const from = Math.max(Date.parse(run.created), end - 3600000), tests = works.flatMap(w => w.calls).filter(x => x.kind === 'test');
  const ts = share(tests, from, end), runsOf = new Map();
  for (const x of tests) runsOf.set(x.key, (runsOf.get(x.key) || 0) + 1);
  const [rk, rn] = [...runsOf].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  const span = end - from >= 3300000 ? 'the last hour' : `its ${fmtMin(mins(end - from))}`;
  const why = [ts >= 0.2 ? `${pctOf(ts)} of ${span} in test runs` : null, live && cpu >= 85 ? `the machine is at ${Math.round(cpu)} % CPU` : null,
    rn >= 3 ? `the same ${/\.test\.|test_|_test\./.test(rk) ? (rk.includes(' ') ? 'test files' : 'file') : 'test'} re-run ${rn} times (${String(rk).slice(0, 60)})` : null,
    handoffs ? `${handoffs} hand-off${handoffs === 1 ? '' : 's'} (each new session re-reads the brief and the code)` : null,
    added.length ? `${added.length} mail${added.length === 1 ? '' : 's'} added scope (${added.map(m => m.id).join(', ')})` : null].filter(Boolean);
  const slow = { test_share: ts, repeats: rn >= 3 ? { key: rk, n: rn } : null, reasons: why,
    line: why.length ? `${state === 'on track' || deleg ? 'time goes to' : state}: ${why.join('; ')}` : null };
  const moving = !!testing || (!!moved && Date.parse(moved) >= now - stall_min * 60000) || (deleg && subQuiet !== null && subQuiet < stall_min);
  const alarms = guard.map(g => ({ id: g.id, state: g.state, ...alarmWords(g, { test_share: ts, ctx, moving, stall_min }) }));
  const look = live ? paceLook(pace, slow, { stall_min, moving }) : null;
  return { run: run.id, line, items, done, total: n, skipped, unstated, now: doing && !deleg ? { verb: doing.verb, item: which?.n ?? null } : null, pace, slow, look, alarms,
    subagents: { live: subLive.length, waiting: waiting.length, last: subLast } };
}

// ---------- a test running now ----------
const TIMEOUT_RE = /(?:^|[\s;&|("'])timeout(?:\.exe)?\s+(?:-\S+\s+)*(\d+(?:\.\d+)?)([smh]?)(?=\s|$)/i;
const limitOf = (cmd, toMs) => { const m = String(cmd ?? '').match(TIMEOUT_RE); if (m) return Number(m[1]) * ({ m: 60, h: 3600 }[m[2].toLowerCase()] ?? 1) / 60;
  return Number.isFinite(toMs) && toMs > 0 ? toMs / 60000 : null; };
const whatOf = cmd => classify(cmd).files.join(' ') || String(cmd ?? '').replace(/^cd\s+\S+\s*(?:&&|;)\s*/, '').slice(0, 80);
/**
 * testRunning(work, { procs, pid, now }) -> { min, limit_min, what, from: 'call' | 'process' } | null: the test the run is running now.
 * 'call' = an open shell call whose command is a test (the transcript has no result for it yet); its limit = the command's
 * `timeout <s>` arg, else the tool call's own timeout. 'process' = a live process under the run's pid (procs = listProcs' rows) whose
 * command line is a test (a test started in the background); its limit = a `timeout` on it or on one of its ancestors.
 */
export function testRunning(work = workInit(), { procs = null, pid = null, now = Date.now() } = {}) {
  const open = Object.values(work.open ?? {}).filter(x => x.ts && (x.name === 'Bash' || x.name === 'PowerShell') && isTest(x.cmd))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))[0];
  if (open) return { min: mins(now - Date.parse(open.ts)), limit_min: limitOf(open.cmd, open.to), what: whatOf(open.cmd), from: 'call' };
  if (!Array.isArray(procs) || !Number.isInteger(pid)) return null;
  const by = new Map(procs.map(p => [p.pid, p])), under = p => { for (let q = p, i = 0; q && i < 64; q = by.get(q.ppid), i++) if (q.pid === pid) return true; return false; };
  const t = procs.filter(p => p.pid !== pid && isTest(p.cmd) && under(p)).sort((a, b) => (a.created ?? now) - (b.created ?? now))[0];
  if (!t) return null;
  let lim = null; for (let q = t, i = 0; q && q.pid !== pid && lim === null && i < 64; q = by.get(q.ppid), i++) lim = limitOf(q.cmd, null);
  return { min: Number.isFinite(t.created) ? mins(now - t.created) : null, limit_min: lim, what: whatOf(t.cmd), from: 'process' };
}
export const delegatingWords = n => `delegating (${n} subagent${n === 1 ? '' : 's'})`;
export const testWords = t => `running a test for ${fmtMin(t.min)}${t.limit_min ? `, limit ${fmtMin(t.limit_min)}` : ''}${t.what ? ` (${t.what})` : ''}`;

/** the folds of a stage's sessions (oldest first) as one: a commit of session 1 still counts in session 2; the open calls are the last's.
 *  Linear (NORN-UI-PERF: the pairwise sha check and the re-spread arrays were 22 % of a warm big-project GET); a single fold is
 *  returned as a shallow copy, its seen set shared (read-only here: only onWork adds to a fold's own set) */
export function mergeWork(ws) {
  const xs = ws.filter(Boolean);
  if (xs.length === 1) return { ...xs[0], calls: [...xs[0].calls], commits: [...xs[0].commits] };
  const out = workInit(), shas = new Set();
  for (const w of xs) {
    const add = [];   // a commit dedupes against the earlier sessions only, as the stage's history reads
    for (const c of w.commits) if (!shas.has(c.sha)) { out.commits.push(c); add.push(c.sha); }
    for (const x of add) shas.add(x);
    for (const c of w.calls) out.calls.push(c);
    for (const k of w.seen) out.seen.add(k);
    out.open = w.open; out.first ??= w.first; out.last = w.last ?? out.last;
  }
  return out;
}
