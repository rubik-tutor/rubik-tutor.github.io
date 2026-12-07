/*
 * camera_scan.js — read a real 3x3 cube's colours from a camera (DOM-free logic).
 *
 * The learner shows the six faces to the camera, one at a time, inside a 3x3 guide.
 * Three ideas make the reading robust without any fixed colour threshold:
 *
 * 1. Sample, don't trust one pixel. Each sticker is the per-channel *median* of the
 *    middle of its cell, after dropping glare (near-white, colourless spots). The
 *    black plastic between stickers is outside the middle, so it never counts.
 *
 * 2. The centres are the colour chart. A centre never moves, so the centre of the
 *    face shown first *is* "the colour of F" under this light, on this cube, whatever
 *    its brand. Every sticker is compared with the six centres in CIELAB, a colour
 *    space where distance follows what the eye sees. Lightness counts half: a shadow
 *    changes lightness much more than hue. After a first reading, the references
 *    become the mean of the nine stickers of each colour, and the cube is read again.
 *
 * 3. Decode pieces, not stickers. A sticker read alone can be wrong (red and orange
 *    are close under warm light). But a corner's three stickers must form one of the
 *    8 real corners, every corner exists exactly once, and the cube's three laws hold
 *    (twists sum to 0 mod 3, flips to 0 mod 2, equal permutation parities). So the
 *    decoder matches positions with pieces at the lowest total colour distance, an
 *    *assignment problem* solved by the Hungarian algorithm, then repairs a broken law
 *    at the cheapest cost. The stickers whose colour it changed are reported, so the
 *    learner checks exactly those.
 *
 * A face held a quarter turn off is the most common mistake. Turning a face's picture
 * leaves its centre in place but sends its stickers to pieces that do not exist, so
 * the decoder tries the 4^6 = 4096 ways the six pictures could be turned and keeps the
 * cheapest (a turned face costs a little extra, so a symmetric picture stays as shot).
 *
 * Faces are given in facelet reading order (rubik.cube): U read with B at the top,
 * D with F at the top, the four sides with U at the top. SCAN_ORDER says how to hold
 * the cube so that the camera sees exactly that.
 */

// Wrapped in a function: classic scripts share one global scope (app_logic.js has its own FACE_ORDER).
const CameraScan = (() => {
const FACE_ORDER = "URFDLB";
const CORNER_NAMES = ["URF", "UFL", "ULB", "UBR", "DFR", "DLF", "DBL", "DRB"];
const EDGE_NAMES = ["UR", "UF", "UL", "UB", "DR", "DF", "DL", "DB", "FR", "FL", "BL", "BR"];
// Sticker indices of each piece, first sticker = the reference one (tested against cubie.py).
const CORNER_FACELETS = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
                         [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELETS = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
                       [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];

/** How to hold the cube for each picture (standard colours: white up, green front). */
const SCAN_ORDER = [
  { face: "F", top: "U", name: "Mặt trước", how: "Mặt tâm xanh lá hướng vào camera, tâm trắng ở trên." },
  { face: "R", top: "U", name: "Mặt phải", how: "Xoay cả khối sang trái một góc vuông: tâm đỏ hướng vào camera, trắng vẫn ở trên." },
  { face: "B", top: "U", name: "Mặt sau", how: "Xoay tiếp sang trái: tâm xanh dương hướng vào camera, trắng ở trên." },
  { face: "L", top: "U", name: "Mặt trái", how: "Xoay tiếp sang trái: tâm cam hướng vào camera, trắng ở trên." },
  { face: "U", top: "B", name: "Mặt trên", how: "Về lại xanh lá ở trước, rồi ngả mặt trên về phía camera: tâm trắng hướng vào camera, xanh dương ở trên." },
  { face: "D", top: "F", name: "Mặt dưới", how: "Từ tư thế đầu, ngả mặt dưới về phía camera: tâm vàng hướng vào camera, xanh lá ở trên." },
];

// -- colour -----------------------------------------------------------------------------------
/** sRGB (0..255) -> CIELAB (D65): L in 0..100, a and b roughly -128..127. */
function srgbToLab([r, g, b]) {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const y = 0.2126729 * R + 0.7151522 * G + 0.0721750 * B;
  const z = (0.0193339 * R + 0.1191920 * G + 0.9503041 * B) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Colour distance: CIE76 with lightness at half weight (shadows change lightness most). */
function distance(p, q) {
  const dl = 0.5 * (p[0] - q[0]), da = p[1] - q[1], db = p[2] - q[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

// -- pixels -> nine colours -------------------------------------------------------------------
/** The guide square, centred in a width x height frame. */
function gridBox(width, height, fraction = 0.6) {
  const size = Math.floor(Math.min(width, height) * fraction);
  return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}

/**
 * The colour of one sticker: per-channel median of the pixels in [x0,x1) x [y0,y1) of an
 * RGBA buffer, without glare (bright and colourless) unless nearly everything is bright,
 * as on an over-exposed white sticker.
 */
function sampleCell(data, width, x0, y0, x1, y1) {
  const step = Math.max(1, Math.floor((x1 - x0) / 24));
  const all = [], kept = [];
  for (let y = Math.round(y0); y < y1; y += step) {
    for (let x = Math.round(x0); x < x1; x += step) {
      const i = 4 * (y * width + x), px = [data[i], data[i + 1], data[i + 2]];
      all.push(px);
      const lo = Math.min(...px), hi = Math.max(...px);
      if (!(lo > 235 && hi - lo < 30)) kept.push(px);
    }
  }
  const pixels = kept.length >= 0.4 * all.length ? kept : all;
  const median = (k) => { const v = pixels.map((p) => p[k]).sort((a, b) => a - b); return v[v.length >> 1]; };
  return [median(0), median(1), median(2)];
}

/** The nine sticker colours inside `box`, row by row as the camera sees them. */
function sampleFace(data, width, height, box = gridBox(width, height)) {
  const cell = box.size / 3, cells = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const x = box.x + c * cell, y = box.y + r * cell;
      cells.push(sampleCell(data, width, x + 0.25 * cell, y + 0.25 * cell, x + 0.75 * cell, y + 0.75 * cell));
    }
  }
  return cells;
}

/** A face's nine cells with the picture turned `k` quarter turns clockwise. */
function rotateFace(cells, k) {
  let out = cells;
  for (let n = 0; n < ((k % 4) + 4) % 4; n++) out = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => out[3 * (2 - c) + r]));
  return out;
}

// -- the assignment problem ---------------------------------------------------------------------
/**
 * Hungarian algorithm (Kuhn–Munkres with potentials, O(n^3)): for a square cost
 * matrix, the column given to each row so that the total cost is minimal and no column
 * is used twice.
 */
function hungarian(cost) {
  const n = cost.length, INF = Infinity;
  const u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(INF), used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = INF, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const rowToCol = new Array(n);
  for (let j = 1; j <= n; j++) rowToCol[p[j] - 1] = j - 1;
  return rowToCol;
}

function parity(perm) {
  let inv = 0;
  for (let i = 0; i < perm.length; i++) for (let j = 0; j < i; j++) if (perm[j] > perm[i]) inv++;
  return inv % 2;
}

// -- decoding -----------------------------------------------------------------------------------
const CORNER_CLASSES = CORNER_NAMES.map((n) => [...n].map((c) => FACE_ORDER.indexOf(c)));
const EDGE_CLASSES = EDGE_NAMES.map((n) => [...n].map((c) => FACE_ORDER.indexOf(c)));
const ROTATION_PENALTY = 1;     // a turned picture must explain the colours better than this
const SAME_CENTRE = 6;          // two centres closer than this are the same colour (a face shot twice)

/**
 * For one way of turning the six pictures (`rot`, 6 quarter-turn counts): the cheapest
 * pieces at every position, then the laws of the cube enforced at the cheapest cost.
 * `cost(g, c)` is the distance of sticker g (in facelet order) from colour class c.
 */
function decodePieces(cost, withLaws) {
  const piecesOf = (slots, classes, orients) => {
    const n = slots.length, matrix = [], best = [];
    for (let s = 0; s < n; s++) {
      matrix.push([]); best.push([]);
      for (let p = 0; p < n; p++) {
        const costs = [];
        for (let t = 0; t < orients; t++) {
          let sum = 0;
          for (let k = 0; k < orients; k++) sum += cost(slots[s][(k + t) % orients], classes[p][k]);
          costs.push(sum);
        }
        let t = 0;
        for (let o = 1; o < orients; o++) if (costs[o] < costs[t]) t = o;
        matrix[s].push(costs[t]);
        best[s].push(costs);
      }
    }
    const perm = hungarian(matrix);
    const ori = perm.map((p, s) => best[s][p].indexOf(matrix[s][p]));
    return { perm, ori, costs: best };
  };
  const corners = piecesOf(CORNER_FACELETS, CORNER_CLASSES, 3);
  const edges = piecesOf(EDGE_FACELETS, EDGE_CLASSES, 2);
  const total = (part) => part.perm.reduce((sum, p, s) => sum + part.costs[s][p][part.ori[s]], 0);
  if (!withLaws) return { corners, edges, total: total(corners) + total(edges) };

  /** The cheapest way to make orientations sum to 0 mod `m`: change one piece's. */
  const fixOrientation = (part, m) => {
    const sum = part.ori.reduce((a, b) => a + b, 0) % m;
    if (!sum) return { ...part };
    let bestFix = null;
    part.perm.forEach((p, s) => {
      for (let o = 0; o < m; o++) {
        if ((sum - part.ori[s] + o) % m !== 0) continue;
        const extra = part.costs[s][p][o] - part.costs[s][p][part.ori[s]];
        if (!bestFix || extra < bestFix.extra) bestFix = { s, o, extra };
      }
    });
    const ori = part.ori.slice();
    ori[bestFix.s] = bestFix.o;
    return { ...part, ori };
  };
  /** Swap the pieces at slots a and b, each taking its cheapest orientation there. */
  const swapped = (part, a, b) => {
    const perm = part.perm.slice();
    [perm[a], perm[b]] = [perm[b], perm[a]];
    const ori = part.ori.slice();
    for (const s of [a, b]) { const c = part.costs[s][perm[s]]; ori[s] = c.indexOf(Math.min(...c)); }
    return { ...part, perm, ori };
  };

  let options = [[corners, edges]];
  if (parity(corners.perm) !== parity(edges.perm)) {
    // Odd swaps between corners and edges: undo one transposition, wherever it is cheapest.
    options = [];
    for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) options.push([swapped(corners, a, b), edges]);
    for (let a = 0; a < 12; a++) for (let b = a + 1; b < 12; b++) options.push([corners, swapped(edges, a, b)]);
  }
  let bestOption = null;
  for (const [c, e] of options) {
    const fixed = { corners: fixOrientation(c, 3), edges: fixOrientation(e, 2) };
    fixed.total = total(fixed.corners) + total(fixed.edges);
    if (!bestOption || fixed.total < bestOption.total) bestOption = fixed;
  }
  return bestOption;
}

/**
 * The cost of the cheapest pieces (no laws) for one way of turning the pictures, as fast
 * as possible: it runs 4096 times. `table` and `rot` as in decode(); same result as
 * decodePieces(cost, false).total.
 */
const PIECES = [[CORNER_FACELETS, CORNER_CLASSES, 3], [EDGE_FACELETS, EDGE_CLASSES, 2]].map(([slots, classes, m]) => ({
  m, classes, faces: slots.map((st) => st.map((g) => (g / 9) | 0)), cells: slots.map((st) => st.map((g) => g % 9)),
  matrix: slots.map(() => new Array(slots.length).fill(0)),
}));
function quickTotal(table, rot) {
  let total = 0;
  for (const P of PIECES) {
    const n = P.matrix.length, m = P.m;
    for (let s = 0; s < n; s++) {
      const base = P.faces[s].map((f, k) => (f * 4 + rot[f]) * 54 + P.cells[s][k] * 6);
      for (let p = 0; p < n; p++) {
        const cl = P.classes[p];
        let best = Infinity;
        for (let t = 0; t < m; t++) {
          let sum = 0;
          for (let k = 0; k < m; k++) sum += table[base[(k + t) % m] + cl[k]];
          if (sum < best) best = sum;
        }
        P.matrix[s][p] = best;
      }
    }
    const perm = hungarian(P.matrix);
    for (let s = 0; s < n; s++) total += P.matrix[s][perm[s]];
  }
  return total;
}

/** The 54 colour letters of decoded pieces (the centres are their own faces). */
function piecesToFacelets({ corners, edges }) {
  const s = [...FACE_ORDER].flatMap((f) => Array(9).fill(f));
  corners.perm.forEach((p, slot) => {
    for (let k = 0; k < 3; k++) s[CORNER_FACELETS[slot][(k + corners.ori[slot]) % 3]] = CORNER_NAMES[p][k];
  });
  edges.perm.forEach((p, slot) => {
    for (let k = 0; k < 2; k++) s[EDGE_FACELETS[slot][(k + edges.ori[slot]) % 2]] = EDGE_NAMES[p][k];
  });
  return s.join("");
}

/**
 * Read a cube from six pictures: `faces` maps each face letter to its nine RGB colours
 * as shot (row by row, in the SCAN_ORDER way of holding the cube).
 *
 * Returns {facelets, rotations, corrected, cost}:
 *   facelets   the 54 letters of a valid, reachable cube;
 *   rotations  {face: quarter turns clockwise} for the pictures that had to be turned;
 *   corrected  sticker indices whose colour the pieces overruled (check those);
 *   cost       mean colour distance per sticker (small = a confident reading).
 * Or {error, same: [f, g]} when two centres show the same colour.
 */
function decode(faces) {
  const lab = Object.fromEntries([...FACE_ORDER].map((f) => [f, faces[f].map(srgbToLab)]));
  const centres = [...FACE_ORDER].map((f) => lab[f][4]);
  for (let a = 0; a < 6; a++) {
    for (let b = a + 1; b < 6; b++) {
      if (distance(centres[a], centres[b]) < SAME_CENTRE) {
        return { error: `Hai mặt ${FACE_ORDER[a]} và ${FACE_ORDER[b]} có tâm cùng màu — có lẽ một mặt đã được chụp hai lần.`,
                 same: [FACE_ORDER[a], FACE_ORDER[b]] };
      }
    }
  }
  const turned = (refs) => {
    // table[(f * 4 + r) * 54 + i * 6 + c]: sticker i of face f, picture turned r times, vs colour c.
    const table = new Float64Array(6 * 4 * 9 * 6);
    for (let f = 0; f < 6; f++) {
      for (let r = 0; r < 4; r++) {
        const cells = rotateFace(lab[FACE_ORDER[f]], r);
        for (let i = 0; i < 9; i++) for (let c = 0; c < 6; c++) table[(f * 4 + r) * 54 + i * 6 + c] = distance(cells[i], refs[c]);
      }
    }
    return table;
  };
  const search = (refs, codes) => {
    const table = turned(refs);
    const rot = [0, 0, 0, 0, 0, 0];
    const cost = (g, c) => table[(((g / 9) | 0) * 4 + rot[(g / 9) | 0]) * 54 + (g % 9) * 6 + c];
    // Every way of turning the six pictures, cheapest pieces first; the laws only for the best few.
    const found = [];
    for (const code of codes) {
      for (let f = 0; f < 6; f++) rot[f] = (code >> (2 * f)) & 3;
      const penalty = ROTATION_PENALTY * rot.filter((r) => r).length;
      found.push({ code, total: quickTotal(table, rot) + penalty, penalty });
    }
    found.sort((a, b) => a.total - b.total);
    let best = null;
    for (const cand of found.slice(0, 6)) {
      for (let f = 0; f < 6; f++) rot[f] = (cand.code >> (2 * f)) & 3;
      const res = decodePieces(cost, true);
      const total = res.total + cand.penalty;
      if (!best || total < best.total) best = { ...res, total, rot: rot.slice() };
    }
    return best;
  };

  // Read with the centres as the colour chart, then with the mean of each colour's stickers.
  // The second reading keeps the way the pictures were turned: only the chart changed.
  const ALL = Array.from({ length: 4096 }, (_, code) => code);
  let refs = centres, best = null, cells = null;
  for (let round = 0; round < 2; round++) {
    best = search(refs, round ? [best.rot.reduce((code, r, f) => code | (r << (2 * f)), 0)] : ALL);
    cells = [...FACE_ORDER].flatMap((f, i) => rotateFace(lab[f], best.rot[i]));
    const letters = piecesToFacelets(best);
    refs = [...FACE_ORDER].map((c) => {
      const mine = cells.filter((_, g) => letters[g] === c);
      return [0, 1, 2].map((k) => mine.reduce((sum, p) => sum + p[k], 0) / mine.length);
    });
  }
  const facelets = piecesToFacelets(best);
  const nearest = cells.map((p) => {
    let c = 0;
    for (let k = 1; k < 6; k++) if (distance(p, refs[k]) < distance(p, refs[c])) c = k;
    return FACE_ORDER[c];
  });
  const corrected = [];
  for (let g = 0; g < 54; g++) if (g % 9 !== 4 && nearest[g] !== facelets[g]) corrected.push(g);
  const rotations = {};
  best.rot.forEach((r, f) => { if (r) rotations[FACE_ORDER[f]] = r; });
  const cost = cells.reduce((sum, p, g) => sum + distance(p, refs[FACE_ORDER.indexOf(facelets[g])]), 0) / 54;
  return { facelets, rotations, corrected, cost: Math.round(cost * 10) / 10 };
}

return { FACE_ORDER, CORNER_NAMES, EDGE_NAMES, CORNER_FACELETS, EDGE_FACELETS, SCAN_ORDER,
                     srgbToLab, distance, gridBox, sampleCell, sampleFace, rotateFace, hungarian, decode };
})();
if (typeof module !== "undefined") module.exports = CameraScan;
