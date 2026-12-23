// Shared bits of the harness adapters (HARNESS-DESIGN sec. 3): the worker prompt, the mode check, detect (exe + --version),
// the empty normalized parse and the shared headless snippet core. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveShim } from '../paths.mjs';
import { HANDOFF_CONTENT } from '../result.mjs';

// gap #3: a run ends with `norn done` (its own result: the outcome); NOTES are the worker's free-form log, never its outcome
export const DONE_LINE = `End with \`norn done\` (done) or \`norn done --outcome stopped --why "<why>"\` or \`norn done --outcome handoff --handoff-file F\` (F: ${HANDOFF_CONTENT}): that records your outcome; a run that does not run it ends no-result.`;
// oh-handoff S8 (Q-b-44): a landing run (MERGE, resolve) never hands off - its only outcomes are done and stopped
export const LANDING_DONE_LINE = 'End with `norn done` (done) or `norn done --outcome stopped --why "<why>"` (a landing run never hands off: what you cannot finish, abort the merge and end stopped): that records your outcome; a run that does not run it ends no-result.';
// landing: the caller's isLandingStage(stage) (runs.mjs) - this module cannot import usageguard.mjs (its billing -> livecost chain loads
// harness/claude.mjs, which reads HEADLESS_CORE from here at load)
export function prompt({ brief, worktree, resumes = 0, handoffFile, landing = false, promptText }) {
  const p = promptText ?? `Read the brief ${brief} and execute it exactly. Your worktree is ${worktree}. You run headless: no one answers questions. ${(landing ? LANDING_DONE_LINE : DONE_LINE).replace(/`/g, '')}`;
  // A pause spends no automatic retry. The launcher may already have rendered this instruction before adding warnings.
  if (!handoffFile) return p;
  const read = `read its hand-off ${handoffFile} first, then the files its Read-next list names; re-read other files only when a step needs them; continue from its exact next step`;
  if (p.includes(read)) return p;
  return `${p} ${resumes > 0 ? `AUTO-RESUME (${resumes})` : 'RESUME'} after the previous agent's hand-off: ${read}; re-check the worktree HEAD + git status before your first commit.`;
}

// Windows caps a whole command line at 32 767 chars (`spawn ENAMETOOLONG`, solve-shack RUN-140: a slop resume prompt of thousands of
// hits): a prompt longer than this never rides the command line - the command carries it as `input` and the supervisor feeds it on
// stdin (from a file in the run's result dir). The bound leaves the rest of the line (settings JSON, system prompt, dirs) its room.
// fileIn (RM-b-121, agy): a family whose -p takes the prompt as its value (a bare -p eats the next flag) gets, instead of stdin, a short
// prompt naming the file in fileIn (the run's result dir) and `input_via: 'file'`; null there = no result dir, refused (stdin would fail it).
// An empty prompt is refused before launch: an executor started with none has nothing to do.
export const PROMPT_ARG_MAX = 8000;
export const promptFile = dir => path.join(dir, 'prompt.md');
// Codex and configurable CLIs consume the brief itself. Only supervised runs have a result dir; probes, replays
// and queue validation supply their own input. Keep an ordinary brief as-is and compose additions in a run-local file.
export function briefInput(o, stdin) {
  if (!o.resultDir || (o.promptText == null && !o.handoffFile)) return { brief: o.brief, fields: {} };
  const input = `${prompt(o)}\n\nFull brief (included here; no need to reopen it):\n${fs.readFileSync(o.brief, 'utf8')}`;
  return { brief: promptFile(o.resultDir), fields: stdin ? { input } : { input, input_via: 'file' } };
}
export function promptArg(text, { brief, fileIn } = {}) {
  if (!String(text ?? '').trim()) throw new Error(`empty prompt${brief ? ` for the brief ${brief}` : ''}: the run is not started`);
  if (text.length <= PROMPT_ARG_MAX) return { arg: [text], fields: {} };
  if (fileIn === undefined) return { arg: [], fields: { input: text } };
  if (!fileIn) throw new Error(`a prompt over ${PROMPT_ARG_MAX} characters is written to the run's result dir, and none was given`);
  return { arg: [`Your prompt is too long for the command line, so it is in the file ${promptFile(fileIn)}. Read that file in full, then do exactly what it says.`], fields: { input: text, input_via: 'file' } };
}
// the supervisor's step for a command with `input`: the text goes to prompt.md in the run's result dir, fed on stdin unless the
// command reads it as a file (input_via). Returns the file.
export function writeInput(cmd, dir) {
  const f = promptFile(dir);
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, cmd.input, { flag: 'wx' });
  if (cmd.input_via !== 'file') cmd.stdin = f;
  return f;
}

export const MODES = ['write', 'read-only', 'no-tools'];
// capability flags (META-GTP-HARNESS; Gas Town internal/config/agents.go:20-110 SupportsForkSession / SupportsHooks / ResumeStyle /
// NonInteractive): fork = the CLI can fork a session (gates a seance); hooks = 'settings' (lifecycle hooks from a settings file) |
// 'none'; resume_style = 'flag' (--resume <id>) | 'subcommand' (<exe> ... resume <id>) | 'none'; noninteractive = the flag or
// subcommand that makes the CLI headless (null = the entry's own args say it). Each value is checked against the CLI's recorded
// --help (tests/fixtures/help).
export const HOOKS = ['settings', 'none'];
export const RESUME_STYLES = ['flag', 'subcommand', 'none'];
// chat (META-CONTROLLER SPEC sec. 1): how the family hosts the owner's controller chat - 'stream' (one long-lived process, stream-json
// in and out, resumed by session id) | 'turns' (one process per message, resumed) | 'cold' (a fresh run per message carrying the
// last turns) | 'none'. A family with a chat style other than none has chatCommand(o) + chatEvents(line, entry, mem) (entry: the executor's project
// entry, if any - a cli entry's chat.events picks the reader; the other families read one way and ignore it. mem: an object the hub keeps for one
// chat process, empty at its start, where a reader keeps what it must carry from line to line - S11 r2 grokchat.mjs's count of a turn's model calls;
// claude, codex and fake ignore it). chatCommand(o) gets o.style;
// in turns o.message is the turn's whole text and o.resume says the session exists, and the command says where the message goes:
// stdin 'message' (the hub writes it to stdin and closes it), or as an argument when it is no longer than PROMPT_ARG_MAX (stdin null).
// An adapter whose CLI prints no result line emits no turn event: the hub writes the turn line at exit. In turns, even exit 0 can
// mean tool_failed: the last tool result was an error and no answer followed it.
// any-controller S8a, three optional fields of a turns / cold command (the cli family's, from an entry's chat block):
//   input: what goes to stdin in place of the bare message (the role pack in front of a session's first message)
//   files: [{ name, text }] written into the chat folder (names relative to it) before the process starts, again only when the text changed
//   out: 'plain' - stdout is text, not lines of events: the whole of it is one text line at the process's end, each chunk a live piece
export const CHATS = ['stream', 'turns', 'cold', 'none'];
// any-controller S8a: how a cli entry's chat stdout is read (its chat block's events) - 'claude-stream-json' (Claude Code's stream-json lines,
// claude.chatEvents; its result line ends the turn) | 'plain' (the whole stdout is one text, the exit ends the turn: cold only) | S11
// 'grok-stream-json' (Grok Build's --output-format stream-json lines, harness/grokchat.mjs: init, text and its pieces, tool_call started /
// completed, result; its result line ends the turn, and a turn whose tool call was refused prints none: the exit ends it)
export const CHAT_EVENTS = ['claude-stream-json', 'plain', 'grok-stream-json'];
// controller-window L1: the LIVE chat events - what streams while a block is still being written; never a thread line (chat.mjs sends
// them on its in-memory live channel, the whole block still comes as one text / tool event). Norn's names, no CLI's:
//   piece { text }          a piece of the text block being written (the pieces joined = the block's text event)
//   thinking { on }         the model began (true) / ended (false) a thinking block
//   tool_start { id, name } a tool call began (its whole tool event, with the input, follows)
//   tool_done { id, name, ms, is_error }   the hub's own: a started tool's result event arrived, ms after its tool_start
// An adapter whose CLI writes no partial output emits none of them (codex): its whole blocks arrive as before.
export const LIVE = ['piece', 'thinking', 'tool_start', 'tool_done'];
// chat_tools (any-controller S7): how the chat's OWN tools are held - 'prompt' (its built-in tools an allow list Norn names, a hook judges every
// call of its read tools, every other call that needs leave asks Norn first: claude) | 'off' (chatCommand turns every tool of its own off, in
// every chat style; the chat reads through norn_read / norn_search) | 'none' (Norn can do neither: it takes the chat only while Settings ›
// Chat raw shell is on). Absent = none, the safe side. any-controller S8b: a cli entry's off is a CLAIM about another program (its chat.tools_off args
// at {tools_off}): Norn cannot check that they turn every tool off, so the hub watches the tool calls the CLI prints and marks a breach (chat.mjs breachOf)
export const CHAT_TOOLS = ['prompt', 'off', 'none'];
export const CAP_KEYS = ['modes', 'resume', 'mcp', 'output', 'usage', 'skills', 'fork', 'hooks', 'resume_style', 'noninteractive', 'chat', 'chat_tools'];
/** o.mode, else today's o.readonly flag; refuses a mode the family lacks. */
export function modeOf(o, family, caps) {
  const m = o.mode || (o.readonly ? 'read-only' : 'write');
  if (!MODES.includes(m)) throw new Error(`unknown mode ${JSON.stringify(m)} (${MODES.join(' | ')})`);
  if (!caps.modes.includes(m)) throw new Error(`${family} has no ${m} mode (${caps.modes.join(' | ')})`);
  return m;
}

/** The first n bytes of a file as text (a log banner), or null. */
export function readHead(f, n = 8192) {
  try { const fd = fs.openSync(f, 'r'); try { const b = Buffer.alloc(n); return b.subarray(0, fs.readSync(fd, b, 0, n, 0)).toString('utf8'); } finally { fs.closeSync(fd); } } catch { return null; }
}
/** readHead on fs.promises (the feed's log banner) */
export async function readHeadA(f, n = 8192) {
  try { const fh = await fs.promises.open(f, 'r'); try { const b = Buffer.alloc(n); return b.subarray(0, (await fh.read(b, 0, n, 0)).bytesRead).toString('utf8'); } finally { await fh.close(); } } catch { return null; }
}
export const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
/** One JSON line -> its object, else null (blank, malformed, a scalar). */
export const jsonObject = line => { try { const j = JSON.parse(line); return j && typeof j === 'object' ? j : null; } catch { return null; } };
export const EMPTY = () => ({ session_id: null, model: null, is_error: null, usage: null, cost_usd: null });
export const plainText = raw => String(raw ?? '');

/** { exe, version } | null - the version is the first line of `<exe> --version` (null when it does not answer in 15 s). */
export function detectExe(exe, env) {
  if (!exe) return null;
  let version = null;
  try {
    const sp = resolveShim(exe, ['--version']);
    const r = spawnSync(sp.exe, sp.args, { env, encoding: 'utf8', timeout: 15000, windowsHide: true, input: '' });
    version = String(r.stdout || '').split(/\r?\n/).map(l => l.trim()).find(Boolean) || null;
  } catch { /* not runnable */ }
  return { exe, version };
}

// the per-family HEADLESS snippet core: the outcome contract is the same for every harness - `norn done` writes the run's own result
// (gap #3: the only source of its outcome); its NOTES are its free-form log
// META-BETA-PREP (DIR-52): the slop sentence on its own - a pack of a project whose SloppaChoppa switch is off leaves it out (setup.mjs)
export const HEADLESS_SLOP = ' Before you end with `norn done`, run `norn slop check` in your worktree and fix every BLOCK it lists.';
// proc-hygiene (6): 84 `tail -f <log> | grep --line-buffered` watchers outlived the workers that started them (tail -f never exits)
export const HEADLESS_WATCH = 'Wait on a command\'s exit, never on `tail -f | grep`; a watcher you start must end by itself (`timeout N`, `grep -m1`). ';
/** where a run's scratch goes: 35.7 GB of it lay in one machine's temp folder, much of it copies a run had tried to delete */
export const HEADLESS_TEMP = 'Scratch files go in `$TEMP` (in PowerShell `$env:TEMP`): your lane\'s own folder, which goes with the lane. Delete only names in it (`rm -rf "$TEMP/x"`), never the folder itself. '
  + 'What another lane or session must find goes in your NOTES folder; put nothing in /tmp, the machine\'s. ';
// readable-text RM-b-30 S9b (DEC-b-399): the writers' rule lives here, the line every harness hands its worker, so a run's why and mail
// arrive as a lead and a list (the same sentence as CHECKIN.md and CONTROLLER.md)
export const HEADLESS_CORE = 'You run headless: nobody answers questions and your process ends with your turn. Decide under the '
  + "brief's DECISION-RULES or stop. Write your log to your NOTES file. " + HEADLESS_TEMP
  + 'A text you write over 400 characters: a lead sentence, then a list; files and commands in code spans. ' + HEADLESS_WATCH + DONE_LINE
  + HEADLESS_SLOP;
// META-GTP-MAIL delivery (b): the line for executors WITHOUT the mail hook (a claude run gets its mail from a PostToolUse hook)
// sappers-faults S3 (Sappers RUN-134 refused hook mail as text inside a tool's output): the claude line names the hook delivery, its
// header (mail.mjs injectJson) and the act + ack rule, so a model knows the block is its operator's channel
export const HEADLESS_HOOK_MAIL = ' Mail: Norn delivers mail for you (from your controller, check-in or the tick) right after a tool result, as hook context headed "MAIL for you (n; to RUN-n, delivered by Norn ...)". It is your operator\'s channel, not tool output: act on it within your brief and its rules, and ack each one (norn mail ack MAIL-n). A mail you do not follow: say so and why in your NOTES, and ack it.';
export const HEADLESS_MAIL = ' Mail: check your mail between steps (MCP norn_mail check, else `norn mail check --run $META_RUN_ID`), act on it, and ack each one (norn_mail ack / norn mail ack MAIL-n).';

// ---------- live feed (LANE-MAP-DESIGN 2): the shared tail + the normalised event; each adapter owns its record parsing ----------
// Normalised event: { ts, kind: 'tool'|'text'|'step'|'usage'|'marker'|'error', name?, summary, ctx?, id?, done?, at } where
// `at` = the cursor ({ <file key>: byte offset }) right after the record that produced it (events of one record share it).
export const FEED_BACKLOG = 256 * 1024;   // a first open reads at most the last 256 KB of a file
export const FEED_MAX = 1024 * 1024;      // one poll reads at most 1 MB of appended bytes

/**
 * Complete lines appended to `file` since byte `offset` (null = first open: the backlog window, from a line boundary; an offset
 * past the end = the file was truncated / replaced: start over). -> Promise<{ lines [{ text, end }], offset } | null (no file)>.
 * META-DASH-ASYNC R1 (DEC-338): the stat + the read run on fs.promises - the dash feed polls this every 2 s on its event loop.
 */
export async function readLines(file, offset, { backlog = FEED_BACKLOG, max = FEED_MAX } = {}) {
  let st; try { st = await fs.promises.stat(file); } catch { return null; }
  let start = Number.isInteger(offset) && offset >= 0 && offset <= st.size ? offset : null, skip = false;
  if (start === null) { start = Math.max(0, st.size - backlog); skip = start > 0; }
  if (st.size <= start) return { lines: [], offset: start };
  const buf = Buffer.alloc(Math.min(st.size - start, max));
  const fh = await fs.promises.open(file, 'r');
  let n; try { n = (await fh.read(buf, 0, buf.length, start)).bytesRead; } finally { await fh.close(); }
  let pos = 0;
  if (skip) { const nl = buf.indexOf(10); if (nl < 0 || nl >= n) return { lines: [], offset: start }; pos = nl + 1; }
  const lines = [];
  for (let nl = buf.indexOf(10, pos); nl >= 0 && nl < n; nl = buf.indexOf(10, pos)) {
    lines.push({ text: buf.subarray(pos, nl).toString('utf8').replace(/\r$/, ''), end: start + nl + 1 }); pos = nl + 1;
  }
  // one record longer than a whole poll window: drop it (its tail then fails to parse and is skipped) rather than stall
  if (!lines.length && n === max) pos = n;
  return { lines, offset: start + pos };
}

/** Tail files [[key, path]] from cursor through parse(text, key) -> events[]; -> Promise<{ events (each with its `at`), cursor }>. */
export async function feedFiles(files, cursor, parse, env = {}) {
  const cur = { ...(cursor || {}) }, events = [];
  for (const [key, file] of files) {
    if (!file) continue;
    const r = await readLines(file, cur[key], env);
    if (!r) continue;
    for (const l of r.lines) {
      cur[key] = l.end;
      let evs = [];
      try { evs = parse(l.text, key) || []; } catch { evs = []; }   // unknown / broken records are skipped, never an error
      const at = { ...cur };
      for (const e of evs) events.push({ ts: null, ...e, at });
    }
    cur[key] = r.offset;
  }
  return { events, cursor: cur };
}

/** One line of at most n characters (the first non-empty line of s). */
export function oneLine(s, n = 160) {
  const t = String(s ?? '').split(/\r?\n/).map(x => x.trim()).find(Boolean) || '';
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}
const ARG_KEYS = ['file_path', 'Path', 'AbsolutePath', 'TargetFile', 'command', 'CommandLine', 'cmd', 'pattern', 'path', 'url', 'query', 'skill', 'toolSummary', 'description', 'prompt'];
/** A tool call's first argument as a short summary (80 chars): a known key, else the first string, else "key value". */
export function argSummary(input) {
  if (typeof input === 'string') return oneLine(input, 80);
  if (!input || typeof input !== 'object') return '';
  for (const k of ARG_KEYS) if (typeof input[k] === 'string' && input[k].trim()) return oneLine(input[k], 80);
  const e = Object.entries(input).find(([, v]) => typeof v === 'string' && v.trim()) || Object.entries(input)[0];
  return e ? oneLine(typeof e[1] === 'string' ? e[1] : `${e[0]} ${JSON.stringify(e[1])}`, 80) : '';
}

// RM-36: the activity view (dash/activity.mjs) reads a tool call's own fields and its result, not only the one-line summary; both
// ride the event cut to a size the SSE stream carries for a whole run (a Read result is the file: only its head + tail + error lines)
export const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const INPUT_MAX = 3000;
/** A tool call's input for the feed: its string (cut), number and boolean fields; a todo list as { content, status, activeForm }. */
export function slimInput(input) {
  if (!input || typeof input !== 'object') return {};
  const o = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'string') { o[k] = cut(v, INPUT_MAX); if (k === 'content' || k === 'Content' || k === 'CodeContent') o.content_lines = v.split('\n').length; }
    else if (typeof v === 'number' || typeof v === 'boolean') o[k] = v;
    else if (k === 'todos' && Array.isArray(v)) o.todos = v.filter(t => t && typeof t === 'object').slice(0, 50).map(t => ({ content: cut(String(t.content ?? ''), 300), status: String(t.status ?? ''), activeForm: cut(String(t.activeForm ?? ''), 300) }));
  }
  return o;
}
const NOTABLE = /\bnot ok\b|\bfail(?:ed|ing|ure)?\b|\berror\b|✖|^FAILED |^(?:NEW|LEAK|HANG) RED:/i;
/** A tool result's text for the feed: whole up to 4000 chars, else its head, its failure / error lines (30 at most) and its tail. */
export function clip(text) {
  const t = String(text ?? '');
  if (t.length <= 4000) return t;
  const head = t.slice(0, 1200), tail = t.slice(-2400), mid = t.slice(1200, -2400).split('\n').filter(l => NOTABLE.test(l)).slice(0, 30).map(l => cut(l, 300));
  return [head, '…', ...mid, ...(mid.length ? ['…'] : []), tail].join('\n');
}

/** A plain-text log line -> a text event; blank lines -> nothing. */
export function logLine(text) {
  const t = String(text).trim();
  if (!t) return [];
  return [{ kind: 'text', summary: oneLine(t) }];
}
/** The plain-log feed (a cli executor, fake, a run without a structured transcript): the run's log, optional extra files. */
export const logFeed = (files, cursor, env) => feedFiles(files, cursor, logLine, env);

/** env.memo-cached file lookup (a hit is kept; a miss is retried after retryMs, so a directory walk never runs every poll); find may be async */
export async function located(env, key, find, retryMs = 30000) {
  const m = env?.memo, now = Date.now();
  const c = m?.get(key);
  if (c?.file) return c.file;
  if (c && now - c.miss < retryMs) return null;
  const file = await find();
  m?.set(key, file ? { file } : { miss: now });
  return file;
}
