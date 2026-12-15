// Code list and the shared source drawer. History opens a commit in the file already shown.
const select = ({ S, tabUrl, render }, id) => { S.codeFile = id; history.pushState(null, '', tabUrl()); render(); };
export const list = ({ S, render }, key, value) => { S[key] = value; S.subLimit = null; render(); };
export const acts = {
  'code-file': (b, c) => select(c, b.dataset.id),
  'code-file-close': (b, c) => select(c, null),
  'code-more': (b, { S, render }) => { S.subLimit = Number(b.dataset.limit) || null; render(); },
  'code-sort': (b, c) => list(c, 'codeSort', b.dataset.sort),
  'code-folder': (b, c) => list(c, 'codeFolder', b.value || null),
  'code-reading': (b, c) => list(c, 'codeReading', b.dataset.reading || null),
  'src-view': (b, { S, openSrc }) => { if (S.src) return openSrc(S.src.file, S.src.line, b.dataset.view); },
  'src-commit': (b, { S, openSrc }) => { if (S.src) return openSrc(S.src.file, S.src.line, 'history', b.dataset.hash); },
};
