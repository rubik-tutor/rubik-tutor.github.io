/*
 * puzzles.js — every puzzle of the app as data for twisty.js: a solid, its cuts, its
 * moves, how to scramble it, and what to teach about it (Vietnamese, player-facing).
 *
 * Sizes are in "pieces of a 3x3" (the 3D renderer draws 60 px per unit), so all
 * puzzles appear about as big as the 3x3: a cube spans [-1.5, 1.5].
 *
 * The 3x3 itself keeps its own model (cube_model.js, fed by the Python package) because
 * the solver reads its 54 stickers; cube(3) here is still built and tested against
 * Python, sticker for sticker, which is what proves this generic builder right.
 *
 * DOM-free: a classic script for the browser (global `Puzzles`), require()d by Node.
 */
"use strict";

const Puzzles = (() => {
  const T = (typeof Twisty !== "undefined") ? Twisty : require("./twisty.js");
  const { norm, dot, Puzzle, randomMoves, formatToken } = T;
  const H = 1.5;                               // half the side of a cube puzzle
  const FACE = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
  const QUARTER = { step: Math.PI / 2, order: 4 };
  const ALL = { min: -Infinity, max: Infinity };
  const deg = (d) => d * Math.PI / 180;

  function cubeSolid(lo = [-H, -H, -H], hi = [H, H, H], colorOf = (f) => f) {
    return T.solidFromFaces(Object.entries(FACE).map(([f, n]) => {
      const i = n.findIndex((x) => x !== 0), d = n[i] > 0 ? hi[i] : -lo[i];
      return { normal: n, d, color: colorOf(f) };
    }));
  }

  /** Slab cuts perpendicular to x, y and z at the given coordinates. */
  const slabCuts = (planes) => planes.flatMap((ps, axis) => ps.map((d) => {
    const n = [0, 0, 0]; n[axis] = 1;
    return { normal: n, d };
  }));

  /**
   * Moves of a 3x3x3 mechanism whose layers are 1 unit apart and centred on the origin
   * (the Mirror cube shares them): face turns, lowercase wide turns, slices, rotations.
   */
  function threeByThreeMoves() {
    const moves = {};
    for (const [f, axis] of Object.entries(FACE)) {
      moves[f] = { axis, min: 0.5, max: Infinity, ...QUARTER };
      moves[f.toLowerCase()] = { axis, min: -0.5, max: Infinity, ...QUARTER };
    }
    // Slices follow the face that names their direction: M like L, E like D, S like F.
    moves.M = { axis: FACE.L, min: -0.5, max: 0.5, ...QUARTER };
    moves.E = { axis: FACE.D, min: -0.5, max: 0.5, ...QUARTER };
    moves.S = { axis: FACE.F, min: -0.5, max: 0.5, ...QUARTER };
    Object.assign(moves, { x: { axis: FACE.R, ...ALL, ...QUARTER }, y: { axis: FACE.U, ...ALL, ...QUARTER },
                           z: { axis: FACE.F, ...ALL, ...QUARTER } });
    return moves;
  }

  /**
   * An n x n x n cube. Layer k (1 = outermost) of face F holds the pieces whose centre
   * is between H - k*w and H - (k-1)*w along F's normal, w = 2H / n the piece size.
   * Notation (WCA): F, Fw (two outer layers), 3Fw (three), 2F (the second layer only),
   * M E S on odd cubes, x y z, and r u f... as another name for Rw Uw Fw.
   */
  function cube(n) {
    const w = 2 * H / n, cuts = Array.from({ length: n - 1 }, (_, k) => -H + (k + 1) * w);
    const moves = {};
    for (const [f, axis] of Object.entries(FACE)) {
      moves[f] = { axis, min: H - w, max: Infinity, ...QUARTER };
      if (n < 3) continue;   // on a 2x2, two layers are the whole cube: that is x, y or z
      moves[f + "w"] = moves[f.toLowerCase()] = { axis, min: H - 2 * w, max: Infinity, ...QUARTER };
      for (let k = 3; k < n; k++) moves[k + f + "w"] = { axis, min: H - k * w, max: Infinity, ...QUARTER };
      for (let k = 2; k < n; k++) moves[k + f] = { axis, min: H - k * w, max: H - (k - 1) * w, ...QUARTER };
    }
    if (n % 2) {
      moves.M = { axis: FACE.L, min: -w / 2, max: w / 2, ...QUARTER };
      moves.E = { axis: FACE.D, min: -w / 2, max: w / 2, ...QUARTER };
      moves.S = { axis: FACE.F, min: -w / 2, max: w / 2, ...QUARTER };
    }
    Object.assign(moves, { x: { axis: FACE.R, ...ALL, ...QUARTER }, y: { axis: FACE.U, ...ALL, ...QUARTER },
                           z: { axis: FACE.F, ...ALL, ...QUARTER } });
    return new Puzzle({ pieces: T.cutPieces(cubeSolid(), slabCuts([cuts, cuts, cuts])), moves, notation: "cube" });
  }

  /**
   * Stickers of an n-cube as a facelet string: faces U R F D L B, each read row by row
   * as you look at it (the numbering of rubik.geometry, generalised to n). For n = 3 it
   * must equal the Python Cube's facelets after the same moves.
   */
  function cubeFacelets(puzzle, n) {
    const w = 2 * H / n, h = (n - 1) / 2, out = new Array(6 * n * n);
    const order = "URFDLB";
    puzzle.pieces.forEach((piece, i) => {
      for (const f of piece.faces) {
        if (f.color === null) continue;
        const nn = T.matVec(puzzle.rot[i], f.normal).map(Math.round);
        const c = T.matVec(puzzle.rot[i], T.mean(f.verts)).map((v) => v / w);
        const face = Object.keys(FACE).find((k) => FACE[k].every((v, j) => v === nn[j]));
        const [x, y, z] = c;
        const [row, col] = {
          U: [z + h, x + h], R: [h - y, h - z], F: [h - y, x + h],
          D: [h - z, x + h], L: [h - y, z + h], B: [h - y, h - x],
        }[face].map(Math.round);
        out[order.indexOf(face) * n * n + row * n + col] = f.color;
      }
    });
    return out.join("");
  }

  /**
   * Pyraminx: a regular tetrahedron, vertex U on top, the face D underneath. Each
   * vertex axis has two cuts dividing it in thirds: the tip (u, l, r, b) and the
   * bigger layer (U, L, R, B). Cells: 4 tips, 4 three-coloured centres, 6 edges, and
   * an inner tetrahedron that never moves (the core).
   */
  function pyraminx() {
    const R0 = 2.45, rho = Math.sqrt(8) / 3, s = Math.sin(deg(60)), c = Math.cos(deg(60));
    const V = { U: [0, 1, 0], L: [-rho * s, -1 / 3, rho * c], R: [rho * s, -1 / 3, rho * c], B: [0, -1 / 3, -rho] };
    // Each face is opposite a vertex; colours: front green, right red, left blue, bottom yellow.
    const opposite = { B: "F", L: "R", R: "B", U: "D" };
    const solid = T.solidFromFaces(Object.entries(V).map(([v, p]) => ({ normal: p.map((x) => -x), d: R0 / 3, color: opposite[v] })));
    const cuts = Object.values(V).flatMap((p) => [{ normal: p, d: 5 * R0 / 9 }, { normal: p, d: R0 / 9 }]);
    const moves = {};
    for (const [v, p] of Object.entries(V)) {
      const turn = { axis: norm(p), max: Infinity, step: 2 * Math.PI / 3, order: 3 };
      moves[v] = { ...turn, min: R0 / 9 };
      moves[v.toLowerCase()] = { ...turn, min: 5 * R0 / 9 };
    }
    return new Puzzle({ pieces: T.cutPieces(solid, cuts), moves, notation: "cube" });
  }

  /**
   * Skewb: a cube cut by the four planes through its centre perpendicular to the body
   * diagonals: 8 corners and 6 square centres. A move turns half the cube about a
   * corner, a third of a turn. Corners named as in WCA scrambles: R = down-right-back,
   * U = up-left-back, L = down-left-front, B = down-left-back.
   */
  function skewb() {
    const diagonals = [[1, 1, 1], [1, 1, -1], [1, -1, 1], [-1, 1, 1]];
    const turn = (axis) => ({ axis: norm(axis), min: 0, max: Infinity, step: 2 * Math.PI / 3, order: 3 });
    const moves = { R: turn([1, -1, -1]), U: turn([-1, 1, -1]), L: turn([-1, -1, 1]), B: turn([-1, -1, -1]) };
    return new Puzzle({ pieces: T.cutPieces(cubeSolid(), diagonals.map((n) => ({ normal: n, d: 0 }))),
                        moves, notation: "cube" });
  }

  /*
   * Megaminx: a dodecahedron. Its 12 face normals: U, an upper ring of five (F, R, BR,
   * BL, L, 72° apart), a lower ring of five turned by 36° (DR, DBR, B, DBL, DL) and D.
   * Each face's cut is parallel to it, deep enough that the five cuts of a face's
   * neighbours draw the star of 1 centre, 5 edges and 5 corners on it.
   */
  const MEGA_COLORS = { // the six letters of the cube palette, then six more
    U: "U", F: "F", R: "R", BR: "b1", BL: "b2", L: "L",
    DR: "b3", DBR: "b4", B: "B", DBL: "b5", DL: "b6", D: "D",
  };
  const EXTRA_COLORS = { b1: "#9fd84a", b2: "#f48fc4", b3: "#7a4bd1", b4: "#6fd0f5", b5: "#e8d9b0", b6: "#8f969f", X: "#c9ced6" };

  function megaminx() {
    const r = 1.95, y = 1 / Math.sqrt(5), rho = 2 / Math.sqrt(5);
    const ring = (az, h) => [rho * Math.sin(deg(az)), h, rho * Math.cos(deg(az))];
    const N = {
      U: [0, 1, 0], F: ring(0, y), R: ring(72, y), BR: ring(144, y), BL: ring(216, y), L: ring(288, y),
      DR: ring(36, -y), DBR: ring(108, -y), B: ring(180, -y), DBL: ring(252, -y), DL: ring(324, -y), D: [0, -1, 0],
    };
    // Cut depth: the cut of a neighbour crosses a face at t = 52 % of the way from its
    // centre to the shared edge (a = tan(θ/2) is that distance, θ the angle between normals).
    const cosT = 1 / Math.sqrt(5), sinT = Math.sqrt(1 - cosT * cosT), a = (1 - cosT) / sinT;
    const cut = r * (cosT + 0.52 * a * sinT);
    const solid = T.solidFromFaces(Object.entries(N).map(([f, n]) => ({ normal: n, d: r, color: MEGA_COLORS[f] })));
    const pieces = T.cutPieces(solid, Object.values(N).map((n) => ({ normal: n, d: cut })));
    const fifth = { step: 2 * Math.PI / 5, order: 5 };
    const moves = {};
    for (const [f, n] of Object.entries(N)) moves[f] = { axis: n, min: cut, max: Infinity, ...fifth };
    // Scramble moves (Pochmann): R++ turns everything but face L two fifths, seen from
    // the opposite side; D++ everything but U. One "++" is one step of 144°.
    const wide = { step: 4 * Math.PI / 5, order: 5, max: Infinity, min: -cut, plusminus: true };
    moves["R±"] = { ...wide, axis: N.L.map((v) => -v) };
    moves["D±"] = { ...wide, axis: N.D };
    return new Puzzle({ pieces, moves, notation: "cube" });
  }

  /**
   * Square-1: a cube in three layers. Top and bottom are cut by four vertical planes
   * into 4 kite-shaped corners (60°) and 4 wedge edges (30°); the middle layer only by
   * the slice plane, into two halves. U and D turn by twelfths (30°); "/" turns the
   * right half 180°, and only when no piece lies across the slice plane.
   * Azimuth θ is measured in the x-z plane: direction (cos θ, 0, sin θ).
   */
  function square1() {
    const layer = 0.5;
    const cuts = [{ normal: [0, 1, 0], d: layer }, { normal: [0, 1, 0], d: -layer }];
    const outer = (c) => Math.abs(c[1]) > layer, middle = (c) => !outer(c);
    for (const t of [15, 75, 105, 165]) cuts.push({ normal: [-Math.sin(deg(t)), 0, Math.cos(deg(t))], d: 0, only: outer });
    const slice = [Math.cos(deg(15)), 0, Math.sin(deg(15))];          // the plane through θ = 105° and 285°
    cuts.push({ normal: slice, d: 0, only: middle });
    const twelfth = { step: Math.PI / 6, order: 12, max: Infinity, min: layer };
    const moves = {
      U: { ...twelfth, axis: [0, 1, 0] }, D: { ...twelfth, axis: [0, -1, 0] },
      "/": { axis: slice, min: 0, max: Infinity, step: Math.PI, order: 2, checkCut: true },
    };
    return new Puzzle({ pieces: T.cutPieces(cubeSolid(), cuts), moves, notation: "signed", shapeShifts: true });
  }

  /** "(3,-1) / (0,2) /": Square-1 tokens U3 D-1 / U0... in the usual notation. */
  function square1Text(tokens) {
    const out = [];
    let u = 0, d = 0, open = false;
    const flush = () => { if (open) out.push(`(${u},${d})`); u = d = 0; open = false; };
    for (const t of tokens) {
      if (t === "/") { flush(); out.push("/"); continue; }
      const m = /^([UD])(-?\d+)?('?)$/.exec(t);
      const k = (m[2] ? parseInt(m[2], 10) : 1) * (m[3] ? -1 : 1);
      if (m[1] === "U") u += k; else d += k;
      open = true;
    }
    flush();
    return out.join(" ");
  }

  /**
   * Mirror cube: a 3x3 mechanism (same moves) in a body of uneven slabs, all one colour.
   * Every piece's centre is its slot in the mechanism, (-1|0|1)^3, not the middle of its
   * box: the body is off-centre, so turning reshapes it.
   */
  const MIRROR_SLABS = [[-1.15, -0.45, 0.55, 1.85], [-1.95, -0.75, 0.15, 0.75], [-1.25, -0.4, 0.55, 1.75]];

  function mirror() {
    const s = MIRROR_SLABS;
    const solid = cubeSolid(s.map((a) => a[0]), s.map((a) => a[3]), () => "X");
    const pieces = T.cutPieces(solid, slabCuts(s.map((a) => [a[1], a[2]]))).map((p) => ({
      ...p, center: p.center.map((v, axis) => (v < s[axis][1] ? -1 : v > s[axis][2] ? 1 : 0)),
    }));
    return new Puzzle({ pieces, moves: threeByThreeMoves(), notation: "cube", shapeShifts: true, solvedByPose: true });
  }

  // -- scrambles -------------------------------------------------------------------------
  const pick = (rand, list) => list[Math.floor(rand() * list.length)];

  function square1Scramble(puzzle, rand, slashes = 12) {
    const temp = new Puzzle(puzzle.def);
    temp.rot = puzzle.rot.slice();
    const out = [];
    for (let k = 0; k < slashes; k++) {
      for (;;) {
        const u = Math.floor(rand() * 12) - 5, d = Math.floor(rand() * 12) - 5;   // -5..6
        if (!u && !d) continue;
        const ts = [u && formatToken("U", u, "signed"), d && formatToken("D", d, "signed")].filter(Boolean);
        const saved = temp.rot.slice();
        ts.forEach((t) => temp.apply(t));
        if (temp.canApply("/")) { temp.apply("/"); out.push(...ts, "/"); break; }
        temp.rot = saved;
      }
    }
    return out;
  }

  function megaminxScramble(rand) {
    const out = [];
    for (let line = 0; line < 7; line++) {
      for (let k = 0; k < 10; k++) out.push((k % 2 ? "D" : "R") + pick(rand, ["++", "--"]));
      out.push(pick(rand, ["U", "U'"]));
    }
    return out;
  }

  function pyraminxScramble(puzzle, rand) {
    const out = randomMoves(puzzle, ["U", "L", "R", "B"], 11, rand, [1, -1]);
    for (const tip of "ulrb") { const k = Math.floor(rand() * 3); if (k) out.push(k === 1 ? tip : tip + "'"); }
    return out;
  }

  // -- the catalogue ---------------------------------------------------------------------
  const prime = (names) => [...names, ...names.map((n) => n + "'")];
  const faceTurns = (faces) => ["", "'", "2"].flatMap((s) => faces.map((f) => f + s));
  const CUBE_NOTE = "U R F D L B: xoay mặt Trên, Phải, Trước, Dưới, Trái, Sau ¼ vòng theo chiều kim đồng hồ " +
                    "khi nhìn thẳng vào mặt đó; ' là ngược chiều, 2 là nửa vòng. x y z: xoay cả khối.";

  /*
   * Each puzzle: label (tab), build(), the move pad (main + more), keyboard letters,
   * scramble(puzzle, rand) and the lesson. `cube3: true` marks the 3x3, which the app
   * runs on its own engine (solver, hints, algorithms).
   */
  const LIST = [
    { id: "222", label: "2x2x2", name: "Khối 2x2x2", build: () => cube(2),
      solver: "“Ngắn nhất”: lời giải tối ưu (không bao giờ quá 11 nước), nhờ bảng khoảng cách của cả 3.674.160 trạng thái. “Từng lớp”: cách người mới giải — lớp đầu, rồi định hướng và hoán vị 4 góc lớp cuối bằng Sune, T-perm, Y-perm.",
      pad: faceTurns(["U", "R", "F", "D", "L", "B"]), more: prime(["x", "y", "z"]), keys: "URFDLBXYZ",
      scramble: (p, rand) => randomMoves(p, ["U", "R", "F"], 11, rand),
      intro: "Chỉ có 8 viên góc: không tâm, không cạnh. Vì không có tâm cố định, màu của mỗi mặt do chính các " +
             "viên góc quyết định — cầm khối theo hướng nào cũng được.",
      facts: ["3.674.160 trạng thái = 7! · 3⁶: giữ cố định một góc, 7 góc còn lại đổi chỗ (7!) và xoay (3⁶ — " +
              "hướng của góc cuối cùng bị các góc kia ép buộc).",
              "Mọi trạng thái giải được trong tối đa 11 nước (nửa vòng tính là 1 nước)."],
      method: "Người mới: làm một mặt (4 góc đúng chỗ), rồi định hướng và hoán vị 4 góc lớp cuối — chính là phần " +
              "góc của 3x3. Nâng cao: Ortega, CLL, EG.",
      notation: [CUBE_NOTE] },
    { id: "333", label: "3x3x3", name: "Khối 3x3x3", cube3: true },
    { id: "444", label: "4x4x4", name: "Khối 4x4x4", build: () => cube(4),
      solver: "Máy giải như người: ghép tâm theo màu, rồi từng lớp từng viên; lớp cuối bằng commutator và công thức parity, chia 2 hoặc 3 bước. Mất vài giây.",
      pad: faceTurns(["U", "R", "F", "D", "L", "B"]),
      more: [...prime(["Uw", "Rw", "Fw", "Dw", "Lw", "Bw"]), ...prime(["2U", "2R", "2F", "2D", "2L", "2B"]), ...prime(["x", "y", "z"])],
      keys: "URFDLBXYZ",
      scramble: (p, rand) => randomMoves(p, ["U", "R", "F", "D", "L", "B", "Uw", "Rw", "Fw"], 40, rand),
      intro: "Không có tâm cố định: mỗi mặt có 4 viên tâm rời. Mỗi cạnh gồm 2 viên “cánh” (wing) có thể bị tách ra.",
      facts: ["≈ 7,4 × 10⁴⁵ trạng thái.",
              "Có thể gặp “parity” — tình huống không bao giờ có trên 3x3: một cặp cạnh bị lật (OLL parity) hoặc " +
              "hai cặp cạnh đổi chỗ (PLL parity), vì lớp trong có thể xoay ¼ vòng một mình."],
      method: "Phương pháp rút gọn (reduction): ghép 4 tâm mỗi mặt → ghép 12 cặp cạnh → giải như 3x3, xử lý parity nếu gặp. " +
              "Nút “Giải” làm tâm trước rồi đi từng lớp (cạnh và góc từng viên), lớp cuối bằng commutator và công thức parity.",
      notation: [CUBE_NOTE, "Rw: hai lớp bên phải cùng lúc (còn viết r). 2R: chỉ lớp thứ hai từ bên phải."] },
    { id: "555", label: "5x5x5", name: "Khối 5x5x5", build: () => cube(5),
      solver: "Máy giải như người: tâm trắng, tâm vàng, rồi tâm 4 mặt bên (từng viên; viên khó dùng commutator 3 viên), rồi từng lớp từng viên; lớp cuối bằng commutator, công thức 3x3 cho cạnh giữa và công thức parity. Mất khoảng 10 giây.",
      pad: faceTurns(["U", "R", "F", "D", "L", "B"]),
      more: [...prime(["Uw", "Rw", "Fw", "Dw", "Lw", "Bw"]), ...prime(["2U", "2R", "2F", "2D", "2L", "2B"]),
             ...prime(["M", "E", "S"]), ...prime(["x", "y", "z"])],
      keys: "URFDLBXYZ",
      scramble: (p, rand) => randomMoves(p, ["U", "R", "F", "D", "L", "B", "Uw", "Rw", "Fw", "Dw", "Lw", "Bw"], 60, rand),
      intro: "Mỗi mặt 25 ô. Tâm giữa cố định (như 3x3) cho biết màu của mặt; quanh nó là 8 tâm rời: 4 “tâm chéo” " +
             "(x) ở các góc và 4 “tâm cạnh” (t) kề bên. Mỗi cạnh gồm 3 viên: một “cạnh giữa” (midge) như của 3x3 " +
             "và hai “cánh” (wing) hai bên.",
      facts: ["≈ 2,83 × 10⁷⁴ trạng thái.",
              "Tâm chéo và tâm cạnh không bao giờ lẫn vào nhau: chúng là hai nhóm 24 viên riêng.",
              "Không có “PLL parity” như 4x4 (cạnh giữa và tâm cố định giữ cho phần 3x3 luôn hợp lệ), nhưng vẫn có " +
              "parity của cánh: hai cánh của một cạnh bị đổi chỗ, vì lớp 2R xoay ¼ vòng là một vòng 4 cánh."],
      method: "Phương pháp rút gọn (reduction): ghép 8 tâm rời quanh tâm cố định → ghép 12 cạnh (mỗi cạnh 3 viên) → " +
              "giải như 3x3, sửa parity cánh nếu gặp. Nút “Giải” làm tâm trước (từng viên; viên cuối của một mặt " +
              "thường cần commutator như r U' l' U r' U' l U), rồi đi từng lớp từng viên, lớp cuối bằng commutator, " +
              "U-perm của 3x3 và công thức parity.",
      notation: [CUBE_NOTE, "Rw: hai lớp bên phải cùng lúc (còn viết r). 2R: chỉ lớp thứ hai từ bên phải. " +
                 "3R: lớp chính giữa (cùng chiều R, tức là M'); M E S như trên 3x3 nhưng chỉ một lớp giữa."] },
    { id: "pyraminx", label: "Pyraminx", name: "Pyraminx", build: pyraminx, columns: 4,
      solver: "“Ngắn nhất”: lời giải tối ưu (lớp lớn tối đa 11 nước, rồi 4 chóp). “Từng lớp”: lớp đáy, lớp trên bằng công thức, chóp sau cùng.",
      pad: prime(["U", "L", "R", "B"]), more: prime(["u", "l", "r", "b"]), keys: "ULRB",
      scramble: pyraminxScramble,
      intro: "Khối tứ diện, xoay quanh 4 đỉnh. Mỗi đỉnh có một “chóp” (tip) xoay riêng, nằm trong một lớp lớn hơn.",
      facts: ["933.120 trạng thái nếu bỏ qua 4 chóp; tính cả chóp: × 3⁴ = 75.582.720.",
              "Chóp nào cũng chỉ cần nhiều nhất 1 nước, nên người chơi luôn chỉnh chóp trước (hoặc cuối cùng)."],
      method: "Người mới: xoay chóp cho khớp với viên tâm 3 màu bên dưới nó, làm một mặt (3 cạnh quanh đáy), " +
              "rồi đặt 3 cạnh còn lại. Nâng cao: L4E, top-first.",
      notation: ["U L R B: xoay lớp lớn quanh đỉnh Trên, Trái, Phải, Sau ⅓ vòng, chiều kim đồng hồ khi nhìn vào " +
                 "đỉnh đó. u l r b: chỉ xoay chóp."] },
    { id: "mirror", label: "Mirror", name: "Mirror cube", build: mirror,
      solver: "Máy coi Mirror như khối 3x3 (mỗi viên mang “màu ảo” của chỗ nó) và giải bằng phương pháp bạn chọn — như ở tab 3x3. Hai pha Kociemba tìm cùng lúc lời giải cho các ô và hướng 6 tâm (~24 nước); CFOP và IDA* giải xong các ô rồi mới xoay tâm về đúng hướng.",
      pad: faceTurns(["U", "R", "F", "D", "L", "B"]), more: prime(["M", "E", "S", "x", "y", "z"]), keys: "URFDLBMESXYZ",
      scramble: (p, rand) => randomMoves(p, ["U", "R", "F", "D", "L", "B"], 20, rand),
      intro: "Cơ chế y hệt 3x3, nhưng mọi viên cùng một màu, và mỗi lớp dày mỏng khác nhau. Xáo lên, khối biến " +
             "thành một hình kỳ dị: bạn giải bằng hình dạng thay vì màu.",
      facts: ["Tâm cũng có hướng: mỗi tâm là một khối hộp lệch khỏi trục xoay, nên tâm bị xoay ¼ hay ½ vòng một " +
              "mình sẽ để lộ chỗ hở và chờm sang viên bên cạnh, dù mọi mặt vẫn phẳng. Khối chỉ xong khi cả 6 tâm " +
              "cũng đúng hướng — như một “supercube”.",
              "Trong mô hình, “tâm” của mỗi viên là vị trí của nó trong cơ chế 3x3, không phải giữa khối hộp của nó — " +
              "vì vậy cùng một bộ nước xoay với 3x3."],
      method: "Giải như 3x3 (ví dụ CFOP), nhận ra từng viên bằng độ dày của nó. Mặt nào phẳng hoàn toàn là mặt đã xong. " +
              "Nút “Giải” làm đúng như vậy: gán cho mỗi viên màu của ô nhà nó trên 3x3, rồi dùng bộ giải hai pha " +
              "có tính hướng của 6 tâm. Với CFOP, máy giải xong các ô rồi xoay tâm về đúng hướng bằng các công thức " +
              "chỉ đụng tới tâm.",
      notation: [CUBE_NOTE, "M E S: lớp giữa (theo chiều L, D, F)."] },
    { id: "megaminx", label: "Megaminx", name: "Megaminx", build: megaminx,
      solver: "Máy giải như người: từng lớp từ dưới lên, mỗi lần một viên; lớp cuối bằng commutator máy tự tìm, chia 2 bước (cạnh, góc) hoặc 4 bước (định hướng, hoán vị). Mất vài giây.",
      pad: prime(["U", "F", "R", "L", "BR", "BL"]), more: [...prime(["DR", "DL", "DBR", "DBL", "B", "D"]), "R++", "R--", "D++", "D--"],
      keys: "UFRLBD",
      scramble: (p, rand) => megaminxScramble(rand),
      intro: "Khối 12 mặt ngũ giác, mỗi mặt 11 ô: 1 tâm, 5 cạnh, 5 góc. Mỗi nước xoay ⅕ vòng (72°).",
      facts: ["≈ 1,01 × 10⁶⁸ trạng thái.", "20 góc, 30 cạnh và 12 tâm cố định (tâm không đổi chỗ, như 3x3)."],
      method: "Như 3x3 mở rộng: làm ngôi sao (5 cạnh quanh mặt trắng), ghép góc–cạnh từng ô (F2L), lần lượt các " +
              "mặt xung quanh, cuối cùng lớp cuối với OLL/PLL kiểu 5 cạnh. Nút “Giải” đi đúng thứ tự đó; " +
              "các công thức lớp cuối là commutator [X, Y] do máy tự tìm.",
      notation: ["U F R L BR BL / DR DL DBR DBL B D: xoay mặt đó ⅕ vòng; 2 là ⅖ vòng.",
                 "R++ / R--: xoay ⅖ vòng cả khối trừ mặt L; D++ / D--: cả khối trừ mặt U (kiểu xáo Pochmann của WCA)."] },
    { id: "skewb", label: "Skewb", name: "Skewb", build: skewb, columns: 4,
      solver: "“Ngắn nhất”: lời giải tối ưu (không bao giờ quá 11 nước). “Người mới”: làm một mặt trước, từng viên, rồi phần còn lại.",
      pad: prime(["R", "U", "L", "B"]), more: [], keys: "RULB",
      scramble: (p, rand) => randomMoves(p, ["R", "U", "L", "B"], 11, rand, [1, -1]),
      intro: "Hình lập phương, nhưng các mặt cắt đi qua tâm và vuông góc với đường chéo. Mỗi nước xoay nửa khối " +
             "quanh một đỉnh, ⅓ vòng: 4 góc và 3 tâm cùng chuyển động.",
      facts: ["3.149.280 trạng thái.", "8 góc và 6 tâm hình vuông (xoay 45°)."],
      method: "Người mới: làm một mặt (tâm + 4 góc), rồi đặt các góc lớp còn lại và cuối cùng các tâm bằng vài " +
              "công thức ngắn chỉ 4 nước.",
      notation: ["R U L B: xoay quanh đỉnh Dưới-Phải-Sau, Trên-Trái-Sau, Dưới-Trái-Trước, Dưới-Trái-Sau, ⅓ vòng " +
                 "chiều kim đồng hồ khi nhìn vào đỉnh đó."] },
    { id: "sq1", label: "Square-1", name: "Square-1", build: square1, columns: 5,
      solver: "Hai pha: đưa về hình lập phương (đúng tính chẵn lẻ), rồi xếp màu mà không phá hình. Phương pháp thứ hai thử nhiều đường vào hình lập phương và giữ lời giải ít lần “/” nhất.",
      pad: ["U", "U'", "D", "D'", "/"], more: ["U3", "U-3", "D3", "D-3", "U6"], keys: "UD",
      scramble: (p, rand) => square1Scramble(p, rand),
      text: square1Text,
      intro: "Lớp trên và dưới gồm 4 góc hình cánh diều (60°) và 4 cạnh hình nêm (30°); lớp giữa là hai nửa. " +
             "Xoay lát cắt “/” làm khối đổi hình — xáo lên nó không còn vuông.",
      facts: ["“/” chỉ xoay được khi không viên nào nằm vắt ngang đường cắt. Thử: bấm U hai lần (60°) rồi “/” — " +
              "bị chặn vì một góc nằm vắt qua; bấm U thêm lần nữa (90°) thì được.",
              "Đây là “luật chặn” duy nhất trong mô hình: kiểm tra trên các đỉnh thật của từng viên."],
      method: "Người mới: đưa về hình vuông trước (cube shape), rồi xếp góc và cạnh lớp trên/dưới, cuối cùng sửa " +
              "lớp giữa và parity. Nút “Giải” cũng đi đúng hai bước đó: hình dạng trước, màu sau.",
      notation: ["(x, y): xoay lớp trên x nấc và lớp dưới y nấc (mỗi nấc 30°, chiều kim đồng hồ khi nhìn vào mặt " +
                 "đó). “/”: xoay nửa bên phải 180°. Lịch sử nước đi ghi (3, -1) là U3 D'."] },
  ];

  return { LIST, EXTRA_COLORS, cube, cubeFacelets, pyraminx, skewb, megaminx, square1, square1Text, mirror,
           threeByThreeMoves, MIRROR_SLABS };
})();

if (typeof module !== "undefined") module.exports = Puzzles;
