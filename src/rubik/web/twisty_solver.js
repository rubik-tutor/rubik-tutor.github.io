/*
 * twisty_solver.js — solvers for the puzzles of the generic model (twisty.js).
 *
 * The model of twisty.js is geometric: one rotation matrix per piece. Great for
 * drawing, useless for searching (millions of nodes, each a list of 3x3 matrices). So
 * the solver first derives the classic *piece model* from it, automatically:
 *
 *   slot      where a piece can be: the home of some piece (its centre).
 *   state     for every slot, which piece is there and how it is turned (orientation =
 *             which of the slot's stickers shows the piece's first sticker; a slot's
 *             stickers are ordered counter-clockwise, so a turn is a cyclic shift).
 *   move      watched once on a solved puzzle: the piece of slot j goes to slot
 *             dest[j], turned by twist[j]. Moves act on slots, not on pieces, so this
 *             holds in every state.
 *
 * Nothing is typed in by hand: the same code reads a 2x2, a Pyraminx or a Megaminx.
 * From there the textbook tools apply (lesson 2): coordinates (a permutation's rank,
 * orientations as digits), move tables, pattern databases filled by BFS, and IDA*.
 *
 * Puzzles with no fixed centre (2x2, Skewb...) are solved "around" a reference piece:
 * the state is read in the frame where that piece is home, and the solution's moves
 * are turned back into the frame the player holds (so they never move that piece).
 *
 * DOM-free: a classic script (global `TwistySolver`) for the solver worker, and a
 * module for Node.
 */
"use strict";

const TwistySolver = (() => {
  const T = (typeof Twisty !== "undefined") ? Twisty : require("./twisty.js");
  const P = (typeof Puzzles !== "undefined") ? Puzzles : require("./puzzles.js");
  const { dot, cross, norm, matVec, matMul } = T;

  const transpose = (m) => [0, 1, 2].map((j) => m.map((r) => r[j]));
  const key = (v) => v.map((x) => (Math.round(x * 1000) / 1000 + 0).toFixed(3)).join(",");
  const parallel = (a, b) => Math.abs(Math.abs(dot(norm(a), norm(b))) - 1) < 1e-9;

  // -- the piece model ----------------------------------------------------------------------
  /** Slots of a solved puzzle: every piece with stickers, its stickers ordered around it. */
  function slotsOf(puzzle) {
    const slots = [];
    puzzle.pieces.forEach((piece, i) => {
      const normals = piece.faces.filter((f) => f.color !== null).map((f) => f.normal);
      if (!normals.length) return;                 // the core: never seen, never solved
      const c = norm(piece.center);
      // Counter-clockwise around the centre direction (a rotation keeps that order).
      const flat = normals.map((n) => n.map((x, j) => x - dot(n, c) * c[j]));
      const u = norm(flat.find((f) => Math.hypot(...f) > 1e-6) || cross(c, [0.3, 0.5, 0.8]));
      const v = cross(c, u);
      const order = normals.map((n, j) => [Math.atan2(dot(flat[j], v), dot(flat[j], u)), n])
                           .sort((a, b) => a[0] - b[0]).map(([, n]) => n);
      slots.push({ piece: i, center: piece.center, normals: order, k: order.length });
    });
    return slots;
  }

  /**
   * The state of `puzzle` as {piece, ori}: for every slot j, the slot index of the piece
   * there (its home) and its orientation. `Q` (a rotation) reads it in another frame.
   */
  function readState(model, puzzle, Q = null) {
    const { slots, slotAt } = model;
    const piece = new Array(slots.length), ori = new Array(slots.length);
    slots.forEach((s, home) => {
      const R = Q ? matMul(Q, puzzle.rot[s.piece]) : puzzle.rot[s.piece];
      const j = slotAt.get(key(matVec(R, s.center)));
      if (j === undefined) throw new Error("piece out of its slots");
      const first = key(matVec(R, s.normals[0]));
      piece[j] = home;
      ori[j] = slots[j].normals.findIndex((n) => key(n) === first);
    });
    return { piece, ori };
  }

  /**
   * Watch every move once on a solved copy of `puzzle`: model = {slots, tokens,
   * index (token -> move number), dest[m][j], twist[m][j], names, axes}.
   */
  function pieceModel(puzzle, tokens) {
    const slots = slotsOf(puzzle);
    const slotAt = new Map(slots.map((s, j) => [key(s.center), j]));
    const model = { slots, slotAt, tokens, index: {}, dest: [], twist: [], parsed: [] };
    tokens.forEach((t, m) => {
      const p = new T.Puzzle(puzzle.def);
      p.apply(t);
      const s = readState(model, p);
      const dest = new Int16Array(slots.length), twist = new Int8Array(slots.length);
      s.piece.forEach((home, j) => { dest[home] = j; twist[home] = s.ori[j]; });
      model.dest.push(dest);
      model.twist.push(twist);
      model.index[t] = m;
      model.parsed.push(p.parse(t));
    });
    return model;
  }

  const solvedState = (model) => ({ piece: model.slots.map((_, j) => j), ori: model.slots.map(() => 0) });

  function move(model, state, m) {
    const dest = model.dest[m], twist = model.twist[m], n = model.slots.length;
    const piece = new Array(n), ori = new Array(n);
    for (let j = 0; j < n; j++) {
      piece[dest[j]] = state.piece[j];
      ori[dest[j]] = (state.ori[j] + twist[j]) % model.slots[j].k;
    }
    return { piece, ori };
  }

  /** Sets of slots that the moves mix (union of the moves' cycles). */
  function orbits(model) {
    const n = model.slots.length, parent = model.slots.map((_, j) => j);
    const find = (j) => (parent[j] === j ? j : (parent[j] = find(parent[j])));
    for (const dest of model.dest) for (let j = 0; j < n; j++) parent[find(j)] = find(dest[j]);
    const groups = new Map();
    for (let j = 0; j < n; j++) {
      if (!groups.has(find(j))) groups.set(find(j), []);
      groups.get(find(j)).push(j);
    }
    return [...groups.values()];
  }

  // -- coordinates ----------------------------------------------------------------------------
  /*
   * A coordinate is a number for part of the state, with a move table: next[c * M + m].
   *   perm(orbit)  where the orbit's pieces are: the rank of a permutation, n! values.
   *   ori(orbit)   how the orbit's slots are turned: n digits in base k, k^n values.
   * Orientation is read per slot, so how it changes depends on the slots only: the
   * reason a move table for it exists at all (Kociemba's insight, lesson 2).
   */
  const FACT = [1];
  for (let i = 1; i <= 12; i++) FACT[i] = FACT[i - 1] * i;

  function rank(p) {
    let r = 0;
    for (let i = 0; i < p.length; i++) {
      let smaller = 0;
      for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
      r += smaller * FACT[p.length - 1 - i];
    }
    return r;
  }

  function unrank(r, n) {
    const left = Array.from({ length: n }, (_, i) => i), p = [];
    for (let i = 0; i < n; i++) {
      const f = FACT[n - 1 - i], q = Math.floor(r / f);
      r %= f;
      p.push(left.splice(q, 1)[0]);
    }
    return p;
  }

  function coordinate(model, kind, orbit) {
    const n = orbit.length, k = model.slots[orbit[0]].k, M = model.tokens.length;
    const local = new Map(orbit.map((j, i) => [j, i]));
    const size = kind === "perm" ? FACT[n] : k ** n;
    const encode = kind === "perm"
      ? (s) => rank(orbit.map((j) => local.get(s.piece[j])))
      : (s) => orbit.reduce((c, j, i) => c + s.ori[j] * k ** i, 0);
    const next = new Int32Array(size * M);
    for (let c = 0; c < size; c++) {
      const digits = kind === "perm" ? unrank(c, n) : Array.from({ length: n }, (_, i) => Math.floor(c / k ** i) % k);
      for (let m = 0; m < M; m++) {
        const out = new Array(n), dest = model.dest[m], twist = model.twist[m];
        for (let i = 0; i < n; i++) {
          const to = local.get(dest[orbit[i]]);
          out[to] = kind === "perm" ? digits[i] : (digits[i] + twist[orbit[i]]) % k;
        }
        next[c * M + m] = kind === "perm" ? rank(out) : out.reduce((a, d, i) => a + d * k ** i, 0);
      }
    }
    return { kind, orbit, size, encode, next };
  }

  /**
   * A pattern database: the exact distance to solved of a projection of the puzzle (a
   * few coordinates together), every value filled by breadth-first search from solved.
   * Its entry for a position never overestimates the real distance: an admissible
   * heuristic for IDA*. When the coordinates cover the whole puzzle it IS the distance.
   */
  function patternTable(coords, M) {
    const sizes = coords.map((c) => c.size), total = sizes.reduce((a, b) => a * b, 1);
    const dist = new Uint8Array(total).fill(255);
    const start = indexOf(coords, coords.map((c) => c.solved));
    dist[start] = 0;
    const parts = new Array(coords.length);
    for (let depth = 0, found = true; found; depth++) {
      found = false;
      for (let i = 0; i < total; i++) {
        if (dist[i] !== depth) continue;
        let r = i;
        for (let c = coords.length - 1; c >= 0; c--) { parts[c] = r % sizes[c]; r = (r - parts[c]) / sizes[c]; }
        for (let m = 0; m < M; m++) {
          let j = 0;
          for (let c = 0; c < coords.length; c++) j = j * sizes[c] + coords[c].next[parts[c] * M + m];
          if (dist[j] === 255) { dist[j] = depth + 1; found = true; }
        }
      }
    }
    return { coords, dist };
  }

  function indexOf(coords, values) {
    let j = 0;
    for (let c = 0; c < coords.length; c++) j = j * coords[c].size + values[c];
    return j;
  }

  // -- search ---------------------------------------------------------------------------------
  /*
   * Two moves about the same axis commute (R L = L R) and merge (R R = R2): after a
   * move, skip the same layer, and allow another layer of the same axis only in one
   * order. That cuts the branching without losing any shortest solution.
   */
  function successors(model) {
    const M = model.tokens.length, names = [...new Set(model.parsed.map((p) => p.name))];
    const axisClass = model.parsed.map((p) => model.parsed.findIndex((q) => parallel(q.move.axis, p.move.axis)));
    const nameId = model.parsed.map((p) => names.indexOf(p.name));
    const allowed = [];
    for (let last = -1; last < M; last++) {
      allowed.push([...Array(M).keys()].filter((m) => last < 0 || axisClass[m] !== axisClass[last] ||
                                                       nameId[m] > nameId[last]));
    }
    return allowed;   // allowed[last + 1] = the moves worth trying after `last`
  }

  /**
   * IDA* over coordinates (Korf 1985): depth-first with a growing bound, cutting a branch
   * as soon as depth + heuristic exceeds it. Optimal: the first solution found is the
   * shortest, given admissible tables. Returns move numbers, or null past maxDepth.
   */
  function idaStar(solver, values, maxDepth = 30) {
    const { coords, tables, allowed, M } = solver;
    const h = (v) => {
      let best = 0;
      for (const t of tables) {
        const d = t.dist[indexOf(t.coords, t.coords.map((c) => v[coords.indexOf(c)]))];
        if (d > best) best = d;
      }
      return best;
    };
    const path = [];
    const dfs = (v, left, last) => {
      const est = h(v);
      if (est === 0) return true;
      if (est > left) return false;
      for (const m of allowed[last + 1]) {
        const w = v.map((c, i) => coords[i].next[c * M + m]);
        path.push(m);
        if (dfs(w, left - 1, m)) return true;
        path.pop();
      }
      return false;
    };
    for (let bound = h(values); bound <= maxDepth; bound++) if (dfs(values, bound, -1)) return path;
    return null;
  }

  // -- the solvers ------------------------------------------------------------------------------
  /*
   * Each solver: the build of its puzzle, its moves, a reference direction (the slot
   * whose piece defines the frame; null = the puzzle cannot be turned as a whole) and
   * its pattern databases (lists of coordinates by orbit).
   */
  const turns = (faces) => faces.flatMap((f) => [f, f + "2", f + "'"]);
  const DEFS = {
    "222": {
      build: () => P.cube(2), tokens: turns(["U", "R", "F"]), ref: [-1, -1, -1],
      // One table for everything: 7! · 3^7 entries, 3,674,160 of them reachable.
      tables: (orbs) => [orbs.filter((o) => o.length > 1).flatMap((o) => [["perm", o], ["ori", o]])],
      title: (n) => `Lời giải ngắn nhất — ${n} nước`,
      explanation: "Giữ yên một góc, chỉ xoay ba mặt không chạm vào nó. Một bảng khoảng cách duyệt BFS toàn bộ " +
                   "3.674.160 trạng thái, nên mỗi bước chỉ cần đi tới trạng thái gần đích hơn một nước: lời giải " +
                   "luôn ngắn nhất (tối ưu).",
    },
  };

  const solvers = new Map();
  function setup(id) {
    if (solvers.has(id)) return solvers.get(id);
    const def = DEFS[id], puzzle = def.build();
    const model = pieceModel(puzzle, def.tokens);
    const orbs = orbits(model), M = def.tokens.length;
    const coordCache = new Map();
    const coordFor = (kind, orbit) => {
      const k = kind + orbit.join(",");
      if (!coordCache.has(k)) {
        const c = coordinate(model, kind, orbit);
        c.solved = c.encode(solvedState(model));
        coordCache.set(k, c);
      }
      return coordCache.get(k);
    };
    const tables = def.tables(orbs).map((list) => patternTable(list.map(([kind, o]) => coordFor(kind, o)), M));
    const coords = [...coordCache.values()];
    const ref = def.ref && model.slots.findIndex((s) => parallel(s.center, def.ref) && dot(s.center, def.ref) > 0);
    const solver = { def, model, coords, tables, M, allowed: successors(model), ref };
    solvers.set(id, solver);
    return solver;
  }

  /** The frame in which the reference piece is home: Q = (its rotation)⁻¹. */
  const frameOf = (solver, puzzle) =>
    (solver.ref === null || solver.ref === undefined ? null : transpose(puzzle.rot[solver.model.slots[solver.ref].piece]));

  /** A token of the reference frame, as the player holds the puzzle (axis R·a, R = Q⁻¹). */
  function toPlayerFrame(puzzle, token, Q) {
    if (!Q) return token;
    const { name, move, amount } = puzzle.parse(token);
    const axis = matVec(transpose(Q), move.axis);
    for (const [other, m] of Object.entries(puzzle.moves)) {
      if (m.min === move.min && m.max === move.max && m.step === move.step && dot(m.axis, axis) > 1 - 1e-9) {
        return T.formatToken(other, amount, puzzle.def.notation);
      }
    }
    throw new Error("no move " + name + " in this frame");
  }

  const canSolve = (id) => Object.prototype.hasOwnProperty.call(DEFS, id);

  /** Solve `puzzle` (a Twisty.Puzzle of solver `id`): {steps, moves, count, optimal, seconds}. */
  function solve(id, puzzle) {
    const started = Date.now();
    const solver = setup(id), Q = frameOf(solver, puzzle);
    const state = readState(solver.model, puzzle, Q);
    const path = idaStar(solver, solver.coords.map((c) => c.encode(state)));
    const moves = path.map((m) => toPlayerFrame(puzzle, solver.def.tokens[m], Q));
    const steps = moves.length ? [{ title: solver.def.title(moves.length), moves, explanation: solver.def.explanation }] : [];
    return { steps, moves, count: moves.length, optimal: true, seconds: (Date.now() - started) / 1000 };
  }

  /** How many positions at each distance (the first table of a solver whose table is exact). */
  function distanceCounts(id) {
    const counts = [];
    for (const d of setup(id).tables[0].dist) if (d !== 255) counts[d] = (counts[d] || 0) + 1;
    return counts;
  }

  return { pieceModel, readState, solvedState, move, orbits, rank, unrank, solve, canSolve, distanceCounts, setup };
})();

if (typeof module !== "undefined") module.exports = TwistySolver;
