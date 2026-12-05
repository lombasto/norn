// The run RESULT (gap #3): the ONLY source of a worker run's outcome. Each run has its own directory <state>/results/RUN-n/ (the
// supervisor passes it as META_RESULT_DIR and the file as META_RESULT, and makes it writable for a sandboxed executor); the worker
// writes it with `norn done`: result.json { run, outcome done | stopped | handoff, why (stopped), summary?, look? (done: the picture proof
// of a look item, META-CATCH S2: an absolute image path), checklist? { done, total, not_done, not_stated } (lane-state S4a: what the
// run's notes state of its brief's checklist at this moment - the run's end record keeps it, so its count is never read from notes a
// later stage wrote into), at } and, for a hand-off,
// HANDOFF.md (the text the auto-resume hands the next run). A run that wrote no result ends `no-result`: nothing is inferred from its
// NOTES, which are the worker's free-form log, never a control channel. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';

export const RESULT_OUTCOMES = ['done', 'stopped', 'handoff'];
export const NO_RESULT = 'no-result';
export const resultDir = (state, run) => path.join(state, 'results', run);
export const resultPath = (state, run) => path.join(resultDir(state, run), 'result.json');
export const HANDOFF_FILE = 'HANDOFF.md';
const RUN_ID = /^RUN-(?:[a-z][a-z0-9]{0,15}-)?\d+$/;   // a node state dir's runs too (RUN-wsl-3: records.mjs kindOfId)
const HANDOFF_MAX = 64 * 1024;
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// oh-handoff S8 (Q-b-44): a hand-off names what the next run reads first - after a hand-off half its reads were re-reads. ONE wording:
// the orders, the DONE line, the pause order and the refusal below all say it from here
export const HANDOFF_CONTENT = 'state, commits, the exact next step, open questions, and a `## Read next` list: one line per file the next run reads first, `path[:from-to] - why`, or `- none`';
const READ_NEXT = /^##[ \t]+Read next[ \t]*\r?\n(?:[ \t]*\r?\n)*[ \t]*- \S/m;

export class ResultError extends Error { constructor(msg) { super(msg); this.code = 2; } }

// a hand-off's text (h, trimmed) -> what is wrong with it, or null (also null for any other outcome)
function handoffTextError(outcome, h) {
  if (outcome !== 'handoff') return null;
  if (!h) return `--outcome handoff needs the hand-off text: --handoff-file F (or --handoff "<text>"): ${HANDOFF_CONTENT}`;
  if (!READ_NEXT.test(h)) return `the hand-off text has no \`## Read next\` list: add the heading and under it one line per file the next run reads first, \`path[:from-to] - why\`, or \`- none\``;
  return null;
}

// a checklist count as the result keeps it: four whole numbers that add up, or null (none given, or not a count)
const COUNT_KEYS = ['done', 'total', 'not_done', 'not_stated'];
const countsOf = c => (c && COUNT_KEYS.every(k => Number.isInteger(c[k]) && c[k] >= 0) && c.total > 0 && c.done + c.not_done + c.not_stated === c.total ? Object.fromEntries(COUNT_KEYS.map(k => [k, c[k]])) : null);

/** validate { run, outcome, why?, summary?, handoff? (text), look? (image path), checklist? (progress.mjs checklistCounts) } -> { record, handoff }; throws ResultError */
export function makeResult({ run, outcome = 'done', why, summary, handoff, look, checklist, at = new Date().toISOString() }) {
  if (!RUN_ID.test(String(run ?? ''))) throw new ResultError(`--run must be RUN-n (got ${JSON.stringify(run ?? null)})`);
  if (!RESULT_OUTCOMES.includes(outcome)) throw new ResultError(`--outcome must be ${RESULT_OUTCOMES.join(' | ')} (got ${JSON.stringify(outcome)})`);
  const w = oneLine(why), s = oneLine(summary), h = String(handoff ?? '').trim();
  if (outcome === 'stopped' && !w) throw new ResultError('--outcome stopped needs --why "<why>"');
  if (outcome !== 'stopped' && w) throw new ResultError(`--why is for --outcome stopped only (use --summary for a ${outcome} run)`);
  const hm = handoffTextError(outcome, h);
  if (hm) throw new ResultError(hm);
  if (outcome !== 'handoff' && h) throw new ResultError('--handoff / --handoff-file are for --outcome handoff only');
  if (look !== undefined && outcome !== 'done') throw new ResultError('--look is for --outcome done only (the image a DONE of a look item names)');
  if (h.length > HANDOFF_MAX) throw new ResultError(`the hand-off text is ${h.length} chars: keep it under ${HANDOFF_MAX}`);
  const counts = countsOf(checklist);
  if (checklist != null && !counts) throw new ResultError(`the checklist count must be { ${COUNT_KEYS.join(', ')} }, whole numbers that add up to total (got ${JSON.stringify(checklist)})`);
  const record = { v: 1, run, outcome, ...(w ? { why: w } : {}), ...(s ? { summary: s.slice(0, 2000) } : {}), ...(h ? { handoff: HANDOFF_FILE } : {}), ...(look ? { look: path.resolve(String(look)).replace(/\\/g, '/') } : {}), ...(counts ? { checklist: counts } : {}), at };
  return { record, handoff: h || null };
}

const writeAtomic = (f, text) => { const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, text); fs.renameSync(t, f); };
/** write a run's result into its directory (dir = resultDir): HANDOFF.md first, then result.json (atomic). Returns the record. */
export function writeResult(dir, fields) {
  const { record, handoff } = makeResult(fields);
  fs.mkdirSync(dir, { recursive: true });
  if (handoff) writeAtomic(path.join(dir, HANDOFF_FILE), handoff.endsWith('\n') ? handoff : handoff + '\n');
  writeAtomic(path.join(dir, 'result.json'), JSON.stringify(record) + '\n');
  return record;
}

/**
 * a run's result directory -> { outcome, why?, summary?, handoff? (the HANDOFF.md path), look?, checklist?, at } | { error } (present but unusable) |
 * null (no result.json). run = the run it must name; since (ms) = the run's start: a result written before it is not this run's.
 */
export function readResult(dir, { run, since } = {}) {
  let text;
  try { text = fs.readFileSync(path.join(dir, 'result.json'), 'utf8'); } catch { return null; }
  let j;
  try { j = JSON.parse(text); } catch { return { error: 'not JSON' }; }
  if (!j || typeof j !== 'object') return { error: 'not an object' };
  if (run && j.run !== run) return { error: `names ${JSON.stringify(j.run ?? null)}, not ${run}` };
  if (!RESULT_OUTCOMES.includes(j.outcome)) return { error: `outcome ${JSON.stringify(j.outcome ?? null)}` };
  if (j.outcome === 'stopped' && !oneLine(j.why)) return { error: 'stopped without a why' };
  const h = j.outcome === 'handoff' ? path.join(dir, HANDOFF_FILE) : null;
  if (h && !fs.existsSync(h)) return { error: `handoff without its ${HANDOFF_FILE}` };
  if (since && !(Date.parse(j.at) >= since - 2000)) return { error: `written ${j.at ?? '(no time)'}, before this run started` };
  const counts = countsOf(j.checklist);
  return { outcome: j.outcome, ...(j.outcome === 'stopped' ? { why: oneLine(j.why) } : {}), ...(j.summary ? { summary: oneLine(j.summary) } : {}), ...(h ? { handoff: h } : {}), ...(j.outcome === 'done' && j.look ? { look: String(j.look) } : {}), ...(counts ? { checklist: counts } : {}), at: j.at };
}
