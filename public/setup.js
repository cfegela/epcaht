import { el } from "/dom.js";

const MAX_CREW = 6;
const $ = (id) => document.getElementById(id);
const form = $("setup"), crewList = $("crew"), crewName = $("crewName"), msg = $("msg"), go = $("go");
const crew = [];

function renderCrew() {
  const captain = $("captain").value.trim();
  const items = [];
  if (captain) items.push(el("li", {}, el("span", {}, captain), el("span", { class: "tag-captain" }, "CAPTAIN")));
  crew.forEach((name, i) => {
    const rm = el("button", { type: "button", class: "btn ghost small", "aria-label": "Remove " + name }, "Remove");
    rm.onclick = () => { crew.splice(i, 1); renderCrew(); };
    items.push(el("li", {}, el("span", {}, name), rm));
  });
  crewList.replaceChildren(...items);
  $("crewCount").textContent = `(${crew.length + 1}/${MAX_CREW})`;
  const full = crew.length + 1 >= MAX_CREW;
  crewName.disabled = $("addCrew").disabled = full;
  crewName.placeholder = full ? "Crew is full" : "Add a crew member";
}

function addCrew() {
  const name = crewName.value.trim();
  if (!name) return;
  const all = [$("captain").value.trim(), ...crew].map((n) => n.toLowerCase());
  if (all.includes(name.toLowerCase())) { msg.textContent = `${name} is already on the crew.`; return; }
  if (crew.length + 1 >= MAX_CREW) return;
  crew.push(name); crewName.value = ""; msg.textContent = "";
  renderCrew(); crewName.focus();
}

$("addCrew").onclick = addCrew;
crewName.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addCrew(); } });
$("captain").addEventListener("input", renderCrew);
renderCrew();

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (crewName.value.trim()) addCrew(); // a typed-but-not-added name still counts
  go.disabled = true; msg.textContent = "";
  try {
    const res = await fetch("/api/crawls", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        team_name: $("team").value.trim(),
        captain_name: $("captain").value.trim(),
        crew,
        direction: form.querySelector("input[name=direction]:checked").value,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Couldn't start the crawl");
    localStorage.setItem("epcaht:captain:" + data.code, data.captain_token);
    localStorage.setItem("epcaht:last", data.code);
    location.href = "/c/" + data.code;
  } catch (err) {
    msg.textContent = err.message === "Failed to fetch" ? "No connection. Try again in a moment." : err.message;
    go.disabled = false;
  }
});
