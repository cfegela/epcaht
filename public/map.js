/* World Showcase map: Mapbox GL JS on a navy-recolored Mapbox style (OSM data underneath). */
const GL_VERSION = "v3.9.0";
const DEFAULT_VIEW = [[-81.5540, 28.3664], [-81.5455, 28.3725]]; // the whole World Showcase loop
const DISC_MAX_ZOOM = 17; // below: one progress disc per country; at/above: individual venue pins
const C = { navy: "#101d2e", land: "#14243a", park: "#173029", water: "#1d3d5f", building: "#1f3452", road: "#2b4468", path: "#33507a", text: "#d9d2bd" };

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

const centroid = (vs) => [vs.reduce((s, v) => s + v.lng, 0) / vs.length, vs.reduce((s, v) => s + v.lat, 0) / vs.length];

/** Map button that returns to the whole-loop view. */
function resetControl(onReset) {
  let box;
  return {
    onAdd() {
      box = document.createElement("div");
      box.className = "mapboxgl-ctrl mapboxgl-ctrl-group";
      const b = document.createElement("button");
      b.type = "button"; b.className = "reset-view"; b.title = "Show the whole World Showcase";
      b.setAttribute("aria-label", "Reset map view");
      b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
      b.onclick = onReset;
      box.append(b);
      return box;
    },
    onRemove() { box.remove(); },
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
  map.addControl(resetControl(() => map.fitBounds(DEFAULT_VIEW, { padding: 0 })), "top-right");

  map.on("style.load", () => recolor(map));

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
    update({ done, skipped, counts, venueCounts, next }) {
      for (const [id, d] of discs) {
        d.node.classList.toggle("done", done.has(id));
        d.node.classList.toggle("skipped", skipped.has(id));
        d.node.classList.toggle("next", id === next);
        d.node.querySelector(".disc-n").textContent = counts.get(id) ? String(counts.get(id)) : "";
      }
      for (const [id, p] of pins) p.node.classList.toggle("done", (venueCounts.get(id) ?? 0) > 0);
    },
    flyToVenue(v) { map.flyTo({ center: [v.lng, v.lat], zoom: Math.max(map.getZoom(), 17.8) }); },
    resize() { map.resize(); },
    destroy() { map.remove(); },
  };
}
