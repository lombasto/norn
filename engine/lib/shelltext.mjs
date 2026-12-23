// What a shell command line runs, read from its text (nothing is run). The scope hook (scope.mjs) asks before every shell call of a run, so a line is read as the shell reads it: read
// makes the tree of a text (quotes, operators, blocks, heredocs, $(...)), runs walks it in its order and gives each command with what the shell knows there: the folder it stands in
// and what the text put into its variables. A folder or a value is a list of all it can be: a cd that may have failed leaves two folders, an assignment that may not have run leaves
// the variable as it was. null = nobody can tell, never a guess: the hook refuses that.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { machineTemp } from './scratch.mjs';

const WIN = process.platform === 'win32';
const uniq = xs => [...new Set(xs)];
/** both lists of what something can be; null when one of them is unknown or they are too many to follow */
const either = (a, b) => { const all = a && b && uniq([...a, ...b]); return all && all.length <= 16 ? all : null; };
/** a command word as a program's name: no folder, no .exe */
export const base = w => path.basename(String(w).replace(/\\/g, '/')).replace(/\.exe$/i, '').toLowerCase();

// ---------- words ----------
// A word keeps what its quotes say, in characters taken out of every text first: a character that quotes made plain is moved up by HID (a star there is a star, not a pattern), DQ is
// a `$` inside double quotes, EDGE stands where quotes begin or end ("$A"b is $A and b, not $Ab), and OPEN (OPENQ in double quotes, PAREN for a bare one) .. CLOSE holds the words of
// a command that stands in the word, GAP between them. A `$` left over after the names were put in is something nobody can tell.
// ANY stands for what another shell put into the text and nobody can tell: a word with it is unknown, whatever quotes stand around it.
const HID = 0xE000, DQ = '\uE100', EDGE = '\uE101', OPEN = '\uE102', OPENQ = '\uE103', PAREN = '\uE104', GAP = '\uE105', CLOSE = '\uE106', ANY = '\uE200';
const SHOWN = { [DQ]: '$', [EDGE]: '', [OPEN]: '$(', [OPENQ]: '$(', [PAREN]: '(', [GAP]: ' ', [CLOSE]: ')' };
const clear = w => w.replace(/[\uE000-\uE106]/g, c => SHOWN[c] ?? String.fromCharCode(c.charCodeAt(0) - HID));
/** a word as its program gets it: the quotes gone, a variable or a $(command) as it is written */
export const plain = w => clear(w).split(ANY).join('$');
// what quotes take the meaning from. PowerShell's own commands read a pattern and a ~ in quotes too
const MEANS = { sh: /[ \t\r\n\v\f\xa0$`*?[\]{},~()!@+]/g, ps: /[ \t\r\n\v\f\xa0$`,()]/g };
const hide = (s, ps) => s.replace(ps ? MEANS.ps : MEANS.sh, c => String.fromCharCode(HID + c.charCodeAt(0)));

// ---------- the tree of a text ----------
const CLOSER = { '(': ')', '{': '}', if: 'fi', while: 'done', until: 'done', for: 'done', select: 'done', case: 'esac' };
// words before a command that say nothing the walk needs
const SKIP = { sh: /^(then|elif|else|do|time|coproc)$/, ps: /^(if|else|while|until|do|\{)$/i };
/** a text -> its commands in order: [{ op: the operator before it (; && || | &), ws: its words, subs: the commands in its $(...), docs: its heredocs and here-strings, each a word,
 *  not: a `!` before it, kind + list: a block and its commands, fn: the function whose body it is }]. A redirection is no word */
function read(source, ps) {
  const text = source.replace(/\r\n/g, '\n').replace(/[\uE000-\uE1FF]/g, '\uFFFD'), esc = ps ? '`' : '\\', late = [];
  let i = 0, cmd = null;
  const see = re => { re.lastIndex = i; return re.exec(text); };
  const blanks = () => { i += see(/[ \t]*/y)[0].length; };
  // a command in a word: its words stay readable when it is one plain command (cygpath, mktemp, Join-Path), and the walk gets the whole of it
  const inWord = (mark, list) => { cmd.subs.push(list); const [x] = list; return mark + (list.length === 1 && !x.list && !x.subs.length && !x.docs.length ? x.ws.join(GAP) : '$') + CLOSE; };
  const sub = mark => { const to = cmd, list = commands(')'); cmd = to; return inWord(mark, list); };
  const ticks = q => { const m = see(/`((?:[^`\\]|\\[^])*)`?/y), list = read(m[1].replace(/\\([`$\\])/g, '$1'), ps); i += m[0].length; return inWord(q ? OPENQ : OPEN, list); };
  // the end of an arithmetic ((...)) that begins at j, 0 for two shells `((a) | b)`: a << in arithmetic is no heredoc
  const arith = j => { for (let n = 0, k = j; k < text.length; k++) { if (text[k] === '(') n++; else if (text[k] === ')' && --n === 1) return text[k + 1] === ')' ? k + 2 : 0; } return 0; };
  const sums = end => { while (i < end) { if (text[i] === '$') dollar(true); else if (text[i] === '`') ticks(true); else i++; } i = end; };

  /** what a `$` begins, q: in double quotes */
  function dollar(q) {
    const live = q ? DQ : '$', from = i, end = text.startsWith('$((', i) ? arith(i + 1) : 0;
    if (end) { i += 3; sums(end); return live + EDGE; }
    if (text[i + 1] === '(') { i += 2; return sub(q ? OPENQ : OPEN); }
    if (text[i + 1] === '{') {
      const m = see(ps ? /\$\{(env:\w+)()(?=\})/iy : /\$\{(\w+)(:\?|(?=\}))/y);   // ${NAME:?...} ends the command when NAME is empty
      i += m ? m[0].length : 2; inside('}');
      return m ? `${live}{${m[1]}${m[2]}}` : live + EDGE + hide(text.slice(from + 1, i), ps);
    }
    const m = !q && !ps ? see(/\$'((?:[^'\\]|\\[^])*)'?/y) : null;   // $'...' with an escape in it is not decoded: unknown
    if (m) { i += m[0].length; return EDGE + (m[1].includes('\\') ? '$' : '') + hide(m[1], ps) + EDGE; }
    i++;
    return !q && !ps && text[i] === '"' ? '' : live;
  }
  /** up to `end`, as double quotes and ${...} are read: only $, ` and the escape still mean something. stop: where the text of a heredoc ends, in which a quote is a quote */
  function inside(end, stop = text.length) {
    let w = '';
    while (i < stop) {
      const ch = text[i], next = text[i + 1] ?? '', twice = ps && ch === '"' && next === '"';   // PowerShell writes a quote in quotes twice
      if (ch === end && !twice) { i++; break; }
      if (twice || (ch === esc && (ps || (end ? /[$`"\\\n}]/ : /[$`\\\n]/).test(next)))) { w += next === '\n' ? '' : hide(next, ps); i += 2; }
      else if (ch === '$') w += dollar(true);
      else if (ch === '`') w += ticks(true);
      else if (ch === '"' && end) { i++; w += inside('"'); }
      else if (ch === "'" && end === '}') { const m = see(/'[^']*'?/y)[0]; w += hide(m, ps); i += m.length; }   // a quoted } does not end ${...}
      else { w += hide(ch, ps); i++; }
    }
    return w;
  }
  function word() {
    let w = '';
    while (i < text.length) {
      const ch = text[i], next = text[i + 1] ?? '';
      if (ch === esc) { w += next === '\n' ? '' : EDGE + hide(next, ps); i += 2; }
      else if (ch === "'") { const m = see(ps ? /'((?:[^']|'')*)'?/y : /'([^']*)'?/y); w += EDGE + hide(ps ? m[1].replace(/''/g, "'") : m[1], ps) + EDGE; i += m[0].length; }
      else if (ch === '"') { i++; w += EDGE + inside('"') + EDGE; }
      else if (ch === '$') w += dollar(false);
      else if (ch === '`') w += ticks(false);
      else if (ch === '(' && (ps || (w && !see(/\(\s*\)/y)))) { i++; const s = sub(PAREN); w += !ps && /[?*+@!]$/.test(w) ? '*' : s; }   // NAME=(a list), PowerShell's (expression), or a pattern like !(x)
      else if (/[\s;&|<>()]/.test(ch)) break;
      else { w += ch; i++; }
    }
    return w;
  }
  /** a redirection at i: its file is no word of the command, a heredoc's text is read when its line ends */
  function redirect() {
    const m = see(ps ? /[\d*]*>>?(&\d)?/y : /\d*(?:<<<|<<-?|&>>?|<>|[<>]&|>>|>\||[<>](?!\())/y);
    if (!m) return false;
    i += m[0].length;
    if (m[1]) return true;
    blanks();
    if (!ps && see(/[<>]\(/y)) { i += 2; sub(OPEN); return true; }
    const w = word();
    if (m[0].endsWith('<<<')) cmd.docs.push(w);
    else if (m[0].includes('<<')) late.push({ cmd, end: plain(w), live: !w.includes(EDGE), tabs: m[0].endsWith('-') });
    return true;
  }
  const bodies = sub => {
    for (const h of late.splice(0)) {
      const from = i, to = cmd;
      let stop = i;
      for (; i < text.length; stop = Math.min(i, text.length)) {
        const line = see(h.tabs ? /\t*([^\n]*)/y : /([^\n]*)/y);
        i += line[0].length + 1;
        if (line[1] === h.end) break;
        if (sub && line[1].startsWith(`${h.end})`)) { i -= line[1].length + 1 - h.end.length; break; }   // in a $(...) bash takes `EOF)` for its end too
      }
      const after = i;
      i = from; cmd = h.cmd; cmd.docs.push(h.live ? inside(null, stop) : hide(text.slice(from, stop), ps)); cmd = to; i = after;
    }
  };
  /** the commands up to `end` (a closing word or bracket; null = to the end of the text) */
  function commands(end) {
    const out = [], fresh = op => ({ op, ws: [], subs: [], docs: [] });
    let fn = null, pattern = end === 'esac';   // pattern: at one of a case's, `a)` or `(a)`
    cmd = fresh(';');
    const cut = op => {
      if (cmd.ws.length || cmd.list || cmd.subs.length || cmd.docs.length) { out.push(cmd); cmd = fresh(op); }   // `a &&` and a new line is still `a &&`
      if (op === '&' && !ps && out.length) { const list = out.splice(out.findLastIndex(x => !/^(&&|\|)/.test(x.op))); out.push({ ...fresh(list[0].op), kind: '(', list }); }   // `a && b &`: all of it runs in a shell of its own
    };
    const block = kind => { const to = cmd, list = commands(CLOSER[kind]); cmd = Object.assign(to, { kind, list, fn }); fn = null; };
    const paren = first => {
      const def = see(/\(\s*\)/y), sum = first ? arith(i) : 0;
      if (def) { i += def[0].length; if (cmd.ws.length === 1) fn = plain(cmd.ws.pop()); }
      else if (sum && text[i + 1] === '(') { i += 2; sums(sum); cmd.ws.push('(('); }
      else if (first) { i++; block('('); }
      else { i++; sub(PAREN); }
    };
    // a word where a command begins: the end of this list, a block, a word of the shell's own, or the command
    const head = w => {
      if (ps || w === '') { if (w && !SKIP.ps.test(w)) cmd.ws.push(w); }
      else if (Object.hasOwn(CLOSER, w)) block(w);
      else if (w === '!') cmd.not = true;
      else if (w === 'function') { blanks(); fn = plain(word()); i += see(/(\s*\(\s*\))?/y)[0].length; }
      else if (!SKIP.sh.test(w)) cmd.ws.push(w);
    };
    while (i < text.length) {
      if (redirect()) continue;
      const ch = text[i], first = !cmd.ws.length && !cmd.list, here = ps && see(/<#[^]*?#>|@(["'])[ \t]*\n([^]*?)\n\1@/y);
      if (ch === '\n') { i++; bodies(end === ')'); cut(';'); }
      else if (/\s/.test(ch)) i++;
      else if (ch === esc && text[i + 1] === '\n') i += 2;
      else if (here) { i += here[0].length; if (here[1]) cmd.ws.push(EDGE + (here[1] === '"' ? hide(here[2], ps).split(hide('$', ps)).join(DQ) : hide(here[2], ps)) + EDGE); }
      else if (ch === '#') i += see(/[^\n]*/y)[0].length;
      else if (/[<>]/.test(ch) && text[i + 1] === '(') { i += 2; cmd.ws.push(sub(OPEN)); }
      else if (/[;&|]/.test(ch)) { const op = see(/;;&|;[;&]?|&&|\|\||\|&|[&|]/y)[0]; i += op.length; pattern ||= end === 'esac' && /^;./.test(op); cut(op[0] === ';' ? ';' : op === '|&' ? '|' : op); }
      else if (ch === ')') { i++; if (end === ')') break; pattern = false; cut(';'); }
      else if (ch === '(' && pattern) i++;
      else if (ch === '(' && !ps) paren(first);
      else {
        const from = i, w = word();
        if (i === from) i++;
        else if (first && w === end) break;
        else if (first && !pattern) head(w);
        else cmd.ws.push(w);
      }
    }
    cut(';');
    return out;
  }
  return commands(null);
}

// ---------- the names a text sets ----------
const SET = /^([A-Za-z_]\w*)=([^]*)$/, DECL = /^(export|declare|typeset|local|readonly)$/;
/** the variables a command sets for the rest of the text, [name, word], when that is all it does; else null (FOO=1 cmd sets FOO for cmd alone) */
function assigned(ws) {
  const own = DECL.test(ws[0]) ? ws.slice(1).filter(w => !w.startsWith('-')) : ws, set = own.map(w => SET.exec(w));
  return set.length && set.every(Boolean) ? set.map(m => [m[1], m[2]]) : null;
}
// commands that run another one, with their short options that take a word
const WRAP = { sudo: 'CDghpRrTtUu', command: '', nohup: '', time: 'fo', timeout: 'ks', exec: 'a', env: 'CSu', builtin: '', xargs: 'adEILnPs', nice: 'n' };
/** a command's words past what stands before its program: names = the variables set for it alone, bare = `env -i` or `env -u X`: nobody can tell what environment it gets.
 *  What xargs adds is one more word nobody can tell. sh: a variable where a program is due ($GIT push) is read, its words are words of the command */
function unwrap(ws, sh) {
  const names = [], more = [];
  for (let by = 'time', bare = false; ; ws = ws.slice(1)) {   // read has dropped a `time`, a word of the shell's own: its options are still there
    const line = sh && !sh.ps && ws[0]?.startsWith('$') ? expand(ws[0], sh, 'value')?.[0] : undefined;
    if (line !== undefined) ws = [...clear(line).split(/\s+/).filter(Boolean).map(w => hide(w)), ...ws.slice(1)];
    const m = SET.exec(ws[0] ?? ''), w = plain(ws[0] ?? ''), name = base(w);
    if (m) names.push(m[1]);
    else if (w.startsWith('-') || (by === 'timeout' && /^[\d.]+[smhd]?$/.test(w))) { bare ||= by === 'env'; if (w.length === 2 && WRAP[by].includes(w[1])) ws = ws.slice(1); }
    else if (Object.hasOwn(WRAP, name)) { by = name; if (name === 'xargs') more.push(`${ANY}(xargs)`); }
    else return { ws: ws.length ? [...ws, ...more] : ws, names, bare };
  }
}
// in `sh` a variable set before one of these stays set
const STAYS = /^(:|\.|source|eval|exec|export|readonly|set|shift|times|trap|unset|break|continue|return|exit)$/;
const each = function* (list) { for (const x of list) { yield x; for (const l of [...x.subs, ...(x.list ? [x.list] : [])]) yield* each(l); } };
/** the names a text sets -> how often. Counted in the whole text, so what a loop, an eval or a quoted script does with a name counts too; 2 = in a way nobody can follow */
function namesIn(text, tree, ps) {
  const n = new Map(), add = (k, by) => n.set(k, (n.get(k) ?? 0) + by), all = (s, by) => { for (const w of s.match(/[A-Za-z_]\w*/g) ?? []) add(w, by); };
  if (ps) {
    // $env:X = ..., Set-Item Env:X, [Environment]::SetEnvironmentVariable('X'
    for (const m of text.matchAll(/\$\{?env:(\w+)\}?\s*[-+*/%]?=(?!=)|(?<!\$\{?)\benv:[\\/]?(\w+)|SetEnvironmentVariable\(\s*['"]?(\w+)/gi)) add(m[1] ?? m[2] ?? m[3], 2);
    return n;
  }
  for (const m of text.matchAll(/(?<![\w$.:/\\-])([A-Za-z_]\w*)(["'\\]*(?:\[[^\]\n]*\])?["'\\]*)\+?=(?!=)/g)) add(m[1], m[2] ? 2 : 1);
  for (const m of text.matchAll(/(?<![\w$.:/\\-])(?:for|select|printf\s+-v)\s+([A-Za-z_]\w*)/g)) add(m[1], 2);
  for (const m of text.matchAll(/(?<![\w$.:/\\-])(?:read|mapfile|readarray|getopts|unset|let)\s([^;&|\n]*)/g)) all(m[1], 2);
  // -n gives a variable a second name, +x hides it from the programs, -u and the like change its value
  for (const m of text.matchAll(/(?<![\w$.:/\\-])(?:export|declare|typeset|local|readonly)\s+((?:[-+]\w+\s+)*)([^;&|\n]*)/g)) if (/\+|-[grx]*[^-grx\s]/.test(m[1])) all(m[2], 2);
  for (const x of each(tree)) { const { ws, names } = unwrap(x.ws); if (ws.length && !STAYS.test(plain(ws[0]))) for (const k of names) add(k, -1); }
  return n;
}

// ---------- what a word stands for ----------
// a variable or a $(command) in a word: 1 its $ (DQ: in double quotes), 2 or 3 its name, 4 the :? that ends the command when it is empty; 5 how the command opens, 6 its words
const PART = { sh: /([$\uE100])(?:(\w+)|\{(\w+)(:\?)?\})|([\uE102-\uE104])([^\uE106]*)\uE106/g, ps: /([$\uE100])(?:env:(\w+)|\{env:(\w+)\}())|([\uE102-\uE104])([^\uE106]*)\uE106/gi };
/** what a variable can hold: [values], null = nobody can tell. In PowerShell only $env:NAME is the environment, and there Windows takes a name in any case; Git Bash's $tmpdir is not TMPDIR */
function held(name, sh) {
  const same = sh.ps && WIN ? k => k.toUpperCase() === name.toUpperCase() : k => k === name, own = [...sh.vars.keys()].find(same);
  if (!sh.ps && /^(PWD|OLDPWD|_)$/.test(name)) return name === 'PWD' && own === undefined ? sh.cwd : null;   // the shell sets them itself, whatever the environment or the text says
  if (own !== undefined) return sh.vars.get(own);
  const v = sh.env[Object.keys(sh.env).find(same)];
  return v ? [v] : null;
}
/** what a $(command) prints, where the text tells it: the same path in another form, a folder just made ('' when that failed), a folder and a name below it */
function told(words, sh) {
  const [cmd, ...rest] = words.split(GAP), opts = rest.map(plain).filter(w => w.startsWith('-')), args = rest.filter(w => !plain(w).startsWith('-')), name = base(plain(cmd));
  if (sh.ps) {
    const parts = name === 'join-path' && args.length > 1 && opts.every(o => /^-(path|childpath)$/i.test(o)) ? args.map(w => expand(w, sh)) : [null];
    return parts.every(Boolean) ? parts.reduce((a, b) => a.flatMap(x => b.map(y => `${x}/${y}`))) : null;
  }
  if (name === 'cygpath' && args.length === 1 && opts.every(o => /^-[umwlds]+$/.test(o))) return expand(args[0], sh);
  if (name !== 'mktemp' || args.length > 1 || !opts.every(o => /^-[dqu]+$/.test(o))) return null;
  const made = args.length ? expand(args[0], sh) : expand(`${DQ}TMPDIR/tmp.X`, sh) ?? (sh.vars.has('TMPDIR') ? null : ['/tmp/tmp.X']);
  return made && [...made, ''];
}
/** {a,b} is written out, one word for each, before anything else is put in (a word that makes more than 256 is one nobody can tell) */
function braces(word) {
  for (let all = [word]; ;) {
    const k = all.findIndex(w => /\{[^{}]*,[^{}]*\}/.test(w));
    if (k < 0 || all.length > 256) return k < 0 ? all : ['$'];
    const [, before, list, after] = /^([^]*?)\{([^{}]*,[^{}]*)\}([^]*)$/.exec(all[k]);
    all.splice(k, 1, ...list.split(',').map(x => before + x + after));
  }
}
/** a word -> every text it can stand for (its live pattern characters stay marked: plain() ends that), null = nobody can tell. how: '' = a word of a command; 'value' = an assignment's,
 *  which is not split; 'text' = what another shell will read (texts) */
export function expand(word, sh, how = '') {
  const w = word.replace(/^~(?=$|[\\/])/, () => hide(os.homedir(), sh.ps));
  let all = [''], at = 0;
  for (const m of w.matchAll(PART[sh.ps ? 'ps' : 'sh'])) {
    const quoted = m[1] === DQ || m[5] === OPENQ, odd = m[5] && (sh.ps ? m[5] !== PAREN || m[0] !== w : m[5] === PAREN);   // bash's NAME=(a list); PowerShell's (expression) is a path only when it is the whole word
    const vs = odd ? null : (m[5] ? told(m[6], sh)?.map(plain) : held(m[2] ?? m[3], sh))?.filter(v => v || !m[4]);
    const split = !sh.ps && !quoted && !how && (sh.vars.has('IFS') || vs?.some(v => /\s/.test(v)));   // without quotes the shell makes several words of it, at blanks or where IFS says
    const put = v => (quoted || how ? hide(v, sh.ps) : v.replace(/[$`{},~]/g, c => hide(c)));   // a star in a value is a pattern still, its braces and ~ are not
    const add = xs => all.flatMap(a => xs.map(x => a + w.slice(at, m.index) + x));
    let next = vs?.length && !split ? uniq(add(vs.map(put))) : null;
    if (!next || next.length > 64) { if (how !== 'text') return null; next = add([ANY + hide(plain(m[0]).replace(/^\$/, ''), sh.ps)]); }
    all = next; at = m.index + m[0].length;
  }
  all = uniq(all.map(a => (a + w.slice(at)).split(EDGE).join('')));
  if (how === 'text') return all.map(a => a.replace(/[$`\uE100]/g, ANY));
  return (sh.ps ? /%\w+%/.test(w) : w.startsWith('~')) || all.some(a => /[$`\uE100\uE102-\uE106\uE200]/.test(a)) ? null : all;   // cmd's %NAME% and another user's ~name are not read
}
/** the texts a word hands to another shell (bash -c "...", eval, a heredoc): this shell puts its values in before that one reads them, so no quote in the text hides one */
const texts = (word, sh) => expand(word, sh, 'text').map(clear);
export const PATTERN = /[*?[{]/;
/** a path as the shell spells it -> as Node reads it: Git Bash's /c/x is C:/x, its /tmp the machine's temp folder whatever TEMP the run has; null = nobody can tell (C:x, and PowerShell's drives that are none, HKCU: or FileSystem::) */
export function native(v, sh) {
  if (sh.ps) return /^[^\\/]{2,}:|::/.test(v) ? null : v;
  if (!WIN) return v;
  const d = /^\/([a-zA-Z])(\/[^]*)?$/.exec(v);
  if (d) return `${d[1]}:${d[2] || '/'}`;
  return /^[a-zA-Z]:(?![\\/])/.test(v) ? null : /^\/tmp(\/|$)/.test(v) ? path.join(machineTemp(), v.slice(4)) : v;
}
/** a word that names one folder -> every folder it can be, from the folders `from`; null = nobody can tell */
export function folders(word, sh, from = sh.cwd) {
  const vs = expand(word, sh)?.map(v => (PATTERN.test(v) ? null : native(v, sh)));
  if (!vs || vs.includes(null) || (!from && !vs.every(v => path.isAbsolute(v)))) return null;
  return uniq(vs.flatMap(v => (path.isAbsolute(v) ? [path.resolve(plain(v))] : from.map(d => path.resolve(d, plain(v))))));
}

// ---------- the walk ----------
const PS = /^(powershell|pwsh)$/, SH = /^(sh|bash|zsh|dash)$/;
/** the text a command hands to a shell of its own, as a word, else null: bash -c, powershell -Command, cmd /c */
function script(name, ws) {
  const opt = SH.test(name) ? /^-\w*c\w*$/ : PS.test(name) ? /^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i : name === 'cmd' ? /^\/\/?[ck]$/i : null, i = opt ? ws.findIndex((w, k) => k > 0 && opt.test(plain(w))) : -1;
  return i > 0 && i + 1 < ws.length ? ws.slice(i + 1).join(' ') : null;
}
/** find, rsync and robocopy delete too: what that amounts to, as commands of their own. '*' = all there is below a folder, 'x' = what a find looks for by name */
function amounts(name, ws) {
  const a = ws.map(plain), empty = dirs => dirs.map(d => ['rm', '-r', `${d}/*`]);
  if (name === 'robocopy') return a.some(w => /^\/\/?(mir|purge)$/i.test(w)) ? empty([/^\/\/?\w+(:|$)/.test(a[1]) ? '$' : ws[2] ?? '$']) : [];   // from, to, then the rest
  if (name === 'rsync') return a.some(w => /^--del/.test(w)) ? empty(ws.filter((w, i) => i && !a[i].startsWith('-')).slice(1)) : [];
  const test = name === 'find' ? a.findIndex((w, i) => i && /^(-[a-z]|[(!])/.test(w)) : -1;
  if (test < 0) return [];
  const below = a.some(w => /^-i?(name|path|regex|wholename)$/.test(w)) ? '/x' : '/*', from = ws.slice(1, test).filter((w, i) => !a[i + 1].startsWith('-'));   // the folders stand before its first test; none = where it runs
  const acts = a.flatMap((w, i) => (w === '-delete' ? [['rm', '-r', '{}']] : /^-(exec|ok)(dir)?$/.test(w) ? [ws.slice(i + 1, a.findIndex((e, k) => k > i && /^[;+]$/.test(e)))] : []));
  return (from.length ? from : ['.']).flatMap(d => acts.map(c => c.map(w => ['{}', hide('{}')].reduce((s, it) => s.split(it).join(d + below), w))));
}
// programs that take a heredoc as text; any other may run it. And what can run a text that went into a file or a variable: a shell, or a script by its name
const READER = /^(cat|tee|python[\d.]*|py|node|git|gh)$/, RUNNER = /^(sh|bash|zsh|dash|powershell|pwsh|cmd|ssh|eval|source|chmod|make)$|\.(sh|bash|ps1|cmd|bat)$/;
/** `cmd || exit`: what follows runs only where cmd went well */
const leaves = x => { const last = x.kind === '{' ? x.list.at(-1) : x; return !!last && (last === x || last.op === ';') && /^(exit|return|break|continue)$/.test(last.ws[0] ?? ''); };
// a delete or a move may take away a folder that is there now
const TAKES = /^(rm|rmdir|rd|ri|del|erase|remove-item|mv|mi|move|move-item|ren|rename-item)$/;
const isDir = d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
/** what a shell knows when a text begins: its folder (null = unknown), its environment, PowerShell or not; disk.same: nothing was deleted or moved yet, so the folders of now are there */
export const shell = ({ cwd = null, env = {}, ps = false } = {}) => ({ ps, env: { ...env }, cwd: cwd ? [path.resolve(cwd)] : null, vars: new Map(), loops: new Set(), disk: { same: true } });

/** every command a text runs, in its order: { name: its program (a variable that holds one is read), ws: its words past what stands before the program, sh: { ps, env, cwd: the folders it can
 *  stand in, vars: name -> what the text's own variables can hold, loops: the names a loop sets } } */
export function* runs(text, from, depth = 0) {
  const tree = read(text, from.ps), own = namesIn(text, tree, from.ps), log = [], dirs = [], fns = new Map(), walked = new Set();
  const sh = { ...from, fn: false, vars: new Map([...from.vars, ...[...own].filter(([, n]) => n > 0).map(([k]) => [k, null])]), loops: new Set(from.loops) };
  let docs = [], started = depth > 0, deep = 0;   // the heredocs, and whether anything here could run what one of them wrote; how deep an eval or a function call stands in others
  const blank = (names = []) => new Map([...sh.vars.keys(), ...names].map(k => [k, null]));
  // a name whose assignment may not have run holds what it held before: the environment's value, or nothing
  const doubt = k => { const v = sh.vars.get(k); if (v) sh.vars.set(k, uniq([...v, sh.env[k] ?? ''])); };

  function* walk(list) {
    let seen, loose, sure;   // of one && chain: every folder a failure can leave the shell in, the names that may then not be set, and whether all of it surely went well
    const begin = () => { seen = sh.cwd; loose = []; sure = true; }, over = () => { sh.cwd = seen; loose.forEach(doubt); begin(); };
    begin();
    for (const [n, x] of list.entries()) {
      const apart = !sh.ps && (x.kind === '(' || x.op === '|' || list[n + 1]?.op === '|'), stays = x.op === '||' && !apart && leaves(x) ? { cwd: sh.cwd, vars: new Map(sh.vars) } : null;
      if (x.op !== '&&') over();
      const cwd = sh.cwd, at = log.length, d = docs.length;
      for (const s of x.subs) yield* inside(s);
      const well = x.list ? yield* block(x) : yield* one(x, d), set = log.slice(at);
      if (apart) sh.cwd = cwd;   // a shell of its own: where it went ends with it
      sure &&= well && !apart && !x.not && x.op !== '||';
      if (apart || x.list || x.not || x.op === '||') set.forEach(doubt); else if (!sure) loose.push(...set);
      seen = sure ? sh.cwd : either(seen, sh.cwd);
      if (x.not || x.op === '||') sh.cwd = seen;
      if (stays) { Object.assign(sh, stays); begin(); }
    }
    over();
  }
  // the commands in a $(...); PowerShell's (...) stands in the same shell
  function* inside(list) { const cwd = sh.cwd, at = log.length; yield* walk(list); sh.cwd = sh.ps ? either(cwd, sh.cwd) : cwd; log.slice(at).forEach(doubt); }
  function* block(x) {
    const cwd = sh.cwd, head = /^(for|select|case)$/.test(x.kind) ? x.list[0] : null, body = head ? x.list.slice(1) : x.list, loop = /^(for|select|while|until)$/.test(x.kind);
    if (head) { for (const s of head.subs) yield* inside(s); if (loop) sh.loops.add(plain(head.ws[0] ?? '')); }
    if (x.fn) fns.set(x.fn, x.kind === '(' ? [{ ...x, fn: null, op: ';' }] : body);   // read where it is called
    // a loop goes round until it leads to no folder it has not been in
    else for (let from = cwd, more = true; more; from = sh.cwd) { yield* walk(body); sh.cwd = either(from, sh.cwd); more = loop && String(sh.cwd) !== String(from); }
    docs.push(...x.docs.map(d => ({ texts: texts(d, sh), name: '', env: sh.env, cwd: sh.cwd, vars: blank() })));
    return false;
  }
  /** the assignments of one command -> true when none can have failed. A mktemp in one can: the name is empty then, and an && chain ends there (not behind export and the like) */
  function set(pairs, declared) {
    let well = true;
    for (const [k, w] of pairs) {
      const vs = own.get(k) === 1 ? expand(w, sh, 'value')?.map(plain) : null, some = declared || !w.includes(CLOSE) ? vs : vs?.filter(Boolean);
      well &&= vs ? some.length === vs.length : !w.includes(CLOSE);
      sh.vars.set(k, some?.length ? some : null); log.push(k);
    }
    return well;
  }
  /** one simple command, its shell's text with it; mark = how many heredocs there were before its own $(...). Returns whether it surely went well */
  function* one(x, mark) {
    const pairs = sh.ps ? null : assigned(x.ws);
    if (pairs) return (sh.fn || x.ws[0] !== 'local') && set(pairs, DECL.test(x.ws[0]));   // outside a function `local` sets nothing
    const { ws: raw, names, bare } = unwrap(x.ws, sh), ws = sh.ps ? raw : raw.flatMap(braces);
    if (!ws.length) return false;
    const word = plain(ws[0]), known = expand(ws[0], sh)?.map(plain)[0], name = base(known ?? word), env = bare ? {} : sh.env, text = script(name, ws);
    const starts = known === undefined || name === '.' || /^\.\.?[\\/]/.test(word) || ws.some(w => RUNNER.test(base(plain(w))));
    if (starts) started = true; else docs = docs.filter((d, k) => k < mark || !READER.test(d.name));   // a text in $(cat <<EOF) that is a plain program's argument is no command
    docs.push(...x.docs.map(d => ({ texts: texts(d, sh), name, env, cwd: sh.cwd, vars: blank(names) })));
    if (text !== null && depth < 4) {   // a shell of its own: it sees no variable of this one
      for (const t of texts(text, sh)) yield* runs(t, { ...sh, env, ps: !SH.test(name), vars: blank(names) }, depth + 1);
      return false;
    }
    yield { name, ws, sh };
    for (const w of amounts(name, ws)) yield* one({ ws: w, subs: [], docs: [] }, docs.length);
    if (TAKES.test(name)) sh.disk.same = false;
    if (/^(cd|pushd|push-location|set-location|sl|chdir|popd|pop-location)$/.test(name)) { sh.cwd = go(name, ws); return sh.disk.same && sh.cwd?.length === 1 && isDir(sh.cwd[0]); }
    if (name === 'eval') yield* call(texts(ws.slice(1).join(' '), sh).map(t => read(t, sh.ps)), sh.fn);
    else if (fns.has(word)) yield* call([fns.get(word)], true);
    if (/^(eval|source|\.)$/.test(name)) sh.vars = blank();   // it may set any of them
    return false;
  }
  /** a function's body or eval's texts, read where they run; what they set may be gone after it (local) */
  function* call(lists, fn) {
    const at = log.length, was = sh.fn;
    if (++deep > 4) sh.cwd = null;   // too deep to follow
    else { sh.fn = fn; for (const l of lists) { walked.add(l); yield* walk(l); } }
    deep--; sh.fn = was; log.slice(at).forEach(doubt);
  }
  /** where a cd leads: every folder it can end in */
  function go(name, ws) {
    if (name.startsWith('pop')) return dirs.pop() ?? null;
    const w = ws.slice(1).find(k => !(sh.ps ? /^-.|^\/\/?d$/i : /^-./).test(plain(k)));   // cmd's cd /d
    if (name.startsWith('push')) dirs.push(sh.cwd);
    if (w === undefined || plain(w) === '-') return w || name.startsWith('push') ? null : [os.homedir()];
    return !w.includes(EDGE) && expand(w, sh)?.includes('') ? either(folders(w, sh), [os.homedir()]) : folders(w, sh);   // cd "" stays, a bare empty word is no word: cd goes home
  }

  yield* walk(tree);
  for (const l of fns.values()) if (!walked.has(l)) yield* call([l], true);   // a trap, an xargs or nobody calls it
  for (const d of docs) if (started || !READER.test(d.name)) for (const t of d.texts) yield* runs(t, { ...sh, env: d.env, cwd: d.cwd, vars: d.vars, ps: PS.test(d.name) }, depth + 1);
}
