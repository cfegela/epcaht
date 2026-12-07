import { Hono } from "hono";
import { crawls } from "./routes/crawls";
import { UUID_RE } from "./lib/schema";

export type Env = {
  DB: D1Database;
  PHOTOS: R2Bucket;
  ASSETS: Fetcher;
  MAPBOX_TOKEN?: string; // public, URL-restricted pk. token (wrangler secret, kept out of git)
};

const app = new Hono<{ Bindings: Env }>();

// Client config. The Mapbox token is public by design (URL-restricted in the Mapbox account); it is
// served from here only so it stays out of the repo.
app.get("/api/config", (c) => {
  c.header("cache-control", "public, max-age=300");
  return c.json({ mapbox_token: c.env.MAPBOX_TOKEN ?? null });
});

app.route("/api/crawls", crawls);

// Photo URLs are unguessable capability links (random UUIDs, 7-day bucket expiry), so <img> tags
// can load them without custom headers and they stay cacheable.
app.get("/api/photos/:crawlId/:checkInId/:file", async (c) => {
  const { crawlId, checkInId, file } = c.req.param();
  const m = file.match(/^([0-9a-f-]{36})\.jpg$/);
  if (!m || !UUID_RE.test(crawlId) || !UUID_RE.test(checkInId) || !UUID_RE.test(m[1])) return c.json({ error: "Not found" }, 404);
  const obj = await c.env.PHOTOS.get(`crawls/${crawlId}/${checkInId}/${file}`);
  if (!obj) return c.json({ error: "Not found" }, 404);
  return new Response(obj.body, {
    headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400, immutable", "x-content-type-options": "nosniff" },
  });
});

app.notFound((c) => (c.req.path.startsWith("/api/") ? c.json({ error: "Not found" }, 404) : c.env.ASSETS.fetch(c.req.raw)));

export default app;
