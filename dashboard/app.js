/* Evidence-first model v3. This file is executed by BOTH main.ts and the page.
   The dossier therefore contains the actual ranking and plan derivation. */
(() => {
  'use strict';
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const median = values => quantile(values, .5);
  function quantile(values, q) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * q;
    const lower = Math.floor(position);
    return sorted[lower] + (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower);
  }
  const categoryOf = p => p.category || 'Uncategorized';
  const hasToken = p => p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
  function tokenScreen(p) {
    const category = categoryOf(p);
    const product = /wrapped|staked|staking|bridged|bridge/i.test(p.name);
    const ownChain = p.chains.length === 1 && p.name.toLowerCase().startsWith(p.chains[0].toLowerCase());
    let reason = '';
    if (['CDP', 'Stablecoin'].includes(category) || /usd|\bstable\b/i.test(p.name)) reason = 'Stable-asset name/category signal';
    else if (['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'].includes(category) || product) reason = 'Wrapped, bridged, staked or exchange-category signal';
    else if (category === 'Chain' || ownChain) reason = 'Chain or own-chain name signal';
    return { token_status: reason ? 'LIKELY TRADING' : 'PRE-TOKEN', status_factor: reason ? .25 : 1,
      token_status_reason: reason || 'No token recorded; no product/chain signal. This is not proof of token absence.' };
  }
  function calibrate(protocols) {
    const peers = protocols.filter(p => p.mcap_usd > 0 && p.tvl_usd > 0)
      .map(p => ({ ...p, ratio: p.mcap_usd / p.tvl_usd }));
    const overall = median(peers.map(p => p.ratio));
    const categories = [...new Set(protocols.map(categoryOf))].sort();
    const calibration = categories.map(category => {
      const group = peers.filter(p => categoryOf(p) === category);
      const ratios = group.map(p => p.ratio);
      const raw = median(ratios);
      // Preserve v2's upper-outlier exclusion; it is trimming, not literal winsorization.
      const kept = ratios.filter(ratio => ratio <= raw * 5);
      const center = median(kept);
      const n = group.length;
      const weight = n / (n + 3);
      const blend = x => clamp(weight * x + (1 - weight) * overall, .02, 1.5);
      const multiplier = blend(center);
      // Log-ratio IQR is scale invariant. The 3/(n+3) term prevents n=1's zero
      // sample dispersion from masquerading as certainty. These are scenarios,
      // not a statistical confidence interval or a token-price forecast.
      const logs = (kept.length ? kept : peers.map(p => p.ratio)).map(Math.log);
      const spread = (quantile(logs, .75) - quantile(logs, .25)) / 2 + 3 / (n + 3);
      const low = clamp(multiplier * Math.exp(-spread), .02, 1.5);
      const high = clamp(multiplier * Math.exp(spread), .02, 1.5);
      return { category, n, weight, raw, center, multiplier, low, high, spread,
        excluded: n - kept.length, confidence: n >= 8 ? 'High' : n >= 4 ? 'Medium' : 'Low' };
    });
    return { peers, overall, calibration };
  }
  function chainBudget(chain) {
    const c = chain.toLowerCase();
    if (c === 'ethereum') return { family: 'Ethereum L1', low: 2, high: 15 };
    if (/solana/.test(c)) return { family: 'Solana', low: .01, high: .20 };
    if (/tron/.test(c)) return { family: 'Tron', low: .5, high: 3 };
    if (/base|arbitrum|optimism|linea|scroll|zksync/.test(c)) return { family: 'EVM rollup', low: .05, high: 2 };
    if (/cosmos|osmosis|neutron|injective|sei|noble|celestia/.test(c)) return { family: 'Cosmos family', low: .05, high: .5 };
    return { family: 'Other / verify chain fees', low: .1, high: 3 };
  }
  function categoryPlay(category, capital) {
    const c = category.toLowerCase();
    if (/risk curator|capital allocator|yield aggregator/.test(c)) return {
      enter: `Inspect a vault's assets, curator mandate and withdrawal queue; if supported, deposit $${capital} into one unlevered vault`,
      repeat: 'Review vault share price, asset exposure and redeemability; do not rotate just to generate volume',
      exit: 'Request vault redemption early enough for its disclosed queue', risk: 'curator concentration, vault losses and redemption queues', cadence: 14 };
    if (/lending|cdp/.test(c)) return {
      enter: `Supply $${capital} of a supported asset; inspect utilization and collateral settings, keep borrowing disabled`,
      repeat: 'Review utilization, withdrawal liquidity and collateral settings; avoid circular borrowing',
      exit: 'Repay any debt first, then withdraw supply and revoke unused approvals', risk: 'bad debt, oracle failure and liquidation if borrowing is enabled', cadence: 7 };
    if (/dex|amm/.test(c)) return {
      enter: `Compare pool depth and fee tier; if supported, add a $${capital} balanced position in one liquid pair`,
      repeat: 'Inspect price divergence, fee earnings and range boundaries; rebalance only when needed',
      exit: 'Remove liquidity, collect earned fees and check both output assets', risk: 'impermanent loss, pool exploits and out-of-range liquidity', cadence: 7 };
    if (/bridge/.test(c)) return {
      enter: `Confirm a supported destination and return route; bridge a $${capital} test amount only after checking finality`,
      repeat: 'Reconcile source and destination receipts; do not repeat transfers for speculative eligibility',
      exit: 'Use the verified return route and reconcile the destination balance', risk: 'bridge custody, finality and destination liquidity', cadence: 30 };
    if (/staking|restaking|chain/.test(c)) return {
      enter: `Read validator, slashing and unbonding terms; if supported, delegate or stake $${capital} without leverage`,
      repeat: 'Check validator health, rewards and the unbonding timer; do not compound blindly',
      exit: 'Start unbonding in advance and withdraw only after the disclosed lock expires', risk: 'slashing, validator concentration and delayed withdrawals', cadence: 14 };
    if (/rwa/.test(c)) return {
      enter: `Check jurisdiction, eligibility, issuer and redemption terms before a $${capital} subscription; skip if ineligible`,
      repeat: 'Review issuer disclosures, NAV and redemption windows; do not bypass eligibility checks',
      exit: 'Submit redemption within the issuer window and verify settlement', risk: 'issuer default, eligibility restrictions and redemption delays', cadence: 14 };
    if (/perpetual|derivative|prediction/.test(c)) return {
      enter: `Inspect market rules and settlement; fund at most $${capital}, then use a small fully collateralized position only if suitable`,
      repeat: 'Review funding or settlement and close exposure rather than manufacturing volume',
      exit: 'Close exposure, settle realized balances and withdraw margin', risk: 'market loss, funding costs and settlement/oracle failures', cadence: 7 };
    if (/stable|basis/.test(c)) return {
      enter: `Inspect backing and mint/redemption terms; if supported, mint or deposit $${capital} with no leverage`,
      repeat: 'Check peg, collateral backing and redemption liquidity before retaining exposure',
      exit: 'Redeem the asset through a verified route and inspect slippage', risk: 'depeg, collateral loss and redemption restrictions', cadence: 7 };
    if (/insurance/.test(c)) return {
      enter: `Read exclusions and claim conditions; price a small policy with a maximum $${capital} budget, skip if unsuitable`,
      repeat: 'Review expiry, exclusions and coverage needs; do not buy cover solely for a speculative token',
      exit: 'Let unnecessary cover expire; do not assume premiums are recoverable', risk: 'claim denial, exclusions and non-refundable premiums', cadence: 14 };
    return { enter: `Read the ${category} product and withdrawal documentation; test a supported $${capital} position only if its mechanics are understood`,
      repeat: 'Review the position, withdrawal route and product-specific disclosures; skip unsupported actions',
      exit: 'Unwind the test position through its documented exit route', risk: `${category} product losses and withdrawal restrictions`, cadence: 14 };
  }
  function makePlan(p, age) {
    const chain = p.chains[0] || 'Unreported chain';
    const gas = chainBudget(chain);
    const capital = p.tvl_usd > 5e9 ? 250 : p.tvl_usd > 1e9 ? 150 : p.tvl_usd > 1e8 ? 100 : 50;
    const holding = age < 180 ? 60 : age < 365 ? 45 : 30;
    const play = categoryPlay(categoryOf(p), capital);
    const reviews = Math.floor(holding / play.cadence);
    const bridge = /bridge/i.test(categoryOf(p));
    // Reserve one optional maintenance transaction per review and an exit.
    // Setup is verify/connect only: $0. No invented wallet creation charge.
    const costs = [
      { label: 'Verify / setup', tx: 0, minutes: 6, repeats: 1 },
      { label: 'Approve + enter', tx: bridge ? 2 : 2, minutes: 12, repeats: 1 },
      { label: 'Review / optional action', tx: 1, minutes: 5, repeats: reviews },
      { label: 'Before launch / exit', tx: bridge ? 2 : 2, minutes: 8, repeats: 1 },
      { label: 'After launch decision', tx: 0, minutes: 5, repeats: 1 },
      { label: 'Red-flag check', tx: 0, minutes: 4, repeats: 1 },
      { label: 'Reconcile / log', tx: 0, minutes: 4, repeats: 1 }
    ].map(item => ({ ...item, low: item.tx * item.repeats * gas.low, high: item.tx * item.repeats * gas.high }));
    const low = costs.reduce((sum, item) => sum + item.low, 0);
    const high = costs.reduce((sum, item) => sum + item.high, 0);
    const minutes = costs.reduce((sum, item) => sum + item.minutes * item.repeats, 0);
    const feeText = `typical planning gas $${gas.low}–$${gas.high}/action on ${chain}, not a quoted protocol fee`;
    const steps = [
      `Verify ${p.name}'s official site and supported assets from independent official sources before connecting on ${chain}. Listed chains: ${p.chains.join(', ') || 'unreported'}. Setup/verification $0; 6 min. Keep seed phrases offline.`,
      `${play.enter} on ${chain}. Position budget $${capital} is a conservative TVL-tier heuristic, not eligibility or an allocation. Reserve two actions at ${feeText}; 12 min.`,
      `${play.repeat} on ${chain} every ${play.cadence} days: ${reviews} reviews over ${holding} days, 5 min each. Reserve up to one optional action per review at ${feeText}; no activity is known to qualify for rewards.`,
      `Before launch: hold at most ${holding} days, unless risk triggers an earlier exit. ${play.exit} on ${chain}. Reserve two exit actions at ${feeText}; 8 min. Do not wait indefinitely for a token.`,
      `After any verified launch: review official eligibility and claim terms for ${p.name}; 5 min, $0 research. Never pay someone to unlock a claim. Any on-chain claim gas is extra and unknown. Recover costs first if selling; hold only a loss-tolerant remainder, using limit orders if liquid.`,
      `Red flags for ${p.name}: stop for unverified site changes, pay-to-claim messages or unexplained withdrawals. Smart-contract risk plus ${play.risk}. Review 4 min; $0. No points program or reward is inferred.`,
      `Reconcile ${p.name} deposits, transaction IDs, gas and remaining approvals on ${chain}; 4 min, $0. Total planned gas $${low.toFixed(2)}–$${high.toFixed(2)}, ${minutes} active min, ${holding}-day horizon; $${capital} capital is separate and at risk. Funding, slippage, product fees and future claim gas are excluded; quote before acting.`
    ];
    return { farm_steps: steps, costs, gas, capital, holding_days: holding, reviews, cadence_days: play.cadence,
      total_minutes: minutes, fee_low: low, fee_high: high, risk: play.risk,
      capital_reason: 'TVL tiers: >$5B → $250; >$1B → $150; >$100M → $100; otherwise $50. Small test exposure, not reward optimization.',
      known_unknown: 'Snapshot knows TVL, 7d change, tracking start, category and chains. It does not know product availability, official URLs, points, eligibility, fees, lockups or allocations. Verify those before acting.' };
  }
  function buildRadar(snapshot) {
    const { peers, overall, calibration } = calibrate(snapshot.protocols);
    const watch = new Set(snapshot.watchlist);
    const selected = snapshot.protocols.filter(p => !hasToken(p) && categoryOf(p) !== 'CEX'
      && !/\s(?:v\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)$/i.test(p.name)
      && (watch.has(p.slug) || p.tvl_usd < snapshot.floor_usd));
    const rows = selected.map(p => {
      const cal = calibration.find(c => c.category === categoryOf(p));
      const rawAge = p.listed_at ? Math.floor((Date.parse(snapshot.as_of + 'T00:00:00Z') - Date.parse(p.listed_at + 'T00:00:00Z')) / 86400000) : null;
      const age = clamp(rawAge ?? 365, 0, 1095);
      const change = clamp(p.change_7d ?? 0, -60, 120);
      const growth = clamp(1 + change / 100 * (change >= 0 ? .5 : .8), .5, 1.6);
      const maturity = .6 + .4 * age / 1095;
      const breadth = 1 + .05 * Math.min(4, Math.max(0, p.chains.length - 1));
      const screen = tokenScreen(p);
      const scale = p.tvl_usd * growth * maturity * breadth * screen.status_factor;
      const value = multiplier => Math.max(1, Math.round(scale * multiplier));
      // Same category, nearest proportional TVL (absolute log distance), slug tie-break.
      const comparables = peers.filter(peer => categoryOf(peer) === categoryOf(p))
        .sort((a, b) => Math.abs(Math.log(a.tvl_usd / p.tvl_usd)) - Math.abs(Math.log(b.tvl_usd / p.tvl_usd)) || a.slug.localeCompare(b.slug))
        .slice(0, 3).map(peer => ({ slug: peer.slug, name: peer.name, tvl_usd: peer.tvl_usd,
          mcap_usd: peer.mcap_usd, ratio: peer.ratio, excluded: peer.ratio > cal.raw * 5 }));
      return { ...p, ...screen, on_watchlist: watch.has(p.slug), age_days: age, raw_age_days: rawAge,
        growth_percent_used: change, growth_multiplier: growth, maturity_multiplier: maturity,
        breadth_multiplier: breadth, calibration: cal, comparables, implied_value_usd: value(cal.multiplier),
        value_low: value(cal.low), value_high: value(cal.high), ...makePlan(p, age) };
    });
    rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
    rows.forEach((row, index) => { row.rank = index + 1; });
    return { as_of: snapshot.as_of, floor_usd: snapshot.floor_usd, overall, calibration, rows,
      live_tokens: peers.filter(p => p.category !== 'CEX').sort((a, b) => b.mcap_usd - a.mcap_usd || a.slug.localeCompare(b.slug)),
      coverage: { total: watch.size, covered: rows.filter(r => r.on_watchlist).length } };
  }
  globalThis.RadarEngine = { buildRadar, calibrate, makePlan, tokenScreen };
  if (typeof document === 'undefined') return;
  const data = buildRadar(globalThis.RADAR_SNAPSHOT);
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 }).format(value);
  const dollars = value => '$' + value.toFixed(2);
  const fixed = value => value.toFixed(4);
  const pct = value => value === null ? 'unreported' : (value > 0 ? '+' : '') + value.toFixed(2) + '%';
  const state = { query: '', category: '', chain: '', status: '', watch: false, sort: 'rank', direction: 1, tab: 'board' };
  function range(row) {
    const position = 100 * (row.implied_value_usd - row.value_low) / Math.max(1, row.value_high - row.value_low);
    return `<div class="range-track"><i style="left:${position}%"></i></div><div class="range-labels"><span>${usd(row.value_low)}</span><span>${usd(row.value_high)}</span></div>`;
  }
  function renderBoard() {
    const visible = data.rows.filter(row => (!state.query || (row.name + ' ' + row.slug).toLowerCase().includes(state.query))
      && (!state.category || categoryOf(row) === state.category) && (!state.chain || row.chains.includes(state.chain))
      && (!state.status || row.token_status === state.status) && (!state.watch || row.on_watchlist));
    visible.sort((a, b) => {
      const key = state.sort;
      const av = key === 'chain' ? a.chains.join() : a[key];
      const bv = key === 'chain' ? b.chains.join() : b[key];
      return (typeof av === 'string' ? av.localeCompare(bv || '') : (av ?? -Infinity) - (bv ?? -Infinity)) * state.direction || a.rank - b.rank;
    });
    $('#visible-count').textContent = `${visible.length} / ${data.rows.length} rows · global value ranks retained`;
    $('#board-body').innerHTML = visible.map(row => `<tr data-detail="${esc(row.slug)}" tabindex="0">
      <td class="muted">${row.rank}</td><td><b>${esc(row.name)}</b><small>${esc(categoryOf(row))} ${row.on_watchlist ? '· WATCHLIST' : '· below $50M'}</small></td>
      <td><span class="badge ${row.status_factor === 1 ? 'pre' : 'flag'}">${row.token_status}</span><small>${esc(row.chains[0] || 'Unreported')} ${row.chains.length > 1 ? '+' + (row.chains.length - 1) : ''}</small></td>
      <td class="num">${usd(row.tvl_usd)}<small class="${row.change_7d < 0 ? 'negative' : 'positive'}">${pct(row.change_7d)} / 7d</small></td>
      <td class="num value"><b>${usd(row.implied_value_usd)}</b>${range(row)}</td>
      <td><b>${dollars(row.fee_low)}–${dollars(row.fee_high)}</b><small>${row.total_minutes} min · ${row.holding_days}d · 7 steps ↗</small></td></tr>`).join('') || '<tr><td colspan="6">No matches. Clear filters to see the full universe.</td></tr>';
    document.querySelectorAll('[data-detail]').forEach(element => {
      element.onclick = () => openDetail(element.dataset.detail);
      element.onkeydown = event => { if (event.key === 'Enter') openDetail(element.dataset.detail); };
    });
    document.querySelectorAll('[data-sort]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.sort === state.sort)));
  }
  function renderCalibration() {
    const used = new Set(data.rows.map(categoryOf));
    $('#calibration-body').innerHTML = data.calibration.filter(c => used.has(c.category)).sort((a, b) => b.n - a.n || a.category.localeCompare(b.category))
      .map(c => `<tr><td>${esc(c.category)}</td><td>${c.n}</td><td>${c.raw.toFixed(3)}</td><td class="value">${c.multiplier.toFixed(3)}</td><td>${c.confidence}</td></tr>`).join('');
    $('#prior').textContent = fixed(data.overall);
  }
  function openDetail(slug) {
    const row = data.rows.find(r => r.slug === slug);
    if (!row) return;
    const cal = row.calibration;
    $('#detail-content').innerHTML = `<header class="detail-header"><div><p class="eyebrow">Evidence file / global rank ${row.rank} · ${esc(categoryOf(row))}</p><h2>${esc(row.name)}</h2><p>${esc(row.chains.join(' · '))} <span class="badge ${row.status_factor === 1 ? 'pre' : 'flag'}">${row.token_status}</span></p></div><div class="detail-value"><small>Implied value · base</small><strong>${usd(row.implied_value_usd)}</strong>${range(row)}</div></header>
    <div class="detail-columns"><div class="evidence-column">
    <section><h3>01 / Reproduce the value</h3><div class="input-grid">
    <div><small>TVL snapshot</small><b>${usd(row.tvl_usd)}</b></div><div><small>7d change → factor</small><b>${pct(row.change_7d)} → ${fixed(row.growth_multiplier)}×</b></div>
    <div><small>Tracked since ${esc(row.listed_at)}</small><b>${row.raw_age_days ?? 'unknown'} days → ${fixed(row.maturity_multiplier)}×</b></div><div><small>${row.chains.length} chains / status</small><b>${fixed(row.breadth_multiplier)}× / ${row.status_factor}×</b></div></div>
    <p class="equation">${row.tvl_usd.toLocaleString('en-US')} × ${fixed(cal.multiplier)} × ${fixed(row.growth_multiplier)} × ${fixed(row.maturity_multiplier)} × ${fixed(row.breadth_multiplier)} × ${row.status_factor}<br><strong>= $${row.implied_value_usd.toLocaleString('en-US')}</strong> <span>(factors displayed rounded)</span></p>
    <p class="muted">${esc(row.token_status_reason)}</p></section>
    <section><h3>02 / Live-token comparables <span>${cal.n} available · ${cal.confidence} support</span></h3><p class="muted">Same category, nearest TVL by |ln(peer TVL / target TVL)|; up to 3. These illustrate the category calibration, not a separate hand-picked model.</p>
    <table class="peer-table"><thead><tr><th>Actual comparator</th><th>TVL</th><th>Mcap</th><th>Mcap/TVL</th></tr></thead><tbody>${row.comparables.map(peer => `<tr><td>${esc(peer.name)}${peer.excluded ? ' †' : ''}</td><td>${usd(peer.tvl_usd)}</td><td>${usd(peer.mcap_usd)}</td><td class="value">${fixed(peer.ratio)}×</td></tr>`).join('') || '<tr><td colspan="4">No same-category live-token comparator in snapshot.</td></tr>'}</tbody></table>
    <p class="muted">${cal.n < 3 ? `Only ${cal.n} exists in this category; no peers invented. ` : ''}Raw median ${fixed(cal.raw)}; trimmed median ${fixed(cal.center)}; w=${cal.n}/(${cal.n}+3)=${fixed(cal.weight)}.<br>Clamp[w × ${fixed(cal.center)} + (1−w) × ${fixed(data.overall)}] = <strong>${fixed(cal.multiplier)}×</strong>. ${cal.excluded} upper outlier(s) excluded (†).</p></section>
    <section><h3>03 / Calibration sensitivity</h3>${range(row)}<p class="range-caption">Low ${usd(row.value_low)} · base ${usd(row.implied_value_usd)} · high ${usd(row.value_high)}</p><p class="muted">Log-ratio half-IQR + 3/(n+3) = ${cal.spread.toFixed(3)}. Multiplier ${fixed(cal.low)}–${fixed(cal.high)}×, all other inputs fixed. Scenario range, not a confidence interval.</p></section>
    <section class="limits"><h3>Evidence limits</h3><p>${esc(row.known_unknown)}</p><p>TVL is not revenue. Tracking age is not founding date or proven continuous token absence. Peer market caps are circulating caps, not FDV. No launch probability is inferred.</p></section>
    </div><div class="plan-column"><section><h3>04 / Costed field plan <span>${row.holding_days}-day horizon</span></h3>
    <div class="plan-summary"><div><small>Capital at risk</small><b>$${row.capital}</b></div><div><small>Gas reserve</small><b>${dollars(row.fee_low)}–${dollars(row.fee_high)}</b></div><div><small>Active time</small><b>${row.total_minutes} min</b></div></div>
    <p class="muted">${esc(row.gas.family)} on ${esc(row.chains[0])}: typical ${dollars(row.gas.low)}–${dollars(row.gas.high)}/action. Setup $0. Illustrative budgets, not measured fees.</p>
    <table class="cost-table"><thead><tr><th>Step / repeats</th><th>Actions</th><th>Gas budget</th><th>Active</th></tr></thead><tbody>${row.costs.map((cost, i) => `<tr><td>${i + 1}. ${esc(cost.label)}${cost.repeats > 1 ? ' ×' + cost.repeats : ''}</td><td>${cost.tx * cost.repeats}</td><td>${dollars(cost.low)}–${dollars(cost.high)}</td><td>${cost.minutes * cost.repeats}m</td></tr>`).join('')}</tbody></table>
    <p class="muted capital-note">${esc(row.capital_reason)} Horizon: age &lt;180d → 60d; &lt;365d → 45d; else 30d. Review every ${row.cadence_days}d.</p>
    <ol class="farm-list">${row.farm_steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol>
    </section></div></div>`;
    $('#detail').showModal();
    $('#detail').scrollTop = 0;
    history.replaceState(null, '', '#detail/' + encodeURIComponent(slug));
  }
  function renderLive() {
    $('#live-body').innerHTML = data.live_tokens.map((p, index) => `<tr><td>${index + 1}</td><td><b>${esc(p.name)}</b><small>${esc(categoryOf(p))}</small></td><td>${esc(p.chains.slice(0, 3).join(', '))}</td><td class="num">${usd(p.tvl_usd)}</td><td class="num value">${usd(p.mcap_usd)}</td><td class="num">${fixed(p.ratio)}×</td></tr>`).join('');
  }
  function renderSandbox() {
    const shock = Number($('#shock').value) / 100;
    $('#shock-label').textContent = `${Math.round(shock * 100)}%`;
    $('#sandbox-results').innerHTML = data.rows.filter(r => r.status_factor === 1).slice(0, 6).map(r => `<article><small>#${r.rank} ${esc(r.name)}</small><b>${usd(r.implied_value_usd * shock)}</b><span>base ${usd(r.implied_value_usd)}</span></article>`).join('');
  }
  function tab(name) {
    state.tab = name;
    ['board', 'live', 'sandbox'].forEach(id => {
      $('#' + id + '-view').hidden = name !== id;
      $('[data-tab="' + id + '"]').classList.toggle('active', name === id);
    });
    history.replaceState(null, '', name === 'board' ? '#' : '#' + name);
  }
  $('#coverage').textContent = `${data.coverage.covered}/${data.coverage.total} watchlist covered`;
  $('#snapshot-date').textContent = data.as_of;
  $('#universe-count').textContent = `${data.rows.length} ranked · ${data.live_tokens.length} live comparators`;
  $('#signals').innerHTML = data.rows.filter(r => r.status_factor === 1).slice(0, 3).map(r => `<button data-detail="${esc(r.slug)}"><span>#${r.rank} ${esc(r.name)}</span><b>${usd(r.implied_value_usd)}</b><small>${esc(categoryOf(r))} · ${r.calibration.n} peers · ${r.calibration.confidence} support</small></button>`).join('');
  for (const [id, values] of [['category', [...new Set(data.rows.map(categoryOf))].sort()], ['chain', [...new Set(data.rows.flatMap(r => r.chains))].sort()]]) {
    values.forEach(value => $('#' + id).insertAdjacentHTML('beforeend', `<option>${esc(value)}</option>`));
  }
  ['category', 'chain', 'status'].forEach(id => $('#' + id).onchange = event => { state[id] = event.target.value; renderBoard(); });
  $('#search').oninput = event => { state.query = event.target.value.toLowerCase().trim(); renderBoard(); };
  $('#watch').onchange = event => { state.watch = event.target.checked; renderBoard(); };
  $('#reset').onclick = () => { ['category', 'chain', 'status', 'search'].forEach(id => { $('#' + id).value = ''; }); state.category = state.chain = state.status = state.query = ''; state.watch = false; $('#watch').checked = false; renderBoard(); };
  document.querySelectorAll('[data-sort]').forEach(button => button.onclick = () => { state.direction = state.sort === button.dataset.sort ? -state.direction : button.dataset.sort === 'rank' ? 1 : -1; state.sort = button.dataset.sort; renderBoard(); });
  document.querySelectorAll('[data-tab]').forEach(button => button.onclick = () => tab(button.dataset.tab));
  $('#close-detail').onclick = () => { $('#detail').close(); history.replaceState(null, '', '#'); };
  $('#detail').addEventListener('cancel', () => history.replaceState(null, '', '#'));
  $('#shock').oninput = renderSandbox;
  renderBoard(); renderCalibration(); renderLive(); renderSandbox();
  if (location.hash.startsWith('#detail/')) openDetail(decodeURIComponent(location.hash.slice(8)));
  else if (['#live', '#sandbox'].includes(location.hash)) tab(location.hash.slice(1));
})();
