// The tick's metaCli replies for run --json and deliverables resolve --json.
const reply = (code, result) => {
  const stdout = JSON.stringify(result);
  return { code, stdout, out: stdout };
};
export const queuedRun = run => reply(0, { status: 'queued', run });
export const refusedRun = (reason, code = 3) => reply(code, { status: 'refused', code, reason });
