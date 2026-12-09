// RM-a-92 code-use S4 (PLAN-code-use 2 and 5.4, SPEC 6.3): the Code > Map page, one self-contained HTML file - its style (the step
// colours of codemap/scale.mjs as CSS classes, light and dark: the frame's URL says which, `theme=light|dark|system`), the legend that
// is always on screen (pinned to the frame's top; below 640 px without its side notes; an opened area adds its size key and the way back) (the steps in words with their looks, the band key, what is counted: real use on this computer or both, the window, the
// runs, since when, as of when, or "no counts yet"), the tests switch with what it hides, the find field, the embedded MapData
// (codemapdata.mjs) and one inline module script. That script is bundled from the files of lib/codemap/ in FRAME_FILES order by dropping
// their import lines and the word export (so those files use only named top-level exports with unique names and import only each
// other), then frameMain() is called. The CSP meta hashes the final style and script; codemapgraph.mjs serves the page under mapCsp.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { STEP, STEPS, GROUND } from './codemap/scale.mjs';
import { fmX } from './codemap/frame.mjs';

export const FRAME_FILES = ['scale.mjs', 'treemap.mjs', 'pick.mjs', 'frame.mjs'];
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'codemap');
const n0 = n => Number(n).toLocaleString('en-US'), many = (n, w) => `${n0(n)} ${w}${n === 1 ? '' : 's'}`;
const h256 = s => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`;

/** the frame's one script: the files of lib/codemap/ in FRAME_FILES order, import lines and the word export dropped, then frameMain() */
export function frameScript() {
  return FRAME_FILES.map(f => fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r\n/g, '\n').replace(/^import\s[^\n]*\n/gm, '').replace(/^export\s+/gm, '')).join('\n') + '\nframeMain();\n';
}

// the page's colours per theme (the steps come from scale.mjs; the box, band and accent are the mock's in light)
const UI = { light: { ink: '#1d2433', mute: '#5b6475', line: '#d6dbe4', panel: '#ffffff', box: '#f4f6fa', boxline: '#a9b2c3', band: '#5d6b86', accent: '#d9480f', mk: '#111827', mk2: '#ffffff' },
  dark: { ink: '#dfe4ee', mute: '#9aa4b6', line: '#2c3344', panel: '#1a1e29', box: '#1d2230', boxline: '#465068', band: '#8f9bb5', accent: '#ff7a3d', mk: '#f3f5f9', mk2: '#14171f' } };
const vars = t => `--bg:${GROUND[t]};${Object.entries(UI[t]).map(([k, v]) => `--${k}:${v}`).join(';')};${STEPS.map(s => `--s${s}:${STEP[s][t].fill};--k${s}:${STEP[s][t].ink}`).join(';')};--l-2:${STEP[-2][t].line};--l-1:${STEP[-1][t].line};--hatch:${STEP[-1][t].hatch};color-scheme:${t}`;
const STYLE = `:root{${vars('light')}}:root.dark{${vars('dark')}}@media (prefers-color-scheme:dark){:root:not(.light){${vars('dark')}}}
*{box-sizing:border-box}html,body{margin:0;overflow-x:hidden;background:var(--bg);color:var(--ink);font:12px/1.4 system-ui,"Segoe UI",sans-serif}
main{padding:0 8px 10px;max-width:100%}.mute{color:var(--mute)}.mono{font-family:ui-monospace,Consolas,monospace}
#top{padding-top:8px}#pin{position:sticky;top:0;z-index:2;background:var(--bg);padding-top:2px}.head{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:flex-start}
h1{font-size:15px;margin:0 0 2px;font-weight:600}.sub{font-size:12px;overflow-wrap:anywhere}.ctl{margin-left:auto;display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;min-width:0}
.swt{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:5px 10px;border:1px solid var(--line);border-radius:8px;background:var(--panel)}.swt .mute{font-size:11px}
#find{font:inherit;min-width:0;width:220px;max-width:100%;padding:4px 8px;border:1px solid var(--boxline);border-radius:6px;background:var(--panel);color:var(--ink)}
.legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 22px;margin:8px 0 4px;padding:8px 12px;background:var(--panel);border:1px solid var(--line);border-radius:8px}
.lg{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}.lg[hidden]{display:none}.hw{display:inline-flex;align-items:center;gap:5px;font-size:11px}.lg .mute{font-size:11px}
#counted{flex-basis:100%;font-size:11px}#info{min-height:17px;font-size:11px;overflow-wrap:anywhere;padding:0 2px 4px}
.defs{position:absolute;width:0;height:0}#mapwrap{width:100%;overflow:hidden}#map{display:block;max-width:100%}
.box{fill:var(--box);stroke:var(--boxline)}.an{font:600 12px system-ui,"Segoe UI",sans-serif;fill:var(--ink)}.at{font:11px system-ui,"Segoe UI",sans-serif;fill:var(--mute)}
.band{fill:none;stroke:var(--band);stroke-opacity:.5}.band:hover{stroke-opacity:.8}.bk{fill:var(--band);fill-opacity:.5}.bt{font:11px system-ui,sans-serif;fill:var(--ink)}
.blabel{font:12px system-ui,"Segoe UI",sans-serif;fill:var(--mute);paint-order:stroke;stroke:var(--bg);stroke-width:3px;stroke-linejoin:round}.bn{font-weight:600;fill:var(--ink)}
.s0{fill:var(--s0)}.s1{fill:var(--s1)}.s2{fill:var(--s2)}.s3{fill:var(--s3)}.s4{fill:var(--s4)}.s-2{fill:var(--s-2);stroke:var(--l-2);stroke-width:1px}
.s-1{fill:url(#hatch);stroke:var(--l-1);stroke-width:.8px}${STEPS.map(s => `.k${s}{fill:var(--k${s})}`).join('')}.hg{fill:var(--s-1)}.hl{stroke:var(--hatch);stroke-width:2px}
.sq,.tile,.area .box{cursor:pointer}.fade{opacity:.2}.marks{pointer-events:none}.mk{fill:none;stroke:var(--mk)}.mk2{fill:none;stroke:var(--mk2)}.mka{fill:none;stroke:var(--accent)}.mkf{fill:var(--accent)}
.band.dim{stroke-opacity:.15}.bown{fill:none;stroke:var(--accent);pointer-events:none}.blabel.dim{opacity:.45}.own{font-weight:700;fill:var(--accent)}.ext{font:600 11px system-ui,"Segoe UI",sans-serif;fill:var(--accent)}.ext.none{font-weight:400;fill:var(--mute)}
.obox{stroke:var(--l-2);stroke-width:1.5px}.oname{font-size:13px}.tn{font:500 11px system-ui,"Segoe UI",sans-serif;pointer-events:none}.tc{font-weight:400;opacity:.8}.zk{fill:var(--line);stroke:var(--l-2)}
.crumbs{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin:2px 0 4px}.crumbs[hidden],#cap[hidden],.lg[hidden]{display:none}#back{font:inherit;font-size:13px;padding:4px 10px;border:1px solid var(--boxline);border-radius:6px;background:var(--panel);color:var(--ink);cursor:pointer}
#here{font-size:13px}.esc{margin-left:auto;font-size:11px}kbd{font:11px ui-monospace,Consolas,monospace;padding:0 4px;border:1px solid var(--line);border-radius:3px}#cap{font-size:11px;margin-top:4px;overflow-wrap:anywhere}
#split{display:flex;gap:16px;align-items:flex-start}#mapcol{flex:1 1 auto;min-width:0}#panel{flex:none;width:360px;max-width:100%;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px;overflow-wrap:anywhere}#panel[hidden]{display:none}
#panel .k{font-size:11px;color:var(--mute);text-transform:uppercase;letter-spacing:.04em;margin:14px 0 6px}#panel .first{margin-top:0}#panel .path{font:600 14px ui-monospace,Consolas,monospace;word-break:break-all}
#panel .facts,#panel .note{color:var(--mute);margin-top:4px}#panel .heat{display:flex;align-items:center;gap:8px;margin-top:10px}#panel .heat svg{flex:none}#panel .calls{margin-top:4px}
#panel table{width:100%;border-collapse:collapse}#panel td{padding:4px 0;border-bottom:1px solid var(--line)}#panel td.n{text-align:right;font-variant-numeric:tabular-nums;color:var(--mute);padding-left:8px;white-space:nowrap}#panel td.f{font-family:ui-monospace,Consolas,monospace;word-break:break-all}#panel td.h{color:var(--mute)}
#panel details{border:1px solid var(--line);border-radius:6px;margin-top:8px}#panel summary{display:flex;gap:8px;padding:9px 10px;cursor:pointer;font-weight:500;list-style:none}#panel summary::before{content:'›';color:var(--mute);width:10px}#panel details[open] summary::before{content:'⌄'}
#panel summary .c{margin-left:auto;color:var(--mute);font-weight:400;font-size:11px}#panel ol{margin:0;padding:0 10px 8px 30px;max-height:320px;overflow:auto}#panel ol a{color:var(--ink);font-family:ui-monospace,Consolas,monospace;word-break:break-all}
#panel .btns{display:flex;gap:8px;margin-top:16px}#panel .btns button{flex:1;font:inherit;font-weight:500;padding:7px 0;border:1px solid var(--boxline);border-radius:6px;background:var(--panel);color:var(--ink);cursor:pointer}#panel .btns button:first-child{background:var(--ink);color:var(--bg);border-color:var(--ink)}
@media (max-width:900px){#split{flex-direction:column}#panel{width:100%}}
@media (max-width:640px){.legend{gap:4px 12px;padding:6px 8px}.lg .mute{display:none}.ctl{margin-left:0;width:100%}#find{flex:1 1 140px}.esc{margin-left:0}}`;

const sw = s => `<svg class="sw s${s}" width="22" height="14" aria-hidden="true"><rect x="0.5" y="0.5" width="21" height="13" rx="2"/></svg>`;
const item = (s, note = '') => `<span class="hw">${sw(s)}${fmX(STEP[s].word)}</span>${note ? `<span class="mute">${note}</span>` : ''}`;

// the legend's kinds of link of a picked file (its counts here are the frame's: #n-direct, #n-through, #n-imp)
const kw = (svg, w, id = '') => `<span class="hw"><svg width="26" height="16" aria-hidden="true">${svg}</svg>${w}${id ? ` <span id="${id}"></span>` : ''}</span>`;
const PICK_KEY = [kw('<rect class="s4" x="1.5" y="1.5" width="23" height="13"/><rect class="mk2" x="3.75" y="3.75" width="18.5" height="8.5" stroke-width="1.5"/><rect class="mk" x="1.5" y="1.5" width="23" height="13" stroke-width="3"/>', '<b>picked file</b>'),
  kw('<rect class="s0" x="1" y="1" width="24" height="14"/><rect class="mka" x="1" y="1" width="24" height="14" stroke-width="2"/>', 'imports it directly', 'n-direct'),
  kw('<rect class="s0" x="1" y="1" width="24" height="14"/><rect class="mka" x="1" y="1" width="24" height="14" stroke-width="1.5" stroke-dasharray="3 2"/>', 'depends on it through others', 'n-through'),
  kw('<rect class="s2" x="1.25" y="1.25" width="23.5" height="13.5"/><rect class="mk2" x="1.25" y="1.25" width="23.5" height="13.5" stroke-width="2.5"/><rect class="mk" x="1.25" y="1.25" width="23.5" height="13.5" stroke-width="2.5" stroke-dasharray="7 4"/>', 'it imports', 'n-imp'),
  kw('<rect class="s3 fade" x="1" y="1" width="24" height="14"/>', 'faded = no link to it'),
  kw('<rect class="bk" x="6" y="0" width="14" height="16"/><rect class="mkf" x="11.5" y="0" width="3" height="16"/>', 'band that carries its links') + '<span class="mute">(a band with none is faded)</span>'].join('');

/** what the picture counts: real use on the computers (MapData window.where: this one, or both and where the copy ends), the window, the runs, since, as of, each source when there is more than node */
function countedLine(D) {
  if (!D.window.as_of) return 'no counts yet';
  const runs = D.sources.reduce((n, s) => n + s.runs, 0), at = D.window.as_of;
  const src = D.sources.length > 1 || D.sources[0]?.name !== 'node' ? ` · ${D.sources.map(s => `${fmX(s.name)} ${many(s.runs, 'run')}`).join(', ')}` : '';
  return `real use on ${fmX(D.window.where)} · the last ${D.window.days} days · ${many(runs, 'run')}${D.window.since ? ` · counted since ${fmX(D.window.since)}` : ''} · as of ${fmX(at.slice(0, 10))} ${fmX(at.slice(11, 16))} UTC${src}`;
}

/** what the tests switch hides: the areas only the shown view has, the test files, their lines, the bands only the shown view has */
function hides(D) {
  const inHidden = new Set(D.views.hidden.rows.flat()), files = D.step.map((s, i) => (s === -2 ? i : -1)).filter(i => i >= 0);
  if (!files.length) return 'no test files';
  return `hides ${many(D.areas.filter((a, k) => !inHidden.has(k)).length, 'area')}, ${many(files.length, 'file')}, ${n0(files.reduce((n, i) => n + D.lines[i], 0))} lines, ${many(D.views.shown.bands.length - D.views.hidden.bands.length, 'band')}`;
}

/** MapData (codemapdata.mjs) -> { html, csp }: one self-contained page (no network; the CSP meta hashes its one style and its one script) */
export function renderMap(D) {
  // RM-a-95 S3: with the page's own counts (the source browser) browser code is measured: never called there is "never ran", not "no counter"
  const web = D.sources.some(x => x.name === 'browser'), script = frameScript(), csp = `default-src 'none'; style-src ${h256(STYLE)}; script-src ${h256(script)}`;
  const legend = `<div id="legend" class="legend"><div class="lg"><b>Use</b><span class="mute">the share of the runs that called a file:</span>${[1, 2, 3, 4].map(s => item(s)).join('')}</div>
<div class="lg">${item(0, `(no run in the last ${D.window.days} days called it${web ? '; browser code: the page never called it' : ''})`)}</div><div class="lg">${item(-1, `(no counter for it: Rust, Python${web ? '' : ', browser code'})`)}</div>
<div class="lg" id="lg-tests" hidden>${item(-2, '(left out of the counts)')}</div><div class="lg"><b>Bands</b><span id="bandkey"></span><span class="mute">imports between two areas · the importer is above</span></div>
<div class="lg" id="lg-size" hidden><b>Size</b><span id="sizekey"></span><span class="mute">= lines of code</span></div>
<div class="lg" id="lg-pick" hidden>${PICK_KEY}</div>
<div id="counted" class="mute">${countedLine(D)}</div></div><!--legend-->`;
  const json = JSON.stringify(D).replace(/</g, '\\u003c');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Code map</title><style>${STYLE}</style></head><body><main>
<div id="top"><div class="head"><div><h1>Code map</h1><div class="sub mute">imports measured by norn-code at <span class="mono">${fmX(String(D.commit).slice(0, 12))}</span> · <span id="facts"></span> · square = a file · fill = its use · band = imports between two areas · click an area to open it</div></div>
<div class="ctl"><label class="swt"><input type="checkbox" id="tests"> <b>Show tests</b> <span class="mute" id="hides">${hides(D)}</span></label><input id="find" type="search" list="files" placeholder="find a file" aria-label="find a file by name" autocomplete="off" enterkeyhint="go"></div></div>
</div><div id="pin">${legend}
<div id="crumbs" class="crumbs" hidden><button id="back" type="button">‹ All areas</button><span class="mute">/</span><b id="here"></b><span id="herefacts" class="mute"></span><span class="esc mute"><kbd>Esc</kbd> or a click outside the area goes back</span></div>
<div id="info" class="mute" aria-live="polite">hover or tap a square: its file</div></div>
<svg class="defs" width="0" height="0" aria-hidden="true"><defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="hg" width="6" height="6"/><line class="hl" x1="0" y1="0" x2="0" y2="6"/></pattern></defs></svg>
<div id="split"><div id="mapcol"><div id="mapwrap"><svg id="map" role="img" aria-label="Areas of the code, each file a square coloured by its use, and the imports between areas"></svg></div>
<div id="cap" class="mute" hidden></div></div><aside id="panel" aria-label="the picked file" hidden></aside></div><datalist id="files">${D.files.map(f => `<option value="${fmX(f)}">`).join('')}</datalist></main>
<script type="application/json" id="mapdata">${json}</script><script type="module">${script}</script></body></html>`;
  return { html, csp };
}
