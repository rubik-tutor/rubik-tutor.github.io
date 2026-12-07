/*
 * twisty.js — one model for every twisty puzzle: a convex solid cut by planes.
 *
 * A 3x3 cube, a Pyraminx, a Megaminx, a Skewb and a Square-1 look different, but they
 * are all built the same way, and this file builds them all:
 *
 *   1. Take a convex solid (cube, tetrahedron, dodecahedron). Its faces carry colours.
 *   2. Cut it with planes. Every cell between the planes is a *piece*; the parts of the
 *      solid's faces on a piece are its *stickers*, the new faces made by the cuts are
 *      its inner plastic (no colour).
 *   3. A *move* is "turn every piece on one side of a cut plane about the plane's axis".
 *      Which pieces turn is decided by one point per piece, its *centre*, so a move is
 *      {axis, range of centre · axis, angle of one step}.
 *
 * The state is just one rotation matrix per piece. That is the cubie model of the 3x3
 * (rubik.cubie) generalised: no permutation tables at all, so nothing to mistype.
 *
 * Two puzzles stretch the idea, and show why it is the right one:
 *   - Mirror cube: the mechanism is a 3x3, but the pieces are boxes of different sizes,
 *     cut off-centre. So a piece's centre (the mechanism slot) is not the middle of
 *     its geometry, and the shape changes as you scramble: colours are all the same.
 *   - Square-1: a turn of the slice ("/") is only possible when no piece lies across
 *     the slice plane. That rule is checked on the pieces' actual corners (canApply).
 *
 * DOM-free: the browser loads it as a classic script (global `Twisty`), Node requires it.
 */
"use strict";

const Twisty = (() => {
  const EPS = 1e-7;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => mul(a, 1 / Math.hypot(...a));
  const mean = (ps) => mul(ps.reduce(add, [0, 0, 0]), 1 / ps.length);
  const matVec = (m, v) => m.map((r) => dot(r, v));
  const matMul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
  const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

  /** Rotation by `angle` radians about the unit vector `axis` (Rodrigues' formula). */
  function rotation(axis, angle) {
    const [x, y, z] = axis, c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    return [
      [c + x * x * t, x * y * t - z * s, x * z * t + y * s],
      [y * x * t + z * s, c + y * y * t, y * z * t - x * s],
      [z * x * t - y * s, z * y * t + x * s, c + z * z * t],
    ];
  }

  // -- convex solids ---------------------------------------------------------------------
  // A solid is a list of faces {verts, normal, color}; verts go counter-clockwise seen
  // from outside, so cross products point outwards. color: a letter, or null (inner).

  /** Order points that lie on one plane counter-clockwise around `normal`. */
  function ringAround(points, normal) {
    const unique = [];
    for (const p of points) if (!unique.some((q) => Math.hypot(...sub(p, q)) < 1e-6)) unique.push(p);
    if (unique.length < 3) return null;
    const c = mean(unique);
    const u = norm(sub(unique[0], c)), v = cross(normal, u);
    return unique.map((p) => [Math.atan2(dot(sub(p, c), v), dot(sub(p, c), u)), p])
                 .sort((a, b) => a[0] - b[0]).map(([, p]) => p);
  }

  /** The part of a convex polygon with p · n <= d (Sutherland-Hodgman, one plane). */
  function clipPolygon(verts, n, d) {
    const out = [];
    for (let i = 0; i < verts.length; i++) {
      const a = verts[i], b = verts[(i + 1) % verts.length];
      const da = dot(a, n) - d, db = dot(b, n) - d;
      if (da <= EPS) out.push(a);
      if ((da < -EPS && db > EPS) || (da > EPS && db < -EPS)) out.push(add(a, mul(sub(b, a), da / (da - db))));
    }
    return out;
  }

  /**
   * Split a convex solid by the plane p · n = d into [below, above] (null when a side
   * is empty). Each part gets a new face on the plane: `capColor` (null = inner plastic).
   */
  function split(solid, n, d, capColor = null) {
    const verts = solid.flatMap((f) => f.verts).map((p) => dot(p, n) - d);
    const below = verts.some((s) => s < -EPS), above = verts.some((s) => s > EPS);
    if (!above) return [solid, null];
    if (!below) return [null, solid];
    const half = (sign) => {
      const faces = [], onPlane = [];
      for (const f of solid) {
        const part = clipPolygon(f.verts, mul(n, sign), d * sign);
        if (part.length >= 3) faces.push({ ...f, verts: part });
        for (const p of part) if (Math.abs(dot(p, n) - d) < 1e-6) onPlane.push(p);
      }
      const ring = ringAround(onPlane, mul(n, sign));
      if (ring) faces.push({ verts: ring, normal: mul(n, sign), color: capColor });
      return faces;
    };
    return [half(1), half(-1)];
  }

  /** An axis-aligned box [lo, hi] with no colours: the start of every solid. */
  function box(lo, hi) {
    const [x0, y0, z0] = lo, [x1, y1, z1] = hi;
    const face = (normal, ...verts) => ({ verts, normal, color: null });
    return [
      face([1, 0, 0], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]),
      face([-1, 0, 0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]),
      face([0, 1, 0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]),
      face([0, -1, 0], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
      face([0, 0, 1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
      face([0, 0, -1], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]),
    ];
  }

  /**
   * The convex solid {p : p · n_i <= d_i for every face i}, each face in its colour:
   * a big box trimmed by every face plane in turn. faces: [{normal, d, color}].
   */
  function solidFromFaces(faces, reach = 10) {
    let solid = box([-reach, -reach, -reach], [reach, reach, reach]);
    for (const f of faces) solid = split(solid, norm(f.normal), f.d, f.color)[0];
    // A colour on the trimmed box can only come from a face plane: drop the box's own.
    return solid.filter((f) => f.color !== null);
  }

  /** Corners of a solid (each vertex once). */
  function vertices(solid) {
    const out = [];
    for (const p of solid.flatMap((f) => f.verts)) if (!out.some((q) => Math.hypot(...sub(p, q)) < 1e-6)) out.push(p);
    return out;
  }

  /**
   * Cut a solid into pieces. cuts: [{normal, d, only?}] — `only(centre)` limits a cut to
   * the cells whose centre passes the test (Square-1's top cuts stop at the middle layer).
   * Returns [{center, faces}], center = average of the piece's corners.
   */
  function cutPieces(solid, cuts) {
    let cells = [solid];
    for (const cut of cuts) {
      const n = norm(cut.normal), next = [];
      for (const cell of cells) {
        if (cut.only && !cut.only(mean(vertices(cell)))) { next.push(cell); continue; }
        for (const part of split(cell, n, cut.d)) if (part) next.push(part);
      }
      cells = next;
    }
    return cells.map((faces) => ({ center: mean(vertices(faces)), faces }));
  }

  // -- move tokens -------------------------------------------------------------------------
  /*
   * A token is a move name followed by how far to turn it, in steps of the move's
   * `step` angle:  R  R'  R2  R2'  (cubes)   R++  D--  (Megaminx, two steps)
   * U3  D-2  (Square-1: twelfths of a turn)   /  (Square-1's slice).
   */
  const SUFFIX = /^(.*?)(\+\+|--|-?\d+'?|')?$/;

  function parseToken(token, moves) {
    const m = SUFFIX.exec(token);
    const s = (m && m[2]) || "";
    // "R++" is one step of a separate move "R±" (Megaminx scrambles), not two steps of R.
    const name = m && (s === "++" || s === "--") ? m[1] + "±" : m && m[1];
    if (!m || !moves[name]) throw new Error("Nước đi không hợp lệ: " + token);
    let amount;
    if (s === "") amount = 1;
    else if (s === "'") amount = -1;
    else if (s === "++") amount = 1;
    else if (s === "--") amount = -1;
    else amount = parseInt(s, 10) * (s.endsWith("'") ? -1 : 1);
    if (!amount) throw new Error("Nước đi không hợp lệ: " + token);
    return { name, move: moves[name], amount };
  }

  /** The same turn as `amount` steps, in (-order/2, order/2]: R3 is R', R2' is R2. */
  function shortest(amount, order) {
    if (!order) return amount;
    const a = ((amount % order) + order) % order;
    return a > order / 2 ? a - order : a;
  }

  /**
   * Write `amount` steps of move `name`. style "signed" (Square-1): U, U', U3, U-3;
   * otherwise R, R', R2, R2'; and a "±" move as R++ / R-- per step.
   */
  function formatToken(name, amount, style) {
    if (name.endsWith("±")) return name.slice(0, -1) + (amount > 0 ? "++" : "--").repeat(Math.abs(amount));
    if (amount === 1) return name;
    if (amount === -1) return name + "'";
    if (style === "signed") return name + amount;
    return name + Math.abs(amount) + (amount < 0 ? "'" : "");
  }

  // -- the puzzle state ----------------------------------------------------------------
  class Puzzle {
    /**
     * @param {Object} def  {pieces: [{center, faces}], moves: {name: {axis, min, max, step,
     *                      order, checkCut?}}, notation?: "cube" | "plusminus" | "signed"}
     *   A move turns the pieces whose centre c has min < c · axis < max, by `step`
     *   radians clockwise seen from the tip of `axis`; `order` steps make a full turn.
     */
    constructor(def) {
      this.def = def;
      this.pieces = def.pieces;
      this.moves = def.moves;
      this.reset();
      const s = this.stickers();
      this.faceCount = groupStickers(s).size;    // a solved puzzle shows this many face planes
    }

    reset() { this.rot = this.pieces.map(() => IDENTITY); }

    /** Current centre of piece i. */
    center(i) { return matVec(this.rot[i], this.pieces[i].center); }

    /** Indices of the pieces a move turns. */
    layer(move) {
      const out = [];
      this.pieces.forEach((_, i) => {
        const k = dot(this.center(i), move.axis);
        if (k > move.min && k < move.max) out.push(i);
      });
      return out;
    }

    parse(token) { return parseToken(token, this.moves); }

    /** Rotation matrix of `amount` steps (a fraction is fine: animations use it). */
    turnMatrix(move, amount) { return rotation(move.axis, -amount * move.step); }

    /**
     * Can this move be made now? Only Square-1's slice can be blocked: a piece lying
     * across the slice plane (corners on both sides of it) jams the turn.
     */
    canApply(token) {
      const { move } = this.parse(token);
      if (!move.checkCut) return true;
      for (const cut of [move.min, move.max]) {
        if (!Number.isFinite(cut)) continue;
        for (let i = 0; i < this.pieces.length; i++) {
          let below = false, above = false;
          for (const p of this.pieces[i].corners || (this.pieces[i].corners = vertices(this.pieces[i].faces))) {
            const s = dot(matVec(this.rot[i], p), move.axis) - cut;
            if (s < -1e-6) below = true;
            if (s > 1e-6) above = true;
          }
          if (below && above) return false;
        }
      }
      return true;
    }

    apply(token) {
      if (!this.canApply(token)) throw new Error("Không xoay được lúc này: " + token);
      const { move, amount } = this.parse(token);
      const r = this.turnMatrix(move, amount);
      for (const i of this.layer(move)) this.rot[i] = matMul(r, this.rot[i]);
    }

    /** The token that undoes `token`. */
    invert(token) {
      const { name, move, amount } = this.parse(token);
      return formatToken(name, shortest(-amount, move.order), this.def.notation);
    }

    /**
     * Inner faces that can be seen at rest, as "piece:face" keys. Normally none: inner
     * plastic touches inner plastic. But a puzzle that changes shape (Mirror, Square-1)
     * can leave one uncovered. A face is covered when sample points of it (its middle,
     * and its corners pulled 5 % inwards) all lie on inner faces of other pieces that
     * touch it: same plane, opposite normal.
     */
    exposedInner() {
      const exposed = new Set();
      if (!this.def.shapeShifts) return exposed;
      const planes = new Map();       // plane key -> [{i, k, verts, normal}] of inner faces now
      const keyOf = (n, p) => n.map((x) => Math.round(x * 1e4) / 1e4 + 0).join(",") + "|" + (Math.round(dot(n, p) * 1e4) / 1e4 + 0);
      const now = [];
      this.pieces.forEach((piece, i) => piece.faces.forEach((f, k) => {
        if (f.color !== null) return;
        const verts = f.verts.map((p) => matVec(this.rot[i], p)), normal = matVec(this.rot[i], f.normal);
        const face = { i, k, verts, normal };
        now.push(face);
        const key = keyOf(normal, verts[0]);
        if (!planes.has(key)) planes.set(key, []);
        planes.get(key).push(face);
      }));
      const inside = (p, g) => g.verts.every((a, j) => {
        const b = g.verts[(j + 1) % g.verts.length];
        return dot(cross(sub(b, a), sub(p, a)), g.normal) >= -1e-6;
      });
      for (const f of now) {
        const facing = (planes.get(keyOf(mul(f.normal, -1), f.verts[0])) || []).filter((g) => g.i !== f.i);
        const c = mean(f.verts);
        const samples = [c, ...f.verts.map((p) => add(c, mul(sub(p, c), 0.95)))];
        if (!samples.every((p) => facing.some((g) => inside(p, g)))) exposed.add(f.i + ":" + f.k);
      }
      return exposed;
    }

    /** Every sticker now: {color, normal, offset} (offset = plane distance from the centre). */
    stickers() {
      const out = [];
      this.pieces.forEach((piece, i) => {
        for (const f of piece.faces) {
          if (f.color === null) continue;
          // A rotation about the centre keeps a plane's distance from it.
          out.push({ color: f.color, normal: matVec(this.rot[i], f.normal), offset: dot(f.verts[0], f.normal) });
        }
      });
      return out;
    }

    /**
     * Solved = every face plane of the puzzle is one colour and flat. Stickers are
     * grouped by the direction they face; a solved puzzle has as many groups as it has
     * faces (a Square-1 out of shape, or a Mirror cube, has more), each of one colour
     * and at one distance from the centre (a Mirror cube's faces are flat only when
     * solved). Any orientation counts: a 2x2 has no fixed centre to say which is "up".
     *
     * Flat faces are not enough when a piece can turn in place and still lie flat but
     * not fill its place: a Mirror cube's centre is an off-centre box, and turned on its
     * own it leaves a gap. Such a puzzle (`solvedByPose`) is solved only when every
     * piece is turned the same way — the whole puzzle held some way, nothing else.
     */
    isSolved() {
      if (this.def.solvedByPose) {
        const r0 = this.rot[0];
        return this.rot.every((r) => r.every((row, i) => row.every((v, j) => Math.abs(v - r0[i][j]) < 1e-6)));
      }
      const groups = groupStickers(this.stickers());
      if (groups.size !== this.faceCount) return false;
      for (const g of groups.values()) {
        if (g.some((s) => s.color !== g[0].color || Math.abs(s.offset - g[0].offset) > 1e-6)) return false;
      }
      return true;
    }
  }

  function groupStickers(stickers) {
    const groups = new Map();
    for (const s of stickers) {
      const key = s.normal.map((x) => Math.round(x * 1e4) / 1e4 + 0).join(",");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    return groups;
  }

  /**
   * Random-move scramble: `length` moves picked from `names`, never two in a row about
   * the same axis (R L R would let moves cancel or merge, wasting the scramble).
   * Amounts are 1, -1 or 2 steps (`amounts` to override).
   */
  function randomMoves(puzzle, names, length, rand = Math.random, amounts = [1, -1, 2]) {
    const out = [];
    let lastAxis = null;
    while (out.length < length) {
      const name = names[Math.floor(rand() * names.length)];
      const axis = puzzle.moves[name].axis;
      if (lastAxis && Math.abs(Math.abs(dot(axis, lastAxis)) - 1) < 1e-9) continue;
      lastAxis = axis;
      const amount = shortest(amounts[Math.floor(rand() * amounts.length)], puzzle.moves[name].order);
      out.push(formatToken(name, amount, puzzle.def.notation));
    }
    return out;
  }

  return { rotation, shortest, split, box, solidFromFaces, cutPieces, vertices, parseToken, formatToken,
           randomMoves, Puzzle, dot, cross, norm, mean, matVec, matMul, IDENTITY };
})();

if (typeof module !== "undefined") module.exports = Twisty;
