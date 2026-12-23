#!/usr/bin/env node
// The CI jobs' Rust step (ci.yml, nightly.yml, pr.yml): has each part the env PARTS names (rustbin.mjs RUST_PARTS, e.g. "hook code
// jobguard") by Norn's own build, ensurePart. The store's bin/ comes from actions/cache, so a run that changed no Rust source builds nothing.
// One line per part: its binary, built or cached, the time. A part that cannot be had fails the step: a check that cannot run is no pass.
// usage: PARTS="hook code jobguard" node engine/bin/ci-rust.mjs
// exit 0 = every part is there, 1 = one cannot be had (its reason on stderr), 2 = PARTS names none.
import { ensurePart, binOf } from '../lib/rustbin.mjs';

const parts = (process.env.PARTS ?? '').split(' ').filter(Boolean);
if (!parts.length) { console.error('ci-rust: PARTS names no Rust part (e.g. PARTS="hook code jobguard")'); process.exit(2); }
for (const p of parts) {
  const t0 = Date.now(), r = ensurePart(p, { err: s => console.error(s), start: () => console.log(`building ${p}`) });
  if (!r.ok) { console.error(r.why); process.exit(1); }
  console.log(`${p}: ${binOf(p)} ${r.built ? 'built' : 'cached'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
