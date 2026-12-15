# Hoboken Morning Planner

Web version of the QM-II workbook (Hoboken_Bike_Rebalancing_Study_Final.xlsx).

- 7 am plan: LP that places the fleet to maximise pickup revenue + beta x returns served.
- 9 am move: transportation model that sends spare bikes to short stations at least bike-km.
- Stations: the full LP and transport table.

Default inputs reproduce the workbook: $965.02 revenue, 287 of 404 pickups, shadow price $2.73, 81 bikes moved, 137.85 bike-km.

Static site, no server: everything is solved in the browser (javascript-lp-solver). Map tiles from OpenStreetMap.

## Deploy on Netlify
Push this folder to the existing GitHub repo (replace the old files). Netlify publishes the `site` folder (see netlify.toml).
The old `netlify/functions` live-feed relay is removed; delete it from the repo too.

## Data
`site/data/study.js`: 31 stations with study docks, median and P80 demand (7-9 pickups/returns, 9-11 pickups) and average ride minutes (alpha = minutes x price).
