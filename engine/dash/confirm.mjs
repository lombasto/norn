// ui-pass S6 (act without fear, RM-b-38): the dashboard's one confirmation and its one result line. confirmAct asks in two lines - what
// the act does, then "can't be undone" or where its undo is - so every ask reads the same; doneLine is what act() (index.html) shows
// after an act instead of a silent redraw: "done: <what>", with an Undo button where the act has an inverse the dashboard already sends.
import { esc } from './cells.mjs';

/** the two lines of a confirmation: `does` (a sentence), then where the undo is or that there is none */
export const confirmText = ({ does, undo }) => `${does}\n${undo ? `Undo: ${undo}.` : "This can't be undone."}`;
/** ask before an act; `ask` is the browser's confirm (a test passes its own) */
export const confirmAct = (c, ask = globalThis.confirm) => !!ask(confirmText(c));

// the acts whose inverse is an act the dashboard already has (no new server route): data-act -> the inverse's data-act + its keys
const UNDO = { 'remote-on': ['remote-off'], 'run-lane-archive': ['lane-undo', 'lane'], 'run-pause': ['run-resume', 'run'], 'pause-half-go': ['pause-resume-all'], 'pause-mode': ['pause-resume-all'] };
/** the Undo of a clicked control's dataset, or null */
export const undoOf = d => { const u = d && UNDO[d.act]; if (!u) return null; const [act, key] = u; return { act, word: 'Undo', project: d.project, ...(key ? { [key]: d[key] } : {}) }; };
/** the result line's html: "done: <what>" plus its Undo button */
export const doneLine = (what, undo = null) => `<span>done: ${esc(what)}</span>${!undo ? '' : ` <button class="lnk" data-act="${esc(undo.act)}"${Object.entries(undo).filter(([k]) => k !== 'act' && k !== 'word').map(([k, v]) => ` data-${k}="${esc(v ?? '')}"`).join('')}>${esc(undo.word)}</button>`}`;
