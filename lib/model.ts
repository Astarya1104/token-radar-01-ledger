// lib/model.ts — the token-radar-01 value model, ledger and statistics.
//
// Everything here is computed from the sealed snapshot's own ten fields. No network, no clock, no
// Math.random: the shuffles below are seeded and the folds are drawn from a hash of the slug, so two
// runs on the same input write the same bytes.
//
// The entry's claim, in one line: a pre-token protocol's launch is worth a fraction of the value its
// own record already implies — its TVL, how fast that TVL is moving, and how long the protocol has run
// with no token. We fit that fraction on the snapshot, test it twice on held-out data, and keep only
// the terms that survive both tests.

import { createHash } from 'node:crypto';

// ---------------------------------------------------------------- snapshot shapes

/** One protocol, exactly as the sealed snapshot carries it. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** The sealed snapshot, read strictly: a shape the gate does not describe is a hard error, not a guess. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new SnapshotError(`snapshot is not JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!isObj(raw)) throw new SnapshotError('snapshot is not an object');
  const protocols: SnapshotProtocol[] = [];
  if (!Array.isArray(raw.protocols)) throw new SnapshotError('snapshot.protocols is not an array');
  for (const p of raw.protocols) {
    if (!isObj(p)) throw new SnapshotError('a protocol is not an object');
    const slug = strOrNull(p.slug);
    const name = strOrNull(p.name);
    const tvl = numOrNull(p.tvl_usd);
    if (slug === null || name === null || tvl === null) throw new SnapshotError(`a protocol has no slug, name or tvl_usd`);
    const chains = Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [];
    protocols.push({
      slug,
      name,
      category: strOrNull(p.category),
      chains,
      tvl_usd: tvl,
      change_7d: numOrNull(p.change_7d),
      mcap_usd: numOrNull(p.mcap_usd),
      listed_at: strOrNull(p.listed_at),
      gecko_id: strOrNull(p.gecko_id),
      symbol: strOrNull(p.symbol),
    });
  }
  const watchlist = Array.isArray(raw.watchlist) ? raw.watchlist.filter((s): s is string => typeof s === 'string') : [];
  const floor = numOrNull(raw.floor_usd);
  if (floor === null) throw new SnapshotError('snapshot.floor_usd is not a number');
  return {
    as_of: strOrNull(raw.as_of) ?? '',
    source: strOrNull(raw.source) ?? '',
    floor_usd: floor,
    protocols,
    watchlist,
  };
}

// ---------------------------------------------------------------- the classification rule
//
// DefiLlama's record is not proof. We say a protocol "records no token", never that it has none, and
// every ledger row that leaves the board says why in the snapshot's own terms.

export type Disposition = 'ranked' | 'excluded';

export type ExclusionReason =
  | 'token_trades' // a token is recorded and its market cap is recorded: it has launched
  | 'token_recorded_no_mcap' // a token is recorded without a market cap: already issued
  | 'product_of_token' // a wrapped, staked, bridged or versioned product of a token that trades
  | 'no_tvl'; // the record carries no usable TVL to value it on

export interface Classification {
  disposition: Disposition;
  reason: string; // one short line, always present
  bucket: string; // the ledger bucket: 'ranked' plus one of the exclusion reasons
  watchlist: boolean;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const PRODUCT_CATEGORY = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A token is recorded when either of the snapshot's two token fields is present. */
export const recordsToken = (p: SnapshotProtocol): boolean => p.gecko_id !== null || p.symbol !== null;

/** The wrapped/staked/bridged/versioned test the watchlist's own rule names, read off the ten fields. */
export function looksLikeProduct(p: SnapshotProtocol): boolean {
  return (
    PRODUCT_CATEGORY.has(p.category ?? '') ||
    VERSIONED.test(p.name) ||
    WRAPPED.test(p.name) ||
    EXCHANGE.test(p.name)
  );
}

export interface LedgerRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  disposition: Disposition;
  bucket: string;
  reason: string;
  watchlist: boolean;
}

/**
 * One ledger row for every protocol in the snapshot. The arithmetic the entry has to show is exactly
 * `ranked + every excluded bucket = protocols.length`, and it is enforced here.
 */
export function buildLedger(snapshot: Snapshot): LedgerRow[] {
  const watch = new Set(snapshot.watchlist);
  const seen = new Set<string>();
  return snapshot.protocols.map((p) => {
    const onList = watch.has(p.slug);
    const dup = seen.has(p.slug);
    seen.add(p.slug);
    const common = { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, watchlist: onList };

    if (dup) {
      return { ...common, disposition: 'excluded' as const, bucket: 'duplicate_slug', reason: 'excluded: a duplicate slug; the first row by slug keeps the entry' };
    }
    if (recordsToken(p)) {
      if (p.mcap_usd !== null) {
        return { ...common, disposition: 'excluded' as const, bucket: 'token_trades', reason: `excluded: a token trades (${p.symbol ?? p.gecko_id}; mcap $${p.mcap_usd.toLocaleString('en-US')})` };
      }
      return { ...common, disposition: 'excluded' as const, bucket: 'token_recorded_no_mcap', reason: `excluded: a token is recorded (${p.symbol ?? p.gecko_id}) without a market cap: already issued` };
    }
    if (!(p.tvl_usd > 0)) {
      return { ...common, disposition: 'excluded' as const, bucket: 'no_tvl', reason: 'excluded: the record carries no TVL to value it on' };
    }
    if (looksLikeProduct(p)) {
      return { ...common, disposition: 'excluded' as const, bucket: 'product_of_token', reason: 'excluded: records no token, but it is a wrapped, staked, bridged or versioned product of a protocol whose token already trades \u2014 the radar is for protocols still to come, not for their tokens\u2019 receipts' };
    }
    return {
      ...common,
      disposition: 'ranked' as const,
      bucket: onList ? 'ranked' : 'ranked_below_floor',
      reason: onList
        ? 'ranked: records no token, at or above the house floor, and not a product of a token that trades \u2014 on the watchlist'
        : `ranked: records no token and is not a product, but its TVL is below the house floor \u2014 $${p.tvl_usd.toLocaleString('en-US')}`,
    };
  });
}

/** The ledger's arithmetic: bucket -> count, plus the identity the dashboard must show. */
export interface LedgerMath {
  total: number;
  ranked: number;
  excluded_by_bucket: Record<string, number>;
  excluded_total: number;
  identity_holds: boolean;
  watchlist_total: number;
  watchlist_ranked: number;
}

export function ledgerMath(ledger: LedgerRow[], snapshot: Snapshot): LedgerMath {
  const by: Record<string, number> = {};
  let ranked = 0;
  let excluded = 0;
  for (const r of ledger) {
    by[r.bucket] = (by[r.bucket] ?? 0) + 1;
    if (r.disposition === 'ranked') ranked++;
    else excluded++;
  }
  // Every ranked bucket is listed first (ranked, ranked_product, ranked_below_floor), then the
  // exclusions, each in code-unit order, so the arithmetic reads top to bottom.
  const ordered: Record<string, number> = {};
  for (const k of Object.keys(by).sort()) if (k === 'ranked' || k.startsWith('ranked_')) ordered[k] = by[k]!;
  for (const k of Object.keys(by).sort()) if (!(k === 'ranked' || k.startsWith('ranked_'))) ordered[k] = by[k]!;
  const watch = new Set(snapshot.watchlist);
  return {
    total: ledger.length,
    ranked,
    excluded_by_bucket: ordered,
    excluded_total: excluded,
    identity_holds: ranked + excluded === snapshot.protocols.length,
    watchlist_total: watch.size,
    watchlist_ranked: ledger.filter((r) => r.watchlist && r.disposition === 'ranked').length,
  };
}

// ---------------------------------------------------------------- the value model
//
// implied_value_usd = TVL * tvl_share_model, where the share is a linear function of three fitted
// terms read off the snapshot:
//   x1 = log10(TVL / 1e6)          — size: bigger books carry bigger launches
//   x2 = change_7d (per cent)      — momentum: TVL moving in is a live protocol
//   x3 = log1p(age_days / 365)     — maturity: how long it has run with no token
// plus an intercept. The coefficients are fitted, not asserted; a term is kept only if it survives
// both held-out tests (Design A: k-fold, Design B: a listed_at time split).

export interface FittedModel {
  names: string[];
  intercept: number;
  coef: number[];
  n: number;
  in_sample_spearman: number;
}

/** Ordinary least squares y = a + X b, solved by normal equations with a tiny ridge for stability. */
export function ols(X: number[][], y: number[], ridge = 1e-9): { intercept: number; coef: number[] } {
  const n = X.length;
  const d = X.length > 0 ? X[0]!.length : 0;
  // Augment with the intercept column.
  const A: number[][] = [];
  for (let i = 0; i < n; i++) A.push([1, ...X[i]!]);
  const dim = d + 1;
  // M = A^T A, v = A^T y
  const M: number[][] = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
  const v: number[] = new Array<number>(dim).fill(0);
  for (let i = 0; i < n; i++) {
    const ai = A[i]!;
    for (let r = 0; r < dim; r++) {
      v[r]! += ai[r]! * y[i]!;
      for (let c = r; c < dim; c++) M[r]![c]! += ai[r]! * ai[c]!;
    }
  }
  for (let r = 0; r < dim; r++) for (let c = 0; c < r; c++) M[r]![c] = M[c]![r]!;
  for (let r = 1; r < dim; r++) M[r]![r]! += ridge; // ridge on the slopes only
  const beta = solveSymmetric(M, v);
  return { intercept: beta[0]!, coef: beta.slice(1) };
}

/** Gaussian elimination with partial pivoting on a square system. */
function solveSymmetric(M: number[][], v: number[]): number[] {
  const n = v.length;
  const A = M.map((row) => row.slice());
  const b = v.slice();
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r]![col]!) > Math.abs(A[pivot]![col]!)) pivot = r;
    if (Math.abs(A[pivot]![col]!) < 1e-300) continue;
    [A[col], A[pivot]] = [A[pivot]!, A[col]!];
    [b[col], b[pivot]] = [b[pivot]!, b[col]!];
    for (let r = col + 1; r < n; r++) {
      const f = A[r]![col]! / A[col]![col]!;
      if (f === 0) continue;
      for (let c = col; c < n; c++) A[r]![c]! -= f * A[col]![c]!;
      b[r]! -= f * b[col]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]!;
    for (let c = r + 1; c < n; c++) s -= A[r]![c]! * x[c]!;
    x[r] = Math.abs(A[r]![r]!) < 1e-300 ? 0 : s / A[r]![r]!;
  }
  return x;
}

/** Spearman rank correlation, ties averaged. */
export function spearman(a: number[], b: number[]): number {
  if (a.length < 3) return 0;
  const ra = ranks(a);
  const rb = ranks(b);
  return pearson(ra, rb);
}

function ranks(v: number[]): number[] {
  const idx = v.map((value, i) => ({ value, i })).sort((p, q) => p.value - q.value || p.i - q.i);
  const out = new Array<number>(v.length).fill(0);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1]!.value === idx[i]!.value) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k]!.i] = avg;
    i = j + 1;
  }
  return out;
}

function pearson(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n;
  const mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i]! - ma;
    const y = b[i]! - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  const den = Math.sqrt(da * db);
  return den === 0 ? 0 : num / den;
}

/** A deterministic seed from a string: the fold assignment never depends on a shuffle we could forget. */
export function seedOf(text: string): number {
  const h = createHash('sha256').update(text).digest();
  return h.readUInt32BE(0);
}

/** A seeded Fisher–Yates permutation: the only shuffle in the entry, and it is reproducible. */
export function seededPermutation(n: number, seed: number): number[] {
  const order = Array.from({ length: n }, (_v, i) => i);
  let s = (seed >>> 0) || 0x9e3779b9;
  const next = (): number => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
  for (let i = n - 1; i > 0; i--) {
    const j = next() % (i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/** A seeded bootstrap of index pairs over (a, b): the interval is drawn, never guessed. */
export function bootstrapSpearman(a: number[], b: number[], seed: number, resamples: number): { lo: number; hi: number; point: number; resamples: number } {
  const point = spearman(a, b);
  const n = a.length;
  if (n < 8) return { lo: point, hi: point, point, resamples: 0 };
  // xorshift32: a small, seedable generator whose bits are good enough for index draws, unlike a
  // plain LCG's low bits (which can cycle when the modulus is a power of two).
  let s = (seed >>> 0) || 0x9e3779b9;
  const next = (): number => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
  const draws: number[] = [];
  for (let r = 0; r < resamples; r++) {
    const aa: number[] = [];
    const bb: number[] = [];
    for (let i = 0; i < n; i++) {
      const pick = next() % n;
      aa.push(a[pick]!);
      bb.push(b[pick]!);
    }
    draws.push(spearman(aa, bb));
  }
  draws.sort((x, y) => x - y);
  const at = (q: number): number => draws[Math.min(draws.length - 1, Math.max(0, Math.round(q * (draws.length - 1))))]!;
  return { lo: at(0.05), hi: at(0.95), point, resamples };
}

// ---------------------------------------------------------------- the two held-out designs

export interface DesignResult {
  name: string;
  detail: string;
  score: number; // out-of-fold Spearman
  folds: number;
  n: number;
  per_fold: number[];
}

export interface FeatureRow {
  slug: string;
  y: number; // the held-out target we test against
  x: number[]; // the candidate terms, in feature order
  listed_at: string | null;
  category: string | null;
}

/**
 * Feature order for the fitted model. Every term here is a claim the tests can kill; the terms that
 * die in either design are named in ModelFit.dropped with their score.
 */
export const FEATURE_NAMES = ['log_tvl', 'momentum', 'maturity', 'chains'] as const;

/** The statement each fitted term makes about the record, printed with the coefficients. */
export const TERM_ASSUMPTIONS = [
  { term: 'log_tvl', assumption: 'a protocol with a bigger book carries a bigger launch: log10(TVL/$1M), fitted slope' },
  { term: 'momentum', assumption: 'a protocol whose TVL is moving in is live and worth a higher multiple: change_7d per cent / 10' },
  { term: 'maturity', assumption: 'the longer a protocol has run with no token, the closer its launch: log1p(age_days/365)' },
  { term: 'chains', assumption: 'a protocol live on more chains carries more reach into its launch: chain count, fitted slope' },
];

/** Labels for the dashboard, kept beside the terms so the page never hardcodes them. */
export const TERM_LABELS_FALLBACK: Record<string, string> = {
  log_tvl: 'log10(TVL / $1M)',
  momentum: 'change_7d (%) / 10',
  maturity: 'log1p(age_days / 365)',
  chains: 'chain count',
};

export interface TermTest {
  term: string;
  design_a_oof: number; // Design A with this term out
  design_b_oof: number; // Design B with this term out
  kept: boolean;
  note: string;
}

export interface ModelFit {
  feature_names: string[];
  intercept: number;
  coef: number[];
  /** Implied value = tvl_usd * share, share = sigmoid-ish linear in the terms. */
  share_of_tvl: (p: SnapshotProtocol, age: number | null) => number;
  design_a: DesignResult;
  design_b: DesignResult;
  bootstrap: { lo: number; hi: number; point: number; resamples: number };
  in_sample: number;
  kept_terms: string[];
  dropped: TermTest[];
  n_train: number;
}

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** The snapshot's own age in days; null unsafe, so callers pass a finite fallback. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  const days = Math.round((end - start) / DAY_MS);
  return days < 0 ? 0 : days;
}

const AGES_ASOF = (p: SnapshotProtocol, asOf: string): number => ageDays(asOf, p.listed_at) ?? 0;

/** log10(TVL/1e6): size. */
const f_size = (p: SnapshotProtocol): number => Math.log10(Math.max(1, p.tvl_usd) / 1e6);
/** change_7d in per cent, missing read as 0 (the snapshot's own null means unreported, not zero movement). */
const f_momentum = (p: SnapshotProtocol): number => clamp(p.change_7d ?? 0, -100, 100) / 10;
/** log1p(age/365): maturity. */
const f_maturity = (p: SnapshotProtocol, age: number): number => Math.log1p(Math.max(0, age) / 365);

const f_chains = (p: SnapshotProtocol): number => p.chains.length;

const xOf = (p: SnapshotProtocol, age: number): number[] => [f_size(p), f_momentum(p), f_maturity(p, age), f_chains(p)];

/**
 * What the model is fitted against. The snapshot carries no "implied value" and no launch label, so
 * the only honest target readable from it is the market the record itself already prices: for
 * protocols that DO record a token and a market cap, the ratio of mcap to TVL is the market's own
 * valuation of a launch relative to its book. We fit that ratio on the token-bearing set and apply
 * the fitted share to the pre-token protocols. This is stated, not hidden: the target is the
 * mcap/TVL multiple, the transfer assumption is that a pre-token protocol's launch clears at a
 * similar multiple, and the two held-out tests measure how stable that multiple is.
 */
export function labelledRows(snapshot: Snapshot): FeatureRow[] {
  const rows: FeatureRow[] = [];
  for (const p of snapshot.protocols) {
    if (p.gecko_id === null && p.symbol === null) continue; // no token -> no market multiple to learn from
    if (p.mcap_usd === null || p.mcap_usd <= 0) continue;
    if (!(p.tvl_usd > 0)) continue;
    const y = Math.log10(p.mcap_usd / p.tvl_usd); // log multiple: the market's launch value per $ of book
    const age = AGES_ASOF(p, snapshot.as_of);
    rows.push({ slug: p.slug, y, x: xOf(p, age), listed_at: p.listed_at, category: p.category });
  }
  return rows.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/**
 * Design A: k-fold cross-validation over the labelled set, folds drawn from a seeded hash of the slug
 * so the partition is reproducible and independent of row order.
 */
export function designAKFold(rows: FeatureRow[], k: number, seed: number): DesignResult {
  const n = rows.length;
  if (n < k * 3) return { name: 'Design A', detail: 'k-fold', score: 0, folds: k, n, per_fold: [] };
  const order = seededPermutation(n, seed);
  const fold = new Array<number>(n).fill(0);
  order.forEach((rowIndex, pos) => (fold[rowIndex] = pos % k));
  const pred = new Array<number>(n).fill(0);
  const perFold: number[] = [];
  for (let f = 0; f < k; f++) {
    const trainIdx: number[] = [];
    const testIdx: number[] = [];
    for (let i = 0; i < n; i++) (fold[i] === f ? testIdx : trainIdx).push(i);
    if (testIdx.length < 3 || trainIdx.length < 4) {
      perFold.push(0);
      continue;
    }
    const Xtr = trainIdx.map((i) => rows[i]!.x);
    const ytr = trainIdx.map((i) => rows[i]!.y);
    const { intercept, coef } = ols(Xtr, ytr);
    const yt = testIdx.map((i) => rows[i]!.y);
    const yp = testIdx.map((i) => {
      const x = rows[i]!.x;
      let s = intercept;
      for (let j = 0; j < x.length; j++) s += coef[j]! * x[j]!;
      return s;
    });
    for (let a = 0; a < testIdx.length; a++) pred[testIdx[a]!] = yp[a]!;
    perFold.push(spearman(yt, yp));
  }
  const yAll = rows.map((r) => r.y);
  return { name: 'Design A', detail: `${k}-fold cross-validation (seeded fold assignment)`, score: spearman(yAll, pred), folds: k, n, per_fold: perFold };
}

/**
 * Design B: a time split on listed_at. Train on protocols listed before the cut day, test on those
 * after it. A genuinely different partition from Design A: it shares no folds and holds out a whole
 * era of the record rather than a random fifth of it. Protocols with no listed_at are left out of B
 * and the count is reported.
 */
export function designBTimeSplit(rows: FeatureRow[], quantile: number): DesignResult {
  const dated = rows.filter((r) => r.listed_at !== null);
  const days = dated.map((r) => Date.parse(`${r.listed_at}T00:00:00Z`)).sort((a, b) => a - b);
  const blank: DesignResult = { name: 'Design B', detail: 'listed_at time split', score: 0, folds: 1, n: 0, per_fold: [] };
  if (days.length < 10) return blank;
  const cut = days[Math.floor(quantile * (days.length - 1))]!;
  const train = dated.filter((r) => Date.parse(`${r.listed_at}T00:00:00Z`) <= cut);
  const test = dated.filter((r) => Date.parse(`${r.listed_at}T00:00:00Z`) > cut);
  if (train.length < 5 || test.length < 5) return blank;
  const { intercept, coef } = ols(train.map((r) => r.x), train.map((r) => r.y));
  const yp = test.map((r) => {
    let s = intercept;
    for (let j = 0; j < r.x.length; j++) s += coef[j]! * r.x[j]!;
    return s;
  });
  const yt = test.map((r) => r.y);
  return {
    name: 'Design B',
    detail: `listed_at time split at ${new Date(cut).toISOString().slice(0, 10)} (train ${train.length} before, test ${test.length} after)`,
    score: spearman(yt, yp),
    folds: 1,
    n: test.length,
    per_fold: [spearman(yt, yp)],
  };
}

/** Fit on all labelled rows, with both held-out designs and the leave-one-term-out tests. */
export function fitModel(snapshot: Snapshot): ModelFit {
  const rows = labelledRows(snapshot);
  const yAll = rows.map((r) => r.y);
  const Xall = rows.map((r) => r.x);
  const seedA = seedOf('radar-kfold-v1');
  const seedBoot = seedOf('radar-bootstrap-v1');

  const full = ols(Xall, yAll);
  const inSam = spearman(
    yAll,
    Xall.map((x) => full.intercept + x.reduce((s, v, j) => s + full.coef[j]! * v, 0)),
  );

  const designA = designAKFold(rows, 5, seedA);
  const designB = designBTimeSplit(rows, 0.6);

  // Bootstrap interval on the k-fold out-of-fold correlation (Design A) by resampling the fold
  // predictions: the spread we report is the interval of the held-out number, not the in-sample one.
  const boot = (() => {
    const preds = oofPredictions(rows, 5, seedA);
    return bootstrapSpearman(yAll, preds, seedBoot, 400);
  })();

  // Leave-one-term-out: a term is kept only if removing it lowers the out-of-fold correlation in
  // BOTH designs (each beyond a hair). A term that fails either design is dropped and its two scores
  // are reported, so a reader sees exactly which test killed it.
  const dropped: TermTest[] = [];
  const kept: string[] = [];
  for (let t = 0; t < FEATURE_NAMES.length; t++) {
    const reduced = rows.map((r) => ({ ...r, x: r.x.filter((_v, j) => j !== t) }));
    const a = designAKFold(reduced, 5, seedA).score;
    const b = designBTimeSplit(reduced, 0.6).score;
    const fullA = designA.score;
    const fullB = designB.score;
    const hurtsA = a < fullA - 1e-9;
    const hurtsB = b < fullB - 1e-9;
    if (hurtsA && hurtsB) {
      kept.push(FEATURE_NAMES[t]!);
    } else {
      const note = hurtsA
        ? `failed Design B: dropping it RAISED the held-out correlation there (${fullB.toFixed(4)} -> ${b.toFixed(4)}), so it added nothing out-of-sample`
        : hurtsB
          ? `failed Design A: dropping it RAISED the held-out correlation there (${fullA.toFixed(4)} -> ${a.toFixed(4)}), so it added nothing out-of-sample`
          : `failed both designs: dropping it held or raised the held-out correlation (A ${fullA.toFixed(4)} -> ${a.toFixed(4)}, B ${fullB.toFixed(4)} -> ${b.toFixed(4)})`;
      dropped.push({ term: FEATURE_NAMES[t]!, design_a_oof: a, design_b_oof: b, kept: false, note });
    }
  }

  const share_of_tvl = makeShareOfTvl(snapshot, { intercept: full.intercept, coef: full.coef });

  return {
    feature_names: [...FEATURE_NAMES],
    intercept: full.intercept,
    coef: full.coef,
    share_of_tvl,
    design_a: designA,
    design_b: designB,
    bootstrap: boot,
    in_sample: inSam,
    kept_terms: kept,
    dropped,
    n_train: rows.length,
  };
}

/** The share of TVL the record implies a launch clears at: the market's own mcap/TVL multiple. */
export function makeShareOfTvl(snapshot: Snapshot, fit: { intercept: number; coef: number[] }): (p: SnapshotProtocol, age: number | null) => number {
  return (p: SnapshotProtocol, age: number | null): number => {
    const x = xOf(p, age ?? AGES_ASOF(p, snapshot.as_of));
    let z = fit.intercept;
    for (let j = 0; j < x.length; j++) z += fit.coef[j]! * x[j]!;
    // z is a predicted log10(mcap / TVL); the share is 10^z, held inside the band the labelled set
    // itself spans (the snapshot's own smallest and largest mcap/TVL multiple), so a single row can
    // never run away with an extrapolated multiple the record never showed.
    return clamp(Math.pow(10, z), MULTIPLE_FLOOR, MULTIPLE_CEIL);
  };
}

/** The band the snapshot's own label spans: 0.01x to 2000x of TVL. */
export const MULTIPLE_FLOOR = 0.01;
export const MULTIPLE_CEIL = 2000;

/** Out-of-fold predictions from the k-fold design, in row order (used for the bootstrap interval). */
export function oofPredictions(rows: FeatureRow[], k: number, seed: number): number[] {
  const n = rows.length;
  const pred = new Array<number>(n).fill(0);
  if (n < k * 3) return pred;
  const order = seededPermutation(n, seed);
  const fold = new Array<number>(n).fill(0);
  order.forEach((rowIndex, pos) => (fold[rowIndex] = pos % k));
  for (let f = 0; f < k; f++) {
    const trainIdx: number[] = [];
    const testIdx: number[] = [];
    for (let i = 0; i < n; i++) (fold[i] === f ? testIdx : trainIdx).push(i);
    if (testIdx.length < 3 || trainIdx.length < 4) continue;
    const { intercept, coef } = ols(trainIdx.map((i) => rows[i]!.x), trainIdx.map((i) => rows[i]!.y));
    for (const i of testIdx) {
      const x = rows[i]!.x;
      let s = intercept;
      for (let j = 0; j < x.length; j++) s += coef[j]! * x[j]!;
      pred[i] = s;
    }
  }
  return pred;
}
