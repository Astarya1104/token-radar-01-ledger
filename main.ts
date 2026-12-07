// main.ts — the token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed snapshot, classifies every one of its protocols into a ledger (ranked, or excluded
// with a reason), fits the value model on the snapshot's own token-bearing records, tests every kept
// term on two independent held-out designs, prices a farm plan for each ranked protocol in net USD per
// hour, and writes: /output/board.json, /output/data.js, a copy of dashboard/ and screenshots/, and
// /output/dossier.json from the kit's own vendor/makefun-board.ts.
//
// Run it outside the grader with:
//   node --experimental-strip-types main.ts --input input/snapshot.json --output output

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLedger, fitModel, ledgerMath, parseSnapshot } from './lib/model.ts';
import { buildRadar, dataScript, RADAR_VERSION } from './lib/radar.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
let inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
// The gate mounts the sealed snapshot at /input. Run from the repository root on a machine without
// that mount, the same command falls back to the copy kept beside this file, so `node
// --experimental-strip-types main.ts` works with no arguments either way.
if (!existsSync(inputFile) && !process.argv.includes('--input')) {
  const local = join(here, 'input', 'snapshot.json');
  if (existsSync(local)) inputFile = local;
}
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const outArg = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
// Same idea as the input: the gate writes to /output, and a bare local run falls back to ./output
// inside the repository when /output cannot be made, so the bare command leaves its artifacts here.
let out = outArg;
try {
  mkdirSync(out, { recursive: true });
} catch {
  out = join(here, 'output');
  mkdirSync(out, { recursive: true });
}

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));

// 1. The ledger: one row for every protocol in the snapshot, ranked or excluded with a reason.
const ledger = buildLedger(snapshot);
const math = ledgerMath(ledger, snapshot);
if (!math.identity_holds) {
  process.stderr.write(`token radar: the ledger does not add up: ${math.ranked} ranked + ${math.excluded_total} excluded != ${snapshot.protocols.length}\n`);
  process.exit(1);
}

// 2. The model: fitted on the snapshot's token-bearing records, tested on two held-out designs.
const fit = fitModel(snapshot);

// 3. The board and the dashboard's data.
const { board, radar } = buildRadar(snapshot, ledger, math, fit);

// The gate's own shape, checked here so a bad board never reaches the scorer.
function boardIssue(rows: typeof board, snap: typeof snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `a board of ${rows.length} rows is outside 100 to 4000`;
  const known = new Set(snap.protocols.map((p) => p.slug));
  const slugs = new Set<string>();
  const ranks = new Set<number>();
  const values = new Set<number>();
  for (const r of rows) {
    if (!known.has(r.slug)) return `row ${r.slug} names a protocol the snapshot does not carry`;
    if (slugs.has(r.slug)) return `row ${r.slug} appears twice`;
    slugs.add(r.slug);
    if (!Number.isInteger(r.rank) || r.rank < 1) return `row ${r.slug} has a bad rank`;
    if (ranks.has(r.rank)) return `two rows share rank ${r.rank}`;
    ranks.add(r.rank);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 100_000_000_000_000) return `row ${r.slug} has a bad implied value`;
    values.add(r.implied_value_usd);
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `row ${r.slug} has a step of ${s.trim().length} characters`;
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) return `implied value rises at rank ${rows[i]!.rank}`;
  }
  for (let i = 1; i <= rows.length; i++) if (!ranks.has(i)) return `rank ${i} is missing`;
  if (values.size < 2) return 'the board ranks nothing: every implied value is the same';
  const missing = snap.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the watchlist is not covered: ${missing.slice(0, 5).join(', ')}`;
  return null;
}
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last, and with exactly the call the gate re-runs:
// buildDossier('/output', {text_max_bytes: 65536}). Passing any other cap would write different bytes.
const dossierBytes = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), dossierBytes);

// ---------------------------------------------------------------- the summary the entry prints

const buckets = Object.entries(math.excluded_by_bucket).filter(([k]) => !(k === 'ranked' || k.startsWith('ranked_')));
const rankedBuckets = Object.entries(math.excluded_by_bucket).filter(([k]) => k === 'ranked' || k.startsWith('ranked_'));
const lines: string[] = [];
lines.push(`token radar ${RADAR_VERSION}: ${snapshot.protocols.length} protocols in the snapshot, ${snapshot.watchlist.length} on the watchlist`);
lines.push(`row counts: ${board.length} ranked rows on the board, ${math.excluded_total} excluded ledger rows, ${ledger.length} ledger rows in all`);
lines.push(`758-accounting: ranked ${math.ranked} + excluded ${math.excluded_total} = ${math.ranked + math.excluded_total} (snapshot holds ${snapshot.protocols.length}; identity holds: ${math.identity_holds})`);
for (const [k, v] of rankedBuckets) lines.push(`  ranked.${k} = ${v}`);
for (const [k, v] of buckets) lines.push(`  excluded.${k} = ${v}`);
lines.push(`watchlist coverage: ${math.watchlist_ranked}/${math.watchlist_total} watchlist protocols ranked`);
lines.push(`model: n_train=${fit.n_train} coefficients [${fit.coef.map((c) => c.toFixed(4)).join(', ')}] intercept ${fit.intercept.toFixed(4)}`);
lines.push(`  kept terms: ${fit.kept_terms.join(', ') || '(none)'}`);
for (const d of fit.dropped) lines.push(`  DROPPED ${d.term}: Design A ${d.design_a_oof.toFixed(4)}, Design B ${d.design_b_oof.toFixed(4)} — ${d.note}`);
lines.push(`held-out Design A (${fit.design_a.detail}): Spearman ${fit.design_a.score.toFixed(4)} on n=${fit.design_a.n}`);
lines.push(`held-out Design B (${fit.design_b.detail}): Spearman ${fit.design_b.score.toFixed(4)} on n=${fit.design_b.n}`);
lines.push(`bootstrap 90% interval on the held-out correlation (Design A): [${fit.bootstrap.lo.toFixed(4)}, ${fit.bootstrap.hi.toFixed(4)}] point ${fit.bootstrap.point.toFixed(4)} over ${fit.bootstrap.resamples} resamples`);
lines.push(`farm economics: ranked both by value and by net USD/hour; ${radar.order_change_count} of ${board.length} rows change position between the two orders`);
lines.push(`dossier.json: ${dossierBytes.length} bytes (cap 1,572,864)`);
for (const name of shots) lines.push(`screenshot ${name}: ${statSync(join(out, 'screenshots', name)).size} bytes`);
process.stdout.write(`${lines.join('\n')}\n`);

const sizes = shots.map((n) => statSync(join(out, 'screenshots', n)).size);
process.stdout.write(
  `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ` +
    `${join(out, 'screenshots')} (${shots.length} images, ${sizes.join('/')} bytes) and ${join(out, 'dossier.json')} (${dossierBytes.length} bytes)\n`,
);
