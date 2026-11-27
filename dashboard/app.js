(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const data = globalThis.TOKEN_RADAR_DATA;
  if (!data || !Array.isArray(data.rows)) {
    $('#error').hidden = false;
    return;
  }
  const rows = data.rows.slice().sort((a, b) => a.rank - b.rank);
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
  const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  const fmt = n => money.format(n);
  const short = n => compact.format(n);
  const pct = n => n === null ? 'unreported' : `${n > 0 ? '+' : ''}${decimal.format(n)}%`;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  function median(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length ? sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2 : 0;
  }
  // One-predictor least squares, the same fit main.ts runs on the snapshot.
  function ols1(xs, ys) {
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
  }
  // The dossier includes this source, so the value arithmetic is explicit
  // here, rather than hidden exclusively in main.ts or in generated data.js.
  // Size curve: log(market cap / TVL) = intercept + slope * log(TVL), fitted
  // on the 128 launched peers. Category: the winsorized median of the size
  // residual per category, shrunk toward zero with weight n / (n + 20).
  const peers = data.peers || [];
  const sizeFit = peers.length
    ? ols1(peers.map(p => Math.log(p.tvl_usd)), peers.map(p => Math.log(p.ratio)))
    : [Math.log(0.2138), 0];
  const categoryAdjustment = (() => {
    const byCategory = new Map();
    for (const p of peers) {
      const residual = Math.log(p.ratio) - (sizeFit[0] + sizeFit[1] * Math.log(p.tvl_usd));
      if (!byCategory.has(p.category)) byCategory.set(p.category, []);
      byCategory.get(p.category).push(residual);
    }
    const out = new Map();
    for (const [key, values] of byCategory) {
      const raw = median(values);
      const kept = values.filter(v => v <= raw + Math.log(5));
      const trimmed = median(kept);
      out.set(key, trimmed * values.length / (values.length + 20));
    }
    return out;
  })();
  function screenStatus(row) {
    const name = row.name.toLowerCase();
    const category = row.category || '';
    const stable = ['CDP', 'Stablecoin'].includes(category) || /usd|\bstable\b/.test(name);
    const product = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'].includes(category)
      || /wrapped|staked|staking|bridged|bridge/.test(name);
    const exchange = /^(binance|coinbase|kraken|okx|bybit|bitget|kucoin|gate|huobi|bitfinex)/i.test(name);
    const chain = category === 'Chain' || (row.chains.length === 1 && name.startsWith(row.chains[0].toLowerCase()));
    return stable || product || exchange || chain ? 'LIKELY TRADING' : 'PRE-TOKEN';
  }
  function deriveValue(row) {
    const logr = sizeFit[0] + sizeFit[1] * Math.log(row.tvl_usd)
      + (categoryAdjustment.get(row.category || 'Uncategorized') || 0);
    const status = screenStatus(row) === 'LIKELY TRADING' ? .25 : 1;
    return Math.max(1, Math.round(row.tvl_usd * Math.exp(logr) * status));
  }
  function decision(row) {
    if (row.token_status === 'LIKELY TRADING') return "Use, don't farm";
    return row.implied_value_usd >= 25000000 && row.change_7d !== null && row.change_7d >= 0 ? 'Farm' : 'Watch';
  }
  function verdictClass(row) {
    return decision(row) === 'Farm' ? '' : decision(row) === 'Watch' ? 'watch' : 'use';
  }
  const maximum = Math.max(...rows.map(r => r.implied_value_usd));
  const state = { sort: 'rank', direction: 1, query: '', category: '', chain: '', status: '', verdict: '', watch: false };
  let returnFocus = null;
  function statusPill(row) {
    return `<span class="status-pill ${row.token_status === 'LIKELY TRADING' ? 'trading' : ''}" title="${escape(row.token_status_reason)}">${escape(row.token_status)}</span>`;
  }
  function detailHref(row) { return `#detail/${encodeURIComponent(row.slug)}`; }
  function growthClass(row) { return row.change_7d === null ? 'unknown' : row.change_7d < 0 ? 'down' : 'up'; }
  function ageLabel(row) { return row.listed_at ? `${row.age_days}${row.age_days === 1095 ? '+' : ''}d tracked` : 'age unknown (365d model)'; }
  function rankReason(row) {
    return `${short(row.tvl_usd)} TVL × ${row.size_multiplier.toFixed(3)} size · ${row.category_factor.toFixed(3)} category`;
  }
  function spotlightReason(row) {
    return `${short(row.tvl_usd)} TVL · ${pct(row.change_7d)} / 7d · ${ageLabel(row)} · odds ${(row.token_odds * 100).toFixed(1)}% · ${row.token_status === 'PRE-TOKEN' ? 'no token recorded' : 'trading signal'}`;
  }
  function renderSpotlights() {
    $('#spotlights').innerHTML = rows.slice(0, 10).map((row, i) => `
      <a class="spotlight ${i === 0 ? 'leader' : ''}" href="${detailHref(row)}">
        <div class="spot-top"><span class="spot-rank">${String(row.rank).padStart(2, '0')}</span><span class="spot-name" title="${escape(row.name)}">${escape(row.name)}</span></div>
        <strong class="spot-value">${short(row.implied_value_usd)}</strong><span class="spot-verdict">${escape(decision(row))} ↗</span>
        <p class="spot-reason">${escape(spotlightReason(row))}</p>
      </a>`).join('');
  }
  function filteredRows() {
    return rows.filter(row => (!state.query || `${row.name} ${row.slug}`.toLowerCase().includes(state.query))
      && (!state.category || (row.category || 'Uncategorized') === state.category)
      && (!state.chain || row.chains.includes(state.chain))
      && (!state.status || row.token_status === state.status)
      && (!state.verdict || decision(row) === state.verdict)
      && (!state.watch || row.on_watchlist)).sort((a, b) => {
      const left = a[state.sort];
      const right = b[state.sort];
      if (left === null || right === null) return left === right ? a.rank - b.rank : left === null ? 1 : -1;
      const difference = typeof left === 'string' ? left.localeCompare(right) : left - right;
      return difference * state.direction || a.rank - b.rank;
    });
  }
  function renderBoard() {
    const visible = filteredRows();
    $('#results').textContent = `${visible.length} / ${rows.length} protocols${state.category ? ' · ' + state.category : ''}`;
    $('#empty').hidden = visible.length > 0;
    document.querySelectorAll('[data-sort]').forEach(button => {
      const header = button.closest('th');
      header.removeAttribute('aria-sort');
      if (button.dataset.sort === state.sort) header.setAttribute('aria-sort', state.direction === 1 ? 'ascending' : 'descending');
    });
    $('#board-body').innerHTML = visible.map(row => `
      <tr>
        <td class="rank">${String(row.rank).padStart(2, '0')}</td>
        <td><a class="protocol-link" href="${detailHref(row)}">${escape(row.name)}</a><span class="row-why">${escape(rankReason(row))}</span></td>
        <td><span class="row-category">${escape(row.category || 'Uncategorized')}</span><span class="row-chain">${escape(row.chains[0] || 'Chain unknown')}${row.chains.length > 1 ? ` +${row.chains.length - 1}` : ''}</span></td>
        <td class="num">${short(row.tvl_usd)}</td>
        <td class="num ${growthClass(row)}">${pct(row.change_7d)}</td>
        <td class="num"><strong class="value" title="${fmt(row.implied_value_usd)} · honest range ${fmt(row.implied_low_usd)}–${fmt(row.implied_high_usd)}">${short(row.implied_value_usd)}</strong><div class="value-track" aria-label="${(row.implied_value_usd / maximum * 100).toFixed(2)} percent of the highest implied value"><div class="value-fill" style="width:${row.implied_value_usd / maximum * 100}%"></div></div><span class="row-range">range ${short(row.implied_low_usd)}–${short(row.implied_high_usd)}</span></td>
        <td class="num"><span class="odds">${(row.token_odds * 100).toFixed(1)}%</span><span class="row-chain">${escape(row.odds_band)} · ${row.odds_launched}/${row.odds_total}</span></td>
        <td>${statusPill(row)}<span class="watch-marker">${row.on_watchlist ? '◆ Watchlist' : 'Below-floor discovery'}</span></td>
        <td><span class="first-prepare">${escape(row.first_step_preview)}</span><span class="first-action">${escape(row.first_action.split(';')[0])}</span><a class="plan-link" href="${detailHref(row)}">${escape(decision(row))} · $${row.net_per_hour_usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}/h · ${row.total_minutes} min · 7-step plan ↗</a></td>
      </tr>`).join('');
  }
  function renderLive() {
    $('#live-body').innerHTML = data.live_tokens.map(row => `<tr><td><strong>${escape(row.name)}</strong><span class="row-chain">Recorded token · ${escape(row.symbol || row.gecko_id || 'mcap present')}</span></td><td>${escape(row.category || 'Uncategorized')}<span class="row-chain">${escape(row.chains[0] || 'Unknown')}</span></td><td class="num">${short(row.tvl_usd)}</td><td class="num ${growthClass(row)}">${pct(row.change_7d)}</td><td class="num value">${short(row.mcap_usd)}</td></tr>`).join('');
  }
  function renderTests() {
    const tests = data.model.tests || [];
    $('#test-count').textContent = `${tests.filter(t => t.kept).length} kept · ${tests.filter(t => !t.kept).length} dropped`;
    $('#test-body').innerHTML = tests.map(t => `<tr><td>${escape(t.term)}</td><td class="num">${t.wfBase.toFixed(2)} → ${t.wfWith.toFixed(2)}</td><td class="num">${t.looBase.toFixed(2)} → ${t.looWith.toFixed(2)}</td><td><strong>${t.kept ? 'KEEP' : 'DROP'}</strong> — ${escape(t.note)}</td></tr>`).join('');
    const kept = tests.filter(t => t.kept).map(t => t.term.split(' — ')[0]).join(' · ');
    const dropped = tests.filter(t => !t.kept).map(t => t.term.split(' — ')[0]).join(' · ');
    const baseline = tests[0];
    $('#test-summary').textContent = `Every value term was tested walk-forward and leave-one-out. Kept: ${kept}. Dropped: ${dropped}. Baseline (prior only, no terms): walk-forward ${baseline.wfBase.toFixed(2)}, leave-one-out ${baseline.looBase.toFixed(2)}. Final model: walk-forward ${tests[1].wfWith.toFixed(2)}, leave-one-out ${tests[1].looWith.toFixed(2)}. See the table below.`;
  }
  function renderOdds() {
    const bands = data.model.odds_bands || [];
    $('#odds-count').textContent = `global ${(data.model.global_odds * 100).toFixed(1)}%`;
    $('#odds-body').innerHTML = bands.map(b => `<tr><td>${escape(b.band)}</td><td class="num">${b.total}</td><td class="num">${b.launched}</td><td class="num">${(b.raw * 100).toFixed(1)}%</td><td class="num"><strong>${(b.odds * 100).toFixed(1)}%</strong></td></tr>`).join('');
  }
  function renderCalibration() {
    const adjustments = data.model.category_adjustments || [];
    $('#prior').textContent = `Size curve: implied = 1058 × TVL^${(1 + data.model.size_slope).toFixed(4)} · ${adjustments.length} categories adjusted`;
    $('#calibration-body').innerHTML = adjustments.slice().sort((a, b) => Math.abs(b.adjustment) - Math.abs(a.adjustment)).map(c => `<tr><td>${escape(c.category)}</td><td>${c.comparator_count}</td><td>${c.adjustment >= 0 ? '+' : ''}${c.adjustment.toFixed(4)}</td><td>${c.factor.toFixed(3)}×</td><td>${c.comparator_count >= 8 ? 'High' : c.comparator_count >= 4 ? 'Medium' : 'Low'}${c.comparator_count === 0 ? ' · prior only' : ''}</td></tr>`).join('');
  }
  function renderIntegrity() {
    const top = rows[0];
    const factor = data.model.range_factor;
    $('#integrity-text').textContent = `The final model's leave-one-out median absolute log error is ${data.model.loo_male.toFixed(2)}, so each implied value carries a range of about ±${factor.toFixed(1)}×: rank #1 at ${fmt(top.implied_value_usd)} is honestly ${fmt(top.implied_low_usd)}–${fmt(top.implied_high_usd)}. The model does not predict whether or when a token launches, any allocation, any points program, or any fee. Fees, time budgets, capital tiers and the 0.05% capture share are planning assumptions, not observations in this sealed dataset. No points program or allocation is assumed. Tracking age is not a proven token-free operating history.`;
  }
  function formulaCard(label, value, note) {
    return `<div class="formula-card"><span>${escape(label)}</span><strong>${escape(value)}</strong><small>${escape(note)}</small></div>`;
  }
  function openDetail(slug) {
    const row = rows.find(r => r.slug === slug);
    if (!row) return;
    const titles = ['Prepare', 'Make the first move', 'Build a routine', 'Hold & review', 'If a token launches', 'Check the risks', 'Keep a record'];
    const arithmetic = `${fmt(row.tvl_usd)} × ${row.size_multiplier.toFixed(4)} size × ${row.category_factor.toFixed(3)} category × ${row.status_factor.toFixed(2)} status`;
    $('#detail-content').innerHTML = `
      <header class="detail-header">
        <div class="verdict-line"><span class="verdict ${verdictClass(row)}">${escape(decision(row))}</span><p class="verdict-reason">${escape(row.verdict_reason)}</p></div>
        <div class="detail-title"><h2 id="detail-name">${escape(row.name)}</h2><span class="detail-rank">Rank #${row.rank}</span>${statusPill(row)}<span class="detail-meta">${escape(row.category || 'Uncategorized')} / ${escape(row.chains.join(', ') || 'Chain unknown')}</span></div>
      </header>
      <div class="detail-columns">
        <section aria-label="Value derivation">
          <h3 class="detail-section-title">01 / THE VALUE CASE</h3>
          <div class="result-card"><span>Estimated implied value · not a token price</span><strong>${fmt(row.implied_value_usd)}</strong><p>${escape(rankReason(row))}</p><p class="range-line">Honest range ${fmt(row.implied_low_usd)}–${fmt(row.implied_high_usd)} (±${data.model.range_factor.toFixed(1)}× from the leave-one-out error). Token odds ${(row.token_odds * 100).toFixed(1)}% (${row.odds_band} band, ${row.odds_launched} of ${row.odds_total} peers record a token).</p></div>
          <div class="formula-grid">
            ${formulaCard('TVL', short(row.tvl_usd), 'Snapshot capital base')}
            ${formulaCard('Size curve', row.size_multiplier.toFixed(4) + '×', `Power law: 1058 × TVL^${(1 + data.model.size_slope).toFixed(4)}`)}
            ${formulaCard('Category', row.category_factor.toFixed(3) + '×', `${row.comparator_count} comparators · shrunk k=20`)}
            ${formulaCard('Growth', pct(row.change_7d), 'Tested as a value term and dropped; gates the Farm verdict')}
            ${formulaCard('Age', ageLabel(row), 'Tested as a value term and dropped; sets the holding window')}
            ${formulaCard('Status', row.status_factor.toFixed(2) + '×', row.token_status_reason)}
          </div>
          <p class="arithmetic"><strong>Reproduce it:</strong> ${arithmetic} ≈ ${fmt(row.implied_value_usd)}. Display factors rounded; full-precision inputs produce the dollar result. ${deriveValue(row) === row.implied_value_usd ? '✓ Arithmetic verified.' : 'Value mismatch — inspect inputs.'}</p>
          <div class="known-note"><strong>Known vs unknown</strong><br>${escape(row.known_unknown)}</div>
        </section>
        <section aria-label="Seven-step farm plan">
          <h3 class="detail-section-title">02 / A SMALL, REPEATABLE PLAN</h3>
          <p class="plan-summary">${escape(row.plan_summary)}<small>Typical ${escape(row.chains[0] || 'generic-chain')} planning range · $${row.capital_usd} capital is separate · ${row.transaction_count} network transactions including exit · ${row.repeat_count} repeat visits · expected capture $${row.expected_capture_usd.toLocaleString('en-US', { maximumFractionDigits: 0 })} at ${(row.token_odds * 100).toFixed(1)}% odds and a 0.05% capture share</small></p>
          <ol class="farm-list">${row.farm_steps.map((step, i) => `<li><strong>${titles[i]}.</strong> ${escape(step)}</li>`).join('')}</ol>
          <p class="plan-foot">${escape(row.derivation_note)}</p>
        </section>
      </div>`;
    const dialog = $('#detail');
    if (!dialog.open) {
      returnFocus = document.activeElement;
      dialog.showModal();
      document.body.style.overflow = 'hidden';
    }
    dialog.scrollTop = 0;
  }
  function closeDetail() {
    if ($('#detail').open) $('#detail').close();
    document.body.style.overflow = '';
  }
  function updateFiltersFromControls() {
    state.query = $('#search').value.trim().toLowerCase();
    state.category = $('#category').value;
    state.chain = $('#chain').value;
    state.status = $('#status').value;
    state.watch = $('#watch').checked;
    const parameters = new URLSearchParams();
    state.verdict = $('#verdict').value;
    for (const key of ['query', 'category', 'chain', 'status', 'verdict']) if (state[key]) parameters.set(key, state[key]);
    if (state.watch) parameters.set('watch', '1');
    history.replaceState(null, '', parameters.size ? '#filter?' + parameters : '#');
    renderBoard();
  }
  function applyAddress() {
    const hash = location.hash.slice(1);
    const detail = hash.match(/^(?:detail|protocol)\/(.+)$/);
    if (detail) {
      let slug;
      try { slug = decodeURIComponent(detail[1]); } catch { slug = ''; }
      if (rows.some(row => row.slug === slug)) { openDetail(slug); return; }
    }
    closeDetail();
    const isLive = hash === 'live';
    $('#radar-view').hidden = isLive;
    $('#live-view').hidden = !isLive;
    $('#spotlight-section').hidden = isLive;
    $('#radar-tab').classList.toggle('active', !isLive);
    $('#live-tab').classList.toggle('active', isLive);
    if (hash.startsWith('filter?')) {
      const parameters = new URLSearchParams(hash.slice(7));
      for (const key of ['query', 'category', 'chain', 'status', 'verdict']) state[key] = parameters.get(key) || '';
      state.watch = parameters.get('watch') === '1';
    } else if (/^(?:filter|category)\//.test(hash)) {
      const target = decodeURIComponent(hash.split('/')[1]).toLowerCase().replace(/-/g, ' ');
      state.category = [...$('#category').options].find(o => o.value.toLowerCase() === target)?.value || '';
    } else if (!hash) {
      Object.assign(state, { query: '', category: '', chain: '', status: '', verdict: '', watch: false });
    }
    $('#search').value = state.query;
    for (const key of ['category', 'chain', 'status', 'verdict']) $('#' + key).value = state[key];
    $('#watch').checked = state.watch;
    renderBoard();
  }
  function initialize() {
    $('#date').textContent = data.as_of;
    $('#method-date').textContent = data.as_of;
    $('#covered').textContent = `${data.coverage.watchlist_covered}/${data.coverage.watchlist_total}`;
    $('#universe').textContent = rows.length;
    $('#radar-count').textContent = rows.length;
    $('#live-count').textContent = data.live_tokens.length;
    const next = rows.find(row => decision(row) === 'Farm');
    if (next) $('#next-move').innerHTML = `Next to investigate: <a href="${detailHref(next)}">#${next.rank} ${escape(next.name)} ↗</a> · ${escape(next.first_action.split(';')[0])} on ${escape(next.chains[0] || 'its supported chain')}. Verify before funding.`;
    const verified = rows.filter(row => deriveValue(row) === row.implied_value_usd && screenStatus(row) === row.token_status).length;
    $('#audit').textContent = verified === rows.length ? `✓ ${verified} values reproduced` : `Model mismatch: ${rows.length - verified} rows`;
    const categories = [...new Set(rows.map(r => r.category || 'Uncategorized'))].sort();
    const chains = [...new Set(rows.flatMap(r => r.chains))].sort();
    for (const [id, choices] of [['category', categories], ['chain', chains]]) {
      $('#' + id).insertAdjacentHTML('beforeend', choices.map(value => `<option value="${escape(value)}">${escape(value)}</option>`).join(''));
    }
    for (const id of ['search', 'category', 'chain', 'status', 'verdict', 'watch']) {
      $('#' + id).addEventListener(id === 'search' ? 'input' : 'change', updateFiltersFromControls);
    }
    $('#reset').addEventListener('click', () => {
      for (const id of ['search', 'category', 'chain', 'status', 'verdict']) $('#' + id).value = '';
      $('#watch').checked = false;
      state.sort = 'rank'; state.direction = 1;
      updateFiltersFromControls();
    });
    document.querySelectorAll('[data-sort]').forEach(button => button.addEventListener('click', () => {
      const key = button.dataset.sort;
      state.direction = key === state.sort ? -state.direction : ['rank', 'name', 'category', 'token_status'].includes(key) ? 1 : -1;
      state.sort = key;
      renderBoard();
    }));
    $('#close').addEventListener('click', () => $('#detail').close());
    $('#detail').addEventListener('click', event => {
      const rect = $('#detail').getBoundingClientRect();
      if (event.target === $('#detail') && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) $('#detail').close();
    });
    $('#detail').addEventListener('close', () => {
      document.body.style.overflow = '';
      if (/^#(?:detail|protocol)\//.test(location.hash)) {
        const parameters = new URLSearchParams();
        for (const key of ['query', 'category', 'chain', 'status', 'verdict']) if (state[key]) parameters.set(key, state[key]);
        if (state.watch) parameters.set('watch', '1');
        history.replaceState(null, '', parameters.size ? '#filter?' + parameters : '#');
      }
      if (returnFocus?.isConnected) returnFocus.focus();
    });
    window.addEventListener('hashchange', applyAddress);
    renderSpotlights();
    renderLive();
    renderTests();
    renderOdds();
    renderCalibration();
    renderIntegrity();
    applyAddress();
  }
  initialize();
})();
