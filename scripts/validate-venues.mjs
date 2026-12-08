#!/usr/bin/env node
/**
 * Validates public/data/venues.json coordinates:
 *  - All IDs unique, all pavilion references valid, all coordinates within bounds
 *  - Every pavilion and bonus stop has a promenade `walk` anchor
 *  - Every venue sits within 160m of its pavilion's promenade anchor
 *  - No two venues share identical coordinates (< 3m apart)
 *  - With --osm (or --osm-file <path>): verifies zero venues or anchors fall inside
 *    OpenStreetMap water polygons (World Showcase Lagoon, ponds, canals).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(fs.readFileSync(path.join(root, "public/data/venues.json"), "utf8"));

const args = process.argv.slice(2);
const checkOsm = args.includes("--osm");
const osmFileIdx = args.indexOf("--osm-file");
const osmFile = osmFileIdx >= 0 ? args[osmFileIdx + 1] : null;

const errors = [];
const warnings = [];

const [[swLng, swLat], [neLng, neLat]] = data.bounds;
const inBounds = (lng, lat) => lng >= swLng && lng <= neLng && lat >= swLat && lat <= neLat;

function haversine(aLng, aLat, bLng, bLat) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-18) + xi) inside = !inside;
  }
  return inside;
}

const places = new Map();
for (const p of [...data.pavilions, ...data.bonus_stops]) {
  if (places.has(p.id)) errors.push(`Duplicate place id: ${p.id}`);
  places.set(p.id, p);
  if (!Array.isArray(p.walk) || p.walk.length !== 2) {
    errors.push(`Place "${p.id}" is missing promenade walk [lng, lat] anchor`);
  } else if (!inBounds(p.walk[0], p.walk[1])) {
    errors.push(`Place "${p.id}" walk anchor is outside map bounds`);
  }
}

const venueIds = new Set();
for (const v of data.venues) {
  if (venueIds.has(v.id)) errors.push(`Duplicate venue id: ${v.id}`);
  venueIds.add(v.id);
  const p = places.get(v.pavilion);
  if (!p) { errors.push(`Venue "${v.id}" references unknown pavilion "${v.pavilion}"`); continue; }
  if (!inBounds(v.lng, v.lat)) errors.push(`Venue "${v.id}" is outside map bounds`);
  if (p.walk) {
    const d = haversine(v.lng, v.lat, p.walk[0], p.walk[1]);
    if (d > 160) errors.push(`Venue "${v.id}" is ${d.toFixed(0)}m from "${p.id}" walk anchor (>160m)`);
  }
}

for (let i = 0; i < data.venues.length; i++) {
  for (let j = i + 1; j < data.venues.length; j++) {
    const a = data.venues[i], b = data.venues[j];
    const d = haversine(a.lng, a.lat, b.lng, b.lat);
    if (d < 3) errors.push(`Venues "${a.id}" and "${b.id}" are nearly identical (${d.toFixed(1)}m apart)`);
    else if (d < 10) warnings.push(`Close pair (${d.toFixed(1)}m): "${a.name}" & "${b.name}"`);
  }
}

if (checkOsm || osmFile) {
  let osm;
  if (osmFile) {
    osm = JSON.parse(fs.readFileSync(osmFile, "utf8"));
  } else {
    const url = "https://api.openstreetmap.org/api/0.6/map.json?bbox=-81.5550,28.3660,-81.5450,28.3730";
    const res = await fetch(url, { headers: { "User-Agent": "epcaht-validate-venues/1.0" } });
    if (!res.ok) throw new Error(`OSM API returned ${res.status}`);
    osm = await res.json();
  }

  const nodes = new Map(), ways = new Map();
  for (const el of osm.elements) {
    if (el.type === "node") nodes.set(el.id, el);
    else if (el.type === "way") ways.set(el.id, el);
  }
  const wayCoords = (w) => (w.nodes || []).map((id) => nodes.get(id)).filter(Boolean).map((n) => [n.lon, n.lat]);

  const waterPolys = [];
  for (const w of ways.values()) {
    const t = w.tags || {};
    if (t.natural === "water" || t.water) {
      const pts = wayCoords(w);
      if (pts.length >= 3) waterPolys.push({ name: t.name || `way/${w.id}`, outers: [pts], inners: [] });
    }
  }
  for (const el of osm.elements) {
    if (el.type !== "relation") continue;
    const t = el.tags || {};
    if (t.natural === "water" || t.water || (t.name || "").includes("Lagoon")) {
      const stitch = (role) => {
        const segs = (el.members || [])
          .filter((m) => m.type === "way" && m.role === role && ways.has(m.ref))
          .map((m) => wayCoords(ways.get(m.ref)))
          .filter((pts) => pts.length > 0);
        const rings = [];
        const eq = (a, b) => a[0] === b[0] && a[1] === b[1];
        while (segs.length) {
          let ring = [...segs.shift()];
          let changed = true;
          while (changed && !eq(ring[0], ring[ring.length - 1])) {
            changed = false;
            for (let i = 0; i < segs.length; i++) {
              const s = segs[i];
              if (eq(s[0], ring[ring.length - 1])) { ring.push(...s.slice(1)); segs.splice(i, 1); changed = true; break; }
              if (eq(s[s.length - 1], ring[ring.length - 1])) { ring.push(...[...s].reverse().slice(1)); segs.splice(i, 1); changed = true; break; }
              if (eq(s[s.length - 1], ring[0])) { ring = [...s.slice(0, -1), ...ring]; segs.splice(i, 1); changed = true; break; }
              if (eq(s[0], ring[0])) { ring = [...[...s].reverse().slice(0, -1), ...ring]; segs.splice(i, 1); changed = true; break; }
            }
          }
          if (ring.length >= 3) rings.push(ring);
        }
        return rings;
      };
      waterPolys.push({ name: t.name || `rel/${el.id}`, outers: stitch("outer"), inners: stitch("inner") });
    }
  }

  const inWater = (lng, lat) => {
    for (const wp of waterPolys) {
      if (wp.outers.some((o) => pointInPoly(lng, lat, o)) && !wp.inners.some((i) => pointInPoly(lng, lat, i))) {
        return wp.name;
      }
    }
    return null;
  };

  for (const p of places.values()) {
    if (!p.walk) continue;
    const hit = inWater(p.walk[0], p.walk[1]);
    if (hit) errors.push(`Place "${p.id}" walk anchor falls in water (${hit})`);
  }
  for (const v of data.venues) {
    const hit = inWater(v.lng, v.lat);
    if (hit) errors.push(`Venue "${v.id}" (${v.name}) falls in water (${hit})`);
  }
  console.log(`Checked ${waterPolys.length} OSM water polygons.`);
}

for (const w of warnings) console.warn("WARN:", w);
for (const e of errors) console.error("ERROR:", e);

if (errors.length) {
  console.error(`\nFailed with ${errors.length} error(s).`);
  process.exit(1);
}
console.log(`OK: ${places.size} places and ${data.venues.length} venues validated cleanly.`);
