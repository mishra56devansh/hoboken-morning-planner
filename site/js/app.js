/* Hoboken Morning Planner: interface. */
(function () {
  'use strict';
  const M = window.Model, DATA = window.STUDY;
  const $ = id => document.getElementById(id);
  const DEF = { case: 0, fleet: 287, price: 0.30, beta: 1, cost: 2, road: 1.3, src: 'excel' };
  const st = { ...DEF, tab: 'plan' };
  const usd = (v, d = 0) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const n0 = v => Math.round(v).toLocaleString('en-US');
  const C = { teal: '#1b7f79', coral: '#c8553d', gray: '#a9b0b4', ink: '#3d4448' };

  // ---------- map ----------
  const map = L.map('map', { zoomControl: true, scrollWheelZoom: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  const bounds = L.latLngBounds(DATA.stations.map(s => [s.lat, s.lng]));
  map.fitBounds(bounds.pad(0.08));
  const layer = L.layerGroup().addTo(map);

  let lp = null, tr = null, curve = null;

  function solve() {
    const rows = M.inputs(DATA.stations, { case: st.case, price: st.price });
    lp = M.solveLP(rows, st.fleet, st.beta);
    lp.shadow = M.shadowFleet(rows, st.fleet, st.beta, lp.z);
    tr = M.solveTransport(lp.rows, st.road, st.src === 'excel' ? DATA.meta.excelSources : null);
    const maxF = 520;
    curve = M.fleetCurve(rows, st.beta, 150, maxF, 5);
    render();
  }

  // ---------- panels ----------
  function renderPlan() {
    $('kRev').textContent = usd(lp.revenue, 2);
    $('kServed').textContent = `${n0(lp.served)} of ${n0(lp.demand)}`;
    $('kRet').textContent = `${n0(lp.returns)} of ${n0(lp.returnDemand)}`;
    $('kShadow').textContent = usd(lp.shadow, 2);
    $('kZ').textContent = usd(lp.z, 2);
    drawCurve();
    const unused = st.fleet - lp.placed;
    $('curveNote').textContent = unused > 0.5
      ? `${n0(unused)} bikes have nowhere useful to go: every station with demand is full or served.`
      : `All ${n0(st.fleet)} bikes are placed. Each extra bike now earns ${usd(lp.shadow, 2)}, the α of the last station filled.`;
  }

  function drawCurve() {
    const svg = $('curve'), W = 320, H = 150, pl = 40, pr = 10, pt = 10, pb = 24;
    const xs = curve.map(p => p.f), ys = curve.map(p => p.rev);
    const x0 = xs[0], x1 = xs[xs.length - 1], y1 = Math.ceil(Math.max(...ys) / 200) * 200;
    const X = f => pl + (f - x0) / (x1 - x0) * (W - pl - pr), Y = v => H - pb - v / y1 * (H - pt - pb);
    let s = `<line class="axis" x1="${pl}" y1="${H - pb}" x2="${W - pr}" y2="${H - pb}"/>`;
    for (let v = 0; v <= y1; v += y1 / 4) s += `<line class="axis" x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" opacity=".6"/><text class="tick" x="${pl - 5}" y="${Y(v) + 3}" text-anchor="end">$${v}</text>`;
    for (let f = 150; f <= x1; f += 50) s += `<text class="tick" x="${X(f)}" y="${H - 8}" text-anchor="middle">${f}</text>`;
    s += `<path class="line" d="${curve.map((p, i) => (i ? 'L' : 'M') + X(p.f).toFixed(1) + ' ' + Y(p.rev).toFixed(1)).join(' ')}"/>`;
    const fx = Math.min(Math.max(st.fleet, x0), x1);
    s += `<line class="now" x1="${X(fx)}" x2="${X(fx)}" y1="${pt}" y2="${H - pb}"/><circle class="dot" cx="${X(fx)}" cy="${Y(lp.revenue)}" r="4"/>`;
    s += `<text class="tick" x="${W - pr}" y="${H - pb - 4}" text-anchor="end">fleet (bikes)</text>`;
    svg.innerHTML = s;
  }

  function renderMove() {
    $('kMoved').textContent = n0(tr.moved);
    $('kKm').textContent = tr.bikeKm.toFixed(2);
    $('kCost').textContent = usd(tr.bikeKm * st.cost, 2);
    const before = tr.rows.reduce((a, r) => a + r.servedBefore, 0), after = tr.rows.reduce((a, r) => a + r.servedAfter, 0);
    const p2 = tr.rows.reduce((a, r) => a + r.p2, 0);
    $('kBefore').textContent = `${n0(before)} of ${n0(p2)}`;
    $('kAfter').textContent = `${n0(after)} of ${n0(p2)}`;
    const srcTxt = st.src === 'excel' ? `${tr.sources.length} source stations (the Excel list)` : `${tr.sources.length} source stations (every station with spare bikes)`;
    let note = `${srcTxt} offer ${n0(tr.supply)} spare bikes; ${tr.dests.length} stations are short by ${n0(tr.demand)}. `;
    note += tr.supply >= tr.demand ? `${n0(tr.supply - tr.demand)} extra spare bikes stay put (dummy destination).`
                                    : `${n0(tr.unmet)} pickups stay short (dummy source): not enough spare bikes.`;
    $('moveNote').textContent = note;
    $('moves').innerHTML = [...tr.moves].sort((a, b) => b.q - a.q).map(m => `<tr><td>${m.from}</td><td>${m.to}</td><td class="n">${m.q}</td><td class="n">${m.km.toFixed(2)}</td></tr>`).join('');
  }

  function renderTable() {
    const byId = new Map(tr.rows.map(r => [r.id, r]));
    const cell = v => `<td class="n ${v > 0 ? '' : 'zero'}">${n0(v)}</td>`;
    $('stRows').innerHTML = lp.rows.map(r0 => {
      const r = byId.get(r0.id);
      return `<tr><td class="name">${r.id}<small>${r.name}</small></td><td>${r.area}</td><td class="n">${r.c}</td><td class="n">${r.d}</td><td class="n">${r.r}</td><td class="n">${r.alpha.toFixed(2)}</td>`
        + `<td class="n hl">${n0(r.x)}</td><td class="n">${n0(r.s)}</td><td class="n">${n0(r.t)}</td><td class="n">${n0(r.stock)}</td><td class="n">${r.p2}</td>`
        + `<td class="n ${r.spare > 0 ? 'pos' : 'zero'}">${n0(r.spare)}</td><td class="n ${r.short > 0 ? 'neg' : 'zero'}">${n0(r.short)}</td>`
        + cell(r.out) + cell(r.in) + `<td class="n">${n0(r.after)}</td></tr>`;
    }).join('');
    const sum = f => tr.rows.reduce((a, r) => a + f(r), 0);
    $('stFoot').innerHTML = `<tr><td>Total</td><td></td><td class="n">${sum(r => r.c)}</td><td class="n">${sum(r => r.d)}</td><td class="n">${sum(r => r.r)}</td><td></td>`
      + `<td class="n hl">${n0(sum(r => r.x))}</td><td class="n">${n0(sum(r => r.s))}</td><td class="n">${n0(sum(r => r.t))}</td><td class="n">${n0(sum(r => r.stock))}</td><td class="n">${sum(r => r.p2)}</td>`
      + `<td class="n">${n0(sum(r => r.spare))}</td><td class="n">${n0(sum(r => r.short))}</td><td class="n">${n0(sum(r => r.out))}</td><td class="n">${n0(sum(r => r.in))}</td><td class="n">${n0(sum(r => r.after))}</td></tr>`;
  }

  // ---------- map layers ----------
  function pin(lat, lng, size, color, label, cls, tip) {
    const icon = L.divIcon({ className: '', iconSize: [size, size],
      html: `<div class="pin ${cls || ''}" style="width:${size}px;height:${size}px;background:${color}">${label}</div>` });
    return L.marker([lat, lng], { icon, keyboard: false }).bindTooltip(tip, { direction: 'top', offset: [0, -size / 2] });
  }
  function tipHtml(r, lines) { return `<div class="tip"><b>${r.id} | ${r.name}</b>${lines.map(l => `<span>${l}</span>`).join('<br>')}</div>`; }

  function drawPlanMap() {
    layer.clearLayers();
    lp.rows.forEach(r => {
      const share = r.c ? r.x / r.c : 0, size = 22 + Math.sqrt(r.c) * 2.2;
      const color = r.x > 0 ? `rgba(27,127,121,${0.35 + 0.65 * share})` : '#fff';
      pin(r.lat, r.lng, size, color, n0(r.x), r.x > 0 ? '' : 'zero', tipHtml(r, [
        `${r.c} docks | α $${r.alpha.toFixed(2)}`, `7–9 am: ${r.d} pickups, ${r.r} returns`,
        `Placed ${n0(r.x)} | served ${n0(r.s)} pickups, ${n0(r.t)} returns`, `Stock at 9 am: ${n0(r.stock)}`])).addTo(layer);
    });
    $('legend').innerHTML = `<div><i style="background:${C.teal}"></i>number = bikes placed at 7 am</div><div><i style="background:#fff;border:2px solid ${C.gray}"></i>no bikes placed</div><div>darker = more of its docks filled</div>`;
  }

  function drawMoveMap() {
    layer.clearLayers();
    const pos = new Map(tr.rows.map(r => [r.id, [r.lat, r.lng]]));
    const maxQ = Math.max(1, ...tr.moves.map(m => m.q));
    tr.moves.forEach(m => {
      const a = pos.get(m.from), b = pos.get(m.to);
      L.polyline([a, b], { color: C.ink, weight: 1.5 + 4 * m.q / maxQ, opacity: 0.7 })
        .bindTooltip(`${m.from} → ${m.to}: ${m.q} bikes, ${m.km.toFixed(2)} km`, { sticky: true }).addTo(layer);
      const t = 0.78, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const ang = Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI;
      L.marker(p, { interactive: false, keyboard: false, icon: L.divIcon({ className: '', iconSize: [12, 11],
        html: `<div class="arrowhead" style="transform:rotate(${ang}deg)"></div>` }) }).addTo(layer);
    });
    tr.rows.forEach(r => {
      const isSrc = tr.sources.includes(r.id) && r.spare > 0, isDst = r.short > 0;
      const color = isSrc ? C.teal : isDst ? C.coral : C.gray;
      const label = isSrc ? n0(r.spare) : isDst ? n0(r.short) : '';
      pin(r.lat, r.lng, 26, color, label, '', tipHtml(r, [
        `Stock at 9 am ${n0(r.stock)} | 9–11 pickups ${r.p2}`,
        r.spare > 0 ? `Spare ${n0(r.spare)} | sends ${n0(r.out)}` : `Short ${n0(r.short)} | receives ${n0(r.in)}`,
        `After the move: ${n0(r.after)} bikes`])).addTo(layer);
    });
    $('legend').innerHTML = `<div><i style="background:${C.teal}"></i>spare bikes (source)</div><div><i style="background:${C.coral}"></i>short of bikes (destination)</div><div><i style="background:${C.gray}"></i>balanced or not a source</div><div>line width = bikes moved</div>`;
  }

  function render() {
    renderPlan(); renderMove(); renderTable();
    if (st.tab === 'move') drawMoveMap(); else drawPlanMap();
  }

  // ---------- inputs ----------
  let timer = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(solve, 120); };
  const num = (id, key, lo, hi) => $(id).addEventListener('input', e => {
    const v = parseFloat(e.target.value); if (!isFinite(v)) return;
    st[key] = Math.min(hi, Math.max(lo, v)); later();
  });
  $('fleet').addEventListener('input', e => { st.fleet = +e.target.value; $('fleetNum').value = st.fleet; later(); });
  $('fleetNum').addEventListener('input', e => {
    const v = Math.round(+e.target.value); if (!isFinite(v) || v < 150 || v > 520) return;
    st.fleet = v; $('fleet').value = v; later();
  });
  num('price', 'price', 0.05, 5); num('beta', 'beta', 0, 20); num('cost', 'cost', 0, 100); num('road', 'road', 1, 3);
  function seg(id, attr, key, parse) {
    $(id).addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      [...$(id).children].forEach(x => x.classList.toggle('on', x === b));
      st[key] = parse(b.dataset[attr]); later();
    });
  }
  seg('caseSeg', 'case', 'case', Number); seg('srcSeg', 'src', 'src', String);
  $('reset').addEventListener('click', () => {
    Object.assign(st, DEF);
    $('fleet').value = $('fleetNum').value = DEF.fleet; $('price').value = DEF.price.toFixed(2); $('beta').value = DEF.beta;
    $('cost').value = DEF.cost; $('road').value = DEF.road;
    [['caseSeg', 'case', '0'], ['srcSeg', 'src', 'excel']].forEach(([id, a, v]) => [...$(id).children].forEach(x => x.classList.toggle('on', x.dataset[a] === v)));
    solve();
  });

  function setTab(t) {
    st.tab = t;
    document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    document.body.className = 't-' + t;
    const table = t === 'table';
    $('tableView').hidden = !table; $('legend').hidden = table;
    if (!table) { map.invalidateSize(); if (lp) (t === 'move' ? drawMoveMap : drawPlanMap)(); }
  }
  document.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); });

  setTab('plan');
  solve();
})();
