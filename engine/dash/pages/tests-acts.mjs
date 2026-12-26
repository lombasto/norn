// Tests: the open case is in the URL; a different filter or sort restarts the list.
import { list } from './code-acts.mjs';
const select = ({ S, tabUrl, render }, id) => { S.case = id; history.pushState(null, '', tabUrl()); render(); };
export const acts = {
  'tests-case': (b, c) => select(c, b.dataset.id),
  'tests-case-close': (b, c) => select(c, null),
  'tests-more': (b, { S, render }) => { S.subLimit = Number(b.dataset.limit) || null; render(); },
  'tests-sort': (b, c) => list(c, 'testsSort', b.dataset.sort),
  'tests-filter': (b, c) => list(c, 'testsQ', b.value.trim()),
  'test-src': (b, { openSrc }) => openSrc(b.dataset.file, Number(b.dataset.line) || null),
  'tests-impact': (b, c) => { const v = (c.$('#tests-impact-files')?.value || '').split(',').map(x => x.trim()).filter(Boolean).join(','); list(c, 'testsPick', v ? 'files:' + v : null); },
  'tests-impact-lane': (b, c) => { const v = c.$('#tests-impact-lane')?.value; list(c, 'testsPick', v ? 'lane:' + v : null); },
  'tests-rt': ({ dataset: d }, { S, render }) => { const f = { window: '24h', over: false, saved: false, ...S.testsRt }; if (d.rt === 'window') f.window = d.v; else f[d.rt] = !f[d.rt]; S.testsRt = f; render(); },
};
