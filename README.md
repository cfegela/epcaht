# Drink Around the World — EPCAHT Center

A Captain-run crawl tracker for EPCOT's World Showcase.

Live: https://epcaht.com (www redirects to the apex; the workers.dev address is disabled)

## How it plays

- **One Captain, one phone.** Whoever starts the crawl is the Captain. They name the team, add up to 5 more crew (6 total), and pick a direction: start in Canada (counter-clockwise, the default) or start in Mexico (clockwise).
- **One drink per country stamps it.** Any number of stops per country is fine. Non-alcoholic drinks don't count. Scoring is completion only: how many of the 11 countries you stamped.
- **Logging a drink:** drink name, which crew members had it, and an optional photo.
- **Staying for more:** after the first drink in a country, the Next Stop card stays there ("You're in Canada · 2 drinks here") with **Move on to …** and **Log another drink in …** buttons. Nothing advances until the Captain taps Move on.
- **Skipping:** the Captain can skip a country from the Next Stop card or the country modal. Skipped countries are struck through on the passport, and logging a drink there later stamps it anyway. Move on and Skip both work offline and sync later.
- **Refreshment Outpost** is a bonus stop between China and Germany. It doesn't count toward the 11.
- **Follow-along link + QR:** anyone with the link can watch the map, passport, and drinks log live. Only the Captain can log, skip, or finish.
- **Captain hand-off:** a private Captain link moves the role to another phone if the first one dies.
- **Recap:** countries stamped, drinks, skipped count, per-person tallies, the drink-by-drink journey, and a shareable recap image (logo, passport, crew, up to 9 photos) via the native share sheet or download.

## Stack

- Cloudflare Workers (Hono) serving `/api/*`, with static assets from `public/` (vanilla JS modules, no build step)
- D1 (SQLite) for crawls and check-ins
- R2 for photos, uploaded through the Worker binding, deleted after 7 days by a bucket lifecycle rule
- Mapbox GL JS (`dark-v11` restyled at runtime to the logo's navy, `#101d2e`) on OpenStreetMap data
- Offline-friendly: check-ins and photos queue on the phone (localStorage / IndexedDB) and sync when back online; a service worker caches the app shell

## Local dev

```sh
npm install
echo 'MAPBOX_TOKEN=pk.xxx' > .dev.vars
npm run db:local
npm run dev
```

The Mapbox token is URL-restricted, so add `http://localhost:8799` (or whichever port you use) to its allowed URLs to see map tiles locally.

Checks: `npm run typecheck`.

## Deploying

First time only:

```sh
npx wrangler d1 create epcaht            # paste the database_id into wrangler.toml
npx wrangler r2 bucket create epcaht-photos
npx wrangler r2 bucket lifecycle add epcaht-photos expire-photos --expire-days 7
npx wrangler secret put MAPBOX_TOKEN     # public pk. token, URL-restricted in the Mapbox account
```

Every release:

```sh
npm run db:remote   # apply any new migrations
npm run deploy
```

Migration order matters on the live site:

- **Adding a column:** migrate first, then deploy (the old code ignores the new column).
- **Dropping a column:** deploy first, wait ~30s for the rollout, then migrate (otherwise old instances still write to the missing column).

## API

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/crawls` | anyone | Start a crawl; returns `code` and the Captain token (rate-limited to 10/hour per IP) |
| `GET` | `/api/crawls/:code` | anyone | Crawl state, check-ins, photo URLs, progress, `is_captain` |
| `POST` | `/api/crawls/:code/check-ins` | Captain | Log a drink (client-generated UUID, so offline retries are idempotent) |
| `DELETE` | `/api/crawls/:code/check-ins/:id` | Captain | Delete a drink and its photos |
| `PUT` | `/api/crawls/:code/check-ins/:id/photo` | Captain | Upload a JPEG (≤3 MB, 80 per crawl) |
| `POST` | `/api/crawls/:code/skip` | Captain | `{ pavilion_id, skipped }` move on from (or skip) a country, or put it back on the route |
| `POST` | `/api/crawls/:code/finish` | Captain | Finish (`{}`) or reopen (`{ "finished": false }`) |
| `GET` | `/api/photos/:crawlId/:checkInId/:file` | anyone with the URL | Serve a photo |
| `GET` | `/api/config` | anyone | Public client config (Mapbox token) |

The Captain authenticates with `Authorization: Bearer <token>`; only its SHA-256 hash is stored.

## Venue data

`public/data/venues.json` is the single source for the 11 pavilions, the bonus stop, and every venue (the Worker imports it too).
Coordinates come from OpenStreetMap (© OpenStreetMap contributors, ODbL). Venues marked `"approx": true` were placed by hand and need checking on-site.
