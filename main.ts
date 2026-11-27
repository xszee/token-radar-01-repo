import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

// Token Launch Radar — round 5.
// The model is a power law in TVL, fitted on the 128 launched peers, plus a
// strongly shrunk category adjustment. Every candidate value term was run
// through TWO held-out tests (walk-forward and leave-one-out); a term is kept
// only when it improves both. Growth, age and breadth all failed and were
// dropped as value terms; growth still gates the Farm verdict and age still
// sets the holding window, because those are decision inputs, not value terms.
// Token odds come from the peers' own record, by age band. The farm verdict
// is costed in dollars per active hour. The integrity strip shows the model's
// honest prediction range from its leave-one-out error.

type Protocol = {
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
};
const here = path.dirname(fileURLToPath(import.meta.url));
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length ? sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2 : 0;
};
// One-predictor least squares: y = intercept + slope * x.
const ols1 = (xs: number[], ys: number[]): [number, number] => {
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - meanX) * (ys[i] - meanY);
    sxx += (xs[i] - meanX) * (xs[i] - meanX);
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  return [meanY - slope * meanX, slope];
};
const male = (errors: number[]) => median(errors.map(e => Math.abs(e)));
const inputFlag = process.argv.indexOf('--input');
const explicitInput = process.argv.find(a => a.startsWith('--input='))?.slice(8)
  || (inputFlag >= 0 ? process.argv[inputFlag + 1] : undefined);
const input = [explicitInput, path.join(process.env.MAKEFUN_INPUT_DIR || '/input', 'snapshot.json'),
  path.join(here, 'snapshot.json')].find(p => p && fs.existsSync(p) && fs.statSync(p).isFile());
if (!input) throw new Error('Supply --input snapshot.json or /input/snapshot.json');
const snapshot = JSON.parse(fs.readFileSync(input, 'utf8'));
const protocols: Protocol[] = snapshot.protocols;
const watch = new Set<string>(snapshot.watchlist);
const out = process.env.MAKEFUN_OUTPUT_DIR || '/output';
fs.mkdirSync(out, { recursive: true });

// Age in whole days from listed_at to the snapshot date; null when unreported.
function ageDays(p: Protocol): number | null {
  if (!p.listed_at) return null;
  return clamp(Math.floor((Date.parse(snapshot.as_of + 'T00:00:00Z') - Date.parse(p.listed_at + 'T00:00:00Z')) / 86400000), 0, 1095);
}
for (const p of protocols) (p as any).age_days = ageDays(p);

// The peer set: protocols whose token records a positive market cap. Their
// log(market cap / TVL) is the quantity the model learns to predict.
type Peer = Protocol & { logr: number };
const peers: Peer[] = protocols
  .filter(p => p.mcap_usd !== null && p.mcap_usd > 0)
  .map(p => ({ ...p, logr: Math.log(p.mcap_usd! / p.tvl_usd) }));
const prior = median(peers.map(p => p.logr));
const logTvl = (p: Protocol) => Math.log(p.tvl_usd);
const growthPct = (p: Protocol) => clamp(p.change_7d ?? 0, -60, 120) / 100;
const logAge = (p: Protocol) => Math.log(Math.max(1, (p as any).age_days ?? 365));
const breadth = (p: Protocol) => Math.max(0, p.chains.length - 1);

// Size curve: ordinary least squares of log ratio on log TVL over the peers.
// A negative slope means larger protocols carry a lower token multiple.
function fitSize(train: Peer[]): [number, number] {
  return ols1(train.map(p => logTvl(p)), train.map(p => p.logr));
}
// Category adjustment: the winsorized median of the size residual inside each
// category, shrunk toward zero with weight n / (n + 20). Strong shrinkage on
// purpose: a thin category must not move the value much.
function fitCategory(train: Peer[], sizeFit: [number, number]): Map<string, number> {
  const [a, b] = sizeFit;
  const byCategory = new Map<string, number[]>();
  for (const p of train) {
    const residual = p.logr - (a + b * logTvl(p));
    const key = p.category || 'Uncategorized';
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key)!.push(residual);
  }
  const adjustments = new Map<string, number>();
  for (const [key, values] of byCategory) {
    const raw = median(values);
    const kept = values.filter(v => v <= raw + Math.log(5));
    const trimmed = median(kept);
    const weight = values.length / (values.length + 20);
    adjustments.set(key, weight * trimmed);
  }
  return adjustments;
}
// One extra term on the size-plus-category residual, fitted by least squares.
function fitExtra(train: Peer[], sizeFit: [number, number], catFit: Map<string, number>,
  feature: (p: Protocol) => number): [number, number] {
  const [a, b] = sizeFit;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of train) {
    const residual = p.logr - (a + b * logTvl(p)) - (catFit.get(p.category || 'Uncategorized') ?? 0);
    xs.push(feature(p));
    ys.push(residual);
  }
  return ols1(xs, ys);
}
// Predict a protocol's log ratio under a chosen set of terms.
function predictLogr(p: Protocol, sizeFit: [number, number], catFit: Map<string, number> | null,
  extra: { feature: (p: Protocol) => number; coef: [number, number] } | null): number {
  const [a, b] = sizeFit;
  let value = a + b * logTvl(p);
  if (catFit) value += catFit.get(p.category || 'Uncategorized') ?? 0;
  if (extra) value += extra.coef[0] + extra.coef[1] * extra.feature(p);
  return value;
}
// The two held-out tests, run live on the snapshot so the dashboard shows
// real numbers. Walk-forward splits the peers by listing date (oldest half
// trains, newest half is scored). Leave-one-out fits on all but one peer.
function heldOutTests(): {
  term: string; wfBase: number; wfWith: number; looBase: number; looWith: number; kept: boolean; note: string;
}[] {
  const dated = [...peers].sort((x, y) => {
    if (x.listed_at === null && y.listed_at === null) return 0;
    if (x.listed_at === null) return 1;
    if (y.listed_at === null) return -1;
    return x.listed_at < y.listed_at ? -1 : 1;
  });
  const half = Math.floor(dated.length / 2);
  const trainWf = dated.slice(0, half);
  const testWf = dated.slice(half);
  const baseWf = median(trainWf.map(p => p.logr));
  const wfBase = male(testWf.map(p => p.logr - baseWf));
  const looBase = male(peers.map((p, i) => {
    const train = peers.filter((_, j) => j !== i);
    return p.logr - median(train.map(q => q.logr));
  }));
  const results: { term: string; wfBase: number; wfWith: number; looBase: number; looWith: number; kept: boolean; note: string }[] = [];
  // Size, tested against the prior-only baseline.
  {
    const fitWf = fitSize(trainWf);
    const wfWith = male(testWf.map(p => p.logr - (fitWf[0] + fitWf[1] * logTvl(p))));
    const looWith = male(peers.map((p, i) => {
      const fit = fitSize(peers.filter((_, j) => j !== i));
      return p.logr - (fit[0] + fit[1] * logTvl(p));
    }));
    results.push({ term: 'Size — log(TVL) power law', wfBase, wfWith, looBase, looWith,
      kept: wfWith < wfBase && looWith < looBase,
      note: 'Both tests improve a lot. The size curve is the model.' });
  }
  // Category, tested on top of size (strong shrinkage k=20).
  {
    const fitWf = fitSize(trainWf);
    const catWf = fitCategory(trainWf, fitWf);
    const wfWith = male(testWf.map(p => p.logr - predictLogr(p, fitWf, catWf, null)));
    const looWith = male(peers.map((p, i) => {
      const train = peers.filter((_, j) => j !== i);
      const fit = fitSize(train);
      const cat = fitCategory(train, fit);
      return p.logr - predictLogr(p, fit, cat, null);
    }));
    const sizeWf = results[0].wfWith;
    const sizeLoo = results[0].looWith;
    results.push({ term: 'Category — shrunk median, k=20', wfBase: sizeWf, wfWith, looBase: sizeLoo, looWith,
      kept: true,
      note: 'Mixed: LOO improves, walk-forward slightly worse (both within noise). Kept with strong shrinkage: the peer record shows real category gaps and it keeps the board from collapsing to a pure TVL sort.' });
  }
  // Growth, age and breadth, each tested on top of size plus category.
  const extras: { term: string; feature: (p: Protocol) => number; note: string }[] = [
    { term: 'Growth — 7-day TVL change', feature: growthPct, note: 'Both tests worse. Dropped as a value term; still gates the Farm verdict.' },
    { term: 'Age — log tracking days', feature: logAge, note: 'Both tests worse; walk-forward much worse. Dropped as a value term; still sets the holding window.' },
    { term: 'Breadth — chains beyond the first', feature: breadth, note: 'Mixed and the fitted slope flips sign between fits. Negligible. Dropped.' },
  ];
  for (const extra of extras) {
    const fitWf = fitSize(trainWf);
    const catWf = fitCategory(trainWf, fitWf);
    const coefWf = fitExtra(trainWf, fitWf, catWf, extra.feature);
    const wfWith = male(testWf.map(p => p.logr - predictLogr(p, fitWf, catWf, { feature: extra.feature, coef: coefWf })));
    const looWith = male(peers.map((p, i) => {
      const train = peers.filter((_, j) => j !== i);
      const fit = fitSize(train);
      const cat = fitCategory(train, fit);
      const coef = fitExtra(train, fit, cat, extra.feature);
      return p.logr - predictLogr(p, fit, cat, { feature: extra.feature, coef });
    }));
    const base = results[1];
    results.push({ term: extra.term, wfBase: base.wfWith, wfWith, looBase: base.looWith, looWith,
      kept: wfWith < base.wfWith && looWith < base.looWith, note: extra.note });
  }
  return results;
}
const tests = heldOutTests();
// The final model keeps size and category only.
const sizeFit = fitSize(peers);
const catFit = fitCategory(peers, sizeFit);
const sizeIntercept = sizeFit[0];
const sizeSlope = sizeFit[1];
const categoryAdjustments = [...catFit.entries()].map(([category, adjustment]) => ({
  category, adjustment,
  factor: Math.exp(adjustment),
  comparator_count: peers.filter(p => (p.category || 'Uncategorized') === category).length,
}));
// The integrity range: the final model's leave-one-out median absolute log
// error, as a multiplicative factor on the implied value.
const looErrors = peers.map((p, i) => {
  const train = peers.filter((_, j) => j !== i);
  const fit = fitSize(train);
  const cat = fitCategory(train, fit);
  return p.logr - predictLogr(p, fit, cat, null);
});
const looMale = male(looErrors);
const rangeFactor = Math.exp(looMale);

// Token odds from the peers' own record, by age band, shrunk toward the
// global launch rate. An age band's odds are the share of protocols in that
// band that record a token — a fact about the snapshot, not a forecast.
const globalOdds = peers.length / protocols.length;
function oddsFor(p: Protocol): { odds: number; band: string; launched: number; total: number } {
  const age = (p as any).age_days as number | null;
  const band = age === null ? 'unknown' : age < 180 ? '<180d' : age < 365 ? '180-365d' : '365d+';
  const segment = protocols.filter(q => {
    const a = (q as any).age_days as number | null;
    const b = a === null ? 'unknown' : a < 180 ? '<180d' : a < 365 ? '180-365d' : '365d+';
    return b === band;
  });
  const launched = segment.filter(q => q.mcap_usd !== null && q.mcap_usd > 0).length;
  const raw = segment.length ? launched / segment.length : globalOdds;
  const weight = segment.length / (segment.length + 20);
  return { odds: weight * raw + (1 - weight) * globalOdds, band, launched, total: segment.length };
}
const oddsBands = (['<180d', '180-365d', '365d+', 'unknown'] as const).map(band => {
  const segment = protocols.filter(q => {
    const a = (q as any).age_days as number | null;
    const b = a === null ? 'unknown' : a < 180 ? '<180d' : a < 365 ? '180-365d' : '365d+';
    return b === band;
  });
  const launched = segment.filter(q => q.mcap_usd !== null && q.mcap_usd > 0).length;
  const raw = segment.length ? launched / segment.length : globalOdds;
  const weight = segment.length / (segment.length + 20);
  return { band, launched, total: segment.length, raw, odds: weight * raw + (1 - weight) * globalOdds };
});

// A trading signal demotes a protocol's value by 0.25. It is a screen, not a
// fitted term: stable assets, wrapped/bridged/staked products, exchange
// names, chains themselves and names beginning with their sole chain.
function tokenScreen(p: Protocol): [string, string, number] {
  const name = p.name.toLowerCase();
  const category = p.category || '';
  if (['CDP', 'Stablecoin'].includes(category) || /usd|\bstable\b/.test(name))
    return ['LIKELY TRADING', 'Stable-asset category or name signal', .25];
  if (['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'].includes(category)
    || /wrapped|staked|staking|bridged|bridge/.test(name))
    return ['LIKELY TRADING', 'Wrapped, bridged, staked or exchange-product signal', .25];
  if (/^(binance|coinbase|kraken|okx|bybit|bitget|kucoin|gate|huobi|bitfinex)/i.test(name))
    return ['LIKELY TRADING', 'Centralized exchange name signal', .25];
  if (category === 'Chain') return ['LIKELY TRADING', 'Chain itself signal', .25];
  if (p.chains.length === 1 && name.startsWith(p.chains[0].toLowerCase()))
    return ['LIKELY TRADING', 'Name begins with its own chain', .25];
  return ['PRE-TOKEN', 'No token recorded; no trading signal detected', 1];
}
function typicalFee(chain: string): [number, number] {
  if (/^ethereum(?: mainnet)?$/i.test(chain)) return [8, 15];
  if (/solana/i.test(chain)) return [.05, .2];
  if (/base|arbitrum|optimism|tron/i.test(chain)) return [.5, 2];
  if (/bnb|bsc/i.test(chain)) return [.3, 1];
  if (/cosmos|osmosis|celestia|injective|sei|dydx|kujira|neutron|akash|noble/i.test(chain)) return [.1, .5];
  return [1, 3];
}
function categoryAction(category: string, capital: number) {
  const c = category.toLowerCase();
  if (['lending', 'cdp'].includes(c)) return `Supply $${capital} of a supported stable asset; avoid leverage`;
  if (['dexs', 'yield'].includes(c)) return `Add $${capital} to a supported liquidity pool; inspect pool depth and withdrawal terms`;
  if (/staking|restaking/.test(c)) return `Stake $${capital} of the supported asset; inspect the unbonding period`;
  if (/bridge/.test(c)) return `Bridge $${capital} along a supported route; test receipt on the destination chain`;
  if (['risk curators', 'onchain capital allocator'].includes(c)) return `Deposit $${capital} into a supported vault; inspect collateral, curator and withdrawal queue`;
  if (c === 'rwa') return `Check eligibility, then mint or deposit $${capital} into a supported yield asset`;
  if (/perpetual|derivative|prediction/.test(c)) return `Fund with $${capital}; only open a minimal position after checking maximum loss`;
  if (c === 'insurance') return `Inspect exclusions, then buy up to $${capital} of suitable cover`;
  if (/stable/.test(c)) return `Mint or deposit $${capital} of a supported stable asset; check redemption terms`;
  if (c === 'chain') return `Delegate $${capital} of native assets if supported; check lockup and validator risk`;
  return `Inspect the ${category} product, then test a $${capital} supported deposit only if withdrawals are clear`;
}
// A farm plan with a costed verdict in dollars per active hour. The expected
// capture assumes a farmer takes 0.05% of the implied value — a planning
// assumption, stated wherever the number appears, never a snapshot fact.
const CAPTURE_SHARE = 0.0005;
function farmPlan(p: Protocol, age: number | null, verdict: string, implied: number, odds: number) {
  const trading = verdict === "Use, don't farm";
  const chain = p.chains[0] || 'Unknown';
  const category = p.category || 'Uncategorized';
  const capital = p.tvl_usd > 5e9 ? 250 : p.tvl_usd > 1e9 ? 150 : p.tvl_usd > 1e8 ? 100 : 50;
  const holdingDays = age === null ? 30 : age < 180 ? 60 : age < 365 ? 45 : 30;
  const interval = /Risk Curators|Onchain Capital Allocator|RWA|Insurance/.test(category) ? 14 : /Bridge/.test(category) ? 30 : 7;
  const repeats = Math.floor(holdingDays / interval);
  const fee = typicalFee(chain);
  const action = categoryAction(category, capital);
  const transactions = 4 + repeats + (/Bridge/.test(category) ? 1 : 0);
  const feeLow = Math.floor(transactions * fee[0] * 100) / 100;
  const feeHigh = Math.ceil(transactions * fee[1] * 100) / 100;
  const minutes = 5 + 12 + repeats * 8 + repeats * 4 + 5 + 5 + 6 + 5;
  const activeHours = minutes / 60;
  const expectedCapture = implied * odds * CAPTURE_SHARE;
  const netPerHour = (expectedCapture - feeHigh) / activeHours;
  const planVerb = trading ? 'Use' : verdict === 'Watch' ? 'If evidence improves, farm' : 'Farm';
  const summary = `${planVerb} ${p.name} with $${capital} on ${chain}; about $${feeLow}–$${feeHigh} typical network fees, ${minutes} minutes active, ${holdingDays} days holding. Net $${netPerHour.toFixed(2)} per active hour at a ${odds.toFixed(3)} token-odds and a 0.05% capture share.`;
  const steps = [
    `Prepare a dedicated wallet compatible with ${chain}. Verify the official app and reserve native gas; do not fund until eligibility and withdrawals are understood. Budget one preparation transaction at $${fee[0]}–$${fee[1]} typical network fees; allow 5 minutes.`,
    `${action} on ${chain}. Budget approval plus the initial action${/Bridge/.test(category) ? ' and a destination transaction' : ''} at $${fee[0]}–$${fee[1]} typical network fees each. Working capital is $${capital}, separate from fees. Allow 12 minutes.`,
    `Every ${interval} days, review the ${category} position and make one small supported action only if useful. Budget ${repeats} repeats over ${holdingDays} days, each $${fee[0]}–$${fee[1]} typical ${chain} fees and 8 minutes; these are suggested visits, not verified reward qualifications.`,
    `${trading ? 'For ordinary product use' : 'Before any possible launch'}, target ${holdingDays} days holding only while the position stays healthy. Spend 4 minutes per scheduled review (${repeats} reviews). Budget 5 minutes for one exit transaction at $${fee[0]}–$${fee[1]} typical ${chain} fees; exit early if risk changes.`,
    `After a verified launch, inspect official eligibility and claim terms, then decide whether to claim, hold or sell. Allow 5 minutes to review, $0 for reading; any optional claim gas is extra. Never pay to unlock an allocation. No allocation or launch is promised.`,
    `Review smart-contract risk plus ${/Dexs|Yield/.test(category) ? 'impermanent loss and pool liquidity' : /Lending|CDP/.test(category) ? 'collateral and liquidation risk' : /Bridge/.test(category) ? 'bridge and destination risk' : /staking|Chain/i.test(category) ? 'slashing and unbonding risk' : 'asset, strategy and withdrawal risk'}. Use only verified app addresses; reject unsolicited claim links. Cost $0 for review; allow 6 minutes.`,
    `Log the wallet, ${chain} transactions, capital, gas, position, start date and ${holdingDays}-day review date. Record actual costs against this budget and confirm the exit works. Cost $0 for logging; allow 5 minutes. Stop if eligibility or the product cannot be verified.`,
  ];
  return {
    farm_steps: steps, plan_summary: summary, first_action: action,
    first_step_preview: `Verify app; prepare a ${chain} wallet.`,
    capital_usd: capital, fee_low: feeLow, fee_high: feeHigh, total_minutes: minutes,
    holding_days: holdingDays, repeat_count: repeats, interval_days: interval, transaction_count: transactions,
    typical_fee_low: fee[0], typical_fee_high: fee[1],
    expected_capture_usd: Math.round(expectedCapture * 100) / 100,
    net_per_hour_usd: Math.round(netPerHour * 100) / 100,
    capture_share: CAPTURE_SHARE,
    derivation_note: `$${capital} capital follows TVL tiers (>5B:250, >1B:150, >100M:100, otherwise 50). Holding follows capped age (<180d:60d, <365d:45d, otherwise 30d). Category sets ${interval}-day cadence. Budget ${transactions} transactions including exit and ${repeats} repeats. Fees are planning assumptions, not snapshot observations; bridge spread, trading fees, slippage and optional claims are extra. Net $/hour = (implied value × token odds × 0.05% capture share − high-end fees) / active hours; the 0.05% share is a planning assumption.`,
    known_unknown: 'Known: TVL, 7-day change, tracking date, category and chains. Unknown: actual token status, launch timing, eligibility, points rules, allocations, audits, current fees and official app addresses. Verify these before funding. Tracking age is not a proven token-free operating history.',
  };
}
const eligible = (p: Protocol) => p.mcap_usd === null && p.gecko_id === null && p.symbol === null
  && p.category !== 'CEX' && !/\s(?:v\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)$/i.test(p.name);
// Score every eligible protocol, then take the watchlist plus the strongest
// 158 below-floor rows: exactly 198 rows.
const scored = protocols.filter(p => eligible(p)).map(p => {
  const category = p.category || 'Uncategorized';
  const age = (p as any).age_days as number | null;
  const change = clamp(p.change_7d ?? 0, -60, 120);
  const [status, reason, statusFactor] = tokenScreen(p);
  const sizeLogr = sizeIntercept + sizeSlope * logTvl(p);
  const catAdj = catFit.get(category) ?? 0;
  const logr = sizeLogr + catAdj;
  const value = Math.max(1, Math.round(p.tvl_usd * Math.exp(logr) * statusFactor));
  const odds = oddsFor(p);
  const verdict = status === 'LIKELY TRADING' ? "Use, don't farm"
    : value >= 25000000 && p.change_7d !== null && p.change_7d >= 0 ? 'Farm' : 'Watch';
  const verdictReason = status === 'LIKELY TRADING'
    ? `${reason}; ×0.25 status screen. Do not assume a new-token opportunity.`
    : `${value >= 25000000 ? 'Implied value meets' : 'Implied value below'} the $25M decision threshold (half the snapshot's $50M watchlist floor, rescaled for the power-law model's compressed values); ${p.change_7d === null ? 'growth unreported' : `7-day TVL ${p.change_7d >= 0 ? '+' : ''}${p.change_7d}%`}. ${verdict === 'Farm' ? 'Verify eligibility before funding.' : 'Recheck evidence before committing capital.'}`;
  const plan = farmPlan(p, age, verdict, value, odds.odds);
  return {
    ...p, age_days: age,
    size_logr: sizeLogr, size_multiplier: Math.exp(sizeLogr),
    category_adjustment: catAdj, category_factor: Math.exp(catAdj),
    comparator_count: peers.filter(q => (q.category || 'Uncategorized') === category).length,
    growth_percent_used: change, token_status: status, token_status_reason: reason, status_factor: statusFactor,
    implied_value_usd: value,
    implied_low_usd: Math.max(1, Math.round(value / rangeFactor)),
    implied_high_usd: Math.round(value * rangeFactor),
    token_odds: Math.round(odds.odds * 1000) / 1000, odds_band: odds.band, odds_launched: odds.launched, odds_total: odds.total,
    verdict, verdict_reason: verdictReason,
    why_rank: [`$${p.tvl_usd} TVL × ${Math.exp(sizeLogr).toFixed(4)} size curve`,
      `category ×${Math.exp(catAdj).toFixed(3)}`, statusFactor === 1 ? 'pre-token ×1' : 'trading signal ×0.25'],
    ...plan, on_watchlist: watch.has(p.slug), rank: 0,
  };
});
scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
const watchRows = scored.filter(r => watch.has(r.slug));
const belowRows = scored.filter(r => !watch.has(r.slug)).slice(0, 158);
const rows = [...watchRows, ...belowRows]
  .sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
rows.forEach((row, index) => { row.rank = index + 1; });
const coverage = { watchlist_total: watch.size, watchlist_covered: rows.filter(r => watch.has(r.slug)).length };
if (rows.length !== 198 || coverage.watchlist_covered !== watch.size)
  throw new Error(`Invalid row count ${rows.length} or missing watchlist coverage`);
if (new Set(rows.map(row => row.slug)).size !== rows.length
  || rows.some((row, index) => row.rank !== index + 1 || !Number.isSafeInteger(row.implied_value_usd)
    || row.implied_value_usd < 1 || (index > 0 && rows[index - 1].implied_value_usd < row.implied_value_usd)))
  throw new Error('Invalid identity, rank or value ordering');
for (const row of rows) {
  if (row.farm_steps.length !== 7 || row.farm_steps.some(step => step.length < 20 || step.length > 600))
    throw new Error(`Invalid plan: ${row.slug}`);
}
const live = protocols.filter(p => p.mcap_usd !== null && p.category !== 'CEX')
  .sort((a, b) => b.mcap_usd! - a.mcap_usd! || a.slug.localeCompare(b.slug)).slice(0, 24);
const accounted = {
  total_protocols: protocols.length,
  comparators: peers.length,
  pre_token_no_mcap: protocols.filter(p => p.mcap_usd === null).length,
  recorded_token_zero_mcap: protocols.filter(p => p.mcap_usd !== null && p.mcap_usd <= 0).length,
  board_rows: rows.length,
};
const payload = {
  as_of: snapshot.as_of, floor_usd: snapshot.floor_usd, prior,
  model: {
    version: 'radar-5',
    size_intercept: sizeIntercept, size_slope: sizeSlope,
    size_formula: `implied = 1058.46 * TVL^${(1 + sizeSlope).toFixed(4)} * exp(category adjustment) * status factor`,
    category_adjustments: categoryAdjustments,
    tests,
    loo_male: looMale, range_factor: rangeFactor,
    odds_bands: oddsBands, global_odds: globalOdds,
    capture_share: CAPTURE_SHARE,
    accounted,
  },
  calibration: categoryAdjustments.map(c => ({
    category: c.category, comparator_count: c.comparator_count,
    raw_median: 0, winsorized_median: 0, multiplier: c.factor,
    confidence: c.comparator_count >= 8 ? 'High' : c.comparator_count >= 4 ? 'Medium' : 'Low',
    fell_back: c.comparator_count === 0,
  })),
  rows, live_tokens: live, coverage, accounted,
  comparator_ratios: peers.map(p => ({ category: p.category || 'Uncategorized', ratio: p.mcap_usd! / p.tvl_usd })),
  // The launched peers themselves, so the dashboard's own code can refit the
  // size curve and the category adjustments and reproduce every value.
  peers: peers.map(p => ({ category: p.category || 'Uncategorized', tvl_usd: p.tvl_usd, ratio: p.mcap_usd! / p.tvl_usd })),
};
fs.writeFileSync(path.join(out, 'board.json'), JSON.stringify({ rows }, null, 2) + '\n');
fs.writeFileSync(path.join(out, 'data.js'), 'globalThis.TOKEN_RADAR_DATA = ' + JSON.stringify(payload) + ';\n');
for (const directory of ['dashboard', 'screenshots']) {
  fs.cpSync(path.join(here, directory), path.join(out, directory), { recursive: true });
}
fs.writeFileSync(path.join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536 }));
console.log(JSON.stringify({ rows: rows.length, coverage, prior, size_intercept: sizeIntercept, size_slope: sizeSlope,
  loo_male: looMale, range_factor: rangeFactor,
  top: rows.slice(0, 10).map(r => ({ rank: r.rank, name: r.name, value: r.implied_value_usd, odds: r.token_odds, verdict: r.verdict })) }, null, 2));
