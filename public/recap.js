import { el } from "/dom.js";

export const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);
export const money = (cents) => "$" + (cents / 100).toFixed(2);
export const venueLabel = (v, labels) => [labels[v.type] ?? v.type, v.note].filter(Boolean).join(" · ");

function duration(a, b) {
  const m = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** End-of-crawl recap: passport, crew stats, and the full timeline with photos. */
export function renderRecap({ state, data, places, venues, logo, onReopen, pendingPhotos }) {
  const { crawl, check_ins: list } = state;
  const done = new Set(list.map((c) => c.pavilion_id));
  const countries = data.pavilions.filter((p) => done.has(p.id)).length;
  const total = data.pavilions.length;
  const drinks = list.reduce((s, c) => s + c.drinkers.length, 0);
  const spend = list.reduce((s, c) => s + (c.price_cents ?? 0) * c.drinkers.length, 0);
  const rated = list.filter((c) => c.rating).sort((a, b) => b.rating - a.rating);
  const order = [...data.pavilions].sort((a, b) => a.order - b.order);
  if (crawl.direction === "COUNTER_CLOCKWISE") order.reverse();

  const stat = (n, label) => el("div", { class: "stat" }, el("b", {}, n), el("span", {}, label));

  return [
    el("div", { class: "center" }, logo),
    el("h1", { class: "team" }, crawl.team_name),
    el("p", { class: "center recap-verdict" }, countries === total ? "🌍 Made it around the world!" : `Made it to ${countries} of ${total} countries`),
    el("section", { class: "card" },
      el("div", { class: "passport" }, ...order.map((p) => el("div", { class: "stamp" + (done.has(p.id) ? " done" : "") },
        el("span", { class: "stamp-flag" }, p.flag), el("span", { class: "stamp-name" }, p.name.replace("The American Adventure", "America").replace("United Kingdom", "UK"))))),
      el("div", { class: "stats" },
        stat(`${countries}/${total}`, "countries"),
        stat(String(drinks), "drinks"),
        stat(duration(crawl.started_at, crawl.finished_at ?? state.server_now), "on the loop"),
        spend ? stat(money(spend), "spent") : null)),
    rated.length ? el("section", { class: "card" }, el("h2", {}, "Top rated"),
      el("ol", { class: "top" }, ...rated.slice(0, 3).map((c) => el("li", {}, el("b", {}, c.drink_name), " ",
        el("span", { class: "muted small" }, `${places.get(c.pavilion_id)?.flag ?? ""} ${venues.get(c.venue_id)?.name ?? ""}`), " ",
        el("span", { class: "stars-sm" }, stars(c.rating)))))) : null,
    el("section", { class: "card" }, el("h2", {}, "The crew"),
      el("ul", { class: "crew-tally" }, ...crawl.crew.map((name) => {
        const mine = list.filter((c) => c.drinkers.includes(name));
        const n = new Set(mine.map((c) => c.pavilion_id).filter((p) => !places.get(p)?.bonus)).size;
        return el("li", {}, el("span", {}, name, name === crawl.captain_name ? el("span", { class: "tag-captain" }, "CAPTAIN") : null),
          el("span", { class: "muted" }, `${mine.length} drinks · ${n}/${total}`));
      }))),
    el("section", { class: "card" }, el("h2", {}, "The journey"),
      el("ol", { class: "log" }, ...(list.length ? list.map((c) => {
        const photos = [...c.photos, ...pendingPhotos.filter((x) => x.checkInId === c.id).map((x) => x.url)];
        return el("li", {},
          el("div", { class: "log-head" }, el("span", { class: "log-flag" }, places.get(c.pavilion_id)?.flag ?? "🍹"),
            el("div", { class: "grow" }, el("b", {}, c.drink_name),
              el("div", { class: "muted small" }, `${venues.get(c.venue_id)?.name ?? ""} · ${new Date(c.checked_in_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`)),
            c.rating ? el("span", { class: "stars-sm" }, stars(c.rating)) : null),
          el("div", { class: "muted small" }, c.drinkers.join(", ")),
          c.notes ? el("p", { class: "note" }, c.notes) : null,
          photos.length ? el("div", { class: "thumbs big" }, ...photos.map((u) => el("a", { href: u, target: "_blank" }, el("img", { src: u, alt: c.drink_name, loading: "lazy" })))) : null);
      }) : [el("li", { class: "empty" }, "No drinks were logged.")]))),
    el("p", { class: "hint center" }, "Photos are kept for 7 days. Save your favorites!"),
    onReopen ? el("button", { class: "btn big secondary", type: "button", onclick: onReopen }, "Oops, reopen the crawl") : null,
    el("a", { class: "btn big", href: "/new" }, "Start a new crawl"),
  ].filter(Boolean);
}
