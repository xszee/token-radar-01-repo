(() => {
  const data = globalThis.TOKEN_RADAR_DATA;
  if (!data || !Array.isArray(data.rows)) {
    document.body.innerHTML = '<main><section class="panel" style="padding:24px">Dashboard data is unavailable.</section></main>';
    return;
  }
  const $ = id => document.getElementById(id);
  const fmtUsd = n => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n || 0);
  const fmtNum = n => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n || 0);
  const esc = s => String(s ?? '—').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const rows = data.rows;
  let sortKey = 'implied_value_usd', sortDir = -1, activeTab = 'pre';
  $('asOf').textContent = data.as_of;
  $('footerDate').textContent = data.as_of;
  $('floorValue').textContent = fmtUsd(data.floor_usd);
  $('rowCount').textContent = `${rows.length} protocols`;
  $('preCount').textContent = rows.length;
  $('liveCount').textContent = (data.live_tokens || []).length;
  const categories = [...new Set(rows.map(r => r.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  const chains = [...new Set(rows.flatMap(r => r.chains || []))].sort((a,b)=>a.localeCompare(b));
  for (const cat of categories) $('categoryFilter').insertAdjacentHTML('beforeend', `<option value="${esc(cat)}">${esc(cat)}</option>`);
  for (const chain of chains) $('chainFilter').insertAdjacentHTML('beforeend', `<option value="${esc(chain)}">${esc(chain)}</option>`);
  $('calibrationRows').innerHTML = (data.calibration || []).map(c => `<tr><td>${esc(c.category || 'Uncategorized')}</td><td class="cal-value">${Number(c.multiplier).toFixed(3)}</td><td>${c.comparator_count}</td><td class="${c.fell_back ? 'fallback' : ''}">${c.fell_back ? 'Fallback' : 'Median'}</td></tr>`).join('');
  function filteredRows() {
    const q = $('search').value.trim().toLowerCase(), category = $('categoryFilter').value, chain = $('chainFilter').value, onlyWatch = $('watchOnly').checked;
    return rows.filter(r => (!q || `${r.name} ${r.slug}`.toLowerCase().includes(q)) && (!category || r.category === category) && (!chain || (r.chains || []).includes(chain)) && (!onlyWatch || r.on_watchlist));
  }
  function showBoard() {
    const visible = filteredRows().slice().sort((a,b) => {
      let av = a[sortKey], bv = b[sortKey];
      if (sortKey === 'chains') { av = (a.chains || []).join(', '); bv = (b.chains || []).join(', '); }
      if (typeof av === 'string' || typeof bv === 'string') return String(av ?? '').localeCompare(String(bv ?? '')) * sortDir;
      return ((Number(av) || 0) - (Number(bv) || 0)) * sortDir;
    });
    $('shownCount').textContent = `${visible.length} rows`;
    $('emptyBoard').hidden = visible.length !== 0;
    $('boardRows').innerHTML = visible.map(r => `<tr class="board-row" data-slug="${esc(r.slug)}"><td class="rank-cell">${r.rank.toString().padStart(2,'0')}</td><td><span class="protocol-cell"><span class="token-pill">PRE</span>${esc(r.name)}</span></td><td class="category-cell">${esc(r.category)}</td><td><span class="chain-chip">${esc((r.chains || [])[0] || '—')}</span></td><td class="numeric">${fmtUsd(r.tvl_usd)}</td><td class="numeric ${Number(r.change_7d) >= 0 ? 'positive' : 'negative'}">${r.change_7d == null ? '—' : `${Number(r.change_7d) > 0 ? '+' : ''}${fmtNum(r.change_7d)}%`}</td><td class="numeric value-cell">${fmtUsd(r.implied_value_usd)}</td></tr>`).join('');
  }
  function showLive() {
    $('liveRows').innerHTML = (data.live_tokens || []).map((r,i) => `<tr><td class="rank-cell">${String(i+1).padStart(2,'0')}</td><td><span class="protocol-cell">${esc(r.name)}</span><small style="display:block;color:#7890a4;margin:3px 0 0 0">${esc(r.slug)}</small></td><td class="category-cell">${esc(r.category)}</td><td><span class="chain-chip">${esc((r.chains || [])[0] || '—')}</span></td><td class="numeric">${fmtUsd(r.tvl_usd)}</td><td class="numeric ${Number(r.change_7d) >= 0 ? 'positive' : 'negative'}">${r.change_7d == null ? '—' : `${Number(r.change_7d) > 0 ? '+' : ''}${fmtNum(r.change_7d)}%`}</td><td class="numeric value-cell">${fmtUsd(r.mcap_usd)}</td></tr>`).join('');
  }
  function detail(slug, updateHash=true) {
    const r = rows.find(x => x.slug === slug);
    if (!r) return;
    if (updateHash) location.hash = `detail/${encodeURIComponent(slug)}`;
    $('detailContent').innerHTML = `<div class="detail-title"><p class="eyebrow">PROTOCOL DETAIL · RANK ${r.rank}</p><h2 id="detailName">${esc(r.name)}</h2><div class="detail-sub"><span>${esc(r.category || 'Uncategorized')}</span><span>·</span><span>${esc((r.chains || []).join(', ') || 'Chain not listed')}</span>${r.on_watchlist ? '<span class="detail-watch">WATCHLIST</span>' : ''}</div><div class="detail-value"><small>Implied value</small>${fmtUsd(r.implied_value_usd)}</div></div><div class="formula-grid"><div class="formula-card"><span>TVL</span><strong>${fmtUsd(r.tvl_usd)}</strong><small>Protocol total value locked</small></div><div class="formula-card"><span>Category multiplier</span><strong>${Number(r.base_multiplier).toFixed(4)}×</strong><small>${r.comparator_count} comparators · ${r.multiplier_fell_back ? 'overall fallback' : 'category median'}</small></div><div class="formula-card"><span>Growth adjustment</span><strong>${r.growth_percent_used > 0 ? '+' : ''}${fmtNum(r.growth_percent_used)}% · ${Number(r.growth_multiplier).toFixed(3)}×</strong><small>Clamped 7-day change</small></div><div class="formula-card"><span>Age & maturity</span><strong>${fmtNum(r.age_days)} days · ${Number(r.maturity_multiplier).toFixed(3)}×</strong><small>Listed ${esc(r.listed_at || 'date unavailable')}</small></div><div class="formula-card"><span>Model result</span><strong>${fmtUsd(r.implied_value_usd)}</strong><small>Rounded whole dollars</small></div></div><h3 class="detail-section-title">Farm plan · 7 steps</h3><ol class="farm-list">${(r.farm_steps || []).map((s,i) => `<li><b>STEP ${i+1}</b>${esc(s)}</li>`).join('')}</ol>`;
    $('detailBackdrop').hidden = false;
  }
  function sandbox() {
    const rawBase = $('sandboxBase').value.trim();
    const hasOverride = rawBase !== '' && Number.isFinite(Number(rawBase));
    const flatBase = hasOverride ? Math.max(0.02, Math.min(1, Number(rawBase))) : null;
    const weight = Number($('growthWeight').value) || 0, floor = Math.max(0, Math.min(1, Number($('maturityFloor').value) || 0));
    const ranked = rows.map(r => {
      const g = 1 + (Math.max(-60, Math.min(120, Number(r.growth_percent_used) || 0)) / 100) * weight;
      const maturity = floor + (Math.max(0, Math.min(1095, Number(r.age_days) || 0)) / 1095) * (1-floor);
      const base = flatBase ?? r.base_multiplier;
      return { ...r, sandboxValue: Math.max(1, Math.round(r.tvl_usd * base * g * maturity)) };
    }).sort((a,b) => b.sandboxValue-a.sandboxValue || b.tvl_usd-a.tvl_usd || a.slug.localeCompare(b.slug));
    $('sandboxResults').innerHTML = ranked.slice(0,12).map((r,i) => `<div class="sandbox-chip"><b>${String(i+1).padStart(2,'0')} · ${fmtUsd(r.sandboxValue)} <span>Board #${String(r.rank).padStart(2,'0')}</span></b>${esc(r.name)}<span> · ${esc(r.category || 'Uncategorized')}</span></div>`).join('');
  }
  function tab(name) { activeTab = name; document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===name)); $('preView').classList.toggle('active',name==='pre'); $('liveView').classList.toggle('active',name==='live'); }
  function applyHash() {
    const raw = location.hash.slice(1);
    if (!raw) { tab('pre'); $('categoryFilter').value=''; $('detailBackdrop').hidden=true; return; }
    if (raw === 'live') { tab('live'); $('detailBackdrop').hidden=true; return; }
    if (raw.startsWith('detail/')) { tab('pre'); const slug=decodeURIComponent(raw.slice(7)); detail(slug,false); return; }
    if (raw.startsWith('filter/')) { tab('pre'); const cat=decodeURIComponent(raw.slice(7)); const option=[...$('categoryFilter').options].find(o=>o.value.toLowerCase()===cat.toLowerCase()); if(option)$('categoryFilter').value=option.value; $('detailBackdrop').hidden=true; showBoard(); return; }
    tab('pre');
  }
  document.querySelectorAll('[data-sort]').forEach(b => b.addEventListener('click',()=>{const key=b.dataset.sort;if(sortKey===key)sortDir*=-1;else{sortKey=key;sortDir=key==='rank'||key==='name'||key==='category'||key==='chains'?1:-1;}showBoard();}));
  for (const id of ['search','categoryFilter','chainFilter','watchOnly']) $(id).addEventListener('input',showBoard);
  $('categoryFilter').addEventListener('change',()=>{showBoard(); if($('categoryFilter').value) history.replaceState(null,'',`#filter/${encodeURIComponent($('categoryFilter').value)}`); else history.replaceState(null,'',location.pathname+location.search);});
  $('chainFilter').addEventListener('change',showBoard);
  $('boardRows').addEventListener('click',e=>{const tr=e.target.closest('tr[data-slug]');if(tr)detail(tr.dataset.slug);});
  $('closeDetail').addEventListener('click',()=>{ $('detailBackdrop').hidden=true; history.replaceState(null,'',location.pathname+location.search); });
  $('detailBackdrop').addEventListener('click',e=>{if(e.target===$('detailBackdrop')){$('detailBackdrop').hidden=true;history.replaceState(null,'',location.pathname+location.search);}});
  document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{const name=b.dataset.tab;tab(name);history.replaceState(null,'',name==='live'?'#live':location.pathname+location.search);}));
  for(const id of ['sandboxBase','growthWeight','maturityFloor']) $(id).addEventListener('input',sandbox);
  window.addEventListener('hashchange',applyHash);
  showBoard(); showLive(); sandbox(); applyHash();
})();
