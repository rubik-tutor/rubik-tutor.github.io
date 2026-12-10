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

    /**
     * Many ways into a phase-2 cube shape, all with the fewest slashes. Phase 1 searches
     * shapes (colours do not matter to it), so it keeps one path per shape; but two paths
     * to one shape leave the colours in different states, and phase 2 may find one of
     * them much shorter. So: BFS over shapes remembering every parent on a shortest path,
     * walk back from the goal shapes to mark the shapes on such paths, then enumerate the
     * paths themselves (at most `limit`). The "short" method runs phase 2 after each,
     * bounded by the best total so far — the two-phase idea of trading time for length.
     */
    function phase1Many(start, limit) {
      if (phase2Solvable(start)) return [{ path: [], state: start }];
      const depth = new Map([[key(start), 0]]), parents = new Map(), goals = [];
      let frontier = [start], d = 0;
      while (frontier.length && !goals.length) {
        d++;
        const next = [];
        for (const st of frontier) {
          const ks = key(st);
          for (const [a, b] of slashTurns(st)) {
            const z = slash(turn(st, a, b)), k = key(z);
            if (!depth.has(k)) {
              depth.set(k, d); parents.set(k, new Set()); next.push(z);
              if (phase2Solvable(z)) goals.push(k);
            }
            if (depth.get(k) === d) parents.get(k).add(ks);
          }
        }
        frontier = next;
      }
      const on = new Set(goals);
      for (let layer = goals; layer.length;) {
        const up = [];
        for (const k of layer) for (const pk of parents.get(k) || []) if (!on.has(pk)) { on.add(pk); up.push(pk); }
        layer = up;
      }
      const out = [], path = [];
      const walk = (st, i) => {
        if (i === d) { if (phase2Solvable(st)) out.push({ path: path.slice(), state: st }); return; }
        for (const [a, b] of slashTurns(st)) {
          if (out.length >= limit) return;
          const z = slash(turn(st, a, b)), k = key(z);
          if (depth.get(k) !== i + 1 || !on.has(k)) continue;
          path.push([a, b]);
          walk(z, i + 1);
          path.pop();
        }
      };
      walk(start, 0);
      return out;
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

    function phase2Search(st, maxDepth = 30) {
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
      for (let bound = 0; bound <= maxDepth; bound++) if (dfs(start.c, start.e, start.p, start.mid, bound, true)) return { path, last: [last.a, last.b] };
      if (maxDepth < 30) return null;                        // nothing shorter than asked
      throw new Error("Square-1: phase 2 found nothing");
    }

    function solve(puzzle, method) {
      const started = Date.now();
      const st = read(puzzle);
      let one = phase1(st), two = phase2Search(one.state);
      if (method === "short") {
        // Phase 2 only has to beat the best so far: its depth bound prunes the rest.
        for (const cand of phase1Many(st, 400)) {
          if (Date.now() - started > 4000) break;           // a time budget, like the 3x3's two-phase
          const bound = one.path.length + two.path.length - cand.path.length - 1;
          if (bound < 0) continue;
          const t2 = phase2Search(cand.state, bound);
          if (t2) { one = cand; two = t2; }
        }
      }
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

    return { read, applyToken, isCube, phase2Solvable, solve, goalKeys, phase1, phase1Many, phase2Search };
  })();

  // -- piece by piece, then commutators (Megaminx, 4x4x4) ----------------------------------------
  /*
   * Puzzles too big for any table are solved like a person does: layer by layer from the
   * bottom, one piece at a time, then the last layer with algorithms — which the machine
   * finds itself. kit(X) is that solver; X describes the puzzle (its moves, which faces
   * every slot touches, the order of the stages). Megaminx and 4x4x4 both use it.
   *
   * One piece at a time: IDA* with only the moves around the target slot and around the
   * piece; the heuristic is the largest of small pattern databases: the piece alone, pairs
   * of pieces already solved (so the search puts them back) and, on a 4x4, the colour sets
   * of the centres (any of the four white centres will do on the white face). A piece
   * stuck far away is first lifted into the U layer. Every search has a node budget, and a
   * ladder of fallbacks (wider move sets) keeps each step bounded.
   *
   * The last layer: commutators [X, Y] = X Y X⁻¹ Y⁻¹. When the slots X moves and the slots
   * Y moves share exactly one slot s, [X, Y] is a 3-cycle of s, X⁻¹(s) and Y(s) and
   * touches nothing else. The machine tries short X against every turn Y and keeps those
   * whose 3-cycle stays in the U layer (an A-perm is one of them), plus twists
   * ([(A B A⁻¹ B⁻¹)^k, U]), the classic edge flipper A B U B⁻¹ U⁻¹ A⁻¹ and any known
   * algorithm the puzzle offers (the 4x4's parity fixes), each checked to stay in the U
   * layer. Breadth-first search over those macros finishes the last layer in steps.
   */
  const OVER = Symbol("over budget");

  /** k-subsets of `domain` (slots) as a coordinate: rank <-> bit mask, with a move table. */
  function subsetCoordinate(model, domain, k) {
    const index = new Map(domain.map((j, i) => [j, i])), masks = [];
    const rec = (start, mask, left) => {
      if (!left) { masks.push(mask); return; }
      for (let i = start; i < domain.length; i++) rec(i + 1, mask | (1 << i), left - 1);
    };
    rec(0, 0, k);
    const rankOf = new Map(masks.map((m, r) => [m, r])), M = model.tokens.length;
    const next = new Int32Array(masks.length * M);
    masks.forEach((mask, r) => {
      for (let m = 0; m < M; m++) {
        let out = 0;
        for (let i = 0; i < domain.length; i++) if (mask & (1 << i)) out |= 1 << index.get(model.dest[m][domain[i]]);
        next[r * M + m] = rankOf.has(out) ? rankOf.get(out) : -1;      // -1: the move leaves the domain
      }
    });
    /** Rank of the set of domain slots holding a piece of `group` (home slots). */
    const encode = (state, group) => rankOf.get(domain.reduce((a, j, i) => (group.has(state.piece[j]) ? a | (1 << i) : a), 0));
    return { size: masks.length, next, encode, domain };
  }

  function kit(X) {
    const { model } = X, slots = model.slots, M = X.tokens.length, NV = slots.length * 3;
    const inverse = (t) => X.puzzle.invert(t);
    const step = new Int16Array(NV * M);
    for (let m = 0; m < M; m++) {
      for (let j = 0; j < slots.length; j++) {
        for (let o = 0; o < slots[j].k; o++) step[(j * 3 + o) * M + m] = model.dest[m][j] * 3 + (o + model.twist[m][j]) % slots[j].k;
      }
    }
    const faces = X.faces;
    const near = slots.map((_, j) => [...new Set(slots.flatMap((_, i) =>
      (faces[i].filter((f) => faces[j].includes(f)).length >= 2 ? faces[i] : [])))].filter((f) => !X.avoid.includes(f)));
    const names = [...new Set(model.parsed.map((p) => p.name))];
    const nameId = model.parsed.map((p) => names.indexOf(p.name));
    const axisId = model.parsed.map((p) => model.parsed.findIndex((q) => parallel(q.move.axis, p.move.axis)));
    const uLayer = new Set(X.uSlots);
    const tables = new Map();
    /*
     * In the last layer a piece's orientation counts from its U sticker: 0 = U colour up.
     * (The model's orientation counts from whichever sticker comes first around the slot,
     * which differs from slot to slot.) upIdx: which sticker of each U slot faces up.
     * A twist in that convention: raw twist + up(from) - up(to), whatever the piece.
     */
    const upIdx = X.uSlots.map((j) => {
      const n = slots[j].normals;
      return n.reduce((best, v, i) => (dot(v, X.up) > dot(n[best], X.up) ? i : best), 0);
    });
    const kOf = X.uSlots.map((j) => slots[j].k);
    const upTwist = (raw, from, to) => (((raw + upIdx[from] - upIdx[to]) % kOf[to]) + kOf[to]) % kOf[to];

    /** BFS distances over `coords` (each {size, next}) from the start values, with the moves `toks`. */
    function bfs(key, coords, start, toks) {
      if (tables.has(key)) return tables.get(key);
      const sizes = coords.map((c) => c.size), total = sizes.reduce((a, b) => a * b, 1);
      const dist = new Uint8Array(total).fill(255), vals = new Array(coords.length);
      const s0 = start.reduce((a, v, i) => a * sizes[i] + v, 0);
      dist[s0] = 0;
      for (let d = 0, frontier = [s0]; frontier.length; d++) {
        const nextF = [];
        for (const x of frontier) {
          let r = x;
          for (let i = coords.length - 1; i >= 0; i--) { vals[i] = r % sizes[i]; r = (r - vals[i]) / sizes[i]; }
          for (const m of toks) {
            let y = 0, ok = true;
            for (let i = 0; i < coords.length && ok; i++) {
              const v = coords[i].next[vals[i] * M + m];
              if (v < 0) ok = false; else y = y * sizes[i] + v;
            }
            if (ok && dist[y] === 255) { dist[y] = d + 1; nextF.push(y); }
          }
        }
        frontier = nextF;
      }
      tables.set(key, dist);
      return dist;
    }
    const pieceCoord = { size: NV, next: step };
    const tokensOf = (fs) => [...new Set([...fs].flatMap((f) => X.faceTokens(f)))];

    /**
     * IDA* over trackers (each {coord, value}) until every table says 0. tabs: [{dist, pos}]
     * (pos = tracker indices, in the table's order); extraH(v) adds a custom estimate.
     */
    function ida(trackers, tabs, toks, maxDepth, budget, extraH) {
      const n = trackers.length, nexts = trackers.map((t) => t.coord.next), sizes = trackers.map((t) => t.coord.size);
      const h = (v) => {
        let best = extraH ? extraH(v) : 0;
        for (const { dist, pos } of tabs) {
          let y = 0;
          for (const i of pos) y = y * sizes[i] + v[i];
          if (dist[y] > best) best = dist[y];
        }
        return best;
      };
      const stack = [Int32Array.from(trackers.map((t) => t.value))];
      for (let d = 0; d <= maxDepth; d++) stack.push(new Int32Array(n));
      const path = [];
      let nodes = 0;
      const dfs = (depth, left, last) => {
        const v = stack[depth], e = h(v);
        if (e === 0) return true;
        if (e > left) return false;
        if (++nodes > budget) throw OVER;
        const w = stack[depth + 1];
        for (const m of toks) {
          if (last >= 0 && (nameId[m] === nameId[last] || (axisId[m] === axisId[last] && nameId[m] < nameId[last]))) continue;
          for (let i = 0; i < n; i++) w[i] = nexts[i][v[i] * M + m];
          path.push(m);
          if (dfs(depth + 1, left - 1, m)) return true;
          path.pop();
        }
        return false;
      };
      try {
        for (let d = h(stack[0]); d <= maxDepth; d++) if (dfs(0, d, -1)) return path.slice();
      } catch (e) { if (e !== OVER) throw e; }
      return null;
    }

    /** Colour sets solved so far (a set is kept only once it is solved). */
    const solvedSets = new Set();
    /** Trackers + tables that keep the solved colour sets (4x4, 5x5 centres) solved under `toks`. */
    function keepSets(state, toks) {
      const out = [];
      for (const s of (X.sets || []).filter((s) => solvedSets.has(s.name))) {
        out.push({ tracker: { coord: s.coord, value: s.coord.encode(state, s.group) },
                   dist: bfs("set" + s.name + "|" + toks.join(","), [s.coord], [s.home], toks) });
      }
      return out;
    }

    /**
     * Move `target` home (or, `toU`, anywhere into the U layer) while every solved piece
     * the moves can touch comes back home.
     */
    function place(state, target, solved, extra, maxDepth, toU, budget) {
      const where = new Map();
      state.piece.forEach((p, j) => where.set(p, j * 3 + state.ori[j]));
      const cur = Math.floor(where.get(target) / 3);
      const toks = tokensOf(new Set([...(toU ? near[cur] : [...faces[target], ...near[target]]), ...faces[cur], ...extra]));
      const touched = new Set();
      for (const m of toks) for (let j = 0; j < slots.length; j++) if (model.dest[m][j] !== j || model.twist[m][j]) touched.add(j);
      const keep = solved.filter((p) => touched.has(p));
      const trackers = [target, ...keep].map((p) => ({ coord: pieceCoord, value: where.get(p) }));
      const tabs = [];
      for (let i = 0; i < keep.length; i += 2) {
        const g = keep.slice(i, i + 2);
        tabs.push({ dist: bfs(g.join(",") + "|" + toks.join(","), g.map(() => pieceCoord), g.map((p) => p * 3), toks),
                    pos: g.map((_, k) => 1 + i + k) });
      }
      for (const s of keepSets(state, toks)) { trackers.push(s.tracker); tabs.push({ dist: s.dist, pos: [trackers.length - 1] }); }
      // The target with its solved neighbours (sharing two faces): inserting one means
      // moving the other out of the way and back, which no single-piece table sees.
      if (!toU) {
        keep.forEach((p, i) => {
          if (faces[p].filter((f) => faces[target].includes(f)).length < 2) return;
          tabs.push({ dist: bfs(target + "," + p + "|" + toks.join(","), [pieceCoord, pieceCoord], [target * 3, p * 3], toks), pos: [0, 1 + i] });
        });
      }
      if (toU) return ida(trackers, tabs, toks, maxDepth, budget, (v) => (uLayer.has(Math.floor(v[0] / 3)) ? 0 : 1));
      tabs.push({ dist: bfs(target + "|" + toks.join(","), [pieceCoord], [target * 3], toks), pos: [0] });
      return ida(trackers, tabs, toks, maxDepth, budget, null);
    }

    /** Moves (indices) of the shortest pure 3-cycle taking `target` home, its third slot unsolved. */
    function cyclePath(state, target, solved) {
      const kept = new Set(solved);
      for (const t of (X.sets || []).filter((t) => solvedSets.has(t.name))) for (const x of t.group) kept.add(x);
      const at = state.piece.indexOf(target);
      for (const c of centreCycles().get(at + ">" + target) || []) {
        if (kept.has(c.r)) continue;
        const path = c.moves.map((t) => model.index[t]);
        let st = state;
        for (const m of path) st = move(model, st, m);
        if (st.ori[target] === 0) return path;           // a wing comes home the right way round
      }
      return null;
    }

    function placeAll(state, slotsToSolve, solved, moves) {
      for (const target of slotsToSolve) {
        if (X.cycled && X.cycled(target)) {
          // A short path if there is one, else a pure 3-cycle; the ladder below last.
          const cyc = cyclePath(state, target, solved);
          const short = place(state, target, solved, X.allFaces, Math.min(cyc ? cyc.length - 1 : 7, 5), false, cyc ? 1.5e4 : 2e5);
          const path = short || cyc;
          if (path) {
            for (const m of path) state = move(model, state, m);
            moves.push(...path);
            solved.push(target);
            continue;
          }
        }
        const lift = (budget) => {
          const up = place(state, target, solved, X.free || ["U"], 8, true, budget);
          if (!up) return null;
          let st = state;
          for (const m of up) st = move(model, st, m);
          const down = place(st, target, solved, X.free || ["U"], 9, false, budget);
          return down && [...up, ...down];
        };
        const path = X.early(target)
          ? place(state, target, solved, X.allFaces, 8, false, 3e6) || lift(Infinity)
          : place(state, target, solved, X.free || ["U"], 7, false, 3e5) || lift(3e5) ||
            place(state, target, solved, X.allFaces, 7, false, 2e6) || lift(Infinity);
        if (!path) throw new Error("không đặt được một viên");
        for (const m of path) state = move(model, state, m);
        moves.push(...path);
        solved.push(target);
      }
      return state;
    }

    /** A stage of colour sets (4x4 centres): IDA* with tables over pairs of sets. */
    function setStage(state, stage) {
      const toks = stage.tokens.map((t) => model.index[t]);
      const trackers = [], tabs = [];
      for (const names of stage.tables) {
        const sets = names.map((nm) => stage.sets.find((s) => s.name === nm));
        const pos = sets.map((s) => {
          trackers.push({ coord: s.coord, value: s.coord.encode(state, s.group) });
          return trackers.length - 1;
        });
        tabs.push({ dist: bfs("sets" + names.join() + "|" + toks.join(","), sets.map((s) => s.coord), sets.map((s) => s.home), toks), pos });
      }
      const path = ida(trackers, tabs, toks, 20, Infinity, null);
      if (!path) throw new Error("không giải được các tâm");
      for (const m of path) state = move(model, state, m);
      for (const name of stage.solves || stage.sets.map((s) => s.name)) solvedSets.add(name);
      return { state, path };
    }

    /*
     * Centres one piece at a time (5x5): too many for one search. Same-coloured centres
     * are interchangeable, so before each piece the labels are dealt again: a piece of
     * colour c already on face c counts as home where it is, the others get the free
     * homes. Then place() moves one of them home like any piece, keeping the sets solved
     * before and the pieces of this set already placed. The pair (piece, free home)
     * with the shortest path is kept.
     */
    /*
     * Pure 3-cycles (5x5), for pieces that every short path would break something to
     * place: [s, a t a⁻¹] with s a slice, a a face turn and t a slice or a face turn —
     * the classic centre commutator r U' l' U r' U' l U, or the wing commutator
     * 2R U R' U' 2R' U R U' — kept when it moves exactly three slots, then conjugated by
     * up to four turns (u C u⁻¹ moves the same three pieces, from other slots).
     * byPair: "p>q" -> [{r, moves}], shortest first: the piece at p goes to q, the one
     * at q to r, r's to p.
     */
    let CYCLES = null;
    function centreCycles() {
      if (CYCLES) return CYCLES;
      const best = new Map(), queue = [];
      const keyOf = (c) => { const i = c.indexOf(Math.min(...c)); return [0, 1, 2].map((k) => c[(i + k) % 3]).join(">"); };
      const add = (cyc, moves) => {
        const k = keyOf(cyc);
        if (best.has(k) && best.get(k).moves.length <= moves.length) return;
        best.set(k, { cyc, moves });
        queue.push(k);
      };
      const back = (seq) => [...seq].reverse().map(inverse);
      for (const sl of X.cycleSlices) {
        for (const a of X.cycleFaces) {
          for (const t of [...X.cycleSlices, ...X.cycleFaces]) {
            if (model.parsed[model.index[t]].name === model.parsed[model.index[a]].name) continue;
            const y = [a, t, inverse(a)], moves = [sl, ...y, inverse(sl), ...back(y)];
            const st = run(moves), ch = st.piece.map((q, j) => (q !== j || st.ori[j] ? j : -1)).filter((j) => j >= 0);
            if (ch.length !== 3) continue;
            const to = (x) => st.piece.indexOf(x);                       // where the piece from slot x went
            add([ch[0], to(ch[0]), to(to(ch[0]))], moves);
          }
        }
      }
      const conj = [...X.cycleFaces, ...X.cycleSlices];
      for (let i = 0; i < queue.length; i++) {
        const { cyc, moves } = best.get(queue[i]);
        if (moves.length >= 16) continue;   // up to four turns around the commutator
        for (const u of conj) {
          const m = model.index[inverse(u)];
          add(cyc.map((x) => model.dest[m][x]), [u, ...moves, inverse(u)]);
        }
      }
      const byPair = new Map();
      for (const { cyc, moves } of best.values()) {
        for (let k = 0; k < 3; k++) {
          const [pp, q, r] = [cyc[k], cyc[(k + 1) % 3], cyc[(k + 2) % 3]], key2 = pp + ">" + q;
          if (!byPair.has(key2)) byPair.set(key2, []);
          byPair.get(key2).push({ r, moves });
        }
      }
      for (const list of byPair.values()) list.sort((x, y) => x.moves.length - y.moves.length);
      CYCLES = byPair;
      return CYCLES;
    }

    function centreStage(state, stage) {
      const out = [];
      for (const name of stage.centres) {
        const set = X.sets.find((s) => s.name === name), homes = [...set.group];
        for (;;) {
          const inPlace = homes.filter((h) => set.group.has(state.piece[h]));
          if (inPlace.length === homes.length) break;
          const free = homes.filter((h) => !inPlace.includes(h));
          const outside = state.piece.map((p, j) => (set.group.has(p) && !homes.includes(j) ? j : -1)).filter((j) => j >= 0);
          // deal the labels: in place -> their slot, piece at j -> h, the rest -> other free homes
          const deal = (j, h) => {
            const piece = state.piece.slice(), rest = free.filter((x) => x !== h);
            inPlace.forEach((x) => { piece[x] = x; });
            piece[j] = h;
            outside.filter((x) => x !== j).forEach((x, i) => { piece[x] = rest[i]; });
            return { piece, ori: state.ori };
          };
          let best = null;
          // a pure 3-cycle: piece at j to home h, the third slot anything not yet solved
          const kept = new Set(inPlace);
          for (const t of (X.sets || []).filter((t) => solvedSets.has(t.name))) for (const x of t.group) kept.add(x);
          for (const h of free) {
            for (const j of outside) {
              const c = (centreCycles().get(j + ">" + h) || []).find((e) => !kept.has(e.r) && e.r !== h);
              if (c && (!best || c.moves.length < best.path.length)) best = { st: deal(j, h), path: c.moves.map((t) => model.index[t]) };
            }
          }
          // a shorter path that need not be a pure 3-cycle (early pieces: 1 to 5 moves)
          for (const h of free) {
            for (const j of outside) {
              const limit = Math.min(best ? best.path.length - 1 : 9, best ? 4 : 6);
              if (limit < 1) continue;
              const st = deal(j, h), path = place(st, h, inPlace, X.allFaces, limit, false, best ? 1e4 : 2e5);
              if (path && (!best || path.length < best.path.length)) best = { st, path };
            }
          }
          if (!best) throw new Error("không đặt được một viên tâm");
          state = best.st;
          for (const m of best.path) state = move(model, state, m);
          out.push(...best.path);
        }
        solvedSets.add(name);
      }
      return { state, path: out };
    }

    function firstLayers(state) {
      solvedSets.clear();                       // a new solve: nothing solved yet
      const solved = X.fixed.slice();
      const out = [];
      for (const stage of X.stages) {
        const moves = [];
        if (stage.sets) { const r = setStage(state, stage); state = r.state; moves.push(...r.path); }
        else if (stage.centres) { const r = centreStage(state, stage); state = r.state; moves.push(...r.path); }
        else state = placeAll(state, stage.slots, solved, moves);
        out.push(moves.map((m) => X.tokens[m]));
      }
      return { state, stages: out };
    }

    // -- the last layer --
    let MACROS = null;
    const run = (seq) => { let st = solvedState(model); for (const t of seq) st = move(model, st, model.index[t]); return st; };
    /** Slots a sequence changes (a centre only if its colour changes). */
    const ignore = new Set(X.ignore || []);
    const changed = (st) => st.piece.map((p, j) => (!ignore.has(j) && (slots[j].k === 1 ? X.colour[p] !== X.colour[j] : p !== j || st.ori[j]) ? j : -1))
                                   .filter((j) => j >= 0);
    function macros() {
      if (MACROS) return MACROS;
      const u = X.uSlots;
      const found = new Map();
      const add = (moves) => {
        const st = run(moves), ch = changed(st);
        if (!ch.length || ch.some((j) => !uLayer.has(j))) return;
        const key = u.map((j) => st.piece[j] + ":" + st.ori[j]).join(",");
        if (!found.has(key) || found.get(key).moves.length > moves.length) {
          const dest = u.map((j) => u.indexOf(st.piece.indexOf(j)));
          found.set(key, { moves, dest, twist: u.map((j, i) => upTwist(st.ori[st.piece.indexOf(j)], i, dest[i])) });
        }
      };
      const xs = X.macroTokens, face = (t) => model.parsed[model.index[t]].name;
      const ySupp = xs.map((y) => new Set(changed(run([y]))));
      const back = (x) => [...x].reverse().map(inverse);
      const tryX = (x) => {
        const sx = changed(run(x));
        xs.forEach((y, i) => {
          let shared = 0;
          for (const j of sx) if (ySupp[i].has(j)) shared++;
          if (shared === 1) add([...x, y, ...back(x), inverse(y)]);
        });
      };
      for (const a of xs) {
        tryX([a]);
        for (const b of xs) {
          if (face(a) === face(b)) continue;
          tryX([a, b]);
          for (const c of xs) if (face(b) !== face(c)) tryX([a, b, c]);
        }
      }
      const quarter = xs.filter((t) => !/2'?$/.test(t) && !t.startsWith("2") && face(t) !== "U");
      for (const a of quarter) {
        for (const b of quarter) {
          if (face(a) === face(b)) continue;
          const y = [a, b, inverse(a), inverse(b)];
          for (let k = 1; k <= 6; k++) tryX(Array.from({ length: k }, () => y).flat());
        }
      }
      for (const t of X.uTurns) add([t]);
      for (const a of xs) for (const b of xs) if (face(a) !== face(b)) add([a, b, "U", inverse(b), "U'", inverse(a)]);
      for (const alg of X.knownAlgs || []) {
        for (const t of X.uTurns.concat([""])) add([...(t ? [t] : []), ...alg.split(" ")]);
        // U t U⁻¹: the same algorithm on other pieces, still clear of the corners
        if (X.conjugateKnown) for (const t of X.uTurns) add([t, ...alg.split(" "), inverse(t)]);
      }
      MACROS = [...found.values()].sort((p, q) => p.moves.length - q.moves.length);
      return MACROS;
    }

    /** BFS over macros on the last layer until `goal.done`; states told apart by `goal.key`. */
    function finish(ll, goal) {
      const use = macros().filter(goal.use);
      if (goal.done(ll)) return { ll, moves: [] };
      const apply = (st, m) => {
        const piece = st.piece.slice(), ori = st.ori.slice();
        m.dest.forEach((d, i) => { piece[d] = st.piece[i]; ori[d] = (st.ori[i] + m.twist[i]) % st.k[i]; });
        return { piece, ori, k: st.k };
      };
      const seen = new Set([goal.key(ll)]);
      let frontier = [{ st: ll, path: [] }];
      while (frontier.length) {
        const nextF = [];
        for (const { st, path } of frontier) {
          for (const m of use) {
            const s2 = apply(st, m), k = goal.key(s2);
            if (seen.has(k)) continue;
            seen.add(k);
            const p2 = [...path, m];
            if (goal.done(s2)) return { ll: s2, moves: p2.flatMap((x) => x.moves) };
            nextF.push({ st: s2, path: p2 });
          }
        }
        frontier = nextF;
      }
      throw new Error("lớp cuối không giải được");
    }

    /** Same layer twice in a row becomes one turn (or none): R R2 = R', R R' = nothing. */
    function simplify(moves, order) {
      const out = [];
      for (const t of moves) {
        const last = out[out.length - 1];
        const a = model.parsed[model.index[t]], b = last && model.parsed[model.index[last]];
        if (b && a.name === b.name) {
          out.pop();
          const amount = T.shortest(a.amount + b.amount, order);
          if (amount) out.push(T.formatToken(a.name, amount, "cube"));
        } else out.push(t);
      }
      return out;
    }

    /** The last-layer goals of a method (X.lastLayers: method id -> goals), default first. */
    const goalsOf = (method) => (X.lastLayers ? X.lastLayers[method] || Object.values(X.lastLayers)[0] : []);

    function solve(puzzle, method) {
      const started = Date.now();
      const Q = X.frame(puzzle);
      const first = firstLayers(readState(model, puzzle, Q));
      const u = X.uSlots;
      const piece = u.map((j) => u.indexOf(first.state.piece[j]));
      let ll = { piece, ori: u.map((j, i) => upTwist(first.state.ori[j], piece[i], i)), k: kOf };
      const parts = first.stages.map((moves, i) => ({ moves, title: X.stages[i].title, explanation: X.stages[i].explanation }));
      for (const goal of goalsOf(method)) {
        const r = finish(ll, goal);
        ll = r.ll;
        parts.push({ moves: r.moves, title: goal.title, explanation: goal.explanation });
      }
      const steps = [];
      for (const part of parts) {
        const ms = simplify(part.moves, X.order).map((t) => toPlayerFrame(puzzle, t, Q));
        if (ms.length) steps.push({ title: `${part.title} — ${ms.length} nước`, moves: ms, explanation: part.explanation });
      }
      const moves = steps.flatMap((s) => s.moves);
      return { steps, moves, count: moves.length, optimal: false, seconds: (Date.now() - started) / 1000 };
    }

    /** For the tests: are the macros pure, and how far does each last-layer goal reach? */
    function lastLayerReach(method) {
      const list = macros();
      const pure = list.every((m) => changed(run(m.moves)).every((j) => uLayer.has(j)));
      const k = u0().k;
      const reach = goalsOf(method).map((goal) => {
        const use = list.filter(goal.use), start = u0();
        const seen = new Set([goal.key(start)]);
        let frontier = [start];
        while (frontier.length) {
          const nextF = [];
          for (const st of frontier) {
            for (const m of use) {
              const piece = st.piece.slice(), ori = st.ori.slice();
              m.dest.forEach((d, i) => { piece[d] = st.piece[i]; ori[d] = (st.ori[i] + m.twist[i]) % k[i]; });
              const s2 = { piece, ori, k }, key = goal.key(s2);
              if (!seen.has(key)) { seen.add(key); nextF.push(s2); }
            }
          }
          frontier = nextF;
        }
        return seen.size;
      });
      return { pure, reach, macros: list.length };
    }
    const u0 = () => ({ piece: X.uSlots.map((_, i) => i), ori: X.uSlots.map(() => 0), k: X.uSlots.map((j) => slots[j].k) });

    return { solve, lastLayerReach, macros, simplify, cycles: centreCycles, run };
  }

  /** Last-layer goals: `idx` = positions (in uSlots) of one kind of piece. */
  const llGoal = (idx, extra = {}) => ({
    key: (st) => idx.map((i) => st.piece[i] * 4 + st.ori[i]).join(","),
    done: (st) => idx.every((i) => st.piece[i] === i && st.ori[i] === 0),
    ...extra,
  });
  const touches = (m, idx) => idx.some((i) => m.dest[i] !== i || m.twist[i]);
  const twists = (m, idx) => idx.some((i) => m.twist[i]);
  /** Goal: the pieces at positions `idx` all oriented (wherever they are). */
  const oriGoal = (idx, extra = {}) => ({
    key: (st) => idx.map((i) => st.ori[i]).join(","),
    done: (st) => idx.every((i) => st.ori[i] === 0),
    ...extra,
  });
  const permParity = (list) => { let p = 0; for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[j] < list[i]) p ^= 1; return p; };

  /** The rotation taking the current positions of two centre-like pieces (indices) home. */
  function frameFromTwo(puzzle, ia, ib) {
    const basis = (a, b) => { const e1 = norm(a), e2 = norm(b.map((x, i) => x - dot(b, e1) * e1[i])); return [e1, e2, cross(e1, e2)]; };
    const now = basis(puzzle.center(ia), puzzle.center(ib));
    const home = basis(puzzle.pieces[ia].center, puzzle.pieces[ib].center);
    return matMul(transpose(home), now);            // Q · now_i = home_i
  }

  // -- Megaminx ----------------------------------------------------------------------------------
  const megaminx = (() => {
    const FACES = ["U", "F", "R", "BR", "BL", "L", "DR", "DBR", "B", "DBL", "DL", "D"];
    const UPPER = ["F", "R", "BR", "BL", "L"];
    const FACE_OF = { U: "U", F: "F", R: "R", b1: "BR", b2: "BL", L: "L", b3: "DR", b4: "DBR", B: "B", b5: "DBL", b6: "DL", D: "D" };
    let K = null, X = null;
    function setupMega() {
      if (K) return K;
      const puzzle = P.megaminx();
      const tokens = FACES.flatMap((f) => [f, f + "2", f + "'", f + "2'"]);
      const model = pieceModel(puzzle, tokens), slots = model.slots;
      const faces = slots.map((s) => puzzle.pieces[s.piece].faces.filter((f) => f.color).map((f) => FACE_OF[f.color]));
      const kindOf = (fs) => fs.map((f) => (f === "U" ? "U" : f === "D" ? "D" : UPPER.includes(f) ? "u" : "l")).sort().join("");
      const of = (k) => slots.map((_, j) => j).filter((j) => kindOf(faces[j]) === k);
      const around = (kinds, ring) => {
        const out = [];
        for (const f of ring) for (const j of kinds.flatMap(of)) if (faces[j].includes(f) && !out.includes(j)) out.push(j);
        return out;
      };
      const SAME = "Như trên.";
      const uSlots = slots.map((_, j) => j).filter((j) => faces[j].includes("U") && slots[j].k > 1);
      const ui = (k) => uSlots.map((j, i) => (slots[j].k === k ? i : -1)).filter((i) => i >= 0);
      const edges = ui(2), corners = ui(3);
      X = {
        puzzle, tokens, model, faces, uSlots, avoid: ["D"], allFaces: FACES, order: 5,
        up: norm(puzzle.pieces.find((q) => q.faces.filter((f) => f.color).length === 1 && q.faces.some((f) => f.color === "U")).center),
        fixed: slots.map((_, j) => j).filter((j) => slots[j].k === 1),           // the centres
        colour: slots.map((s) => s.piece),                                       // (no colour sets here)
        faceTokens: (f) => [0, 1, 2, 3].map((i) => FACES.indexOf(f) * 4 + i),
        early: (j) => faces[j].includes("D"),
        frame: (p) => {
          const centre = (c) => p.pieces.findIndex((q) => q.faces.filter((f) => f.color).length === 1 && q.faces.some((f) => f.color === c));
          return frameFromTwo(p, centre("U"), centre("F"));
        },
        macroTokens: tokens.filter((t) => !t.startsWith("D") || t.startsWith("DR") || t.startsWith("DB") || t.startsWith("DL")),
        uTurns: ["U", "U2", "U'", "U2'"],
        stages: [
          { title: "Ngôi sao: 5 cạnh mặt dưới", slots: of("Dl"),
            explanation: "Từng viên một: IDA* chỉ với các mặt quanh ô đích và quanh viên, pattern database cho chính " +
                         "viên đó và cho từng cặp viên đã xong — để không phá chúng." },
          { title: "5 góc mặt dưới", slots: of("Dll"), explanation: "Như trên. Góc là viên 3 màu: bảng của nó tính cả 3 hướng xoay." },
          { title: "5 cạnh lớp thứ hai", slots: of("ll"),
            explanation: "Như trên; viên nào kẹt ở xa thì được đưa lên lớp U trước rồi mới chèn xuống." },
          { title: "Vòng giữa: 5 góc và 10 cạnh", slots: around(["llu", "lu"], ["DR", "DBR", "B", "DBL", "DL"]),
            explanation: "Như trên, quanh mỗi mặt của vòng dưới lần lượt." },
          { title: "Vòng trên: 5 góc và 5 cạnh", slots: around(["luu", "uu"], UPPER), explanation: "Như trên, quanh mỗi mặt của vòng trên lần lượt." },
        ],
        lastLayers: {
          ll2: [
            llGoal(edges, { use: (m) => touches(m, edges), title: "Lớp cuối — 5 cạnh",
                            explanation: "Máy tự tìm các commutator [X, Y] = X Y X⁻¹ Y⁻¹ chỉ đụng lớp U (X và Y chung đúng " +
                                         "một ô ⇒ đổi vòng 3 viên), rồi BFS trên các công thức đó: ít công thức nhất." }),
            llGoal(corners, { use: (m) => touches(m, corners) && !touches(m, edges), title: "Lớp cuối — 5 góc",
                              explanation: "Như trên, chỉ với các công thức không đụng tới cạnh lớp U: 3-cycle góc và cặp góc " +
                                           "xoay ngược nhau." }),
          ],
          ll4: [
            oriGoal(edges, { use: (m) => twists(m, edges), title: "Lớp cuối 1/4 — định hướng cạnh",
                             explanation: "Chỉ quan tâm cạnh nào bị lật (2⁴ = 16 trường hợp): BFS trên các công thức máy tìm " +
                                          "được, ít công thức nhất." }),
            llGoal(edges, { use: (m) => touches(m, edges), title: "Lớp cuối 2/4 — hoán vị cạnh",
                            explanation: "Đưa cạnh về đúng chỗ mà vẫn giữ hướng đã làm: BFS trên 3-cycle cạnh và xoay U." }),
            oriGoal(corners, { use: (m) => twists(m, corners) && !touches(m, edges), title: "Lớp cuối 3/4 — định hướng góc",
                               explanation: "Các công thức không đụng cạnh lớp U: cặp góc xoay ngược nhau [(A B A⁻¹ B⁻¹)ᵏ, Y]." }),
            llGoal(corners, { use: (m) => touches(m, corners) && !touches(m, edges), title: "Lớp cuối 4/4 — hoán vị góc",
                              explanation: "3-cycle góc không đụng cạnh lớp U; góc về đúng chỗ, giữ hướng đã làm." }),
          ],
        },
      };
      void SAME;
      K = kit(X);
      return K;
    }
    return { solve: (p, method) => setupMega().solve(p, method), lastLayerReach: (method) => setupMega().lastLayerReach(method) };
  })();

  // -- 4x4x4 --------------------------------------------------------------------------------------
  /*
   * Layer by layer too, after the centres. No fixed centre: the frame is the one where
   * the down-back-left corner is home (as on the 2x2), which also fixes every face's
   * colour. The centres come first, as colour sets — four white centres are as good as
   * each other: the coordinate is *which* slots hold white pieces (C(24,4) = 10,626
   * values). U and D first, then the four side colours with moves that never take a
   * centre off U or D (outer turns, the two inner horizontal slices), with exact tables
   * over pairs of colours (900,900 entries each).
   * Then the D layer, the middle wings and the last layer, keeping the centres' colours.
   * Parity: 3-cycles (commutators) are even permutations. When the last layer's wings
   * are in an odd permutation — the 4x4's famous "OLL parity", impossible on a 3x3 —
   * only an odd algorithm helps: known parity algorithms are offered as macros too, and
   * kept only if the machine checks they stay in the U layer.
   */
  const cube4 = (() => {
    let K = null;
    function setup4() {
      if (K) return K;
      const puzzle = P.cube(4);
      const outer = ["U", "R", "F", "D", "L", "B"], inner = outer.map((f) => "2" + f), wide = outer.map((f) => f + "w");
      const turnsOf = (f) => [f, f + "2", f + "'"];
      const search = [...outer, ...inner].flatMap(turnsOf);
      const tokens = [...search, ...wide.flatMap(turnsOf)];
      const model = pieceModel(puzzle, tokens), slots = model.slots;
      const colour = slots.map((s) => puzzle.pieces[s.piece].faces.find((f) => f.color).color);
      const faces = slots.map((s) => puzzle.pieces[s.piece].faces.filter((f) => f.color).map((f) => f.color));
      const centres = slots.map((_, j) => j).filter((j) => slots[j].k === 1);
      const all = subsetCoordinate(model, centres, 4);
      const side = centres.filter((j) => colour[j] !== "U" && colour[j] !== "D");
      const sideCoord = subsetCoordinate(model, side, 4);
      const setOf = (coord, c) => {
        const group = new Set(centres.filter((j) => colour[j] === c));
        return { name: c, coord, group, home: coord.encode(solvedState(model), group) };
      };
      const keep = outer.map((c) => setOf(all, c));
      const pieces = (pred) => slots.map((_, j) => j).filter((j) => slots[j].k > 1 && pred(faces[j]));
      const has = (f) => (fs) => fs.includes(f);
      const dEdges = pieces((fs) => fs.length === 2 && fs.includes("D"));
      const dCorners = pieces((fs) => fs.length === 3 && fs.includes("D"));
      const mid = pieces((fs) => fs.length === 2 && !fs.includes("U") && !fs.includes("D"));
      const uSlots = pieces(has("U"));
      const ui = (k) => uSlots.map((j, i) => (slots[j].k === k ? i : -1)).filter((i) => i >= 0);
      const wings = ui(2), corners = ui(3);
      const ref = slots.findIndex((s) => s.k === 3 && s.center.every((x) => x < 0));
      const X = {
        puzzle, tokens, model, faces, uSlots, colour, avoid: ["D"], allFaces: outer, order: 4, fixed: [], up: [0, 1, 0],
        sets: keep,
        // a face's moves: its outer turn and the inner slice next to it
        faceTokens: (f) => [...turnsOf(f), ...turnsOf("2" + f)].map((t) => model.index[t]),
        early: () => false,
        frame: (p) => transpose(p.rot[slots[ref].piece]),
        macroTokens: search,
        uTurns: ["U", "U2", "U'"],
        knownAlgs: [
          "Rw2 B2 U2 Lw U2 Rw' U2 Rw U2 F2 Rw F2 Lw' B2 Rw2",       // OLL parity: flips one edge pair
          "2R2 U2 2R2 Uw2 2R2 Uw2",                                  // PLL parity: swaps two edge pairs
        ],
        stages: [
          { title: "Tâm trắng và vàng", sets: [setOf(all, "U"), setOf(all, "D")], tables: [["U"], ["D"]], tokens: search,
            explanation: "Tâm cùng màu như nhau: toạ độ là tập 4 ô đang chứa màu đó (C(24,4) = 10.626 giá trị). IDA* với " +
                         "một bảng khoảng cách cho mỗi màu." },
          { title: "Tâm 4 mặt bên", sets: [setOf(sideCoord, "F"), setOf(sideCoord, "B"), setOf(sideCoord, "R"), setOf(sideCoord, "L")],
            tables: [["F", "B"], ["R", "L"]], tokens: [...outer, "2U", "2D"].flatMap(turnsOf),
            explanation: "Chỉ dùng các nước không đưa tâm nào ra khỏi mặt trên/dưới (xoay mặt ngoài, hai lát ngang ở giữa). " +
                         "Hai bảng chính xác cho từng cặp màu đối diện, mỗi bảng 900.900 ô." },
          { title: "Lớp dưới: 8 cạnh và 4 góc", slots: [...dEdges, ...dCorners],
            explanation: "Từng viên một bằng IDA*, giữ nguyên màu các tâm (bảng của từng tập màu) và các viên đã xong." },
          { title: "8 cạnh lớp giữa", slots: mid, explanation: "Như trên; viên kẹt ở xa được đưa lên lớp U trước." },
        ],
        lastLayers: {
          ll2: [
            llGoal(corners, { key: (st) => corners.map((i) => st.piece[i] * 4 + st.ori[i]).join(",") + "|" + permParity(wings.map((i) => st.piece[i])),
                              done: (st) => corners.every((i) => st.piece[i] === i && st.ori[i] === 0) && !permParity(wings.map((i) => st.piece[i])),
                              use: () => true, title: "Lớp cuối — góc (và tính chẵn lẻ của cạnh)",
                              explanation: "Commutator do máy tự tìm, cộng hai công thức parity của 4x4: BFS cho góc vào chỗ, đồng thời " +
                                           "đưa hoán vị các cạnh về chẵn — nếu lẻ (“OLL parity”), chỉ công thức parity mới sửa được." }),
            llGoal(wings, { use: (m) => touches(m, wings) && !touches(m, corners), title: "Lớp cuối — 8 cạnh",
                            explanation: "Các 3-cycle cạnh thuần (không đụng góc), tìm bằng BFS: ít công thức nhất." }),
          ],
          ll3: [
            oriGoal(corners, { use: (m) => twists(m, corners), title: "Lớp cuối 1/3 — định hướng góc",
                               explanation: "Chỉ quan tâm góc nào bị xoay (3³ = 27 trường hợp)." }),
            llGoal(corners, { key: (st) => corners.map((i) => st.piece[i] * 4 + st.ori[i]).join(",") + "|" + permParity(wings.map((i) => st.piece[i])),
                              done: (st) => corners.every((i) => st.piece[i] === i && st.ori[i] === 0) && !permParity(wings.map((i) => st.piece[i])),
                              use: () => true, title: "Lớp cuối 2/3 — hoán vị góc (và parity)",
                              explanation: "Công thức không xoay góc: đổi chỗ góc, đồng thời đưa hoán vị cạnh về chẵn — công thức " +
                                           "parity được dùng ở đây nếu cần." }),
            llGoal(wings, { use: (m) => touches(m, wings) && !touches(m, corners), title: "Lớp cuối 3/3 — 8 cạnh",
                            explanation: "Các 3-cycle cạnh thuần (không đụng góc), tìm bằng BFS: ít công thức nhất." }),
          ],
        },
      };
      K = kit(X);
      return K;
    }
    return { solve: (p, method) => setup4().solve(p, method), lastLayerReach: (method) => setup4().lastLayerReach(method) };
  })();

  // -- 5x5x5 --------------------------------------------------------------------------------------
  /*
   * The 4x4's method, one size up. Three kinds of centre: the fixed centre of each face
   * (never moved by outer turns or the second layers 2R, 2U..., so it gives the frame and
   * each face's colour, as on a 3x3), four "x-centres" (diagonal from it) and four
   * "t-centres" (beside it). x- and t-centres never mix: two orbits of 24, each solved as
   * colour sets, C(24,4) = 10,626 values per colour. Edges: 12 midges (the middle piece,
   * a real 3x3 edge) and 24 wings, solved piece by piece like the corners.
   * Parity: a 2R quarter turn is a 4-cycle of wings, so the last layer's wings can be in
   * an odd permutation — fixed by the 4x4's OLL-parity algorithm with inner slices only.
   * The midges cannot: their parity always equals the corners', as on a 3x3.
   */
  const cube5 = (() => {
    let K = null;
    function setup5() {
      if (K) return K;
      const puzzle = P.cube(5);
      const outer = ["U", "R", "F", "D", "L", "B"], inner = outer.map((f) => "2" + f), middle = outer.map((f) => "3" + f);
      const turnsOf = (f) => [f, f + "2", f + "'"];
      const search = [...outer, ...inner].flatMap(turnsOf);
      // The middle slices (3R = M') only inside centre commutators: they move the fixed centres.
      const model = pieceModel(puzzle, [...search, ...middle.flatMap(turnsOf)]), slots = model.slots;
      const colour = slots.map((s) => puzzle.pieces[s.piece].faces.find((f) => f.color).color);
      const faces = slots.map((s) => puzzle.pieces[s.piece].faces.filter((f) => f.color).map((f) => f.color));
      const zeros = (j) => slots[j].center.filter((x) => Math.abs(x) < 1e-6).length;
      const centresOf = (z) => slots.map((_, j) => j).filter((j) => slots[j].k === 1 && zeros(j) === z);
      const fixed = centresOf(2), tCentres = centresOf(1), xCentres = centresOf(0);
      const isSide = (j) => colour[j] !== "U" && colour[j] !== "D";
      const coords = {
        x: subsetCoordinate(model, xCentres, 4), t: subsetCoordinate(model, tCentres, 4),
        sx: subsetCoordinate(model, xCentres.filter(isSide), 4), st: subsetCoordinate(model, tCentres.filter(isSide), 4),
      };
      const setOf = (kind, c) => {
        const coord = coords[kind], group = new Set(coord.domain.filter((j) => colour[j] === c));
        return { name: c + kind, coord, group, home: coord.encode(solvedState(model), group) };
      };
      const keep = outer.flatMap((c) => [setOf("x", c), setOf("t", c)]);
      const pieces = (pred) => slots.map((_, j) => j).filter((j) => slots[j].k > 1 && pred(faces[j]));
      const isMidge = (j) => zeros(j) === 1;
      const dEdges = pieces((fs) => fs.length === 2 && fs.includes("D"));
      const dCorners = pieces((fs) => fs.length === 3 && fs.includes("D"));
      const mid = pieces((fs) => fs.length === 2 && !fs.includes("U") && !fs.includes("D"));
      const uSlots = pieces((fs) => fs.includes("U"));
      const ui = (pred) => uSlots.map((j, i) => (pred(j) ? i : -1)).filter((i) => i >= 0);
      const corners = ui((j) => slots[j].k === 3), midges = ui((j) => slots[j].k === 2 && isMidge(j));
      const wings = ui((j) => slots[j].k === 2 && !isMidge(j));
      const fixedPiece = (c) => slots[fixed.find((j) => colour[j] === c)].piece;
      const thickM = (alg) => alg.split(" ").flatMap((t) => {
        if (t[0] !== "M") return [t];
        const a = t.slice(1), anti = a === "'" ? "" : a === "" ? "'" : a;
        return ["2L" + a, "3L" + a, "2R" + anti];
      }).join(" ");
      const wingParity = (st) => permParity(wings.map((i) => st.piece[i]));
      const cornerGoal = (title, explanation) => llGoal(corners, {
        key: (st) => corners.map((i) => st.piece[i] * 4 + st.ori[i]).join(",") + "|" + wingParity(st),
        done: (st) => corners.every((i) => st.piece[i] === i && st.ori[i] === 0) && !wingParity(st),
        use: () => true, title, explanation });
      const midgeGoal = (title) => llGoal(midges, { use: (m) => touches(m, midges) && !touches(m, corners), title,
        explanation: "Commutator chỉ đụng cạnh giữa và cánh, không đụng góc; cả công thức lật hai cạnh. Cánh lệch " +
                     "chỗ ở bước này sẽ được sửa ở bước sau." });
      const wingGoal = (title) => llGoal(wings, { use: (m) => touches(m, wings) && !touches(m, corners) && !touches(m, midges), title,
        explanation: "Các 3-cycle cánh thuần (không đụng góc, không đụng cạnh giữa), tìm bằng BFS: ít công thức nhất." });
      const X = {
        puzzle, tokens: model.tokens, model, faces, uSlots, colour, avoid: ["D"], allFaces: outer, order: 4, fixed, up: [0, 1, 0],
        sets: keep,
        faceTokens: (f) => [...turnsOf(f), ...turnsOf("2" + f)].map((t) => model.index[t]),
        early: () => false,
        frame: (p) => frameFromTwo(p, fixedPiece("U"), fixedPiece("F")),
        macroTokens: search,
        // [2R, U' 2L' U] cycles three x-centres; t-centres need a middle slice: [3R, U' 2L' U]
        cycleSlices: [...inner, ...middle].flatMap(turnsOf), cycleFaces: outer.flatMap(turnsOf),
        uTurns: ["U", "U2", "U'"],
        knownAlgs: [
          "2R2 B2 U2 2L U2 2R' U2 2R U2 F2 2R F2 2L' B2 2R2",          // parity: swaps the two wings of UF
          // 3x3 algorithms for the edges, with M = the three middle layers (2L 3L 2R'):
          // they move a midge and its two wings together, never a corner
          ...["R U' R U R U R U' R' U' R2", "R2 U R U R' U' R' U' R' U R'",   // Ua, Ub: 3-cycles
              "M' U M' U M' U2 M U M U M U2"].map(thickM),                    // flips UF and UB
        ],
        conjugateKnown: true,
        cycled: (j) => slots[j].k === 2 && !isMidge(j),              // wings: placed by short paths or 3-cycles
        stages: [
          { title: "Tâm trắng", sets: [setOf("x", "U"), setOf("t", "U")], tables: [["Ux"], ["Ut"]], tokens: search,
            explanation: "Hai loại tâm rời: tâm chéo (x) và tâm cạnh (t), không bao giờ lẫn vào nhau. Tâm cùng màu " +
                         "như nhau, nên toạ độ là tập 4 ô đang chứa màu đó (C(24,4) = 10.626 giá trị). IDA* với một " +
                         "bảng khoảng cách cho mỗi tập. Tâm cố định ở giữa mặt không bao giờ di chuyển: nó cho biết " +
                         "màu của mặt." },
          { title: "Tâm vàng", centres: ["Dx", "Dt"],
            explanation: "Từng viên một, như người chơi: viên vàng nào đã ở mặt vàng coi như đã về; mỗi viên còn lại " +
                         "được đưa vào một ô trống bằng IDA*, giữ nguyên tâm trắng (bảng của tập màu) và các viên vàng đã đặt." },
          { title: "Tâm 4 mặt bên", centres: ["Fx", "Ft", "Rx", "Rt", "Bx", "Bt", "Lx", "Lt"],
            explanation: "Như trên, lần lượt từng mặt. Càng về sau càng ít nước an toàn: mặt cuối thường cần một " +
                         "commutator — một vòng 3 viên tâm — mà máy tự tìm ra." },
          { title: "Lớp dưới: 4 cạnh giữa, 8 cánh, 4 góc", slots: [...dEdges.filter(isMidge), ...dEdges.filter((j) => !isMidge(j)), ...dCorners],
            explanation: "Từng viên một bằng IDA*, giữ nguyên màu các tâm (bảng của từng tập màu) và các viên đã xong." },
          { title: "12 viên cạnh lớp giữa", slots: [...mid.filter(isMidge), ...mid.filter((j) => !isMidge(j))],
            explanation: "Như trên; viên kẹt ở xa được đưa lên lớp U trước." },
        ],
        lastLayers: {
          ll3: [
            cornerGoal("Lớp cuối 1/3 — góc (và tính chẵn lẻ của cánh)",
                       "Commutator do máy tự tìm, cộng công thức parity: BFS cho góc vào chỗ, đồng thời đưa hoán vị các " +
                       "cánh về chẵn — nếu lẻ, chỉ công thức parity mới sửa được (2R xoay ¼ vòng là một vòng 4 cánh)."),
            midgeGoal("Lớp cuối 2/3 — 4 cạnh giữa"),
            wingGoal("Lớp cuối 3/3 — 8 cánh"),
          ],
          ll4: [
            oriGoal(corners, { use: (m) => twists(m, corners), title: "Lớp cuối 1/4 — định hướng góc",
                               explanation: "Chỉ quan tâm góc nào bị xoay (3³ = 27 trường hợp)." }),
            cornerGoal("Lớp cuối 2/4 — hoán vị góc (và parity)",
                       "Công thức không xoay góc: đổi chỗ góc, đồng thời đưa hoán vị cánh về chẵn — công thức parity " +
                       "được dùng ở đây nếu cần."),
            midgeGoal("Lớp cuối 3/4 — 4 cạnh giữa"),
            wingGoal("Lớp cuối 4/4 — 8 cánh"),
          ],
        },
      };
      K = kit(X);
      return K;
    }
    return { solve: (p, method) => setup5().solve(p, method), lastLayerReach: (method) => setup5().lastLayerReach(method),
             macros: () => setup5().macros(), cycles: () => setup5().cycles(), run: (moves) => setup5().run(moves) };
  })();

  // -- Beginner methods for the small puzzles (the same machinery as Megaminx) ------------------
  /*
   * The optimal solvers answer "what is the shortest way?"; a learner also wants "how
   * would a person do it?". kit(X) solves like a person: a first layer piece by piece,
   * then the last layer with algorithms. Here it is described for three more puzzles.
   * A Pyraminx's or Skewb's moves turn corners, not faces, so for them a slot's "faces"
   * are the moves that touch it (kit only uses them to pick moves near a piece).
   */
  const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const movesTouching = (model, names) => model.slots.map((_, j) => names.filter((n) => {
    const i = model.index[n];
    return model.dest[i][j] !== j || model.twist[i][j];
  }));
  /** Finish with an optimal solver on what is left (tips; the rest of a Skewb). */
  function thenOptimal(id, puzzle, first, title, explanation) {
    const copy = new T.Puzzle(puzzle.def);
    copy.rot = puzzle.rot.slice();
    first.moves.forEach((t) => copy.apply(t));
    const rest = solve(id, copy, "optimal");
    const steps = [...first.steps, ...rest.steps.filter((s) => s.moves.length).map((s) => ({ ...s, title: title(s.moves.length), explanation }))];
    const moves = steps.flatMap((s) => s.moves);
    return { steps, moves, count: moves.length, optimal: false, seconds: first.seconds + rest.seconds };
  }

  const cube2 = (() => {
    let K = null;
    function setup2() {
      if (K) return K;
      const puzzle = P.cube(2), outer = ["U", "R", "F", "D", "L", "B"], turnsOf = (f) => [f, f + "2", f + "'"];
      const tokens = outer.flatMap(turnsOf), model = pieceModel(puzzle, tokens), slots = model.slots;
      const faces = slots.map((s) => puzzle.pieces[s.piece].faces.filter((f) => f.color).map((f) => f.color));
      const ref = slots.findIndex((s) => s.center.every((x) => x < 0));
      const all = slots.map((_, j) => j), uSlots = all.filter((j) => faces[j].includes("U"));
      const corners = uSlots.map((_, i) => i);
      K = kit({
        puzzle, tokens, model, faces, uSlots, colour: faces.map((f) => f[0]), avoid: ["D"], allFaces: outer, order: 4,
        fixed: [ref], up: [0, 1, 0], early: () => false,
        faceTokens: (f) => turnsOf(f).map((t) => model.index[t]),
        frame: (p) => transpose(p.rot[slots[ref].piece]),
        macroTokens: tokens, uTurns: ["U", "U2", "U'"],
        knownAlgs: ["R U R' U R U2 R'", "R U2 R' U' R U' R'",                    // Sune, Anti-Sune
                    "R U R' U' R' F R2 U' R' U' R U R' F'",                       // T-perm: two neighbours swap
                    "F R U' R' U' R U R' F' R U R' U' R' F R F'"],                // Y-perm: two diagonal swap
        stages: [{ title: "Lớp đầu: 3 góc mặt dưới", slots: all.filter((j) => faces[j].includes("D") && j !== ref),
                   explanation: "Góc Dưới-Trái-Sau đứng yên làm mốc (nó quyết định màu từng mặt). Ba góc còn lại của mặt " +
                                "dưới, từng viên một: IDA* với các nước quanh viên, giữ các góc đã xong." }],
        lastLayers: {
          lbl: [
            oriGoal(corners, { use: (m) => twists(m, corners), title: "Lớp cuối — định hướng 4 góc (OLL)",
                               explanation: "Đưa màu mặt trên lên trên, góc ở đâu cũng được. Ứng viên: Sune, Anti-Sune và " +
                                            "các commutator máy tự tìm; BFS chọn ít công thức nhất." }),
            llGoal(corners, { use: (m) => touches(m, corners), title: "Lớp cuối — hoán vị 4 góc (PLL)",
                              explanation: "Đổi chỗ góc mà giữ hướng: T-perm (hai góc kề), Y-perm (hai góc chéo), xoay U." }),
          ],
        },
      });
      return K;
    }
    return { solve: (p, method) => setup2().solve(p, method), lastLayerReach: (method) => setup2().lastLayerReach(method) };
  })();

  const pyraminxLBL = (() => {
    let K = null;
    function setupP() {
      if (K) return K;
      const puzzle = P.pyraminx(), names = ["U", "L", "R", "B"];
      const tokens = names.flatMap((n) => [n, n + "'"]), model = pieceModel(puzzle, tokens), slots = model.slots;
      const faces = movesTouching(model, names);
      const all = slots.map((_, j) => j), tips = all.filter((j) => Math.hypot(...slots[j].center) > 1.2);
      const big = all.filter((j) => !tips.includes(j));
      const uSlots = big.filter((j) => faces[j].includes("U"));
      K = kit({
        puzzle, tokens, model, faces, uSlots, colour: all, avoid: [], allFaces: names, order: 3, fixed: [],
        ignore: tips, up: [0, 1, 0], early: () => false,
        faceTokens: (n) => [model.index[n], model.index[n + "'"]],
        frame: () => IDENTITY,
        macroTokens: tokens, uTurns: ["U", "U'"],
        knownAlgs: ["R' L R L'", "L R' L' R", "R U' R' U' R U' R'", "L' U L U L' U L"],
        stages: [{ title: "Lớp đáy: 3 tâm và 3 cạnh", slots: big.filter((j) => !uSlots.includes(j)),
                   explanation: "Mặt đáy, từng viên một: xoay ba tâm ba màu cho khớp, rồi chèn ba cạnh quanh đáy. " +
                                "IDA* với các nước quanh viên, giữ các viên đã xong." }],
        lastLayers: {
          lbl: [llGoal(uSlots.map((_, i) => i), {
            use: () => true, title: "Lớp trên: 3 cạnh và tâm trên",
            explanation: "Các commutator máy tự tìm (như R U' R' U' R U' R': đổi vòng 3 cạnh) và xoay U; BFS chọn ít công " +
                         "thức nhất." })],
        },
      });
      return K;
    }
    return {
      solve: (p) => thenOptimal("pyraminx", p, setupP().solve(p), (n) => `4 chóp — ${n} nước`,
                                "Mỗi chóp xoay riêng: chỉnh cho khớp với tâm ba màu bên dưới, nhiều nhất 1 nước mỗi chóp. " +
                                "(Người giải thường chỉnh chóp trước tiên; làm sau cùng cũng được, vì các nước khác mang " +
                                "chóp theo cùng tâm của nó.)"),
      lastLayerReach: () => setupP().lastLayerReach(),
    };
  })();

  const skewbLBL = (() => {
    let K = null;
    function setupS() {
      if (K) return K;
      const puzzle = P.skewb(), names = ["R", "U", "L", "B"];
      const tokens = names.flatMap((n) => [n, n + "'"]), model = pieceModel(puzzle, tokens), slots = model.slots;
      const faces = movesTouching(model, names);
      const colours = slots.map((s) => puzzle.pieces[s.piece].faces.filter((f) => f.color).map((f) => f.color));
      const all = slots.map((_, j) => j), ref = all.find((j) => !faces[j].length);   // no move touches it
      const top = all.filter((j) => colours[j].includes("U") && j !== ref);
      K = kit({
        puzzle, tokens, model, faces, uSlots: all.filter((j) => !colours[j].includes("U")), colour: colours.map((c) => c[0]),
        avoid: [], allFaces: names, free: names, order: 3, fixed: [ref], up: [0, 1, 0], early: () => false,
        faceTokens: (n) => [model.index[n], model.index[n + "'"]],
        frame: (p) => transpose(p.rot[slots[ref].piece]),
        stages: [{ title: "Một mặt: tâm trắng và 4 góc", slots: top,
                   explanation: "Góc Trên-Trước-Phải đứng yên làm mốc. Tâm mặt trên rồi từng góc của mặt đó, mỗi viên " +
                                "một lần tìm IDA*, giữ các viên đã xong." }],
      });
      return K;
    }
    return {
      solve: (p) => thenOptimal("skewb", p, setupS().solve(p), (n) => `Phần còn lại — ${n} nước`,
                                "4 góc và 5 tâm còn lại: lời giải ngắn nhất từ đây (bộ giải tối ưu), nên có thể tạm phá " +
                                "mặt vừa làm rồi dựng lại."),
    };
  })();

  /** The methods of each puzzle's solver, the first one by default. */
  const METHODS = {
    "222": [["optimal", "Ngắn nhất (tối ưu)"], ["lbl", "Từng lớp — người mới: lớp đầu, định hướng, hoán vị"]],
    pyraminx: [["optimal", "Ngắn nhất (tối ưu)"], ["lbl", "Từng lớp — người mới: lớp đáy, lớp trên, chóp"]],
    skewb: [["optimal", "Ngắn nhất (tối ưu)"], ["lbl", "Người mới — một mặt trước, rồi phần còn lại"]],
    mirror: [["cfop:4LLL", "CFOP — 4 lần nhìn lớp cuối (người mới)"], ["cfop:full-pll", "CFOP — đủ 21 PLL"],
             ["twophase", "Hai pha Kociemba, tính cả hướng tâm (~24 nước)"],
             ["optimal", "Ngắn nhất cho 54 ô (IDA*), rồi mới xoay tâm — dài, có thể mất lâu"]],
    sq1: [["fast", "Hai pha — tìm nhanh"], ["short", "Hai pha — ít lần “/” hơn (tìm lâu hơn)"]],
    megaminx: [["ll2", "Từng lớp — lớp cuối 2 bước (cạnh, rồi góc)"], ["ll4", "Từng lớp — lớp cuối 4 bước (như 4LLL)"]],
    "444": [["ll2", "Tâm, từng lớp — lớp cuối 2 bước"], ["ll3", "Tâm, từng lớp — lớp cuối 3 bước"]],
    "555": [["ll3", "Tâm, từng lớp — lớp cuối 3 bước"], ["ll4", "Tâm, từng lớp — lớp cuối 4 bước"]],
  };
  const methodsOf = (id) => (METHODS[id] || []).map(([mid, label]) => ({ id: mid, label }));

  // -- Mirror: the 3x3 engine on virtual colours ------------------------------------------------
  /*
   * A Mirror cube is a 3x3 mechanism: give every piece the colours of its home on a 3x3
   * and the 3x3 solver (Kociemba's two-phase, in the engine's worker) solves it. The
   * frame comes from the *positions* of two centres, U and F, not from the U centre's
   * rotation: a U turn spins that centre while the frame of the six centres stays put.
   *
   * The 54 facelets do not see a centre's spin, but a Mirror cube does: its centres are
   * off-centre boxes, and one turned on its own leaves a gap. So a last stage turns the
   * centres home, as on a "supercube" (a 3x3 with pictures on its stickers). With outer
   * turns only a centre never moves, and its spin is the sum of its face's turns, mod 4.
   * Algorithms that touch nothing but centres:
   *   (X A B X2 A' B')×2 — X's centre half a turn, 12 moves (A, B: one axis across X);
   *   (T)×k              — a short T repeated until every piece is back (k = the order
   *                        of T: 6, 7 or 9): the spins add up to k × the turns of each
   *                        face in T — e.g. (U R U' F)×7 turns the R and F centres a
   *                        quarter each, (U R L D)×6 four centres half a turn.
   * The second kind was found by the machine: every T of up to five moves, its order k
   * and the spins of T^k (scratch search, kept here as data, checked by the tests).
   * Dijkstra over the 4⁶ = 4096 spin states picks the shortest combination.
   */
  const ENGINES = { mirror: "cube3", sq1: "twisty", megaminx: "twisty", "444": "twisty", "555": "twisty" };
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

  const CENTRE_FACES = ["U", "R", "F", "D", "L", "B"];
  const CENTRE_ACROSS = { U: "RL", D: "RL", F: "UD", B: "UD", R: "FB", L: "FB" };
  const CENTRE_POWERS = [            // "T|k": T repeated k times
    "U R U' B'|6", "U R L D|6", "U R B' R'|6", "U R' F' R|6", "U R2 F2 D|6", "U F U' R'|6", "U F R' F'|6",
    "U F B D|6", "U F' L' F|6", "U L U' F'|6", "U B U' L'|6", "U2 R L F2|6", "U2 R2 F B|6", "R F R' D'|6",
    "R F D' F'|6", "R F B L|6", "R D R' B'|6", "F L F' D'|6", "U R F2|9", "U R2 F|9", "U F L2|9",
    "U F2 L|9", "U L B2|9", "U L2 B|9", "U B R2|9", "U B2 R|9", "U' R' B2|9", "U' R2 B'|9",
    "U' F' R2|9", "U' F2 R'|9", "U' L' F2|9", "U' L2 F'|9", "U' B' L2|9", "U' B2 L'|9", "U2 R F|9",
    "U2 R' B'|9", "U2 F L|9", "U2 F' R'|9", "U2 L B|9", "U2 L' F'|9", "U2 B R|9", "U2 B' L'|9",
    "R D F2|9", "R D2 F|9", "R B D2|9", "R B2 D|9", "R' F' D2|9", "R' F2 D'|9", "R' D' B2|9",
    "R' D2 B'|9", "R2 F' D'|9", "R2 D F|9", "R2 D' B'|9", "R2 B D|9", "F D L2|9", "F D2 L|9",
    "F' L' D2|9", "F' L2 D'|9", "F2 D L|9", "F2 L' D'|9", "D B L2|9", "D B2 L|9", "D' L' B2|9",
    "D' L2 B'|9", "D2 L' B'|9", "D2 B L|9", "U R U' F|7", "U R U' F'|7", "U R F R'|7", "U R F' R'|7",
    "U R' U' F|7", "U R' U' F'|7", "U R' B R|7", "U R' B' R|7", "U F U' L|7", "U F U' L'|7", "U F L F'|7",
    "U F L' F'|7", "U F' U' L|7", "U F' U' L'|7", "U F' R F|7", "U F' R' F|7", "U L U' B|7", "U L U' B'|7",
    "U L' U' B|7", "U L' U' B'|7", "U B U' R|7", "U B U' R'|7", "U B' U' R|7", "U B' U' R'|7", "U' R F R'|7",
    "U' R F' R'|7", "U' R' B R|7", "U' R' B' R|7", "U' F L F'|7", "U' F L' F'|7", "U' F' R F|7", "U' F' R' F|7",
    "R F' D F|7", "R F' D' F|7", "R D R' F|7", "R D R' F'|7", "R D' R' F|7", "R D' R' F'|7", "R B R' D|7",
    "R B R' D'|7", "R B' R' D|7", "R B' R' D'|7", "R' F' D F|7", "R' F' D' F|7", "F D F' L|7", "F D F' L'|7",
    "F D' F' L|7", "F D' F' L'|7",
  ];
  /** Spins (quarter turns, by CENTRE_FACES) that outer moves give the centres. */
  const spinsOf = (moves) => {
    const v = [0, 0, 0, 0, 0, 0];
    for (const t of moves) {
      const { name, amount } = T.parseToken(t, Object.fromEntries(CENTRE_FACES.map((f) => [f, { order: 4 }])));
      v[CENTRE_FACES.indexOf(name)] = (((v[CENTRE_FACES.indexOf(name)] + amount) % 4) + 4) % 4;
    }
    return v;
  };
  let CENTRE_ALGS = null;
  /** The centre-only algorithms: {moves, spins}. */
  function mirrorCentreAlgs() {
    if (CENTRE_ALGS) return CENTRE_ALGS;
    const half = CENTRE_FACES.map((x) => {
      const [a, b] = CENTRE_ACROSS[x], once = [x, a, b, x + "2", a + "'", b + "'"];
      return [...once, ...once];
    });
    const powers = CENTRE_POWERS.map((e) => { const [t, k] = e.split("|"); return Array.from({ length: +k }, () => t.split(" ")).flat(); });
    CENTRE_ALGS = [...half, ...powers].map((moves) => ({ moves, spins: spinsOf(moves) }));
    return CENTRE_ALGS;
  }
  /** Spins of the six centres (quarter turns, by CENTRE_FACES) of a 3x3-like puzzle in frame Q. */
  function centreSpins(puzzle, Q) {
    const centres = puzzle.pieces.map((p, i) => i).filter((i) => puzzle.pieces[i].center.filter((x) => Math.abs(x) > 1e-6).length === 1);
    return CENTRE_FACES.map((f) => {
      const { move } = puzzle.parse(f);
      const i = centres.find((k) => dot(matVec(matMul(Q, puzzle.rot[k]), puzzle.pieces[k].center), move.axis) > 1e-6);
      const R = matMul(Q, puzzle.rot[i]);
      for (let q = 0; q < 4; q++) {
        const M = puzzle.turnMatrix(move, q);
        if (M.every((row, r) => row.every((v, c) => Math.abs(v - R[r][c]) < 1e-6))) return q;
      }
      throw new Error("tâm " + f + " không nằm đúng mặt");
    });
  }
  /**
   * The shortest combination of centre algorithms undoing `spins`. Spins add up and the
   * algorithms commute (each leaves every other piece home), so one table serves every
   * case: Dijkstra once from "no spin" over all 4⁶ states, with a bucket queue (costs
   * are move counts); undoing `spins` is reaching −spins.
   */
  let CENTRE_TABLE = null;
  function centreTable() {
    if (CENTRE_TABLE) return CENTRE_TABLE;
    const algs = mirrorCentreAlgs().flatMap((a) => [a, { moves: [...a.moves].reverse().map((t) => (t.endsWith("2") ? t : invToken(t))),
                                                         spins: a.spins.map((q) => (4 - q) % 4) }]);
    const steps = algs.map((a) => a.spins.reduce((x, q) => x * 4 + q, 0));
    const add = (c, d) => { let out = 0; for (let k = 5, m = 1024; k >= 0; k--, m /= 4) out += ((Math.floor(c / m) % 4 + Math.floor(d / m) % 4) % 4) * m; return out; };
    const dist = new Int32Array(4096).fill(-1), via = new Int16Array(4096).fill(-1), prev = new Int16Array(4096);
    const buckets = [[0]];
    const tentative = new Int32Array(4096).fill(1 << 30);
    tentative[0] = 0;
    for (let d = 0; d < buckets.length; d++) {
      for (const c of buckets[d] || []) {
        if (dist[c] >= 0 || tentative[c] !== d) continue;
        dist[c] = d;
        algs.forEach((a, k) => {
          const w = add(c, steps[k]), dw = d + a.moves.length;
          if (dist[w] < 0 && dw < tentative[w]) { tentative[w] = dw; via[w] = k; prev[w] = c; (buckets[dw] = buckets[dw] || []).push(w); }
        });
      }
    }
    CENTRE_TABLE = { algs, dist, via, prev };
    return CENTRE_TABLE;
  }
  function centreFix(spins) {
    const { algs, dist, via, prev } = centreTable();
    let c = spins.reduce((x, q) => x * 4 + (4 - q) % 4, 0);
    if (dist[c] < 0) throw new Error("không xoay được tâm về đúng hướng");
    const out = [];
    for (; c !== 0; c = prev[c]) {
      for (const t of algs[via[c]].moves) {          // R' then R cancels where two algorithms meet
        const last = out[out.length - 1];
        if (last && last[0] === t[0]) {
          out.pop();
          const q = ((spinsOf([last])[CENTRE_FACES.indexOf(t[0])] + spinsOf([t])[CENTRE_FACES.indexOf(t[0])]) % 4);
          if (q) out.push(t[0] + ["", "", "2", "'"][q]);
        } else out.push(t);
      }
    }
    return out;
  }
  const invToken = (t) => (t.endsWith("'") ? t.slice(0, -1) : t + "'");
  /**
   * Moves (as the puzzle is held) that turn a Mirror cube's centres home after `moves`
   * (a 3x3 solution already turned to the player's frame); Q: cube3View's frame.
   */
  function mirrorCentres(puzzle, moves) {
    const p = P.mirror();
    p.rot = puzzle.rot.slice();
    moves.forEach((t) => p.apply(t));
    // The solution may turn the whole cube (CFOP's x2) or move centres (r, M): read the
    // frame again from where the centres are now.
    const Q2 = cube3View(p).frame;
    return fromCube3(p, centreFix(centreSpins(p, Q2)), Q2);
  }

  /** 3x3 moves found for cube3View(puzzle), as moves of `puzzle` held as it is. */
  const fromCube3 = (puzzle, moves, Q) => moves.map((t) => toPlayerFrame(puzzle, t, Q));

  /** Which solver runs a puzzle: "twisty" (this file), "cube3" (the 3x3 engine) or null. */
  const engineOf = (id) => ENGINES[id] || (Object.prototype.hasOwnProperty.call(DEFS, id) ? "twisty" : null);
  const canSolve = (id) => engineOf(id) !== null;

  /** Solve `puzzle` (a Twisty.Puzzle of solver `id`): {steps, moves, count, optimal, seconds}. */
  /** Solve puzzle `id` with one of its methods (methodsOf; the first one by default). */
  function solve(id, puzzle, method) {
    if (id === "sq1") return square1.solve(puzzle, method);
    if (id === "megaminx") return megaminx.solve(puzzle, method);
    if (id === "444") return cube4.solve(puzzle, method);
    if (id === "555") return cube5.solve(puzzle, method);
    if (method === "lbl" && id === "222") return cube2.solve(puzzle, "lbl");
    if (method === "lbl" && id === "pyraminx") return pyraminxLBL.solve(puzzle);
    if (method === "lbl" && id === "skewb") return skewbLBL.solve(puzzle);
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
           countPositions, setup, cube3View, fromCube3, toPlayerFrame, square1, megaminx, cube4, cube5,
           mirrorCentreAlgs, centreSpins, centreFix, mirrorCentres, methodsOf, cube2, pyraminxLBL, skewbLBL };
})();

if (typeof module !== "undefined") module.exports = TwistySolver;
