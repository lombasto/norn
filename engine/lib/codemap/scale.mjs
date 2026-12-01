// RM-a-92 code-use S4 (PLAN-code-use 5.4, SPEC 6.3): the map's scales, pure - it runs in node (codemappage.mjs builds the page's
// colours from it, the tests read it) and in the frame (codemappage.mjs bundles this file into the frame's one script, so: named
// top-level exports with names unique across lib/codemap/, no import). STEP: per step of use (-2 a test file, -1 not measured, 0 never
// ran, 1..4 the four shares of the runs, codeusestore.mjs USE_STEPS) its word, its look (solid, the hatch, a hollow square) and its
// fill / ink / line in each theme. The light ramp is the mock's (map-E); the dark one keeps its order of lightness, never ran stays
// clearly apart from the dark ground. bandW: a band's width on a log scale, 2 px for 1 up to 26 px for the widest (at least 1,000).
// S5: tileScale, an opened area's px² per line of code (the area fills the frame, up to TILE_MAX).

export const STEPS = [-2, -1, 0, 1, 2, 3, 4];
export const GROUND = { light: '#fbfcfd', dark: '#14171f' };
const INK0 = { light: '#1d2433', dark: '#14171f' }, WHITE = '#ffffff';
export const STEP = {
  [-2]: { word: 'tests', look: 'hollow', light: { fill: '#f4f6fa', ink: INK0.light, line: '#7d8bab' }, dark: { fill: '#1d2230', ink: '#dfe4ee', line: '#8a96b3' } },
  [-1]: { word: 'not measured', look: 'hatch', light: { fill: '#f1f2f5', ink: INK0.light, line: '#aab2c0', hatch: '#bcc3ce' }, dark: { fill: '#262c3a', ink: '#dfe4ee', line: '#5c6780', hatch: '#3e4659' } },
  0: { word: 'never ran', look: 'solid', light: { fill: '#d1c9bd', ink: INK0.light }, dark: { fill: '#7a7062', ink: INK0.dark } },
  1: { word: 'under 1 %', look: 'solid', light: { fill: '#bcdcfd', ink: INK0.light }, dark: { fill: '#b9d8fb', ink: INK0.dark } },
  2: { word: '1 to 10 %', look: 'solid', light: { fill: '#84b9f3', ink: INK0.light }, dark: { fill: '#7fb2ee', ink: INK0.dark } },
  3: { word: '10 to 50 %', look: 'solid', light: { fill: '#1f66c4', ink: WHITE }, dark: { fill: '#3a7fd6', ink: WHITE } },
  4: { word: 'over 50 %', look: 'solid', light: { fill: '#0e3d7e', ink: WHITE }, dark: { fill: '#1d55a8', ink: WHITE } },
};

/** a number rounded to one decimal (the drawings' px) */
export const r1 = n => Math.round(n * 10) / 10;
export const BAND_PX = { min: 2, max: 26, ref: 1000 };
/** a band of n imports, the widest of its view maxN -> its width in px: 2 + 24 * log(n) / log(max(maxN, 1000)), so a band of 1 is
 *  2 px, the widest at most 26, a larger number never narrower, and a project of small numbers is not drawn as if they were large */
export function bandW(n, maxN) {
  const top = Math.max(maxN, BAND_PX.ref), k = Math.min(Math.max(n, 1), top);
  return r1(BAND_PX.min + (BAND_PX.max - BAND_PX.min) * Math.log(k) / Math.log(top));
}

/** an opened area's scale's upper bound in px² per line of code: a file of 30 lines is then a tile of about 82 x 82 px, room for a name
 *  like codemapdata.mjs broken at its dot with its count; an area of 3 such files (90 lines, 20,250 px²) stays small in the frame */
export const TILE_MAX = 225;
/** an opened area of `lines` lines, its frame frameW x frameH px -> px² per line: the area fills the frame, up to TILE_MAX */
export function tileScale(lines, frameW, frameH) { return lines > 0 ? Math.min(TILE_MAX, (frameW * frameH) / lines) : TILE_MAX; }
