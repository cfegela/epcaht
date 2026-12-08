/* World Showcase map: Mapbox GL JS with custom navy theme, satellite toggle,
   promenade-anchored country discs, and collision-free zoomed-in venue pins + labels. */
const GL_VERSION = "v3.9.0";
const DEFAULT_VIEW = [[-81.5543, 28.3664], [-81.5455, 28.3725]]; // the whole World Showcase loop
const DISC_MAX_ZOOM = 17; // below: one progress disc per country; at/above: individual venue pins + labels
const STYLES = {
  navy: "mapbox://styles/mapbox/dark-v11",
  satellite: "mapbox://styles/mapbox/satellite-streets-v12",
};
const C = {
  navy: "#101d2e",
  land: "#14243a",
  park: "#17312a",
  water: "#14304d",
  shore: "#2c5480",
  building: "#274165",
  buildingLine: "#3b5d8c",
  plaza: "#1e3450",
  road: "#2a4366",
  path: "#496ea0",
  text: "#d9d2bd",
  orange: "#dc7c0a",
  cream: "#faf7ee",
};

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

/** Recolor Mapbox's dark style into the logo's navy palette and hide noisy base-map POI/road clutter. */
function styleBaseMap(map, mode) {
  for (const layer of map.getStyle().layers) {
    const id = layer.id;
    const set = (prop, v) => { try { map.setPaintProperty(id, prop, v); } catch {} };
    const hide = () => { try { map.setLayoutProperty(id, "visibility", "none"); } catch {} };

    // Hide competing Mapbox POI, transit, and backstage road labels in both modes so our stops stand out.
    if (layer.type === "symbol" && /poi-label|transit-label|road-label|airport-label/.test(id)) {
      hide();
      continue;
    }
    if (mode !== "navy") continue;

    if (layer.type === "background") set("background-color", C.navy);
    else if (layer.type === "fill") {
      if (/water/.test(id)) set("fill-color", C.water);
      else if (/building/.test(id)) { set("fill-color", C.building); set("fill-outline-color", C.buildingLine); }
      else if (/pedestrian|plaza/.test(id)) set("fill-color", C.plaza);
      else if (/park|landuse|national|pitch|grass|wood/.test(id)) set("fill-color", C.park);
      else set("fill-color", C.land);
    } else if (layer.type === "fill-extrusion") set("fill-extrusion-color", C.building);
    else if (layer.type === "line") {
      if (/water|waterway/.test(id)) set("line-color", C.shore);
      else if (/path|pedestrian|steps|footway/.test(id)) set("line-color", C.path);
      else if (/road|street|bridge|tunnel/.test(id)) set("line-color", C.road);
    } else if (layer.type === "symbol") {
      set("text-color", C.text); set("text-halo-color", C.navy);
    }
  }
}

const centroid = (vs) => [vs.reduce((s, v) => s + v.lng, 0) / vs.length, vs.reduce((s, v) => s + v.lat, 0) / vs.length];
const placeAnchor = (p, vs) => (Array.isArray(p.walk) && p.walk.length === 2 ? p.walk : centroid(vs));

/** Shorten long official venue names for scannable map labels. */
function shortVenueName(name) {
  return name
    .replace(" Ristorante e Pizzeria", "")
    .replace(" Ristorante", "")
    .replace(" Restaurante", "")
    .replace(" Restaurant", "")
    .replace(" Royal Banquet Hall", "")
    .replace(" Boulangerie-Pâtisserie", "")
    .replace(" Steakhouse", "")
    .replace(" Wine Cellar", "")
    .replace(": Sushi Izakaya", "")
    .replace(" Og Kafe", "");
}

/** Draw crisp retina (2x) vector badge icons for each venue type + visited state. */
function drawPinIcon(type, done) {
  const size = 64, cx = 32, cy = 32, r = 24;
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const ctx = c.getContext("2d");

  // Drop shadow
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = done ? C.orange : "#17283e";
  ctx.fill();
  ctx.restore();

  // Ring
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = 4;
  ctx.strokeStyle = C.cream;
  ctx.stroke();

  // Foreground vector glyph
  const fg = done ? C.navy : C.cream;
  ctx.strokeStyle = fg;
  ctx.fillStyle = fg;
  ctx.lineWidth = 3.2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (done) {
    // Crisp checkmark for visited stops
    ctx.beginPath();
    ctx.moveTo(21, 33);
    ctx.lineTo(29, 41);
    ctx.lineTo(44, 24);
    ctx.lineWidth = 5;
    ctx.stroke();
  } else if (type === "LOUNGE") {
    // Cocktail / martini glass
    ctx.beginPath();
    ctx.moveTo(21, 22); ctx.lineTo(43, 22); ctx.lineTo(32, 34); ctx.closePath();
    ctx.moveTo(32, 34); ctx.lineTo(32, 44);
    ctx.moveTo(25, 44); ctx.lineTo(39, 44);
    ctx.stroke();
  } else if (type === "WALK_UP") {
    // Beer mug
    ctx.beginPath();
    ctx.roundRect(22, 23, 15, 20, 3);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(37, 27); ctx.lineTo(42, 27); ctx.lineTo(42, 37); ctx.lineTo(37, 37);
    ctx.stroke();
  } else if (type === "TABLE_SERVICE") {
    // Fork & knife
    ctx.beginPath();
    ctx.moveTo(25, 21); ctx.lineTo(25, 44);
    ctx.moveTo(22, 21); ctx.lineTo(22, 29); ctx.lineTo(28, 29); ctx.lineTo(28, 21);
    ctx.moveTo(38, 21); ctx.lineTo(38, 44);
    ctx.moveTo(38, 21); ctx.quadraticCurveTo(43, 25, 38, 32);
    ctx.stroke();
  } else {
    // KIOSK: cup with straw
    ctx.beginPath();
    ctx.moveTo(24, 26); ctx.lineTo(40, 26); ctx.lineTo(37, 44); ctx.lineTo(27, 44); ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(32, 26); ctx.lineTo(36, 18); ctx.lineTo(41, 18);
    ctx.stroke();
  }

  return ctx.getImageData(0, 0, size, size);
}

function registerPinIcons(map) {
  for (const type of ["KIOSK", "WALK_UP", "LOUNGE", "TABLE_SERVICE"]) {
    for (const done of [false, true]) {
      const id = `pin-${type}-${done ? "done" : "todo"}`;
      if (!map.hasImage(id)) map.addImage(id, drawPinIcon(type, done), { pixelRatio: 2 });
    }
  }
}

/** Map button control factory (reset view, satellite toggle, etc.). */
function iconControl({ className, title, ariaLabel, svg, onClick }) {
  let box, btn;
  return {
    onAdd() {
      box = document.createElement("div");
      box.className = "mapboxgl-ctrl mapboxgl-ctrl-group";
      btn = document.createElement("button");
      btn.type = "button"; btn.className = className; btn.title = title;
      btn.setAttribute("aria-label", ariaLabel);
      btn.innerHTML = svg;
      btn.onclick = () => onClick(btn);
      box.append(btn);
      return box;
    },
    onRemove() { box.remove(); },
  };
}

/**
 * @param {HTMLElement} container
 * @param {{data:any, token:string, onPavilion:(id:string)=>void, onVenue:(id:string)=>void, onPosition:(pos:GeolocationPosition)=>void}} opts
 */
export async function createMap(container, { data, token, onPavilion, onVenue, onPosition }) {
  const gl = await loadGl();
  gl.accessToken = token;
  const [sw, ne] = data.bounds;
  let mode = "navy";
  let lastState = null;

  const map = new gl.Map({
    container,
    style: STYLES.navy,
    bounds: DEFAULT_VIEW,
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
  map.addControl(iconControl({
    className: "reset-view",
    title: "Show the whole World Showcase",
    ariaLabel: "Reset map view",
    svg: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    onClick: () => map.fitBounds(DEFAULT_VIEW, { padding: 0 }),
  }), "top-right");
  map.addControl(iconControl({
    className: "toggle-sat",
    title: "Switch between map and satellite view",
    ariaLabel: "Toggle satellite imagery",
    svg: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
    onClick: (btn) => {
      mode = mode === "navy" ? "satellite" : "navy";
      btn.classList.toggle("active", mode === "satellite");
      btn.setAttribute("aria-pressed", String(mode === "satellite"));
      map.setStyle(STYLES[mode]);
    },
  }), "top-right");

  const countries = [...data.pavilions, ...data.bonus_stops.map((b) => ({ ...b, flag: "⭐", bonus: true }))];
  const TYPE_SORT = { KIOSK: 1, WALK_UP: 2, LOUNGE: 3, TABLE_SERVICE: 4 };

  function buildVenuesGeoJSON() {
    const vc = lastState?.venueCounts;
    return {
      type: "FeatureCollection",
      features: data.venues.map((v) => {
        const count = vc?.get(v.id) ?? 0;
        const done = count > 0;
        const type = TYPE_SORT[v.type] ? v.type : "KIOSK";
        return {
          type: "Feature",
          geometry: { type: "Point", coordinates: [v.lng, v.lat] },
          properties: {
            id: v.id,
            name: shortVenueName(v.name),
            icon: `pin-${type}-${done ? "done" : "todo"}`,
            done,
            // Visited stops and quick walk-up stops win label collisions first.
            sortKey: (done ? 0 : 10) + (TYPE_SORT[type] ?? 5),
          },
        };
      }),
    };
  }

  function buildPavilionsGeoJSON() {
    return {
      type: "FeatureCollection",
      features: countries.map((p) => {
        const vs = data.venues.filter((v) => v.pavilion === p.id);
        const anchor = placeAnchor(p, vs);
        return {
          type: "Feature",
          geometry: { type: "Point", coordinates: anchor },
          properties: {
            id: p.id,
            label: p.name.replace("The American Adventure", "America").toUpperCase(),
          },
        };
      }),
    };
  }

  function addCustomLayers() {
    registerPinIcons(map);

    if (!map.getSource("pavilions")) {
      map.addSource("pavilions", { type: "geojson", data: buildPavilionsGeoJSON() });
      // Bottom layer (placed last in collision): yields to both venue pins and venue labels.
      map.addLayer({
        id: "pavilion-labels",
        type: "symbol",
        source: "pavilions",
        minzoom: DISC_MAX_ZOOM,
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
          "text-size": 11,
          "text-letter-spacing": 0.14,
          "text-allow-overlap": false,
        },
        paint: {
          "text-color": mode === "satellite" ? "#ffffff" : "#f0921f",
          "text-opacity": 0.85,
          "text-halo-color": "rgba(16, 29, 46, 0.92)",
          "text-halo-width": 1.6,
        },
      });
    }

    if (!map.getSource("venues")) {
      map.addSource("venues", { type: "geojson", data: buildVenuesGeoJSON() });
      // Middle layer (placed after pins): labels fan around pins without overlapping pins or each other.
      map.addLayer({
        id: "venue-labels",
        type: "symbol",
        source: "venues",
        minzoom: DISC_MAX_ZOOM,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["DIN Pro Medium", "Arial Unicode MS Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 17, 11.5, 18.5, 13],
          "text-variable-anchor": ["top", "bottom", "left", "right"],
          "text-radial-offset": 1.25,
          "text-max-width": 10,
          "text-allow-overlap": false,
          "symbol-sort-key": ["get", "sortKey"],
        },
        paint: {
          "text-color": ["case", ["get", "done"], "#ffd08a", C.cream],
          "text-halo-color": "rgba(16, 29, 46, 0.95)",
          "text-halo-width": 1.8,
        },
      });
      // Top layer (placed first): pins always render and reserve their collision box so labels fan around them.
      map.addLayer({
        id: "venue-pins",
        type: "symbol",
        source: "venues",
        minzoom: DISC_MAX_ZOOM,
        layout: {
          "icon-image": ["get", "icon"],
          "icon-size": ["interpolate", ["linear"], ["zoom"], 17, 0.78, 18.5, 0.96],
          "icon-allow-overlap": true,
          "icon-ignore-placement": false,
          "symbol-sort-key": ["get", "sortKey"],
        },
      });
    }
  }

  map.on("style.load", () => {
    styleBaseMap(map, mode);
    addCustomLayers();
  });

  /* ---- zoomed-in venue tap handling (generous touch hitbox) ---- */
  function hitVenue(point) {
    if (!map.getLayer("venue-pins")) return null;
    const pad = 12;
    const feats = map.queryRenderedFeatures(
      [[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]],
      { layers: ["venue-pins", "venue-labels"] },
    );
    if (!feats.length) return null;
    // Prefer the closest pin center to the tap.
    let best = feats[0], bestDist = Infinity;
    for (const f of feats) {
      const p = map.project(f.geometry.coordinates);
      const d = Math.hypot(p.x - point.x, p.y - point.y);
      if (d < bestDist) { bestDist = d; best = f; }
    }
    return best.properties.id;
  }

  map.on("click", (e) => {
    const id = hitVenue(e.point);
    if (id) onVenue(id);
  });
  map.on("mousemove", (e) => {
    map.getCanvas().style.cursor = hitVenue(e.point) ? "pointer" : "";
  });

  /* ---- country discs (promenade-anchored; shown below DISC_MAX_ZOOM) ---- */
  function focusPavilion(p, vs) {
    if (vs.length <= 1) {
      const target = vs[0] ? [vs[0].lng, vs[0].lat] : placeAnchor(p, vs);
      map.flyTo({ center: target, zoom: 18 });
      return;
    }
    const pts = vs.map((v) => [v.lng, v.lat]);
    if (Array.isArray(p.walk)) pts.push(p.walk);
    const lngs = pts.map((c) => c[0]), lats = pts.map((c) => c[1]);
    const bounds = [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
    const cam = map.cameraForBounds(bounds, { padding: 48, maxZoom: 18.2 });
    if (cam) map.flyTo({ center: cam.center, zoom: Math.max(cam.zoom ?? 17.6, DISC_MAX_ZOOM + 0.35) });
    else map.flyTo({ center: placeAnchor(p, vs), zoom: 17.8 });
  }

  const discs = new Map();
  for (const p of countries) {
    const vs = data.venues.filter((v) => v.pavilion === p.id);
    const anchor = placeAnchor(p, vs);
    const node = document.createElement("button");
    node.type = "button"; node.className = "disc" + (p.bonus ? " bonus" : "");
    node.setAttribute("aria-label", p.name);
    node.innerHTML = `<span class="disc-flag"></span><span class="disc-n"></span>`;
    node.querySelector(".disc-flag").textContent = p.flag;
    node.onclick = (e) => { e.stopPropagation(); focusPavilion(p, vs); onPavilion(p.id); };
    discs.set(p.id, { node, marker: new gl.Marker({ element: node }).setLngLat(anchor).addTo(map) });
  }

  const tier = () => container.classList.toggle("zoomed", map.getZoom() >= DISC_MAX_ZOOM);
  map.on("zoom", tier); tier();

  return {
    /** done: Set of pavilion ids with ≥1 drink; counts: Map pavilion -> drinks; venueCounts: Map venue -> drinks */
    update(pr) {
      lastState = pr;
      const { done, skipped, counts } = pr;
      for (const [id, d] of discs) {
        d.node.classList.toggle("done", done.has(id));
        d.node.classList.toggle("skipped", skipped.has(id));
        d.node.classList.toggle("next", id === pr.next);
        d.node.querySelector(".disc-n").textContent = counts.get(id) ? String(counts.get(id)) : "";
      }
      map.getSource("venues")?.setData(buildVenuesGeoJSON());
    },
    flyToVenue(v) { map.flyTo({ center: [v.lng, v.lat], zoom: Math.max(map.getZoom(), 18.1) }); },
    resize() { map.resize(); },
    destroy() { map.remove(); },
  };
}
