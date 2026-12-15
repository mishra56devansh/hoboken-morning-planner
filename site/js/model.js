/* Hoboken bike rebalancing: the two models from the course workbook.
   Pure functions; needs the global `solver` (javascript-lp-solver). */
(function (root) {
  'use strict';
  const S = () => root.solver;
  const EPS = 1e-4; // tiny cost on x so idle bikes are never placed (keeps the solution unique)

  /* Demand inputs for one case (0 = median, 1 = P80). */
  function inputs(stations, p) {
    return stations.map(s => ({
      id: s.id, name: s.name, area: s.area, lat: s.lat, lng: s.lng, c: s.docks,
      d: s.d[p.case], r: s.r[p.case], p2: s.p2[p.case],
      alpha: Math.round(s.mins * p.price * 1e6) / 1e6
    }));
  }

  /* LP: max sum(alpha*s) + beta*sum(t)
     s<=x, s<=d, t<=r, x-s+t<=c, x<=c, sum x<=F */
  function solveLP(rows, fleet, beta) {
    const constraints = { fleet: { max: fleet } }, variables = {};
    rows.forEach((r, i) => {
      constraints['sx' + i] = { max: 0 };
      constraints['sd' + i] = { max: r.d };
      constraints['tr' + i] = { max: r.r };
      constraints['dk' + i] = { max: r.c };
      constraints['xc' + i] = { max: r.c };
      variables['x' + i] = { z: -EPS, fleet: 1, ['sx' + i]: -1, ['dk' + i]: 1, ['xc' + i]: 1 };
      variables['s' + i] = { z: r.alpha, ['sx' + i]: 1, ['sd' + i]: 1, ['dk' + i]: -1 };
      variables['t' + i] = { z: beta, ['tr' + i]: 1, ['dk' + i]: 1 };
    });
    const res = S().Solve({ optimize: 'z', opType: 'max', constraints, variables });
    const v = k => Math.round((res[k] || 0) * 1000) / 1000;
    const out = rows.map((r, i) => {
      const x = v('x' + i), s = v('s' + i), t = v('t' + i);
      return { ...r, x, s, t, stock: x - s + t, lostP: r.d - s, lostR: r.r - t, rev: r.alpha * s };
    });
    const sum = f => out.reduce((a, r) => a + f(r), 0);
    const revenue = sum(r => r.rev), returns = sum(r => r.t);
    return { feasible: !!res.feasible, rows: out, revenue, returns, z: revenue + beta * returns,
             served: sum(r => r.s), demand: sum(r => r.d), placed: sum(r => r.x), returnDemand: sum(r => r.r) };
  }

  /* Value of one more bike = Z(F+1) - Z(F). */
  function shadowFleet(rows, fleet, beta, z0) {
    const z1 = solveLP(rows, fleet + 1, beta).z;
    return Math.round((z1 - z0 + EPS) * 100) / 100;
  }

  /* Revenue for each fleet size (diminishing returns). */
  function fleetCurve(rows, beta, from, to, step) {
    const pts = [];
    for (let f = from; f <= to; f += step) pts.push({ f, rev: solveLP(rows, f, beta).revenue });
    return pts;
  }

  /* Road km between two stations: spherical law of cosines x road factor (same as Excel). */
  function km(a, b, road) {
    const rad = x => x * Math.PI / 180;
    const c = Math.cos(rad(90 - a.lat)) * Math.cos(rad(90 - b.lat)) +
              Math.sin(rad(90 - a.lat)) * Math.sin(rad(90 - b.lat)) * Math.cos(rad(a.lng - b.lng));
    return Math.round(6371 * Math.acos(Math.min(1, c)) * road * 100) / 100;
  }

  /* Transportation: spare stations -> short stations, min bike-km.
     sourceIds: null = every station with spare, else a fixed list (the Excel's 9). */
  function solveTransport(lpRows, road, sourceIds) {
    const st = lpRows.map(r => ({ ...r, spare: Math.max(0, r.stock - r.p2), short: Math.max(0, r.p2 - r.stock) }));
    const src = st.filter(r => r.spare > 0 && (!sourceIds || sourceIds.includes(r.id)));
    const dst = st.filter(r => r.short > 0);
    const supply = src.reduce((a, r) => a + r.spare, 0), demand = dst.reduce((a, r) => a + r.short, 0);
    const moves = [];
    if (src.length && dst.length) {
      const extra = supply >= demand; // true: dummy destination keeps the extra spare; false: dummy source = unmet
      const constraints = {}, variables = {};
      src.forEach((a, i) => { constraints['S' + i] = extra ? { max: a.spare } : { equal: a.spare }; });
      dst.forEach((b, j) => { constraints['D' + j] = extra ? { equal: b.short } : { max: b.short }; });
      src.forEach((a, i) => dst.forEach((b, j) => {
        variables[`y_${i}_${j}`] = { km: km(a, b, road), ['S' + i]: 1, ['D' + j]: 1 };
      }));
      const res = S().Solve({ optimize: 'km', opType: 'min', constraints, variables });
      src.forEach((a, i) => dst.forEach((b, j) => {
        const q = Math.round(res[`y_${i}_${j}`] || 0);
        if (q > 0) moves.push({ from: a.id, to: b.id, q, km: km(a, b, road) });
      }));
    }
    const out = new Map(st.map(r => [r.id, { ...r, out: 0, in: 0 }]));
    moves.forEach(m => { out.get(m.from).out += m.q; out.get(m.to).in += m.q; });
    const rows = [...out.values()].map(r => ({ ...r, after: r.stock - r.out + r.in,
      servedBefore: Math.min(r.p2, r.stock), servedAfter: Math.min(r.p2, r.stock - r.out + r.in) }));
    const moved = moves.reduce((a, m) => a + m.q, 0);
    const bikeKm = Math.round(moves.reduce((a, m) => a + m.q * m.km, 0) * 100) / 100;
    return { rows, moves, moved, bikeKm, supply, demand, sources: src.map(r => r.id), dests: dst.map(r => r.id),
             spareAll: st.reduce((a, r) => a + r.spare, 0), unmet: Math.max(0, demand - moved) };
  }

  root.Model = { inputs, solveLP, shadowFleet, fleetCurve, km, solveTransport };
})(typeof window !== 'undefined' ? window : globalThis);
