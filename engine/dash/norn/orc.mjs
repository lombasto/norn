// META-TEND P6: SloppaChoppa, the ONE voice (owner DIR-49 = option A; DEC-264 = Clippy-like). He watches one number: the lines of code main
// gained in 7 days, in percent of the project's weekly limit (lib/slop/growth.mjs). The pure part (node tests drive it): the header badge (Settings
// mood colour: the percent in the colour of its band; mood face: his face per band), his line (a template), and the pop-up gate (Settings mode
// off / on / quiet; only over the limit, once a day, never while the owner types, one appearance at a time). The browser part (createStage)
// plays the ORC-1 round-6 strips frame by frame at their real times; still frames when the mode is quiet or nothing may move (motion.mjs:
// QUIET, reduced motion, a hidden page). RM-b-33 S3: at the furious band the header face yells in a short burst (moodBurst), stepped by the
// same playStrip as the stage.
export const STRIPS = {   // ORC-1 R8 (norn-art-orc out-r8/anim/timings.json): frames left to right, ms per frame
  appear: [80, 90, 90, 100, 110, 300], idle: [700, 180, 260, 180, 100, 380], speak: [120, 110, 150, 110, 100, 150], 'fidget-axe': [300, 140, 240, 170, 150, 350],
  'fidget-look': [300, 120, 600, 180, 120, 600, 300], chop: [180, 170, 240, 60, 110, 160, 180, 350], warn: [150, 130, 350, 180, 170, 300], exit: [220, 150, 100, 100, 100, 500],
};
// RM-b-33 S3: the header's yell strips (orc-32-yell / orc-16-yell, one frame per time), played BURST_LOOPS times (~3 s) per burst
export const YELL = [140, 90, 160, 90], BURST_LOOPS = 6;
const num = n => Math.abs(n).toLocaleString('en-US');
/** growth = the Slop header part's { net, limit } -> the percent of the limit that main has used | null: no limit is set, or main is not counted yet */
export const growthPct = g => (g?.limit && g.net !== null ? Math.max(0, Math.floor(100 * g.net / g.limit)) : null);
/** his line: a template with the numbers in it */
export function orcLine(g) {
  if (!g?.limit) return 'No growth limit is set, so nothing holds new code back. Set one in Settings.';
  if (g.net === null) return 'Main is not counted yet. The next tick does it.';
  const room = num(g.limit - g.net);
  return g.net > g.limit ? `Main grew by ${num(g.net)} lines of code in 7 days, ${room} over the limit. New features wait; repairs and chops do not.`
    : g.net < 0 ? `The code shrank by ${num(g.net)} lines in 7 days. Room for ${room} new ones.` : `Room for ${room} more lines of code. Main grew by ${num(g.net)} of ${num(g.limit)} in 7 days.`;
}
// RM-b-33 S1 (owner DIR-b-5): his mood = how much of the weekly limit is used, in four bands (cyan, yellow, orange, red)
export const MOODS = ['calm', 'uneasy', 'angry', 'furious'];
/** the band 0..3 of pct: how many edges (percents of the limit, Settings policy.voice.mood_*) it has reached */
export const moodBand = (pct, edges) => edges.filter(e => pct >= e).length;
/** his header art for band m: [the desktop 32 bust, the phone's 16 axe]; calm = the base art (RM-b-33 S2 drew the other three) */
export const orcFaces = m => ['orc-32', 'orc-16'].map(b => (m ? `${b}-${MOODS[m]}` : b));
/**
 * does a repaint start the yell burst? Only on a change (DEC-683: a burst, never a loop): the growth n is in the furious band and
 * above prev, the last one this browser painted for the project (null = never painted: a first visit is not a rise). A repaint at
 * the same growth, a fall, a lower band, mood_frenzy off (on) or no motion (look.mjs motion(): reduced motion, QUIET, a hidden page) = none.
 */
export const moodBurst = ({ prev, n, band, on, motion }) => !!(on && motion && band === MOODS.length - 1 && prev != null && n > prev);
/**
 * the header badge paintOrc draws, from the Slop header part { growth, voice } -> { shown, badge, text, label, mood, faces }: shown = the percent ('' = no
 * bubble: mood colour off, nothing gained, no limit, not counted), badge / text = the Norn look's bubble and the classic look's .ocl classes in the band
 * m0..m3, label = the accessible name and the tooltip (mood face on: it says the mood), faces = the art of the two slots (orcFaces)
 */
export function orcBadge({ growth, voice }) {
  const pct = growthPct(growth), m = pct === null ? 0 : moodBand(pct, [voice.mood_uneasy, voice.mood_angry, voice.mood_furious]), shown = voice.mood_colour && pct ? `${pct}%` : '';
  return { shown, badge: `obadge m${m}`, text: shown ? `ocl m${m}` : 'ocl', mood: MOODS[m], faces: orcFaces(voice.mood_face ? m : 0),
    label: `SloppaChoppa${voice.mood_face && pct !== null ? `, ${MOODS[m]}` : ''}: ${orcLine(growth)}` };
}

/**
 * may he pop up by himself? Only while main is over the limit, once a day -> the day to remember | null. mode = Settings popups (off | on |
 * quiet), last = the day he last did (this browser's)
 */
export function mayAppear({ mode = 'off', growth, last = null, typing = false, onStage = false, now = Date.now() }) {
  const day = new Date(now).toLocaleDateString('en-CA');   // the reader's own day: 2026-12-25
  return mode !== 'off' && growth.limit && growth.net > growth.limit && last !== day && !typing && !onStage ? day : null;
}
/** still frames only? (the quiet mode, or motion not allowed) */
export const stillOnly = (mode, motion) => mode === 'quiet' || !motion;
/** where the stage sits: bottom-right, above the Send button / the phone's bottom bar when they are on screen (rects in CSS px) */
export function stageBottom({ innerHeight, avoid = [] }) {
  return Math.max(16, ...avoid.filter(r => r && r.height > 0 && r.top < innerHeight).map(r => innerHeight - r.top + 12));
}
/**
 * the rects to keep clear: each element's real box, skipped when it is not rendered (display:none -> 0 x 0). Not offsetParent: it is
 * null for a position:fixed element (CSSOM View), so the phone's fixed bottom nav would never be measured.
 */
export const avoidRects = els => els.filter(Boolean).map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);

/**
 * the ONE frame stepper (the stage's strips and the header's yell burst): onFrame(i) at each frame for its time in ms, loops passes, then
 * onEnd() once -> stop() (clears the pending frame; onEnd never runs; safe from inside onFrame). Timers injected so node tests drive it.
 */
export function playStrip(ms, loops, onFrame, onEnd, { set = setTimeout, clear = clearTimeout } = {}) {
  let i = 0, k = 0, t = null, off = false;
  const step = () => { onFrame(i); if (off) return; t = set(() => { i++; if (i >= ms.length) { i = 0; k++; } if (k >= loops) onEnd(); else step(); }, ms[i]); };
  step(); return () => { off = true; clear(t); };
}
/** frame i of an n-frame strip drawn over its box (background-position / object-position, the strip scaled to n boxes wide) */
export const framePos = (n, i) => `${n > 1 ? (100 * i) / (n - 1) : 0}% 0`;

/* ---------- browser: the stage ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/**
 * createStage({ url(name) -> the strip's URL, still() -> bool, onAct(), avoid() -> [rects] }) -> { show(line), hide(), on() }
 * One stage element, made on show and removed after exit. Fidgets play now and then while he waits (only while on stage and moving).
 */
export function createStage({ url, still, onAct, avoid = () => [] }) {
  let el = null, stop = null, fid = null;
  const fig = () => el?.querySelector('.orc-fig');
  const frame = (name, i) => { const f = fig(); if (!f) return; f.style.backgroundImage = `url(${url(name)})`; f.style.backgroundSize = `${STRIPS[name].length * 100}% 100%`; f.style.backgroundPosition = framePos(STRIPS[name].length, i); };
  const play = (name, loops = 1) => new Promise(done => {
    stop?.();
    if (still()) { frame('idle', 0); done(); return; }
    stop = playStrip(STRIPS[name], loops, i => frame(name, i), () => { frame('idle', 0); done(); });
  });
  const fidget = () => { clearTimeout(fid); if (!el || still()) return; fid = setTimeout(async () => { if (!el) return; await play(Math.random() < 0.5 ? 'fidget-axe' : 'fidget-look'); fidget(); }, 5000 + Math.random() * 4000); };
  const place = () => { if (el) el.style.bottom = stageBottom({ innerHeight: window.innerHeight, avoid: avoid() }) + 'px'; };
  async function leave(chop) {
    if (!el) return;
    clearTimeout(fid); el.classList.add('busy');
    if (chop) await play('chop');
    await play('exit');
    el?.remove(); el = null; window.removeEventListener('resize', place);
  }
  async function show(line) {
    if (el) return false;
    el = document.createElement('div');
    el.id = 'orc-stage'; el.className = 'orc-stage'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'SloppaChoppa');
    el.innerHTML = `<div class="orc-bubble"><p>${esc(line)}</p><div class="orc-acts"><button class="primary" data-orc="act">Open Slop</button><button class="ghost" data-orc="later">Not now</button></div></div><div class="orc-fig" aria-hidden="true"></div>`;
    document.body.append(el); place(); window.addEventListener('resize', place);
    el.querySelector('[data-orc=act]').onclick = async () => { await leave(true); onAct(); };
    el.querySelector('[data-orc=later]').onclick = () => leave(false);
    await play('appear'); await play('speak', 2); fidget();
    return true;
  }
  return { show, hide: () => leave(false), on: () => !!el, place };
}
