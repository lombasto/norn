// META-CONTROLLER C3 (SPEC sec. 3 + 8): the chat ACTS - through Norn verbs, by tier. Shared by the MCP `chat` profile (mcp.mjs,
// the process the chat CLI starts) and the dashboard (chat.mjs + server.mjs, the one writer of the thread file):
// - tiers: 0 read / 1 act, recorded (what a check-in may do unattended) / 2 your tap (approval card, 30 min, then deny + ping) /
//   3 off (raw shell, file edits - the Settings switch chat_raw_shell, C5: off / ask = a card / on). tierOf (Norn tools), promptTier (the CLI's own tools).
// - norn_cli: an allow-listed `meta` subcommand as an argument list, never a shell; role, project and via are injected, never given.
//   lane-collide S2a: `collide` too - its remedy's tier is the case's cell (check-in's: tier 1 as controller; higher: the owner's tap).
// - the verbatim guard: a directive / an owner answer is recorded only in words the owner wrote in this thread.
// - the outbox: the MCP server drops thread events (approval, verdict, done, show) as files; the dashboard's chat drains them into
//   the thread, so the thread keeps ONE writer. Approvals: <state>/chat/approvals/<AP-id>.json + .verdict.json (first writer wins).
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadState } from './records.mjs';
import { realPath, fwd } from './config.mjs';
import { casesOf } from './intents.mjs';
import { applyNeed, COL_ID_RE } from './collide.mjs';   // COL_ID_RE: the CLI's case id rule, so a chat act takes COL-<home>-n too
import { META_BIN } from './rustbin.mjs';   // the Norn CLI file: the chat's read hook starts it (chatReadSettings)
import { imagePaths, notDrawnLines } from './pictext.mjs';   // pictures-view S5: the pictures a question's or a reply's text names (picsNotDrawn), its lines (picsSaid)

export const APPROVAL_MS = 30 * 60000;   // SPEC sec. 3 tier 2: waits 30 min, then denies and pings you
export const chatDir = state => path.join(state, 'chat');
export const threadFile = state => path.join(chatDir(state), 'thread.jsonl');
export const outboxDir = state => path.join(chatDir(state), 'outbox');
export const approvalsDir = state => path.join(chatDir(state), 'approvals');
export class ActError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

// ---------- controller-window S0 (PLAN sec. 4 "Never reachable from a chat"): keys and tokens, and the chat's own reach ----------
// A secret place, by its real path (links resolved): a `local` folder (Norn's budget, devices, keys), an ssh folder or private key,
// a harness's credential file (claude .credentials.json, codex auth.json), a .env file. The dashboard token lives in memory only.
// chat-read-guard S2 (DEC-b-717): the token files of git, netrc, npm, PyPI, the GitHub CLI and AWS, key files, a repository's config. A name
// is compared without case (Windows and macOS open .ENV as .env); the folder name local stays exact (a LOCAL folder is no Norn local/)
const NAMES = { '.ssh': 'an ssh folder', '.credentials.json': "a harness's credential file", '.git-credentials': 'a git credential store', '.netrc': 'a netrc login file',
  _netrc: 'a netrc login file', '.npmrc': 'an npm config (registry tokens)', '.pypirc': 'a PyPI config (upload tokens)' };
// a name that is a secret below one folder only (auth.json is a common name; codex keeps its login in it)
const BELOW = { '.codex/auth.json': "a harness's credential file", 'gh/hosts.yml': "the GitHub CLI's login file", '.aws/credentials': 'an AWS credential file',
  '.git/config': "a git repository's config (a remote URL can hold a token)" };
function secretName(name, parent) {
  if (name === 'local') return 'a local/ folder (keys, tokens, the machine budget)';
  const n = name.toLowerCase(), w = NAMES[n] ?? BELOW[`${String(parent ?? '').toLowerCase()}/${n}`];
  if (w) return w;
  if (/^\.env(\..+)?$/.test(n)) return 'a .env file';
  if (/^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/.test(n)) return 'an ssh private key';
  if (/\.(pem|key)$/.test(n)) return 'a key file (.pem / .key)';
  return null;
}
// Windows: x:stream names a stream of the file x (.env:Zone.Identifier is a part of .env) - a place is judged by the file's own name
const fileOf = name => (process.platform === 'win32' ? name.split(':')[0] : name);
/** why the real path p is (or lies inside) a secret place, else null */
export function secretOf(p) {
  const r = path.resolve(p), root = path.parse(r).root, parts = r.slice(root.length).split(path.sep).filter(Boolean).map(fileOf);
  for (let i = 0; i < parts.length; i++) { const w = secretName(parts[i], parts[i - 1]); if (w) return { why: w, at: path.join(root, ...parts.slice(0, i + 1)) }; }
  return null;
}
// the refusal's words, for every route (the CLI's read tools, norn_show, norn_git, norn_read, norn_search)
export const secretWords = s => `${fwd(s.at)}: ${s.why} - keys and tokens are never reachable from a chat`;
export const WALK_MAX = 300000;   // a search root with more entries than this is not vetted: the chat narrows its path
// a Grep / Glob over a folder reads the whole tree below it: the first secret place inside (links followed, each real folder once)
function secretBelow(root) {
  const seen = new Set(), stack = [root]; let n = 0;
  while (stack.length) {
    const dir = stack.pop();
    if (seen.has(dir)) continue; seen.add(dir);
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }   // unlistable (no access, gone): the search cannot read it either
    for (const e of ents) {
      if (++n > WALK_MAX) return { why: `more than ${WALK_MAX} entries to vet - narrow the path`, at: root };
      let p = path.join(dir, e.name), w = secretName(e.name, path.basename(dir));
      if (w) return { why: w, at: p };
      if (e.isSymbolicLink()) { try { p = fs.realpathSync.native(p); } catch { continue; } const s = secretOf(p); if (s) return s; try { if (fs.statSync(p).isDirectory()) stack.push(p); } catch { /* a dead link */ } }
      else if (e.isDirectory()) stack.push(p);
    }
  }
  return null;
}
const GLOBBY = /[*?[\]{}]/;
// the real file or folder a read call reaches (a Glob: its folder and the pattern's literal head) -> { real } | { why } (a refusal) | {} (no path)
function readTarget(name, input, cwd) {
  const at = p => path.resolve(cwd, String(p));
  let target;
  if (name === 'Read' || name === 'NotebookRead') target = input.file_path ?? input.notebook_path;
  else if (name === 'Glob') {
    const segs = String(input.pattern ?? '').split(/[\\/]/), lit = [];
    while (segs.length > 1 && !GLOBBY.test(segs[0])) lit.push(segs.shift());   // the pattern's literal head is part of the folder searched
    if (segs.includes('..')) return { why: `${name}: a pattern that climbs out of its folder (..) after a wildcard is refused in the chat` };
    target = path.resolve(at(input.path ?? cwd), ...(path.isAbsolute(String(input.pattern ?? '')) ? [lit.join('/') || '/'] : lit));
  } else target = input.path ?? cwd;
  return target === undefined || target === null || target === '' ? {} : { real: realPath(at(target)) };   // a Read with no path reads nothing (the CLI refuses it)
}
/** the CLI's read tools (Read, Grep, Glob, LS, NotebookRead): why this call would reach a secret place, else null. cwd: the chat's own */
export function readRefusal(name, input = {}, cwd = process.cwd()) {
  const says = s => `${name} would reach ${secretWords(s)}`, tree = name !== 'Read' && name !== 'NotebookRead', { real, why } = readTarget(name, input, cwd);
  if (why || !real) return why ?? null;
  const s = secretOf(real);
  if (s) return says(s);
  let dir = false; try { dir = fs.statSync(real).isDirectory(); } catch { /* not there: nothing below it */ }
  const b = tree && dir ? secretBelow(real) : null;
  return b ? says(b) : null;
}
// the Settings rows that widen the chat's own reach: never the chat's to change, not even behind a card (the owner sets them)
export const CHAT_REACH = ['chat_raw_shell', 'policy.pr.auto_merge'];
/** why a Norn tool call is refused outright in the chat (beyond its tier), else null */
export function reachRefusal(tool, a = {}) {
  return tool === 'norn_settings' && a.set && CHAT_REACH.includes(a.set.key) ? `norn_settings: ${a.set.key} is not the chat's to change (it widens the chat's own reach) - the owner sets it in Settings` : null;
}

// ---------- tiers ----------
const READ =new Set(['norn_boot', 'norn_status', 'norn_inbox', 'norn_records', 'norn_show', 'norn_approve', 'norn_git', 'norn_read', 'norn_search']);
// norn_order (controller-window H3): a picture / bench pair order queues a paid runner run, as norn_run does; its attach records a reply
const ACT = new Set(['norn_answer', 'norn_directive', 'norn_question_add', 'norn_decision_add', 'norn_record_event', 'norn_run', 'norn_stop', 'norn_tick', 'norn_order']);
/** The tier of a Norn tool call (norn_cli by its subcommand; a refused subcommand throws). Unknown = 3 (off). */
export function tierOf(tool, a = {}, o = {}) {
  if (READ.has(tool)) return 0;   // norn_approve is the tap itself: it decides nothing, the owner does
  if (tool === 'norn_run_show') return a.ask !== undefined ? 1 : 0;   // an ask is a paid run, as a check-in may start
  if (tool === 'norn_settings') return reachRefusal(tool, a) ? 3 : a.set && !a.dry_run ? 2 : 0;
  if (tool === 'norn_pause') return a.half ? 0 : 2;   // RM-37: pause half's pick only reads
  if (tool === 'norn_remind') return a.at !== undefined || a.in !== undefined || a.cancel !== undefined ? 1 : 0;   // H4: no arguments = the list
  if (tool === 'norn_cli') return cliPlan(a.args, o).tier;
  return ACT.has(tool) ? 1 : 3;
}
// the CLI's own tools, as its permission prompt (--permission-prompt-tool -> norn_approve) and its hooks name them; FILE_RO is also the
// matcher of the chat's read hook (harness/claude.mjs chatCommand -> norn read-guard): the one list of the read tools
export const FILE_RO = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead']);
// chat-read-guard S1: the CLI asks no leave for a read inside its working folders (the chat folder, the project root), so norn_approve
// never sees it. The chat's PreToolUse hook runs the same rule on every call of the read tools (norn read-guard -> readRefusal), in the
// exec form of rustbin hookEntry (this node + norn.mjs, no shell). Not norn-hook: its fast path cannot judge a read, and a chat makes few
// calls. onFailure block: a hook that cannot run refuses the read. chat.mjs gives it to the adapter's chatCommand (o.readGuard)
export const chatReadSettings = () => ({ hooks: { PreToolUse: [{ matcher: [...FILE_RO].join('|'),
  hooks: [{ type: 'command', command: fwd(process.execPath), args: [fwd(META_BIN), 'read-guard'], timeout: 30, onFailure: 'block' }] }] } });
export const RAW = new Set(['Bash', 'PowerShell', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Agent', 'Task', 'BashOutput', 'KillShell', 'KillBash']);
// any-controller S7 (F6): the web tools - each asks the owner's tap through norn_approve (promptTier: anything else is tier 2)
export const WEB = new Set(['WebFetch', 'WebSearch']);
/** the built-in tools the chat CLI may offer (claude's --tools: an allow list - a tool a newer CLI adds is never offered unnamed): the read
 *  tools, the web tools, and with raw shell ask or on the shell and edit tools (they reach norn_approve, which asks or allows) */
export const chatTools = (rawShell = 'off') => [...FILE_RO, ...WEB, ...(rawShell === 'ask' || rawShell === 'on' ? RAW : [])];
/** -> { tier, decide: allow | deny | ask, why? }. Norn's own tools are allowed here: the Norn server gates their tier itself.
 *  input: the tool's input - a read tool is judged by the real path it reaches (S0); cwd: the chat's own working folder; roots: showRoots -
 *  chat-read-guard S2 (DEC-b-717 option c): a read outside the Norn tool roots is the owner's tap (a secret place stays refused, no card) */
export function promptTier(name, rawShell = 'off', input = {}, cwd = process.cwd(), roots = []) {
  const n = String(name ?? '');
  if (/^mcp__norn__/.test(n)) return { tier: 1, decide: 'allow' };
  if (FILE_RO.has(n)) {
    const why = readRefusal(n, input, cwd), { real } = why ? {} : readTarget(n, input, cwd);
    return why ? { tier: 3, decide: 'deny', why } : real && !insideRoots(roots, real, true) ? { tier: 2, decide: 'ask', why: `${n} reads ${fwd(real)}, outside the roots the chat may read (${ROOTS_SAY}) - your tap` } : { tier: 0, decide: 'allow' };
  }
  // C5 (SPEC sec. 3 tier 3): the Settings switch - off (default) / ask each time (a card) / on
  if (RAW.has(n)) return rawShell === 'on' ? { tier: 1, decide: 'allow' } : rawShell === 'ask' ? { tier: 2, decide: 'ask' } : { tier: 3, decide: 'deny' };
  return { tier: 2, decide: 'ask' };   // anything else (web, another tool): your tap
}

// ---------- norn_cli: the allow-list ----------
// never given by the model: who acts (role), where (project / state / locks / machine / budget), how it is stamped, or a blocking wait
const INJECTED = ['--as', '--state', '--project', '--locks', '--machine', '--budget', '--via', '--wait', '--root', '--meta'];
const flagOf = (args, f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const has = (args, f) => args.includes(f);
const REC_READ = ['list', 'show', 'views'];
const REC_ACT = ['add question', 'add decision', 'add lane', 'apply', 'supersede', 'withdraw', 'overrule', 'done', 'revoke', 'park', 'unpark', 'archive', 'unarchive'];
const DLV_ACT = ['park', 'unpark', 'supersede', 'ask', 'resolve', 'refuse'];   // tier 1; accept is tier 2 (cliPlan)
// META-CONTROLLER C4 (SPEC sec. 2): a controller's act on a lane holds it this long (a Settings row in C5)
export const HOLD_MIN = 30;   // the default; Settings chat_hold_min (C5) is read by the MCP server on every act
export const CHAT_MAIL_ACK = 'mail ack';
const MAIL_ACT = ['mail send', CHAT_MAIL_ACK];
export const CLI_ALLOWED = ['usage', 'guard', 'guard sources', 'size', 'calib', 'instructions suggest', 'instructions confirm', 'instructions apply', 'lane new', 'lane claim', 'lane release', 'mergeq', 'deploy', 'deliverables', 'chat carry', ...MAIL_ACT, 'notify', 'run --queue', 'requeue', 'collide', ...[...REC_READ, ...REC_ACT].map(s => `rec ${s}`)];
/**
 * args: the `meta` argument list (no shell) -> { sub, tier, argv (as run: + the injected role where the verb takes no env role),
 * verbatim? (owner words this call records) }; a subcommand not on the list, or an injected flag, throws ActError.
 * o: { state, policy (policy.collide) } - a collide remedy's tier is the cell of its case (SPEC 4A.3).
 */
export function cliPlan(args, o = {}) {
  if (!Array.isArray(args) || !args.length || args.some(a => typeof a !== 'string')) throw new ActError('norn_cli needs args: the norn subcommand as an argument list of strings');
  for (const a of args) if (INJECTED.some(f => a === f || a.startsWith(f + '='))) throw new ActError(`norn_cli: ${a.split('=')[0]} is set by Norn (role controller, this project, via chat), never by the caller`);
  const [c, s, ...rest] = args, refuse = sub => new ActError(`norn_cli: \`norn ${sub}\` is not on the chat's list (${CLI_ALLOWED.join(', ')})`);
  if (c === 'chat' && s === 'carry') return { sub: 'chat carry', tier: 2, argv: args };
  if (c === 'lane') {
    if (s === 'claim' || s === 'release') return { sub: `lane ${s}`, tier: 1, argv: [...args, '--as', 'controller'] };   // C4: the chat's own hold
    if (s !== 'new') throw refuse(`lane ${s ?? ''}`.trim());
    const task = flagOf(args, '--task');
    return { sub: 'lane new', tier: 1, argv: [...args, '--as', 'controller'], ...(task !== undefined ? { verbatim: task } : {}) };   // lane takes no env role
  }
  // META-STANDING-CONTEXT R1: suggest reads, confirm records ("still true"), apply edits an instruction file - the owner's tap
  if (c === 'instructions') {
    const t = { suggest: 0, confirm: 1, apply: 2 }[s];
    if (t === undefined) throw refuse(`instructions ${s ?? ''}`.trim());
    return { sub: `instructions ${s}`, tier: t, argv: args };
  }
  if (c === 'mergeq') return { sub: 'mergeq', tier: has(args, '--run') || has(args, '--batching') ? 2 : has(args, '--update') ? 1 : 0, argv: args };
  // controller-window H2: the deploy step's records are a reading; --run deploys main's tip - the owner's tap. --exec is Norn's own (the started deploy)
  if (c === 'deploy') {
    if (has(args, '--exec') || (s && !s.startsWith('-') && s !== 'status')) throw refuse(`deploy ${has(args, '--exec') ? '--exec' : s}`);
    return has(args, '--run') ? { sub: 'deploy --run', tier: 2, argv: args } : { sub: 'deploy', tier: 0, argv: args };
  }
  if (c === 'deliverables') {
    const sub = s && !s.startsWith('-') ? s : null;
    if (sub && sub !== 'backfill' && sub !== 'accept' && !DLV_ACT.includes(sub)) throw refuse(`deliverables ${sub}`);
    // hand-landing H1b: accept puts code on main - the owner's tap, and the card names the tip reviewed (critique P2: a newer DONE refuses it)
    if (sub === 'accept') { if (!/^[0-9a-f]{7,40}$/.test(flagOf(args, '--tip') ?? '')) throw new ActError('norn_cli: norn deliverables accept needs --tip <sha>: the tip you reviewed'); return { sub: 'deliverables accept', tier: 2, argv: args }; }
    return { sub: 'deliverables', tier: !sub || (sub === 'backfill' && !has(args, '--apply')) ? 0 : 1, argv: args };
  }
  // controller-window H5: the readings (where the tokens went, the usage guard, a stage's size); guard watch / rule write, so they stay off
  if (c === 'usage' || c === 'size') return { sub: c, tier: 0, argv: args };
  if (c === 'guard') { if (s && !s.startsWith('-') && s !== 'sources') throw refuse(`guard ${s}`); return { sub: s === 'sources' ? 'guard sources' : 'guard', tier: 0, argv: args }; }
  // controller-window H4: a usage reading (--pct, a model's with --model) is a recorded act in the OWNER's numbers - mcp.mjs checks the %
  // and the family against the owner's thread words (said); `calib` alone is the burn-read reset (Claude Code's live reading becomes the
  // week's anchor): the owner's tap. --at is not the chat's: a reading is recorded when the owner gives it. machine: the budget is the
  // machine's, so no project flag is added
  if (c === 'calib') {
    if (!s) return { sub: 'calib (the burn-read reset)', tier: 2, argv: args, machine: true };
    const pairs = args.slice(1), keys = pairs.filter((_, i) => i % 2 === 0), pct = flagOf(args, '--pct'), model = flagOf(args, '--model');
    if (pct === undefined || pairs.length % 2 || keys.some(k => k !== '--pct' && k !== '--model') || new Set(keys).size !== keys.length)
      throw new ActError("norn_cli: from the chat, norn calib is --pct N [--model F] in the owner's numbers (a usage reading), or calib alone (the burn-read reset, a card)");
    return { sub: 'calib', tier: 1, argv: args, machine: true, said: { numbers: [pct], words: model !== undefined ? [model] : [] } };
  }
  if (c === 'mail') {
    const sub = `mail ${s ?? ''}`;
    if (!MAIL_ACT.includes(sub)) throw refuse(sub.trim());
    if (sub === CHAT_MAIL_ACK && rest.length !== 1) throw new ActError(`norn_cli: ${sub} takes one MAIL id from your controller mailbox`);
    return { sub, tier: 1, argv: args };
  }
  if (c === 'notify') return { sub: 'notify', tier: 1, argv: args };
  if (c === 'run') { if (!has(args, '--queue')) throw refuse('run (without --queue: use norn_run)'); return { sub: 'run --queue', tier: 1, argv: args }; }
  if (c === 'requeue') return { sub: 'requeue', tier: 1, argv: args };
  // lane-collide S2a (SPEC 4A.4 MCP): a remedy in the check-in's cell is a recorded act; a higher cell is the owner's tap, so it runs as the owner
  if (c === 'collide') {
    if (['plan', 'list', 'show'].includes(s)) return { sub: `collide ${s}`, tier: 0, argv: args };
    if (s === 'undo' || s === 'ask') return { sub: `collide ${s}`, tier: 1, argv: [...args, '--as', 'controller'] };
    if (!['wait', 'narrow', 'part', 'allow'].includes(s)) throw refuse(`collide ${s ?? ''}`.trim());
    const col = COL_ID_RE.test(rest[0] ?? '') ?(o.state ? casesOf(o.state)[rest[0]] : null) : null;
    if (!col && s !== 'allow') throw new ActError(`norn_cli: norn collide ${s} needs an open case (COL-n)${rest[0] ? `: ${rest[0]} not found` : ''}`);
    const own = col && applyNeed(s, col.data?.kind, col.data?.grade, o.policy) === 'checkin';
    return { sub: `collide ${s}`, tier: own ? 1 : 2, argv: [...args, '--as', own ? 'controller' : 'owner'] };
  }
  if (c === 'rec') {
    const sub = s === 'add' ? `add ${rest[0] ?? ''}`.trim() : s;
    if (sub === 'answer' || sub === 'add directive') throw new ActError(`norn_cli: \`norn rec ${sub}\` records owner words - use ${sub === 'answer' ? 'norn_answer' : 'norn_directive'} (the verbatim guard)`);
    if (REC_READ.includes(sub)) return { sub: `rec ${sub}`, tier: 0, argv: args };
    if (REC_ACT.includes(sub)) return { sub: `rec ${sub}`, tier: 1, argv: args };
    throw refuse(`rec ${sub ?? ''}`.trim());
  }
  throw refuse(c);
}

// ---------- controller-window H5: norn_git, read verbs only (PLAN sec. 4: the hand session's 500 git reads) ----------
export const GIT_VERBS = ['log', 'show', 'diff', 'status', 'branch --list', 'rev-parse', 'ls-files'];
// options that write a file or read one outside the repository; git takes any unique prefix of a long option, so --out is --output
const GIT_NOPE = ['output', 'no-index', 'ext-diff', 'textconv', 'orderfile'];
// branch changes refs with nearly every flag: only the listing ones pass (with --list, a bare word is a pattern, not a new branch)
const BRANCH_LIST = new Set(['--list', '-l', '-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format', '--column', '--no-column', '--color', '--no-color', '-i', '--ignore-case', '--omit-empty', '--abbrev', '--no-abbrev']);
/** args: the git argument list (no shell) -> { verb, args }; anything but a read verb, or a writing option, throws ActError with the list */
export function gitPlan(args) {
  if (!Array.isArray(args) || !args.length || args.some(a => typeof a !== 'string')) throw new ActError('norn_git needs args: the git command as an argument list of strings');
  const [v, ...rest] = args, refuse = why => new ActError(`norn_git: ${why} - the chat reads git only: ${GIT_VERBS.join(', ')}`);
  if (!GIT_VERBS.some(g => g.split(' ')[0] === v)) throw refuse(`\`git ${v}\` is not a read verb`);
  if (v === 'branch' && !(rest.includes('--list') || rest.includes('-l'))) throw refuse('git branch without --list makes a branch');
  for (const a of rest) {
    const long = /^--([^=]+)/.exec(a)?.[1];
    if (long && GIT_NOPE.some(n => n.startsWith(long))) throw refuse(`${a.split('=')[0]} writes or reads outside the repository`);
    if (/^-O/.test(a)) throw refuse(`${a} reads a file outside the repository`);
    if (v === 'branch' && a.startsWith('-') && !BRANCH_LIST.has(a.split('=')[0])) throw refuse(`git branch ${a} changes a branch`);
  }
  return { verb: v === 'branch' ? 'branch --list' : v, args };
}

// ---------- the verbatim guard ----------
const norm = s => String(s ?? '').normalize('NFKC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Did the owner write these words in the thread (case and spacing aside, at word boundaries; outer quotes / a final stop ignored)?
 *  controller-window E1: q = the question an answer is recorded on - his words in THAT question's thread, carried by a wake (a qsay
 *  line), count too; for any other question or a directive (no q) they do not. Nothing else a wake carries (an event line) is his. */
export function ownerSaid(lines, text, q = null) {
  const t = norm(text).replace(/^["'`]+|["'`]+$/g, '').replace(/[.!?;:,]+$/, '').trim();
  if (!t) return false;
  const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])${reEsc(t)}(?=$|[^\\p{L}\\p{N}])`, 'u');
  return lines.some(l => (l.kind === 'owner' || (q && l.kind === 'qsay' && l.q === q)) && re.test(norm(l.text)));
}

/** controller-window H4: did the owner write the number n in the thread (42 is 42.0; 4 is not in 42)? A usage reading is recorded in the owner's numbers only */
export function ownerNumber(lines, n) {
  const v = Number(n);
  return /^\d+(\.\d+)?$/.test(String(n)) && lines.some(l => l.kind === 'owner' && (String(l.text ?? '').match(/\d+(?:[.,]\d+)?/g) ?? []).some(x => Number(x.replace(',', '.')) === v));
}

// ---------- what may be shown (norn_show, GET /api/file): the project root, its state, the briefs dir, run + lane worktrees and NOTES folders
const realOf = f => { try { return fs.realpathSync.native(path.resolve(f)); } catch { return null; } };
const ROOTS_SAY = 'the project root, its state, the briefs dir, run / lane worktrees and NOTES folders';
// show-roots R1: showDirs names each candidate folder once (path.resolve, no file call): thousands of runs share a few worktrees, so
// doubles go BEFORE the realpath (one per distinct folder, not ~7,000); the dashboard resolves its list async (routes/controller.mjs rootsOf)
export function showDirs(items, state, project) {
  const runs = items.filter(i => i.kind === 'run'), lanes = items.filter(i => i.kind === 'lane'), notesDir = i => i.data?.notes && path.dirname(String(i.data.notes));
  return [...new Set([project?.root, state, project?.briefs_dir, ...[...runs, ...lanes].flatMap(i => [i.data?.worktree, notesDir(i)]), ...lanes.map(l => l.data?.brief_dir)]
    .filter(Boolean).map(f => path.resolve(String(f))))];
}
/** the real folders of showDirs (a missing one is no root; two spellings of one folder on disk are one) */
export const showRoots = (state, project) => [...new Set(showDirs(Object.values(loadState(state).items), state, project).map(realOf).filter(Boolean))];
/** the real path of f when it lies inside one of the roots (no .. / link escapes), else null. self: a root itself counts (a repository is a folder) */
export function insideRoots(roots, f, self = false) {
  const real = realPath(f);   // a missing file too: its real folder + name, so it is judged (404) beside its roots, not refused by spelling
  return roots.some(r => { const rel = path.relative(r, real); return (self || rel !== '') && !rel.startsWith('..') && !path.isAbsolute(rel); }) ? real : null;
}
/** any-controller S7: the one path check of every Norn tool that takes a path from the model (norn_show, norn_git, norn_read, norn_search).
 *  In order: an absolute local path, refused before any file call when relative, drive-relative (C:x) or with two leading slashes (a UNC or
 *  device spelling: Windows would ask that server and offer it the sign-in); inside the roots; no secret place. -> the real path, which the
 *  caller opens (never the spelling given: another case, an 8.3 name, x::$DATA are judged and opened as the name on disk). what: the argument */
export function rootedPath(roots, p, self = false, what = 'path') {
  if (typeof p !== 'string' || !path.isAbsolute(p) || /^[\\/]{2}/.test(p)) throw new ActError(`${what} must be an absolute local path`);
  const real = insideRoots(roots, p, self);
  if (!real) throw new ActError(`${fwd(p)} is outside the roots the chat may read (${ROOTS_SAY})`);
  const sec = secretOf(real); if (sec) throw new ActError(secretWords(sec));
  return real;
}
// pictures-view S5: the doors' judge of a picture a text names, sync and in the order of the dashboard's (routes/controller.mjs pathOk +
// picOk, tests/pictext.test.mjs (f) holds the two together) -> null when the page will draw it, else the PIC_WHY key
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
export function picWhy(roots, raw, { stat = fs.statSync } = {}) {
  if (typeof raw !== 'string' || !path.isAbsolute(raw) || /^[\\/]{2}/.test(raw)) return 'absolute';
  const real = realOf(raw), f = real ?? realPath(raw), rels = roots.map(r => path.relative(r, f)).filter(rel => rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel));
  if (!rels.length) return 'outside';
  if (secretOf(f) || rels.some(rel => rel.split(path.sep).includes('.git'))) return 'secret';
  if (!IMAGE_EXT.test(f)) return 'image';
  let st = null; try { st = real ? stat(real, { throwIfNoEntry: false }) : null; } catch { /* held or denied: the dashboard's stat().catch(() => null) */ }
  return !st?.isFile() ? 'missing' : st.size > 32 * 1024 * 1024 ? 'large' : null;
}
/** the pictures the texts name that the page will not draw -> [{ name, why }] (the file's name only); roots(): called only when one names a picture */
export function picsNotDrawn(texts, roots) {
  const paths = [...new Set(texts.flatMap(t => imagePaths(t)))];
  if (!paths.length) return [];
  const r = roots();
  return paths.flatMap(p => { const why = picWhy(r, p); return why ? [{ name: p.split('/').pop(), why }] : []; });
}
/** S5r2: the doors' one call after the write -> { out, lines }; never throws (the record is written: a throw would read as a failed write and be
 *  sent again), a check that did not run says so in its one line */
export function picsSaid(texts, roots) {
  try { const out = picsNotDrawn(texts, roots); return { out, lines: notDrawnLines(out) }; } catch (e) { return { out: [], lines: [`pictures not checked: ${e.message}`] }; }
}

// ---------- any-controller S7: norn_read and norn_search - a chat whose own tools are off reads through Norn (profile chat, tier 0) ----------
export const READ_LINES = 400, READ_LINES_MAX = 2000, LINE_CHARS = 2000, READ_CHARS = 40000, READ_BYTES = 8 * 1048576;
export const SEARCH_HITS = 100, SEARCH_HITS_MAX = 500, HIT_CHARS = 300, SEARCH_CHARS = 40000, SEARCH_FILE_BYTES = 1048576, SEARCH_MS = 5000, SEARCH_ENTRIES = 50000;
const binary = b => b.subarray(0, 65536).includes(0);   // a NUL byte in the first 64 KiB
const textLines = b => { const l = b.toString('utf8').split(/\r?\n/); if (l.at(-1) === '') l.pop(); return l; };
const pl = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** norn_read: the window of a text file (real: rootedPath's) from line from, numbered; each line and the whole answer bounded -> { text, data } */
export function readWindow(real, from = 1, lines = READ_LINES) {
  let st; try { st = fs.statSync(real); } catch { throw new ActError(`${fwd(real)} does not exist`, 404); }
  if (!st.isFile()) throw new ActError(`${fwd(real)} is not a regular file`);
  if (st.size > READ_BYTES) throw new ActError(`${fwd(real)} has ${st.size} bytes, over the ${READ_BYTES / 1048576} MiB cap of norn_read: find its lines with norn_search`);
  const b = fs.readFileSync(real);
  if (binary(b)) throw new ActError(`${fwd(real)} is a binary file (a NUL byte in its first 64 KiB): norn_read reads text`);
  const all = textLines(b), out = [], end = Math.min(all.length, from - 1 + lines);
  if (from > Math.max(all.length, 1)) throw new ActError(`${fwd(real)} has ${pl(all.length, 'line')}: from ${from} is past its end`);
  let i = from - 1, n = 0;
  for (; i < end; i++) {
    const l = all[i], row = `${i + 1}\t${l.length > LINE_CHARS ? `${l.slice(0, LINE_CHARS)} [clipped: ${l.length} characters]` : l}`;
    if (n + row.length + 1 > READ_CHARS) break;
    out.push(row); n += row.length + 1;
  }
  const tail = i < all.length ? `${i < end ? `, cut at ${READ_CHARS} characters` : ''}: ask from ${i + 1} for more` : ': the end';
  return { text: `${out.join('\n')}\n[lines ${from}-${i} of ${all.length}${tail}]`, data: { path: fwd(real), from, to: i, total: all.length } };
}
const SKIP_DIRS = new Set(['.git', 'node_modules']);
// one file of norn_search's walk: its lines that contain want (plain text), each a hit; a file over the cap or a binary one is counted, not
// read. -> false once hit says the hits are full (the walk ends)
function lineHits(abs, r, want, ignoreCase, passed, hit) {
  let b;
  try { if (fs.statSync(abs).size > SEARCH_FILE_BYTES) { passed.big++; return true; } b = fs.readFileSync(abs); } catch { return true; }   // gone or locked since the folder listed it: no line from it, the walk goes on
  if (binary(b)) { passed.binary++; return true; }
  const ls = textLines(b);
  for (let i = 0; i < ls.length; i++) if ((ignoreCase ? ls[i].toLowerCase() : ls[i]).includes(want) && !hit(r, `${r}:${i + 1}: ${ls[i].length > HIT_CHARS ? `${ls[i].slice(0, HIT_CHARS)} [clipped]` : ls[i]}`)) return false;
  return true;
}
/** norn_search's walk below dir (rootedPath's real folder), entry by entry (opendir: a folder of a million names is cut at the cap, not
 *  listed whole), every step short; the deadline and the entry cap between steps. re: a checked glob through dlvgit globToRe (or null) - it
 *  filters the relative paths met, it never steers the walk. text: plain text, never a regular expression. A secret place or a link is
 *  passed over and counted: never listed, opened, walked or followed. -> { hits (by path, then line), passed, cut (null | its words) } */
export function searchTree(dir, { re = null, text = null, ignoreCase = false, max = SEARCH_HITS, ms = SEARCH_MS, entries = SEARCH_ENTRIES } = {}) {
  const end = Date.now() + ms, hits = [], passed = { secret: 0, links: 0, big: 0, binary: 0 }, stack = [''], want = ignoreCase ? text?.toLowerCase() : text;
  let n = 0, cut = null;
  const hit = (r, h) => { if (hits.length < max) return hits.push({ r, h }); cut = `cut at ${max} hits - narrow the folder, the glob or the text, or raise max (at most ${SEARCH_HITS_MAX})`; return 0; };
  walk: while (stack.length) {
    const rel = stack.pop(); let d;
    try { d = fs.opendirSync(path.join(dir, rel)); } catch { continue; }   // unlistable (no access, gone): nothing to read
    try {
      for (let e; (e = d.readSync());) {
        if (++n > entries) { cut = `cut: more than ${entries} entries - narrow the folder`; break walk; }
        if (Date.now() >= end) { cut = `cut: the search took longer than ${ms / 1000} s - narrow the folder or the glob`; break walk; }
        const r = rel ? `${rel}/${e.name}` : e.name, abs = path.join(dir, r);
        if (secretOf(abs)) { passed.secret++; continue; }
        if (e.isSymbolicLink()) { passed.links++; continue; }
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) stack.push(r); continue; }
        if (!e.isFile() || (re && !re.test(r))) continue;
        if (!(text === null ? hit(r, r) : lineHits(abs, r, want, ignoreCase, passed, hit))) break walk;
      }
    } finally { d.closeSync(); }
  }
  return { hits: hits.sort((a, b) => (a.r < b.r ? -1 : a.r > b.r ? 1 : 0)).map(x => x.h), passed, cut };
}
/** norn_search's answer: the folder once, the hits, one line that counts what was passed over and says why it was cut (all bounded) */
export function searchAnswer(real, r) {
  const head = fwd(real), hits = []; let n = head.length, cut = r.cut;
  for (const h of r.hits) { if (n + h.length + 1 > SEARCH_CHARS) { cut = `cut at ${SEARCH_CHARS} characters - narrow the folder, the glob or the text`; break; } hits.push(h); n += h.length + 1; }
  const p = r.passed, foot = `passed over: ${pl(p.secret, 'secret place')}, ${pl(p.links, 'link')}, ${pl(p.big, 'file over 1 MiB', 'files over 1 MiB')}, ${pl(p.binary, 'binary file')}${cut ? `; ${cut}` : ''}`;
  return { text: [head, ...hits, foot].join('\n'), data: { folder: head, hits, passed: p, cut } };
}

// ---------- the outbox (MCP server -> the dashboard's thread) ----------
let seq = 0;
export function emit(state, ev) {
  const d = outboxDir(state);
  fs.mkdirSync(d, { recursive: true });
  const name = `${String(Date.now()).padStart(14, '0')}-${process.pid}-${String(++seq).padStart(6, '0')}.json`, tmp = path.join(d, name + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(ev));
  fs.renameSync(tmp, path.join(d, name));
}
/** Take every outbox event, oldest first (each file removed once read). dash-speed S8a: on fs.promises - the dashboard's chat drains
 *  every 500 ms while a chat runs, and a sync read + unlink per event blocked every request meanwhile */
export async function drain(state) {
  let names;
  try { names = (await fs.promises.readdir(outboxDir(state))).filter(n => n.endsWith('.json')).sort(); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const out = [];
  for (const n of names) {
    const f = path.join(outboxDir(state), n);
    try { out.push(JSON.parse(await fs.promises.readFile(f, 'utf8'))); } catch { /* torn: dropped below */ }
    try { await fs.promises.unlink(f); } catch { /* another pass took it: its event is that pass's */ }
  }
  return out;
}

// ---------- approvals (tier 2) ----------
const AP = /^AP-[0-9a-f]{8}$/;
const reqFile = (state, id) => path.join(approvalsDir(state), `${id}.json`);
const verdictFile = (state, id) => path.join(approvalsDir(state), `${id}.verdict.json`);
// dash-speed S8a: the reads and the verdict write on fs.promises - the owner's tap runs on the dashboard's thread (the MCP server awaits them too)
const readJson = async f => { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return null; /* no file yet (or torn mid-write): read as not there, the caller asks again */ } };
export const readVerdict = (state, id) => readJson(verdictFile(state, id));
export const readRequest = async (state, id) => (AP.test(String(id)) ? readJson(reqFile(state, id)) : null);
/** first writer wins (the owner's tap vs the timeout): the verdict, or null when one was there already */
export async function writeVerdict(state, id, v) {
  const rec = { id, ts: new Date().toISOString(), ...v };
  try { await fs.promises.writeFile(verdictFile(state, id), JSON.stringify(rec), { flag: 'wx' }); return rec; } catch (e) { if (e.code === 'EEXIST') return null; throw e; }
}
/** The owner's tap: approve | deny an open approval. 404 unknown, 409 decided already (by a tap or the timeout). */
export async function decide(state, id, verdict, by = 'owner') {
  if (!['approve', 'deny'].includes(verdict)) throw new ActError('verdict must be approve | deny');
  if (!(await readRequest(state, id))) throw new ActError(`no approval ${id}`, 404);
  const v = await writeVerdict(state, id, { verdict, by });
  if (!v) { const was = await readVerdict(state, id); throw new ActError(`${id} was decided already: ${was?.verdict ?? '?'}${was?.why ? ` (${was.why})` : ''}`, 409); }
  return v;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
/**
 * Show an approval card and wait for the owner's tap. o: { title, text, command?, tool?, ms (default 30 min), pollMs, notifyFn(n) }
 * -> { id, verdict: approve | deny, why?, by }. No tap in time = deny, a verdict line in the thread, and a ping (notifyFn).
 */
export async function requestApproval(state, o) {
  const ms = o.ms ?? APPROVAL_MS, pollMs = o.pollMs ?? 500, id = 'AP-' + randomUUID().slice(0, 8), t0 = Date.now();
  const req = { id, ts: new Date(t0).toISOString(), title: o.title, text: o.text ?? '', command: o.command ?? null, tool: o.tool ?? null,
    timeout_min: Math.max(1, Math.round(ms / 60000)), expires: new Date(t0 + ms).toISOString() };
  fs.mkdirSync(approvalsDir(state), { recursive: true });
  fs.writeFileSync(reqFile(state, id), JSON.stringify(req));
  emit(state, { kind: 'approval', ...req });
  for (;;) {
    const v = await readVerdict(state, id);
    if (v) return v;
    const left = t0 + ms - Date.now();
    if (left <= 0) {
      const mine = await writeVerdict(state, id, { verdict: 'deny', why: 'timeout', by: 'norn' });
      if (!mine) continue;   // the tap came first
      emit(state, { kind: 'verdict', id, verdict: 'deny', why: 'timeout', by: 'norn' });
      try { await o.notifyFn?.({ id, title: `Norn chat: no tap in ${req.timeout_min} min - denied`, body: `${o.title} (${id}) was denied after ${req.timeout_min} min without your tap. Ask again in the chat if you still want it.` }); } catch { /* the ping is best effort; the deny stands */ }
      return mine;
    }
    await sleep(Math.min(pollMs, left));
  }
}
