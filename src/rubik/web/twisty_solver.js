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
  function idaStar(stage, values, maxDepth = 30) {
    const { coords, tables, allowed, M } = stage;
    const C = coords.length;
    const h = (v) => {
      let best = 0;
      for (const t of tables) {
        let j = 0;
        for (let c = 0; c < t.pos.length; c++) j = j * t.coords[c].size + v[t.pos[c]];
        if (t.dist[j] > best) best = t.dist[j];
      }
      return best;
    };
    const path = [];
    const dfs = (v, left, last) => {
      const est = h(v);
      if (est === 0) return true;
      if (est > left) return false;
      for (const m of allowed[last + 1]) {
        const w = new Array(C);
        for (let i = 0; i < C; i++) w[i] = coords[i].next[v[i] * M + m];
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
   * A solver is a list of stages. A stage: its moves (tokens), its pattern databases
   * (lists of [kind, orbit], picked from the orbits its moves make) and the words that
   * explain it. Each stage's goal is "every one of its tables at distance 0", and a
   * later stage must not undo an earlier one (the Pyraminx tips: tip turns never touch
   * the rest). `ref`: the direction of the reference piece (see toPlayerFrame), or none.
   */
  const turns = (faces, amounts = ["", "2", "'"]) => faces.flatMap((f) => amounts.map((a) => f + a));
  const both = (orbit) => [["perm", orbit], ["ori", orbit]];
  const far = (slots, r) => (o) => Math.hypot(...slots[o[0]].center) > r;
  const DEFS = {
    "222": {
      ref: [-1, -1, -1],
      stages: [{
        tokens: turns(["U", "R", "F"]),
        // One table for everything: 7! · 3^7 entries, 3,674,160 of them reachable.
        tables: (orbs) => [orbs.filter((o) => o.length > 1).flatMap(both)],
        title: (n) => `Lời giải ngắn nhất — ${n} nước`,
        explanation: "Giữ yên một góc, chỉ xoay ba mặt không chạm vào nó. Một bảng khoảng cách duyệt BFS toàn bộ " +
                     "3.674.160 trạng thái, nên mỗi bước chỉ cần đi tới trạng thái gần đích hơn một nước: lời giải " +
                     "luôn ngắn nhất (tối ưu).",
      }],
    },
    pyraminx: {
      stages: [{
        tokens: turns(["U", "L", "R", "B"], ["", "'"]),
        // 6 edges (place and flip) and 4 centres (twist): 720 · 64 · 81 entries, 933,120
        // reachable. The tips are left for the next stage.
        tables: (orbs, slots) => [orbs.filter((o) => !far(slots, 1.2)(o)).flatMap((o) => (o.length > 1 ? both(o) : [["ori", o]]))],
        title: (n) => `Lớp lớn — ${n} nước (ngắn nhất)`,
        explanation: "Bỏ qua 4 chóp, chỉ xoay U L R B. Bảng khoảng cách BFS toàn bộ 933.120 trạng thái (6 cạnh, " +
                     "4 tâm ba màu) cho lời giải ngắn nhất.",
      }, {
        tokens: turns(["u", "l", "r", "b"], ["", "'"]),
        tables: (orbs, slots) => [orbs.filter(far(slots, 1.2)).map((o) => ["ori", o])],
        title: (n) => `Chóp — ${n} nước`,
        explanation: "Mỗi chóp xoay riêng, không đụng tới viên nào khác: chỉnh cho khớp với tâm ba màu bên dưới, " +
                     "nhiều nhất 1 nước mỗi chóp.",
      }],
    },
    skewb: {
      ref: [1, 1, 1],
      stages: [{
        tokens: turns(["R", "U", "L", "B"], ["", "'"]),
        // Two tables: the 6 centres (720), and every corner (24 · 81 · 6 · 27 = 314,928).
        tables: (orbs) => [[["perm", orbs.find((o) => o.length === 6)]],
                           orbs.filter((o) => o.length === 3 || o.length === 4).flatMap(both)],
        title: (n) => `Lời giải ngắn nhất — ${n} nước`,
        explanation: "Góc Trên-Trước-Phải đứng yên (không nước nào trong R U L B chạm vào nó). IDA* với hai " +
                     "pattern database: chỗ của 6 tâm, và chỗ cùng hướng của 7 góc còn lại. Mỗi bảng không bao giờ " +
                     "đánh giá quá số nước thật, nên lời giải tìm được là ngắn nhất.",
      }],
    },
  };

  const solvers = new Map();
  function setup(id) {
    if (solvers.has(id)) return solvers.get(id);
    const def = DEFS[id], puzzle = P.LIST.find((p) => p.id === id).build();
    let ref = null;
    const stages = def.stages.map((st) => {
      const model = pieceModel(puzzle, st.tokens), M = st.tokens.length;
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
      const tables = st.tables(orbits(model), model.slots).map((list) => patternTable(list.map(([kind, o]) => coordFor(kind, o)), M));
      const coords = [...coordCache.values()];
      for (const t of tables) t.pos = t.coords.map((c) => coords.indexOf(c));
      if (def.ref) ref = model.slots.findIndex((s) => parallel(s.center, def.ref) && dot(s.center, def.ref) > 0);
      return { ...st, model, coords, tables, M, allowed: successors(model) };
    });
    const solver = { def, stages, ref };
    solvers.set(id, solver);
    return solver;
  }

  /** The frame in which the reference piece is home: Q = (its rotation)⁻¹. */
  const frameOf = (solver, puzzle) => (solver.ref === null ? null : transpose(puzzle.rot[solver.stages[0].model.slots[solver.ref].piece]));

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

  // -- Square-1: its own model, because it changes shape --------------------------------------
  /*
   * The piece model above needs slots that stay put; a Square-1's slots depend on its
   * shape. So it gets the classic model of its own (Jaap Scherphuis): each of the top and
   * bottom layers is 12 slots of 30°, a corner filling two and an edge one, plus one bit
   * for the middle layer (turned or not). Slot s spans azimuths 15° + 30°·s .. +30°.
   * "/" turns the half of slots 9, 10, 11, 0, 1, 2 (between the cut at 285° and 105°),
   * legal when a piece starts at slots 3 and 9 of both layers; it sends top slot s to
   * bottom slot 11 - s and back.
   *
   * Two phases (Jaap's), counting slashes:
   *   1. reach the cube shape — with the right parity (see below) — by breadth-first
   *      search over "turn the layers, then /";
   *   2. in cube shape, IDA* over the moves that keep it, with two pattern databases:
   *      corners (8! orders · 9 alignments of the layers · the middle) and edges, the same.
   * Parity: in cube shape a 90° turn of a layer cycles 4 corners AND 4 edges, a slash
   * swaps 2 + 2: corners and edges change parity together. A cube-shaped Square-1 with
   * just two edges swapped is out of phase 2's reach: phase 1 must aim for a cube shape
   * whose parity can be solved. Which ones those are is not reasoned out by hand but
   * computed: the shapes-with-parity that phase-2 moves reach from solved.
   */
  const square1 = (() => {
    const HALF = [9, 10, 11, 0, 1, 2];
    const isStart = (L, s) => L[s] !== L[(s + 11) % 12];
    const isCorner = (label) => label < 8;
    let labels = null;    // geometric piece index -> label: corners 0-7, edges 8-15 (solved order)

    function rawRead(puzzle) {
      const top = new Array(12).fill(-1), bot = new Array(12).fill(-1);
      const slice = puzzle.moves["/"].axis;
      let mid = 0;
      puzzle.pieces.forEach((pc, i) => {
        const c = matVec(puzzle.rot[i], pc.center);
        if (Math.abs(c[1]) < 0.5) {                       // a middle half: has it turned over?
          if (dot(pc.center, slice) > 0 && puzzle.rot[i][1][1] < 0) mid = 1;
          return;
        }
        const w = pc.faces.filter((f) => f.color !== null).length === 3 ? 2 : 1;
        const az = Math.atan2(c[2], c[0]) * 180 / Math.PI;
        const start = ((Math.round((az - 15 * w - 15) / 30) % 12) + 12) % 12;
        const layer = c[1] > 0 ? top : bot;
        for (let k = 0; k < w; k++) layer[(start + k) % 12] = i;
      });
      return { top, bot, mid };
    }

    function read(puzzle) {
      if (!labels) {
        const solved = rawRead(new T.Puzzle(puzzle.def));
        labels = new Map();
        let corner = 0, edge = 8;
        for (const L of [solved.top, solved.bot]) {
          for (let s = 0; s < 12; s++) {
            if (!isStart(L, s)) continue;
            labels.set(L[s], L[(s + 1) % 12] === L[s] ? corner++ : edge++);
          }
        }
      }
      const raw = rawRead(puzzle);
      return { top: raw.top.map((i) => labels.get(i)), bot: raw.bot.map((i) => labels.get(i)), mid: raw.mid };
    }

    /** Turn the top by a slots and the bottom by b (both towards larger azimuths). */
    function turn(st, a, b) {
      const top = new Array(12), bot = new Array(12);
      for (let s = 0; s < 12; s++) { top[(s + a + 120) % 12] = st.top[s]; bot[(s + b + 120) % 12] = st.bot[s]; }
      return { top, bot, mid: st.mid };
    }
    const canSlash = (st) => isStart(st.top, 3) && isStart(st.top, 9) && isStart(st.bot, 3) && isStart(st.bot, 9);
    function slash(st) {
      const top = st.top.slice(), bot = st.bot.slice();
      for (const s of HALF) { top[s] = st.bot[11 - s]; bot[s] = st.top[11 - s]; }
      return { top, bot, mid: st.mid ^ 1 };
    }
    /** Tokens of the app: U3 turns the top 3 slots up the azimuths; D turns the other way. */
    function applyToken(st, token) {
      if (token === "/") return slash(st);
      const m = /^([UD])(-?\d+)?('?)$/.exec(token);
      const k = (m[2] ? parseInt(m[2], 10) : 1) * (m[3] ? -1 : 1);
      return m[1] === "U" ? turn(st, k, 0) : turn(st, 0, -k);
    }
    function tokensOf(a, b) {
      const out = [];
      if (a % 12) out.push(T.formatToken("U", T.shortest(a, 12), "signed"));
      if (b % 12) out.push(T.formatToken("D", T.shortest(-b, 12), "signed"));
      return out;
    }

    /** Alignment of a cube-shaped layer: s0 with corners at s0 + 3k, edges at s0 + 2 + 3k; or -1. */
    function align(L) {
      for (let s0 = 0; s0 < 3; s0++) {
        let ok = true;
        for (let k = 0; k < 4 && ok; k++) {
          const s = s0 + 3 * k;
          ok = isCorner(L[s]) && isStart(L, s) && L[(s + 1) % 12] === L[s] && !isCorner(L[(s + 2) % 12]);
        }
        if (ok) return s0;
      }
      return -1;
    }
    const isCube = (st) => align(st.top) >= 0 && align(st.bot) >= 0;

    // -- phase 1: shape and parity --
    function key(st) {
      let shape = "";
      const list = [];
      for (const L of [st.top, st.bot]) {
        for (let s = 0; s < 12; s++) {
          shape += isCorner(L[s]) ? (isStart(L, s) ? "a" : "b") : "e";
          if (isStart(L, s)) list.push(L[s]);
        }
      }
      let parity = 0;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[j] < list[i]) parity ^= 1;
      return shape + parity;
    }
    /** Turns (a, b) after which "/" is legal: a boundary at slots 3 and 9 of both layers. */
    function slashTurns(st) {
      const as = [], bs = [];
      for (let a = 0; a < 12; a++) if (isStart(st.top, (15 - a) % 12) && isStart(st.top, (21 - a) % 12)) as.push(a);
      for (let b = 0; b < 12; b++) if (isStart(st.bot, (15 - b) % 12) && isStart(st.bot, (21 - b) % 12)) bs.push(b);
      return as.flatMap((a) => bs.map((b) => [a, b]));
    }

    const SOLVED = { top: null, bot: null, mid: 0 };
    let goal = null;      // keys of the cube-shaped positions phase 2 can solve
    function goalKeys() {
      if (goal) return goal;
      const start = solvedLabels();
      goal = new Map([[key(start), start]]);
      const queue = [start];
      while (queue.length) {
        const st = queue.pop();
        const next = [];
        for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) next.push(turn(st, a, b));
        if (canSlash(st)) { const z = slash(st); if (isCube(z)) next.push(z); }
        for (const n of next) if (!goal.has(key(n))) { goal.set(key(n), n); queue.push(n); }
      }
      return goal;
    }
    const phase2Solvable = (st) => isCube(st) && goalKeys().has(key(st));

    function solvedLabels() {
      if (!SOLVED.top) {
        const p = P.square1(), st = read(p);
        SOLVED.top = st.top; SOLVED.bot = st.bot;
      }
      return { top: SOLVED.top.slice(), bot: SOLVED.bot.slice(), mid: 0 };
    }

    /** Fewest slashes to a phase-2 cube shape: breadth-first over "(a, b) /". */
    function phase1(start) {
      if (phase2Solvable(start)) return { path: [], state: start };
      const seen = new Set([key(start)]);
      let frontier = [{ st: start, path: [] }];
      while (frontier.length) {
        const next = [];
        for (const { st, path } of frontier) {
          for (const [a, b] of slashTurns(st)) {
            const z = slash(turn(st, a, b)), k = key(z);
            if (seen.has(k)) continue;
            seen.add(k);
            const p = [...path, [a, b]];
            if (phase2Solvable(z)) return { path: p, state: z };
            next.push({ st: z, path: p });
          }
        }
        frontier = next;
      }
      throw new Error("Square-1: no cube shape reachable");
    }

    // -- phase 2: in cube shape --
    // Coordinates: c = rank of the corners' order, e = the edges', p = 3·align(top) +
    // align(bottom), mid. Every turn or slash permutes the 8 corner positions in a way
    // that depends only on p: computed once on a template.
    let P2 = null;
    function encode(st) {
      const at = align(st.top), ab = align(st.bot), cs = [], es = [];
      for (const [L, s0] of [[st.top, at], [st.bot, ab]]) {
        for (let k = 0; k < 4; k++) { cs.push(L[(s0 + 3 * k) % 12]); es.push(L[(s0 + 2 + 3 * k) % 12] - 8); }
      }
      return { c: rank(cs), e: rank(es), p: 3 * at + ab, mid: st.mid };
    }
    function template(p) {      // position i holds label i
      const at = Math.floor(p / 3), ab = p % 3, top = new Array(12), bot = new Array(12);
      [[top, at, 0], [bot, ab, 4]].forEach(([L, s0, off]) => {
        for (let k = 0; k < 4; k++) {
          L[(s0 + 3 * k) % 12] = L[(s0 + 3 * k + 1) % 12] = off + k;
          L[(s0 + 3 * k + 2) % 12] = 8 + off + k;
        }
      });
      return { top, bot, mid: 0 };
    }
    function phase2() {
      if (P2) return P2;
      const tables = new Map();
      const tableFor = (pi) => {        // perm rank -> rank after moving position i to pi[i]
        const k = pi.join(",");
        if (!tables.has(k)) {
          const t = new Int32Array(FACT[8]), out = new Array(8);
          for (let r = 0; r < FACT[8]; r++) {
            const arr = unrank(r, 8);
            for (let i = 0; i < 8; i++) out[pi[i]] = arr[i];
            t[r] = rank(out);
          }
          tables.set(k, t);
        }
        return tables.get(k);
      };
      const effect = (st2) => {
        if (!isCube(st2)) return null;
        const at = align(st2.top), ab = align(st2.bot), cpi = new Array(8), epi = new Array(8);
        [[st2.top, at, 0], [st2.bot, ab, 4]].forEach(([L, s0, off]) => {
          for (let k = 0; k < 4; k++) { cpi[L[(s0 + 3 * k) % 12]] = off + k; epi[L[(s0 + 2 + 3 * k) % 12] - 8] = off + k; }
        });
        return { c: tableFor(cpi), e: tableFor(epi), p: 3 * at + ab };
      };
      const turns = [], slashes = [];
      for (let p = 0; p < 9; p++) {
        const t = template(p);
        turns.push([]);
        for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) turns[p].push({ a, b, ...effect(turn(t, a, b)) });
        slashes.push(canSlash(t) ? effect(slash(t)) : null);
      }
      const solved = encode(solvedLabels());
      const idx = (x, p, mid) => (x * 9 + p) * 2 + mid;
      // Distances in slashes, backwards from "solved up to a final turn": a position X is
      // one slash further than Y when X is any turn of slash(Y).
      const fill = (kind) => {
        const dist = new Uint8Array(FACT[8] * 18).fill(255);
        let frontier = [];
        for (const r of turns[solved.p]) {
          const j = idx(r[kind][solved[kind]], r.p, 0);
          if (dist[j] === 255) { dist[j] = 0; frontier.push(j); }
        }
        for (let d = 0; frontier.length; d++) {
          const next = [];
          for (const j of frontier) {
            const mid = j % 2, p = Math.floor(j / 2) % 9, x = Math.floor(j / 18), sl = slashes[p];
            if (!sl) continue;
            const z = sl[kind][x];
            for (const r of turns[sl.p]) {
              const k = idx(r[kind][z], r.p, mid ^ 1);
              if (dist[k] === 255) { dist[k] = d + 1; next.push(k); }
            }
          }
          frontier = next;
        }
        return dist;
      };
      P2 = { turns, slashes, solved, idx, cdist: fill("c"), edist: fill("e") };
      return P2;
    }

    function phase2Search(st) {
      const { turns, slashes, solved, idx, cdist, edist } = phase2();
      const start = encode(st), path = [];
      let last = null;
      const finish = (c, e, p, mid) => (mid === 0 ? turns[p].find((r) => r.c[c] === solved.c && r.e[e] === solved.e && r.p === solved.p) : null);
      const dfs = (c, e, p, mid, left, first) => {
        const h = Math.max(cdist[idx(c, p, mid)], edist[idx(e, p, mid)]);
        if (h === 0) { const f = finish(c, e, p, mid); if (f) { last = f; return true; } }
        if (h > left || left === 0) return false;
        for (const r of turns[p]) {
          if (!first && r.a === 0 && r.b === 0) continue;     // "/ /" undoes itself
          const sl = slashes[r.p];
          if (!sl) continue;
          path.push([r.a, r.b]);
          if (dfs(sl.c[r.c[c]], sl.e[r.e[e]], sl.p, mid ^ 1, left - 1, false)) return true;
          path.pop();
        }
        return false;
      };
      for (let bound = 0; bound <= 30; bound++) if (dfs(start.c, start.e, start.p, start.mid, bound, true)) return { path, last: [last.a, last.b] };
      throw new Error("Square-1: phase 2 found nothing");
    }

    function solve(puzzle) {
      const started = Date.now();
      const st = read(puzzle);
      const one = phase1(st), two = phase2Search(one.state);
      const tokens = (path) => path.flatMap(([a, b]) => [...tokensOf(a, b), "/"]);
      const m1 = tokens(one.path), m2 = [...tokens(two.path), ...tokensOf(...two.last)];
      const steps = [];
      if (m1.length) {
        steps.push({ title: `Pha 1 — về hình lập phương: ${one.path.length} lần “/”`, moves: m1,
                     explanation: "Tìm theo chiều rộng (BFS) trên các hình dạng: ít lần “/” nhất để khối thành hình " +
                                  "lập phương, và đúng “parity” để pha 2 giải được. " + P.square1Text(m1) });
      }
      if (m2.length) {
        steps.push({ title: `Pha 2 — xếp màu, giữ hình lập phương: ${two.path.length} lần “/”`, moves: m2,
                     explanation: "IDA* chỉ dùng các nước giữ hình lập phương, với hai pattern database: thứ tự 8 góc " +
                                  "và thứ tự 8 cạnh (mỗi bảng 8! · 9 cách lệch lớp · lớp giữa). " + P.square1Text(m2) });
      }
      const moves = [...m1, ...m2];
      return { steps, moves, count: moves.length, optimal: false, seconds: (Date.now() - started) / 1000 };
    }

    return { read, applyToken, isCube, phase2Solvable, solve, goalKeys };
  })();

  // -- Megaminx: piece by piece, then commutators -----------------------------------------------
  /*
   * 50 moving pieces: no table covers them. The solver works like a person: layer by layer
   * from the bottom face D, one piece at a time, then the last layer with algorithms —
   * which it finds itself.
   *
   * One piece at a time: IDA* with only the faces around the target slot and around the
   * piece; the heuristic is the larger of two kinds of small pattern databases: the piece
   * alone, and pairs of pieces already solved (so that the search puts them back). A piece
   * stuck far away is first lifted into the U layer. Each search has a node budget, and a
   * ladder of fallbacks (wider move sets) keeps every step bounded.
   *
   * The last layer: commutators [X, Y] = X Y X⁻¹ Y⁻¹. When the slots X moves and the slots
   * Y moves share exactly one slot s, [X, Y] is a 3-cycle of s, X⁻¹(s) and Y(s) and
   * touches nothing else. The machine tries short X against every face turn Y and keeps
   * the ones whose 3-cycle stays in the U layer (an A-perm is one of them), plus twists
   * ([(A B A⁻¹ B⁻¹)^k, U]) and the classic edge flipper A B U B⁻¹ U⁻¹ A⁻¹. A breadth-
   * first search over those macros finishes the edges, then the corners with macros
   * that leave the edges alone.
   */
  const megaminx = (() => {
    const FACES = ["U", "F", "R", "BR", "BL", "L", "DR", "DBR", "B", "DBL", "DL", "D"];
    const UPPER = ["F", "R", "BR", "BL", "L"];
    const FACE_OF = { U: "U", F: "F", R: "R", b1: "BR", b2: "BL", L: "L", b3: "DR", b4: "DBR", B: "B", b5: "DBL", b6: "DL", D: "D" };
    const inv = (t) => (t.endsWith("'") ? t.slice(0, -1) : t + "'");
    const faceOfToken = (t) => t.replace(/2?'?$/, "");
    const OVER = Symbol("over budget");
    let X = null;

    function setupMega() {
      if (X) return X;
      const puzzle = P.megaminx();
      const tokens = FACES.flatMap((f) => [f, f + "2", f + "'", f + "2'"]);
      const model = pieceModel(puzzle, tokens), slots = model.slots, M = tokens.length, NV = slots.length * 3;
      const faces = slots.map((s) => puzzle.pieces[s.piece].faces.filter((f) => f.color).map((f) => FACE_OF[f.color]));
      // value of a piece = slot·3 + orientation; one move table for all of them
      const step = new Int16Array(NV * M);
      for (let m = 0; m < M; m++) {
        for (let j = 0; j < slots.length; j++) {
          for (let o = 0; o < slots[j].k; o++) step[(j * 3 + o) * M + m] = model.dest[m][j] * 3 + (o + model.twist[m][j]) % slots[j].k;
        }
      }
      const kindOf = (fs) => fs.map((f) => (f === "U" ? "U" : f === "D" ? "D" : UPPER.includes(f) ? "u" : "l")).sort().join("");
      const of = (k) => slots.map((_, j) => j).filter((j) => kindOf(faces[j]) === k);
      // The order of the layers, and within a layer neighbours one after another.
      const stages = [
        { title: "Ngôi sao: 5 cạnh mặt dưới", slots: of("Dl") },
        { title: "5 góc mặt dưới", slots: of("Dll") },
        { title: "5 cạnh lớp thứ hai", slots: of("ll") },
        { title: "Vòng giữa: 5 góc và 10 cạnh", slots: [] },
        { title: "Vòng trên: 5 góc và 5 cạnh", slots: [] },
      ];
      for (const f of ["DR", "DBR", "B", "DBL", "DL"]) {
        for (const j of [...of("llu"), ...of("lu")]) if (faces[j].includes(f) && !stages[3].slots.includes(j)) stages[3].slots.push(j);
      }
      for (const f of UPPER) {
        for (const j of [...of("luu"), ...of("uu")]) if (faces[j].includes(f) && !stages[4].slots.includes(j)) stages[4].slots.push(j);
      }
      const near = slots.map((_, j) => [...new Set(slots.flatMap((_, i) =>
        (faces[i].filter((f) => faces[j].includes(f)).length >= 2 ? faces[i] : [])))].filter((f) => f !== "D"));
      const uSlots = slots.map((_, j) => j).filter((j) => faces[j].includes("U") && slots[j].k > 1);
      X = { puzzle, tokens, model, slots, M, NV, faces, step, stages, near, uSlots, tables: new Map() };
      return X;
    }

    /** Distances of a few pieces (by value) to their homes, BFS over the given moves. */
    function table(pieces, toks) {
      const { NV, M, step, tables } = X;
      const k = pieces.join(",") + "|" + toks.join(",");
      if (tables.has(k)) return tables.get(k);
      const n = pieces.length, dist = new Uint8Array(NV ** n).fill(255), vals = new Array(n);
      const start = pieces.reduce((a, p) => a * NV + p * 3, 0);
      dist[start] = 0;
      for (let d = 0, frontier = [start]; frontier.length; d++) {
        const next = [];
        for (const x of frontier) {
          let r = x;
          for (let i = n - 1; i >= 0; i--) { vals[i] = r % NV; r = (r - vals[i]) / NV; }
          for (const m of toks) {
            let y = 0;
            for (let i = 0; i < n; i++) y = y * NV + step[vals[i] * M + m];
            if (dist[y] === 255) { dist[y] = d + 1; next.push(y); }
          }
        }
        frontier = next;
      }
      tables.set(k, dist);
      return dist;
    }

    /**
     * IDA* moving `target` home (or, `toU`, anywhere into the U layer) while every piece
     * of `solved` the moves can touch stays (or comes back) home. Null past maxDepth or
     * past `budget` nodes.
     */
    function place(state, target, solved, extra, maxDepth, toU, budget) {
      const { slots, faces, near, M, NV, step, model } = X;
      const where = new Map();
      state.piece.forEach((p, j) => where.set(p, j * 3 + state.ori[j]));
      const cur = Math.floor(where.get(target) / 3);
      const fs = new Set([...(toU ? near[cur] : [...faces[target], ...near[target]]), ...faces[cur], ...extra]);
      const toks = [...fs].flatMap((f) => [0, 1, 2, 3].map((i) => FACES.indexOf(f) * 4 + i));
      const touched = new Set();
      for (const m of toks) for (let j = 0; j < slots.length; j++) if (model.dest[m][j] !== j || model.twist[m][j]) touched.add(j);
      const keep = solved.filter((p) => touched.has(p));
      const groups = [];
      for (let i = 0; i < keep.length; i += 2) groups.push(keep.slice(i, i + 2));
      const tracked = [target, ...groups.flat()], n = tracked.length;
      const tabs = groups.map((g) => ({ dist: table(g, toks), pos: g.map((p) => tracked.indexOf(p)) }));
      const own = toU ? null : table([target], toks);
      const uLayer = new Set(X.uSlots);
      const h = (v) => {
        let best = own ? own[v[0]] : (uLayer.has(Math.floor(v[0] / 3)) ? 0 : 1);
        for (const { dist, pos } of tabs) {
          let y = 0;
          for (const i of pos) y = y * NV + v[i];
          if (dist[y] > best) best = dist[y];
        }
        return best;
      };
      const stack = [Int16Array.from(tracked.map((p) => where.get(p)))];
      for (let d = 0; d <= maxDepth; d++) stack.push(new Int16Array(n));
      const faceOf = toks.map((m) => Math.floor(m / 4)), path = [];
      let nodes = 0;
      const dfs = (depth, left, lastFace) => {
        const v = stack[depth], e = h(v);
        if (e === 0) return true;
        if (e > left) return false;
        if (++nodes > budget) throw OVER;
        const w = stack[depth + 1];
        for (let t = 0; t < toks.length; t++) {
          if (faceOf[t] === lastFace) continue;
          const m = toks[t];
          for (let i = 0; i < n; i++) w[i] = step[v[i] * M + m];
          path.push(m);
          if (dfs(depth + 1, left - 1, faceOf[t])) return true;
          path.pop();
        }
        return false;
      };
      try {
        for (let d = h(stack[0]); d <= maxDepth; d++) if (dfs(0, d, -1)) return path.slice();
      } catch (e) { if (e !== OVER) throw e; }
      return null;
    }

    /** All but the last layer: returns [moves per stage] and the state after them. */
    function firstLayers(state) {
      const { model, slots } = X;
      const solved = slots.map((_, j) => j).filter((j) => slots[j].k === 1);   // the centres
      const out = [];
      for (const stage of X.stages) {
        const moves = [];
        for (const target of stage.slots) {
          const apply = (path) => { for (const m of path) state = move(model, state, m); moves.push(...path); };
          const lift = (budget) => {
            const up = place(state, target, solved, ["U"], 8, true, budget);
            if (!up) return null;
            let st = state;
            for (const m of up) st = move(model, st, m);
            const down = place(st, target, solved, ["U"], 9, false, budget);
            return down && [...up, ...down];
          };
          const path = X.faces[target].includes("D")
            ? place(state, target, solved, FACES, 8, false, Infinity)
            : place(state, target, solved, ["U"], 7, false, 3e5) || lift(3e5) ||
              place(state, target, solved, FACES, 7, false, 2e6) || lift(Infinity);
          if (!path) throw new Error("Megaminx: không đặt được một viên");
          apply(path);
          solved.push(target);
        }
        out.push(moves.map((m) => X.tokens[m]));
      }
      return { state, stages: out };
    }

    // -- the last layer --
    let MACROS = null;
    function macros() {
      if (MACROS) return MACROS;
      const { model, tokens, uSlots } = X;
      const isU = new Set(uSlots);
      const run = (seq) => { let st = solvedState(model); for (const t of seq) st = move(model, st, model.index[t]); return st; };
      const changed = (st) => st.piece.map((p, j) => (p !== j || st.ori[j] ? j : -1)).filter((j) => j >= 0);
      const xs = tokens.filter((t) => faceOfToken(t) !== "D");
      const found = new Map();
      const add = (moves) => {
        const st = run(moves), ch = changed(st);
        if (!ch.length || ch.some((j) => !isU.has(j))) return;
        const key = uSlots.map((j) => st.piece[j] + ":" + st.ori[j]).join(",");
        if (!found.has(key) || found.get(key).moves.length > moves.length) {
          found.set(key, { moves, dest: uSlots.map((j) => uSlots.indexOf(st.piece.indexOf(j))),
                           twist: uSlots.map((j) => st.ori[st.piece.indexOf(j)]) });
        }
      };
      const ySupp = xs.map((y) => new Set(changed(run([y]))));
      const back = (x) => [...x].reverse().map(inv);
      const tryX = (x) => {
        const sx = changed(run(x));
        xs.forEach((y, i) => {
          let shared = 0;
          for (const j of sx) if (ySupp[i].has(j)) shared++;
          if (shared === 1) add([...x, y, ...back(x), inv(y)]);
        });
      };
      for (const a of xs) {
        tryX([a]);
        for (const b of xs) {
          if (faceOfToken(a) === faceOfToken(b)) continue;
          tryX([a, b]);
          for (const c of xs) if (faceOfToken(b) !== faceOfToken(c)) tryX([a, b, c]);
        }
      }
      const quarter = xs.filter((t) => !t.includes("2") && faceOfToken(t) !== "U");
      for (const a of quarter) {
        for (const b of quarter) {
          if (faceOfToken(a) === faceOfToken(b)) continue;
          const y = [a, b, inv(a), inv(b)];
          for (let k = 1; k <= 6; k++) tryX(Array.from({ length: k }, () => y).flat());
        }
      }
      for (const u of ["U", "U2", "U'", "U2'"]) add([u]);
      for (const a of xs) for (const b of xs) if (faceOfToken(a) !== faceOfToken(b)) add([a, b, "U", inv(b), "U'", inv(a)]);
      const list = [...found.values()].sort((p, q) => p.moves.length - q.moves.length);
      const edges = uSlots.map((j, i) => (X.slots[j].k === 2 ? i : -1)).filter((i) => i >= 0);
      const corners = uSlots.map((j, i) => (X.slots[j].k === 3 ? i : -1)).filter((i) => i >= 0);
      const moves = (m, set) => set.some((i) => m.dest[i] !== i || m.twist[i]);
      MACROS = { list, edges, corners,
                 forEdges: list.filter((m) => moves(m, edges)),
                 forCorners: list.filter((m) => moves(m, corners) && !moves(m, edges)) };
      return MACROS;
    }

    /** BFS over macros on the U layer (pieces + orientations of `set`) until it is solved. */
    function finish(ll, use, set) {
      const keyOf = (st) => set.map((i) => st.piece[i] * 4 + st.ori[i]).join(",");
      const done = (st) => set.every((i) => st.piece[i] === i && st.ori[i] === 0);
      if (done(ll)) return { ll, moves: [] };
      const apply = (st, m) => {
        const piece = st.piece.slice(), ori = st.ori.slice();
        m.dest.forEach((d, i) => { piece[d] = st.piece[i]; ori[d] = (st.ori[i] + m.twist[i]) % st.k[i]; });
        return { piece, ori, k: st.k };
      };
      const seen = new Set([keyOf(ll)]);
      let frontier = [{ st: ll, path: [] }];
      while (frontier.length) {
        const next = [];
        for (const { st, path } of frontier) {
          for (const m of use) {
            const s2 = apply(st, m), k = keyOf(s2);
            if (seen.has(k)) continue;
            seen.add(k);
            const p2 = [...path, m];
            if (done(s2)) return { ll: s2, moves: p2.flatMap((x) => x.moves) };
            next.push({ st: s2, path: p2 });
          }
        }
        frontier = next;
      }
      throw new Error("Megaminx: lớp cuối không giải được");
    }

    /** Same face twice in a row becomes one turn (or none): R R2 = R2', R R' = nothing. */
    function simplify(moves) {
      const out = [];
      const amount = (t) => (t.includes("2") ? 2 : 1) * (t.endsWith("'") ? -1 : 1);
      for (const t of moves) {
        const f = faceOfToken(t), last = out[out.length - 1];
        if (last && faceOfToken(last) === f) {
          out.pop();
          const a = T.shortest(amount(last) + amount(t), 5);
          if (a) out.push(T.formatToken(f, a, "cube"));
        } else out.push(t);
      }
      return out;
    }

    /** The rotation taking the current positions of the U and F centres to their homes. */
    function frame(puzzle) {
      const centre = (c) => puzzle.pieces.findIndex((p) => p.faces.some((f) => f.color === c) &&
                                                         p.faces.filter((f) => f.color).length === 1);
      const basis = (a, b) => { const e1 = norm(a), e2 = norm(b.map((x, i) => x - dot(b, e1) * e1[i])); return [e1, e2, cross(e1, e2)]; };
      const iu = centre("U"), iF = centre("F");
      const now = basis(puzzle.center(iu), puzzle.center(iF));
      const home = basis(puzzle.pieces[iu].center, puzzle.pieces[iF].center);
      return matMul(transpose(home), now);            // Q · now_i = home_i
    }

    function solve(puzzle) {
      const started = Date.now();
      setupMega();
      const Q = frame(puzzle);
      const first = firstLayers(readState(X.model, puzzle, Q));
      const { forEdges, forCorners } = macros();
      const u = X.uSlots;
      let ll = { piece: u.map((j) => u.indexOf(first.state.piece[j])), ori: u.map((j) => first.state.ori[j]),
                 k: u.map((j) => X.slots[j].k) };
      const e = finish(ll, forEdges, MACROS.edges);
      const c = finish(e.ll, forCorners, MACROS.corners);
      const parts = [...first.stages, e.moves, c.moves];
      const titles = [...X.stages.map((s) => s.title), "Lớp cuối — 5 cạnh", "Lớp cuối — 5 góc"];
      const explain = [
        "Từng viên một: IDA* chỉ với các mặt quanh ô đích và quanh viên, pattern database cho chính viên " +
        "đó và cho từng cặp viên đã xong — để không phá chúng.",
        "Như trên. Góc là viên 3 màu: bảng của nó tính cả 3 hướng xoay.",
        "Như trên; viên nào kẹt ở xa thì được đưa lên lớp U trước rồi mới chèn xuống.",
        "Như trên, quanh mỗi mặt của vòng dưới lần lượt.",
        "Như trên, quanh mỗi mặt của vòng trên lần lượt.",
        "Máy tự tìm các commutator [X, Y] = X Y X⁻¹ Y⁻¹ chỉ đụng lớp U (X và Y chung đúng một ô ⇒ đổi vòng 3 " +
        "viên), rồi BFS trên các công thức đó: ít công thức nhất.",
        "Như trên, chỉ với các công thức không đụng tới cạnh lớp U: 3-cycle góc và cặp góc xoay ngược nhau.",
      ];
      const steps = [];
      parts.forEach((moves, i) => {
        const ms = simplify(moves).map((t) => toPlayerFrame(puzzle, t, Q));
        if (ms.length) steps.push({ title: `${titles[i]} — ${ms.length} nước`, moves: ms, explanation: explain[i] });
      });
      const moves = steps.flatMap((s) => s.moves);
      return { steps, moves, count: moves.length, optimal: false, seconds: (Date.now() - started) / 1000 };
    }

    /** For the tests: are the macros pure, and how far do they reach? */
    function lastLayerReach() {
      setupMega();
      const { list, forEdges, forCorners, edges, corners } = macros();
      const pure = list.every((m) => {
        let st = solvedState(X.model);
        for (const t of m.moves) st = move(X.model, st, X.model.index[t]);
        return st.piece.every((p, j) => (p === j && !st.ori[j]) || X.uSlots.includes(j));
      });
      const count = (use, set) => {
        const k = X.uSlots.map((j) => X.slots[j].k), start = { piece: X.uSlots.map((_, i) => i), ori: X.uSlots.map(() => 0), k };
        const keyOf = (st) => set.map((i) => st.piece[i] * 4 + st.ori[i]).join(",");
        const seen = new Set([keyOf(start)]);
        let frontier = [start];
        while (frontier.length) {
          const next = [];
          for (const st of frontier) {
            for (const m of use) {
              const piece = st.piece.slice(), ori = st.ori.slice();
              m.dest.forEach((d, i) => { piece[d] = st.piece[i]; ori[d] = (st.ori[i] + m.twist[i]) % k[i]; });
              const s2 = { piece, ori }, key = keyOf(s2);
              if (!seen.has(key)) { seen.add(key); next.push(s2); }
            }
          }
          frontier = next;
        }
        return seen.size;
      };
      return { pure, edges: count(forEdges, edges), corners: count(forCorners, corners) };
    }

    return { solve, lastLayerReach, simplify };
  })();

  // -- Mirror: the 3x3 engine on virtual colours ------------------------------------------------
  /*
   * A Mirror cube is a 3x3 mechanism: give every piece the colours of its home on a 3x3
   * and the 3x3 solver (Kociemba's two-phase, in the engine's worker) solves it. The
   * frame comes from the *positions* of two centres, U and F, not from the U centre's
   * rotation: a U turn spins that centre while the frame of the six centres stays put.
   * (A centre's spin is not seen by the 54 facelets, nor by Twisty's isSolved.)
   */
  const ENGINES = { mirror: "cube3", sq1: "twisty", megaminx: "twisty" };
  let cube3Shadow = null;

  /** {facelets, frame}: the puzzle as a 3x3 held with its centres home (frame = Q). */
  function cube3View(puzzle) {
    const shadow = cube3Shadow || (cube3Shadow = P.cube(3));
    const keyOf = (c) => key(c.map(Math.round));
    const index = new Map(shadow.pieces.map((p, i) => [keyOf(p.center), i]));
    const where = (home) => matVec(puzzle.rot[puzzle.pieces.findIndex((p) => keyOf(p.center) === key(home))], home);
    const up = where([0, 1, 0]), front = where([0, 0, 1]);
    const Q = [cross(up, front), up, front];   // rows: Q·up = (0,1,0), Q·front = (0,0,1)
    puzzle.pieces.forEach((p, i) => { shadow.rot[index.get(keyOf(p.center))] = matMul(Q, puzzle.rot[i]); });
    return { facelets: P.cubeFacelets(shadow, 3), frame: Q };
  }

  /** 3x3 moves found for cube3View(puzzle), as moves of `puzzle` held as it is. */
  const fromCube3 = (puzzle, moves, Q) => moves.map((t) => toPlayerFrame(puzzle, t, Q));

  /** Which solver runs a puzzle: "twisty" (this file), "cube3" (the 3x3 engine) or null. */
  const engineOf = (id) => ENGINES[id] || (Object.prototype.hasOwnProperty.call(DEFS, id) ? "twisty" : null);
  const canSolve = (id) => engineOf(id) !== null;

  /** Solve `puzzle` (a Twisty.Puzzle of solver `id`): {steps, moves, count, optimal, seconds}. */
  function solve(id, puzzle) {
    if (id === "sq1") return square1.solve(puzzle);
    if (id === "megaminx") return megaminx.solve(puzzle);
    const started = Date.now();
    const solver = setup(id), Q = frameOf(solver, puzzle);
    let state = readState(solver.stages[0].model, puzzle, Q);
    const steps = [];
    for (const stage of solver.stages) {
      const path = idaStar(stage, stage.coords.map((c) => c.encode(state)));
      if (path === null) throw new Error("không tìm được lời giải");
      for (const m of path) state = move(stage.model, state, m);
      const moves = path.map((m) => toPlayerFrame(puzzle, stage.tokens[m], Q));
      if (moves.length) steps.push({ title: stage.title(moves.length), moves, explanation: stage.explanation });
    }
    const moves = steps.flatMap((s) => s.moves);
    return { steps, moves, count: moves.length, optimal: true, seconds: (Date.now() - started) / 1000 };
  }

  /** How many positions at each distance (the first table of a solver whose table is exact). */
  function distanceCounts(id) {
    const counts = [];
    for (const d of setup(id).stages[0].tables[0].dist) if (d !== 255) counts[d] = (counts[d] || 0) + 1;
    return counts;
  }

  /**
   * Positions at each distance for a solver's first stage, counted by BFS over all its
   * coordinates together (a bit per position visited): the size of the state space and
   * God's number, without a table of distances that would not fit.
   */
  function countPositions(id) {
    const { coords, M } = setup(id).stages[0];
    const total = coords.reduce((a, c) => a * c.size, 1);
    const seen = new Uint8Array(Math.ceil(total / 8));
    const encode = (v) => v.reduce((j, x, c) => j * coords[c].size + x, 0);
    const decode = (j) => {
      const v = new Array(coords.length);
      for (let c = coords.length - 1; c >= 0; c--) { v[c] = j % coords[c].size; j = (j - v[c]) / coords[c].size; }
      return v;
    };
    let frontier = [encode(coords.map((c) => c.solved))];
    seen[frontier[0] >> 3] |= 1 << (frontier[0] & 7);
    const counts = [];
    while (frontier.length) {
      counts.push(frontier.length);
      const next = [];
      for (const j of frontier) {
        const v = decode(j);
        for (let m = 0; m < M; m++) {
          let k = 0;
          for (let c = 0; c < coords.length; c++) k = k * coords[c].size + coords[c].next[v[c] * M + m];
          const byte = Math.floor(k / 8), bit = 1 << (k % 8);
          if (!(seen[byte] & bit)) { seen[byte] |= bit; next.push(k); }
        }
      }
      frontier = next;
    }
    return counts;
  }

  return { pieceModel, readState, solvedState, move, orbits, rank, unrank, solve, canSolve, engineOf, distanceCounts,
           countPositions, setup, cube3View, fromCube3, toPlayerFrame, square1, megaminx };
})();

if (typeof module !== "undefined") module.exports = TwistySolver;
