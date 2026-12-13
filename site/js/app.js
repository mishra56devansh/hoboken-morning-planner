/* Hoboken Morning Planner: interface. */
(function () {
  'use strict';
  const P = window.Planner;
  const ORIGINAL = JSON.parse(JSON.stringify(window.APP_DATA));
  const SLOTS = ['7:00', '7:30', '8:00', '8:30', '9:00', '9:30'];
  const LS_KEY = 'hoboken-planner-scenarios';
  const $ = id => document.getElementById(id);

  const state = {
    data: JSON.parse(JSON.stringify(ORIGINAL)),
    level: 'median', mult: 1, fleet: 0, fleetDefault: 0, minMove: 2, cost: 2, road: 1.3,
    docks: [], counts: null, countsSource: null, countsTime: null, useLiveFleet: true,
    tab: 'plan', peakMode: 'typical', slot: 1, rollSrc: 'sim',
    scenarios: loadScenarios(), res: null, selected: null
  };

  /* ---------- helpers ---------- */
  const fmt = (n, d = 0) => (n == null || isNaN(n)) ? '–' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (a, b) => b > 0 ? fmt(100 * a / b, 0) + '%' : '–';
  const money = n => '$' + fmt(n, 0);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const stations = () => state.data.stations;
  function fig(value, label, cls) { return `<div class="fig"><b class="${cls || ''}">${value}</b><span>${label}</span></div>`; }
  function loadScenarios() { try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch (e) { return []; } }
  function saveScenarios() { try { localStorage.setItem(LS_KEY, JSON.stringify(state.scenarios)); } catch (e) { /* storage unavailable */ } }
  function totalDocks() { return state.docks.reduce((a, b) => a + b, 0); }
  function nyTime(d) { try { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }); } catch (e) { return d.toISOString().slice(11, 16) + ' UTC'; } }
  function downloadCsv(name, rows) {
    const csv = rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------- model runs ---------- */
  function planFleet() {
    if (state.counts && state.countsSource === 'live' && state.useLiveFleet) {
      return state.counts.reduce((a, b) => a + (b || 0), 0);
    }
    return state.fleet;
  }

  function compute() {
    const st = stations();
    const dem = P.demandFor(st, state.level, state.mult);
    const F = planFleet();
    const setup = P.solveSetup(st, dem, state.docks, F);
    const even = P.evenFill(st, dem, state.docks, F);
    const targets = setup.rows.map(r => Math.round(r.x));
    const marg = P.marginalValues(st, dem, state.docks, F, setup);
    let setupMoves = null;
    if (state.counts) {
      const inp = P.setupMoveInputs(state.counts, targets, state.minMove);
      setupMoves = P.solveMoves(st, inp.supply, inp.demand, state.road);
    }
    let peak, peakInfo = {};
    if (state.peakMode === 'rolling') {
      let counts = null;
      if (state.rollSrc === 'live') counts = state.counts;
      else counts = P.simulatedCounts(st, dem, state.docks, targets, state.slot);
      if (counts) {
        const inp = P.rollingInputs(st, dem, state.docks, counts, state.slot, state.minMove);
        peak = P.solveRebalance(st, inp.proj, counts, state.docks, state.minMove, state.road);
        peakInfo = { counts, proj: inp.proj, supply: inp.supply, demand: inp.demand };
      } else {
        peak = null;
      }
    } else {
      const inp = P.typicalPeakInputs(dem, state.minMove);
      peak = P.solveMoves(st, inp.supply, inp.demand, state.road);
      peakInfo = { supply: inp.supply, demand: inp.demand };
    }
    const ti = P.typicalPeakInputs(dem, state.minMove);
    const peakTypical = state.peakMode === 'typical' ? peak : P.solveMoves(st, ti.supply, ti.demand, state.road);
    state.res = { dem, F, setup, even, targets, marg, setupMoves, peak, peakInfo, peakTypical };
  }

  /* ---------- map ---------- */
  let map, stationLayer, flowLayer;
  function initMap() {
    map = L.map('map', { zoomSnap: 0.25, scrollWheelZoom: false });
    L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 19, subdomains: 'abcd',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
    }).addTo(map);
    const b = L.latLngBounds(stations().map(s => [s.lat, s.lon]));
    map.fitBounds(b.pad(0.08));
    flowLayer = L.layerGroup().addTo(map);
    stationLayer = L.layerGroup().addTo(map);
  }

  function mix(a, b, t) {
    const pa = [1, 3, 5].map(i => parseInt(a.substr(i, 2), 16)), pb = [1, 3, 5].map(i => parseInt(b.substr(i, 2), 16));
    return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * Math.max(0, Math.min(1, t))).toString(16).padStart(2, '0')).join('');
  }

  function drawStations(style, tip) {
    stationLayer.clearLayers();
    stations().forEach((s, i) => {
      const o = style(i);
      const m = L.circleMarker([s.lat, s.lon], {
        radius: o.radius || (5 + Math.sqrt(state.docks[i]) * 1.1), color: o.stroke || '#17242C', weight: o.weight || 1.5,
        fillColor: o.fill, fillOpacity: 0.95
      });
      m.bindTooltip(`<b>${esc(s.name)}</b><br>${tip(i)}`, { direction: 'top', offset: [0, -6] });
      m.on('click', () => selectStation(i));
      stationLayer.addLayer(m);
    });
  }

  function drawFlows(moves) {
    flowLayer.clearLayers();
    if (!moves) return;
    const st = stations();
    moves.forEach(mv => {
      const a = st[mv.from], b = st[mv.to];
      const w = Math.min(10, 2 + mv.bikes / 3);
      flowLayer.addLayer(L.polyline([[a.lat, a.lon], [b.lat, b.lon]], { color: '#0D5C6C', weight: w, opacity: 0.55, lineCap: 'round' })
        .bindTooltip(`${fmt(mv.bikes, 0)} bikes: ${esc(a.name)} to ${esc(b.name)} (${fmt(mv.km, 2)} km)`, { sticky: true }));
      const cos = Math.cos(a.lat * Math.PI / 180);
      const dx = (b.lon - a.lon) * cos, dy = b.lat - a.lat, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len, t = 0.78;
      const hx = a.lon * cos + dx * t, hy = a.lat + dy * t, size = 0.00045 + w * 0.00004;
      const tip = [hy + uy * size, (hx + ux * size) / cos];
      const l = [hy - ux * size * 0.6, (hx + uy * size * 0.6) / cos];
      const r = [hy + ux * size * 0.6, (hx - uy * size * 0.6) / cos];
      flowLayer.addLayer(L.polygon([tip, l, r], { color: '#0D5C6C', weight: 0, fillOpacity: 0.85, interactive: false }));
    });
  }

  function legend(items) {
    $('legend').innerHTML = items.map(([kind, color, label]) => kind === 'line'
      ? `<span><i class="ln"></i>${label}</span>`
      : `<span><i style="background:${color}"></i>${label}</span>`).join('');
  }

  function renderMap() {
    const r = state.res, st = stations();
    if (!r) return;
    if (state.tab === 'plan' || state.tab === 'data' || state.tab === 'scenarios') {
      drawFlows(null);
      drawStations(i => {
        const fill = state.docks[i] ? r.setup.rows[i].x / state.docks[i] : 0;
        const lost = r.setup.rows[i].lostP + r.setup.rows[i].lostR;
        return { fill: mix('#C9D6D3', '#0D5C6C', fill), stroke: lost > 0.5 ? '#B4442E' : '#17242C', weight: lost > 0.5 ? 3 : 1.5 };
      }, i => `Bikes at 7 am: <b>${fmt(r.setup.rows[i].x)}</b> of ${state.docks[i]} docks<br>Trips lost: ${fmt(r.setup.rows[i].lostP + r.setup.rows[i].lostR)}`);
      legend([['dot', '#C9D6D3', 'Few bikes at 7 am'], ['dot', '#0D5C6C', 'Nearly full'], ['dot', '#fff', 'Red ring: trips still lost']]);
      $('legend').lastElementChild.querySelector('i').style.borderColor = '#B4442E';
    } else if (state.tab === 'setup') {
      const m = r.setupMoves;
      drawFlows(m ? m.moves : null);
      drawStations(i => {
        if (!state.counts || state.counts[i] == null) return { fill: '#FFFFFF' };
        const diff = state.counts[i] - r.targets[i];
        return { fill: diff >= state.minMove ? '#0D5C6C' : (-diff >= state.minMove ? '#E5A00D' : '#C9D6D3') };
      }, i => state.counts && state.counts[i] != null
        ? `Bikes now: <b>${state.counts[i]}</b><br>7 am target: <b>${r.targets[i]}</b>` : `7 am target: <b>${r.targets[i]}</b>`);
      legend([['dot', '#0D5C6C', 'More bikes than target'], ['dot', '#E5A00D', 'Fewer than target'], ['dot', '#C9D6D3', 'About right'], ['line', '', 'Move']]);
    } else if (state.tab === 'peak') {
      drawFlows(r.peak ? r.peak.moves : null);
      const src = new Set((r.peakInfo.supply || []).map(a => a.i)), dst = new Set((r.peakInfo.demand || []).map(a => a.i));
      if (r.peak && r.peak.after) r.peak.moves.forEach(mv => { if (!src.has(mv.from) && !dst.has(mv.from)) src.add(mv.from); });
      drawStations(i => ({ fill: src.has(i) ? '#0D5C6C' : (dst.has(i) ? '#E5A00D' : '#C9D6D3') }), i => {
        const d = r.dem[i];
        let t = `Pickups wanted: ${fmt(d.d, 1)}<br>Returns wanted: ${fmt(d.r, 1)}`;
        if (r.peakInfo.proj) t += `<br>Bikes now: ${fmt(r.peakInfo.counts[i])}<br>Projected at 10 am: <b>${fmt(r.peakInfo.proj[i], 0)}</b> (docks ${state.docks[i]})` + (r.peak && r.peak.after ? `<br>After moves: <b>${fmt(r.peak.after[i], 0)}</b>` : '');
        return t;
      });
      legend([['dot', '#0D5C6C', 'Will overflow (source)'], ['dot', '#E5A00D', 'Will run dry (destination)'], ['line', '', 'Move']]);
    } else if (state.tab === 'invest') {
      drawFlows(null);
      drawStations(i => {
        const v = r.marg.perDock[i];
        return { fill: v > 0.5 ? '#E5A00D' : '#C9D6D3', radius: v > 0.5 ? 11 : 6 };
      }, i => `One more dock: <b>+${fmt(r.marg.perDock[i], 1)}</b> trips<br>Returns lost now: ${fmt(r.setup.rows[i].lostR, 1)}`);
      legend([['dot', '#E5A00D', 'An extra dock here serves more riders'], ['dot', '#C9D6D3', 'No gain from more docks']]);
    }
  }

  function selectStation(i) {
    state.selected = i;
    document.querySelectorAll('tr[data-i]').forEach(tr => tr.classList.toggle('sel', +tr.dataset.i === i));
    const row = document.querySelector(`.panel:not([hidden]) tr[data-i="${i}"]`);
    if (row) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /* ---------- panels ---------- */
  function renderHero() {
    const r = state.res;
    const day = state.level === 'p80' ? 'a busy morning' : 'a typical morning';
    $('heroResult').innerHTML = `On ${day}, the best 7 am start serves <strong>${fmt(r.setup.served)}</strong> of ${fmt(r.setup.wanted)} pickups and returns (${pct(r.setup.served, r.setup.wanted)}), compared with ${fmt(r.even)} if the same ${fmt(r.F)} bikes were spread evenly.`;
  }

  function renderPlan() {
    const r = state.res, st = stations();
    $('planFigures').innerHTML =
      fig(pct(r.setup.served, r.setup.wanted), `trips served (${fmt(r.setup.served)} of ${fmt(r.setup.wanted)})`, 'good') +
      fig(pct(r.even, r.setup.wanted), 'if bikes were spread evenly') +
      fig(fmt(r.setup.lostP), 'pickups lost: no bike', r.setup.lostP > 0.5 ? 'bad' : '') +
      fig(fmt(r.setup.lostR), 'returns lost: no free dock', r.setup.lostR > 0.5 ? 'bad' : '') +
      fig(fmt(r.setup.spare), 'bikes not needed at 7 am');
    const order = st.map((s, i) => i).sort((a, b) => (r.dem[a].r - r.dem[a].d) - (r.dem[b].r - r.dem[b].d));
    $('planTable').innerHTML = `<thead><tr><th>Station</th><th class="num">Docks</th><th>Bikes at 7 am</th><th class="num">Pickups served</th><th class="num">Returns served</th><th class="num">Trips lost</th></tr></thead><tbody>` +
      order.map(i => {
        const row = r.setup.rows[i], d = r.dem[i], lost = row.lostP + row.lostR;
        const w = state.docks[i] ? Math.round(56 * row.x / state.docks[i]) : 0;
        return `<tr data-i="${i}"><td>${esc(st[i].name)}</td><td class="num">${state.docks[i]}</td><td><span class="bar" style="width:${w}px"></span>${fmt(row.x)}</td><td class="num">${fmt(row.s)} / ${fmt(d.d, d.d % 1 ? 1 : 0)}</td><td class="num">${fmt(row.t)} / ${fmt(d.r, d.r % 1 ? 1 : 0)}</td><td class="num ${lost > 0.5 ? 'lost' : ''}">${fmt(lost)}</td></tr>`;
      }).join('') + '</tbody>';
  }

  function movesTable(m, id) {
    const st = stations();
    if (!m || !m.moves.length) {
      $(id).innerHTML = `<tbody><tr><td class="empty">No moves needed with these numbers.</td></tr></tbody>`;
      return;
    }
    $(id).innerHTML = `<thead><tr><th>From</th><th>To</th><th class="num">Bikes</th><th class="num">Km</th><th class="num">Bike-km</th></tr></thead><tbody>` +
      m.moves.map(mv => `<tr data-i="${mv.to}"><td>${esc(st[mv.from].name)}</td><td>${esc(st[mv.to].name)}</td><td class="num">${fmt(mv.bikes, mv.bikes % 1 > 0.05 ? 1 : 0)}</td><td class="num">${fmt(mv.km, 2)}</td><td class="num">${fmt(mv.bikes * mv.km, 1)}</td></tr>`).join('') + '</tbody>';
  }

  function moveFigures(m, id, extra) {
    $(id).innerHTML = fig(fmt(m.moved), 'bikes to move', 'good') + fig(fmt(m.bikeKm, 1), 'bike-km') +
      fig(money(m.bikeKm * state.cost), `at $${fmt(state.cost, 2)} per bike-km`) + (extra || '');
  }

  function renderSetup() {
    const r = state.res;
    $('liveFleetWrap').hidden = state.countsSource !== 'live';
    if (!state.counts) {
      $('setupFigures').innerHTML = ''; $('setupTable').innerHTML = ''; $('setupCsv').hidden = true;
      return;
    }
    const m = r.setupMoves;
    const extra = (m.keep > 0.5 ? fig(fmt(m.keep), 'extra bikes left in place') : '') + (m.uncovered > 0.5 ? fig(fmt(m.uncovered), 'short: bring from the depot', 'bad') : '');
    moveFigures(m, 'setupFigures', extra);
    movesTable(m, 'setupTable');
    $('setupCsv').hidden = !m.moves.length;
  }

  function renderPeak() {
    const r = state.res;
    $('rollingControls').hidden = state.peakMode !== 'rolling';
    $('slotOut').textContent = SLOTS[state.slot];
    const status = $('peakStatus');
    if (!r.peak) {
      status.className = 'status warn';
      status.textContent = 'No counts loaded yet. Load live counts on the 5:00 tab, or use the simulated typical morning.';
      $('peakFigures').innerHTML = ''; $('peakTable').innerHTML = ''; $('peakCsv').hidden = true;
      return;
    }
    status.className = 'status';
    if (state.peakMode === 'typical') status.textContent = `One plan for the whole rush, from a ${state.level === 'p80' ? 'busy' : 'typical'} morning: stations that gain bikes send them to stations that lose them. This is the plan in our Excel model.`;
    else status.textContent = `Re-planned at ${SLOTS[state.slot]} from ${state.rollSrc === 'live' ? "today's loaded counts" : 'a simulated typical morning'}, for the rest of the rush. Run it again every 30 minutes with fresh counts.`;
    const m = r.peak;
    let extra = '';
    if (state.peakMode === 'rolling') {
      extra = fig(fmt(m.overflow || 0), 'bikes would overflow by 10 am') + fig(fmt(m.shortage || 0), 'bikes short by 10 am') +
        (m.toDepot > 0.5 ? fig(fmt(m.toDepot), 'no room nearby: take to depot', 'bad') : '') +
        (m.uncovered > 0.5 ? fig(fmt(m.uncovered), 'short: bring from the depot', 'bad') : '');
    } else {
      extra = m.keep > 0.5 ? fig(fmt(m.keep), 'surplus left in place') : (m.uncovered > 0.5 ? fig(fmt(m.uncovered), 'short: bring from the depot', 'bad') : '');
    }
    moveFigures(m, 'peakFigures', extra);
    movesTable(m, 'peakTable');
    $('peakCsv').hidden = !m.moves.length;
  }

  function renderInvest() {
    const r = state.res, st = stations();
    const gains = r.marg.perDock.filter(v => v > 0.5).length;
    $('investFigures').innerHTML = fig('+' + fmt(r.marg.plusBike, 1), 'trips per extra bike', 'good') +
      fig(fmt(gains), 'stations where an extra dock helps') + fig(fmt(totalDocks()), 'docks in total');
    const order = st.map((s, i) => i).sort((a, b) => (r.marg.perDock[b] - r.marg.perDock[a]) || (r.setup.rows[b].lostR - r.setup.rows[a].lostR));
    $('investTable').innerHTML = `<thead><tr><th>Station</th><th class="num">Docks</th><th class="num">One more dock</th><th class="num">Returns lost</th><th class="num">Pickups lost</th></tr></thead><tbody>` +
      order.map(i => `<tr data-i="${i}"><td>${esc(st[i].name)}</td><td class="num"><input type="number" min="0" max="200" value="${state.docks[i]}" data-dock="${i}" aria-label="Docks at ${esc(st[i].name)}"></td><td class="num ${r.marg.perDock[i] > 0.5 ? 'lost' : ''}">${r.marg.perDock[i] > 0.05 ? '+' + fmt(r.marg.perDock[i], 1) + ' trips' : 'no gain'}</td><td class="num">${fmt(r.setup.rows[i].lostR)}</td><td class="num">${fmt(r.setup.rows[i].lostP)}</td></tr>`).join('') + '</tbody>';
  }

  function renderScenarios() {
    if (!state.scenarios.length) {
      $('scenTable').innerHTML = `<tbody><tr><td class="empty">No saved scenarios yet. Choose a preset or change the settings, then save.</td></tr></tbody>`;
      return;
    }
    $('scenTable').innerHTML = `<thead><tr><th>Scenario</th><th>Demand</th><th class="num">Bikes</th><th class="num">Trips served</th><th class="num">Even fill</th><th class="num">Lost</th><th class="num">Peak moves (typical plan)</th><th class="num">Peak cost</th><th></th></tr></thead><tbody>` +
      state.scenarios.map((s, k) => `<tr><td>${esc(s.name)}</td><td>${s.level === 'p80' ? 'Busy' : 'Typical'}, ${fmt(s.mult * 100)}%</td><td class="num">${fmt(s.fleet)}</td><td class="num">${fmt(s.served)} (${pct(s.served, s.wanted)})</td><td class="num">${pct(s.even, s.wanted)}</td><td class="num">${fmt(s.lost)}</td><td class="num">${fmt(s.moved)} bikes, ${fmt(s.km, 0)} km</td><td class="num">${money(s.cost)}</td><td><button class="del" data-del="${k}">Remove</button></td></tr>`).join('') + '</tbody>';
  }

  function renderData() {
    const d = state.data, st = stations(), r = state.res;
    $('dataIntro').textContent = `Demand comes from ${d.source}. Each station's pickups and returns between 7 and 10 am are counted for every weekday, then the median day (typical) and the 80th-percentile day (busy) are used. Docks come from Citi Bike's public station feed.`;
    $('dataLabel').textContent = `Demand: ${d.month}`;
    $('dataTable').innerHTML = `<thead><tr><th>ID</th><th>Station</th><th class="num">Docks</th><th class="num">Pickups typical</th><th class="num">Pickups busy</th><th class="num">Returns typical</th><th class="num">Returns busy</th><th>Morning role</th></tr></thead><tbody>` +
      st.map((s, i) => {
        const net = s.r_med - s.d_med;
        const role = net >= 2 ? '<span class="tag tag-src">Fills up</span>' : (net <= -2 ? '<span class="tag tag-dst">Runs dry</span>' : '');
        return `<tr data-i="${i}"><td>${s.id}</td><td>${esc(s.name)}</td><td class="num">${state.docks[i]}</td><td class="num">${fmt(s.d_med, 1)}</td><td class="num">${fmt(s.d_p80, 1)}</td><td class="num">${fmt(s.r_med, 1)}</td><td class="num">${fmt(s.r_p80, 1)}</td><td>${role}</td></tr>`;
      }).join('') + '</tbody>';
  }

  function renderAll() {
    renderHero(); renderPlan(); renderSetup(); renderPeak(); renderInvest(); renderScenarios(); renderData(); renderMap();
    if (state.selected != null) selectStation(state.selected);
  }

  let timer = null;
  function update(now) {
    clearTimeout(timer);
    const run = () => { compute(); renderAll(); };
    if (now) run(); else timer = setTimeout(run, 120);
  }

  /* ---------- counts: live, example, paste ---------- */
  function setCounts(byId, source, when) {
    const st = stations();
    const counts = st.map(s => byId[s.id] == null ? null : Math.max(0, Math.round(byId[s.id])));
    const missing = st.filter((s, i) => counts[i] == null).map(s => s.id);
    state.counts = counts; state.countsSource = source; state.countsTime = when || null;
    const total = counts.reduce((a, b) => a + (b || 0), 0);
    const el = $('setupStatus');
    const label = source === 'live' ? `Live counts loaded (New York time ${nyTime(when)})` : (source === 'example' ? 'Example counts: bikes spread evenly overnight, with no plan' : 'Pasted counts');
    el.className = 'status ok';
    el.textContent = `${label}. ${total} bikes at ${st.length - missing.length} stations.` + (missing.length ? ` No count for ${missing.join(', ')}.` : '');
    if (source === 'live') {
      $('liveLabel').textContent = `Live counts: ${nyTime(when)} New York`;
      $('liveLabel').className = 'pill pill-live';
    }
    update(true);
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res.json();
  }

  async function loadLive() {
    const el = $('setupStatus');
    el.className = 'status'; el.textContent = 'Loading live counts…';
    try {
      let byId = {}, disabled = 0;
      try {
        const j = await fetchJson('/api/hoboken-status');
        if (j.error) throw new Error(j.error);
        Object.entries(j.stations).forEach(([id, s]) => { byId[id] = s.bikes; disabled += s.bikes_disabled || 0; });
      } catch (e1) {
        const [info, status] = await Promise.all([
          fetchJson('https://gbfs.citibikenyc.com/gbfs/en/station_information.json'),
          fetchJson('https://gbfs.citibikenyc.com/gbfs/en/station_status.json')]);
        const idMap = {};
        info.data.stations.forEach(s => { if (s.short_name && s.short_name.startsWith('HB')) idMap[s.station_id] = s.short_name; });
        status.data.stations.forEach(s => { const id = idMap[s.station_id]; if (id) { byId[id] = s.num_bikes_available; disabled += s.num_bikes_disabled || 0; } });
      }
      if (!Object.keys(byId).length) throw new Error('the feed returned no Hoboken stations');
      setCounts(byId, 'live', new Date());
      if (disabled) $('setupStatus').textContent += ` ${disabled} broken bikes are not counted.`;
    } catch (e) {
      el.className = 'status warn';
      el.textContent = `Couldn't load the live feed from this page (${e.message}). On the Netlify site it loads through a small relay. You can paste counts instead.`;
    }
  }

  function exampleCounts() {
    const F = state.fleet, T = totalDocks(), byId = {};
    stations().forEach((s, i) => { byId[s.id] = Math.round(state.docks[i] * F / T); });
    setCounts(byId, 'example');
  }

  function pasteCounts() {
    const byId = {}; let n = 0;
    $('pasteArea').value.split(/\n/).forEach(line => {
      const m = line.trim().match(/^(HB\d+)[\s,;:\t]+(\d+)/i);
      if (m) { byId[m[1].toUpperCase()] = +m[2]; n++; }
    });
    if (!n) { $('setupStatus').className = 'status warn'; $('setupStatus').textContent = 'No counts found. Use one line per station, like HB609 3.'; return; }
    setCounts(byId, 'paste');
  }

  /* ---------- upload a new month ---------- */
  function quantile(sorted, q) {
    if (!sorted.length) return 0;
    const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  function processFile(file) {
    const st = stations(), ids = st.map(s => s.id), idx = Object.fromEntries(ids.map((id, i) => [id, i]));
    const P_ = {}, R_ = {}, PS = ids.map(() => Array(6).fill(0)), RS = ids.map(() => Array(6).fill(0));
    const months = {}, unknown = new Set(); let rows = 0, kept = 0;
    const status = $('uploadStatus');
    status.className = 'status'; status.textContent = 'Reading the file…';
    Papa.parse(file, {
      header: true, skipEmptyLines: true,
      chunk: res => {
        res.data.forEach(r => {
          rows++;
          const t = r.started_at; if (!t || t.length < 16) return;
          const day = t.slice(0, 10), h = +t.slice(11, 13), mi = +t.slice(14, 16);
          if (h < 7 || h > 9) return;
          const wd = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10))).getUTCDay();
          if (wd === 0 || wd === 6) return;
          const a = r.start_station_id, b = r.end_station_id;
          const aH = a && a.startsWith('HB'), bH = b && b.startsWith('HB');
          if (!aH && !bH) return;
          kept++; months[day.slice(0, 7)] = (months[day.slice(0, 7)] || 0) + 1;
          const slot = (h - 7) * 2 + (mi >= 30 ? 1 : 0);
          if (aH) { if (a in idx) { (P_[day] = P_[day] || {})[a] = ((P_[day] || {})[a] || 0) + 1; PS[idx[a]][slot]++; } else unknown.add(a); }
          if (bH) { if (b in idx) { (R_[day] = R_[day] || {})[b] = ((R_[day] || {})[b] || 0) + 1; RS[idx[b]][slot]++; } else unknown.add(b); }
        });
      },
      complete: () => {
        let days = Array.from(new Set([...Object.keys(P_), ...Object.keys(R_)])).sort();
        if (days.length < 5) { status.className = 'status warn'; status.textContent = `Only ${days.length} weekday mornings with Hoboken trips found. Is this a Jersey City trip file?`; return; }
        const dropped = days.filter(d => P.usHoliday(d)).map(d => `${d} (${P.usHoliday(d)})`);
        days = days.filter(d => !P.usHoliday(d));
        const month = Object.entries(months).sort((x, y) => y[1] - x[1])[0][0];
        const label = new Date(month + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
        st.forEach((s, i) => {
          const p = days.map(d => (P_[d] || {})[s.id] || 0).sort((x, y) => x - y);
          const r = days.map(d => (R_[d] || {})[s.id] || 0).sort((x, y) => x - y);
          s.d_med = quantile(p, 0.5); s.d_p80 = quantile(p, 0.8); s.r_med = quantile(r, 0.5); s.r_p80 = quantile(r, 0.8);
          const ps = PS[i].reduce((x, y) => x + y, 0), rs = RS[i].reduce((x, y) => x + y, 0);
          s.p_share = ps ? PS[i].map(v => v / ps) : Array(6).fill(1 / 6);
          s.r_share = rs ? RS[i].map(v => v / rs) : Array(6).fill(1 / 6);
        });
        state.data.month = label; state.data.days = days.length;
        state.data.source = `your uploaded file (${label}, ${days.length} weekdays${dropped.length ? `, holidays left out: ${dropped.join(', ')}` : ''})`;
        status.className = 'status ok';
        status.textContent = `Loaded ${fmt(kept)} Hoboken morning trips from ${fmt(rows)} rows. Using ${days.length} weekdays.` +
          (dropped.length ? ` Left out public holidays: ${dropped.join(', ')}.` : '') +
          (unknown.size ? ` New stations not in the planner yet: ${Array.from(unknown).join(', ')}.` : '');
        $('dataReset').hidden = false;
        update(true);
      },
      error: err => { status.className = 'status warn'; status.textContent = `Couldn't read the file: ${err.message}`; }
    });
  }

  /* ---------- wiring ---------- */
  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    document.querySelectorAll('.panel').forEach(p => { p.hidden = p.id !== 'panel-' + tab; });
    renderMap();
    setTimeout(() => map.invalidateSize(), 50);
  }

  function readInputs() {
    state.level = document.querySelector('input[name="level"]:checked').value;
    state.mult = +$('mult').value / 100;
    $('multOut').textContent = $('mult').value + '%';
    state.fleet = Math.max(1, Math.round(+$('fleet').value || state.fleetDefault));
    state.minMove = Math.max(0, +$('minMove').value || 0);
    state.cost = Math.max(0, +$('cost').value || 0);
    state.road = Math.min(2, Math.max(1, +$('road').value || 1.3));
    state.peakMode = document.querySelector('input[name="peakMode"]:checked').value;
    state.rollSrc = document.querySelector('input[name="rollSrc"]:checked').value;
    state.slot = +$('slot').value;
    state.useLiveFleet = $('liveFleet').checked;
  }

  function applyPreset(name) {
    const set = (lvl, mult, fleet) => {
      document.querySelector(`input[name="level"][value="${lvl}"]`).checked = true;
      $('mult').value = mult; $('fleet').value = fleet;
    };
    if (name === 'typical') set('median', 100, state.fleetDefault);
    if (name === 'busy') set('p80', 100, state.fleetDefault);
    if (name === 'rainy') set('median', 70, state.fleetDefault);
    if (name === 'fleet') set('median', 100, Math.round(state.fleetDefault * 0.9));
    readInputs(); update(true);
    $('scenName').value = { typical: 'Typical day', busy: 'Busy day', rainy: 'Rainy day (70%)', fleet: '10% fewer bikes' }[name];
  }

  function saveScenario() {
    const r = state.res;
    state.scenarios.push({
      name: $('scenName').value.trim() || `Scenario ${state.scenarios.length + 1}`,
      level: state.level, mult: state.mult, fleet: r.F, served: r.setup.served, wanted: r.setup.wanted, even: r.even,
      lost: r.setup.lostP + r.setup.lostR, moved: r.peakTypical.moved, km: r.peakTypical.bikeKm,
      cost: r.peakTypical.bikeKm * state.cost
    });
    saveScenarios(); $('scenName').value = ''; renderScenarios();
  }

  function init() {
    state.docks = stations().map(s => s.docks);
    state.fleetDefault = Math.round(0.5 * totalDocks());
    $('fleet').value = state.fleetDefault;
    $('fleetHint').textContent = `Default: half of Hoboken's ${totalDocks()} docks (${state.fleetDefault} bikes).`;
    initMap();

    document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
    document.querySelectorAll('.settings input, input[name="peakMode"], input[name="rollSrc"], #slot, #liveFleet')
      .forEach(el => el.addEventListener('input', () => { readInputs(); update(false); }));
    $('fleetReset').addEventListener('click', () => { $('fleet').value = state.fleetDefault; readInputs(); update(true); });
    $('liveBtn').addEventListener('click', loadLive);
    $('exampleBtn').addEventListener('click', exampleCounts);
    $('pasteBtn').addEventListener('click', () => {
      const box = $('pasteBox'); box.hidden = !box.hidden; $('pasteBtn').setAttribute('aria-expanded', String(!box.hidden));
      if (!box.hidden && !$('pasteArea').value) $('pasteArea').value = stations().map((s, i) => `${s.id} ${state.counts && state.counts[i] != null ? state.counts[i] : ''}`).join('\n');
    });
    $('pasteApply').addEventListener('click', pasteCounts);
    $('investTable').addEventListener('change', e => {
      const i = e.target.dataset.dock; if (i == null) return;
      state.docks[+i] = Math.max(0, Math.round(+e.target.value || 0)); update(true);
    });
    $('docksReset').addEventListener('click', () => { state.docks = stations().map(s => s.docks); update(true); });
    document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => applyPreset(b.dataset.preset)));
    $('saveScen').addEventListener('click', saveScenario);
    $('scenTable').addEventListener('click', e => { const k = e.target.dataset.del; if (k != null) { state.scenarios.splice(+k, 1); saveScenarios(); renderScenarios(); } });
    $('fileIn').addEventListener('change', e => { if (e.target.files[0]) processFile(e.target.files[0]); });
    $('dataReset').addEventListener('click', () => { state.data = JSON.parse(JSON.stringify(ORIGINAL)); $('dataReset').hidden = true; $('uploadStatus').textContent = ''; update(true); });
    const csvRows = m => [['from_id', 'from_station', 'to_id', 'to_station', 'bikes', 'km', 'bike_km']].concat(m.moves.map(mv => {
      const a = stations()[mv.from], b = stations()[mv.to];
      return [a.id, a.name, b.id, b.name, mv.bikes.toFixed(1), mv.km.toFixed(2), (mv.bikes * mv.km).toFixed(2)];
    }));
    $('setupCsv').addEventListener('click', () => state.res.setupMoves && downloadCsv('setup-moves.csv', csvRows(state.res.setupMoves)));
    $('peakCsv').addEventListener('click', () => state.res.peak && downloadCsv('peak-moves.csv', csvRows(state.res.peak)));
    document.addEventListener('click', e => { const tr = e.target.closest && e.target.closest('tr[data-i]'); if (tr && !e.target.matches('input, button')) selectStation(+tr.dataset.i); });
    document.querySelector('.settings-toggle').addEventListener('click', e => {
      const s = document.querySelector('.settings'); s.classList.toggle('open'); e.target.setAttribute('aria-expanded', String(s.classList.contains('open')));
    });

    readInputs();
    update(true);
  }

  init();
})();
