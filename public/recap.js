import { el } from "/dom.js";
import { buildShareImage, pickPhotos } from "/share.js";

export const venueLabel = (v, labels) => [labels[v.type] ?? v.type, v.note].filter(Boolean).join(" · ");

const shortName = (n) => n.replace("The American Adventure", "America").replace("United Kingdom", "UK");

/* The share card outlives re-renders (the recap re-renders on every poll), so a built image isn't lost. */
let share = null, latest = null;

function shareCard(code) {
  if (share?.code === code) return share.node;
  if (share?.url) URL.revokeObjectURL(share.url);
  const body = el("div");
  const build = el("button", { class: "btn big", type: "button" }, "🖼️ Create share image");
  share = { code, node: el("section", { class: "card" }, el("h2", {}, "Share it"), body), url: null };
  body.append(build);
  build.onclick = async () => {
    build.disabled = true; build.textContent = "Building…";
    try {
      const blob = await buildShareImage(latest());
      if (share.url) URL.revokeObjectURL(share.url);
      const url = share.url = URL.createObjectURL(blob);
      const name = "drink-around-the-world.jpg";
      const file = new File([blob], name, { type: "image/jpeg" });
      const dl = () => el("a", { href: url, download: name }).click();
      const buttons = [];
      if (navigator.canShare?.({ files: [file] })) {
        buttons.push(el("button", { class: "btn", type: "button", onclick: async () => {
          try { await navigator.share({ files: [file], title: "Drink Around the World", text: latest().verdict }); }
          catch (e) { if (e.name !== "AbortError") dl(); }
        } }, "Share"));
      }
      buttons.push(el("a", { class: "btn secondary", href: url, download: name }, "Download"));
      body.replaceChildren(
        el("img", { class: "share-img", src: url, alt: "Your crawl recap image" }),
        el("div", { class: "share-actions" }, ...buttons),
        el("p", { class: "hint center" }, "Tip: press and hold the image to save it."));
    } catch (e) {
      build.disabled = false; build.textContent = "🖼️ Create share image";
      body.append(el("p", { class: "hint" }, e.message || "Couldn't build the image."));
    }
  };
  return share.node;
}

/** End-of-crawl recap: passport, crew stats, share image, and the drink-by-drink timeline. */
export function renderRecap({ state, data, places, venues, onReopen, pendingPhotos }) {
  const { crawl, check_ins: list } = state;
  const done = new Set(list.map((c) => c.pavilion_id));
  const countries = data.pavilions.filter((p) => done.has(p.id)).length;
  const skipped = new Set((crawl.skipped ?? []).filter((id) => !done.has(id)));
  const total = data.pavilions.length;
  const drinks = list.reduce((s, c) => s + c.drinkers.length, 0);
  const order = [...data.pavilions].sort((a, b) => a.order - b.order);
  if (crawl.direction === "COUNTER_CLOCKWISE") order.reverse();

  const verdict = countries === total ? "🌍 Made it around the world!" : `Made it to ${countries} of ${total} countries`;
  latest = () => ({
    team: crawl.team_name,
    verdict: countries === total ? "Made it around the world!" : `Made it to ${countries} of ${total} countries`,
    passport: order.map((p) => ({ flag: p.flag, name: shortName(p.name), state: done.has(p.id) ? "done" : skipped.has(p.id) ? "skipped" : "open" })),
    statsLine: `${drinks} drink${drinks === 1 ? "" : "s"}${skipped.size ? ` · ${skipped.size} skipped` : ""}`,
    crewLine: crawl.crew.join(" · "),
    photoUrls: pickPhotos(list, pendingPhotos),
  });

  const stat = (n, label) => el("div", { class: "stat" }, el("b", {}, n), el("span", {}, label));

  return [
    el("h1", { class: "recap-title" }, crawl.team_name),
    el("p", { class: "center recap-verdict" }, verdict),
    el("section", { class: "card" },
      el("div", { class: "passport" }, ...order.map((p) => el("div", { class: "stamp" + (done.has(p.id) ? " done" : "") + (skipped.has(p.id) ? " skipped" : "") },
        el("span", { class: "stamp-flag" }, p.flag), el("span", { class: "stamp-name" }, shortName(p.name))))),
      el("div", { class: "stats" },
        stat(`${countries}/${total}`, "countries"),
        stat(String(drinks), "drinks"),
        skipped.size ? stat(String(skipped.size), "skipped") : null)),
    shareCard(crawl.code),
    el("section", { class: "card" }, el("h2", {}, "The crew"),
      el("ul", { class: "crew-tally" }, ...crawl.crew.map((name) => {
        const mine = list.filter((c) => c.drinkers.includes(name));
        const n = new Set(mine.map((c) => c.pavilion_id).filter((p) => !places.get(p)?.bonus)).size;
        return el("li", {}, el("span", {}, name, name === crawl.captain_name ? el("span", { class: "tag-captain" }, "CAPTAIN") : null),
          el("span", { class: "muted" }, `${mine.length} drink${mine.length === 1 ? "" : "s"} · ${n}/${total}`));
      }))),
    el("section", { class: "card" }, el("h2", {}, "The journey"),
      el("ol", { class: "log" }, ...(list.length ? list.map((c) =>
        el("li", {},
          el("div", { class: "log-head" }, el("span", { class: "log-flag" }, places.get(c.pavilion_id)?.flag ?? "🍹"),
            el("div", { class: "grow" }, el("b", {}, c.drink_name),
              el("div", { class: "muted small" }, `${venues.get(c.venue_id)?.name ?? ""} · ${new Date(c.checked_in_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`))),
          el("div", { class: "muted small" }, c.drinkers.join(", ")))
      ) : [el("li", { class: "empty" }, "No drinks were logged.")]))),
    onReopen ? el("button", { class: "btn big secondary", type: "button", onclick: onReopen }, "Oops, reopen the crawl") : null,
    el("a", { class: "btn big", href: "/new" }, "Start a new crawl"),
  ].filter(Boolean);
}
