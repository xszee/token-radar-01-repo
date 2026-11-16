import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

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

// The round-3 calibration is retained: trim extreme ratios, shrink sparse
// categories toward the full-snapshot prior, then bound the resulting multiple.
const comparators = protocols.filter(p => p.mcap_usd !== null && p.mcap_usd > 0)
  .map(p => ({ ...p, ratio: p.mcap_usd! / p.tvl_usd }));
const prior = median(comparators.map(p => p.ratio));
const categories = [...new Set(protocols.map(p => p.category || 'Uncategorized'))].sort();
const calibration = categories.map(category => {
  const ratios = comparators.filter(p => (p.category || 'Uncategorized') === category).map(p => p.ratio);
  const n = ratios.length;
  const raw = median(ratios);
  const trimmed = median(ratios.filter(ratio => ratio <= 5 * raw));
  const weight = n / (n + 3);
  return {
    category, comparator_count: n, raw_median: raw, winsorized_median: trimmed,
    multiplier: clamp(weight * trimmed + (1 - weight) * prior, .02, 1.5),
    confidence: n >= 8 ? 'High' : n >= 4 ? 'Medium' : 'Low', fell_back: n === 0,
  };
});
const calibrationByCategory = new Map(calibration.map(c => [c.category, c]));
function ageDays(p: Protocol) {
  if (!p.listed_at) return 365;
  return clamp(Math.floor((Date.parse(snapshot.as_of + 'T00:00:00Z') - Date.parse(p.listed_at + 'T00:00:00Z')) / 86400000), 0, 1095);
}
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
function farmPlan(p: Protocol, age: number, verdict: string) {
  const trading = verdict === "Use, don't farm";
  const chain = p.chains[0] || 'Unknown';
  const category = p.category || 'Uncategorized';
  const capital = p.tvl_usd > 5e9 ? 250 : p.tvl_usd > 1e9 ? 150 : p.tvl_usd > 1e8 ? 100 : 50;
  const holdingDays = age < 180 ? 60 : age < 365 ? 45 : 30;
  const interval = /Risk Curators|Onchain Capital Allocator|RWA|Insurance/.test(category) ? 14 : /Bridge/.test(category) ? 30 : 7;
  const repeats = Math.floor(holdingDays / interval);
  const fee = typicalFee(chain);
  const action = categoryAction(category, capital);
  // Budget preparation + approval + initial action + repeated actions + exit.
  // Bridging may require another route transaction. Trading/LP fees are extra.
  const transactions = 4 + repeats + (/Bridge/.test(category) ? 1 : 0);
  const feeLow = Math.floor(transactions * fee[0] * 100) / 100;
  const feeHigh = Math.ceil(transactions * fee[1] * 100) / 100;
  const minutes = 5 + 12 + repeats * 8 + repeats * 4 + 5 + 5 + 6 + 5;
  const planVerb = trading ? 'Use' : verdict === 'Watch' ? 'If evidence improves, farm' : 'Farm';
  const summary = `${planVerb} ${p.name} with $${capital} on ${chain}; about $${feeLow}–$${feeHigh} typical network fees, ${minutes} minutes active, ${holdingDays} days holding.`;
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
    derivation_note: `$${capital} capital follows TVL tiers (>5B:250, >1B:150, >100M:100, otherwise 50). Holding follows capped age (<180d:60d, <365d:45d, otherwise 30d). Category sets ${interval}-day cadence. Budget ${transactions} transactions including exit and ${repeats} repeats. Fees are planning assumptions, not snapshot observations; bridge spread, trading fees, slippage and optional claims are extra.`,
    known_unknown: 'Known: TVL, 7-day change, tracking date, category and chains. Unknown: actual token status, launch timing, eligibility, points rules, allocations, audits, current fees and official app addresses. Verify these before funding. Tracking age is not a proven token-free operating history.',
  };
}
const eligible = (p: Protocol) => p.mcap_usd === null && p.gecko_id === null && p.symbol === null
  && p.category !== 'CEX' && !/\s(?:v\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)$/i.test(p.name);
const selected = protocols.filter(p => eligible(p) && (watch.has(p.slug) || p.tvl_usd < snapshot.floor_usd));
const rows = selected.map(p => {
  const category = p.category || 'Uncategorized';
  const cal = calibrationByCategory.get(category)!;
  const age = ageDays(p);
  const change = clamp(p.change_7d ?? 0, -60, 120);
  const growth = clamp(1 + change / 100 * (change >= 0 ? .5 : .8), .5, 1.6);
  const maturity = .6 + age / 1095 * .4;
  const breadth = 1 + .05 * Math.min(4, Math.max(0, p.chains.length - 1));
  const [status, reason, statusFactor] = tokenScreen(p);
  const value = Math.max(1, Math.round(p.tvl_usd * cal.multiplier * growth * maturity * breadth * statusFactor));
  const verdict = status === 'LIKELY TRADING' ? "Use, don't farm" : value >= snapshot.floor_usd && p.change_7d !== null && p.change_7d >= 0 ? 'Farm' : 'Watch';
  const verdictReason = status === 'LIKELY TRADING'
    ? `${reason}; ×0.25 status screen. Do not assume a new-token opportunity.`
    : `${value >= snapshot.floor_usd ? 'Implied value meets' : 'Implied value below'} the $50M decision threshold; ${p.change_7d === null ? 'growth unreported' : `7-day TVL ${p.change_7d >= 0 ? '+' : ''}${p.change_7d}%`}. ${verdict === 'Farm' ? 'Verify eligibility before funding.' : 'Recheck evidence before committing capital.'}`;
  const factors = [
    { label: 'growth', value: growth }, { label: 'maturity', value: maturity },
    { label: 'breadth', value: breadth }, { label: 'status', value: statusFactor },
  ].sort((a, b) => Math.abs(Math.log(b.value)) - Math.abs(Math.log(a.value)));
  return {
    ...p, age_days: age, base_multiplier: cal.multiplier, comparator_count: cal.comparator_count,
    raw_median: cal.raw_median, winsorized_median: cal.winsorized_median,
    confidence: cal.confidence, multiplier_fell_back: cal.fell_back,
    growth_percent_used: change, growth_multiplier: growth, maturity_multiplier: maturity,
    breadth_multiplier: breadth, token_status: status, token_status_reason: reason, status_factor: statusFactor,
    implied_value_usd: value, verdict, verdict_reason: verdictReason,
    why_rank: [`$${p.tvl_usd} TVL × ${cal.multiplier.toFixed(4)} category multiple`,
      ...factors.slice(0, 2).map(f => `${f.label} ×${f.value.toFixed(4)}`)],
    ...farmPlan(p, age, verdict), on_watchlist: watch.has(p.slug), rank: 0,
  };
});
rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
rows.forEach((row, index) => { row.rank = index + 1; });
const coverage = { watchlist_total: watch.size, watchlist_covered: rows.filter(r => watch.has(r.slug)).length };
if (rows.length < 100 || rows.length > 4000 || coverage.watchlist_covered !== watch.size)
  throw new Error('Invalid row count or missing watchlist coverage');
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
const payload = {
  as_of: snapshot.as_of, floor_usd: snapshot.floor_usd, prior, calibration, rows,
  live_tokens: live, coverage,
  // Compact evidence lets the dashboard independently reproduce calibration.
  comparator_ratios: comparators.map(p => ({ category: p.category || 'Uncategorized', ratio: p.ratio })),
};
fs.writeFileSync(path.join(out, 'board.json'), JSON.stringify({ rows }, null, 2) + '\n');
fs.writeFileSync(path.join(out, 'data.js'), 'globalThis.TOKEN_RADAR_DATA = ' + JSON.stringify(payload) + ';\n');
for (const directory of ['dashboard', 'screenshots']) {
  fs.cpSync(path.join(here, directory), path.join(out, directory), { recursive: true });
}
fs.writeFileSync(path.join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536 }));
console.log(JSON.stringify({ rows: rows.length, coverage, prior, top: rows.slice(0, 10).map(r => ({ rank: r.rank, name: r.name, value: r.implied_value_usd, verdict: r.verdict })) }, null, 2));
