/*
 * hand_figure.js — a picture of the hand making one finger trick (DOM-free: returns an
 * SVG string; tested under Node).
 *
 * The cube is a real 3D cube (coordinates -1.5..1.5: x right, y up, z towards the viewer)
 * seen in perspective from above, in front and to the side of the hand at work, so the
 * top (U), the front (F) and that hand's side (R or L) show. Each finger that pushes has
 * a contact point on the cube; the arrow of its push is the true velocity of the turning
 * layer there, ω × p, so it cannot point the wrong way. While the picture plays, the
 * layer really turns (the cube is drawn as blocks, the turning one rotated frame by
 * frame) and the hand rides it: a flick of U slides along the right edge of the top layer.
 *
 * The hand is one icon with parameters — fingers out or folded, the thumb's angle and
 * reach, position, turn, size, left or right — like the hands of an icon set: a rounded
 * palm cut off flat at the wrist, even round-ended fingers, one dark outline. Only the
 * hand at work is drawn, its working fingertip standing on the contact.
 */
"use strict";

const HandFigure = (() => {
  // -- vectors --------------------------------------------------------------------------------
  const add = (a, b) => a.map((c, i) => c + b[i]);
  const sub = (a, b) => a.map((c, i) => c - b[i]);
  const scale = (a, s) => a.map((c) => c * s);
  const dot = (a, b) => a.reduce((s, c, i) => s + c * b[i], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(...a);
  const unit = (a) => scale(a, 1 / (len(a) || 1));
  const mirror3 = (p) => [-p[0], p[1], p[2]];

  // -- the cube and its layers ----------------------------------------------------------------
  /** Outward normal of each face; M turns like L. */
  const NORMAL = { R: [1, 0, 0], L: [-1, 0, 0], U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], M: [-1, 0, 0] };
  /** The cubies of each layer. */
  const IN_LAYER = {
    R: (p) => p[0] > 0.5, L: (p) => p[0] < -0.5, U: (p) => p[1] > 0.5, D: (p) => p[1] < -0.5,
    F: (p) => p[2] > 0.5, B: (p) => p[2] < -0.5, M: (p) => Math.abs(p[0]) < 0.5,
  };
  /** Angular velocity of a quarter turn: clockwise seen from the face is -normal. */
  function omega(turn) {
    const sign = turn.endsWith("'") ? 1 : -1;
    return scale(NORMAL[turn[0]], sign);
  }
  /** The face a surface point is on, as its outward normal. */
  function faceNormal(p) {
    for (let i = 0; i < 3; i++) if (Math.abs(Math.abs(p[i]) - 1.5) < 1e-9) return [0, 1, 2].map((j) => (j === i ? Math.sign(p[i]) : 0));
    return null;
  }
  /** p turned by angle t (radians) about the unit axis k through the centre (Rodrigues). */
  function rotate(p, k, t) {
    const c = Math.cos(t), s = Math.sin(t);
    return add(add(scale(p, c), scale(cross(k, p), s)), scale(k, dot(k, p) * (1 - c)));
  }

  // -- the camera -----------------------------------------------------------------------------
  /*
   * Seen from above, in front and to the right (for the right hand; the left hand's view is
   * its mirror image), so U, F and R show. Every picture uses one of these two views.
   */
  const W = 360, H = 300, AZ = 0.6, EL = 0.43, DIST = 11, FOCAL = 420, CX = 140, CY = 128;
  const EYE = [DIST * Math.sin(AZ) * Math.cos(EL), DIST * Math.sin(EL), DIST * Math.cos(AZ) * Math.cos(EL)];
  const FWD = unit(scale(EYE, -1)), RIGHT = unit(cross(FWD, [0, 1, 0])), UP = cross(RIGHT, FWD);
  function projectRight(p) {
    const d = sub(p, EYE), z = dot(d, FWD);
    return [CX + (FOCAL * dot(d, RIGHT)) / z, CY - (FOCAL * dot(d, UP)) / z];
  }
  /** Screen point of a 3D point, seen from the side of the hand `side` ("R" or "L"). */
  function project(p, side = "R") {
    if (side === "R") return projectRight(p);
    const q = projectRight(mirror3(p));
    return [W - q[0], q[1]];
  }
  const eyeOf = (side) => (side === "R" ? EYE : mirror3(EYE));
  /** The faces a view shows. */
  const shows = (side) => ["U", "F", side];
  /** Unit screen direction of a 3D velocity v at p. */
  function screenDir(p, v, side) {
    const a = project(p, side), b = project(add(p, scale(v, 0.05)), side);
    const d = [b[0] - a[0], b[1] - a[1]], n = Math.hypot(d[0], d[1]) || 1;
    return [d[0] / n, d[1] / n];
  }

  // -- the fingers ------------------------------------------------------------------------------
  /*
   * Contact points (the codes say which hand). A double move pushes one way twice: `turn`
   * names that way. Pair codes (RIM: index then middle) give two tips.
   * U: the right index hooks round the back of the right side of the top layer and pulls
   * it forwards along the right edge; U' is its mirror. D, D': a ring finger does the same
   * on the bottom layer.
   */
  const POSES = {
    R: { RW: {} }, "R'": { RW: {} }, R2: { RW: { turn: "R" } },
    L: { LW: {} }, "L'": { LW: {} }, L2: { LW: { turn: "L" } },
    U: { RI: { at: [[1.5, 1.1, -1.15]] }, LI: { at: [[-1.2, 1.5, -1.2]] } },
    "U'": { LI: { at: [[-1.5, 1.1, -1.15]] }, RI: { at: [[1.2, 1.5, -1.2]] } },
    U2: { RIM: { turn: "U", at: [[1.5, 1.15, -0.85], [1.5, 0.8, -1.3]] },
          LIM: { turn: "U'", at: [[-1.5, 1.15, -0.85], [-1.5, 0.8, -1.3]] } },
    D: { LR: { at: [[-1.5, -1.1, -1.15]] } },
    "D'": { RR: { at: [[1.5, -1.1, -1.15]] } },
    D2: { LR: { turn: "D", at: [[-1.5, -1.1, -1.15]] }, RR: { turn: "D'", at: [[1.5, -1.1, -1.15]] } },
    F: { RI: { at: [[1.4, 0.9, 1.5]] }, LT: { at: [[-1.3, -0.8, 1.5]] } },
    "F'": { RT: { at: [[1.3, -0.8, 1.5]] }, LI: { at: [[-1.4, 0.9, 1.5]] } },
    F2: { RIM: { turn: "F", at: [[1.4, 0.9, 1.5], [1.4, 0.2, 1.5]] }, RI: { turn: "F", at: [[1.4, 0.9, 1.5]] } },
    B: { RR: { at: [[1.3, -0.5, -1.5]] }, LR: { at: [[-1.3, -0.5, -1.5]] } },
    "B'": { LR: { at: [[-1.3, -0.5, -1.5]] }, RR: { at: [[1.3, -0.5, -1.5]] } },
    B2: { RR: { turn: "B", at: [[1.3, -0.5, -1.5]] }, LR: { turn: "B'", at: [[-1.3, -0.5, -1.5]] } },
    M: { LR: { at: [[0, -0.6, -1.5]] }, RR: { at: [[0, -0.6, -1.5]] } },
    "M'": { RR: { at: [[0, -1.5, -1.0]] }, LR: { at: [[0, -1.5, -1.0]] } },
    M2: { RR: { turn: "M'", at: [[0, -1.5, -1.0]] }, LR: { turn: "M", at: [[0, -0.6, -1.5]] } },
  };
  /** The single fingers of a code: RIM is index + middle. */
  const fingersOf = (code) => (code.endsWith("IM") ? [code[0] + "I", code[0] + "M"] : [code]);

  /**
   * The pose of `move` made with finger `code`, or null if the trainer never does that:
   * {turn, side, tips: [{finger, at, push3d, push, hidden}], wrist: {push, roll} | null}.
   * The picture is seen from `side`, the hand at work. push3d is the layer's velocity along
   * the touched face; push, its direction on screen; hidden, whether the cube hides it.
   * A wrist turns the hand with the layer: roll.hand is the point where the palm rests,
   * before and after an eighth of a turn.
   */
  function pose(move, code) {
    const entry = POSES[move] && POSES[move][code];
    if (!entry) return null;
    const turn = entry.turn || move, w = omega(turn), side = code[0];
    if (code.endsWith("W")) {
      // The palm stands just off the side face (so the layer stays in sight); the wrist
      // turns it round the layer's axis.
      const a = [side === "R" ? 2.1 : -2.1, -0.35, 0.3];
      return { turn, side, tips: [], wrist: { push: screenDir(a, cross(w, a), side), roll: { hand: [a, rotate(a, w, Math.PI / 4)] } } };
    }
    const tips = fingersOf(code).map((finger, i) => {
      const at = entry.at[i], n = faceNormal(at), v = cross(w, at);
      const push3d = add(v, scale(n, -dot(v, n)));
      const face = { "1,0,0": "R", "-1,0,0": "L", "0,1,0": "U", "0,-1,0": "D", "0,0,1": "F", "0,0,-1": "B" }[n.join(",")];
      return { finger, at, push3d, push: screenDir(at, push3d, side), hidden: !shows(side).includes(face) };
    });
    return { turn, side, tips, wrist: null };
  }

  // -- the hand: an icon, with parameters ------------------------------------------------------
  /*
   * The hand is drawn like the hands of an icon set: a rounded palm cut off flat at the
   * wrist, each finger an even column with a round end, one dark outline. It has
   * parameters: which fingers are out and which folded (a folded finger is a small bump
   * on the top of the palm), the thumb's angle and reach, and where it stands — position,
   * turn, size, left or right. Every picture is this one hand with other parameters.
   *
   * Its own units: a finger is 1 wide. A right hand seen from its back, fingers up (-y),
   * the knuckles on y = 0, the thumb on the left.
   */
  const DIGITS = {
    I: { x: -1.5, len: 3.0, w: 1 }, M: { x: -0.5, len: 3.35, w: 1 },
    R: { x: 0.5, len: 3.05, w: 1 }, P: { x: 1.45, len: 2.45, w: 0.9 },
  };
  const FOLDED = 0.55;                                 // how far a folded finger shows above the palm
  const THUMB = { base: [-1.75, 2.5], w: 1.1, out: { angle: -140, len: 2.1 }, work: { angle: -125, len: 2.7 } };
  const GLYPH_PALM = "M -2.1 0.5 Q -2.1 0 -1.6 0 L 1.65 0 Q 2.05 0 2.05 0.5 L 2.05 3.3 Q 2.05 4.0 1.6 4.4 L 1.6 5.6 " +
                     "L -1.65 5.6 L -1.65 4.4 Q -2.1 4.0 -2.1 3.3 Z";
  /** A finger column from y = 0.6 (inside the palm) up to y = -len, open at the root. */
  const column = (x, len, w) => `M ${x - w / 2} 0.6 L ${x - w / 2} ${-len + w / 2} A ${w / 2} ${w / 2} 0 0 1 ${x + w / 2} ${-len + w / 2} L ${x + w / 2} 0.6`;
  const deg = (a) => (a * Math.PI) / 180;
  /** The thumb's tip, for its angle and length. */
  const thumbTip = (t) => [THUMB.base[0] + t.len * Math.cos(deg(t.angle)), THUMB.base[1] + t.len * Math.sin(deg(t.angle))];

  /**
   * The parameters of the hand for a code: the fingers that work are out, the others
   * folded; a wrist move opens the whole hand. Returns {up: {I, M, R, P}, thumb, anchor,
   * dir}: anchor is the point of the hand that touches (a fingertip, or the middle of the
   * palm), dir the way that point faces, both in the hand's own units.
   */
  function handParams(code) {
    const f = code.slice(1);
    const up = { I: false, M: false, R: false, P: false };
    let thumb = THUMB.out, anchor, dir;
    if (f === "W") {
      for (const k in up) up[k] = true;
      anchor = [0, 1.8]; dir = [0, -1];
    } else if (f === "T") {
      thumb = THUMB.work; anchor = thumbTip(thumb); dir = [Math.cos(deg(thumb.angle)), Math.sin(deg(thumb.angle))];
    } else {
      for (const k of f) up[k] = true;
      const lead = DIGITS[f[0]];
      anchor = [lead.x, -lead.len]; dir = [0, -1];
    }
    return { up, thumb, anchor, dir };
  }

  /** The icon hand's shapes, in its own units: [{d, digit}] back to front, and the palm. */
  function glyphShapes(params) {
    const shapes = [];
    const t = params.thumb, tip = thumbTip(t), u = [Math.cos(deg(t.angle)), Math.sin(deg(t.angle))], n = [-u[1], u[0]], r = THUMB.w / 2;
    const b = [THUMB.base[0] - u[0] * 0.6, THUMB.base[1] - u[1] * 0.6];
    const e = [tip[0] - u[0] * r, tip[1] - u[1] * r];
    const q = (p) => `${f1(p[0] * 100) / 100} ${f1(p[1] * 100) / 100}`;
    shapes.push({ digit: "T", d: `M ${q([b[0] + n[0] * r, b[1] + n[1] * r])} L ${q([e[0] + n[0] * r, e[1] + n[1] * r])} ` +
      `A ${r} ${r} 0 0 0 ${q([e[0] - n[0] * r, e[1] - n[1] * r])} L ${q([b[0] - n[0] * r, b[1] - n[1] * r])}` });
    for (const k of ["P", "R", "M", "I"]) {
      const g = DIGITS[k];
      shapes.push({ digit: k, up: params.up[k], d: column(g.x, params.up[k] ? g.len : FOLDED, g.w) });
    }
    return shapes;
  }

  const f1 = (x) => Math.round(x * 10) / 10;
  const pt = (p) => `${f1(p[0])} ${f1(p[1])}`;

  // -- the drawing ------------------------------------------------------------------------------
  const COLORS = { U: "#f5f5f4", D: "#facc15", F: "#16a34a", B: "#2563eb", R: "#dc2626", L: "#f97316", body: "#1e2530",
                   skin: "#f7d7c4", ink: "#3b2418", work: "#fb923c", workEdge: "#c2410c", arrow: "#2563eb" };
  const EASE = 6;                                                // frames of a turn
  /** Key times of an animation: the turn (0 → 0.5), a hold, then a quick rewind. */
  function keyTimes() {
    const k = [];
    for (let i = 0; i <= EASE; i++) k.push(0.5 * i / EASE);
    for (let i = 0; i <= EASE; i++) k.push(0.82 + 0.18 * i / EASE);
    return k.map((x) => f1(x * 1000) / 1000).join(";");
  }
  /** The frame index at each key time: 0..EASE, then EASE..0. */
  const FRAMES = [...Array(EASE + 1).keys(), ...[...Array(EASE + 1).keys()].reverse()];

  /**
   * The cube as blocks: the turning layer and the rest (for M, the two sides). Each block
   * is drawn face by face; the turning one turns through `angles` (one per frame).
   */
  function cubeSvg(turn, side, angles, animate, glass) {
    const f = turn[0], w = omega(turn), axis = NORMAL[f].map(Math.abs), i = axis.indexOf(1);
    const lo = (p) => p[i];
    // The blocks along the axis: [from, to] on that axis.
    const layerSpan = { R: [0.5, 1.5], L: [-1.5, -0.5], U: [0.5, 1.5], D: [-1.5, -0.5], F: [0.5, 1.5], B: [-1.5, -0.5], M: [-0.5, 0.5] }[f];
    const spans = [];
    if (layerSpan[0] > -1.5) spans.push({ span: [-1.5, layerSpan[0]], moving: false });
    spans.push({ span: layerSpan, moving: true });
    if (layerSpan[1] < 1.5) spans.push({ span: [layerSpan[1], 1.5], moving: false });
    const eye = eyeOf(side);
    spans.sort((a, b) => (eye[i] > 0 ? a.span[0] - b.span[0] : b.span[0] - a.span[0]));
    const out = [];
    const times = keyTimes();
    for (const blk of spans) {
      const box = [[-1.5, 1.5], [-1.5, 1.5], [-1.5, 1.5]];
      box[i] = blk.span;
      const frames = blk.moving && animate ? angles : [0];
      const turnP = (p, a) => rotate(p, w, a);
      for (let ax = 0; ax < 3; ax++) for (const s of [0, 1]) {
        const n = [0, 0, 0]; n[ax] = s ? 1 : -1;
        const c = box[ax][s];
        const outer = Math.abs(c) === 1.5;
        const letter = { "1,0,0": "R", "-1,0,0": "L", "0,1,0": "U", "0,-1,0": "D", "0,0,1": "F", "0,0,-1": "B" }[n.join(",")];
        const [p, q] = [0, 1, 2].filter((j) => j !== ax);
        // Face-up in each frame?
        const facing = frames.map((a) => {
          const nn = turnP(n, a), centre = turnP(n.map((x, j) => (j === ax ? c : (box[j][0] + box[j][1]) / 2)), a);
          return dot(nn, sub(eye, centre)) > 1e-6;
        });
        if (!facing.some(Boolean)) continue;
        const quad = (a0, a1, b0, b1, inset = 0) => {
          const ps = [[a0 + inset, b0 + inset], [a1 - inset, b0 + inset], [a1 - inset, b1 - inset], [a0 + inset, b1 - inset]].map(([x, y]) => {
            const v = [0, 0, 0]; v[ax] = c; v[p] = x; v[q] = y; return v;
          });
          return frames.map((a) => ps.map((v) => project(turnP(v, a), side)).map(pt).join(" "));
        };
        const anim = (vals) => (vals.length > 1 ? `<animate attributeName="points" values="${FRAMES.map((k) => vals[k]).join(";")}" keyTimes="${times}" REPEAT/>` : "");
        const vis = facing.every(Boolean) ? "" :
          `<animate attributeName="opacity" calcMode="discrete" values="${FRAMES.map((k) => (facing[k] ? 1 : 0)).join(";")}" keyTimes="${times}" REPEAT/>`;
        const body = quad(box[p][0], box[p][1], box[q][0], box[q][1]);
        let g = `<polygon fill="${COLORS.body}" stroke="${COLORS.body}" stroke-width="2.5" stroke-linejoin="round" points="${body[0]}">${anim(body)}</polygon>`;
        if (outer) {
          for (let a = box[p][0]; a < box[p][1] - 0.01; a++) for (let b = box[q][0]; b < box[q][1] - 0.01; b++) {
            const st = quad(a, a + 1, b, b + 1, 0.07);
            const op = blk.moving ? 1 : 0.4;
            g += `<polygon class="hf-sticker${blk.moving ? " on" : ""}" fill="${COLORS[letter]}" opacity="${op}" points="${st[0]}">${anim(st)}</polygon>`;
          }
        }
        out.push(`<g${facing[0] ? "" : ' opacity="0"'}>${g}${vis}</g>`);
      }
    }
    return `<g class="hf-cube"${glass ? ' opacity=".5"' : ""}>${out.join("")}</g>`;
  }

  /** An arrowhead at the end of a polyline (last two points a, b). */
  function head(a, b, size, color) {
    const d = [b[0] - a[0], b[1] - a[1]], n = Math.hypot(d[0], d[1]) || 1, u = [d[0] / n, d[1] / n];
    const l = [b[0] - u[0] * size - u[1] * size * 0.6, b[1] - u[1] * size + u[0] * size * 0.6];
    const r = [b[0] - u[0] * size + u[1] * size * 0.6, b[1] - u[1] * size - u[0] * size * 0.6];
    return `<polygon fill="${color}" points="${pt(b)} ${pt(l)} ${pt(r)}"/>`;
  }

  /** The arc showing the way the layer turns: round its axis, on the side facing the eye. */
  function layerArrow(turn, side, double) {
    const f = turn[0], w = omega(turn), n = NORMAL[f];
    const centre = scale(n, f === "M" ? 0 : 1), eye = eyeOf(side);
    // Of the points of a circle round the axis, start from the one nearest the eye.
    const ref = unit(cross(n, Math.abs(n[1]) > 0.5 ? [0, 0, 1] : [0, 1, 0]));
    let best = null;
    for (let k = 0; k < 72; k++) {
      const q = add(centre, scale(rotate(ref, w, (k * Math.PI) / 36), 2.2));
      if (!best || len(sub(eye, q)) < len(sub(eye, best))) best = q;
    }
    const pts = [];
    for (let k = 0; k <= 24; k++) pts.push(project(rotate(best, w, -0.75 + (1.6 * k) / 24), side));
    const d = "M " + pts.map(pt).join(" L ");
    const end = pts[24], label = double ? `<text class="hf-times" x="${f1(end[0] + 8)}" y="${f1(end[1] - 6)}" ` +
      `font-size="20" font-weight="700" fill="${COLORS.arrow}">×2</text>` : "";
    return `<g class="hf-layer"><path d="${d}" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".85"/>` +
           `<path d="${d}" fill="none" stroke="${COLORS.arrow}" stroke-width="4" stroke-linecap="round"/>` +
           head(pts[22], end, 13, COLORS.arrow) + label + "</g>";
  }

  /** The orange arrow of a finger's push: from just past the tip, along the push. */
  function pushArrow(at, push3d, side) {
    const u = unit(push3d), a = project(add(at, scale(u, 0.35)), side), b = project(add(at, scale(u, 1.05)), side);
    return `<g class="hf-push"><path d="M ${pt(a)} L ${pt(b)}" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".9"/>` +
           `<path d="M ${pt(a)} L ${pt(b)}" stroke="${COLORS.workEdge}" stroke-width="3.5" stroke-linecap="round"/>` +
           head(a, b, 10, COLORS.workEdge) + "</g>";
  }

  /**
   * The SVG of `move` made with finger `code` ("" if there is no such pose).
   * opts.animate (default true): the layer turns with the finger (or the wrist), holds,
   * and comes back, every `opts.dur` s (`opts.once`: one time only).
   * opts.label: the accessible name of the picture.
   */
  function svg(move, code, opts = {}) {
    const p = pose(move, code);
    if (!p) return "";
    const side = p.side, sgn = side === "R" ? 1 : -1, animate = opts.animate !== false, dur = opts.dur || 1.6;
    const repeat = `dur="${dur}s" repeatCount="${opts.once ? 1 : "indefinite"}"`;
    const total = move.endsWith("2") ? Math.PI : Math.PI / 2;
    const angles = [...Array(EASE + 1).keys()].map((k) => (total * k) / EASE);
    const w = omega(p.turn), glass = p.tips.some((t) => t.hidden);
    const times = keyTimes(), frames = animate ? angles : [0];
    const values = (vs) => FRAMES.map((k) => vs[k]).join(";");

    // Where the hand touches, and the way its finger points there, in each frame. A finger
    // comes from its hand's side and leans into the face it touches; it rides the layer for
    // the first part of the turn, then lets go. A wrist turns the whole hand with the layer.
    const params = handParams(code);
    const FOLLOW = 0.75;
    let at3, dir3;
    if (p.wrist) { at3 = p.wrist.roll.hand[0]; dir3 = [-0.35 * sgn, 1, -0.2]; }
    else {
      // On the top the hand comes in low from its side, not from above, so it stays in the picture.
      const n = faceNormal(p.tips[0].at);
      at3 = p.tips[0].at; dir3 = unit(add(scale(n, n[1] === 1 ? -0.45 : -1), [-1.2 * sgn, 0, 0]));
    }
    const place = frames.map((a) => {
      const turnBy = p.wrist ? a : Math.min(a, FOLLOW);
      const q = rotate(at3, w, turnBy), d = p.wrist ? rotate(dir3, w, a) : dir3;
      return { at: project(q, side), dir: screenDir(q, d, side) };
    });
    const local = [params.dir[0] * sgn, params.dir[1]];
    const turnDeg = (d) => ((Math.atan2(d[1], d[0]) - Math.atan2(local[1], local[0])) * 180) / Math.PI;
    const SIZE = 13;                                             // pixels per finger width

    // The hand: palm outline; thumb and fingers, each filled and outlined; the palm's fill
    // over their roots, so palm and fingers are one outline with no seams.
    const NS = 'vector-effect="non-scaling-stroke"';
    const skin = p.wrist ? COLORS.work : COLORS.skin;
    let g = `<path d="${GLYPH_PALM}" fill="none" stroke="${COLORS.ink}" stroke-width="5" stroke-linejoin="round" ${NS}/>`;
    for (const sh of glyphShapes(params)) {
      const working = p.wrist || code.slice(1).includes(sh.digit);
      const state = sh.digit === "T" ? (code.endsWith("T") ? "up" : "out") : sh.up ? "up" : "fold";
      g += `<path class="${working && !p.wrist ? "hf-active " : ""}hf-finger" data-f="${side + sh.digit}" data-state="${state}" d="${sh.d}" ` +
           `fill="${working ? COLORS.work : COLORS.skin}" stroke="${COLORS.ink}" stroke-width="2.5" stroke-linejoin="round" ${NS}/>`;
    }
    g += `<path${p.wrist ? ' class="hf-active"' : ""} d="${GLYPH_PALM}" fill="${skin}"/>`;
    const fixed = `scale(${sgn * SIZE} ${SIZE}) translate(${-params.anchor[0]} ${-params.anchor[1]})`;
    const move2d = animate ? `<animateTransform attributeName="transform" type="translate" values="${values(place.map((x) => pt(x.at)))}" keyTimes="${times}" ${repeat}/>` : "";
    const spin = animate && p.wrist ? `<animateTransform attributeName="transform" type="rotate" values="${values(place.map((x) => f1(turnDeg(x.dir))))}" keyTimes="${times}" ${repeat}/>` : "";
    const hand = `<g class="hf-hand${p.wrist ? " hf-active hf-wrist" : ""}" transform="translate(${pt(place[0].at)})">${move2d}` +
                 `<g transform="rotate(${f1(turnDeg(place[0].dir))})">${spin}<g transform="${fixed}">${g}</g></g></g>`;

    // Arrows: the push of each finger, and labels for a finger behind the cube.
    const marks = [];
    for (const t of p.tips) {
      if (t.hidden) {
        const n = faceNormal(t.at), q = project(t.at, side);
        marks.push(`<text class="hf-where" x="${f1(q[0])}" y="${f1(q[1] + 26)}" text-anchor="middle" font-size="13" font-weight="700" ` +
                   `fill="${COLORS.workEdge}" stroke="#fff" stroke-width="4" paint-order="stroke">${n[1] === -1 ? "mặt dưới" : "mặt sau"}</text>`);
      }
      marks.push(pushArrow(t.at, t.push3d, side));
    }
    const cube = cubeSvg(p.turn, side, angles, animate, glass).replace(/REPEAT/g, repeat);
    const label = opts.label ? ` aria-label="${String(opts.label).replace(/[<&"]/g, "")}"` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" class="hand-figure" viewBox="0 0 ${W} ${H}" role="img"${label}>` +
      (glass ? hand + cube : cube + hand) + layerArrow(p.turn, side, move.endsWith("2")) + marks.join("") + "</svg>";
  }

  return { POSES, project, omega, pose, svg };
})();

if (typeof module !== "undefined") module.exports = HandFigure;
