// The one keeper of the fills a CLI answer asked for ("fill requested: norn fill pid N", engine/bin/cmd/shared.mjs). A rig that waits
// them out keeps each as a PROCESS: its pid and its OS start time, read when the pid is. A pid alone is not a process - CI 48405479608
// read filler 10944 dead, then alive one wait later: Windows had given the freed number to another process of the busy shard. Nine
// rigs kept a bare pid; one was mended (#852), so the rule lives here once (filler-pid S1, TRIAGE-P13 7b).
// keep(text): every requested fill of a text; n: how many were asked (one already gone too); left(): the pids still THAT process.
// A filler gone when its pid was read (start null) has ended: it never counts as left.
import { alive } from './settled.mjs';
import { procStart } from '../../engine/lib/procs.mjs';

export const fillers = (startOf = procStart) => {
  const kept = [];
  return {
    keep: text => { for (const m of String(text ?? '').matchAll(/norn fill pid (\d+)/g)) { const pid = Number(m[1]); kept.push({ pid, started: startOf(pid) }); } },
    get n() { return kept.length; },
    left: () => kept.filter(f => f.started != null && alive(f.pid, f.started)).map(f => f.pid),
  };
};
