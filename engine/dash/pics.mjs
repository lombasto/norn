// pictures-view S2 (RM-b-112): the one picture strip - every picture the page draws (a question's body, each message of its thread, each
// option, each chat line) goes through picStrip. A row's `pics` are judged by the server (routes/inbox.mjs qPics, S1): `shown` are real
// paths, loaded through GET /api/file and never written raw; `out` are the ones it refused, said by name and reason, their path never
// reaching the page. A chat line names its pictures unjudged (home.mjs imagePaths): its caller passes { shown: images, out: [] }.
// Pure: the browser loads it as /pics.mjs (engine/lib/dashserved.mjs), node --test imports it.
import { esc } from './cells.mjs';

const base = p => String(p).split(/[\\/]/).pop();
/** The dashboard URL of a file inside the allow-listed roots (server: GET /api/file). */
export const fileUrl = (project, p) => `/api/file?project=${encodeURIComponent(project)}&path=${encodeURIComponent(p)}`;
/** the words of each reason the server's judge (routes/controller.mjs picOk) gives for a picture it will not show */
export const PIC_WHY = { outside: 'outside the folders the dashboard shows (the project, its state, the briefs folder, run and lane worktrees and NOTES folders)',
  secret: 'in a folder that holds keys', missing: 'not found', image: 'not a picture (png, jpg, webp, gif)', large: 'larger than 32 MB', absolute: 'not an absolute path' };
/** pics { shown, out } -> the strip: a figure per shown picture, a line per refused one; '' with neither. S3: each picture is a button that
 *  opens the viewer (picview.mjs, the act pic-open) on its group - the caller names it: the pictures it steps through. On an option card too:
 *  the card's own tap skips a button (pages/inbox-acts.mjs pickClick). label leads each alt and the button's words (an option's "(a) ") */
export function picStrip(pics, project, { group = '', label = '' } = {}) {
  const shown = pics?.shown || [], out = pics?.out || [];
  if (!shown.length && !out.length) return '';
  const fig = p => { const n = esc(base(p)), l = esc(label);
    return `<figure class="pic"><button type="button" class="picopen" data-act="pic-open" data-pic="${esc(p)}" data-group="${esc(group)}" aria-label="Open ${l}${n} large"><img src="${esc(fileUrl(project, p))}" loading="lazy" alt="${l}${n}"></button><figcaption class="mono">${n}</figcaption></figure>`; };
  return `<div class="pics">${shown.map(fig).join('')}${out.map(o => `<div class="small mute picout"><span class="mono">${esc(o.name)}</span> not shown: ${esc(PIC_WHY[o.why] ?? o.why)}</div>`).join('')}</div>`;
}
