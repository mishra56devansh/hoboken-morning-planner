# Hoboken Morning Planner

A browser app that plans Hoboken's bike-share morning with two operations-research models:

1. **Linear programme:** how many bikes each of the 31 Hoboken stations should hold at 7 am.
2. **Transportation model:** which bikes to move, before 7 am (from today's live counts) and during the 7–10 am rush, with the fewest bike-km.

The models run in the visitor's browser (javascript-lp-solver). The only server code is a small Netlify Function that relays Citi Bike's public live station feed.

Student project for QM-II (Operations Research). Not affiliated with Citi Bike or Lyft.

## What's in the folder

| Path | What it is |
|---|---|
| `site/index.html` | The page |
| `site/css/style.css` | Styles |
| `site/js/model.js` | The LP and transportation models |
| `site/js/app.js` | The interface |
| `site/data/october-2026.js` | Station list, docks and October 2026 demand (median and 80th percentile) |
| `site/vendor/` | Leaflet (map), javascript-lp-solver, PapaParse (CSV upload), Barlow fonts |
| `netlify/functions/hoboken-status.mjs` | Relay for the live feed, served at `/api/hoboken-status` |
| `netlify.toml` | Tells Netlify to publish `site/` and where the function lives |

## Deploy on Netlify

Netlify Drop (drag and drop) publishes only static files, so the live-count relay wouldn't run. Use one of these instead:

- **From GitHub:** push this folder to a GitHub repository. In Netlify, choose **Add new site > Import an existing project**, then pick the repository. Leave the build command empty; `netlify.toml` sets the rest.
- **With the Netlify CLI:** `npm install -g netlify-cli`, then `netlify deploy --prod` from this folder.

## Try it locally

`python3 -m http.server -d site 8000`, then open http://localhost:8000. Everything works except loading live counts, which needs the Netlify function. Use "Paste counts" or "Use example counts" instead.

## Data and credits

- **Trip data:** Citi Bike system data (Jersey City file, October 2026), weekdays 7–10 am, with 12 Oct (Columbus Day) left out.
- **Docks and live counts:** Citi Bike GBFS feed (`station_information.json`, `station_status.json`).
- **Map tiles:** © OpenStreetMap contributors, © CARTO.
- **Photos (Wikimedia Commons, CC BY 2.0):** Edward Blake ("NYC Citi Bike Program 6059") and edenpictures ("CitiBikes on Broadway").
