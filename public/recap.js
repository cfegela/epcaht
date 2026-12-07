import { el } from "/dom.js";

export const venueLabel = (v, labels) => [labels[v.type] ?? v.type, v.note].filter(Boolean).join(" · ");

/** End-of-crawl recap: passport, crew stats, and the full timeline with photos. */
export function renderRecap({ state, data, places, venues, onReopen, pendingPhotos }) {
  const { crawl, check_ins: list } = state;
  const done = new Set(list.map((c) => c.pavilion_id));
  const countries = data.pavilions.filter((p) => done.has(p.id)).length;
  const skipped = new Set((crawl.skipped ?? []).filter((id) => !done.has(id)));
  const total = data.pavilions.length;
  const drinks = list.reduce((s, c) => s + c.drinkers.length, 0);
  const order = [...data.pavilions].sort((a, b) => a.order - b.order);
  if (crawl.direction === "COUNTER_CLOCKWISE") order.reverse();

  const stat = (n, label) => el("div", { class: "stat" }, el("b", {}, n), el("span", {}, label));

  return [
    el("h1", { class: "recap-title" }, crawl.team_name),
    el("p", { class: "center recap-verdict" }, countries === total ? "🌍 Made it around the world!" : `Made it to ${countries} of ${total} countries`),
    el("section", { class: "card" },
      el("div", { class: "passport" }, ...order.map((p) => el("div", { class: "stamp" + (done.has(p.id) ? " done" : "") + (skipped.has(p.id) ? " skipped" : "") },
        el("span", { class: "stamp-flag" }, p.flag), el("span", { class: "stamp-name" }, p.name.replace("The American Adventure", "America").replace("United Kingdom", "UK"))))),
      el("div", { class: "stats" },
        stat(`${countries}/${total}`, "countries"),
        stat(String(drinks), "drinks"),
        skipped.size ? stat(String(skipped.size), "skipped") : null)),
    el("section", { class: "card" }, el("h2", {}, "The crew"),
      el("ul", { class: "crew-tally" }, ...crawl.crew.map((name) => {
        const mine = list.filter((c) => c.drinkers.includes(name));
        const n = new Set(mine.map((c) => c.pavilion_id).filter((p) => !places.get(p)?.bonus)).size;
        return el("li", {}, el("span", {}, name, name === crawl.captain_name ? el("span", { class: "tag-captain" }, "CAPTAIN") : null),
          el("span", { class: "muted" }, `${mine.length} drink${mine.length === 1 ? "" : "s"} · ${n}/${total}`));
      }))),
    el("section", { class: "card" }, el("h2", {}, "The journey"),
      el("ol", { class: "log" }, ...(list.length ? list.map((c) => {
        const photos = [...c.photos, ...pendingPhotos.filter((x) => x.checkInId === c.id).map((x) => x.url)];
        return el("li", {},
          el("div", { class: "log-head" }, el("span", { class: "log-flag" }, places.get(c.pavilion_id)?.flag ?? "🍹"),
            el("div", { class: "grow" }, el("b", {}, c.drink_name),
              el("div", { class: "muted small" }, `${venues.get(c.venue_id)?.name ?? ""} · ${new Date(c.checked_in_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`))),
          el("div", { class: "muted small" }, c.drinkers.join(", ")),
          photos.length ? el("div", { class: "thumbs big" }, ...photos.map((u) => el("a", { href: u, target: "_blank" }, el("img", { src: u, alt: c.drink_name, loading: "lazy" })))) : null);
      }) : [el("li", { class: "empty" }, "No drinks were logged.")]))),
    list.some((c) => c.photos.length) || pendingPhotos.length
      ? el("p", { class: "hint center" }, "Photos are kept for 7 days. Save your favorites!") : null,
    onReopen ? el("button", { class: "btn big secondary", type: "button", onclick: onReopen }, "Oops, reopen the crawl") : null,
    el("a", { class: "btn big", href: "/new" }, "Start a new crawl"),
  ].filter(Boolean);
}
