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
export const base = w => path.basename(String(w).replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');

// ---------- words ----------
// A word keeps what its quotes say, in characters taken out of every text first: a character that quotes made plain is moved up by HID (a star there is a star, not a pattern), DQ is
// a `$` inside double quotes, EDGE stands where quotes begin or end ("$A"b is $A and b, not $Ab), and OPEN (OPENQ in double quotes, PAREN for a bare one) .. CLOSE holds the words of
// a command that stands in the word, GAP between them. A `$` left over after the names were put in is something nobody can tell.
// ANY stands for what another shell put into the text and nobody can tell: a word with it is unknown, whatever quotes stand around it.
// NUMBER stands for digits nobody knows yet (a pid, a date): a name that no folder has.
const NUMBER = '…', HID = 0xE000, DQ = '\uE100', EDGE = '\uE101', OPEN = '\uE102', OPENQ = '\uE103', PAREN = '\uE104', GAP = '\uE105', CLOSE = '\uE106', ANY = '\uE200';
const SHOWN = { [DQ]: '$', [EDGE]: '', [OPEN]: '$(', [OPENQ]: '$(', [PAREN]: '(', [GAP]: ' ', [CLOSE]: ')' };
const clear = w => w.replace(/[\uE000-\uE106]/g, c => SHOWN[c] ?? String.fromCharCode(c.charCodeAt(0) - HID));
/** a word as its program gets it: the quotes gone, a variable or a $(command) as it is written */
export const plain = w => clear(w).split(ANY).join('$');
// what quotes take the meaning from. PowerShell's own commands read a pattern and a ~ in quotes too
const MEANS = { sh: /[ \t\r\n\v\f\xa0$`*?[\]{},~()!@+]/g, ps: /[ \t\r\n\v\f\xa0$`,()=]/g };
const hide = (s, ps) => s.replace(ps ? MEANS.ps : MEANS.sh, c => String.fromCharCode(HID + c.charCodeAt(0)));

// ---------- the tree of a text ----------
const CLOSER = { '(': ')', '{': '}', if: 'fi', while: 'done', until: 'done', for: 'done', select: 'done', case: 'esac' };
// words before a command that say nothing the walk needs
const SKIP = { sh: /^(then|elif|else)$/, ps: /^(return|throw|exit|:\w+)$/i };
// PowerShell's words that take a {...}, those that name it, and more that end with it
const HEAD = /^(if|elseif|else|switch|for|foreach|while|until|do|try|catch|finally)$/i, NAMED = /^(function|filter)$/i, DO = /^do$/i;
const ENDS = /^(trap|data|class|enum|begin|process|end|clean|dynamicparam|workflow|configuration)$/i;
// PowerShell: a block behind an if, a loop or one of these sees the variables around it; in any other, a job or a powershell of its own, they are not there
const NEAR = /^(foreach-object|foreach|%|where-object|where|\?|begin|process|end|\.)$/i, LOOP = /^(for|select|foreach|while|until|do|foreach-object|%)$/i;
// PowerShell takes the typeset quotes and dashes for its own, and U+0085 for a blank
const typed = s => s.replace(/[\u201C-\u201E]/g, '"').replace(/[\u2018-\u201B]/g, "'").replace(/[\u2013-\u2015]/g, '-').replace(/\u0085/g, ' ');
/** cmd's text in PowerShell's spelling: only " are quotes there, ^ is its escape, an @ before a command says nothing, %NAME% is the environment, set NAME= changes it, and %i or !NAME! is
 *  something nobody can tell */
const ofCmd = t => t.replace(/(^|[\s(&|])@/g, '$1').replace(/\^([^])|['`#$]/g, (m, c) => '`' + (c ?? m))
  .replace(/%(\w+)%/g, '${env:$1}').replace(/[%!](?=[\w~*])/g, '$').replace(/\b(set\s+(?:\/\w\s+)?"?)(\w+\s*=)/gi, '$1$$env:$2');
/** a text -> its commands in order: [{ op: the operator before it (; && || | &), piped: a | follows, ws: its words, subs: the commands in its $(...) and, in PowerShell, (...) and {...} (such a list has
 *  far: it does not run in this shell, loop: it goes round), docs: its heredocs and here-strings, each a word, not: a `!` before it, kind + list: a block and its commands,
 *  fn: the function whose body it is, call: PowerShell's `&` before it, key: it is an entry of a @{...}, to: the file its > names }]. A redirection is no word */
function read(source, ps) {
  const text = (ps ? typed(ps === 'cmd' ? ofCmd(source) : source) : source.replace(/([;&|])\\\n(?=[;&|])/g, '$1')).replace(/\r\n/g, '\n').replace(/[\uE000-\uE1FF]/g, '\uFFFD'), esc = ps ? '`' : '\\', late = [];
  let i = 0, cmd = null;
  const see = re => { re.lastIndex = Math.min(i, text.length); return re.exec(text); };   // i is past the end behind an escape that ends the text
  const blanks = () => { i += see(/[ \t]*/y)[0].length; };
  // how far blanks, line ends and comments go from i, in PowerShell
  const gap = () => see(/(?:\s|#[^\n]*|<#[^]*?#>)*/y)[0].length;
  // a command in a word: its words stay readable when it is one plain command (cygpath, mktemp, Join-Path), and the walk gets the whole of it. One in it again is nothing anybody can tell
  const inWord = (mark, list) => { cmd.subs.push(list); return mark + (list.length === 1 ? list[0].ws.join(GAP).replace(/[\uE102-\uE104]([^\uE106]*)\uE106/g, `${ANY}($1)`) : '$') + CLOSE; };
  const sub = (mark, end = ')', more) => { const to = cmd, wait = late.splice(0), list = commands(end, more); late.unshift(...wait); cmd = to; return inWord(mark, list); };   // the text of a heredoc before it stands behind it
  // ... or a text of its own: the shell takes the marks out of it before it reads it
  const apart = (mark, inner, end) => { i = end; return inWord(mark, read(inner, ps)); };
  const ticks = q => { const m = see(/`((?:[^`\\]|\\[^])*)`?/y); return apart(q ? OPENQ : OPEN, m[1].replace(/\\([`$\\])/g, '$1'), i + m[0].length); };
  // where the (...) that begins at j ends: in PowerShell whatever quotes stand in it, in bash a bracket in quotes or in a comment is none
  const paired = j => {
    const next = ps ? /[^]/y : /\\[^]|'[^']*'|"(?:\\[^]|[^"\\])*"|(?<=[\s(;&|])#[^\n]*|[^]/y;
    next.lastIndex = j;
    for (let n = 0, m; (m = next.exec(text));) if (m[0] === '(') n++; else if (m[0] === ')' && !--n) return next.lastIndex;
    return text.length + 1;
  };
  // the end of an arithmetic ((...)) that begins at j, 0 for two shells `((a) | b)`: a << in arithmetic is no heredoc
  const arith = j => { const k = paired(j + 1); return text[k] === ')' ? k + 1 : 0; };
  const sums = end => { while (i < end) { if (text[i] === '$') dollar(true); else if (text[i] === '`') ticks(true); else i++; } i = end; };

  /** what a `$` begins, q: in double quotes ("), or in the text of a heredoc */
  function dollar(q) {
    const live = q ? DQ : '$', from = i, end = text.startsWith('$((', i) ? arith(i + 1) : 0;
    if (end) { i += 3; sums(end); return live + EDGE + EDGE; }
    if (text[i + 1] === '(' && ps && q) { const to = paired(i + 1), inner = text.slice(i + 2, to - 1); return apart(OPENQ, q === '"' ? inner.replace(/[`"]"/g, '"') : inner, to); }
    if (text[i + 1] === '(') { i += 2; return sub(q ? OPENQ : OPEN); }
    if (text[i + 1] === '{') {
      const m = see(ps ? /\$\{((?:env:)?\w+)()(?=\})/iy : /\$\{(\w+)(:\?|(?=\}))/y);   // ${NAME:?...} ends the command when NAME is empty
      i += m ? m[0].length : 2; inside('}', undefined, q);
      return m ? `${live}{${m[1]}${m[2]}}` : live + EDGE + hide(text.slice(from + 1, i), ps) + EDGE;
    }
    if (!ps && text[i + 1] === '$') { i += 2; return NUMBER; }
    const m = !q && !ps ? see(/\$'((?:[^'\\]|\\[^])*)'?/y) : null;   // $'...' with an escape in it is not decoded: unknown
    if (m) { i += m[0].length; return EDGE + (m[1].includes('\\') ? '$' : '') + hide(m[1], ps) + EDGE; }
    i++;
    return !q && !ps && text[i] === '"' ? '' : live;
  }
  /** up to `end`, as double quotes (q: in them) and ${...} are read: only $, ` and the escape still mean something. stop: where the text of a heredoc ends, in which a quote is a quote */
  function inside(end, stop = text.length, q = '') {
    let w = '';
    while (i < stop) {
      const ch = text[i], next = text[i + 1] ?? '', twice = ps && end && ch === '"' && next === '"';   // PowerShell writes a quote in quotes twice
      // a quoted } does not end ${...}. A quote that never ends is none, and in "${X:-it's}" it is none where it would end behind the }"
      const quoted = ch === "'" && end === '}' ? see(q ? /'(?:(?!\}")[^'])*'/y : /'[^']*'/y)?.[0] : null;
      if (ch === end && !twice) { i++; break; }
      if (twice || (ch === esc && (ps || (end ? /[$`"\\\n}]/ : /[$`\\\n]/).test(next)))) { w += next === '\n' ? '' : hide(next, ps); i += 2; }
      else if (ch === '$') w += dollar(end ?? 'text');
      else if (ch === '`') w += ticks(true);
      else if (ch === '"' && end) { i++; w += inside('"'); }
      else if (quoted) { w += hide(quoted, ps); i += quoted.length; }
      else { w += hide(ch, ps); i++; }
    }
    return w;
  }
  function word() {
    let w = '';
    while (i < text.length) {
      const ch = text[i], next = text[i + 1] ?? '', here = ps && ch === '@' && see(/@(["'])[ \t]*\n(?:([^]*?)\n)??\1@/y);   // PowerShell's here-string
      if (here) { const end = i + here[0].length; i = text.indexOf('\n', i) + 1; w += EDGE + (here[1] === '"' ? inside(null, end - 3) : hide(here[2] ?? '', ps)) + EDGE; i = end; }
      else if (ch === esc) { w += next === '\n' ? '' : EDGE + hide(next, ps); i += 2; }
      else if (ch === "'") { const m = see(ps ? /'((?:[^']|'')*)'?/y : /'([^']*)'?/y); w += EDGE + hide(ps ? m[1].replace(/''/g, "'") : m[1], ps) + EDGE; i += m[0].length; }
      else if (ch === '"') { i++; w += EDGE + inside('"') + EDGE; }
      else if (ch === '$') w += dollar(false);
      else if (ch === '`') w += ticks(false);
      else if (ch === '(' && (ps ? !/^[\w:.-]+$/.test(w) : /[=?*+@!]$/.test(w))) { i++; w += sub(PAREN); }   // PowerShell's (expression), NAME=(a list), !(a pattern); any other ( ends the word: if(
      else if ((ps ? /[\s;&|(){}]/ : /[\s;&|<>()]/).test(ch)) break;
      else { w += ch; i++; }
    }
    return w;
  }
  /** a redirection at i: its file is no word of the command, a heredoc's text is read when its line ends */
  function redirect() {
    const m = see(ps ? /[\d*]*>>?(&\d)?/y : /(?:\d*|\{\w+\})(?:<<<|<<-?|&>>?|<>|[<>]&|>>|>\||[<>](?!\())/y);
    if (!m) return false;
    i += m[0].length;
    if (m[1]) return true;
    blanks();
    if (!ps && see(/[<>]\(/y)) { i += 2; sub(OPEN); return true; }
    const w = word();
    if (m[0].endsWith('<<<')) cmd.docs.push(w);
    else if (/^1?>/.test(m[0])) cmd.to = w;
    else if (m[0].includes('<<')) late.push({ cmd, end: plain(w), live: !w.includes(EDGE), tabs: m[0].endsWith('-') });
    return true;
  }
  /** what stands between words: blanks, a line that goes on, a comment, a redirection */
  function between() {
    const m = see(ps ? /[^\S\n]+|`\n|<#[^]*?#>|#[^\n]*/y : /[^\S\n]+|\\\n|#[^\n]*/y);
    if (m) i += m[0].length;
    return !!m || redirect();
  }
  /** the texts of the heredocs of the line that ended */
  function bodies() {
    for (const h of late.splice(0)) {
      const from = i, to = cmd;
      let stop = i;
      for (; i < text.length; stop = Math.min(i, text.length)) {
        const line = see(h.tabs ? /\t*([^\n]*)/y : /([^\n]*)/y);
        i += line[0].length + 1;
        if (line[1] === h.end) break;
        if (at.end === ')' && line[1].startsWith(`${h.end})`)) { i -= line[1].length + 1 - h.end.length; break; }   // in a $(...) bash takes `EOF)` for its end too
      }
      const after = i;
      i = from; cmd = h.cmd; cmd.docs.push(h.live ? inside(null, stop) : hide(text.slice(from, stop), ps)); cmd = to; i = after;
    }
  }
  // the list that is being read: out: its commands so far, end: the word or bracket it goes up to (null: the end of the text), fn: the name of the function whose body comes next,
  // pattern: at a case's word or its `a)` or `(a)`, body: false = a for before its do (a {...} there is its body, and no done follows), key: it is a PowerShell @{...}, over: its end was read
  let at = null;
  const fresh = op => ({ op, call: op === '&', key: at.key, ws: [], subs: [], docs: [] });
  /** a command ends, op: at which operator. A case's word and its patterns are none */
  function cut(op) {
    const { out } = at;
    if (at.pattern) cmd.ws = [];
    if (cmd.ws.length || cmd.list || cmd.subs.length || cmd.docs.length) { cmd.piped = op === '|'; out.push(cmd); cmd = fresh(op); }   // `a &&` and a new line is still `a &&`
    else if (op === '&') cmd.call = true;
    else if (op === '|' && out.length) { cmd.op = op; out.at(-1).piped = true; }   // PowerShell 7 lets a line begin with the pipe
    // `a && b &`: all of it runs in a shell of its own
    if (op === '&' && !ps && out.length) { const list = out.splice(out.findLastIndex(x => !/^(&&|\|)/.test(x.op))); out.push({ ...fresh(list[0].op), kind: '(', list }); }
  }
  const block = kind => { const to = cmd, list = commands(CLOSER[kind], { body: !/^(for|select)$/.test(kind) }); cmd = Object.assign(to, { kind, list, fn: at.fn }); at.fn = null; };
  /** PowerShell's {...}. Behind the one of an if, a loop or a function a new command may begin */
  function script() {
    const of = cmd.word ?? plain(cmd.ws[0] ?? ''), own = !!cmd.word || !of, named = NAMED.test(of), key = !!cmd.ws.at(-1)?.endsWith('@');
    if (named) { at.fn = plain(cmd.ws[1] ?? '').replace(/^\w+:/, ''); cmd.ws = []; block('{'); }
    else { sub(PAREN, '}', { key }); Object.assign(cmd.subs.at(-1), { far: !(own || key || NEAR.test(of)) || cmd.ws.some(w => /^-pa/i.test(plain(w))), loop: LOOP.test(of) }); }   // ForEach-Object -Parallel
    if ((own && !DO.test(of)) || named || ENDS.test(of)) cut(';');
  }
  /** bash: a ( that stands between words: f(), an arithmetic, a block, or part of a word as in a (list) */
  function paren(first) {
    const def = see(/\(\s*\)/y), sum = first && text[i + 1] === '(' ? arith(i) : 0;
    if (def) { i += def[0].length; if (cmd.ws.length === 1) at.fn = plain(cmd.ws.pop()); }
    else if (sum) { i += 2; sums(sum); cmd.ws.push('(('); }
    else if (first) { i++; block('('); }
    else { i++; sub(PAREN); }
  }
  /** [[ ... ]]: an && , a ( or a line end in it is no operator of the shell */
  function test() {
    for (cmd.ws.push('[['); i < text.length && cmd.ws.at(-1) !== ']]';) { if (between()) continue; const w = word(); if (w) cmd.ws.push(w); else i++; }
  }
  /** a word where a command begins: a block, a word of the shell's own, or the command */
  const head = ps ? w => {
    if (/^param$/i.test(w) || (DO.test(cmd.word) && /^(while|until)$/i.test(w))) { i += gap(); word(); cut(';'); }   // a new command may stand right behind its (...)
    else if (HEAD.test(w)) cmd.word = w;
    else if (!SKIP.ps.test(w)) cmd.ws.push(w);
  } : w => {
    if (Object.hasOwn(CLOSER, w)) { block(w); at.over = w === '{' && !at.body; }
    else if (w === '[[') test();
    else if (w === 'do') at.body = true;
    else if (w === '!') cmd.not = true;
    else if (w === 'time' && !see(/[ \t]+-[^\sp-]/y)) i += see(/([ \t]+-p(?=\s))?([ \t]+--(?=\s))?/y)[0].length;
    else if (w === 'coproc') i += see(/([ \t]+\w+(?=[ \t]+(\(|(\{|if|while|until|for|select|case)\s)))?/y)[0].length;   // the name of a block
    else if (w === 'function') { blanks(); at.fn = plain(word()); i += see(/(\s*\(\s*\))?/y)[0].length; }
    else if (!SKIP.sh.test(w)) cmd.ws.push(w);
  };
  /** PowerShell: does the command go on below its line? Behind a comma, between a do and its while (...), and where a head waits for its name, its (, its { or its in */
  function goesOn() {
    const next = text.substr(i + gap(), 3), named = NAMED.test(cmd.ws[0]), one = cmd.ws.length === 1;
    return cmd.ws.at(-1)?.endsWith(',') || DO.test(cmd.word) || (named && one) || ((cmd.word || named) && /^[({]/.test(next)) || (one && cmd.ws[0][0] === '$' && /^in\b/i.test(next));
  }
  /** an operator at i, those between a case's items too */
  function operator() {
    const op = see(ps ? /&&|\|\||[;&|]/y : /;;&|;[;&]?|&&|\|\||\|&|[&|]/y)[0];
    i += op.length;
    cut(op.replace(/^;.+/, ';').replace('|&', '|'));
    if (/^;./.test(op)) at.pattern = at.end === 'esac';
  }
  /** a closing bracket at i. A case's pattern ends with one. One that nobody opened: what stands behind it can be a word of this command */
  function closing(ch) {
    i++;
    if (at.end === ch) { at.over = true; return; }
    cmd.ws.push(ANY); cut(';'); at.pattern = false;
  }
  /** does a word at i begin a command? In PowerShell also behind [CmdletBinding()] and behind the = of $x = foreach (...) {...} */
  const starts = () => cmd.ws.every(w => ps && w[0] === '[') || (ps && cmd.ws.at(-1).endsWith('=') && !cmd.call && (at.key || PS_NO.test(cmd.ws[0])));
  /** what stands at i, no blank and no redirection */
  function step() {
    const ch = text[i], last = cmd.ws.at(-1);
    // behind a }, ), fi, )) or ]] a word is the shell's own again (`} else`, `fi done`)
    if (!ps && /[^;&|)\n]/.test(ch) && (cmd.list || last === '((' || (last === ']]' && cmd.ws[0] === '[['))) cut(';');
    const first = starts();
    if (ch === '\n') { i++; bodies(); if (!(ps && goesOn())) cut(';'); }
    else if (/[<>]/.test(ch) && text[i + 1] === '(') { i += 2; cmd.ws.push(sub(OPEN)); }
    else if (/[;&|]/.test(ch)) operator();
    else if (ch === ')' || (ps && ch === '}')) closing(ch);
    else if (ps && ch === '{') { i++; script(); }
    else if (ch === '(' && at.pattern) i++;
    else if (ch === '(' && !ps) paren(first);
    else {
      const from = i, w = word();
      if (i === from) i++;
      else if ((first || at.pattern) && w === at.end) at.over = true;
      else if (first && !at.pattern) head(w);
      else cmd.ws.push(w);
    }
  }
  /** the commands up to `end`, more: what else to know of the list */
  function commands(end, more) {
    const was = at, { out } = at = { out: [], end, fn: null, pattern: end === 'esac', body: true, over: false, ...more };
    cmd = fresh(';');
    while (i < text.length && !at.over) if (!between()) step();
    cut(';');
    at = was;
    return out;
  }
  return commands(null);
}

// ---------- the names a text sets ----------
const SET = /^([A-Za-z_]\w*)((?:\[[^]*?\])?\+?)=([^]*)$/, DECL = /^(export|declare|typeset|local|readonly)$/, LOCAL = /^(local|declare|typeset)$/;
/** the variables a command sets for the rest of the text, [name, word], when that is all it does; else null (FOO=1 cmd sets FOO for cmd alone). What D+=x and D[1]=x make of D nobody can tell.
 *  fn: in a function, where `local D` empties D */
function assigned(ws, fn) {
  const own = DECL.test(ws[0]) ? ws.slice(1).filter(w => !w.startsWith('-')) : ws, set = own.map(w => SET.exec(w) ?? (fn && LOCAL.test(ws[0]) && /^\w+$/.test(w) ? [w, w, '', ''] : null));
  return set.length && set.every(Boolean) ? set.map(m => [m[1], m[2] ? '$' : m[3]]) : null;
}
// PowerShell: a statement that begins like this is no command, but the value it assigns can be one. Its words one per line: PS_TO: whatever stands left of the = ($a, $b or $x.y or
// $env:X; a foreach writes $x in ...), 1 the value: a command, a string, an expression (none: a {...}). PS_ONE: one variable and no += or the like, 1 a [type], 2 the name. PS_ITEM: a value that
// can be read: one string, one variable, a number
const PS_ITEM = /^(\uE101[^\uE101-\uE106]*\uE101|\$\{?(env:)?\w+\}?|\d+)$/i;
const PS_NO = /^[$[@\uE101\uE104]/, PS_TO = /^(?:\$[\w:{}]+\nin\n|(?:[^=\uE102-\uE106]|[\uE102-\uE104][^\uE106]*\uE106)*=\n?)([^]*)$/i, PS_ONE = /^(?:(\[[^=]*\])\n?)?\$\{?(?:(?:script|global|local|private):)?(\w+)\}?\n?=/i;
// PowerShell's parameters whose value is no path: -ErrorAction Stop, -Filter *.log
const VALUED = /^-(errora\w*|ea|errorv\w*|ev|warninga\w*|wa|warningv\w*|wv|informationa\w*|infa|informationv\w*|iv|outv\w*|ov|outb\w*|ob|pipelinev\w*|pv|filt\w*|inc\w*|exc\w*|str\w*|sta\w*|att\w*|cred\w*|dep\w*)$/i;
/** a command's words as it gets them: each as it reads there, and an unquoted variable is as many as it holds. unknown: what stands for one that nobody can tell */
export const asRead = (ws, sh, unknown = w => w) => ws.flatMap(w => {
  const one = expand(w, sh), all = one ? null : expand(w, sh, 'value');
  if (one?.length === 1) return one[0] || w.includes(EDGE) ? [EDGE + one[0] + EDGE] : [];
  return all?.length === 1 ? plain(all[0]).split(/\s+/).filter(Boolean).map(t => hide(t, sh.ps)) : [unknown(w)];
});
/** a command's words without the values of such parameters */
export const noValues = (ws, sh) => (sh.ps ? ws.filter((w, k) => !(k && VALUED.test(plain(ws[k - 1])))) : ws);
// the names a shell sets itself or holds fast, whatever the text or the environment says
const ITS = { sh: /^(PWD|OLDPWD|_|REPLY|MAPFILE|COPROC|OPTARG|OPTIND|E?UID|PPID|GROUPS|S?RANDOM|SECONDS|LINENO|FUNCNAME|DIRSTACK|PIPESTATUS|EPOCH\w*|BASH\w*)$/,
  ps: /^(_|args|input|this|foreach|switch|matches|pwd|home|host|pid|error|null|true|false|shellid|lastexitcode|stacktrace|myinvocation|executioncontext|ps\w*)$/i };
// commands that run another one, with their short options that take the next word, and the long ones that do
const WRAP = { sudo: 'CDghpRrTtUu', doas: 'uC', command: '', nohup: '', setsid: '', winpty: '', busybox: '', time: 'fo', timeout: 'ks', exec: 'a', env: 'CSu', builtin: '', xargs: 'adEILnPs', nice: 'n', ionice: 'cn', stdbuf: 'ioe' };
const LONG = /^--(signal|kill-after|adjustment|unset|chdir|max-(args|procs|chars)|arg-file|delimiter|user|group|output|input|error|class(data)?|format)$/;
const takesNext = (w, letters) => LONG.test(w) || (/^-[^-]/.test(w) && [...w.slice(1)].findIndex(c => letters.includes(c)) === w.length - 2);   // -n 1 and -0n 1, but not -n1
/** a command's words past what stands before its program: names = the variables set for it alone, bare = `env -i` or `env -u X`: nobody can tell what environment it gets.
 *  dot = PowerShell's `. cmd`. What xargs adds is one more word nobody can tell, and so is each {} of its -I {}. sh: a variable where a program is due ($GIT push) is read, its words are
 *  words of the command */
function unwrap(ws, sh) {
  const names = [], more = [];
  for (let by = 'command', bare = false, dot = false; ; ws = ws.slice(1)) {
    const [line, other] = (sh && !sh.ps && ws[0]?.startsWith('$') && expand(ws[0], sh, 'value')) || [];
    if (line !== undefined && other === undefined) ws = [...clear(line).split(/\s+/).filter(Boolean).map(w => hide(w)), ...ws.slice(1)];
    const m = SET.exec(ws[0] ?? ''), w = plain(ws[0] ?? ''), name = base(w);
    if (m) names.push(m[1]);
    else if (w.startsWith('-') || (by === 'timeout' && /^[\d.]+[smhd]?$/.test(w))) {
      const next = takesNext(w, WRAP[by]), put = by === 'xargs' && /^(?:-\w*?I|--replace=)([^]*)$/.exec(w);
      bare ||= by === 'env';
      if (next) ws = ws.slice(1);
      if (put) { const it = put[1] || plain(ws[0] ?? '') || '{}'; more.length = 0; ws = ws.map(x => [it, hide(it)].reduce((s, m) => s.split(m).join(`${ANY}(xargs)`), x)); }
    }
    else if (Object.hasOwn(WRAP, name)) { by = name; if (name === 'xargs') more.push(`${ANY}(xargs)`); }
    else if (sh?.ps && w === '.' && ws[1]) dot = true;
    else return { ws: ws.length ? [...ws, ...more] : ws, names, bare, dot };
  }
}
// in `sh` a variable set before one of these stays set
const STAYS = /^(:|\.|source|eval|exec|export|readonly|set|shift|times|trap|unset|break|continue|return|exit)$/;
const each = function* (list) { for (const x of list) { yield x; for (const l of [...x.subs, ...(x.list ? [x.list] : [])]) yield* each(l); } };
const WORDS = /[A-Za-z_]\w*/g, LOOPED = 1000;
/** the names a text sets -> how often. An assignment counts wherever it stands, in a loop, an eval or a quoted script; 2 = in a way nobody can follow, LOOPED = by the list of a loop. ANY = a
 *  name nobody can tell: it can be each of them */
const namesIn = (text, tree, ps) => (ps ? setInPs(text) : setInSh(text, tree));
function setInPs(text) {
  const n = new Map(), add = (k, by) => n.set(k, (n.get(k) ?? 0) + by);
  // $env:X = ..., Set-Item Env:X, [Environment]::SetEnvironmentVariable('X'
  for (const m of text.matchAll(/\$\{?env:(\w+)\}?\s*[-+*/%]?=(?!=)|(?<!\$\{?)\benv:[\\/]?(\w+)|SetEnvironmentVariable\(\s*['"]?(\w+)/gi)) add(m[1] ?? m[2] ?? m[3], 2);
  // its variables (kept as $name): 1 = by one $x = ... and in no other way. What takes a variable by its name (Set-Variable, sv, variable:x, -OutVariable) can mean any of them
  const any = /\bvariable:/i.test(text) || /(?<!environment)variable|\b(sv|nv|rv|clv)\s|\s-((out|err|warn|info|pipe)\w*|[eiopw])v|\btee\b.*\s-v/i.test(text.replace(/"(?:`[^]|[^"`])*"|'[^']*'/g, '""')), own = (s, by) => { for (const w of s.match(/\w+/g) ?? []) add(`$${w.toLowerCase()}`, any || ITS.ps.test(w) ? 2 : by); };
  for (const m of text.matchAll(/\$\{?(?:\w+:)?(\w+)\}?\s*[-+*/%?]*=(?!=)/g)) own(m[1], 1);
  for (const m of text.matchAll(/\b(?:param|(?:function|filter)\s+[\w:-]+)\s*\(([^{]*)/gi)) own(m[1], 2);
  for (const m of text.matchAll(/((?:\$[\w:{}]+\s*,\s*)+)\$[\w:{}]+\s*=/g)) { own(m[1], 2); for (const w of m[1].match(WORDS)) add(w, 2); }   // $a, $env:B = ...
  for (const m of text.matchAll(/(?:foreach\s*\(\s*\$|\[ref\]\s*\(?\$|\bdata\s+)(\w+)/gi)) own(m[1], /^f/i.test(m[0]) ? LOOPED : 2);
  return n;
}
function setInSh(text, tree) {
  const n = new Map(), add = (k, by) => n.set(k, (n.get(k) ?? 0) + by), all = s => { for (const w of s.match(WORDS) ?? []) add(w, 2); };
  const list = [...each(tree)], fns = new Set(list.map(x => x.fn)), bare = text.replace(/\\\n|\$(?=["'])|["'\\]/g, '');   // D"="x sets D too
  for (const m of bare.matchAll(/(?<![\w$.:/-])([A-Za-z_]\w*)(?:\[[^\]\n]*\])?\+?=(?!=)/g)) add(m[1], 1);
  for (const m of bare.matchAll(/(?<![\w$.:/-])(?:for|select|coproc)\s+([A-Za-z_]\w*)|\$\{(\w+):?=|(?<!\$)\{(\w+)\}[<>]/g)) add(m[1] ?? m[2] ?? m[3], /^[fs]/.test(m[0]) ? LOOPED : 2);   // ${D:=x} sets it, and so does exec {D}>file
  for (const x of list) {
    const { ws, names } = unwrap(x.ws), [name = '', ...a] = ws.map(plain), opts = a.filter(w => /^[-+]/.test(w)).join(' ');
    if (name && !STAYS.test(name) && !fns.has(name)) for (const k of names) add(k, -1);
    // +x hides a variable from the programs, -g reaches out of a function, -u and the like change the value
    if (/^(read|mapfile|readarray|getopts|unset|let|wait)$/.test(name) || (DECL.test(name) && /\+|-[rx]*[^-rx\s]/.test(opts))) all(a.join(' '));
    if (name === 'printf' && opts.startsWith('-v')) all(/^-v\s*(\w*)/.exec(a.join(' '))?.[1] ?? '');
    if (LOCAL.test(name) && /-\w*n/.test(opts)) add(ANY, 2);   // -n gives a variable a second name, and any can change through it
  }
  return n;
}

// ---------- what a word stands for ----------
// a variable or a $(command) in a word: 1 its $ (DQ: in double quotes), 2 or 3 its name, 4 the :? that ends the command when it is empty; 5 how the command opens, 6 its words
// PowerShell: env:NAME is the environment, any other name a variable; one with a : behind it, or outside quotes a . [ or (, is more than its value
const PART = { sh: /([$\uE100])(?:(\w+)|\{(\w+)(:\?)?\})|([\uE102-\uE104])([^\uE106]*)\uE106/g, ps: /([$\uE100])(?:((?:env:)?\w+)(?![\w:]|(?<=\$(?:env:)?\w+)[.[(])|\{((?:env:)?\w+)\}())|([\uE102-\uE104])([^\uE106]*)\uE106/gi };
/** what a variable can hold: [values], null = nobody can tell. In PowerShell only $env:NAME is the environment, and there Windows takes a name in any case; Git Bash's $tmpdir is not TMPDIR */
function held(name, sh) {
  if (sh.vars.has(ANY)) return null;
  if (sh.ps && !/^env:/i.test(name)) { const k = `$${name.toLowerCase()}`; return sh.vars.has(k) ? sh.vars.get(k) ?? null : k === '$pwd' ? sh.cwd : k === '$pid' ? [NUMBER] : null; }
  name = name.replace(/^env:/i, '');
  const same = sh.ps && WIN ? k => k.toUpperCase() === name.toUpperCase() : k => k === name, own = [...sh.vars.keys()].find(same);
  if (!sh.ps && ITS.sh.test(name)) return own !== undefined ? null : name === 'PWD' ? sh.cwd : /^(S?RANDOM|SECONDS|EPOCHSECONDS|E?UID|PPID)$/.test(name) ? [NUMBER] : null;
  if (own !== undefined) return sh.vars.get(own);
  const v = sh.env?.[Object.keys(sh.env).find(same)];
  return v ? [!sh.ps && WIN && /^(TEMP|TMP|TMPDIR|HOME)$/.test(name) ? v.replace(/\\/g, '/') : v] : null;   // Git Bash turns these four into its own spelling: a second shell would take a \ for an escape
}
/** the home folder: what a ~ is, and where a bare cd goes; null = the text sets HOME */
const homeOf = sh => (sh.vars.has('HOME') ? null : os.homedir());
/** the folder of the repository a folder belongs to, null = none */
const repoOf = d => (fs.existsSync(path.join(d, '.git')) ? d : path.dirname(d) === d ? null : repoOf(path.dirname(d)));
/** what a $(command) prints, where the text tells it: the folder it stands in, the same path in another form, a folder just made ('' when that failed), a folder and a name below it, a number */
function told(words, sh) {
  const [cmd, ...rest] = words.split(GAP), opts = rest.map(plain).filter(w => w.startsWith('-')), args = rest.filter(w => !plain(w).startsWith('-')), name = base(plain(cmd));
  if (sh.ps) {
    const parts = name === 'join-path' && args.length === 2 && opts.every(o => /^-(path|childpath)$/i.test(o)) && !/[,@]/.test(words) ? args.map(w => expand(w, sh)) : [null];   // PowerShell 5 fails on a third
    return parts.every(Boolean) ? parts.reduce((a, b) => a.flatMap(x => b.map(y => `${x}/${y}`))) : null;
  }
  if (name === 'cygpath' && args.length === 1 && opts.every(o => /^-[umwlds]+$/.test(o))) return expand(args[0], sh);
  if (name === 'pwd' && !args.length) return sh.cwd;
  if (words.split(GAP).map(plain).join(' ') === 'git rev-parse --show-toplevel') { const tops = sh.cwd?.map(repoOf) ?? [null]; return tops.includes(null) ? null : tops; }
  if ((name === 'date' && /^(-u )?\+[^/\\]*$/.test(rest.map(plain).join(' '))) || (name === 'seq' && !opts.length)) return [NUMBER];
  const here = args[0] === undefined || opts.some(o => o.includes('t')), made = name === 'mktemp' && args.length < 2 && opts.every(o => /^-[dqut]+$/.test(o)) ? expand(here ? `${DQ}TMPDIR/${args[0] ?? 'tmp.X'}` : args[0], sh) : null;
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
/** what can stand where a word w has a variable or a $(command) (m: PART's match): [values], null = nobody can tell */
function values(m, w, sh) {
  if (!m[5]) return held(m[2] ?? m[3], sh)?.filter(v => v || !m[4]);
  return (sh.ps ? m[5] !== PAREN || m[0] !== w : m[5] === PAREN) ? null : told(m[6], sh)?.map(plain);   // bash's NAME=(a list); PowerShell's (expression) is a path only when it is the whole word
}
/** a word -> every text it can stand for (its live pattern characters stay marked: plain() ends that), null = nobody can tell. how: '' = a word of a command; 'value' = an assignment's,
 *  which is not split; 'text' = what another shell will read (texts) */
export function expand(word, sh, how = '') {
  if (how === 'text') word = word.replace(/[$\uE100]\uE101[^\uE101]*\uE101/g, `${ANY}…`);   // the source of a value nobody can tell is for the reader of a refusal: a quote in it is none in the text
  const home = s => (homeOf(sh) === null ? s : s.replace(/^~(?=$|[\\/])/, hide(homeOf(sh), sh.ps)));   // PowerShell's commands read a ~ that comes out of quotes or a variable too: it is not hidden there
  let all = [''], at = 0;
  for (const m of word.matchAll(PART[sh.ps ? 'ps' : 'sh'])) {
    const quoted = m[1] === DQ || m[5] === OPENQ, vs = values(m, word, sh);
    const split = !sh.ps && !quoted && !how && (sh.vars.has('IFS') || vs?.some(v => /\s/.test(v)));   // without quotes the shell makes several words of it, at blanks or where IFS says
    const put = v => (quoted || sh.ps ? hide(v, sh.ps) : v.replace(/[$`{},~]/g, c => hide(c)));   // a star in a value is a pattern still, its braces and ~ are not
    const add = xs => all.flatMap(a => xs.map(x => a + word.slice(at, m.index) + x));
    let next = vs?.length && !split ? uniq(add(vs.map(put))) : null;
    if (!next || next.length > 64) next = add([ANY + (how === 'text' && m[5] ? '…' : hide(plain(m[0]).replace(/^\$/, ''), sh.ps))]);
    all = next; at = m.index + m[0].length;
  }
  all = uniq(all.map(a => home((a + word.slice(at)).split(EDGE).join(''))));
  if (how === 'text') return all.map(a => a.replace(/[$`\uE100]/g, ANY));
  return (sh.ps && /^@\w/.test(word)) || all.some(a => /^~|[$`\uE100\uE102-\uE106\uE200]/.test(a)) ? null : all;   // PowerShell's @name (it holds words) and another user's ~name are not read
}
/** the texts a word hands to another shell (bash -c "...", eval, a heredoc): this shell puts its values in before that one reads them, so no quote in the text hides one */
const texts = (word, sh) => expand(word, sh, 'text').map(clear);
export const PATTERN = /[*?[{]/;
/** a path as the shell spells it -> as Node reads it: Git Bash's /c/x is C:/x, its /tmp the machine's temp folder whatever TEMP the run has;
 *  null = nobody can tell (C:x, and PowerShell's drives that are none, HKCU: or FileSystem::) */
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
  return uniq(vs.flatMap(v => (from ?? ['']).map(d => path.resolve(d, plain(v)))));
}

// ---------- the walk ----------
const PS = /^(powershell|pwsh|cmd)$/, SH = /^(sh|bash|zsh|dash)$/;
/** the text a command hands to a shell of its own, as a word, else null: bash -c, powershell -Command, cmd /c. Windows PowerShell takes the first word that is no option for it too */
function script(name, ws) {
  const opt = SH.test(name) ? /^-\w*c\w*$/ : name === 'cmd' ? /^\/\/?[ck]$/i : PS.test(name) ? /^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i : null, i = opt ? ws.findIndex((w, k) => k > 0 && opt.test(plain(w))) : -1;
  if (i < 0 && /^(powershell|pwsh)$/.test(name)) for (let k = 1; k < ws.length; k++) {
    const w = plain(ws[k]);
    if (/^-(f(i(l(e)?)?)?|e|ec|en\w*)$/i.test(w)) return null;   // a script file, or a text in base64
    if (!w.startsWith('-')) return ws.slice(k).join(' ');
    if (/^-(ex\w*|ep|v\w*|psc\w*|in\w*|o\w*|w\w*|conf\w*)$/i.test(w)) k++;
  }
  return i > 0 && i + 1 < ws.length ? ws.slice(i + 1).join(' ') : null;
}
/** find, rsync and robocopy delete too: what that amounts to, as lists of commands. '*' = all there is below a folder, '…' = what a find looks for by name: a name nobody gives a folder,
 *  for `find .. -name y` must not read as the run's own worktree when that is called y */
function amounts(name, ws) {
  const a = ws.map(plain), cmd = (ws, op = ';') => ({ op, ws, subs: [], docs: [] }), empty = dirs => dirs.map(d => [cmd(['rm', '-r', `${d}/*`])]);
  if (name === 'robocopy') return a.some(w => /^\/\/?(mir|purge)$/i.test(w)) ? empty([/^\/\/?\w+(:|$)/.test(a[1]) ? '$' : ws[2] ?? '$']) : [];   // from, to, then the rest
  if (name === 'rsync') return a.some(w => /^--del/.test(w)) ? empty(ws.filter((w, i) => i && !a[i].startsWith('-')).slice(1)) : [];
  const test = name === 'find' ? a.findIndex((w, i) => i && /^(-[a-z]|[(!])/.test(w)) : -1;
  if (test < 0) return [];
  // the folders stand before its first test; none = where it runs
  const below = a.some(w => /^-i?(name|path|regex|wholename)$/.test(w)) ? '/…' : '/*', from = ws.slice(1, test).filter((w, i) => !a[i + 1].startsWith('-'));
  // an rm goes as deep as the find does, whatever its own flags are; -execdir runs in the folder of what it found
  const acts = a.flatMap((w, i) => (w === '-delete' ? [[['rm', '{}']]] : /^-(exec|ok)(dir)?$/.test(w) ? [[ws.slice(i + 1, a.findIndex((e, k) => k > i && /^[;+]$/.test(e))), w.endsWith('dir')]] : []));
  return (from.length ? from : ['.']).flatMap(d => acts.map(([[prog = '', ...rest], near]) => {
    const found = near ? '…' : d + below, x = cmd([prog, ...(base(plain(prog)) === 'rm' ? ['-r'] : []), ...rest.map(w => ['{}', hide('{}')].reduce((s, it) => s.split(it).join(found), w))], near ? '&&' : ';');
    return near ? [cmd(['cd', `${d}/…`]), x] : [x];
  }));
}
/** PowerShell: the words a pipe gives to the delete at n: what the Get-ChildItem at its head finds in its folders, when it hands on what it found and not a name or another property of it. With
 *  -Recurse that goes as deep as a delete with it */
function fed(list, n) {
  const words = x => (x?.ws ?? []).map(plain), is = (x, re) => re.test(words(x)[0] ?? ''), some = (x, re) => words(x).slice(1).some(w => re.test(w));
  let k = n - 1;
  while (is(list[k], /^(where-object|where|\?|sort-object|sort)$/i) || (is(list[k], /^select(-object)?$/i) && !some(list[k], /^-e|^[^-\d]/i))) k--;
  if (!is(list[k], /^(get-childitem|gci|ls|dir)$/i) || some(list[k], /^-n/i)) return [`${ANY}(what the pipe gives)`];
  // each word that is no option is taken for a folder, a filter too: one more that has to be the run's own. None: the folder it stands in
  const dirs = noValues(list[k].ws.slice(1), { ps: true }).map(w => w.replace(/^-[lp]\w*:/i, '')).filter(w => !/^-\w/.test(plain(w))).join(',').split(',').filter(plain);
  return [...(some(list[k], /^-r(e(c(u(r(s(e)?)?)?)?)?)?$/i) ? ['-Recurse'] : []), (dirs.length ? dirs : ['.']).map(d => `${d}/${k < n - 1 || some(list[k], /^-(filt\w*|inc\w*)$/i) ? '…' : '*'}`).join(',')];
}
/** cmd: can a command begin at any word behind this one? Behind `if exist x`, `for ... do`, call and start */
const later = (x, name) => !!(x.any || x.word) || /^(call|start)$/.test(name);
// programs that take a heredoc as text; any other may run it. And what can run a text that went into a file or a variable: a shell, or a script by its name
const READER = /^(cat|tee|python[\d.]*|py|node|git|gh)$/, TEXT = /\.(md|txt|json|ya?ml|toml|csv|log|html?|css|[cm]?[jt]sx?|py|rs)$/i, RUNNER = /^(sh|bash|zsh|dash|powershell|pwsh|cmd|ssh|eval|source|chmod|make)$|\.(sh|bash|ps1|cmd|bat)$/;
/** does it only read a file it names, or put it in the repository? */
const looks = (name, ws) => /^(ls|cat|tee|head|tail|wc|grep|rg|sed|diff|stat|file|touch|echo|printf|shellcheck)$/.test(name) || (name === 'git' && ws.some(w => /^(add|commit|diff|status|log|show|mv|rm|restore|checkout)$/.test(plain(w))));
/** `cmd || exit`: what follows runs only where cmd went well */
const leaves = x => { const last = x.kind === '{' ? x.list.at(-1) : x; return !!last && (last === x || last.op === ';') && /^(exit|return|break|continue)$/.test(last.ws[0] ?? ''); };
/** does it set a variable whose name nobody can tell? export "$X=...", read A$X, printf -v "$X"; PowerShell's Set-Item "env:$X", SetEnvironmentVariable($X */
function nameless(name, ws, ps) {
  if (ps) return !/^(get|test)-|^(gi|gci|gc|ls|dir|cat)$/.test(name) && ws.some(w => /^env:([^]*\$|[\\/]?$)|setenvironmentvariable\(\$/i.test(plain(w)));
  const a = ws.slice(1), named = DECL.test(name) || /^(read|mapfile|readarray|unset)$/.test(name) ? a : name === 'printf' && a[0]?.startsWith('-v') ? a.slice(0, 2) : [];
  return named.some(w => /^(-v)?(\w*[$\uE102]|[\w\uE101]+[\uE100\uE103])/.test(w));
}
// a delete or a move may take away a folder that is there now
const TAKES = /^(rm|rmdir|rd|ri|del|erase|remove-item|mv|mi|move|move-item|ren|rename-item)$/;
const isDir = d => { try { return fs.statSync(d).isDirectory(); } catch { return false; /* none there, or one it may not see: the cd can fail */ } };
/** what a shell knows when a text begins: its folder and its environment (null = unknown), PowerShell or not; disk.same: nothing was deleted or moved yet, so the folders of now are there */
export const shell = ({ cwd = null, env = {}, ps = false } = {}) => ({ ps, env: { ...env }, cwd: cwd ? [path.resolve(cwd)] : null, vars: new Map(), loops: new Set(), disk: { same: true }, work: { n: 0 } });

// a line whose functions and loops make this many commands (the longest of 65,893 real ones makes 326) is followed no further: what was read before is not read again, and the folder
// the shell stands in after that is one nobody can tell
const MANY = 5000;
/** every command a text runs, in its order: { name: its program (a variable that holds one is read), ws: its words past what stands before the program, sh: { ps, env, cwd: the folders it can
 *  stand in, vars: name -> what the text's own variables can hold, loops: the names a loop sets } } */
export function* runs(text, from, inner = false) {
  const tree = read(text, from.ps), own = namesIn(text, tree, from.ps), log = [], dirs = [], fns = new Map(), bodies = [], walked = new Set(), lists = new Map();
  const sh = { ...from, fn: null, given: null, vars: new Map([...from.vars, ...[...own].filter(([, n]) => n > 0).map(([k]) => [k, null])]), loops: new Set(from.loops) };
  let docs = [], started = inner, deep = 0;   // the heredocs, and whether anything here could run what one of them wrote; how deep an eval or a function call stands in others
  const called = w => (sh.ps ? w.toLowerCase() : w);   // a function's name as fns has it
  // the words a function was called with, its "$@" and $1 ... $9; null = nobody can tell them, and so it is where a shift or a `set --` moves them
  const moved = /\bshift\b|\bset\s+(--|[^-+\s])/.test(text);
  const hand = given => { sh.given = given; for (let k = 1; k < 10; k++) { const w = given?.[k - 1]; sh.vars.set(`${k}`, !given || w?.startsWith(ANY) ? null : [w ? plain(w) : '']); } };
  const once = t => lists.get(t) ?? lists.set(t, read(t, sh.ps)).get(t);   // the same commands for the same text: two traps that set each other would be new to walk each time
  const tired = () => sh.work.n > MANY;
  /** a text that runs in this shell (an eval's, a trap's) -> its commands. What it sets in a way nobody can follow counts from here on */
  const here = t => { for (const [k, n] of namesIn(t, once(t), sh.ps)) if (n > 1) { own.set(k, 2); sh.vars.set(k, null); } return once(t); };
  const blank = (names = []) => new Map([...sh.vars.keys(), ...names].map(k => [k, null]));
  // a name whose assignment may not have run holds what it held before: the environment's value, or nothing (PowerShell has no ${D:?} for that: unknown)
  const doubt = k => { const v = sh.vars.get(k); if (v) sh.vars.set(k, sh.ps || !sh.env ? null : uniq([...v, sh.env[k] ?? ''])); };

  function* walk(list) {
    let seen, loose, sure;   // of one && chain: every folder a failure can leave the shell in, the names that may then not be set, and whether all of it surely went well
    const begin = () => { seen = sh.cwd; loose = []; sure = true; }, over = () => { sh.cwd = seen; loose.forEach(doubt); begin(); };
    begin();
    for (const [n, x] of list.entries()) {
      sh.work.n++;
      const apart = !sh.ps && (x.kind === '(' || x.op === '|' || x.piped), stays = x.op === '||' && !apart && leaves(x) ? { cwd: sh.cwd, vars: new Map(sh.vars) } : null;
      if (x.op !== '&&') over();
      const { cwd, vars, env } = sh, at = log.length, d = docs.length;
      yield* within(x);
      const well = x.list ? yield* block(x) : yield* one(sh.ps && x.op === '|' ? { ...x, fed: fed(list, n) } : x, d), set = log.slice(at);
      if (apart) Object.assign(sh, { cwd, vars, env });   // a shell of its own: where it went ends with it
      sure &&= well && !x.not && x.op !== '||';
      if (apart || x.list || x.not || x.op === '||') set.forEach(doubt); else if (!sure) loose.push(...set);
      seen = sure ? sh.cwd : either(seen, sh.cwd);
      if (x.not || x.op === '||') sh.cwd = seen;
      if (stays) { Object.assign(sh, stays); begin(); }
    }
    over();
  }
  /** the commands that stand in one command's words. They run before it, and a foreach of PowerShell sets its name for them */
  function* within(x) {
    const each = sh.ps && /^foreach$/i.test(x.word ?? '') && /^\$\w+$/.test(x.subs[0]?.[0]?.ws[0] ?? '') ? loop(x.subs[0][0].ws) : null;
    yield* round(x.subs, x.subs.some(s => s.loop), inside);
    if (each) sh.vars.set(each, null);
  }
  // the commands in a $(...); PowerShell's (...) stands in the same shell, and so does a {...} that is not far
  function* inside(list) {
    const { cwd, vars, env } = sh, at = log.length;
    if (list.far) { sh.vars = blank(); bodies.push(list); }   // it may run later, from another folder
    yield* round([list]);
    if (!sh.ps) Object.assign(sh, { cwd, vars, env }); else if (list.far && sh.env === env) sh.vars = vars;
    log.slice(at).forEach(doubt);
  }
  /** the name a loop sets, holding what its list says from here on: for d in a b, foreach ($d in 'a', 'b'). A number of {1..3} or 1..3 is a name like any other; unknown when anything else sets
   *  it too, and for a select, which leaves it empty at a wrong answer. PowerShell's list can be an expression or a command: only strings, numbers and variables are read */
  function loop([w = '', by = '', ...list]) {
    const name = sh.ps ? w.toLowerCase() : w, all = sh.ps ? list.join('').replace(/^@?\uE104([^]*)\uE106$/, '$1').replaceAll(GAP, '').split(',') : list.flatMap(braces);
    const vs = all.flatMap(w => (/^\{?-?\d+\.\.-?\d+\}?$/.test(plain(w)) ? [NUMBER] : (sh.ps ? !PS_ITEM.test(w) : PATTERN.test(w)) ? [null] : asRead([w], sh, () => null)));
    sh.vars.set(name, /^in$/i.test(by) && own.get(name) % LOOPED === 0 && !vs.includes(null) ? vs.map(plain) : null);
    sh.loops.add(name.replace(/^\$/, ''));
    return name;
  }
  /** lists that may run or not. A loop goes round until it leads to no folder it has not been in and its environment is the same */
  function* round(lists, loop, how = walk) {
    for (let more = true; more;) { const { cwd, env } = sh; for (const l of lists) yield* how(l); sh.cwd = tired() ? null : either(cwd, sh.cwd); more = loop && (String(sh.cwd) !== String(cwd) || sh.env !== env); }
  }
  function* block(x) {
    const head = /^(for|select)$/.test(x.kind) ? x.list[0] : null, body = head ? x.list.slice(1) : x.list;
    if (head) for (const s of head.subs) yield* inside(s);
    const each = head && /^\w+$/.test(head.ws[0]) ? loop(x.kind === 'for' ? head.ws : head.ws.slice(0, 1)) : null;   // a for ((...)) has no name
    if (x.fn) { const f = [{ ...x, fn: null }]; fns.set(called(x.fn), f); bodies.push(f); }   // read where it is called
    else yield* round([body], LOOP.test(x.kind));
    if (each) sh.vars.set(each, null);
    keep(x, { name: '', env: sh.env, vars: blank() }, false, docs.length);
    return false;
  }
  /** a command's heredocs, for the end of the text. by: the program that gets them; starts: it can run a text; else what a $(cat <<EOF) among its words holds is no command (mark: how
   *  many heredocs there were before those) */
  function keep(x, by, starts, mark) {
    if (starts) started = true; else docs = docs.filter((d, k) => k < mark || !READER.test(d.name));
    docs.push(...x.docs.map(d => ({ texts: texts(d, sh), cwd: sh.cwd, file: READER.test(by.name), prose: READER.test(by.name) && TEXT.test(plain(x.to ?? '')), ...by })));
  }
  /** the assignments of one command -> true when none can have failed. A mktemp in one can: the name is empty then, and an && chain ends there (not behind export and the like, by) */
  function set(pairs, by) {
    const declared = DECL.test(by);
    let well = true;
    for (const [k, w] of pairs) {
      const vs = own.get(k) === 1 ? expand(w, sh, 'value')?.map(plain) : null, some = declared || !w.includes(CLOSE) ? vs : vs?.filter(Boolean);
      well &&= vs ? some.length === vs.length : !w.includes(CLOSE);
      sh.vars.set(k, some ?? null); log.push(k);
      if (LOCAL.test(by)) sh.fn?.add(k);
    }
    return well;
  }
  /** PowerShell's $name = value -> whether it surely went well. The value of one string, one variable and a Join-Path is known; any other is an expression, or a command, and that runs */
  function* put(value, x, mark) {
    const [, type = '', name = ''] = PS_ONE.exec(x.ws.join('\n')) ?? [], k = `$${name.toLowerCase()}`, ws = value.split('\n'), v = ws[1] ? PAREN + ws.join(GAP) + CLOSE : value;
    const vs = own.get(k) === 1 && !x.piped && /^(\[string\])?$/i.test(type) && (PS_ITEM.test(v) || /^\uE104[^\uE106]*\uE106$/.test(v)) ? expand(v, sh, 'value') : null;
    sh.vars.set(k, vs?.map(plain)); log.push(k);
    return (ws[1] || /^\w/.test(value) ? yield* one({ ...x, ws }, mark) : true) || !!vs;
  }
  /** the words of a command in a function: "$@" is the words the function was called with */
  const handed = ws => (sh.given ? ws.flatMap(w => (/^\$[@*]$/.test(plain(w)) && /[$\uE100]/.test(w) ? sh.given : [w])) : ws);
  /** can a program run a text it was given, or a file? One nobody can tell, a script by its path, or one that starts others */
  const canStart = (known, name, word, ws) => known === undefined || name === '.' || /^\.\.?[\\/]/.test(word) || (!looks(name, ws) && ws.some(w => RUNNER.test(base(plain(w)))));
  /** one simple command, its shell's text with it; mark = how many heredocs there were before its own $(...). Returns whether it surely went well */
  function* one(x, mark) {
    const pairs = assigned(x.ws, sh.fn), line = x.ws.join('\n'), to = sh.ps && !x.call && (x.key || PS_NO.test(line)) && PS_TO.exec(line);
    const value = to ? yield* put(to[1], { ...x, key: false }, mark) : false;
    if (to && !x.key) return value;   // what looks like an entry of a @{...} can be a command too (x@{...} is a word and a block)
    if (pairs) return (sh.fn || x.ws[0] !== 'local') && set(pairs, x.ws[0]);   // outside a function `local` sets nothing
    const { ws: raw, names, bare, dot } = unwrap(handed(x.ws), sh), ws = raw.flatMap(braces);
    if (!ws.length) return false;
    if (x.fed && TAKES.test(base(plain(ws[0])))) ws.push(...x.fed);
    const word = plain(ws[0]), [known, other] = expand(ws[0], sh)?.map(plain) ?? [], name = base(known ?? word), env = bare ? null : sh.env, text = script(name, ws);
    keep(x, { name, env, vars: blank(names) }, canStart(known, name, word, ws), mark);
    if (text !== null) {   // a shell of its own: it sees no variable of this one
      for (const t of texts(text, sh)) yield* runs(t, { ...sh, env, ps: PS.test(name) && name, vars: blank(names) }, true);
      return false;
    }
    yield { name, ws, sh };
    const any = sh.ps === 'cmd' && later(x, name);
    if (known === undefined || other !== undefined || any) yield* inside([{ ws: ws.slice(1), subs: [], docs: [], any }]);   // nobody can tell the program: $SUDO, or an empty $X, runs what stands behind it
    for (const l of amounts(name, ws)) yield* inside(l);
    return yield* changes(name, word, ws, dot || (!sh.ps && name === '.'));
  }
  /** what a command leaves behind in this shell -> whether it surely went well: a folder it went to, what an eval or a function of the text does, variables it may have set (dot: `. x`) */
  function* changes(name, word, ws, dot) {
    const fn = fns.get(called(word)), run = /^(eval|iex|invoke-expression)$/.test(name);
    if (TAKES.test(name) && (name !== 'rm' || sh.ps || ws.some(w => /^(-[^-]*[rRd]|--|\$)/.test(plain(w))))) sh.disk.same = false;   // rm without -r or -d takes no folder away
    if (fn) yield* call([fn], new Set(), sh.ps || moved ? null : asRead(ws.slice(1), sh, w => `${ANY}(${plain(w)})`));   // before the cd: its name may be that
    else if (/^(cd|pushd|push-location|set-location|sl|chdir|popd|pop-location)$/.test(name)) { sh.cwd = go(name, ws); return sh.disk.same && sh.cwd?.length === 1 && isDir(sh.cwd[0]); }
    else if (run) yield* call(texts(ws.slice(1).join(' '), sh).map(here), sh.fn);
    else if (name === 'trap') bodies.push(...texts(ws.slice(1).find(w => w !== '--') ?? '', sh).map(here));   // it runs when the shell ends
    else if (/^(alias|(set|new)-alias|[sn]al)$/.test(name)) bodies.push(...ws.slice(1).map(w => once(`${plain(w).replace(/^\w+=/, '')} ${sh.ps ? '@args' : '"$@"'}`)));   // it runs with any words
    // an eval, a script read in (a .ps1 that is only called changes $env: too) and a name nobody can tell: each may have set any variable
    if (run || (!fn && (dot || /^source$|\.ps1$/.test(name))) || nameless(name, ws, sh.ps)) { sh.vars = blank(); sh.env = null; }
    return false;
  }
  /** a function's body or eval's texts, read where they run. fn: the names that are the function's own (local): behind it nobody can tell them; given: the words it was called with */
  function* call(lists, fn = new Set(), given = null) {
    const was = sh.fn, had = sh.given;
    if (fn !== was && !sh.ps) hand(given);
    if (++deep > 4 || (tired() && lists.every(l => walked.has(l)))) sh.cwd = null;   // too deep to follow, or too often
    else { sh.fn = fn; for (const l of lists) { walked.add(l); yield* walk(l); } }
    deep--; sh.fn = was;
    if (fn !== was && !sh.ps) hand(had);
    if (fn !== was) for (const k of fn) sh.vars.set(k, null);
  }
  /** where a cd leads: every folder it can end in */
  function go(name, ws) {
    if (name.startsWith('pop')) return dirs.pop() ?? null;
    const w = noValues(ws.slice(1), sh).find(k => !(sh.ps ? /^-.|^\/\/?d$/i : /^-./).test(plain(k)));   // cmd's cd /d
    if (name.startsWith('push')) dirs.push(sh.cwd);
    const home = homeOf(sh) && [homeOf(sh)];
    if (w === undefined || plain(w) === '-') return w || name.startsWith('push') ? null : home;
    if ((sh.vars.has('CDPATH') || Object.hasOwn(sh.env ?? {}, 'CDPATH')) && !/^(\.\.?)?(\/|$)/.test(plain(w))) return null;   // a name is looked for in the folders of CDPATH first
    return !w.includes(EDGE) && expand(w, sh)?.includes('') ? either(folders(w, sh), home) : folders(w, sh);   // cd "" stays, a bare empty word is no word: cd goes home
  }

  yield* walk(tree);
  for (const l of bodies) if (!walked.has(l)) yield* call([l]);   // a trap, an alias, or a function that one of these, an xargs or nobody calls
  for (const d of docs) if (!d.prose && (started || !d.file)) for (const t of d.texts) yield* runs(t, { ...sh, file: d.file, env: d.env, cwd: d.cwd, vars: d.vars, ps: PS.test(d.name) && d.name }, true);
}
