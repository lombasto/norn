// model-limits S2c: norn calib --pct N --model <family> writes model_calib.<family>.pct / .time_utc (the Settings rows, through
// applySettings) and prints the rate modelReadings derives from the family's own list-price spend (usage-priced S2: $ per 1 %); the weekly path prints what it printed
// before its derivation moved to engine/lib/calib.mjs. Temp META_ROOT / budget / transcripts only (never the live files).
// reads: engine/bin/cmd/ops.mjs
// reads: engine/lib/calib.mjs
// reads: engine/lib/usageweek.mjs
// reads: engine/lib/liveusage.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const H = 3600000, min = ms => new Date(ms).toISOString().slice(0, 16) + 'Z';

// a temp root with one transcript of [ms, cache reads, model] records, a CALIB.txt and a budget; -> { t, root, bf, calib(...argv) }
function fixture(recs, budget) {
  const t = mkTmp('meta-calib-'), root = path.join(t, 'meta'), cfg = path.join(t, 'claude'), bf = path.join(t, 'budget.json');
  const f = path.join(cfg, 'projects', 'C--w', 'w.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, recs.map(([ms, cr, model], i) => JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), requestId: 'r' + i,
    message: { id: 'm' + i, ...(model ? { model } : {}), usage: { cache_read_input_tokens: cr } } })).join('\n') + '\n');
  fs.mkdirSync(path.join(root, 'usage'), { recursive: true });
  fs.writeFileSync(path.join(root, 'usage', 'CALIB.txt'), 'CALIBRATION 1 2026-11-08T23:05Z: owner reports 71% weekly.\n');
  fs.writeFileSync(bf, JSON.stringify(budget, null, 2));
  const calib = (...a) => {
    const env = { ...process.env, META_ROOT: root, CLAUDE_CONFIG_DIR: cfg }; delete env.META_RUN_ID; delete env.META_PROJECT; delete env.META_STATE;
    const r = spawnSync(process.execPath, [META, 'calib', ...a, '--budget', bf, '--machine', path.join(t, 'none.json')], { env, encoding: 'utf8', windowsHide: true });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  return { t, root, bf, calib, calibTxt: () => fs.readFileSync(path.join(root, 'usage', 'CALIB.txt'), 'utf8').trimEnd().split('\n').at(-1) };
}

test('norn calib --pct N --model fable: writes model_calib.fable.pct + .time_utc, prints the rate from Fable\'s own list-price spend ($ per 1 %) and the estimate; the weekly keys stay', () => {
  const now = Date.now(), R = now - 3 * 24 * H, at = min(now - H), atMs = Date.parse(at);
  const budget = { reset: min(R), calib_time_utc: '2026-11-01T00:00Z', calib_pct: 3, usd_per_pct: 20, weekly_stop_pct: 95, model_calib: { opus: { pct: 30, time_utc: at } }, lanes: { x: { note: 'kept' } } };
  const { bf, calib, calibTxt } = fixture([[R - H, 999e6, 'claude-fable-5-2'], [R + H, 300e6, 'claude-fable-5-2'], [R + 2 * H, 500e6, 'claude-opus-5-5'],
    [atMs - 2 * H, 100e6, 'claude-fable-5-2'], [atMs + 30 * 60000, 50e6, 'claude-fable-5-2']], budget);
  const r = calib('--pct', '40', '--at', at, '--model', 'fable');
  assert.equal(r.code, 0, r.err);
  const b = JSON.parse(fs.readFileSync(bf, 'utf8'));
  assert.deepEqual(b.model_calib, { opus: { pct: 30, time_utc: at }, fable: { pct: 40, time_utc: at } }, 'the family written, a sibling kept');
  assert.deepEqual([b.calib_time_utc, b.calib_pct, b.usd_per_pct, b.lanes], [budget.calib_time_utc, 3, 20, budget.lanes], 'the weekly keys and the rest untouched');
  const lines = r.out.split('\n');
  assert.match(lines.at(-2), new RegExp(`^calib .*budget\\.json: model_calib\\.fable 40 % at ${at} \\(owner reports\\); Fable \\$80 list price since the week start ${min(R)} = \\$2 per 1 %$`));   // 400M Fable cache reads at $0.2 / M
  assert.equal(lines.at(-1), 'estimated Fable now ~45.0 % (calib 40 %)');   // 40 + $10 since the reading / $2 per 1 %
  assert.match(calibTxt(), new RegExp(`^CALIBRATION 2 ${at}: owner reports 40% Fable \\(norn calib --model fable; next reset .*Z\\)\\. Fable \\$80 list price since the week start ${min(R)} = \\$2 per 1 %\\.$`));
  // any value modelInfo maps to a family names it; under 10 % the reading is stored but sets no rate
  for (const v of ['Fable 5.2', 'claude-fable-5-2']) {
    const x = calib('--pct', '41', '--at', at, '--model', v);
    assert.equal(x.code, 0, x.err); assert.equal(JSON.parse(fs.readFileSync(bf, 'utf8')).model_calib.fable.pct, 41);
  }
  const low = calib('--pct', '5', '--at', at, '--model', 'opus');
  assert.equal(low.code, 0, low.err);
  assert.deepEqual(JSON.parse(fs.readFileSync(bf, 'utf8')).model_calib.opus, { pct: 5, time_utc: at });
  assert.match(low.out, /model_calib\.opus 5 % at .*; a reading under 10 % cannot set the Opus rate yet \(calibrate again at >= 10 %\)/);
  assert.match(low.out, /estimated Opus now 5 % as calibrated \(no rate yet\)$/);
});

test('norn calib --model: an unknown family is refused (exit 2) with the catalogue families, and so is --model with no --pct; nothing written', () => {
  const now = Date.now(), at = min(now - H);
  const { bf, calib } = fixture([[now - 2 * H, 1e6, 'claude-fable-5-2']], { reset: min(now - 24 * H), calib_pct: 3, usd_per_pct: 20 });
  const before = fs.readFileSync(bf, 'utf8');
  for (const bad of [['--pct', '40', '--at', at, '--model', 'gpt-5'], ['--pct', '40', '--at', at, '--model', 'nosuch'], ['--model', 'fable']]) {
    const x = calib(...bad);
    assert.equal(x.code, 2, `${bad.join(' ')}: ${x.out} ${x.err}`);
    assert.match(x.err, /usage: norn calib .*--model/);
  }
  assert.match(calib('--pct', '40', '--at', at, '--model', 'gpt-5').err, /--model gpt-5 is no catalogue family: haiku, sonnet, opus, fable/);
  assert.equal(fs.readFileSync(bf, 'utf8'), before, 'a refused calib writes nothing');
});

test('norn calib --pct N (weekly): the same lines as before the derivation moved to engine/lib/calib.mjs', () => {
  const R = Date.parse('2026-11-04T08:00Z'), at = '2026-11-09T08:00Z';
  const { bf, calib, calibTxt } = fixture([[R - H, 999e6], [R + H, 300e6], [R + 48 * H, 200e6, 'claude-fable-5-2'], [Date.parse(at) + H, 70e6]],
    { reset: '2026-11-04T08:00Z', calib_time_utc: '2026-11-01T00:00Z', calib_pct: 3, usd_per_pct: 20 });
  const r = calib('--pct', '50', '--at', at);
  assert.equal(r.code, 0, r.err);
  const lines = r.out.split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /CALIB\.txt: CALIBRATION 2 appended$/);
  assert.equal(lines[1], `calib ${bf}: calib_time_utc ${at}, calib_pct 50 % (owner reports); usd_per_pct $20 -> $2 ($100 list price since the week start 2026-11-04T08:00Z / 50 %)`);
  assert.equal(lines[2], 'estimated weekly now ~0.0 % (new week: base 0 %)');
  assert.match(calibTxt(), /^CALIBRATION 2 2026-11-09T08:00Z: owner reports 50% weekly \(norn calib; next reset \d{4}-\d\d-\d\dT08:00Z\)\. usd_per_pct \$20 -> \$2 \(\$100 list price since the week start 2026-11-04T08:00Z \/ 50 %\)\.$/);
  assert.deepEqual(['calib_time_utc', 'calib_pct', 'usd_per_pct'].map(k => JSON.parse(fs.readFileSync(bf, 'utf8'))[k]), [at, 50, 2]);
  const low = calib('--pct', '5', '--at', at);
  assert.equal(low.out.split('\n')[1], `calib ${bf}: calib_time_utc ${at}, calib_pct 5 % (owner reports); usd_per_pct $2 kept (under 10 %: too little data to re-derive)`);
});

// model-limits S3b: a fresh live reading (local/live-usage.json) with resets_at_utc is the week the weekly reading derives over, owner's
// --pct or the live one; stale, the budget's reset. Claude Code's next reset in a day: its week started 6 days ago, the budget's 2 days ago.
test('norn calib: a fresh live reading\'s resets_at_utc is the week start it derives from and the next reset it names; stale, the budget reset', () => {
  const now = Date.now(), L = now + 24 * H, iso = ms => new Date(ms).toISOString();
  const { root, calib, calibTxt } = fixture([[now - 96 * H, 300e6], [now - 24 * H, 200e6]], { reset: min(now - 48 * H), calib_time_utc: min(now - 200 * H), calib_pct: 3, usd_per_pct: 20 });
  const lf = path.join(root, 'local', 'live-usage.json'), put = atMs => { fs.mkdirSync(path.dirname(lf), { recursive: true }); fs.writeFileSync(lf, JSON.stringify({ seven_day_pct: 40, resets_at_utc: iso(L), at_utc: iso(atMs) })); };
  put(now - 5 * 60000);
  for (const [args, src] of [[['--pct', '50', '--at', min(now - H)], 'owner reports'], [[], 'live reading']]) {
    const r = calib(...args);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, new RegExp(`\\(${src}\\); usd_per_pct .* since the week start ${min(L - 7 * 24 * H)} / `), r.out);
    assert.match(calibTxt(), new RegExp(`\\(norn calib; next reset ${min(L)}\\)`));
  }
  put(now - 31 * 60000);
  const r = calib('--pct', '50', '--at', min(now - H));
  assert.match(r.out, new RegExp(`since the week start ${min(now - 48 * H)} / `), 'stale: the budget reset');
});
