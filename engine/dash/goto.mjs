// ui-pass S2 (RM-b-38 S2, FIND IT): the one go-to box's parser - typed text -> the page that holds that name, as
// { tab, find, run, file, rm, dlv } (only the fields the jump needs). Pure: index.html gotoOpen sends the result through the jumps that
// already exist (the id chip ridGo, the run feed feedGo, the DLV drawer openDlv, Code's &file=). null = nothing to open: blank text, or a
// name the box has no jump for (WVR lives in the CLI only; a MAIL opens in the Inbox from its chip, pages/inbox-acts.mjs mailGo, which
// gotoOpen does not call - readable-text S8 NOTES), which the box shows as "not found: <text>".
const ID = /^(RUN|Q|DEC|DIR|RM|DLV|WVR|MAIL)-((?:[a-z]+-)?\d+)$/i;
// a file: a slash, or a name ending in one of the repo's file kinds
const EXT = /\.(mjs|cjs|js|ts|json|jsonl|md|css|html|py|toml|ya?ml|txt|sh|ps1|cmd)$/i;

/** text -> { tab, find?, run?, file?, rm? } | { dlv } | null */
export function parseGoto(text) {
  const t = String(text ?? '').trim(); if (!t) return null;
  const m = ID.exec(t);
  if (m) {
    const k = m[1].toUpperCase(), id = `${k}-${m[2].toLowerCase()}`;
    if (k === 'RUN') return { tab: 'runs', run: id };
    if (k === 'Q') return { tab: 'inbox', find: id };
    if (k === 'DEC' || k === 'DIR') return { tab: 'records', find: id };
    if (k === 'RM') return { tab: 'roadmap', rm: id };
    if (k === 'DLV') return { dlv: id };
    return null;   // WVR: no page shows it; MAIL: no jump of the box opens it (see the header)
  }
  if (/^L:/i.test(t)) return { tab: 'lanes', find: t.slice(2).trim() };
  const pr = /^(?:#|pr\s*#?)(\d+)$/i.exec(t); if (pr) return { tab: 'lanes', find: '#' + pr[1] };
  if (!/\s/.test(t) && (/[/\\]/.test(t) || EXT.test(t))) return { tab: 'code', file: t.replace(/\\/g, '/').replace(/^\.\//, '') };
  return { tab: 'lanes', find: t };   // a bare lane name, or anything else: the Lanes filter
}
