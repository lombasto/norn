// cw-looks B1 (RM-b-99): engine/dash/icons.mjs, the dashboard's one icon set - the controller window's icons and the page bar's glyphs
// (svg, G) on one 16 x 16 grid. Every icon is one inline SVG coloured by currentColor only (so a pressed button, both grounds and both
// looks colour it), hidden from the reader (its button carries the words); an unknown name is a mistake in the caller, not a blank.
// reads: engine/dash/icons.mjs, engine/dash/shell.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ICONS, icon, svg, G } from '../engine/dash/icons.mjs';

const DASH = path.join(import.meta.dirname, '..', 'engine', 'dash');

test('every icon is one <svg viewBox="0 0 16 16"> hidden from the reader, coloured by currentColor only; an unknown name throws', () => {
  const names = Object.keys(ICONS);
  for (const n of ['min', 'float', 'dock', 'max', 'sliders', 'inbox', 'chat', 'bell', 'up', 'down', 'play', 'done', 'gear', 'undo', 'reload', 'newtab']) assert.ok(names.includes(n), `${n} in the set`);   // cw-scroll B12: Undo's and Reload's; pictures-view S4: the viewer's new-tab link
  for (const n of names) {
    const s = icon(n);
    assert.equal((s.match(/<svg /g) || []).length, 1, `${n}: one svg`); assert.match(s, /^<svg viewBox="0 0 16 16" /, n); assert.match(s, /<\/svg>$/, n);
    assert.match(s, /^<svg [^>]*aria-hidden="true"/, `${n}: aria-hidden`); assert.match(s, /^<svg [^>]*focusable="false"/, `${n}: not a tab stop`);
    assert.match(s, /^<svg [^>]*fill="none"[^>]*stroke="currentColor"[^>]*stroke-width="1.4"[^>]*stroke-linecap="round"[^>]*stroke-linejoin="round"/, `${n}: the house stroke`);
    const colours = [...s.matchAll(/(?:fill|stroke|color)="([^"]*)"/g)].map(m => m[1]).filter(c => !['none', 'currentColor'].includes(c));
    assert.deepEqual(colours, [], `${n}: no colour but currentColor`); assert.doesNotMatch(s, /#[0-9a-f]{3,8}\b|rgba?\(|style=/i, `${n}: no literal colour`);
  }
  assert.match(icon('min', 28), /width="28" height="28"/, 'a size'); assert.match(icon('min'), /width="16" height="16"/, '16 by default');
  assert.throws(() => icon('nope'), /nope/, 'an unknown name throws');
});

test('the page bar\'s glyphs live here: shell.mjs imports svg and G and keeps no copy; the 3 glyphs the bar and the window share are one entry each, the window\'s inbox path stands once', () => {
  const shell = fs.readFileSync(path.join(DASH, 'shell.mjs'), 'utf8');
  assert.match(shell, /^import \{[^}]*\bsvg\b[^}]*\bG\b[^}]*\} from '\.\/icons\.mjs';/m, 'shell.mjs imports them');
  assert.doesNotMatch(shell, /const (svg|G) =/, 'no copy in shell.mjs');
  assert.equal(typeof svg, 'function'); assert.match(svg('<path d="M1 1"/>'), /^<svg viewBox="0 0 16 16" [^>]*aria-hidden="true"[^>]*><path d="M1 1"\/><\/svg>$/);
  for (const [page, name] of [['runs', 'play'], ['tests', 'done'], ['settings', 'gear']]) assert.equal(G[page], icon(name), `G.${page} is icon('${name}')`);
  const src = fs.readFileSync(path.join(DASH, 'icons.mjs'), 'utf8');
  assert.equal(G.inbox, undefined, 'the bar has no Inbox (X2e r1): no G.inbox');   // the window draws icon('inbox') itself
  for (const name of ['inbox', 'play', 'done', 'gear']) { const d = /\bd="([^"]+)"/.exec(ICONS[name])[1]; assert.equal(src.split(d).length - 1, 1, `${name}: its path once in the module`); }
});
