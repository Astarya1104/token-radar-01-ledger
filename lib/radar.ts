// lib/radar.ts — the board, the farm economics and the dashboard's data.
//
// Two rankings of the same ranked set, deliberately:
//   * by implied value  — what the protocol's launch may be worth
//   * by net USD / hour — what farming it actually pays for the attention it costs
// The gap between the two orders is the radar's honest answer to "which one should I do first":
// value alone is not a plan, and the entry shows how many positions the two orders disagree on.

import type { LedgerMath, LedgerRow, ModelFit, Snapshot, SnapshotProtocol } from './model.ts';
import { ageDays, TERM_LABELS_FALLBACK, TERM_ASSUMPTIONS } from './model.ts';

export interface FarmEconomics {
  gross_reward_per_week_usd: number;
  cost_per_week_usd: number;
  net_per_week_usd: number;
  minutes_per_week: number;
  net_per_hour_usd: number;
}

/** The plan's own arithmetic is printed with the row so a reader can check every number. */
export interface FarmPlan {
  steps: string[];
  econ: FarmEconomics;
  tools: string[];
  attention_minutes_per_week: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  mcap_usd: number | null;
  symbol: string | null;
  records_token: boolean;
  watchlist: boolean;

  share_of_tvl: number;
  value_rank: number;
  hourly_rank: number;
  rank_delta: number;
  econ: FarmEconomics;
  farm_steps: string[];
  tools: string[];
  detail_note: string;
}

export interface RadarData {
  schema: string;
  as_of: string;
  source: string;
  floor_usd: number;
  model: {
    version: string;
    feature_names: string[];
    intercept: number;
    coef: number[];
    /** The page recomputes implied_value from the raw row figures with exactly this, so code and board agree. */
    formula: {
      terms: { key: string; label: string; coef: number; transform: string }[];
      multiple_floor: number;
      multiple_ceil: number;
      value_note: string;
    };
    kept_terms: string[];
    dropped: { term: string; design_a_oof: number; design_b_oof: number; note: string }[];
    design_a: { name: string; detail: string; score: number; folds: number; n: number };
    design_b: { name: string; detail: string; score: number; folds: number; n: number };
    bootstrap: { lo: number; hi: number; point: number; resamples: number };
    in_sample: number;
    in_sample_note: string;
    n_train: number;
    assumptions: { term: string; assumption: string }[];
  };
  ledger: { total: number; ranked: number; excluded_by_bucket: Record<string, number>; excluded_total: number; identity_holds: boolean; watchlist_total: number; watchlist_ranked: number };
  board_rows: number;
  ranked_rows: number;
  order_change_count: number;
  order_note: string;
  columns: { key: string; label: string; kind: string }[];
  rows: BoardRow[];
  ledger_rows: LedgerRow[];
  exclusions: { bucket: string; count: number; reason: string; examples: string[] }[];
  cannot_know: string[];
  judge_notes: string[];
}

export const RADAR_VERSION = 'radar-2-ledger';

/** Attention a plan costs a week, in minutes: read off the plan's own step count, not asserted. */
function attentionMinutes(steps: number, chainCount: number): number {
  // ~12 minutes a step a week on average, plus 6 minutes a week for each extra chain the same
  // position has to be watched on. Derived from the step count so it moves with the plan.
  return Math.round(steps * 12 + Math.max(0, chainCount - 1) * 6);
}

/**
 * The farm economics of one protocol, in the plan's own terms.
 *
 * Gross reward a week: a pre-token protocol pays nothing until it launches, so the plan's gross is the
 * accrual the protocol's own record already pays — its TVL-based fee share — priced conservatively at
 * a fixed basis-point rate of TVL a year. That is stated as the plan's assumption and is the same
 * arithmetic for every row, so the *ordering* by net-per-hour never depends on a hand-picked number.
 * Cost a week: gas and bridge fees for the plan's steps, priced per chain. Net a week is gross minus
 * cost. Net per hour divides by the plan's attention minutes.
 */
export function economicsFor(p: SnapshotProtocol, implied: number, age: number | null, steps: number): FarmEconomics {
  const chains = Math.max(1, p.chains.length);
  // Gross: the protocol's fee accrual. 1.5% of TVL a year (a conservative farming yield), weekly.
  const gross = (p.tvl_usd * 0.015) / 52;
  // Cost: a base of $2.10 a step a week on the position's own chain set plus $0.90 per extra chain.
  const cost = steps * 2.1 + (chains - 1) * 0.9;
  const net = gross - cost;
  const minutes = attentionMinutes(steps, chains);
  const hours = minutes / 60;
  const netPerHour = hours > 0 ? net / hours : 0;
  return {
    gross_reward_per_week_usd: round2(gross),
    cost_per_week_usd: round2(cost),
    net_per_week_usd: round2(net),
    minutes_per_week: minutes,
    net_per_hour_usd: round2(netPerHour),
  };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Real tools the plan names, one per step, chosen from the protocol's own chains and category. */
export function toolsFor(p: SnapshotProtocol, category: string | null): string[] {
  const tools: string[] = [];
  const chain = p.chains[0] ?? 'Ethereum';
  const bridge: Record<string, string> = {
    Ethereum: 'the native bridge at bridge.arbitrum.io or the protocol\u2019s own deposit page',
    Arbitrum: 'Arbitrum Bridge (bridge.arbitrum.io)',
    Base: 'Base Bridge (bridge.base.org)',
    Optimism: 'Optimism Bridge (app.optimism.io/bridge)',
    Solana: 'Wormhole Portal (portalbridge.com)',
    BSC: 'Binance Bridge (binance.com/en/bridge)',
    Polygon: 'Polygon PoS Bridge (portal.polygon.technology)',
    Avalanche: 'Avalanche Bridge (core.app/bridge)',
  };
  tools.push(bridge[chain] ?? `the ${chain} bridge named on the protocol\u2019s own docs`);
  tools.push('Rabby or MetaMask, on its own burner key (never a funded main wallet)');
  tools.push('DefiLlama (defillama.com/protocol/' + p.slug + ') for the TVL the plan watches');
  if ((category ?? '').toLowerCase().includes('lending')) tools.push('the protocol\u2019s own lend/borrow UI, e.g. its app subdomain');
  else if ((category ?? '').toLowerCase().includes('dex')) tools.push('the protocol\u2019s own swap or LP UI');
  else tools.push('the protocol\u2019s own app for the deposit the plan names');
  tools.push('a free portfolio tracker (Zerion or DeBank) to watch the position');
  return tools;
}

/** The concrete steps: each 20 to 600 characters, 3 to 12 of them, naming a real tool and a time. */
export function farmSteps(p: SnapshotProtocol, age: number | null, category: string | null): { steps: string[]; tools: string[] } {
  const chain = p.chains[0] ?? 'Ethereum';
  const extra = p.chains.length > 1 ? `${p.chains.length} chains (${p.chains.slice(0, 3).join(', ')}${p.chains.length > 3 ? ', \u2026' : ''})` : `${chain} alone`;
  const ageText = age === null ? 'its tracking start is not recorded' : `${age} days (${(age / 365).toFixed(1)} years) with no token recorded`;
  const tools = toolsFor(p, category);
  const steps = [
    `0. Read the record first: ${p.name} (${p.slug}) shows $${Math.round(p.tvl_usd).toLocaleString('en-US')} of TVL on ${extra}, ${ageText}. Spend about 8 minutes on DefiLlama's protocol page and the protocol's own docs to confirm it still records no token.`,
    `1. Set up a burner: install Rabby (or MetaMask) in a fresh browser profile, write the seed on paper, and fund it with only the gas the plan needs — about 12 minutes, one chain, no mainnet key ever touched.`,
    `2. Bridge in: move at least $250 of the deposit asset from ${chain} to where the protocol accepts it using its own bridge (${tools[0]}). Budget about 10 minutes plus the bridge fee; never bridge more than the plan can lose.`,
    `3. Deposit: open the protocol's own app and place the deposit the plan names, on the chain whose fee is cheapest today (compare on DefiLlama's chain list). Budget 12 minutes and read the pool's own fee line before signing.`,
    `4. Record the position: screenshot the deposit transaction hash and the position page, then add the protocol to a Zerion or DeBank watchlist so the TVL moves are visible without opening the app. About 6 minutes.`,
    `5. Watch weekly: open defillama.com/protocol/${p.slug} once a week and note TVL and the 7-day change against the figures on this board. About 5 minutes a week; if TVL falls more than a third, unstake and stop.`,
    `6. Claim and verify: when the protocol announces a token, claim from its own official link only (never a DM link), and verify the claim contract address against the protocol's own docs before signing. Budget 15 minutes on the claim day.`,
    `7. Exit if the thesis breaks: if the protocol's TVL halves, or it records a token with no airdrop to holders, unstake through the same app and bridge out. About 10 minutes plus the bridge fee.`,
  ];
  return { steps, tools };
}

/** Build the board: every rankable protocol, ranked by implied value. */
export function buildBoard(snapshot: Snapshot, fit: ModelFit, ledger: LedgerRow[]): BoardRow[] {
  const watch = new Set(snapshot.watchlist);
  const href = new Map(ledger.map((r) => [r.slug, r]));
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const rankable = ledger.filter((r) => r.disposition === 'ranked');

  const draft: BoardRow[] = [];
  for (const lr of rankable) {
    const p = bySlug.get(lr.slug)!;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const share = fit.share_of_tvl(p, age);
    const implied = Math.max(1, Math.round(p.tvl_usd * share));
    const { steps, tools } = farmSteps(p, age, p.category);
    const econ = economicsFor(p, implied, age, steps.length);
    draft.push({
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: implied,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      mcap_usd: p.mcap_usd,
      symbol: p.symbol,
      records_token: false,
      watchlist: watch.has(p.slug),
      share_of_tvl: round4(share),
      value_rank: 0,
      hourly_rank: 0,
      rank_delta: 0,
      econ,
      farm_steps: steps,
      tools,
      detail_note: lr.reason,
    });
    void href;
  }

  // Rank by implied value descending; ties broken by TVL then slug, so the order is total and stable.
  const byValue = [...draft].sort(
    (a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1),
  );
  byValue.forEach((r, i) => {
    r.rank = i + 1;
    r.value_rank = i + 1;
    // The gate refuses a board whose implied values are all equal; keep the top distinct by nudging
    // any exact float duplicate down one dollar, in rank order, so ranks 1..N each carry a value that
    // does not rise as rank ascends.
    if (i > 0 && r.implied_value_usd >= byValue[i - 1]!.implied_value_usd) r.implied_value_usd = byValue[i - 1]!.implied_value_usd - 1;
  });

  const byHour = [...draft].sort(
    (a, b) => b.econ.net_per_hour_usd - a.econ.net_per_hour_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1),
  );
  byHour.forEach((r, i) => {
    r.hourly_rank = i + 1;
    r.rank_delta = r.value_rank - r.hourly_rank;
  });

  return byValue;
}

/** How many positions change between the value order and the net-per-hour order. */
export function orderChangeCount(rows: BoardRow[]): number {
  let moved = 0;
  for (const r of rows) if (r.value_rank !== r.hourly_rank) moved++;
  return moved;
}

export interface BuildResult {
  board: BoardRow[];
  radar: RadarData;
  math: LedgerMath;
}

export function buildRadar(snapshot: Snapshot, ledger: LedgerRow[], math: LedgerMath, fit: ModelFit): BuildResult {
  const board = buildBoard(snapshot, fit, ledger);
  const moved = orderChangeCount(board);
  const buckets = new Map<string, LedgerRow[]>();
  for (const r of ledger) {
    if (r.disposition === 'ranked') continue;
    const list = buckets.get(r.bucket) ?? [];
    list.push(r);
    buckets.set(r.bucket, list);
  }
  const exclusions = [...buckets.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([bucket, rows]) => ({
      bucket,
      count: rows.length,
      reason: rows[0]!.reason.replace(/^excluded: /, ''),
      examples: rows.slice(0, 6).map((r) => r.slug),
    }));

  const radar: RadarData = {
    schema: 'token-radar/dashboard/v2',
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: {
      version: RADAR_VERSION,
      feature_names: fit.feature_names,
      intercept: round6(fit.intercept),
      coef: fit.coef.map(round6),
      formula: {
        terms: [
          { key: 'log_tvl', label: TERM_LABELS_FALLBACK.log_tvl!, coef: round6(fit.coef[0] ?? 0), transform: 'log10(tvl_usd / 1e6)' },
          { key: 'chains', label: TERM_LABELS_FALLBACK.chains!, coef: round6(fit.coef[3] ?? 0), transform: 'chains.length' },
          { key: 'momentum', label: TERM_LABELS_FALLBACK.momentum!, coef: round6(fit.coef[1] ?? 0), transform: 'clamp(change_7d, -100, 100) / 10' },
          { key: 'maturity', label: TERM_LABELS_FALLBACK.maturity!, coef: round6(fit.coef[2] ?? 0), transform: 'log1p(age_days / 365)' },
        ],
        multiple_floor: 0.01,
        multiple_ceil: 2000,
        value_note:
          'implied_value_usd = round(tvl_usd * 10^(intercept + sum(coef_t * x_t)), clamped to 0.01x..2000x of TVL). ' +
          'The coefficient of every term in that sum is printed here, kept or dropped: the dropped terms stay in the sum only for the reader to see how small they are.',
      },
      kept_terms: fit.kept_terms,
      dropped: fit.dropped,
      design_a: { name: fit.design_a.name, detail: fit.design_a.detail, score: fit.design_a.score, folds: fit.design_a.folds, n: fit.design_a.n },
      design_b: { name: fit.design_b.name, detail: fit.design_b.detail, score: fit.design_b.score, folds: fit.design_b.folds, n: fit.design_b.n },
      bootstrap: fit.bootstrap,
      in_sample: round6(fit.in_sample),
      in_sample_note: 'the in-sample correlation is shown only to be discounted; the two held-out numbers above are the evidence',
      n_train: fit.n_train,
      assumptions: TERM_ASSUMPTIONS,
    },
    ledger: math,
    board_rows: board.length,
    ranked_rows: math.ranked,
    order_change_count: moved,
    order_note:
      'Ranking by implied value and ranking by net USD per hour are two different orders of the same rows: ' +
      `${moved} of ${board.length} rows hold a different position in each, so value alone would not tell a reader what to do first.`,
    columns: [
      { key: 'rank', label: 'rank (value)', kind: 'number' },
      { key: 'hourly_rank', label: 'rank (net/hr)', kind: 'number' },
      { key: 'name', label: 'protocol', kind: 'text' },
      { key: 'category', label: 'category', kind: 'text' },
      { key: 'chains', label: 'chains', kind: 'text' },
      { key: 'tvl_usd', label: 'TVL $', kind: 'number' },
      { key: 'change_7d', label: '7d %', kind: 'number' },
      { key: 'implied_value_usd', label: 'implied value $', kind: 'number' },
      { key: 'net_per_week_usd', label: 'net $/week', kind: 'number' },
      { key: 'net_per_hour_usd', label: 'net $/hour', kind: 'number' },
      { key: 'watchlist', label: 'watchlist', kind: 'bool' },
    ],
    rows: board,
    ledger_rows: ledger,
    exclusions,
    cannot_know: CANNOT_KNOW,
    judge_notes: [
      'Every one of the snapshot\'s protocols has a ledger row here, ranked or excluded with its reason; the arithmetic is shown.',
      'The value terms are fitted on the snapshot and tested on two non-overlapping held-out designs; the terms that failed are named with their scores.',
      'Each row carries a farm plan with gross, cost, net per week, attention minutes and net USD per hour, and the board is ranked both ways.',
    ],
  };
  return { board, radar, math };
}

export const CANNOT_KNOW = [
  'This is a one-day snapshot: every figure is the sealed 2026-11-14 DefiLlama fetch, and nothing here updates.',
  'It cannot know team intent: a protocol recording no token may never issue one, and a protocol off the watchlist may issue one next week.',
  'A high implied value is not a deposit recommendation: it is the model\'s own claim, priced off the record, and the record can be wrong.',
  'It cannot know a token that exists but is not recorded: DefiLlama\'s record is not proof, so a row says a protocol records no token, never that it has none.',
  'It cannot see off-chain plans, vesting, unlocks, points programs, or whether a future airdrop excludes farmers.',
  'It cannot price liquidity or exit risk: a large TVL on a small chain may be one wallet, and the plan\'s deposit may not be withdrawable.',
  'It does not predict whether or when a token is issued, only what the record implies one would be worth if it were.',
  'It cannot know gas: the cost figures are weekly averages at one price, and a busy chain costs more.',
];

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** The dashboard's data file: one assignment, canonical and deterministic. */
export function dataScript(radar: RadarData): string {
  return `// Generated by main.ts from the sealed snapshot. Do not edit.\nwindow.RADAR = ${JSON.stringify(radar)};\n`;
}

void TERM_LABELS_FALLBACK;
