# Drink Around the World — EPCAHT Center

A Captain-run crawl tracker for EPCOT's World Showcase. One phone (the Captain's) logs drinks for a crew of up to 6; anyone with the follow-along link can watch the map and log. One drink in each of the 11 countries completes the crawl.

Stack: Cloudflare Workers (Hono) + static assets, D1, R2 (photos, 7-day expiry), Mapbox GL JS on OpenStreetMap data. Frontend is vanilla JS modules in `public/`, no build step.

## Local dev

```sh
npm install
echo 'MAPBOX_TOKEN=pk.xxx' > .dev.vars
npm run db:local
npm run dev
```

## First deploy

```sh
npx wrangler d1 create epcaht            # paste the database_id into wrangler.toml
npx wrangler r2 bucket create epcaht-photos
npx wrangler r2 bucket lifecycle add epcaht-photos expire-photos --expire-days 7
npx wrangler secret put MAPBOX_TOKEN     # public pk. token, URL-restricted in the Mapbox account
npm run db:remote
npm run deploy
```

## Venue data

`public/data/venues.json` is the single source for pavilions, venues and the promenade loop (the Worker imports it too).
Coordinates come from OpenStreetMap; venues marked `"approx": true` were placed by hand and need checking on-site.
