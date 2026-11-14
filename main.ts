import { readFileSync, writeFileSync, existsSync, mkdirSync, cpSync, rmSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Protocol = {
  slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number;
  change_7d: number | null; mcap_usd: number | null; listed_at: string | null;
  gecko_id: string | null; symbol: string | null;
};
type Snapshot = { as_of: string; floor_usd: number; protocols: Protocol[]; watchlist: string[] };
type Calibration = { category: string | null; multiplier: number; comparator_count: number; fell_back: boolean; median: number };
type BoardRow = {
  slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[];
  category: string | null; chains: string[]; tvl_usd: number; change_7d: number | null; listed_at: string | null;
  age_days: number; base_multiplier: number; comparator_count: number; multiplier_fell_back: boolean;
  growth_percent_used: number; growth_multiplier: number; maturity_multiplier: number; on_watchlist: boolean;
};

function fail(message: string): never { console.error(message); process.exitCode = 1; throw new Error(message); }
function median(values: number[]): number {
  const xs = [...values].sort((a, b) => a - b);
  if (!xs.length) return 0;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
}
function inputPath(): string {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--input' || args[i] === 'input') && args[i + 1]) return resolve(args[i + 1]!);
    if (args[i]!.startsWith('--input=')) return resolve(args[i]!.slice(8));
  }
  const candidates: string[] = [];
  if (process.env.MAKEFUN_INPUT_DIR) candidates.push(join(process.env.MAKEFUN_INPUT_DIR, 'snapshot.json'));
  candidates.push('/input/snapshot.json');
  candidates.push(join(dirname(import.meta.dirname ?? process.cwd()), 'input', 'snapshot.json'));
  candidates.push(join(process.cwd(), 'snapshot.json'));
  const found = candidates.find(existsSync);
  if (!found) fail('No snapshot found. Provide --input <path> or place snapshot.json in a supported input location.');
  return found!;
}
function outputPath(): string {
  if (process.env.MAKEFUN_OUTPUT_DIR) {
    const p = resolve(process.env.MAKEFUN_OUTPUT_DIR); mkdirSync(p, { recursive: true }); return p;
  }
  try { mkdirSync('/output', { recursive: true }); return '/output'; }
  catch { const p = resolve('out'); mkdirSync(p, { recursive: true }); return p; }
}
function ageDays(asOf: string, listed: string | null): number {
  if (!listed) return 365;
  const a = Date.parse(`${asOf}T00:00:00Z`), b = Date.parse(`${listed}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 365;
  return Math.max(0, Math.floor((a - b) / 86400000));
}
function hash(s: string): number { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
function farmSteps(p: Protocol, age: number): string[] {
  const chain = p.chains[0] || 'the protocol’s primary chain';
  const h = hash(p.slug), tvl = p.tvl_usd;
  const setup = 1 + h % 4;
  const capital = tvl > 5_000_000_000 ? 250 : tvl > 1_000_000_000 ? 150 : tvl > 100_000_000 ? 100 : 50;
  const weeklyCost = (0.5 + (h % 16) / 10).toFixed(2);
  const weeklyMinutes = 8 + h % 19;
  const hold = age < 180 ? 60 : age < 365 ? 45 : 30;
  let chainCost = 'about $1 to $3 per transaction';
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) chainCost = 'about $8 to $15 per transaction';
  else if (['base', 'arbitrum', 'optimism'].some(x => c.includes(x))) chainCost = 'about $0.50 to $2 per transaction';
  else if (c.includes('solana')) chainCost = 'about $0.05 to $0.20 per transaction';
  else if (c.includes('bnb')) chainCost = 'about $0.30 to $1 per transaction';
  const secondCost = (0.15 + (h % 11) / 10).toFixed(2);
  const secondMinutes = 4 + h % 12;
  const cat = (p.category || '').toLowerCase();
  let action = `deposit $${capital} into ${p.name}`;
  if (cat === 'lending' || cat === 'cdp') action = `supply $${capital} of a stablecoin to ${p.name}`;
  else if (cat === 'dexs' || cat === 'yield') action = `provide $${capital} of liquidity to ${p.name}’s main pool`;
  else if (cat.includes('bridge')) action = `bridge $${capital} of farming funds across ${p.name}`;
  else if (cat.includes('staking') || cat.includes('restaking')) action = `stake $${capital} of the supported asset with ${p.name}`;
  else if (cat === 'perpetual' || cat === 'derivatives') action = `deposit $${capital} as margin on ${p.name}`;
  else if (cat === 'prediction') action = `fund the account with $${capital} and place one small position on ${p.name}`;
  else if (cat === 'risk curators' || cat === 'onchain capital allocator') action = `deposit $${capital} into a vault on ${p.name}`;
  else if (cat === 'rwa') action = `mint a yield asset with $${capital} through ${p.name}`;
  else if (cat === 'insurance') action = `buy a small cover position with $${capital} through ${p.name}`;
  else if (cat.includes('stablecoin')) action = `mint or deposit $${capital} of a stable asset through ${p.name}`;
  return [
    `Prepare a fresh wallet used only for ${p.name} farming funds; write its seed phrase on paper and store it offline. Cost: $${setup} for setup materials; time: ${5 + h % 6} minutes.`,
    `On ${chain}, ${action}; approve only the required amount and keep the rest of the wallet separate. Cost: $${capital} capital plus ${chainCost}; time: ${10 + h % 21} minutes.`,
    `Once each week, make one qualifying ${cat === 'lending' || cat === 'cdp' ? 'supply or borrow' : cat === 'dexs' || cat === 'yield' ? 'pool deposit or swap' : 'deposit, interaction, or vote'} on ${p.name}, and record its confirmation. Cost: $${weeklyCost} estimated fee; time: ${weeklyMinutes} minutes weekly.`,
    `Keep the ${p.name} position open for ${hold} days, checking that the asset and position remain healthy without adding funds automatically. Cost: $0 planned extra capital; time: 3 minutes for each weekly check.`,
    `Make a second, small ${chain}-specific interaction with ${p.name}, such as a position adjustment or claim-page visit, after checking the transaction details. Cost: ${chainCost}; time: ${secondMinutes} minutes.`,
    `Check ${p.name}’s official points or rewards page from its verified site, and never pay anyone to claim or unlock rewards. Cost: $0; time: ${6 + h % 8} minutes.`,
    `Log the dedicated wallet, start and review dates, deposits, actions, transaction identifiers, fees, and ending position for ${p.name}. Cost: $0; time: ${5 + h % 10} minutes.`
  ];
}
function checkBoard(rows: BoardRow[], snapshot: Snapshot): void {
  if (rows.length < 100 || rows.length > 4000) fail(`Board self-check failed: row count ${rows.length} is outside 100..4000.`);
  const known = new Set(snapshot.protocols.map(p => p.slug)), seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!known.has(r.slug)) fail(`Board self-check failed: slug ${r.slug} is missing from snapshot.`);
    if (seen.has(r.slug)) fail(`Board self-check failed: duplicate slug ${r.slug}.`);
    seen.add(r.slug);
    if (!r.name.trim()) fail(`Board self-check failed: empty name for ${r.slug}.`);
    if (r.rank !== i + 1) fail(`Board self-check failed: ranks are not exactly 1..N at ${r.slug}.`);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) fail(`Board self-check failed: invalid implied value for ${r.slug}.`);
    if (i && rows[i - 1]!.implied_value_usd < r.implied_value_usd) fail(`Board self-check failed: implied values rise at ${r.slug}.`);
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12 || steps.some(s => s.trim().length < 20 || s.trim().length > 600)) fail(`Board self-check failed: invalid farm steps for ${r.slug}.`);
  }
  if (new Set(rows.map(r => r.implied_value_usd)).size === 1) fail('Board self-check failed: all implied values are equal.');
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) fail(`Board self-check failed: watchlist slug ${slug} is missing from rows.`);
}

try {
  const snapshot = JSON.parse(readFileSync(inputPath(), 'utf8')) as Snapshot;
  const out = outputPath();
  const allRatios = snapshot.protocols.filter(p => p.mcap_usd !== null && p.mcap_usd !== 0 && p.tvl_usd !== 0).map(p => p.mcap_usd! / p.tvl_usd);
  const overall = median(allRatios);
  const categories = [...new Set(snapshot.protocols.map(p => p.category))].sort((a, b) => (a ?? '').localeCompare(b ?? ''));
  const calibration: Calibration[] = categories.map(category => {
    const comparators = snapshot.protocols.filter(p => p.category === category && p.mcap_usd !== null && p.mcap_usd !== 0 && p.tvl_usd !== 0);
    const med = comparators.length ? median(comparators.map(p => p.mcap_usd! / p.tvl_usd)) : overall;
    const fellBack = category === null || comparators.length < 3;
    const selected = fellBack ? overall : med;
    return { category, multiplier: Math.max(0.02, Math.min(1, selected)), comparator_count: comparators.length, fell_back: fellBack, median: med };
  });
  const calByCategory = new Map(calibration.map(c => [c.category, c]));
  const watch = new Set(snapshot.watchlist);
  const rankable = (p: Protocol) => p.mcap_usd === null && p.gecko_id === null && p.symbol === null && p.category !== 'CEX' && !/\s(?:[vV]\d+(?:\.\d+)*|\d+\.\d+)$/u.test(p.name);
  const watchRows = snapshot.protocols.filter(p => rankable(p) && watch.has(p.slug));
  const belowRows = snapshot.protocols.filter(p => rankable(p) && p.tvl_usd < snapshot.floor_usd && !watch.has(p.slug));
  const members = [...watchRows, ...belowRows];
  const draft = members.map(p => {
    const calibrationFor = calByCategory.get(p.category);
    const fallback = p.category === null || !calibrationFor || calibrationFor.comparator_count < 3;
    const base = Math.max(0.02, Math.min(1, fallback ? overall : calibrationFor!.median));
    const age = ageDays(snapshot.as_of, p.listed_at);
    const growthPct = Math.max(-60, Math.min(120, p.change_7d ?? 0));
    const growth = 1 + (growthPct / 100) * 0.5;
    const maturityAge = Math.max(0, Math.min(1095, age));
    const maturity = 0.6 + (maturityAge / 1095) * 0.4;
    const value = Math.max(1, Math.round(p.tvl_usd * base * growth * maturity));
    return { p, base, age, growthPct, growth, maturity, value, fallback, comparatorCount: calibrationFor?.comparator_count ?? 0 };
  }).sort((a, b) => b.value - a.value || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug));
  const rows: BoardRow[] = draft.map((d, i) => ({
    slug: d.p.slug, name: d.p.name, rank: i + 1, implied_value_usd: d.value, farm_steps: farmSteps(d.p, d.age),
    category: d.p.category, chains: d.p.chains, tvl_usd: d.p.tvl_usd, change_7d: d.p.change_7d, listed_at: d.p.listed_at,
    age_days: d.age, base_multiplier: d.base, comparator_count: d.comparatorCount, multiplier_fell_back: d.fallback,
    growth_percent_used: d.growthPct, growth_multiplier: d.growth, maturity_multiplier: d.maturity, on_watchlist: watch.has(d.p.slug)
  }));
  checkBoard(rows, snapshot);
  const live = snapshot.protocols.filter(p => p.mcap_usd !== null && p.category !== 'CEX').sort((a, b) => b.mcap_usd! - a.mcap_usd! || a.slug.localeCompare(b.slug)).slice(0, 24).map(p => ({
    slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d
  }));
  writeFileSync(join(out, 'board.json'), JSON.stringify({ rows }, null, 2) + '\n');
  const data = { as_of: snapshot.as_of, floor_usd: snapshot.floor_usd, calibration: calibration.map(({ category, multiplier, comparator_count, fell_back }) => ({ category, multiplier, comparator_count, fell_back })), rows, live_tokens: live };
  writeFileSync(join(out, 'data.js'), `globalThis.TOKEN_RADAR_DATA = ${JSON.stringify(data)};\n`);
  const repo = dirname(fileURLToPath(import.meta.url));
  for (const dir of ['dashboard', 'screenshots']) {
    const source = join(repo, dir);
    if (!existsSync(source)) fail(`Required source folder missing: ${source}`);
    const target = join(out, dir);
    if (existsSync(target)) rmSync(target, { recursive: true, force: true });
    cpSync(source, target, { recursive: true });
  }
  const vendorPath = join(repo, 'vendor', 'makefun-board.ts');
  const vendorUrl = pathToFileURL(vendorPath).href;
  const vendor = await import(vendorUrl) as { buildDossier: (folder: string, caps: { text_max_bytes: number }) => Uint8Array | string | Promise<Uint8Array | string> };
  if (typeof vendor.buildDossier !== 'function') fail('Vendor library does not export buildDossier.');
  const dossier = await vendor.buildDossier(out, { text_max_bytes: 65536 });
  writeFileSync(join(out, 'dossier.json'), dossier);
  console.log(`Board rows: ${rows.length}; watchlist rows: ${watchRows.length}; below-floor rows: ${belowRows.length}`);
  console.log(`Board self-check: passed`);
  console.log(JSON.stringify(calibration, null, 2));
  console.log(`Run summary: rows=${rows.length}; top=${rows[0]!.slug}; implied_value_usd=${rows[0]!.implied_value_usd}; dossier_bytes=${statSync(join(out, 'dossier.json')).size}`);
} catch (error) {
  if (process.exitCode !== 1) process.exitCode = 1;
  const message = error instanceof Error ? error.message : String(error);
  if (!message.startsWith('Board self-check failed:') && !message.startsWith('Required source folder missing:') && !message.startsWith('No snapshot found.') && !message.startsWith('Vendor library')) console.error(message);
}
