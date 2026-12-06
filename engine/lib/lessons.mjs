// A dwarf's personal memory (DWARVES.md 1.4, 1.5; S5): short lessons a worker proposes about its own work, reviewed before any run
// reads them. They are crew events on the dwarf (crew.mjs): `lesson` { act, n, ... } and `memory-reset` / `memory-restore`. This module
// folds them (dwarfMemory), checks one event against the memory (lessonRefusal), plans the rulings, Reset and Restore (the cap rule is
// here: an act that would load a 13th lesson archives the oldest), and renders the block a run reads: only accepted (or promoted, until
// the doc edit lands) lessons whose `where` matches the run. A pending lesson reaches no run; a lesson reaches no other dwarf (only a
// Fork copies it, marked "from <name>"). S5b: Edit changes a pending or loaded lesson's text, where or fault kind (its ruling stays); a
// lesson tied to a fault kind is measured against the dwarf's runs after its accept (sinceLesson: "since this lesson: n repeats in m runs").
// Pure but for landedLessons, which reads the doc a promoted lesson went to. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';

export const MEMORY_CAP = 12, LESSON_MAX = 200;
export const LESSON_VERBS = ['accept', 'promote', 'reject', 'drop', 'restore'];
export const WHERE_SCOPES = ['lane', 'project', 'any'];
const LOADED = ['accepted', 'promoted'];
// the states each ruling may start from: the owner overrides any ruling (an accept of a rejected one, a reject of an accepted one)
const FROM = { accept: ['pending', 'rejected', 'promoted'], promote: ['pending', 'accepted'], reject: ['pending', 'accepted', 'promoted'],
  drop: ['pending', 'accepted', 'promoted', 'archived'], restore: ['archived'], archive: LOADED, land: ['promoted'] };
// S5b: the fault kinds a lesson can be tied to (DWARVES 1.4 "the one effect that can be measured"), each read off a runstats.mjs run row;
// null = the run did not record it (left out, never 0)
export const FAULT_KINDS = { scope: { words: 'scope refusal', of: r => r.refusals }, red: { words: 'red test after landing', of: r => r.reds },
  slop: { words: 'slop finding', of: r => (r.slop ? (Number(r.slop.block) || 0) + (Number(r.slop.warn) || 0) : null) }, question: { words: 'question to the owner', of: r => r.questions } };
const EDITABLE = ['pending', 'accepted', 'promoted'];
const STATES = ['pending', 'accepted', 'promoted', 'rejected', 'dropped', 'archived', 'landed'];
const WHERE_RE = /^(any|project:[^\s/:]+|lane:[^\s/:]+\/[^\s/:]+)$/;

/** a proposal's scope word (lane | project | any) on the run's project and lane -> the where a lesson carries */
export const whereOf = (scope, project, lane) => (scope === 'any' ? 'any' : scope === 'project' ? `project:${project}` : `lane:${project}/${lane}`);
export const whereMatches = (where, { project, lane }) => where === 'any' || where === `project:${project}` || where === `lane:${project}/${lane}`;
export const lessonRef = (id, n) => `${id}#${n}`;
/** '<dwarf>#<n>' -> { id, n } | null */
export const parseRef = s => { const m = String(s ?? '').match(/^([a-z0-9-]+)#([1-9][0-9]*)$/); return m ? { id: m[1], n: Number(m[2]) } : null; };

/**
 * A dwarf's fold history -> { lessons: [{ n, text, where, fault, from, state, proposed, by, at, since, of, why, doc, q, edited }], snapshots:
 * [{ seq, at, ns, restored }], counts }. by / at: who ruled last and when; since: when it entered the memory (the cap archives the oldest
 * since); of: the dwarf a Fork copied it from; fault: the fault kind it is tied to (FAULT_KINDS) or null; edited: the last Edit's time. counts: accepted (ever), rejected, docs (landed), archived and pending (now).
 */
export function dwarfMemory(history = []) {
  const L = new Map(), snaps = [], ever = new Set();
  const set = (n, o, h) => { const l = L.get(n); if (!l) return; Object.assign(l, o); if (LOADED.includes(l.state)) { ever.add(n); if (!l.since) l.since = h.ts; } else l.since = null; };
  for (const h of history) {
    const x = h.data ?? {};
    if (h.ev === 'lesson') {
      if (x.act === 'add') L.set(x.n, { n: x.n, text: x.text, where: x.where, fault: x.fault ?? null, from: x.from ?? null, state: 'pending', proposed: h.ts, by: null, at: null, since: null, of: null, why: null, doc: null, q: null, edited: null });
      else if (x.act === 'copy') { L.set(x.n, { n: x.n, text: x.text, where: x.where, fault: x.fault ?? null, from: x.from ?? null, state: 'accepted', proposed: x.at ?? h.ts, by: x.by ?? h.by, at: x.at ?? h.ts, since: h.ts, of: x.of, why: null, doc: null, q: null, edited: null }); ever.add(x.n); }
      else if (x.act === 'edit') { const l = L.get(x.n); if (l) Object.assign(l, { text: x.text, where: x.where, fault: x.fault ?? null, edited: h.ts }); }   // no ruling: state, by and at stay
      else if (x.act === 'accept') set(x.n, { state: 'accepted', by: h.by, at: h.ts, why: x.why ?? null }, h);
      else if (x.act === 'promote') set(x.n, { state: 'promoted', by: h.by, at: h.ts, why: x.why ?? null, doc: x.doc, q: x.q ?? null }, h);
      else if (x.act === 'reject' || x.act === 'drop') set(x.n, { state: x.act === 'reject' ? 'rejected' : 'dropped', by: h.by, at: h.ts, why: x.why ?? null }, h);
      else if (x.act === 'restore') set(x.n, { state: 'accepted', since: h.ts }, h);
      else if (x.act === 'archive' || x.act === 'land') set(x.n, { state: x.act === 'land' ? 'landed' : 'archived' }, h);
      else if (x.act === 'revert') set(x.n, { state: x.to, since: LOADED.includes(x.to) ? h.ts : null }, h);
    } else if (h.ev === 'memory-reset') {
      for (const n of x.ns || []) set(n, { state: 'archived' }, h);
      for (const n of x.rejected || []) set(n, { state: 'rejected', by: h.by, at: h.ts, why: x.why ?? 'memory reset' }, h);
      snaps.push({ seq: h.seq, at: h.ts, ns: x.ns || [], restored: false });
    } else if (h.ev === 'memory-restore') {
      const s = snaps.find(y => y.seq === x.reset); if (s) s.restored = true;
      for (const n of x.ns || []) set(n, { state: 'accepted', since: h.ts }, h);
    }
  }
  const lessons = [...L.values()].sort((a, b) => a.n - b.n), k = st => lessons.filter(l => l.state === st).length;
  return { lessons, snapshots: snaps, counts: { accepted: ever.size, rejected: k('rejected'), docs: k('landed'), archived: k('archived'), pending: k('pending') } };
}
/** the lessons a run of this dwarf may read (accepted, or promoted until its doc edit lands), oldest in the memory first */
export const loadedLessons = mem => (mem?.lessons || []).filter(l => LOADED.includes(l.state)).sort((a, b) => String(a.since).localeCompare(String(b.since)) || a.n - b.n);
/** the next unrestored snapshot (Restore's target), newest first */
export const openSnapshot = mem => [...(mem?.snapshots || [])].reverse().find(s => !s.restored) ?? null;
const nextN = mem => (mem?.lessons || []).reduce((m, l) => Math.max(m, l.n), 0) + 1;

// a lesson's text: one line, 1-200 characters
function textRefusal(text) {
  const t = String(text ?? '');
  if (!t.trim()) return 'a lesson needs its text';
  if (/[\r\n]/.test(t)) return 'a lesson is one line';
  if (t.length > LESSON_MAX) return `a lesson is at most ${LESSON_MAX} characters (got ${t.length})`;
  return null;
}
// a lesson's text and where (a proposal, a Fork's copy, an Edit)
const lineRefusal = x => textRefusal(x.text) ?? (WHERE_RE.test(String(x.where ?? '')) ? null : `a lesson's where is any | project:<p> | lane:<p>/<l> (got ${JSON.stringify(x.where ?? '')})`);
// S5b: an Edit changes a pending or loaded lesson, to a valid line, a known fault kind (or none), and changes something
function editRefusal(d, l, x) {
  if (!EDITABLE.includes(l.state)) return `${lessonRef(d.id, x.n)} is ${l.state}; edit needs ${EDITABLE.join(' | ')}`;
  if (x.fault != null && !Object.hasOwn(FAULT_KINDS, x.fault)) return `a fault kind is ${Object.keys(FAULT_KINDS).join(' | ')} or none (got ${JSON.stringify(x.fault)})`;
  if (x.text === l.text && x.where === l.where && (x.fault ?? null) === l.fault) return `nothing to change in ${lessonRef(d.id, x.n)}`;
  return lineRefusal(x);
}
/** the proposal event of a lesson on dwarf d (stored pending): ['lesson', { act: 'add', n, text, where, from }] */
export const lessonAdd = (d, { text, where, from }) => ['lesson', { act: 'add', n: nextN(d?.memory), text: String(text ?? '').trim(), where, from: from ?? null }];

/** why one memory event cannot land on dwarf d, or null (crew.mjs checkEvent) */
export function lessonRefusal(d, ev, x = {}) {
  const mem = d.memory, l = mem.lessons.find(y => y.n === x.n);
  if (ev === 'memory-reset') return (x.ns || []).length || (x.rejected || []).length ? null : `${d.name} has no lesson to reset`;
  if (ev === 'memory-restore') { const s = mem.snapshots.find(y => y.seq === x.reset); return !s ? `${d.name} has no snapshot ${x.reset}` : s.restored ? `that snapshot of ${d.name} is already restored` : null; }
  if (x.act === 'add' || x.act === 'copy') return l ? `${d.name} already has lesson ${x.n}` : lineRefusal(x);
  if (!l) return `${d.name} has no lesson ${x.n} (norn dwarf lesson list ${d.id})`;
  if (x.act === 'revert') return STATES.includes(x.to) ? null : `a revert names a lesson state (${STATES.join(' | ')})`;
  if (x.act === 'edit') return editRefusal(d, l, x);
  if (!FROM[x.act]) return `unknown lesson act ${JSON.stringify(x.act)}`;
  if (!FROM[x.act].includes(l.state)) return `${lessonRef(d.id, x.n)} is ${l.state}; ${x.act} needs ${FROM[x.act].join(' | ')}`;
  if (x.act === 'reject' && !String(x.why ?? '').trim()) return 'reject needs --why';
  if (x.act === 'promote' && !String(x.doc ?? '').trim()) return 'promote needs --doc <the project doc the line goes to>';
  return null;
}

// the archive events that keep the memory at the cap once `coming` (lesson numbers) enter it: the oldest since go first
const capEvs = (mem, coming) => {
  const stay = loadedLessons(mem).filter(l => !coming.includes(l.n)), over = stay.length + coming.length - MEMORY_CAP;
  return over > 0 ? stay.slice(0, over).map(l => ['lesson', { act: 'archive', n: l.n, prev: l.state }]) : [];
};
/**
 * The events of one ruling on lesson n of dwarf d (pure): { evs, what, question? }. o: { verb, n, why, doc }. Every event carries the
 * state it leaves (prev), so an Undo can put each back. promote: the owner's question "add this line to <doc>" (the caller records it).
 */
export function lessonPlan(d, o = {}) {
  const verb = o.verb, n = Number(o.n), l = d.memory.lessons.find(y => y.n === n), ref = lessonRef(d.id, n);
  if (verb === 'edit') return editPlan(d, l, n, o);
  if (!LESSON_VERBS.includes(verb)) throw new Error(`a lesson ruling is ${LESSON_VERBS.join(' | ')} (got ${JSON.stringify(verb ?? '')})`);
  if (!l) throw new Error(`${d.name} has no lesson ${o.n} (norn dwarf lesson list ${d.id})`);
  const data = { act: verb, n, prev: l.state, ...(o.why ? { why: String(o.why) } : {}), ...(verb === 'promote' ? { doc: String(o.doc ?? '').trim() } : {}) };
  const why = lessonRefusal(d, 'lesson', data);
  if (why) throw new Error(why);
  const loads = ['accept', 'promote', 'restore'].includes(verb) && !LOADED.includes(l.state);
  const evs = [['lesson', data], ...(loads ? capEvs(d.memory, [n]) : [])];
  const what = `${verb} ${d.name}'s lesson ${ref}: "${l.text}"${verb === 'promote' ? ` -> ${data.doc}` : ''}${evs.length > 1 ? ` (the memory is full: ${evs.slice(1).map(([, x]) => lessonRef(d.id, x.n)).join(', ')} archived)` : ''}`;
  const question = verb === 'promote' ? { title: `${d.name}: add this line to ${data.doc}?`.slice(0, 120),
    body: `${d.name}'s lesson ${ref} is a fact about the project, so it belongs in its docs.\n- the line: ${l.text}\n- the doc: \`${data.doc}\`\n- from run ${l.from ?? '-'}\nOnce the line is in the doc on main, the lesson leaves ${d.name}'s memory.`,
    options: [{ key: 'add', text: `add the line to ${data.doc}` }, { key: 'keep', text: `keep it a personal lesson of ${d.name}` }], recommend: { key: 'add' } } : null;
  return { evs, what, ...(question ? { question } : {}) };
}
/** S5b Edit (pure): the new text / where / fault kind of lesson l (an absent field stays, an empty fault unties it); the event keeps what
 *  it replaced (was), so Undo is the edit back. No ruling: the lesson keeps its state, who ruled it and when. */
function editPlan(d, l, n, o) {
  if (!l) throw new Error(`${d.name} has no lesson ${o.n} (norn dwarf lesson list ${d.id})`);
  const data = { act: 'edit', n, text: o.text === undefined ? l.text : String(o.text).trim(), where: o.where === undefined ? l.where : String(o.where).trim(),
    fault: o.fault === undefined ? l.fault : String(o.fault ?? '').trim() || null, was: { text: l.text, where: l.where, fault: l.fault } };
  const why = lessonRefusal(d, 'lesson', data);
  if (why) throw new Error(why);
  const what = [data.text !== l.text && `text "${data.text}"`, data.where !== l.where && `where ${l.where} -> ${data.where}`, data.fault !== l.fault && `fault kind ${l.fault ?? 'none'} -> ${data.fault ?? 'none'}`].filter(Boolean).join(', ');
  return { evs: [['lesson', data]], what: `edit ${d.name}'s lesson ${lessonRef(d.id, n)}: ${what}` };
}
/** Reset (pure): every loaded lesson archived as one snapshot, the pending ones rejected "memory reset" */
export function resetPlan(d) {
  const ns = loadedLessons(d.memory).map(l => l.n).sort((a, b) => a - b), rejected = d.memory.lessons.filter(l => l.state === 'pending').map(l => l.n);
  const data = { ns, rejected, why: 'memory reset' }, why = lessonRefusal(d, 'memory-reset', data);
  if (why) throw new Error(why);
  return { evs: [['memory-reset', data]], what: `reset ${d.name}'s memory (${ns.length} lesson${ns.length === 1 ? '' : 's'} archived as one snapshot${rejected.length ? `, ${rejected.length} pending rejected` : ''})` };
}
/** Restore (pure): the newest unrestored snapshot's lessons back in the memory (still archived ones only; the cap holds) */
export function restorePlan(d) {
  const s = openSnapshot(d.memory);
  if (!s) throw new Error(`${d.name} has no snapshot to restore (Reset memory makes one)`);
  const ns = s.ns.filter(n => d.memory.lessons.find(l => l.n === n)?.state === 'archived');
  return { evs: [['memory-restore', { reset: s.seq, ns }], ...capEvs(d.memory, ns)], what: `restore ${d.name}'s memory of ${s.at} (${ns.length} lesson${ns.length === 1 ? '' : 's'})` };
}
/** Fork's lesson copies (pure): the loaded lessons of d, renumbered from 1, each marked of: d's name, keeping its run, ruler and time */
export const forkCopies = d => loadedLessons(d.memory).map((l, i) => ['lesson', { act: 'copy', n: i + 1, text: l.text, where: l.where, ...(l.fault ? { fault: l.fault } : {}), from: l.from, of: d.name, by: l.by, at: l.at }]);
/** the reverse of one memory event (Undo): a ruling goes back to the state it left, a reset is restored, a restore is reset again */
export function memoryReverse(e) {
  const x = e.data ?? {};
  if (e.ev === 'memory-reset') return [['memory-restore', { reset: e.seq, ns: x.ns || [] }], ...(x.rejected || []).map(n => ['lesson', { act: 'revert', n, to: 'pending' }])];
  if (e.ev === 'memory-restore') return [['memory-reset', { ns: x.ns || [], rejected: [], why: 'undo of a restore' }]];
  if (x.act === 'edit') return [['lesson', { act: 'edit', n: x.n, ...x.was, was: { text: x.text, where: x.where, fault: x.fault } }]];
  return x.prev ? [['lesson', { act: 'revert', n: x.n, to: x.prev }]] : [];
}

// ---------- what a run reads ----------
// the block's first line after the name: the Context page (ctxitems.mjs) finds the block in a run's first request by it
const LEAD = ' (lessons from your own earlier runs, reviewed before you read them; they hold where you work now):';
/** the loaded lessons of dwarf d that a run { project, lane } reads */
export const memoryLessons = (d, run) => loadedLessons(d?.memory).filter(l => whereMatches(l.where, run));
/** the block a run of dwarf d reads at its start, for run { project, lane }: '' when no loaded lesson matches. At most 12 lines of 200 */
export function memoryBlock(d, run) {
  const ls = memoryLessons(d, run);
  return ls.length ? `Your memory as ${d.name}${LEAD}\n${ls.map(l => `- ${l.text}`).join('\n')}` : '';
}
/** the memory block inside a text (a headless line, a prompt) -> the block as memoryBlock wrote it, or '' */
export function memoryIn(text) {
  const t = String(text ?? ''), k = t.indexOf(LEAD); if (k < 0) return '';
  const a = t.lastIndexOf('Your memory as ', k); if (a < 0) return '';
  const lines = t.slice(a).split('\n'), out = [lines[0]];
  for (const l of lines.slice(1)) { if (!l.startsWith('- ')) break; out.push(l); }
  return out.join('\n');
}

// ---------- S5b: "since this lesson" (DWARVES 1.4: a lesson tied to a fault kind against how often that fault recurs for its dwarf) ----------
/** lesson l + the dwarf's run rows (runstats.mjs runRows) -> { fault, repeats, runs }: of its runs started after the accept (l.at) that
 *  recorded the fault, how many hit it at least once; null for a lesson with no fault kind or never accepted */
export function sinceLesson(l, rows = []) {
  const f = FAULT_KINDS[l?.fault]; if (!f || !l.at) return null;
  const after = rows.filter(r => String(r.at) > String(l.at) && f.of(r) !== null && f.of(r) !== undefined);
  return { fault: l.fault, repeats: after.filter(r => f.of(r) > 0).length, runs: after.length };
}

/** the run spec with the block: appended to the headless line where the harness has a system-prompt flag (appends), else heading the
 *  prompt; a resume whose spec already carries it gets it once */
export function withMemory(o, block, appends, prompt = () => o.promptText ?? '') {
  if (!block) return o;
  if (appends) return String(o.headless ?? '').includes(block) ? o : { ...o, headless: o.headless ? `${o.headless}\n\n${block}` : block };
  const p = prompt();
  if (p.includes(block)) return o;
  return { ...o, promptText: p ? `${block}\n\n${p}` : block };
}
// a line as a doc match: case, runs of spaces and a closing full stop aside
const norm = s => String(s).toLowerCase().replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim();
/** the promoted lessons of d whose line is in their doc under root (the run's worktree, a branch of main): they leave the memory */
export function landedLessons(d, root) {
  const out = [];
  for (const l of d?.memory?.lessons || []) {
    if (l.state !== 'promoted' || !l.doc || !root) continue;
    let text; try { text = fs.readFileSync(path.join(root, l.doc), 'utf8'); } catch { continue; /* no such doc in this worktree (yet): the lesson stays promoted and loaded */ }
    if (text.split('\n').some(line => norm(line.replace(/^\s*[-*]\s+/, '')).includes(norm(l.text)))) out.push(l.n);
  }
  return out;
}
