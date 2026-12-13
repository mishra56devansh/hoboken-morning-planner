// Relay for Citi Bike's public live feed (GBFS), limited to Hoboken stations (IDs starting "HB").
// The browser calls /api/hoboken-status; this function fetches the two public GBFS files,
// joins them, and returns a small JSON. Runs on Netlify Functions (Node 18+).

const INFO = 'https://gbfs.citibikenyc.com/gbfs/en/station_information.json';
const STATUS = 'https://gbfs.citibikenyc.com/gbfs/en/station_status.json';

export default async () => {
  try {
    const [infoRes, statusRes] = await Promise.all([fetch(INFO), fetch(STATUS)]);
    if (!infoRes.ok || !statusRes.ok) throw new Error(`Feed answered ${infoRes.status}/${statusRes.status}`);
    const info = await infoRes.json();
    const status = await statusRes.json();
    const shortById = {};
    for (const s of info.data.stations) {
      if (s.short_name && s.short_name.startsWith('HB')) shortById[s.station_id] = s.short_name;
    }
    const stations = {};
    for (const s of status.data.stations) {
      const id = shortById[s.station_id];
      if (!id) continue;
      stations[id] = {
        bikes: s.num_bikes_available ?? 0,
        ebikes: s.num_ebikes_available ?? 0,
        docks: s.num_docks_available ?? 0,
        bikes_disabled: s.num_bikes_disabled ?? 0,
        docks_disabled: s.num_docks_disabled ?? 0,
        renting: s.is_renting === 1 || s.is_renting === true,
        last_reported: s.last_reported ?? null
      };
    }
    return new Response(JSON.stringify({ fetched_at: new Date().toISOString(), feed_time: status.last_updated, stations }), {
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=30', 'access-control-allow-origin': '*' }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err.message || err) }), {
      status: 502, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }
    });
  }
};

export const config = { path: '/api/hoboken-status' };
