import { el } from "/dom.js";
import { createMap } from "/map.js";
import { createUploader } from "/photo.js";
import { renderRecap, venueLabel } from "/recap.js";

const code = (location.pathname.split("/")[2] || "").toUpperCase();
const capKey = "epcaht:captain:" + code, qKey = "epcaht:queue:" + code, passKey = "epcaht:passes:" + code;
const app = document.getElementById("app");
const GEOFENCE_M = 40;

// A "captain link" (#t=TOKEN) hands the Captain role to another phone; strip it from the URL right away.
const hashTok = location.hash.match(/[#&]t=([A-Za-z0-9_-]{20,})/);
if (hashTok) {
  localStorage.setItem(capKey, hashTok[1]);
  history.replaceState(null, "", location.pathname);
}
const token = () => localStorage.getItem(capKey);

let data, venues, places, state = null, view = null, map = null, lastPos = null, pollTimer = null, polling = false, flushing = false;
const refs = {};

/* ---------- offline check-in queue (localStorage) ---------- */
const queue = {
  list: () => JSON.parse(localStorage.getItem(qKey) || "[]"),
  save: (l) => localStorage.setItem(qKey, JSON.stringify(l)),
  push(item) { this.save([...this.list(), item]); },
  remove(id) { this.save(this.list().filter((x) => x.id !== id)); },
  has(id) { return this.list().some((x) => x.id === id); },
};

/* "Moving on" from a country (or skipping it) is also queued, so it works in dead zones.
   Each op is { pavilion_id, passed }; the server stores the resulting set in crawls.skipped. */
const passes = {
  list: () => JSON.parse(localStorage.getItem(passKey) || "[]"),
  save: (l) => localStorage.setItem(passKey, JSON.stringify(l)),
  push(op) { this.save([...this.list(), op]); },
  shift() { this.save(this.list().slice(1)); },
};

const uploader = createUploader({
  code, getToken: token, isQueued: (id) => queue.has(id),
  onChange: async () => { pendingPhotos = await uploader.pending(); render(); }, onUploaded: () => poll(), onRejected: (m) => toast(m),
});
let pendingPhotos = [];

const api = (path, opts = {}) => fetch("/api/crawls/" + code + path, {
  ...opts, headers: { "content-type": "application/json", ...(token() ? { authorization: "Bearer " + token() } : {}), ...opts.headers },
});
const isCaptain = () => !!state?.is_captain;
const active = () => state?.crawl.status === "active";

/* ---------- derived state ---------- */
function checkIns() {
  const server = state?.check_ins ?? [];
  const ids = new Set(server.map((c) => c.id));
  const queued = isCaptain() ? queue.list().filter((q) => !ids.has(q.id)).map((q) => ({ ...q, pavilion_id: venues.get(q.venue_id)?.pavilion, photos: [], queued: true })) : [];
  return [...server, ...queued].sort((a, b) => a.checked_in_at.localeCompare(b.checked_in_at));
}

/** Countries in this crew's walking order, with the bonus outpost slotted in where it sits on the loop. */
function route() {
  const list = [];
  for (const p of [...data.pavilions].sort((a, b) => a.order - b.order)) {
    list.push(p);
    for (const b of data.bonus_stops) if (b.after === p.id) list.push({ ...b, flag: "⭐", bonus: true });
  }
  return state.crawl.direction === "COUNTER_CLOCKWISE" ? list.reverse() : list;
}

/** Countries the Captain has moved on from (or skipped): server state plus any queued ops. */
function passedSet() {
  const set = new Set(state.crawl.skipped ?? []);
  if (isCaptain()) for (const op of passes.list()) op.passed ? set.add(op.pavilion_id) : set.delete(op.pavilion_id);
  return set;
}

function progress(list = checkIns()) {
  const counts = new Map(), venueCounts = new Map();
  for (const c of list) {
    counts.set(c.pavilion_id, (counts.get(c.pavilion_id) ?? 0) + 1);
    venueCounts.set(c.venue_id, (venueCounts.get(c.venue_id) ?? 0) + 1);
  }
  const done = new Set(counts.keys());
  // The crew stays in a country until the Captain moves on, so they can stamp more than one drink there.
  // "Skipped" = moved on without a drink; a drink logged there later still stamps it.
  const passed = passedSet();
  const skipped = new Set([...passed].filter((id) => !done.has(id)));
  const countries = data.pavilions.filter((p) => done.has(p.id)).length;
  const open = route().filter((p) => !p.bonus && !passed.has(p.id));
  const next = open[0]?.id ?? null;      // the current country
  const after = open[1]?.id ?? null;     // where "Move on" goes
  return { counts, venueCounts, done, passed, skipped, countries, next, after, total: data.pavilions.length };
}

/* ---------- screens ---------- */

function showMessage(text) {
  view = "message"; clearTimeout(pollTimer);
  app.replaceChildren(el("h1", { class: "message-title" }, text), el("p", { class: "center" }, el("a", { href: "/" }, "Back home")));
}

function showCrawl() {
  view = "crawl";
  refs.banner = el("div", { class: "banner", hidden: "" }, "Offline. Drinks are saved on this phone and will sync.");
  refs.title = el("h1", { class: "team" });
  refs.sub = el("p", { class: "sub" });
  refs.ring = el("div", { class: "ring", role: "img" });
  refs.mapEl = el("div", { class: "map" });
  refs.next = el("section", { class: "card next-card" });
  refs.passport = el("div", { class: "passport" });
  refs.log = el("ol", { class: "log" });
  refs.crew = el("ul", { class: "crew-tally" });
  refs.footer = el("div");
  app.replaceChildren(
    refs.banner,
    el("header", { class: "topbar" }, el("div", { class: "grow" }, refs.title, refs.sub), refs.ring),
    refs.mapEl,
    refs.next,
    el("section", { class: "card" }, el("h2", {}, "Passport"), refs.passport,
      el("p", { class: "hint" }, "One drink per country stamps it. Visit as many stops as you like.")),
    el("section", { class: "card" }, el("h2", {}, "Drinks log"), refs.log),
    el("section", { class: "card" }, el("h2", {}, "Crew"), refs.crew),
    shareCard(),
    refs.footer,
  );
  loadMap();
}

async function loadMap() {
  const cfg = await fetch("/api/config").then((r) => r.json()).catch(() => ({}));
  if (!cfg.mapbox_token) { refs.mapEl.replaceChildren(el("p", { class: "map-fallback" }, "Map unavailable right now. Everything else works.")); return; }
  try {
    map = await createMap(refs.mapEl, {
      data, token: cfg.mapbox_token,
      onPavilion: (id) => openPavilion(id),
      onVenue: (id) => openPavilion(venues.get(id).pavilion, id),
      onPosition: (pos) => { lastPos = pos; },
    });
    render();
  } catch { refs.mapEl.replaceChildren(el("p", { class: "map-fallback" }, "Map couldn't load. Check your connection.")); }
}

function render() {
  if (view === "crawl") renderCrawl();
}

function renderCrawl() {
  const list = checkIns(), pr = progress(list), { crawl } = state;
  refs.title.textContent = crawl.team_name;
  refs.sub.textContent = `Captain ${crawl.captain_name} · ${crawl.direction === "CLOCKWISE" ? "🇲🇽 → 🇨🇦" : "🇨🇦 → 🇲🇽"} · ${crawl.code}`;
  refs.ring.style.setProperty("--p", pr.countries / pr.total);
  refs.ring.setAttribute("aria-label", `${pr.countries} of ${pr.total} countries`);
  refs.ring.replaceChildren(el("b", {}, String(pr.countries)), el("small", {}, "/" + pr.total));
  map?.update(pr);

  // Next up
  const nextP = pr.next && places.get(pr.next);
  if (nextP) {
    const captain = isCaptain() && active();
    const here = pr.counts.get(nextP.id) ?? 0;
    const afterP = pr.after && places.get(pr.after);
    let kids;
    if (here) {
      // Stamped: stay here for more drinks until the Captain moves on.
      kids = [el("p", { class: "eyebrow" }, "You're in"),
        el("h2", { class: "next-name" }, `${nextP.flag} ${nextP.name}`),
        el("p", { class: "stamped-line" }, `✓ Stamped · ${here} drink${here === 1 ? "" : "s"} here`),
        captain ? (afterP
          ? el("button", { class: "btn big", type: "button", onclick: () => setPassed(nextP, true) }, `Move on to ${afterP.flag} ${short(afterP.name)}`)
          : el("button", { class: "btn big", type: "button", onclick: finish }, "Finish the Crawl")) : null,
        captain ? el("button", { class: "btn big secondary", type: "button", onclick: () => openPavilion(nextP.id) }, `Log another drink in ${short(nextP.name)}`) : null];
    } else {
      kids = [el("p", { class: "eyebrow" }, pr.countries || pr.passed.size ? "Next stop" : "First stop"),
        el("h2", { class: "next-name" }, `${nextP.flag} ${nextP.name}`),
        captain ? el("button", { class: "btn big", type: "button", onclick: () => openPavilion(nextP.id) }, `Log a drink in ${nextP.name}`) : null,
        captain ? el("button", { class: "btn ghost small skip-link", type: "button", onclick: () => setPassed(nextP, true) }, `Skip ${short(nextP.name)}`) : null];
    }
    refs.next.replaceChildren(...kids.filter(Boolean));
  } else {
    const all = pr.countries === pr.total;
    refs.next.replaceChildren(...[el("p", { class: "eyebrow" }, all ? "🌍 Around the world!" : "🌍 Loop complete"),
      el("h2", { class: "next-name" }, all ? "All 11 countries stamped" : `${pr.countries} stamped · ${pr.skipped.size} skipped`),
      isCaptain() && active() ? el("button", { class: "btn big", type: "button", onclick: finish }, "Finish the Crawl") : null].filter(Boolean));
  }

  // Passport stamps, in walking order
  refs.passport.replaceChildren(...route().map((p) => el("button", {
    type: "button", class: "stamp" + (pr.done.has(p.id) ? " done" : "") + (pr.skipped.has(p.id) ? " skipped" : "") + (p.bonus ? " bonus" : "") + (p.id === pr.next ? " next" : ""),
    onclick: () => openPavilion(p.id), "aria-label": `${p.name}${pr.done.has(p.id) ? ", stamped" : pr.skipped.has(p.id) ? ", skipped" : ""}`,
  }, el("span", { class: "stamp-flag" }, p.flag), el("span", { class: "stamp-name" }, p.bonus ? "Bonus" : short(p.name)),
    pr.counts.get(p.id) ? el("span", { class: "stamp-n" }, String(pr.counts.get(p.id))) : null)));

  // Drinks log, newest first
  refs.log.replaceChildren(...(list.length ? [...list].reverse().map(logItem) : [el("li", { class: "empty" }, isCaptain() ? "No drinks yet. Tap a country to log the first one." : "No drinks yet.")]));

  // Crew tally
  refs.crew.replaceChildren(...crawl.crew.map((name) => {
    const mine = list.filter((c) => c.drinkers.includes(name));
    const countries = new Set(mine.map((c) => c.pavilion_id).filter((p) => !places.get(p)?.bonus)).size;
    return el("li", {}, el("span", {}, name, name === crawl.captain_name ? el("span", { class: "tag-captain" }, "CAPTAIN") : null),
      el("span", { class: "muted" }, `${mine.length} drink${mine.length === 1 ? "" : "s"} · ${countries}/11`));
  }));

  refs.banner.hidden = navigator.onLine && !queue.list().length && !passes.list().length;
  if (!navigator.onLine) refs.banner.textContent = "Offline. Drinks are saved on this phone and will sync.";
  else if (queue.list().length || passes.list().length) refs.banner.textContent = "Syncing…";

  refs.footer.replaceChildren(...(isCaptain() && active() && pr.next
    ? [el("button", { class: "btn big secondary", type: "button", onclick: finish }, "End the crawl early")]
    : []));
}

const short = (n) => n.replace("The American Adventure", "America").replace("United Kingdom", "UK");

function logItem(c) {
  const v = venues.get(c.venue_id), p = places.get(c.pavilion_id);
  const photos = [...c.photos.map((u) => ({ url: u })), ...pendingPhotos.filter((x) => x.checkInId === c.id).map((x) => ({ url: x.url, pending: true }))];
  return el("li", {},
    el("div", { class: "log-head" }, el("span", { class: "log-flag" }, p?.flag ?? "🍹"),
      el("div", { class: "grow" }, el("b", {}, c.drink_name), el("div", { class: "muted small" }, `${v?.name ?? c.venue_id} · ${time(c.checked_in_at)}${c.queued ? " · not synced yet" : ""}`))),
    el("div", { class: "muted small" }, c.drinkers.join(", ")),
    photos.length ? el("div", { class: "thumbs" }, ...photos.map((ph) => el("a", { href: ph.url, target: "_blank", class: ph.pending ? "pending" : "" }, el("img", { src: ph.url, alt: c.drink_name, loading: "lazy" })))) : null,
    isCaptain() && active() ? el("div", { class: "log-actions" },
      photoButton(c.id),
      el("button", { class: "btn ghost small", type: "button", onclick: () => removeCheckIn(c) }, "Delete")) : null,
  );
}

function photoButton(checkInId) {
  const input = el("input", { type: "file", accept: "image/*", hidden: "" });
  input.onchange = async () => {
    const f = input.files[0]; if (!f) return;
    try { await uploader.add(checkInId, f); } catch (e) { toast(e.message); }
  };
  return el("label", { class: "btn ghost small" }, "📷 Add photo", input);
}

function shareCard() {
  const link = `${location.origin}/c/${code}`;
  const input = el("input", { readonly: "", value: link, "aria-label": "Follow-along link" });
  const copy = el("button", { class: "btn", type: "button" }, "Copy");
  copy.onclick = () => copyText(link, copy, input);
  const kids = [el("h2", {}, "Crew follow-along"),
    el("p", { class: "hint flush" }, "Anyone with this link can watch the map and drinks log live. Only the Captain can log drinks."),
    el("div", { class: "invite" }, input, copy), qrSvg(link)];
  if (state?.is_captain) {
    const capLink = `${link}#t=${token()}`;
    const b = el("button", { class: "btn ghost small", type: "button" }, "Copy Captain link (hand off to another phone)");
    b.onclick = () => copyText(capLink, b);
    kids.push(el("details", { class: "handoff" }, el("summary", {}, "Phone dying?"),
      el("p", { class: "hint" }, "Open this link on another phone to make it the Captain's phone too. Keep it private: whoever has it can log drinks."), b));
  }
  return el("section", { class: "card" }, ...kids);
}

async function copyText(text, btn, input) {
  const label = btn.textContent;
  try { await navigator.clipboard.writeText(text); btn.textContent = "Copied!"; } catch { input?.select(); }
  setTimeout(() => (btn.textContent = label), 1500);
}

function qrSvg(text) {
  const box = el("div", { class: "qr", role: "img", "aria-label": "QR code for the follow-along link" });
  try {
    const qr = qrcode(0, "M"); qr.addData(text); qr.make();
    const n = qr.getModuleCount(); let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `-2 -2 ${n + 4} ${n + 4}`); svg.setAttribute("shape-rendering", "crispEdges");
    const path = document.createElementNS(NS, "path"); path.setAttribute("d", d); path.setAttribute("fill", "#101d2e");
    svg.append(path); box.append(svg);
  } catch { return null; }
  return box;
}

/* ---------- modals ---------- */
function modal(...kids) {
  document.querySelector("dialog.modal")?.remove();
  const close = el("button", { class: "sheet-close", type: "button", "aria-label": "Close" }, "✕");
  const d = el("dialog", { class: "modal" }, close, ...kids);
  close.onclick = () => d.close();
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); }); // tap the backdrop
  document.body.append(d);
  d.showModal();
  return d;
}

const TYPE_LABEL = { KIOSK: "Kiosk", WALK_UP: "Walk-up", LOUNGE: "Bar / lounge", TABLE_SERVICE: "Table service · reservation" };

function openPavilion(pid, focusVenue) {
  const p = places.get(pid); if (!p) return;
  const list = checkIns().filter((c) => c.pavilion_id === pid);
  const vs = data.venues.filter((v) => v.pavilion === pid);
  const canLog = isCaptain() && active();
  const isSkipped = !list.length && passedSet().has(pid);
  const status = p.bonus ? "Bonus stop. Doesn't count toward the 11, but it's on the way."
    : list.length ? `Stamped ✓ · ${list.length} drink${list.length > 1 ? "s" : ""} here`
    : isSkipped ? "Skipped. Log a drink here anytime to stamp it." : "Not stamped yet";
  // Skipping only makes sense for a country that isn't stamped yet.
  const skipBtn = canLog && !p.bonus && !list.length
    ? el("button", { class: "btn secondary skip-btn", type: "button", onclick: () => { d.close(); setPassed(p, !isSkipped); } }, isSkipped ? `Un-skip ${short(p.name)}` : `Skip ${short(p.name)}`)
    : null;
  const d = modal(
    el("h2", { class: "sheet-title" }, `${p.flag} ${p.name}`),
    el("p", { class: "hint flush" }, status),
    el("ul", { class: "venues" }, ...vs.map((v) => {
      const n = list.filter((c) => c.venue_id === v.id).length;
      return el("li", { class: v.id === focusVenue ? "focus" : "" },
        el("div", { class: "grow" }, el("b", {}, v.name, n ? el("span", { class: "done-mark" }, ` ✓${n > 1 ? n : ""}`) : null),
          el("div", { class: "muted small" }, venueLabel(v, TYPE_LABEL))),
        canLog ? el("button", { class: "btn small", type: "button", onclick: () => { d.close(); openCheckIn(v.id); } }, "Log drink") : null);
    })),
    skipBtn,
  );
  if (focusVenue) {
    d.querySelector("li.focus")?.scrollIntoView({ block: "nearest" });
    map?.flyToVenue(venues.get(focusVenue));
  }
}

function haversine(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function openCheckIn(venueId) {
  const v = venues.get(venueId), p = places.get(v.pavilion), crew = state.crawl.crew;
  const kind = el("div", { class: "chips", role: "radiogroup", "aria-label": "Drink" },
    ...["Beer", "Wine", "Cocktail"].map((k) => el("label", {}, el("input", { type: "radio", name: "drink-kind", value: k }), el("span", {}, k))));
  const who = el("div", { class: "chips" }, ...crew.map((n) => el("label", {}, el("input", { type: "checkbox", value: n }), el("span", {}, n))));
  const photo = el("input", { type: "file", accept: "image/*", capture: "environment", class: "visually-hidden" });
  const photoLabel = el("span", {}, "📷 Snap it");
  const photoPrev = el("div", { class: "thumbs" });
  photo.onchange = () => {
    const f = photo.files[0];
    photoLabel.textContent = f ? "📷 Retake" : "📷 Snap it";
    photoPrev.replaceChildren(...(f ? [el("img", { src: URL.createObjectURL(f), alt: "Photo preview" })] : []));
  };
  const msg = el("p", { class: "hint", role: "status" });

  let fence = null;
  if (lastPos && Date.now() - lastPos.timestamp < 3 * 60_000) {
    const m = haversine({ lat: lastPos.coords.latitude, lng: lastPos.coords.longitude }, v);
    if (m > GEOFENCE_M) fence = el("p", { class: "fence" }, `📍 GPS puts you about ${m < 1000 ? Math.round(m / 10) * 10 + " m" : (m / 1609).toFixed(1) + " mi"} from here. GPS gets fuzzy around the pavilions, so log it anyway if you're here.`);
  }

  const save = el("button", { class: "btn big", type: "submit" }, "Cheers! Log it");
  const form = el("form", { class: "checkin" },
    el("fieldset", {}, el("legend", {}, "Drink"), kind),
    el("fieldset", {}, el("legend", {}, "Who's drinking?"), who),
    el("div", {}, el("span", { class: "label-text" }, "Photo"), el("label", { class: "btn secondary photo-pick" }, photoLabel, photo)),
    photoPrev,
    fence, save, msg);

  const d = modal(el("p", { class: "eyebrow" }, `${p.flag} ${p.name}`), el("h2", { class: "sheet-title" }, v.name), form);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const drinkName = kind.querySelector("input:checked")?.value;
    if (!drinkName) { msg.textContent = "Pick beer, wine or cocktail."; return; }
    const drinkers = [...who.querySelectorAll("input:checked")].map((x) => x.value);
    if (!drinkers.length) { msg.textContent = "Pick at least one crew member."; return; }
    save.disabled = true;
    const item = {
      id: crypto.randomUUID(), venue_id: v.id, drink_name: drinkName, drinkers,
      checked_in_at: new Date().toISOString(),
    };
    const wasNew = !progress().done.has(v.pavilion);
    queue.push(item);
    if (photo.files[0]) await uploader.add(item.id, photo.files[0]).catch((err) => toast(err.message));
    d.close();
    render();
    if (wasNew && !p.bonus) toast(`${p.flag} ${p.name} stamped!`);
    flushQueue();
  });
}

async function removeCheckIn(c) {
  if (!confirm(`Delete "${c.drink_name}"?`)) return;
  if (c.queued) { queue.remove(c.id); await uploader.discard(c.id); render(); return; }
  const res = await api(`/check-ins/${c.id}`, { method: "DELETE" }).catch(() => null);
  if (!res?.ok) { toast("Couldn't delete. You need a connection for that."); return; }
  await uploader.discard(c.id);
  poll();
}

/** Move on from / skip a country (passed = true), or put it back on the route (false). Works offline. */
function setPassed(p, passed) {
  const stamped = progress().done.has(p.id);
  passes.push({ pavilion_id: p.id, passed });
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
  toast(!passed ? `${p.flag} ${p.name} is back on the route` : stamped ? "Onward! 🚶" : `${p.flag} ${p.name} skipped`);
  flushQueue();
}

async function finish() {
  const pr = progress();
  const msg = pr.countries < pr.total
    ? `End the crawl at ${pr.countries}/${pr.total} countries? You can reopen it from the recap.`
    : "Finish the crawl and see the recap?";
  if (!confirm(msg)) return;
  await flushQueue();
  if (queue.list().length || passes.list().length) { toast("Some drinks haven't synced yet. Try again with a connection."); return; }
  const res = await api("/finish", { method: "POST", body: "{}" }).catch(() => null);
  if (!res?.ok) { toast("Couldn't reach the server. Try again in a moment."); return; }
  poll();
}

async function reopen() {
  const res = await api("/finish", { method: "POST", body: JSON.stringify({ finished: false }) }).catch(() => null);
  if (!res?.ok) { toast("Couldn't reach the server."); return; }
  poll();
}

let toastTimer;
function toast(text) {
  let t = document.querySelector(".toast");
  if (!t) { t = el("div", { class: "toast", role: "status" }); document.body.append(t); }
  t.textContent = text; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
}

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/* ---------- sync ---------- */
async function flushQueue() {
  if (!token()) return poll(); // followers have nothing to sync
  if (flushing) return;
  flushing = true;
  try {
    for (const item of queue.list()) {
      let res;
      try { res = await api("/check-ins", { method: "POST", body: JSON.stringify(item) }); } catch { break; }
      if (res.ok) queue.remove(item.id);
      else if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        const m = (await res.json().catch(() => ({}))).error;
        queue.remove(item.id); await uploader.discard(item.id);
        toast(`"${item.drink_name}" couldn't be saved: ${m || "rejected"}`);
      } else break;
    }
    for (const op of passes.list()) {
      let res;
      try { res = await api("/skip", { method: "POST", body: JSON.stringify({ pavilion_id: op.pavilion_id, skipped: op.passed }) }); } catch { break; }
      if (res.ok) { state.crawl.skipped = (await res.json()).skipped; passes.shift(); }
      else if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) passes.shift(); // finished crawl etc.
      else break;
    }
  } finally { flushing = false; }
  await uploader.flush();
  await poll();
}

async function poll() {
  if (polling) return;
  polling = true; clearTimeout(pollTimer);
  try {
    const res = await api("");
    if (res.status === 404) return showMessage("Crawl not found");
    if (!res.ok) throw new Error("bad status " + res.status);
    state = await res.json();
    if (!state.is_captain && token()) { localStorage.removeItem(capKey); } // stale token from an old crawl with this code
    pendingPhotos = await uploader.pending();
    const want = state.crawl.status === "finished" ? "recap" : "crawl";
    if (view !== want) {
      map?.destroy(); map = null;
      if (want === "crawl") showCrawl();
      else { view = "recap"; window.scrollTo(0, 0); }
    }
    if (view === "recap") app.replaceChildren(...renderRecap({ state, data, places, venues, onReopen: isCaptain() ? reopen : null, pendingPhotos }));
    else render();
  } catch (err) {
    console.error("poll failed", err);
    if (refs.banner && view === "crawl") { refs.banner.hidden = false; refs.banner.textContent = "Offline. Drinks are saved on this phone and will sync."; }
  } finally {
    polling = false;
    if (!document.hidden && view !== "message") pollTimer = setTimeout(poll, isCaptain() ? 30_000 : 10_000);
  }
}

document.addEventListener("visibilitychange", () => { if (document.hidden) clearTimeout(pollTimer); else flushQueue(); });
addEventListener("online", () => flushQueue());
addEventListener("offline", () => render());

/* ---------- boot ---------- */
(async () => {
  if (!/^[A-Z0-9]{4}$/.test(code)) return showMessage("That crawl link doesn't look right");
  try { data = await fetch("/data/venues.json").then((r) => r.json()); }
  catch { return showMessage("Couldn't load. Check your connection."); }
  venues = new Map(data.venues.map((v) => [v.id, v]));
  places = new Map([...data.pavilions.map((p) => [p.id, p]), ...data.bonus_stops.map((b) => [b.id, { ...b, flag: "⭐", bonus: true }])]);
  flushQueue();
})();
