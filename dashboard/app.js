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
  function deriveCalibration(category) {
    const all = data.comparator_ratios;
    const prior = median(all.map(c => c.ratio));
    const ratios = all.filter(c => c.category === category).map(c => c.ratio);
    const raw = median(ratios);
    const retained = median(ratios.filter(ratio => ratio <= 5 * raw));
    const weight = ratios.length / (ratios.length + 3);
    return clamp(weight * retained + (1 - weight) * prior, .02, 1.5);
  }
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
  const maximum = Math.max(...rows.map(r => r.implied_value_usd));
  const state = { sort: 'rank', direction: 1, query: '', category: '', chain: '', status: '', verdict: '', watch: false };
  let returnFocus = null;

  // The dossier includes this source, so the value arithmetic is explicit here,
  // rather than hidden exclusively in main.ts or in generated data.js.
  function deriveValue(row) {
    const change = clamp(row.change_7d ?? 0, -60, 120);
    const growth = clamp(1 + change / 100 * (change >= 0 ? .5 : .8), .5, 1.6);
    const age = row.listed_at
      ? clamp(Math.floor((Date.parse(data.as_of + 'T00:00:00Z') - Date.parse(row.listed_at + 'T00:00:00Z')) / 86400000), 0, 1095)
      : 365;
    const maturity = .6 + .4 * age / 1095;
    const breadth = 1 + .05 * Math.min(4, Math.max(0, row.chains.length - 1));
    const base = deriveCalibration(row.category || 'Uncategorized');
    const status = screenStatus(row) === 'LIKELY TRADING' ? .25 : 1;
    return Math.max(1, Math.round(row.tvl_usd * base * growth * maturity * breadth * status));
  }
  function decision(row) {
    if (row.token_status === 'LIKELY TRADING') return "Use, don't farm";
    return row.implied_value_usd >= data.floor_usd && row.change_7d !== null && row.change_7d >= 0 ? 'Farm' : 'Watch';
  }
  function verdictClass(row) {
    return decision(row) === 'Farm' ? '' : decision(row) === 'Watch' ? 'watch' : 'use';
  }
  function statusPill(row) {
    return `<span class="status-pill ${row.token_status === 'LIKELY TRADING' ? 'trading' : ''}" title="${escape(row.token_status_reason)}">${escape(row.token_status)}</span>`;
  }
  function detailHref(row) { return `#detail/${encodeURIComponent(row.slug)}`; }
  function growthClass(row) { return row.change_7d === null ? 'unknown' : row.change_7d < 0 ? 'down' : 'up'; }
  function ageLabel(row) { return row.listed_at ? `${row.age_days}${row.age_days === 1095 ? '+' : ''}d tracked` : 'age unknown (365d model)'; }
  function rankReason(row) {
    // TVL establishes scale; the category calibration establishes the base.
    // The largest non-base adjustments are chosen by absolute log-distance
    // from 1 so equivalent up/down factors are compared symmetrically.
    const factors = [
      ['growth', row.growth_multiplier], ['maturity', row.maturity_multiplier],
      ['breadth', row.breadth_multiplier], ['status', row.status_factor],
    ].sort((a, b) => Math.abs(Math.log(b[1])) - Math.abs(Math.log(a[1])));
    return `${short(row.tvl_usd)} TVL × ${row.base_multiplier.toFixed(3)} base · ${factors.slice(0, 2).map(([name, value]) => `${name} ×${value.toFixed(2)}`).join(' · ')}`;
  }
  function spotlightReason(row) {
    return `${short(row.tvl_usd)} TVL · ${pct(row.change_7d)} / 7d · ${ageLabel(row)} · ${row.token_status === 'PRE-TOKEN' ? 'no token recorded' : 'trading signal'}`;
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
      // Missing growth always sorts last, never masquerades as flat growth.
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
        <td class="num"><strong class="value" title="${fmt(row.implied_value_usd)}">${short(row.implied_value_usd)}</strong><div class="value-track" aria-label="${(row.implied_value_usd / maximum * 100).toFixed(2)} percent of the highest implied value"><div class="value-fill" style="width:${row.implied_value_usd / maximum * 100}%"></div></div></td>
        <td>${statusPill(row)}<span class="watch-marker">${row.on_watchlist ? '◆ Watchlist' : 'Below-floor discovery'}</span></td>
        <td><span class="first-prepare">${escape(row.first_step_preview)}</span><span class="first-action">${escape(row.first_action.split(';')[0])}</span><a class="plan-link" href="${detailHref(row)}">${escape(decision(row))} · ${row.total_minutes} min · 7-step plan ↗</a></td>
      </tr>`).join('');
  }
  function renderLive() {
    $('#live-body').innerHTML = data.live_tokens.map(row => `<tr><td><strong>${escape(row.name)}</strong><span class="row-chain">Recorded token · ${escape(row.symbol || row.gecko_id || 'mcap present')}</span></td><td>${escape(row.category || 'Uncategorized')}<span class="row-chain">${escape(row.chains[0] || 'Unknown')}</span></td><td class="num">${short(row.tvl_usd)}</td><td class="num ${growthClass(row)}">${pct(row.change_7d)}</td><td class="num value">${short(row.mcap_usd)}</td></tr>`).join('');
  }
  function renderCalibration() {
    $('#prior').textContent = `Overall median ${data.prior.toFixed(4)}×`;
    $('#calibration-body').innerHTML = data.calibration.map(c => `<tr><td>${escape(c.category)}</td><td>${c.comparator_count}</td><td>${c.raw_median.toFixed(4)}×</td><td>${c.winsorized_median.toFixed(4)}×</td><td>${c.multiplier.toFixed(4)}×</td><td>${escape(c.confidence)}${c.fell_back ? ' · prior only' : ''}</td></tr>`).join('');
  }
  function formulaCard(label, value, note) {
    return `<div class="formula-card"><span>${escape(label)}</span><strong>${escape(value)}</strong><small>${escape(note)}</small></div>`;
  }
  function openDetail(slug) {
    const row = rows.find(r => r.slug === slug);
    if (!row) return;
    const cal = data.calibration.find(c => c.category === (row.category || 'Uncategorized'));
    const titles = ['Prepare', 'Make the first move', 'Build a routine', 'Hold & review', 'If a token launches', 'Check the risks', 'Keep a record'];
    const arithmetic = [fmt(row.tvl_usd), row.base_multiplier.toFixed(4), row.growth_multiplier.toFixed(4), row.maturity_multiplier.toFixed(4), row.breadth_multiplier.toFixed(4), row.status_factor.toFixed(2)].join(' × ');
    $('#detail-content').innerHTML = `
      <header class="detail-header">
        <div class="verdict-line"><span class="verdict ${verdictClass(row)}">${escape(decision(row))}</span><p class="verdict-reason">${escape(row.verdict_reason)}</p></div>
        <div class="detail-title"><h2 id="detail-name">${escape(row.name)}</h2><span class="detail-rank">Rank #${row.rank}</span>${statusPill(row)}<span class="detail-meta">${escape(row.category || 'Uncategorized')} / ${escape(row.chains.join(', ') || 'Chain unknown')}</span></div>
      </header>
      <div class="detail-columns">
        <section aria-label="Value derivation">
          <h3 class="detail-section-title">01 / THE VALUE CASE</h3>
          <div class="result-card"><span>Estimated implied value · not a token price</span><strong>${fmt(row.implied_value_usd)}</strong><p>${escape(rankReason(row))}</p></div>
          <div class="formula-grid">
            ${formulaCard('TVL', short(row.tvl_usd), 'Snapshot capital base')}
            ${formulaCard('Category', row.base_multiplier.toFixed(4) + '×', `${row.comparator_count} comparators · ${row.confidence} confidence`)}
            ${formulaCard('Growth', row.growth_multiplier.toFixed(4) + '×', `${pct(row.change_7d)} reported / ${row.growth_percent_used}% used`)}
            ${formulaCard('Maturity', row.maturity_multiplier.toFixed(4) + '×', ageLabel(row))}
            ${formulaCard('Breadth', row.breadth_multiplier.toFixed(4) + '×', `${row.chains.length} recorded chains`)}
            ${formulaCard('Status', row.status_factor.toFixed(2) + '×', row.token_status_reason)}
          </div>
          <p class="arithmetic"><strong>Reproduce it:</strong> ${arithmetic} ≈ ${fmt(row.implied_value_usd)}. Display factors rounded; full-precision inputs produce the dollar result. ${deriveValue(row) === row.implied_value_usd ? '✓ Arithmetic verified.' : 'Value mismatch — inspect inputs.'}</p>
          <p class="calibration-note"><strong>Category evidence:</strong> raw ${cal.raw_median.toFixed(4)}× → retained ${cal.winsorized_median.toFixed(4)}×; w=${cal.comparator_count}/(${cal.comparator_count}+3). Shrink toward ${data.prior.toFixed(4)}×, then bound to 0.02–1.5×. Listed ${escape(row.listed_at || 'unknown; 365d assumption')}.</p>
          <div class="known-note"><strong>Known vs unknown</strong><br>${escape(row.known_unknown)}</div>
        </section>
        <section aria-label="Seven-step farm plan">
          <h3 class="detail-section-title">02 / A SMALL, REPEATABLE PLAN</h3>
          <p class="plan-summary">${escape(row.plan_summary)}<small>Typical ${escape(row.chains[0] || 'generic-chain')} planning range · $${row.capital_usd} capital is separate · ${row.transaction_count} network transactions including exit · ${row.repeat_count} repeat visits</small></p>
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
      // A malformed or stale link must not leave a blank research surface.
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
    renderCalibration();
    applyAddress();
  }
  initialize();
})();
