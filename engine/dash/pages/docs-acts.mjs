// Docs: selecting a file or pin adds a history entry; stepping through the same finding replaces it.
import { RULE_SHOW } from '../docparts.mjs';
export const docShowQs = v => (RULE_SHOW.some(([k]) => k === v) ? v : 'all');
const pin = ({ S, render, tabUrl }, id) => { S.docFind = id; history.pushState(null, '', tabUrl()); render(); };
const open = (c, file) => { c.S.doc = file; c.S.docLine = null; pin(c, null); };
export const acts = {
  'doc-open': (b, c) => open(c, b.dataset.docfile),
  'doc-back': (b, c) => { open(c, null); window.scrollTo(0, 0); },
  'doc-pin': (b, c) => pin(c, c.S.docFind !== b.dataset.pin ? b.dataset.pin : null),
  'doc-unpin': (b, c) => pin(c, null),
  'doc-place': ({ dataset: d }, { S, tabUrl, render }) => { const fresh = S.docFind !== d.pin; S.docFind = d.pin; S.docLine = Number(d.line) || null; S.docScroll = !!S.docLine; history[fresh ? 'pushState' : 'replaceState'](null, '', tabUrl()); render(); if (!S.docLine) window.scrollTo(0, 0); },
  'doc-view': ({ dataset: d }, { S, render }) => { S.docSrc = d.view === 'src'; render(); },
  'docs-show': ({ dataset: d }, { S, tabUrl, render }) => { S.docShow = docShowQs(d.show); history.replaceState(null, '', tabUrl()); render(); },
};
