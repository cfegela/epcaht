/* World Showcase map: Mapbox GL JS on a navy-recolored Mapbox style (OSM data underneath). */
const GL_VERSION = "v3.9.0";
const DISC_MAX_ZOOM = 17; // below: one progress disc per country; at/above: individual venue pins
const C = { navy: "#122133", land: "#16283e", park: "#173029", water: "#1d3d5f", building: "#1f3452", road: "#2b4468", path: "#33507a", text: "#d9d2bd", orange: "#dc7c0a" };

let glPromise = null;
function loadGl() {
  return (glPromise ??= new Promise((res, rej) => {
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = `https://api.mapbox.com/mapbox-gl-js/${GL_VERSION}/mapbox-gl.css`;
    document.head.append(css);
    const s = document.createElement("script");
    s.src = `https://api.mapbox.com/mapbox-gl-js/${GL_VERSION}/mapbox-gl.js`;
    s.onload = () => res(window.mapboxgl); s.onerror = () => rej(new Error("Map library failed to load"));
    document.head.append(s);
  }));
}

/** Recolor Mapbox's dark style into the logo's navy palette at runtime (no Studio style to maintain). */
function recolor(map) {
  for (const layer of map.getStyle().layers) {
    const id = layer.id, set = (prop, v) => { try { map.setPaintProperty(id, prop, v); } catch {} };
    if (layer.type === "background") set("background-color", C.navy);
    else if (layer.type === "fill") {
      if (/water/.test(id)) set("fill-color", C.water);
      else if (/building/.test(id)) set("fill-color", C.building);
      else if (/park|landuse|national|pitch|grass|wood/.test(id)) set("fill-color", C.park);
      else set("fill-color", C.land);
    } else if (layer.type === "fill-extrusion") set("fill-extrusion-color", C.building);
    else if (layer.type === "line") {
      if (/water|waterway/.test(id)) set("line-color", C.water);
      else if (/path|pedestrian|steps|footway/.test(id)) set("line-color", C.path);
      else if (/road|street|bridge|tunnel/.test(id)) set("line-color", C.road);
    } else if (layer.type === "symbol") {
      set("text-color", C.text); set("text-halo-color", C.navy);
    }
  }
}

/* ---- promenade loop ---- */
const centroid = (vs) => [vs.reduce((s, v) => s + v.lng, 0) / vs.length, vs.reduce((s, v) => s + v.lat, 0) / vs.length];

/** Tag each promenade point with the country it fronts (nearest venue cluster within ~140 m), so it can light up. */
function tagPromenade(data) {
  const places = [...data.pavilions, ...data.bonus_stops].map((p) => ({ id: p.id, c: centroid(data.venues.filter((v) => v.pavilion === p.id)) }));
  const kx = 111320 * Math.cos(28.37 * Math.PI / 180), ky = 110540;
  const pts = data.promenade.map((c) => {
    let best = null, bd = 140;
    for (const p of places) {
      const d = Math.hypot((c[0] - p.c[0]) * kx, (c[1] - p.c[1]) * ky);
      if (d < bd) { bd = d; best = p.id; }
    }
    return { c, id: best };
  });
  return [...pts, pts[0]];
}

function promenadeGeoJson(samples, doneIds) {
  const features = [];
  let cur = null;
  for (let i = 0; i < samples.length; i++) {
    const done = samples[i].id != null && doneIds.has(samples[i].id);
    if (!cur || cur.done !== done) {
      if (cur) cur.coords.push(samples[i].c); // stitch so segments touch
      cur = { done, coords: [samples[i].c] };
      features.push(cur);
    } else cur.coords.push(samples[i].c);
  }
  return {
    type: "FeatureCollection",
    features: features.filter((f) => f.coords.length > 1).map((f) => ({ type: "Feature", properties: { done: f.done }, geometry: { type: "LineString", coordinates: f.coords } })),
  };
}

const TYPE_ICON = { KIOSK: "🍹", WALK_UP: "🍺", LOUNGE: "🍸", TABLE_SERVICE: "🍽️" };

/**
 * @param {HTMLElement} container
 * @param {{data:any, token:string, onPavilion:(id:string)=>void, onVenue:(id:string)=>void, onPosition:(pos:GeolocationPosition)=>void}} opts
 */
export async function createMap(container, { data, token, onPavilion, onVenue, onPosition }) {
  const gl = await loadGl();
  gl.accessToken = token;
  const [sw, ne] = data.bounds;
  const map = new gl.Map({
    container,
    style: "mapbox://styles/mapbox/dark-v11",
    bounds: [[-81.5540, 28.3664], [-81.5455, 28.3725]],
    maxBounds: [sw, ne],
    minZoom: 15, maxZoom: 19.5,
    pitchWithRotate: false, dragRotate: false, touchPitch: false,
    attributionControl: true,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new gl.NavigationControl({ showCompass: false }), "top-right");
  const geo = new gl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showUserHeading: true });
  geo.on("geolocate", (pos) => onPosition?.(pos));
  map.addControl(geo, "top-right");

  const samples = tagPromenade(data);
  let doneIds = new Set();
  const ready = new Promise((res) => map.on("style.load", () => {
    recolor(map);
    map.addSource("promenade", { type: "geojson", data: promenadeGeoJson(samples, doneIds) });
    map.addLayer({ id: "promenade-glow", type: "line", source: "promenade", filter: ["==", ["get", "done"], true],
      layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": C.orange, "line-width": 14, "line-opacity": 0.25, "line-blur": 4 } });
    map.addLayer({ id: "promenade", type: "line", source: "promenade",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["case", ["get", "done"], C.orange, "#f4ecd6"],
        "line-width": ["case", ["get", "done"], 5, 2.5],
        "line-opacity": ["case", ["get", "done"], 1, 0.45],
        "line-dasharray": [2, 1.5],
      } });
    res();
  }));

  /* ---- markers ---- */
  const countries = [...data.pavilions, ...data.bonus_stops.map((b) => ({ ...b, flag: "⭐", bonus: true }))];
  const discs = new Map(), pins = new Map();
  for (const p of countries) {
    const vs = data.venues.filter((v) => v.pavilion === p.id);
    const node = document.createElement("button");
    node.type = "button"; node.className = "disc" + (p.bonus ? " bonus" : "");
    node.setAttribute("aria-label", p.name);
    node.innerHTML = `<span class="disc-flag"></span><span class="disc-n"></span>`;
    node.querySelector(".disc-flag").textContent = p.flag;
    node.onclick = (e) => { e.stopPropagation(); map.flyTo({ center: centroid(vs), zoom: 17.6 }); onPavilion(p.id); };
    discs.set(p.id, { node, marker: new gl.Marker({ element: node }).setLngLat(centroid(vs)).addTo(map) });
  }
  for (const v of data.venues) {
    // Mapbox positions the marker element with an inline transform, so the teardrop rotation lives on a child.
    const wrap = document.createElement("div");
    wrap.className = "pin-wrap";
    const node = document.createElement("button");
    node.type = "button"; node.className = "pin";
    node.title = v.name; node.setAttribute("aria-label", v.name);
    const icon = document.createElement("span");
    icon.textContent = TYPE_ICON[v.type] ?? "🍹";
    node.append(icon); wrap.append(node);
    node.onclick = (e) => { e.stopPropagation(); onVenue(v.id); };
    pins.set(v.id, { node, marker: new gl.Marker({ element: wrap, anchor: "bottom" }).setLngLat([v.lng, v.lat]).addTo(map) });
  }
  const tier = () => container.classList.toggle("zoomed", map.getZoom() >= DISC_MAX_ZOOM);
  map.on("zoom", tier); tier();

  return {
    /** done: Set of pavilion ids with ≥1 drink; counts: Map pavilion -> drinks; venueCounts: Map venue -> drinks */
    async update({ done, counts, venueCounts, next }) {
      doneIds = done;
      for (const [id, d] of discs) {
        d.node.classList.toggle("done", done.has(id));
        d.node.classList.toggle("next", id === next);
        d.node.querySelector(".disc-n").textContent = counts.get(id) ? String(counts.get(id)) : "";
      }
      for (const [id, p] of pins) p.node.classList.toggle("done", (venueCounts.get(id) ?? 0) > 0);
      await ready;
      map.getSource("promenade")?.setData(promenadeGeoJson(samples, doneIds));
    },
    flyToVenue(v) { map.flyTo({ center: [v.lng, v.lat], zoom: Math.max(map.getZoom(), 17.8) }); },
    resize() { map.resize(); },
    destroy() { map.remove(); },
  };
}
