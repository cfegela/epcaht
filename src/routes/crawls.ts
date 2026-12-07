import { Hono, type Context } from "hono";
import type { Env } from "../index";
import { CheckInInput, CODE_RE, CreateCrawlInput, UUID_RE } from "../lib/schema";
import { PAVILION_COUNT, PAVILION_IDS, VENUES } from "../lib/catalog";
import { hashToken, newToken, roomCode } from "../lib/ids";

export const crawls = new Hono<{ Bindings: Env }>();
type C = Context<{ Bindings: Env }>;

const CREATE_PER_HOUR = 10;
const MAX_CHECKINS = 150;
const MAX_PHOTOS = 80;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const PHOTO_GRACE_MS = 60 * 60 * 1000; // queued photos may land a while after the Captain taps Finish

type CrawlRow = {
  id: string; code: string; captain_token_hash: string; team_name: string; captain_name: string;
  crew: string; direction: string; status: string; skipped: string; started_at: string; finished_at: string | null;
};

crawls.post("/", async (c) => {
  const parsed = CreateCrawlInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Check the team details and try again", issues: parsed.error.issues }, 400);
  const input = parsed.data;

  const crew = [input.captain_name, ...input.crew];
  const lower = crew.map((n) => n.toLowerCase());
  if (new Set(lower).size !== lower.length) return c.json({ error: "Every crew member needs a different name" }, 400);

  // Cheap D1 abuse guard: cap new crawls per IP (atomic insert-if-under-limit).
  const ipKey = await hashToken("ip:" + (c.req.header("cf-connecting-ip") ?? "unknown"));
  const nowMs = Date.now();
  const slot = await c.env.DB.prepare(
    `INSERT INTO rate_limits (key, ts) SELECT ?1, ?2
     WHERE (SELECT COUNT(*) FROM rate_limits WHERE key = ?1 AND ts > ?2 - 3600000) < ${CREATE_PER_HOUR}`)
    .bind(ipKey, nowMs).run();
  if (!slot.meta.changes) return c.json({ error: "Too many crawls started from here. Try again later." }, 429);
  c.executionCtx.waitUntil(c.env.DB.prepare("DELETE FROM rate_limits WHERE ts < ?").bind(nowMs - 3600000).run());

  const id = crypto.randomUUID();
  const token = newToken();
  const tokenHash = await hashToken(token);
  const now = new Date().toISOString();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = roomCode();
    try {
      await c.env.DB.prepare(
        `INSERT INTO crawls (id, code, captain_token_hash, team_name, captain_name, crew, direction, started_at)
         VALUES (?,?,?,?,?,?,?,?)`)
        .bind(id, code, tokenHash, input.team_name, input.captain_name, JSON.stringify(crew), input.direction, now).run();
      return c.json({ code, captain_token: token }, 201);
    } catch (e) {
      if (!String(e).includes("UNIQUE")) throw e; // code collision: roll again
    }
  }
  return c.json({ error: "Couldn't allocate a crawl code, try again" }, 503);
});

/** Loads the crawl and reports whether the caller holds the Captain's token. */
async function load(c: C): Promise<{ crawl: CrawlRow; captain: boolean } | Response> {
  const code = c.req.param("code")!.toUpperCase();
  if (!CODE_RE.test(code)) return c.json({ error: "Crawl not found" }, 404);
  const crawl = await c.env.DB.prepare("SELECT * FROM crawls WHERE code = ?").bind(code).first<CrawlRow>();
  if (!crawl) return c.json({ error: "Crawl not found" }, 404);
  const auth = c.req.header("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const captain = !!token && (await hashToken(token)) === crawl.captain_token_hash;
  return { crawl, captain };
}

async function captainOnly(c: C) {
  const r = await load(c);
  if (r instanceof Response) return r;
  if (!r.captain) return c.json({ error: "Only the Captain can do that" }, 403);
  return r.crawl;
}

crawls.get("/:code", async (c) => {
  const r = await load(c);
  if (r instanceof Response) return r;
  const { crawl, captain } = r;
  const [ci, ph] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT * FROM check_ins WHERE crawl_id = ? ORDER BY checked_in_at").bind(crawl.id),
    c.env.DB.prepare("SELECT id, check_in_id FROM photos WHERE crawl_id = ? ORDER BY created_at").bind(crawl.id),
  ]);
  const photosBy = new Map<string, string[]>();
  for (const p of ph.results as { id: string; check_in_id: string }[]) {
    const list = photosBy.get(p.check_in_id) ?? [];
    list.push(`/api/photos/${crawl.id}/${p.check_in_id}/${p.id}.jpg`);
    photosBy.set(p.check_in_id, list);
  }
  const checkIns = (ci.results as any[]).map((x) => ({
    id: x.id, venue_id: x.venue_id, pavilion_id: x.pavilion_id, drink_name: x.drink_name,
    drinkers: JSON.parse(x.drinkers),
    checked_in_at: x.checked_in_at, photos: photosBy.get(x.id) ?? [],
  }));
  const done = new Set(checkIns.map((x) => x.pavilion_id).filter((p) => PAVILION_IDS.has(p)));
  c.header("cache-control", "no-store");
  return c.json({
    crawl: {
      id: crawl.id, code: crawl.code, team_name: crawl.team_name, captain_name: crawl.captain_name,
      crew: JSON.parse(crawl.crew), direction: crawl.direction, status: crawl.status, skipped: JSON.parse(crawl.skipped),
      started_at: crawl.started_at, finished_at: crawl.finished_at,
    },
    check_ins: checkIns,
    progress: { done: done.size, total: PAVILION_COUNT },
    is_captain: captain,
    server_now: new Date().toISOString(),
  });
});

crawls.post("/:code/check-ins", async (c) => {
  const crawl = await captainOnly(c);
  if (crawl instanceof Response) return crawl;
  if (crawl.status !== "active") return c.json({ error: "This crawl is finished" }, 409);
  const parsed = CheckInInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid check-in", issues: parsed.error.issues }, 400);
  const input = parsed.data;
  const venue = VENUES.get(input.venue_id);
  if (!venue) return c.json({ error: "Unknown venue" }, 400);
  const crew = new Set<string>(JSON.parse(crawl.crew));
  if (!input.drinkers.every((d) => crew.has(d))) return c.json({ error: "Drinkers must be on the crew" }, 400);

  const { n } = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM check_ins WHERE crawl_id = ?").bind(crawl.id).first<{ n: number }>())!;
  if (n >= MAX_CHECKINS) return c.json({ error: "That's a lot of drinks. Check-in limit reached." }, 409);

  // A queued offline check-in keeps the time it was logged, but never a future or pre-crawl time.
  const now = Date.now();
  const at = input.checked_in_at ? Math.min(now, Math.max(Date.parse(crawl.started_at), Date.parse(input.checked_in_at))) : now;
  // INSERT OR IGNORE makes an offline-queue retry of an already-stored check-in a no-op.
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO check_ins (id, crawl_id, venue_id, pavilion_id, drink_name, drinkers, checked_in_at)
     VALUES (?,?,?,?,?,?,?)`)
    .bind(input.id, crawl.id, venue.id, venue.pavilion, input.drink_name, JSON.stringify(input.drinkers),
      new Date(at).toISOString()).run();
  return c.json({ ok: true, id: input.id }, 201);
});

crawls.delete("/:code/check-ins/:id", async (c) => {
  const crawl = await captainOnly(c);
  if (crawl instanceof Response) return crawl;
  if (crawl.status !== "active") return c.json({ error: "This crawl is finished" }, 409);
  const id = c.req.param("id");
  if (!UUID_RE.test(id)) return c.json({ error: "Not found" }, 404);
  const photos = await c.env.DB.prepare("SELECT r2_key FROM photos WHERE check_in_id = ? AND crawl_id = ?").bind(id, crawl.id).all<{ r2_key: string }>();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM photos WHERE check_in_id = ? AND crawl_id = ?").bind(id, crawl.id),
    c.env.DB.prepare("DELETE FROM check_ins WHERE id = ? AND crawl_id = ?").bind(id, crawl.id),
  ]);
  if (photos.results.length) c.executionCtx.waitUntil(c.env.PHOTOS.delete(photos.results.map((p) => p.r2_key)));
  return c.json({ ok: true });
});

crawls.put("/:code/check-ins/:id/photo", async (c) => {
  const crawl = await captainOnly(c);
  if (crawl instanceof Response) return crawl;
  const checkInId = c.req.param("id");
  const photoId = c.req.header("x-photo-id") ?? "";
  if (!UUID_RE.test(checkInId) || !UUID_RE.test(photoId)) return c.json({ error: "Bad photo id" }, 400);
  if (crawl.status !== "active" && Date.now() - Date.parse(crawl.finished_at ?? "") > PHOTO_GRACE_MS) {
    return c.json({ error: "This crawl is finished" }, 410);
  }
  if (c.req.header("content-type") !== "image/jpeg") return c.json({ error: "Photos must be JPEG" }, 415);
  const ci = await c.env.DB.prepare("SELECT id FROM check_ins WHERE id = ? AND crawl_id = ?").bind(checkInId, crawl.id).first();
  if (!ci) return c.json({ error: "Check-in not found" }, 404);

  const buf = await c.req.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > MAX_PHOTO_BYTES) return c.json({ error: "Photo is too large" }, 413);
  const head = new Uint8Array(buf, 0, 3);
  if (head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) return c.json({ error: "Photos must be JPEG" }, 415);
  const { n } = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM photos WHERE crawl_id = ?").bind(crawl.id).first<{ n: number }>())!;
  if (n >= MAX_PHOTOS) return c.json({ error: "Photo limit reached for this crawl" }, 409);

  const key = `crawls/${crawl.id}/${checkInId}/${photoId}.jpg`;
  await c.env.PHOTOS.put(key, buf, { httpMetadata: { contentType: "image/jpeg" } });
  await c.env.DB.prepare("INSERT OR IGNORE INTO photos (id, crawl_id, check_in_id, r2_key, created_at) VALUES (?,?,?,?,?)")
    .bind(photoId, crawl.id, checkInId, key, new Date().toISOString()).run();
  return c.json({ ok: true, url: `/api/photos/${crawl.id}/${checkInId}/${photoId}.jpg` }, 201);
});

// Countries the Captain has moved on from. Stored in crawls.skipped (named before "move on" existed):
// a passed country with no drinks shows as skipped; one with drinks is simply done.
crawls.post("/:code/skip", async (c) => {
  const crawl = await captainOnly(c);
  if (crawl instanceof Response) return crawl;
  if (crawl.status !== "active") return c.json({ error: "This crawl is finished" }, 409);
  const body = (await c.req.json().catch(() => ({}))) as { pavilion_id?: string; skipped?: boolean };
  if (!body.pavilion_id || !PAVILION_IDS.has(body.pavilion_id)) return c.json({ error: "Unknown country" }, 400);
  const set = new Set<string>(JSON.parse(crawl.skipped));
  if (body.skipped === false) set.delete(body.pavilion_id); else set.add(body.pavilion_id);
  await c.env.DB.prepare("UPDATE crawls SET skipped = ? WHERE id = ?").bind(JSON.stringify([...set]), crawl.id).run();
  return c.json({ ok: true, skipped: [...set] });
});

crawls.post("/:code/finish", async (c) => {
  const crawl = await captainOnly(c);
  if (crawl instanceof Response) return crawl;
  const body = (await c.req.json().catch(() => ({}))) as { finished?: boolean };
  if (body.finished === false) {
    await c.env.DB.prepare("UPDATE crawls SET status = 'active', finished_at = NULL WHERE id = ?").bind(crawl.id).run();
  } else if (crawl.status === "active") {
    await c.env.DB.prepare("UPDATE crawls SET status = 'finished', finished_at = ? WHERE id = ?").bind(new Date().toISOString(), crawl.id).run();
  }
  return c.json({ ok: true });
});
