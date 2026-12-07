/** Draws the shareable crawl recap (logo, passport, stats, photo grid) on a canvas and returns a JPEG blob. */
const W = 1080, PAD = 56, GAP = 20, COLS = 3, MAX_PHOTOS = 9;
const NAVY = "#122133", PANEL = "#192c43", LINE = "#2c4566", ORANGE = "#dc7c0a", ORANGE_HI = "#f0921f", CREAM = "#faf7ee", MUTED = "#a9b3c4";
const DISPLAY = `"Rockwell", "Roboto Slab", "Clarendon", Georgia, serif`;
const SANS = "system-ui, -apple-system, sans-serif";
const EMOJI = `"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;

const loadImg = (src) => new Promise((res) => {
  const img = new Image();
  img.onload = () => res(img);
  img.onerror = () => res(null); // a missing photo shouldn't sink the whole image
  img.src = src;
});

/** Up to 9 photos, spreading across countries before doubling up on any one. */
export function pickPhotos(checkIns, extra = []) {
  const byPlace = new Map();
  for (const c of checkIns) {
    const urls = [...c.photos, ...extra.filter((x) => x.checkInId === c.id).map((x) => x.url)];
    if (urls.length) byPlace.set(c.pavilion_id, [...(byPlace.get(c.pavilion_id) ?? []), ...urls]);
  }
  const lists = [...byPlace.values()], picked = [];
  for (let round = 0; picked.length < MAX_PHOTOS; round++) {
    let added = false;
    for (const l of lists) if (l[round] && picked.length < MAX_PHOTOS) { picked.push(l[round]); added = true; }
    if (!added) break;
  }
  return picked;
}

function fitText(ctx, text, maxWidth, startPx, font) {
  let px = startPx;
  do { ctx.font = font(px); px -= 2; } while (ctx.measureText(text).width > maxWidth && px > 20);
}

/**
 * @param {{team:string, verdict:string, passport:{flag:string,name:string,state:"done"|"skipped"|"open"}[],
 *          statsLine:string, crewLine:string, photoUrls:string[]}} r
 */
export async function buildShareImage(r) {
  const [logo, ...imgs] = await Promise.all([loadImg("/logo-1024.jpg"), ...r.photoUrls.map(loadImg)]);
  const photos = imgs.filter(Boolean);

  const LOGO = Math.round(W * 0.75);
  const PCOLS = 6, pGap = 14, pCell = Math.floor((W - PAD * 2 - pGap * (PCOLS - 1)) / PCOLS), pH = 132;
  const pRows = Math.ceil(r.passport.length / PCOLS);
  const passH = pRows * pH + (pRows - 1) * pGap;
  const cell = Math.floor((W - PAD * 2 - GAP * (COLS - 1)) / COLS);
  const rows = Math.ceil(photos.length / COLS);
  const gridH = rows ? rows * cell + (rows - 1) * GAP : 0;
  const H = PAD + LOGO + 24 + 80 + 64 + 40 + passH + 40 + 56 + 48 + (rows ? 40 + gridH : 0) + 90;

  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.fillStyle = NAVY; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";

  let y = PAD;
  if (logo) ctx.drawImage(logo, (W - LOGO) / 2, y, LOGO, LOGO);
  y += LOGO + 24;

  ctx.fillStyle = CREAM; fitText(ctx, r.team, W - PAD * 2, 76, (px) => `700 ${px}px ${DISPLAY}`);
  y += 70; ctx.fillText(r.team, W / 2, y);
  ctx.fillStyle = ORANGE_HI; fitText(ctx, r.verdict, W - PAD * 2, 46, (px) => `700 ${px}px ${DISPLAY}`);
  y += 64; ctx.fillText(r.verdict, W / 2, y);
  y += 40;

  // Passport: one tile per country, in walking order.
  r.passport.forEach((p, i) => {
    const row = Math.floor(i / PCOLS), inRow = Math.min(PCOLS, r.passport.length - row * PCOLS);
    const rowW = inRow * pCell + (inRow - 1) * pGap, x0 = (W - rowW) / 2; // center the short last row
    const x = x0 + (i % PCOLS) * (pCell + pGap), ty = y + row * (pH + pGap);
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x, ty, pCell, pH, 18);
    if (p.state === "done") { ctx.fillStyle = "rgba(220,124,10,.18)"; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = ORANGE; ctx.stroke(); }
    else { ctx.fillStyle = PANEL; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = LINE; ctx.setLineDash([8, 6]); ctx.stroke(); ctx.setLineDash([]); }
    ctx.globalAlpha = p.state === "done" ? 1 : 0.3;
    if (p.state !== "done" && "filter" in ctx) ctx.filter = "grayscale(1)";
    ctx.font = `64px ${EMOJI}`; ctx.fillStyle = CREAM;
    ctx.fillText(p.flag, x + pCell / 2, ty + 76);
    ctx.filter = "none";
    ctx.globalAlpha = p.state === "done" ? 1 : 0.55;
    ctx.font = `600 22px ${SANS}`; ctx.fillStyle = p.state === "done" ? CREAM : MUTED;
    ctx.fillText(p.name, x + pCell / 2, ty + 114);
    if (p.state === "skipped") {
      const w = ctx.measureText(p.name).width;
      ctx.fillRect(x + (pCell - w) / 2, ty + 106, w, 2);
    }
    ctx.restore();
  });
  y += passH + 40;

  ctx.fillStyle = CREAM; ctx.font = `700 40px ${SANS}`;
  y += 44; ctx.fillText(r.statsLine, W / 2, y);
  ctx.fillStyle = MUTED; fitText(ctx, r.crewLine, W - PAD * 2, 30, (px) => `500 ${px}px ${SANS}`);
  y += 48; ctx.fillText(r.crewLine, W / 2, y);

  if (rows) {
    y += 40;
    photos.forEach((img, i) => {
      const x = PAD + (i % COLS) * (cell + GAP), py = y + Math.floor(i / COLS) * (cell + GAP);
      const side = Math.min(img.width, img.height); // center-crop to a square
      ctx.save();
      ctx.beginPath(); ctx.roundRect(x, py, cell, cell, 18); ctx.clip();
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, x, py, cell, cell);
      ctx.restore();
    });
    y += gridH;
  }

  ctx.fillStyle = MUTED; ctx.font = `500 26px ${SANS}`;
  ctx.fillText(`EPCOT World Showcase · ${new Date().toLocaleDateString()} · ${self.location.host}`, W / 2, y + 62);

  const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
  if (!blob) throw new Error("Couldn't build the recap image");
  return blob;
}
