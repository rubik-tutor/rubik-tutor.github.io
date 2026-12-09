/*
 * app_logic.js — the web app's DOM-free logic, unit-tested under Node.
 *
 * Keeping these helpers free of `document` is what makes them testable without a
 * browser: move history (undo/redo), the unfolded-net layout for the colour editor,
 * the top-view picture of a last-layer case, small facelet utilities and the skins.
 */
"use strict";

const FACE_ORDER = "URFDLB";

/** The move that undoes `token`: R -> R', R' -> R, R2 -> R2. */
function invertToken(token) {
  if (token.endsWith("'")) return token.slice(0, -1);
  if (token.endsWith("2")) return token;
  return token + "'";
}

/** Undo/redo history of moves, like a text editor's. `invert` undoes one move (puzzles differ). */
class MoveHistory {
  constructor(invert = invertToken) { this.invert = invert; this.done = []; this.undone = []; }
  /** A new move clears the redo stack (as in every editor). */
  push(token) { this.done.push(token); this.undone = []; }
  /** Returns the move to *apply* in order to undo, or null. */
  undo() {
    if (!this.done.length) return null;
    const t = this.done.pop();
    this.undone.push(t);
    return this.invert(t);
  }
  /** Returns the move to apply in order to redo, or null. */
  redo() {
    if (!this.undone.length) return null;
    const t = this.undone.pop();
    this.done.push(t);
    return t;
  }
  clear() { this.done = []; this.undone = []; }
  get moves() { return [...this.done]; }
}

/**
 * Where each of the 54 stickers sits in the unfolded net (cell coordinates):
 *        U
 *      L F R B
 *        D
 */
function netLayout() {
  const origin = { U: [3, 0], L: [0, 3], F: [3, 3], R: [6, 3], B: [9, 3], D: [3, 6] };
  const cells = [];
  for (let f = 0; f < 6; f++) {
    const [ox, oy] = origin[FACE_ORDER[f]];
    for (let i = 0; i < 9; i++) cells.push({ index: 9 * f + i, x: ox + (i % 3), y: oy + Math.floor(i / 3), center: i === 4 });
  }
  return cells;
}

/**
 * Index of the step whose next move is number `cursor` (0-based) of the whole solution,
 * or null once every move is done. Steps without moves are skipped: they are never
 * "being played".
 */
function stepAtCursor(steps, cursor) {
  let start = 0;
  for (let i = 0; i < steps.length; i++) {
    const end = start + steps[i].moves.length;
    if (cursor < end) return i;
    start = end;
  }
  return null;
}

/** How many stickers of each colour (a valid cube has 9 of each). */
function colorCounts(facelets) {
  const counts = Object.fromEntries([...FACE_ORDER].map((c) => [c, 0]));
  for (const c of facelets) if (c in counts) counts[c]++;
  return counts;
}

/** The face (in the current orientation) whose centre shows colour letter `color`. */
function faceOfColor(facelets, color) {
  for (let f = 0; f < 6; f++) if (facelets[9 * f + 4] === color) return FACE_ORDER[f];
  return null;
}

/**
 * SVG of the last layer seen from above, with the top row of each side face around
 * it — the picture cubers use to recognise OLL/PLL cases.
 */
function topViewSVG(facelets, colors, size = 120) {
  const face = (name) => facelets.slice(9 * FACE_ORDER.indexOf(name), 9 * FACE_ORDER.indexOf(name) + 9);
  const [U, F, R, B, L] = ["U", "F", "R", "B", "L"].map(face);
  const c = size / 5.6, gap = c * 0.08, thin = c * 0.42, off = (size - 3 * c) / 2;
  const rects = [];
  const rect = (x, y, w, h, letter) =>
    rects.push(`<rect x="${(x + gap).toFixed(1)}" y="${(y + gap).toFixed(1)}" width="${(w - 2 * gap).toFixed(1)}" ` +
               `height="${(h - 2 * gap).toFixed(1)}" rx="${(c * 0.12).toFixed(1)}" fill="${colors[letter] || "#888"}" ` +
               `stroke="rgba(0,0,0,.28)" stroke-width="0.8" data-f="${letter}"/>`);
  for (let i = 0; i < 9; i++) rect(off + (i % 3) * c, off + Math.floor(i / 3) * c, c, c, U[i]);
  for (let k = 0; k < 3; k++) {
    rect(off + k * c, off - thin - gap, c, thin, B[2 - k]);        // back row, seen from above
    rect(off + k * c, off + 3 * c + gap, c, thin, F[k]);           // front row
    rect(off - thin - gap, off + k * c, thin, c, L[k]);            // left column
    rect(off + 3 * c + gap, off + k * c, thin, c, R[2 - k]);       // right column
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" ` +
         `role="img" aria-label="Hình nhìn từ trên">${rects.join("")}</svg>`;
}

/**
 * SVG of the cube seen from its front-right-top corner: U, F and R, as F2L charts draw
 * a pair. Isometric: x runs left→right, y bottom→top, z back→front, and a point
 * (x, y, z) lands at ((x − z)·cos 30°, (x + z)/2 − y) in cell units. Stickers are
 * drawn U, then F, then R, each face in the usual order; "." (or any unknown letter)
 * is grey: the part of the cube the step does not look at.
 */
function pairViewSVG(facelets, colors, size = 120) {
  const c = size / 6.4, k = Math.cos(Math.PI / 6);
  const at = ([x, y, z]) => [size / 2 + (x - z) * k * c, size / 2 + ((x + z) / 2 - y) * c];
  const face = (name) => facelets.slice(9 * FACE_ORDER.indexOf(name), 9 * FACE_ORDER.indexOf(name) + 9);
  const quads = [];
  const quad = (corners, letter, shade) => {
    const pts = corners.map(at);
    const mid = [0, 1].map((a) => pts.reduce((s, p) => s + p[a], 0) / 4);
    const inset = pts.map((p) => [0, 1].map((a) => mid[a] + (p[a] - mid[a]) * 0.86));
    quads.push(`<polygon points="${inset.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ")}" ` +
               `fill="${colors[letter] || "#888"}" stroke="rgba(0,0,0,.3)" stroke-width="0.7"` +
               `${shade ? ` style="filter:brightness(${shade})"` : ""} data-f="${letter}"/>`);
  };
  const [U, F, R] = ["U", "F", "R"].map(face);
  for (let i = 0; i < 9; i++) {           // U: row 0 at the back
    const x = i % 3, z = Math.floor(i / 3);
    quad([[x, 3, z], [x + 1, 3, z], [x + 1, 3, z + 1], [x, 3, z + 1]], U[i], 0);
  }
  for (let i = 0; i < 9; i++) {           // F: row 0 at the top
    const x = i % 3, y = 3 - Math.floor(i / 3);
    quad([[x, y, 3], [x + 1, y, 3], [x + 1, y - 1, 3], [x, y - 1, 3]], F[i], 0.92);
  }
  for (let i = 0; i < 9; i++) {           // R: column 0 next to F
    const z = 3 - (i % 3), y = 3 - Math.floor(i / 3);
    quad([[3, y, z], [3, y, z - 1], [3, y - 1, z - 1], [3, y - 1, z]], R[i], 0.8);
  }
  const body = [[0, 3, 0], [3, 3, 0], [3, 0, 0], [3, 0, 3], [0, 0, 3], [0, 3, 3]].map(at);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" ` +
         `role="img" aria-label="Hình khối nhìn từ góc trước-phải">` +
         `<path d="M${body.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L")}Z" fill="#1d1f24"/>${quads.join("")}</svg>`;
}

/** SVG of the whole cube unfolded (the editor's net): a cross edge may be on any face. */
function netViewSVG(facelets, colors, width = 132) {
  const c = width / 12, gap = c * 0.07;
  const rects = netLayout().map(({ index, x, y }) =>
    `<rect x="${(x * c + gap).toFixed(1)}" y="${(y * c + gap).toFixed(1)}" width="${(c - 2 * gap).toFixed(1)}" ` +
    `height="${(c - 2 * gap).toFixed(1)}" rx="${(c * 0.15).toFixed(1)}" fill="${colors[facelets[index]] || "#888"}" ` +
    `stroke="rgba(0,0,0,.25)" stroke-width="0.5"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${(9 * c).toFixed(1)}" width="${width}" ` +
         `height="${(9 * c).toFixed(1)}" role="img" aria-label="Hình khối trải phẳng">${rects.join("")}</svg>`;
}

/*
 * Skins: how the cube looks. A real cube is chosen by three things, and so is ours:
 *   - the body (plastic), the size of the coloured tile on each piece (`sticker`, px of
 *     a ~59 px piece face: a wide black frame, or a thin seam) and whether the colours are stickers on it or the plastic
 *     itself ("stickerless": the tiles are coloured, only thin seams show between them)
 *   - the six colours: brands tune them (brighter green, softer yellow, pastel...),
 *     but always keep red and orange far enough apart to recognise at a glance
 *   - the surface finish: UV-coated (glossy, catches a highlight) or matte (frosted,
 *     no reflection, colours look slightly softer)
 * Body and colours make a *skin*; the finish is chosen separately.
 * The first skin is the default and uses the Python colour scheme (rubik.visual).
 *
 * "Brand" skins imitate the look a maker is known for (stickered or stickerless, its
 * colour tuning, its usual finish). Makers publish no colour values, so these are our
 * approximations: they are named "Kiểu <brand>" and say so, and no logo is drawn.
 */
const SKINS = [
  { id: "classic", group: "style", name: "Cổ điển", kind: "stickered", body: "#111317", sticker: 48, radius: 5,
    description: "Thân đen, dán sticker — kiểu khối thi đấu truyền thống.",
    colors: { U: "#ffffff", R: "#d32f2f", F: "#2e9d48", D: "#ffd500", L: "#ff7a00", B: "#1f5fd6" } },
  { id: "stickerless", group: "style", name: "Stickerless rực rỡ", kind: "stickerless", body: "#1b1d22", sticker: 56.5, radius: 8,
    description: "Nhựa màu nguyên khối, màu tươi — kiểu các khối speedcube hiện đại (GAN, MoYu…).",
    colors: { U: "#f8f8f6", R: "#f2172c", F: "#14c95a", D: "#ffe600", L: "#ff8a00", B: "#0b74f0" } },
  { id: "pastel", group: "style", name: "Stickerless dịu", kind: "stickerless", body: "#2a2c33", sticker: 56.5, radius: 8,
    description: "Bảng màu nhạt, dịu mắt khi luyện lâu.",
    colors: { U: "#fbfaf5", R: "#ff5a5f", F: "#57d68d", D: "#fff27a", L: "#ffb04d", B: "#4fa3ff" } },
  { id: "white", group: "style", name: "Thân trắng", kind: "stickered", body: "#ecebe6", sticker: 49, radius: 5,
    description: "Thân trắng dán sticker, nhìn sáng sủa trên bàn tối.",
    colors: { U: "#ffffff", R: "#d32f2f", F: "#2e9d48", D: "#ffd500", L: "#ff7a00", B: "#1f5fd6" } },
  { id: "deep", group: "style", name: "Màu trầm", kind: "stickered", body: "#0b0c0f", sticker: 48, radius: 3,
    description: "Sticker góc vuông, màu đậm — kiểu khối cổ điển những năm 80.",
    colors: { U: "#efede6", R: "#b3121f", F: "#0f7a3c", D: "#f2c200", L: "#ef6a00", B: "#123f9c" } },

  // -- in the style of a maker (approximate colours; not affiliated, no logos) --------
  { id: "brand-rubiks", group: "brand", brand: "Rubik's", name: "Kiểu Rubik's", kind: "stickered", finish: "uv",
    body: "#121212", sticker: 48, radius: 4,
    description: "Khối gốc: thân đen, sticker bóng, đỏ thẫm và xanh dương đậm (màu gần đúng).",
    colors: { U: "#ffffff", R: "#b71234", F: "#009b48", D: "#ffd500", L: "#ff5800", B: "#0046ad" } },
  { id: "brand-gan", group: "brand", brand: "GAN", name: "Kiểu GAN", kind: "stickerless", finish: "uv",
    body: "#17191e", sticker: 56.5, radius: 7,
    description: "Stickerless phủ UV bóng, màu tươi và cân bằng như dòng khối flagship (màu gần đúng).",
    colors: { U: "#ffffff", R: "#e8112d", F: "#00c853", D: "#ffe500", L: "#ff8200", B: "#0d5bea" } },
  { id: "brand-moyu", group: "brand", brand: "MoYu", name: "Kiểu MoYu", kind: "stickerless", finish: "matte",
    body: "#1d1f24", sticker: 56.5, radius: 8,
    description: "Stickerless nhám (frosted), xanh dương sáng, vàng chanh (màu gần đúng).",
    colors: { U: "#fbfbfb", R: "#ff2020", F: "#2bd92b", D: "#fff200", L: "#ff9e00", B: "#1a9bff" } },
  { id: "brand-qiyi", group: "brand", brand: "QiYi", name: "Kiểu QiYi", kind: "stickerless", finish: "matte",
    body: "#202228", sticker: 56.5, radius: 7,
    description: "Stickerless nhám, tông màu đậm hơn một chút, cam ngả đỏ (màu gần đúng).",
    colors: { U: "#fefefe", R: "#d9202a", F: "#19b34a", D: "#ffd800", L: "#ff7300", B: "#1460d2" } },
];

const FINISHES = [
  { id: "uv", name: "UV (bóng)" },
  { id: "matte", name: "Matte (nhám)" },
];

/*
 * The frame around each tile is a third, independent choice. "on" keeps the skin's
 * own look (black border on a stickered cube, thin seam on a stickerless one); "none"
 * is edge-to-edge ("tràn viền"): the tile covers the whole face of the piece, and the
 * piece fills its whole 60 px cell, so neighbouring tiles touch. Only a faint shaded
 * line (CSS) keeps the nine tiles of a solved face apart.
 */
const BORDERS = [
  { id: "on", name: "Có viền" },
  { id: "none", name: "Tràn viền" },
];

/*
 * The inner plastic ("ruột"). On a real cube it is the body itself: around the stickers
 * of a stickered cube, in the seams of a stickerless one, and on the inner faces you see
 * mid-turn. Cubes ship with black, white, ivory or grey internals, so this choice simply
 * replaces the skin's body colour; "skin" keeps the skin's own.
 */
const INNERS = [
  { id: "skin", name: "Theo skin", color: null },
  { id: "black", name: "Đen", color: "#111214" },
  { id: "ivory", name: "Trắng ngà", color: "#eee4c8" },
  { id: "white", name: "Trắng", color: "#f5f5f3" },
  { id: "grey", name: "Xám khói", color: "#5a5d64" },
  { id: "blue", name: "Xanh đêm", color: "#1d2b4f" },
];

/*
 * How turning *feels*: magnet strength (renderer3d.js turns it into motion) and the
 * feedback when a magnet grabs the layer: a click sound and, on phones, a short buzz.
 */
const MAGNETS = [
  { id: "off", name: "Tắt", strength: 0 },
  { id: "light", name: "Nhẹ", strength: 0.35 },
  { id: "medium", name: "Vừa", strength: 0.65 },
  { id: "strong", name: "Mạnh", strength: 1 },
];

/**
 * Amplitude of the "keep-alive" noise played while sound is on. Many outputs
 * (Bluetooth, HDMI, power-saving sound cards) sleep on digital silence and swallow the
 * first 0.1-0.3 s of the next sound: a whole short "xoạch". 1e-4 (-80 dBFS) is about
 * 3 steps of 16-bit audio, so not silence, yet far below hearing and below Chrome's
 * "audible" threshold (-72.25 dBFS).
 */
const KEEP_ALIVE_LEVEL = 1e-4;
/**
 * The keep-alive runs only around turning: from the first touch or key press until
 * this long after the last sound. Browsers show a speaker icon on the tab while any
 * audio plays, however faint, so it must not run forever.
 */
const KEEP_ALIVE_MS = 4000;

/** Saved feel (JSON from localStorage) -> a valid {magnet, sound, vibrate}. */
function readFeelPrefs(text) {
  const prefs = { magnet: "medium", sound: true, vibrate: true };
  let saved = null;
  try { saved = JSON.parse(text); } catch (e) { /* missing or corrupt: use defaults */ }
  if (!saved || typeof saved !== "object") return prefs;
  if (MAGNETS.some((m) => m.id === saved.magnet)) prefs.magnet = saved.magnet;
  for (const key of ["sound", "vibrate"]) if (typeof saved[key] === "boolean") prefs[key] = saved[key];
  return prefs;
}

/** Hex colour -> [h, s, l] (h in turns, s and l in 0..1), and back. */
function hexToHsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToHex([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h * 6) % 2) - 1)), m = l - c / 2;
  const k = Math.floor(h * 6) % 6;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][k];
  return "#" + [r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("");
}

/**
 * The colour a sticker shows under a finish. A matte surface scatters light, so
 * colours lose some saturation (same hue); a UV coat shows them as they are and adds
 * a highlight on top (drawn in CSS).
 */
function finishColor(hex, finish) {
  if (finish !== "matte") return hex;
  const [h, s, l] = hexToHsl(hex);
  return hslToHex([h, s * 0.82, l + (0.5 - l) * 0.06]);
}

/**
 * RGBA pixels of the matte grain: transparent black specks of random strength up to
 * `alpha`. Drawn once into a small bitmap (app.js), because an SVG noise filter would
 * be re-rasterised on every frame of a 3D turn and flicker.
 */
function grainPixels(size, alpha, rand = Math.random) {
  const px = new Uint8ClampedArray(size * size * 4);
  for (let i = 3; i < px.length; i += 4) px[i] = Math.round(rand() * alpha * 255);
  return px;
}

/*
 * Geometry of a piece. Cubies sit PITCH = 60 px apart and each is drawn as six face
 * planes at distance `depth` from its centre. The piece must be a closed box that stays
 * inside its own 60 px cell: face = 2 * depth (edges meet, nothing to see through) and
 * face <= 60 (no plane pokes into a neighbour, which makes the browser's depth sorting
 * flicker mid-turn). The skin's look lives *inside* the face: the coloured tile is
 * `sticker` px wide, centred, with its own rounded corners; the box itself keeps tiny
 * corners so they leave no holes.
 */
const PIECE = 59;            // face of a piece: a 1 px seam between neighbours
const EDGE_TO_EDGE = 60;     // "tràn viền": tiles touch

/** Everything the renderer needs: skin `id`, surface `finish`, frame `border`, plastic `inner`. */
function skinStyle(id, finish, border = "on", inner = "skin") {
  const skin = SKINS.find((s) => s.id === id) || SKINS[0];
  const colors = Object.fromEntries(Object.entries(skin.colors).map(([f, c]) => [f, finishColor(c, finish)]));
  const flush = border === "none";
  const face = flush ? EDGE_TO_EDGE : PIECE;
  const inset = flush ? 0 : (PIECE - skin.sticker) / 2;
  // Square tiles: rounded corners would leave a pinhole where four tiles meet, and the
  // inner plastic (say ivory) would show through it as a light dot.
  const radius = flush ? 0 : skin.radius;
  const body = (INNERS.find((i) => i.id === inner) || INNERS[0]).color || skin.body;
  return {
    id: skin.id, kind: skin.kind, finish, border: flush ? "none" : "on", colors,
    vars: {
      "--body": body, "--face": face + "px", "--depth": face / 2 + "px", "--face-radius": "2px",
      "--inset": inset + "px", "--sticker-radius": radius + "px",
    },
  };
}

/**
 * Pick skin `id`. A brand skin brings the finish that brand usually ships with (you can
 * change it afterwards); a style skin keeps the finish you had. Returns new prefs.
 */
function chooseSkin(prefs, id) {
  const skin = SKINS.find((s) => s.id === id);
  if (!skin) return { ...prefs };
  return { ...prefs, skin: skin.id, finish: skin.finish || prefs.finish };
}

/** Saved choice (a JSON string from localStorage) -> a valid {skin, finish, border, inner}. */
function readSkinPrefs(text) {
  const prefs = { skin: SKINS[0].id, finish: FINISHES[0].id, border: BORDERS[0].id, inner: INNERS[0].id };
  let saved = null;
  try { saved = JSON.parse(text); } catch (e) { /* missing or corrupt: use defaults */ }
  if (saved && SKINS.some((s) => s.id === saved.skin)) prefs.skin = saved.skin;
  if (saved && FINISHES.some((f) => f.id === saved.finish)) prefs.finish = saved.finish;
  if (saved && BORDERS.some((b) => b.id === saved.border)) prefs.border = saved.border;
  if (saved && INNERS.some((i) => i.id === saved.inner)) prefs.inner = saved.inner;
  return prefs;
}

/**
 * A typed scramble as move tokens. Square-1 is written "(1,0)/(3,-3)/": a pair turns
 * the top and bottom layers that many twelfths (U1 D-3), "/" turns the slice; every
 * other puzzle is space-separated tokens.
 */
function scrambleTokens(text) {
  return text
    .replace(/\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/g, (_, u, d) => ` ${+u ? "U" + +u : ""} ${+d ? "D" + +d : ""} `)
    .replace(/\//g, " / ")
    .split(/\s+/)
    .filter(Boolean);
}

if (typeof module !== "undefined") {
  module.exports = { invertToken, MoveHistory, stepAtCursor, netLayout, colorCounts, faceOfColor, topViewSVG, pairViewSVG, netViewSVG,
                     SKINS, FINISHES, BORDERS, INNERS, MAGNETS, KEEP_ALIVE_LEVEL, KEEP_ALIVE_MS, readFeelPrefs, grainPixels, finishColor, skinStyle, chooseSkin, readSkinPrefs, scrambleTokens };
}
