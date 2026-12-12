// cw-looks B1 (RM-b-99, LOOK "The icon set" option 1): the dashboard's one icon set - inline SVG on one 16 x 16 grid, one stroke (1.4,
// round ends), coloured by currentColor only, so a pressed button, both grounds and both looks colour an icon with no second drawing;
// nothing is downloaded. ICONS are the controller window's (cwindow.mjs) by name, icon(name) draws one; G are the page bar's, the More
// sheet's and the header's glyphs by page id (shell.mjs), drawn with svg(). The three house glyphs the window shares (play = runs,
// done = tests, gear = settings) are one ICONS entry each, so the window and the nav read as one hand. Every icon is aria-hidden: the
// button it stands in carries the words (its own, or a title and an aria-label).

// the inner markup of each icon by name (F: a filled part; PAGE: the page outline the four places share)
const F = 'fill="currentColor" stroke="none"', PAGE = '<rect x="1.7" y="2.7" width="12.6" height="10.6" rx="1.2"/>';
export const ICONS = {
  // the four places of the window: the outline is the page, the filled block is where the window goes
  min: PAGE + `<rect x="7" y="9.6" width="5.6" height="2" ${F}/>`,
  float: PAGE + `<rect x="7.4" y="6.4" width="5.2" height="5.2" ${F}/>`,
  dock: PAGE + `<path d="M9.6 2.7h3.5a1.2 1.2 0 0 1 1.2 1.2v8.2a1.2 1.2 0 0 1-1.2 1.2H9.6z" ${F}/>`,
  max: PAGE + `<rect x="3.6" y="4.6" width="8.8" height="6.8" ${F}/>`,
  sliders: '<path d="M2 4.5h6.5M12 4.5h2M2 11.5h2M7.5 11.5H14"/><circle cx="10.2" cy="4.5" r="1.7"/><circle cx="5.8" cy="11.5" r="1.7"/>',
  inbox: '<path d="M1.5 9.5h4l1 2h3l1-2h4v4h-13zM1.5 9.5l2-7h9l2 7"/>',   // the house tray: the window's Inbox (its head's button, the sheet's tab)
  chat: '<path d="M2.5 3h11v8H7.2l-2.7 2.6V11h-2z"/>',
  bell: '<path d="M4 11V7.3a4 4 0 0 1 8 0V11l1.3 1.5H2.7zM6.6 14.3h2.8"/>',
  up: '<path d="M4 10l4-4 4 4"/>', down: '<path d="M4 6l4 4 4-4"/>', left: '<path d="M10 4l-4 4 4 4"/>', right: '<path d="M6 4l4 4-4 4"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  send: '<path d="M14 2L2 7.2l4.8 1.9L8.8 14zM14 2L6.8 9.1"/>',
  stop: `<rect x="3.5" y="3.5" width="9" height="9" rx="1" ${F}/>`,
  retry: '<path d="M13 8a5 5 0 1 1-1.5-3.5M11.8 1.6v3.2H8.6"/>',
  undo: '<path d="M3 6.5h6.7a3.3 3.3 0 0 1 0 6.6H6.5M5.8 3.7L3 6.5l2.8 2.8"/>',   // cw-scroll B12: an act taken back, the arrow turning to the left
  // B12: the page loaded again - its outline, the turning arrow of retry inside (retry stands beside it: a send again, not a page again)
  reload: PAGE + '<path d="M11.2 8a3.2 3.2 0 1 1-1-2.3M10.5 4.1v1.9H8.6"/>',
  tick: '<path d="M3 8.6l3.1 3.1L13 4.6"/>',
  done: '<circle cx="8" cy="8" r="6.3"/><path d="M5 8.3l2.1 2.1 4-4.3"/>',   // the house tick in a ring: G.tests
  play: `<path d="M4.5 2.5l9 5.5-9 5.5z" ${F}/>`,   // the house play: G.runs
  pause: '<path d="M5.2 3v10M10.8 3v10" stroke-width="2.2"/>',
  orders: '<path d="M3.5 1.8H10l2.5 2.5v9.9h-9zM10 1.8v2.5h2.5M5.8 7.5h4.4M5.8 10.2h4.4"/>',
  clock: '<circle cx="8" cy="8" r="6.3"/><path d="M8 4.4V8l2.4 1.6"/>',
  merge: '<circle cx="4" cy="3.6" r="1.7"/><circle cx="4" cy="12.4" r="1.7"/><circle cx="12" cy="8.6" r="1.7"/><path d="M4 5.3v5.4M4 5.3c0 2.4 2.2 3.3 6.3 3.3"/>',
  layers: '<path d="M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3"/>',
  pencil: '<path d="M2.8 13.2l.7-3 7.4-7.4 2.3 2.3-7.4 7.4zM9.4 4.3l2.3 2.3"/>',
  go: '<path d="M3 8h10M9 4l4 4-4 4"/>',
  newtab: '<path d="M6.5 3.5H3.5v9h9V9.5M9.5 3H13v3.5M13 3L7.6 8.4"/>',   // pictures-view S4: the viewer's new-tab link - a square, an arrow leaving its corner (go read as a second "next")
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M10.5 5.5v-3h-8v8h3"/>',
  star: `<path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" ${F}/>`,
  shield: '<path d="M8 1.8l5 1.8v4c0 3.2-2.1 5.4-5 6.6-2.9-1.2-5-3.4-5-6.6v-4z"/>',
  pin: '<path d="M5.8 2h4.4l-.6 4.3 2.3 2.4H4.1l2.3-2.4zM8 8.7V14"/>',
  gear: '<circle cx="8" cy="8" r="2.2"/><circle cx="8" cy="8" r="4.3"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" stroke-width="1.8"/>',   // the house cog: G.settings, the header's
};

/** an icon of ICONS as an <svg> of size x size px (the 16 grid scaled); an unknown name throws: a caller's typo, not a blank button */
export function icon(name, size = 16) {
  const d = ICONS[name]; if (d === undefined) throw new Error(`no icon "${name}"`);
  return `<svg viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
}
/** a 16 px glyph of inner markup that sets its own strokes and fills (the page bar's older glyphs, the header's phone) */
export const svg = d => `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">${d}</svg>`;

// the page bar's glyphs by page id: [id] -> its <svg>. They pass the blind-label test (a list of rows, play, ⋯ for More; a cog
// for Settings in the header) and stand beside the page's word
export const G = {
  lanes: svg('<circle cx="2.5" cy="4" r="1.2" fill="currentColor"/><circle cx="2.5" cy="8" r="1.2" fill="currentColor"/><circle cx="2.5" cy="12" r="1.2" fill="currentColor"/><path d="M6 4h8M6 8h8M6 12h8" stroke="currentColor" stroke-width="1.6" fill="none"/>'),
  runs: icon('play'),
  settings: icon('gear'),
  more: svg('<circle cx="3" cy="8" r="1.5" fill="currentColor"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/><circle cx="13" cy="8" r="1.5" fill="currentColor"/>'),
  // the More sheet's 9 by the same rule: Spend a bank card, Slop a bug, Tests a tick in a ring, Code the angle brackets, Context an
  // agent's head (what it is given), Records a clipboard, Ledger the two sync arrows, Docs an open book,
  // Roadmap a timeline (past filled, now ringed, future hollow: another outline than the book), Dwarves a pick-axe (the crew's tool)
  spend: svg('<rect x="1.5" y="3.5" width="13" height="9" rx="1.5" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M1.5 6.5h13" stroke="currentColor" stroke-width="2"/><path d="M4 10h3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  slop: svg('<ellipse cx="8" cy="9.8" rx="3.2" ry="4" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="4.2" r="1.7" fill="currentColor"/><path d="M8 6.5v7M4.8 8.5L2 7M4.8 10.5H1.8M5.2 12.6L2.6 14.5M11.2 8.5L14 7M11.2 10.5h3M10.8 12.6l2.6 1.9M7 2.8L6 1.3M9 2.8l1-1.5" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  tests: icon('done'),
  code: svg('<path d="M5.2 4L1.8 8l3.4 4M10.8 4l3.4 4-3.4 4M9.2 2.8l-2.4 10.4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  context: svg('<rect x="2.5" y="5" width="11" height="9" rx="2" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6" cy="9" r="1.2" fill="currentColor"/><circle cx="10" cy="9" r="1.2" fill="currentColor"/><path d="M8 5V2.8M6.5 11.8h3M1 8.5v2.5M15 8.5v2.5" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="2.2" r="1" fill="currentColor"/>'),
  records: svg('<rect x="2.8" y="2.8" width="10.4" height="11.7" rx="1" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><rect x="5.3" y="1.3" width="5.4" height="2.8" rx=".8" fill="currentColor"/><path d="M5.5 7.5h5M5.5 10h5M5.5 12.3h3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  ledger: svg('<path d="M2.3 7.5a5.7 5.7 0 0 1 10.4-2.8M13.7 8.5a5.7 5.7 0 0 1-10.4 2.8M13 1.8v3.3H9.7M3 14.2v-3.3h3.3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  docs: svg('<path d="M8 4C6.5 2.9 4 2.5 1.5 2.9v10.3c2.5-.4 5 0 6.5 1.1 1.5-1.1 4-1.5 6.5-1.1V2.9C12 2.5 9.5 2.9 8 4zM8 4v10.3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  dwarves: svg('<path d="M2 5.5C4.5 2.5 11.5 2.5 14 5.5C11.5 4.3 4.5 4.3 2 5.5z" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linejoin="round"/><path d="M8 4.5v10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'),
  roadmap: svg('<path d="M3.6 8h2M10.4 8h1.9" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="2.2" cy="8" r="1.7" fill="currentColor"/><circle cx="8" cy="8" r="2.4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="8" r="1" fill="currentColor"/><circle cx="13.6" cy="8" r="1.5" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
};
