// clierr.mjs - how a refused norn command line ends: the one helper every CLI module (bin/norn.mjs and the lib CLIs code, code use,
// eval, slop, tests) prints its error through. inbox-thread S1 (clig.dev: the most important line last): the usage FIRST and the error
// LAST, so a caller reading the tail (`2>&1 | tail -1`) sees what went wrong, not the usage. A refusal by state, role, existence or the
// current options is no fault of the command line: its caller passes no usage (null / false), and the error stands alone.

/** err(line) sink, msg, usage (with or without its `usage: ` prefix; falsy = none), code -> code */
export function fail(err, msg, usage, code = 2) { if (usage) err('usage: ' + usage.replace(/^usage: /, '')); err('error: ' + msg); return code; }
