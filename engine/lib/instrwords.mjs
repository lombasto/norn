// Who loads an instruction file, in words, from its scan row (instructions.mjs discover): one set for the pages (Docs, Context) and for `norn instructions`,
// which said "every session" of a file the pages gave to the check-ins; and the names of the lint's hints and of the tightening candidates
// (instructions.mjs lint, suggest). Pure, no I/O: the browser loads it.
/** a lint hint's kind in words */
export const HINT_WORDS = { 'missing-path': 'Names a path that does not exist', 'unknown-command': 'Names a norn command that does not exist',
  'stale-citation': 'Cites a revoked or superseded record', duplicate: 'The same paragraph twice' };
/** a tightening candidate's class in words */
export const TIGHTEN_WORDS = { superseded: 'Cites a record no longer in force', duplicate: 'A duplicate paragraph', stale: 'A stale paragraph',
  'one-role': 'A one-role paragraph every session loads', large: 'A large block loaded every time', 'dropped-but-used': 'A launch profile drops what a role called' };
/** where an in-a-folder file waits for a run: its folder, or the paths a .claude/rules file names */
export const waitsIn = r => (r.folder ? `${r.folder.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase()}/` : (r.loads || []).flatMap(s => s.paths || []).join(', ') || './');
const CLI_WORD = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', gemini: 'Gemini' };
export const cliWord = f => CLI_WORD[f] ?? f;   // an own-account executor: its id
// "full " / "minor " when only that kind of check-in loads the file, else ''
export const tickOf = r => { const ts = new Set((r.loads || []).filter(s => s.class === 'checkin').map(s => s.tick)); return ts.size === 1 ? { major: 'full ', minor: 'minor ' }[[...ts][0]] ?? '' : ''; };
/** who loads a file by itself, in words, from its load specs (instructions.mjs): AGENTS.md is no file of a Claude run, CHECKIN.md none of a minor check-in */
export function whoLoads(r) {
  const ss = (r.loads || []).filter(s => s.class === r.load), all = f => ss.length > 0 && ss.every(f);
  const cli = all(s => s.families?.length) ? `${[...new Set(ss.flatMap(s => s.families))].map(cliWord).join(' or ')} ` : '';
  if (r.load === 'checkin') return `every ${tickOf(r)}check-in`;
  if (r.load === 'on-read') return `every ${cli}run that reads in ${waitsIn(r)}`;
  return `every ${r.load === 'chat' ? 'chat ' : cli}${r.load === 'role' ? `${r.role ?? 'role'} ` : ''}session${all(s => s.memory) ? ` with memory on${r.chat_elsewhere ? ' except the chat' : ''}` : ''}${all(s => s.part === 'description') ? ' (its description)' : ''}`;
}
/** beside a file the check-ins load: the worker runs that opened it ('' = none). A brief names the project's rules, so the check-ins are not all who get them */
export const alsoOpened = r => (r.load === 'checkin' && r.worker_opens ? `opened by ${r.worker_opens.n} worker run${r.worker_opens.n === 1 ? '' : 's'} in ${r.worker_opens.days} d` : '');
/** the scope of such a file's loads and tokens a day: what a run opens is in neither figure ('' = nobody but its loaders got it) */
export const dayScope = r => (alsoOpened(r) ? ' by check-ins' : '');
/** a file's measured loads in words, from the row's record (instructions.mjs measuredClass) */
export const gotIt = n => `${n.loaded} of ${n.runs} runs got it in ${n.days} days`;
const LOAD_WORD = { 'on-read': 'in a folder', 'on-demand': 'on demand' };
/** a file's load in one phrase: who loads it where every session or check-in of a kind does, else its load class */
export const loadWord = r => (r.load === 'role' ? `role ${r.role}` : ['session', 'checkin'].includes(r.load) ? whoLoads(r) : LOAD_WORD[r.load] ?? r.load);
