# Trips — personal trip planner with Gaode (China) maps

A home-screen web app for iPhone. Plain HTML/JS, no build step.

## What it does
- Trips with dates; a tab per day plus an "Ideas" list for unscheduled places.
- Gaode (AMap) map tiles: Chinese labels, English labels, satellite; OpenStreetMap for trips outside China (tap the 🗺 button to switch).
- Search places (OpenStreetMap by default; Gaode's own places if you paste a Gaode Web Service key in Settings).
- Press and hold the map to drop a pin. Numbered pins and a route line per day.
- Notes and times per place; places with a time stay in time order.
- "Open in Gaode" and "Directions from previous stop" links open the Gaode app.
- Everything is stored on the phone. Settings > Export backup to save a copy.

## Why pins line up here and not in Wanderlog
Maps in mainland China use GCJ-02 coordinates, which are shifted from GPS (WGS-84) by up to ~500 m.
This app stores everything in GCJ-02 and converts GPS and OpenStreetMap results (see coords.js).
Hong Kong, Macau and Taiwan are left unshifted.

## Put it on your iPhone
1. Host this folder on any HTTPS static host (Netlify Drop, Cloudflare Pages, GitHub Pages).
2. Open the URL in Safari on the iPhone, tap Share, then "Add to Home Screen".
