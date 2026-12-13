/* Hoboken Morning Planner: optimisation models (LP + transportation).
   Pure functions; needs the global `solver` (javascript-lp-solver). */
(function (root) {
  'use strict';

  const ROAD_FACTOR_DEFAULT = 1.3;
  const EPS_X = 1e-5; // tiny cost per placed bike: don't park bikes nobody needs

  function km(a, b, factor) {
    const R = 6371, rad = Math.PI / 180;
    const c = Math.sin(a.lat * rad) * Math.sin(b.lat * rad) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
    return factor * R * Math.acos(Math.min(1, Math.max(-1, c)));
  }

  /* Demand per station for a scenario: level 'median' | 'p80', mult (1 = 100%). */
  function demandFor(stations, level, mult) {
    return stations.map(s => ({
      d: (level === 'p80' ? s.d_p80 : s.d_med) * mult,
      r: (level === 'p80' ? s.r_p80 : s.r_med) * mult
    }));
  }

  /* Model 1: bikes at 7 am.
     max sum(s_i + t_i)
     s_i <= d_i, t_i <= r_i, s_i <= x_i, x_i - s_i + t_i <= c_i, sum x_i <= F */
  function solveSetup(stations, dem, docks, fleet) {
    const constraints = { fleet: { max: fleet } };
    const variables = {};
    stations.forEach((s, i) => {
      constraints['pk' + i] = { max: dem[i].d };
      constraints['rt' + i] = { max: dem[i].r };
      constraints['bx' + i] = { max: 0 };
      constraints['dk' + i] = { max: docks[i] };
      variables['x' + i] = { trips: -EPS_X, fleet: 1, ['bx' + i]: -1, ['dk' + i]: 1 };
      variables['s' + i] = { trips: 1, ['pk' + i]: 1, ['bx' + i]: 1, ['dk' + i]: -1 };
      variables['t' + i] = { trips: 1, ['rt' + i]: 1, ['dk' + i]: 1 };
    });
    const res = root.solver.Solve({ optimize: 'trips', opType: 'max', constraints, variables });
    if (!res.feasible) return null;
    const rows = stations.map((s, i) => {
      const x = res['x' + i] || 0, sv = res['s' + i] || 0, t = res['t' + i] || 0;
      return { x, s: sv, t, end: x - sv + t, lostP: dem[i].d - sv, lostR: dem[i].r - t };
    });
    const served = rows.reduce((a, r) => a + r.s + r.t, 0);
    const wanted = dem.reduce((a, d) => a + d.d + d.r, 0);
    const placed = rows.reduce((a, r) => a + r.x, 0);
    return { rows, served, wanted, placed, spare: fleet - placed,
      lostP: rows.reduce((a, r) => a + r.lostP, 0), lostR: rows.reduce((a, r) => a + r.lostR, 0) };
  }

  /* Baseline: every station filled to the same share of its docks. */
  function evenFill(stations, dem, docks, fleet) {
    const total = docks.reduce((a, b) => a + b, 0);
    let served = 0;
    stations.forEach((s, i) => {
      const x = docks[i] * fleet / total;
      const sv = Math.min(dem[i].d, x);
      const t = Math.min(dem[i].r, docks[i] - x + sv);
      served += sv + t;
    });
    return served;
  }

  /* Value of one more bike / one more dock at each station (re-solve with +1). */
  function marginalValues(stations, dem, docks, fleet, base) {
    const z0 = base.served;
    const plusBike = solveSetup(stations, dem, docks, fleet + 1).served - z0;
    const perDock = stations.map((s, i) => {
      const d2 = docks.slice(); d2[i] += 1;
      return solveSetup(stations, dem, d2, fleet).served - z0;
    });
    return { plusBike, perDock };
  }

  /* Model 2: transportation. supply/demand: arrays of {i, qty}.
     min sum km_ij * y_ij; each source ships its supply, each destination gets its demand.
     Unbalanced: a dummy column (extra supply stays put) or dummy row (shortage not covered). */
  function solveMoves(stations, supply, demand, factor) {
    const S = supply.filter(a => a.qty > 1e-9), D = demand.filter(a => a.qty > 1e-9);
    const totS = S.reduce((a, b) => a + b.qty, 0), totD = D.reduce((a, b) => a + b.qty, 0);
    const constraints = {}, variables = {};
    const srcs = S.map(a => ({ ...a })), dsts = D.map(a => ({ ...a }));
    if (totS > totD + 1e-9) dsts.push({ i: -1, qty: totS - totD });
    if (totD > totS + 1e-9) srcs.push({ i: -1, qty: totD - totS });
    srcs.forEach((a, p) => { constraints['S' + p] = { equal: a.qty }; });
    dsts.forEach((b, q) => { constraints['D' + q] = { equal: b.qty }; });
    srcs.forEach((a, p) => dsts.forEach((b, q) => {
      const cost = (a.i < 0 || b.i < 0) ? 0 : km(stations[a.i], stations[b.i], factor);
      variables[`y_${p}_${q}`] = { km: cost, ['S' + p]: 1, ['D' + q]: 1 };
    }));
    if (!srcs.length || !dsts.length) return { moves: [], bikeKm: 0, moved: 0, keep: 0, uncovered: 0, nvars: 0 };
    const res = root.solver.Solve({ optimize: 'km', opType: 'min', constraints, variables });
    const moves = []; let keep = 0, uncovered = 0, bikeKm = 0, moved = 0;
    srcs.forEach((a, p) => dsts.forEach((b, q) => {
      const y = res[`y_${p}_${q}`] || 0;
      if (y < 1e-6) return;
      if (b.i < 0) { keep += y; return; }
      if (a.i < 0) { uncovered += y; return; }
      const d = km(stations[a.i], stations[b.i], factor);
      moves.push({ from: a.i, to: b.i, bikes: y, km: d });
      bikeKm += y * d; moved += y;
    }));
    moves.sort((m, n) => n.bikes - m.bikes);
    return { moves, bikeKm, moved, keep, uncovered, nvars: srcs.length * dsts.length };
  }

  /* Peak plan from a typical morning (same as the Excel): supply = r - d, demand = d - r. */
  function typicalPeakInputs(dem, minMove) {
    const supply = [], demand = [];
    dem.forEach((x, i) => {
      const net = x.r - x.d;
      if (net >= minMove) supply.push({ i, qty: net });
      else if (-net >= minMove) demand.push({ i, qty: -net });
    });
    return { supply, demand };
  }

  /* 5 am setup moves: from today's counts to the 7 am targets. */
  function setupMoveInputs(counts, targets, minMove) {
    const supply = [], demand = [];
    targets.forEach((x, i) => {
      if (counts[i] == null) return;
      const diff = counts[i] - x;
      if (diff >= minMove) supply.push({ i, qty: diff });
      else if (-diff >= minMove) demand.push({ i, qty: -diff });
    });
    return { supply, demand };
  }

  /* Rolling peak re-plan at slot k (0 = 7:00, 1 = 7:30, ... 5 = 9:30).
     Projected end-of-peak bikes = now + expected returns left - expected pickups left. */
  function rollingInputs(stations, dem, docks, counts, slot, minMove) {
    const supply = [], demand = [], proj = [];
    stations.forEach((s, i) => {
      const pLeft = dem[i].d * s.p_share.slice(slot).reduce((a, b) => a + b, 0);
      const rLeft = dem[i].r * s.r_share.slice(slot).reduce((a, b) => a + b, 0);
      const p = (counts[i] || 0) + rLeft - pLeft;
      proj.push(p);
      if (p - docks[i] >= minMove) supply.push({ i, qty: p - docks[i] });
      else if (-p >= minMove) demand.push({ i, qty: -p });
    });
    return { supply, demand, proj };
  }

  /* Rolling re-plan as an LP (transportation with station limits).
     Overflowing stations must send their overflow; emptying stations must receive their shortage;
     any station with free docks can take extra bikes, any station with bikes can give some.
     A depot absorbs what the stations can't, at a high cost per bike. */
  const DEPOT_KM = 25;
  function solveRebalance(stations, proj, counts, docks, minMove, factor) {
    const n = stations.length;
    const over = proj.map((p, i) => { const v = p - docks[i]; return v >= minMove ? v : 0; });
    const need = proj.map(p => (-p >= minMove ? -p : 0));
    const give = proj.map((p, i) => Math.max(0, Math.min(counts[i] || 0, p)));
    const room = proj.map((p, i) => Math.max(0, docks[i] - p));
    const srcs = [], dsts = [];
    for (let i = 0; i < n; i++) if (over[i] > 0 || (give[i] > 0 && need.some(v => v > 0))) srcs.push(i);
    for (let j = 0; j < n; j++) if (need[j] > 0 || (room[j] > 0 && over.some(v => v > 0))) dsts.push(j);
    const constraints = {}, variables = {};
    srcs.forEach(i => { constraints['o' + i] = { min: over[i], max: Math.max(over[i], give[i]) }; });
    dsts.forEach(j => { constraints['n' + j] = { min: need[j], max: Math.max(need[j], room[j]) }; });
    srcs.forEach(i => dsts.forEach(j => {
      if (i === j) return;
      variables[`y_${i}_${j}`] = { km: km(stations[i], stations[j], factor), ['o' + i]: 1, ['n' + j]: 1 };
    }));
    srcs.forEach(i => { if (over[i] > 0) variables['out_' + i] = { km: DEPOT_KM, ['o' + i]: 1 }; });
    dsts.forEach(j => { if (need[j] > 0) variables['in_' + j] = { km: DEPOT_KM, ['n' + j]: 1 }; });
    const proj2 = proj.slice();
    if (!Object.keys(variables).length) return { moves: [], bikeKm: 0, moved: 0, keep: 0, uncovered: 0, toDepot: 0, proj, after: proj2 };
    const res = root.solver.Solve({ optimize: 'km', opType: 'min', constraints, variables });
    const moves = []; let bikeKm = 0, moved = 0, toDepot = 0, uncovered = 0;
    Object.keys(variables).forEach(k => {
      const y = res[k] || 0; if (y < 1e-6) return;
      if (k.startsWith('out_')) { toDepot += y; proj2[+k.slice(4)] -= y; return; }
      if (k.startsWith('in_')) { uncovered += y; proj2[+k.slice(3)] += y; return; }
      const [, i, j] = k.split('_').map(Number);
      const d = km(stations[i], stations[j], factor);
      moves.push({ from: i, to: j, bikes: y, km: d }); bikeKm += y * d; moved += y;
      proj2[i] -= y; proj2[j] += y;
    });
    moves.sort((m, q) => q.bikes - m.bikes);
    return { moves, bikeKm, moved, keep: 0, uncovered, toDepot, proj, after: proj2,
      overflow: over.reduce((a, b) => a + b, 0), shortage: need.reduce((a, b) => a + b, 0) };
  }

  /* Simulated counts at slot k on a typical morning, starting from the 7 am targets. */
  function simulatedCounts(stations, dem, docks, targets, slot) {
    return stations.map((s, i) => {
      const pDone = dem[i].d * s.p_share.slice(0, slot).reduce((a, b) => a + b, 0);
      const rDone = dem[i].r * s.r_share.slice(0, slot).reduce((a, b) => a + b, 0);
      return Math.max(0, Math.min(docks[i], Math.round(targets[i] - pDone + rDone)));
    });
  }

  /* US federal holidays on weekdays (observed dates), for cleaning uploaded months. 'YYYY-MM-DD' -> name or null */
  function usHoliday(day) {
    const y = +day.slice(0, 4), m = +day.slice(5, 7), d = +day.slice(8, 10);
    const dow = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
    const nth = (mm, wd, k) => { const f = dow(y, mm, 1); return 1 + ((wd - f + 7) % 7) + 7 * (k - 1); };
    const last = (mm, wd) => { const days = new Date(Date.UTC(y, mm, 0)).getUTCDate(); const l = dow(y, mm, days); return days - ((l - wd + 7) % 7); };
    const observed = (mm, dd) => { const w = dow(y, mm, dd); return w === 6 ? [mm, dd - 1] : (w === 0 ? [mm, dd + 1] : [mm, dd]); };
    const fixed = [[1, 1, "New Year's Day"], [6, 19, 'Juneteenth'], [7, 4, 'Independence Day'], [11, 11, 'Veterans Day'], [12, 25, 'Christmas Day']];
    for (const [mm, dd, name] of fixed) { const [om, od] = observed(mm, dd); if (om === m && od === d) return name; }
    const rules = [[1, nth(1, 1, 3), 'Martin Luther King Jr. Day'], [2, nth(2, 1, 3), "Presidents' Day"], [5, last(5, 1), 'Memorial Day'],
      [9, nth(9, 1, 1), 'Labor Day'], [10, nth(10, 1, 2), 'Columbus Day'], [11, nth(11, 4, 4), 'Thanksgiving'], [11, nth(11, 4, 4) + 1, 'Day after Thanksgiving']];
    for (const [mm, dd, name] of rules) if (mm === m && dd === d) return name;
    return null;
  }

  root.Planner = { km, demandFor, solveSetup, evenFill, marginalValues, solveMoves,
    typicalPeakInputs, setupMoveInputs, rollingInputs, solveRebalance, simulatedCounts, usHoliday, ROAD_FACTOR_DEFAULT };
})(typeof window !== 'undefined' ? window : globalThis);
