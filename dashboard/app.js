(() => {
  "use strict";

  const data = window.TOKEN_RADAR_DATA;
  const $ = (selector, root = document) => root.querySelector(selector);
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const compactMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
  const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

  if (!data || !Array.isArray(data.rows) || !Array.isArray(data.live_tokens) || !Array.isArray(data.calibration)) {
    $("#data-unavailable").hidden = false;
    return;
  }

  const rows = data.rows.slice();
  const liveTokens = data.live_tokens.slice();
  const maxValue = Math.max(...rows.map(row => Number(row.implied_value_usd) || 0), 1);
  const state = { sortKey: "rank", sortDirection: 1, filterCategory: "", query: "", watchOnly: false };

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const fmt = value => money.format(Number(value) || 0);
  const shortMoney = value => compactMoney.format(Number(value) || 0);
  const pct = value => value == null ? "—" : `${Number(value) > 0 ? "+" : ""}${number.format(Number(value))}%`;
  const positiveClass = value => Number(value) >= 0 ? "change-positive" : "change-negative";
  const categorySlug = value => encodeURIComponent(String(value || "").toLowerCase().replace(/\s+/g, "-"));
  const normalize = value => String(value || "").toLowerCase();
  const firstChain = item => item.chains?.[0] || "—";
  const statusClass = row => row.token_status === "LIKELY TRADING" ? "status-trading" : "status-pre";
  const confidenceClass = value => `confidence-${normalize(value)}`;

  function initHeader() {
    const date = data.as_of || "—";
    $("#as-of-top").textContent = `As of ${date}`;
    $("#method-date").textContent = date;
    $("#footer-date").textContent = date;
    $("#row-count").textContent = `${rows.length} protocols`;
    $("#pretab-count").textContent = rows.length;
    $("#livetab-count").textContent = liveTokens.length;
    const covered = data.coverage || {};
    $("#coverage").textContent = `${covered.watchlist_covered ?? 0} of ${covered.watchlist_total ?? 0} watchlist protocols covered`;
  }

  function initFilters() {
    const categories = [...new Set(rows.map(row => row.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const chains = [...new Set(rows.flatMap(row => row.chains || []))].sort((a, b) => a.localeCompare(b));
    for (const category of categories) $("#category-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`);
    for (const chain of chains) $("#chain-filter").insertAdjacentHTML("beforeend", `<option value="${escapeHtml(chain)}">${escapeHtml(chain)}</option>`);
    $("#search").addEventListener("input", event => { state.query = normalize(event.target.value.trim()); renderBoard(); });
    $("#category-filter").addEventListener("change", event => { state.filterCategory = event.target.value; renderBoard(); syncHash(); });
    $("#chain-filter").addEventListener("change", event => { state.filterChain = event.target.value; renderBoard(); });
    $("#watch-only").addEventListener("change", event => { state.watchOnly = event.target.checked; renderBoard(); });
    document.querySelectorAll("[data-sort]").forEach(button => button.addEventListener("click", () => {
      const key = button.dataset.sort;
      state.sortDirection = state.sortKey === key ? -state.sortDirection : (key === "rank" ? 1 : -1);
      state.sortKey = key;
      renderBoard();
    }));
  }

  function filteredRows() {
    return rows.filter(row => {
      const matchesQuery = !state.query || normalize(row.name).includes(state.query) || normalize(row.slug).includes(state.query);
      const matchesCategory = !state.filterCategory || row.category === state.filterCategory;
      const matchesChain = !state.filterChain || (row.chains || []).includes(state.filterChain);
      const matchesWatch = !state.watchOnly || row.on_watchlist;
      return matchesQuery && matchesCategory && matchesChain && matchesWatch;
    }).sort((a, b) => {
      const left = a[state.sortKey];
      const right = b[state.sortKey];
      if (typeof left === "string") return left.localeCompare(right || "") * state.sortDirection;
      return ((Number(left) || 0) - (Number(right) || 0)) * state.sortDirection;
    });
  }

  function renderBoard() {
    const visible = filteredRows();
    $("#visible-count").textContent = `${visible.length} rows`;
    $("#empty-board").hidden = visible.length > 0;
    $("#board-body").innerHTML = visible.map(row => {
      const valueWidth = Math.max(2, (Number(row.implied_value_usd) / maxValue) * 100);
      const preview = String(row.farm_steps?.[0] || "Farm plan available").replace(/\s+/g, " ");
      const firstStep = preview.length > 78 ? `${preview.slice(0, 75)}…` : preview;
      return `<tr data-slug="${escapeHtml(row.slug)}" tabindex="0" aria-label="Open ${escapeHtml(row.name)} detail">
        <td class="rank-cell">${escapeHtml(row.rank)}</td>
        <td class="protocol-cell"><div class="protocol-name">${escapeHtml(row.name)} <span class="status-pill ${statusClass(row)}">${escapeHtml(row.token_status)}</span></div><div class="row-preview">${escapeHtml(firstStep)} · 7 steps · <button type="button" data-plan="${escapeHtml(row.slug)}">view plan</button></div></td>
        <td class="category-cell" title="${escapeHtml(row.category)}">${escapeHtml(row.category)}</td>
        <td><span class="chain-chip">${escapeHtml(firstChain(row))}</span></td>
        <td class="numeric">${shortMoney(row.tvl_usd)}</td>
        <td class="numeric ${positiveClass(row.change_7d)}">${pct(row.change_7d)}</td>
        <td class="numeric value-cell">${shortMoney(row.implied_value_usd)}<div class="value-track"><div class="value-fill" style="width:${valueWidth.toFixed(2)}%"></div></div></td>
      </tr>`;
    }).join("");
    $("#board-body").querySelectorAll("tr[data-slug]").forEach(rowElement => {
      rowElement.addEventListener("click", event => { if (!event.target.closest("button")) openDetail(rowElement.dataset.slug, true); });
      rowElement.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openDetail(rowElement.dataset.slug, true); } });
    });
    $("#board-body").querySelectorAll("[data-plan]").forEach(button => button.addEventListener("click", event => { event.stopPropagation(); openDetail(button.dataset.plan, true); }));
  }

  function renderSignals() {
    $("#top-signals").innerHTML = rows.slice().sort((a, b) => a.rank - b.rank).slice(0, 3).map(row => `<a class="signal-chip" href="#detail/${encodeURIComponent(row.slug)}" aria-label="Rank ${row.rank}, ${escapeHtml(row.name)}, ${fmt(row.implied_value_usd)}"><span class="signal-rank">#${row.rank}</span><span class="signal-name">${escapeHtml(row.name)}</span><strong class="signal-value">${shortMoney(row.implied_value_usd)}</strong><span class="signal-reason">${escapeHtml(row.why_rank?.[0] || "Top ranked signal")}</span></a>`).join("");
  }

  function renderCalibration() {
    $("#calibration-body").innerHTML = data.calibration.map(item => `<tr><td title="${escapeHtml(item.category)}">${escapeHtml(item.category)}</td><td class="numeric">${escapeHtml(item.comparator_count)}</td><td class="numeric">${Number(item.raw_median || 0).toFixed(3)}</td><td class="numeric">${Number(item.multiplier || 0).toFixed(3)}</td><td><span class="confidence ${confidenceClass(item.confidence)}">${escapeHtml(item.confidence)}</span></td></tr>`).join("");
  }

  function renderLive() {
    const sorted = liveTokens.slice().sort((a, b) => Number(b.mcap_usd) - Number(a.mcap_usd));
    $("#live-body").innerHTML = sorted.map((row, index) => `<tr><td class="rank-cell">${index + 1}</td><td class="protocol-name">${escapeHtml(row.name)}</td><td>${escapeHtml(row.category)}</td><td><span class="chain-chip">${escapeHtml(firstChain(row))}</span></td><td class="numeric">${shortMoney(row.tvl_usd)}</td><td class="numeric ${positiveClass(row.change_7d)}">${pct(row.change_7d)}</td><td class="numeric value-cell">${shortMoney(row.mcap_usd)}</td></tr>`).join("");
  }

  function renderSandbox() {
    const base = Math.max(0, Number($("#sandbox-base").value) || 0);
    const growthWeight = Math.max(0, Number($("#sandbox-growth").value) || 0);
    const maturityFloor = Math.min(1, Math.max(0, Number($("#sandbox-maturity").value) || 0));
    const ranked = rows.map(row => {
      const growth = Math.max(0, 1 + (Number(row.growth_percent_used) || 0) * growthWeight / 100);
      const maturity = Math.max(maturityFloor, Number(row.maturity_multiplier) || maturityFloor);
      const result = Number(row.tvl_usd) * base * growth * maturity * (Number(row.breadth_multiplier) || 1) * (Number(row.status_factor) || 0);
      return { ...row, sandboxValue: result };
    }).sort((a, b) => b.sandboxValue - a.sandboxValue).slice(0, 12);
    $("#sandbox-strip").innerHTML = ranked.map((row, index) => `<div class="sandbox-item"><span>${index + 1}. ${escapeHtml(row.name)}</span><strong>${shortMoney(row.sandboxValue)}</strong></div>`).join("");
  }

  function farmCost(step) {
    const costMatch = step.match(/(?:costs?|fees?)\s+(?:about\s+)?(\$[\d,.]+(?:\s+to\s+\$[\d,.]+)?)/i) || step.match(/\$(\d+(?:\.\d+)?)\s+to\s+\$(\d+(?:\.\d+)?)/i);
    const timeMatch = step.match(/(?:takes?|allow)\s+(\d+)\s+minutes?/i) || step.match(/(\d+)\s+minutes?(?: each time| per check)?/i);
    const cost = costMatch ? costMatch[0].replace(/^(?:costs?|fees?)\s+/i, "") : "Cost noted in step";
    const time = timeMatch ? `${timeMatch[1]} min active time` : "Time noted in step";
    return `${cost} · ${time}`;
  }

  function openDetail(slug, updateAddress) {
    const row = rows.find(item => item.slug === slug);
    if (!row) return;
    const chains = (row.chains || []).map(chain => `<span class="chain-chip">${escapeHtml(chain)}</span>`).join("");
    const listed = row.listed_at || "Not listed";
    const value = fmt(row.implied_value_usd);
    $("#detail-content").innerHTML = `<div class="detail-top"><p class="eyebrow">Protocol detail</p><div class="detail-titleline"><h2 id="detail-name">${escapeHtml(row.name)}</h2><span class="detail-rank">Rank #${escapeHtml(row.rank)}</span><span class="status-pill ${statusClass(row)}">${escapeHtml(row.token_status)}</span>${row.on_watchlist ? '<span class="watch-tag">Watchlist</span>' : ""}</div><div class="detail-meta"><span>${escapeHtml(row.category)}</span>${chains}</div><p class="status-reason">${escapeHtml(row.token_status_reason)}</p><div class="detail-value"><span>Implied value</span>${value}</div></div>
      <section class="detail-section"><h3>Model inputs</h3><div class="formula-grid">
        <article class="formula-card"><span>TVL</span><strong>${fmt(row.tvl_usd)}</strong></article>
        <article class="formula-card"><span>Category multiplier</span><strong>${Number(row.base_multiplier).toFixed(4)}×</strong><small>${row.comparator_count} ${Number(row.comparator_count) === 1 ? "comparator" : "comparators"} · raw ${Number(row.raw_median).toFixed(4)} · winsorized ${Number(row.winsorized_median).toFixed(4)} · ${escapeHtml(row.confidence)} confidence</small></article>
        <article class="formula-card"><span>Growth adjustment</span><strong>${Number(row.growth_multiplier).toFixed(4)}×</strong><small>${pct(row.growth_percent_used)} clamped change</small></article>
        <article class="formula-card"><span>Age and maturity</span><strong>${Number(row.maturity_multiplier).toFixed(4)}×</strong><small>${escapeHtml(row.age_days)} days · listed ${escapeHtml(listed)}</small></article>
        <article class="formula-card"><span>Breadth</span><strong>${Number(row.breadth_multiplier).toFixed(4)}×</strong><small>${(row.chains || []).length} chains</small></article>
        <article class="formula-card"><span>Token status</span><strong>${Number(row.status_factor).toFixed(2)}×</strong><small>${escapeHtml(row.token_status)}</small></article>
        <article class="formula-card"><span>Model result</span><strong>${value}</strong><small>Estimated implied value</small></article>
      </div></section>
      <section class="detail-section"><h3>Why this rank</h3><ol class="why-list">${(row.why_rank || []).slice(0, 3).map(reason => `<li>${escapeHtml(reason)}</li>`).join("")}</ol></section>
      <section class="detail-section"><h3>Farm plan</h3><div class="farm-totals"><span>Estimated fees <strong>${fmt(row.fee_low)}–${fmt(row.fee_high)}</strong></span><span>Active time <strong>${escapeHtml(row.total_minutes)} min</strong></span><span>Holding period <strong>${escapeHtml(row.holding_days)} days</strong></span></div><ol class="farm-list">${(row.farm_steps || []).slice(0, 7).map(step => `<li>${escapeHtml(step)}<span class="farm-cost">${escapeHtml(farmCost(step))}</span></li>`).join("")}</ol></section>
      <section class="detail-section"><h3>How these numbers were derived</h3><p class="detail-copy">${escapeHtml(row.derivation_note)}</p></section>
      <section class="detail-section"><h3>What the snapshot knows and does not know</h3><p class="detail-copy">${escapeHtml(row.known_unknown)}</p></section><div class="detail-bottom"></div>`;
    $("#detail-modal").classList.add("open");
    $("#detail-modal").setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    if (updateAddress) location.hash = `detail/${encodeURIComponent(row.slug)}`;
    $(".detail-dialog").scrollTop = 0;
  }

  function closeDetail(updateAddress = true) {
    $("#detail-modal").classList.remove("open");
    $("#detail-modal").setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    if (updateAddress && /^#(?:detail|protocol)\//i.test(location.hash)) history.replaceState(null, "", "#");
  }

  function syncHash() {
    if (!state.filterCategory) {
      if (/^#(?:filter|category)\//i.test(location.hash)) history.replaceState(null, "", "#");
      return;
    }
    location.hash = `filter/${categorySlug(state.filterCategory)}`;
  }

  function applyAddress() {
    const hash = decodeURIComponent(location.hash.replace(/^#/, ""));
    if (/^(live|live-token|live-tokens)$/i.test(hash)) {
      closeDetail(false);
      $("#pre-view").hidden = true;
      $("#live-view").hidden = false;
      $("#pretab").classList.remove("active");
      $("#livetab").classList.add("active");
      return;
    }
    $("#pre-view").hidden = false;
    $("#live-view").hidden = true;
    $("#pretab").classList.add("active");
    $("#livetab").classList.remove("active");
    const detailMatch = hash.match(/^(?:detail|protocol)\/(.+)$/i);
    if (detailMatch) { openDetail(detailMatch[1], false); return; }
    closeDetail(false);
    const filterMatch = hash.match(/^(?:filter|category)\/(.+)$/i);
    if (filterMatch) {
      const target = filterMatch[1].toLowerCase();
      const match = [...$("#category-filter").options].find(option => option.value && (option.value.toLowerCase() === target || categorySlug(option.value).toLowerCase() === target));
      if (match) { state.filterCategory = match.value; $("#category-filter").value = match.value; }
    } else if (!hash) {
      state.filterCategory = "";
      $("#category-filter").value = "";
    }
    renderBoard();
  }

  $("#detail-modal").addEventListener("click", event => { if (event.target.matches("[data-close]")) closeDetail(); });
  document.addEventListener("keydown", event => { if (event.key === "Escape") closeDetail(); });
  ["#sandbox-base", "#sandbox-growth", "#sandbox-maturity"].forEach(selector => $(selector).addEventListener("input", renderSandbox));
  $("#pretab").addEventListener("click", event => { event.preventDefault(); location.hash = ""; });
  $("#livetab").addEventListener("click", event => { event.preventDefault(); location.hash = "live"; });
  window.addEventListener("hashchange", applyAddress);
  initHeader();
  initFilters();
  renderSignals();
  renderCalibration();
  renderLive();
  renderSandbox();
  applyAddress();
})();
