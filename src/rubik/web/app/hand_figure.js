/*
 * hand_figure.js — a picture of the hands making one finger trick (DOM-free: returns an
 * SVG string; tested under Node).
 *
 * The picture is not drawn by hand. The cube is a real 3D cube (coordinates -1.5..1.5:
 * x right, y up, z towards the viewer) seen in perspective from the front and a little
 * above, so the top (U) and the front (F) show. Each finger that pushes has a contact
 * point on that cube, and the arrow of its push is the true velocity of the turning
 * layer at that point, ω × p — so the arrow cannot point the wrong way. Fingers on the
 * back or the bottom are hidden by the cube: the one at work is drawn through it with
 * a dashed outline. A wrist move (R, L) moves the whole hand.
 *
 * The turning layer keeps its colours, the rest of the cube fades, and an arc around
 * the cube shows the way the layer goes. The finger at work is orange and, unless
 * `animate: false`, pushes and comes back (SVG <animate>, no script needed).
 */
"use strict";

const HandFigure = (() => {
  // -- geometry -------------------------------------------------------------------------------
  const W = 360, H = 310, CROP = 40;          // nothing is drawn above y = 40
  const FOCAL = 275, DIST = 7, EYE = 4.5, TOP = -30;
  /** Screen point of a 3D point: one-point perspective, eye centred, above the cube. */
  function project([x, y, z]) {
    const k = FOCAL / (DIST - z);
    return [W / 2 + k * x, TOP + k * (EYE - y)];
  }
  const add = (a, b) => a.map((c, i) => c + b[i]);
  const scale = (a, s) => a.map((c) => c * s);
  const dot = (a, b) => a.reduce((s, c, i) => s + c * b[i], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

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
  /** Unit screen direction of a 3D velocity v at p. */
  function screenDir(p, v) {
    const a = project(p), b = project(add(p, scale(v, 0.05)));
    const d = [b[0] - a[0], b[1] - a[1]], n = Math.hypot(d[0], d[1]) || 1;
    return [d[0] / n, d[1] / n];
  }
  /** p turned by angle t (radians) about the unit axis k (Rodrigues). */
  function rotate(p, k, t) {
    const c = Math.cos(t), s = Math.sin(t);
    return add(add(scale(p, c), scale(cross(k, p), s)), scale(k, dot(k, p) * (1 - c)));
  }

  // -- the fingers ------------------------------------------------------------------------------
  /*
   * Contact points (right-hand side; the codes say which hand). A double move pushes one
   * way twice: `turn` names that way. Pair codes (RIM: index then middle) give two tips.
   */
  const POSES = {
    R: { RW: {} }, "R'": { RW: {} }, R2: { RW: { turn: "R" } },
    L: { LW: {} }, "L'": { LW: {} }, L2: { LW: { turn: "L" } },
    // The flick of U: the index tip on the front of the top layer's right corner, so it
    // slides straight left (on the top face the corner would go diagonally).
    U: { RI: { at: [[1.25, 1.15, 1.5]] }, LI: { at: [[-1.2, 1.5, -1.2]] } },
    "U'": { LI: { at: [[-1.25, 1.15, 1.5]] }, RI: { at: [[1.2, 1.5, -1.2]] } },
    U2: { RIM: { turn: "U", at: [[1.25, 1.15, 1.5], [1.4, 0.7, 1.5]] },
          LIM: { turn: "U'", at: [[-1.25, 1.15, 1.5], [-1.4, 0.7, 1.5]] } },
    D: { LR: { at: [[-1.2, -1.5, -1.2]] } },
    "D'": { RR: { at: [[1.2, -1.5, -1.2]] } },
    D2: { LR: { turn: "D", at: [[-1.2, -1.5, -1.2]] }, RR: { turn: "D'", at: [[1.2, -1.5, -1.2]] } },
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
   * {turn, tips: [{finger, at, push3d, push, hidden}], wrist: {push} | null}.
   * push3d is the layer's velocity along the touched face; push, its direction on screen.
   */
  function pose(move, code) {
    const entry = POSES[move] && POSES[move][code];
    if (!entry) return null;
    const turn = entry.turn || move, w = omega(turn);
    if (code.endsWith("W")) {
      const side = [code[0] === "R" ? 1.5 : -1.5, 0, 1.5];
      return { turn, tips: [], wrist: { push: screenDir(side, cross(w, side)) } };
    }
    const tips = fingersOf(code).map((finger, i) => {
      const at = entry.at[i], n = faceNormal(at), v = cross(w, at);
      const push3d = add(v, scale(n, -dot(v, n)));
      return { finger, at, push3d, push: screenDir(at, push3d), hidden: !(n[1] === 1 || n[2] === 1) };
    });
    return { turn, tips, wrist: null };
  }

  /*
   * The right hand on screen (the left one is its mirror image). Seen from the front, a
   * hand holding the cube shows its thumb side: the palm stands beside the cube, the
   * thumb comes forward onto the front face, the index curls over the top, the other
   * three wrap round the back. Each finger leaves its knuckle in a natural direction
   * (DIR) and bends towards its contact: a tapered, curved shape with a nail at the tip.
   */
  const KNUCKLE = { T: [278, 258], I: [272, 122], M: [276, 140], R: [279, 166], P: [279, 192] };
  const DIR = { T: [-0.75, -0.66], I: [-0.35, -0.94], M: [-0.8, -0.6], R: [-0.95, -0.3], P: [-0.95, 0.1] };
  const HOME = { T: [1.0, -0.7, 1.5], I: [1.0, 1.5, 1.0], M: [1.0, 0.5, -1.5], R: [1.0, -0.3, -1.5], P: [1.0, -1.0, -1.5] };
  const WIDTH = { T: [18, 14], I: [14.5, 11.5], M: [14.5, 11.5], R: [13.5, 10.5], P: [12, 9] };   // at the base, at the tip
  // The palm: from the index knuckle the back of the hand slopes down and out to the
  // wrist; its inner edge rests against the cube's side (x = 255), leaving no gap.
  const PALM = "M 260 124 C 264 110 282 106 290 116 C 302 132 320 154 329 190 C 337 228 340 270 352 310 L 290 310 " +
               "C 290 296 284 284 274 272 C 262 258 253 236 253 214 C 252 190 253 150 253 134 C 254 129 256 126 260 124 Z";
  const CREASE = "M 270 232 C 280 250 284 270 292 292";        // the fold at the base of the thumb
  const mirror = (pt, hand) => (hand === "R" ? pt : [W - pt[0], pt[1]]);
  const mirrorDir = (d, hand) => (hand === "R" ? d : [-d[0], d[1]]);
  const mirror3 = (p, hand) => (hand === "R" ? p : [-p[0], p[1], p[2]]);
  const isHidden = (p) => { const n = faceNormal(p); return !n || !(n[1] === 1 || n[2] === 1); };

  const f1 = (x) => Math.round(x * 10) / 10;
  const pt = (p) => `${f1(p[0])} ${f1(p[1])}`;
  const unit = (d) => { const n = Math.hypot(d[0], d[1]) || 1; return [d[0] / n, d[1] / n]; };

  /**
   * The outline of a finger from knuckle k (leaving it along dir) to tip t: a cubic
   * centre line, widened from `base` to `tip` (a little fuller between the joints),
   * closed by a round fingertip. Returns the path and the tip's direction, for the nail.
   */
  function fingerShape(k, dir, t, [base, tip]) {
    const L = Math.hypot(t[0] - k[0], t[1] - k[1]) || 1;
    const mid = [k[0] + dir[0] * L * 0.5, k[1] + dir[1] * L * 0.5];
    const dT = unit([t[0] - mid[0], t[1] - mid[1]]);
    const c1 = [k[0] + dir[0] * L * 0.42, k[1] + dir[1] * L * 0.42], c2 = [t[0] - dT[0] * L * 0.3, t[1] - dT[1] * L * 0.3];
    const N = 14, left = [], right = [];
    let tan = dT;
    for (let i = 0; i <= N; i++) {
      const u = i / N, v = 1 - u;
      const at = [0, 1].map((j) => v * v * v * k[j] + 3 * v * v * u * c1[j] + 3 * v * u * u * c2[j] + u * u * u * t[j]);
      tan = unit([0, 1].map((j) => 3 * v * v * (c1[j] - k[j]) + 6 * v * u * (c2[j] - c1[j]) + 3 * u * u * (t[j] - c2[j])));
      const half = (base + (tip - base) * u + 1.5 * Math.sin(Math.PI * u)) / 2;
      left.push([at[0] - tan[1] * half, at[1] + tan[0] * half]);
      right.push([at[0] + tan[1] * half, at[1] - tan[0] * half]);
    }
    const r = tip * 0.7, a = left[N], b = right[N];
    const cap = `C ${pt([a[0] + tan[0] * r, a[1] + tan[1] * r])} ${pt([b[0] + tan[0] * r, b[1] + tan[1] * r])} ${pt(b)}`;
    const d = `M ${left.map(pt).join(" L ")} ${cap} L ${right.reverse().map(pt).join(" L ")} Z`;
    return { d, tan };
  }
  /** A fingernail just short of tip t, along the finger's direction. */
  function nail(t, tan, w) {
    const c = [t[0] - tan[0] * w * 0.2, t[1] - tan[1] * w * 0.2], deg = (Math.atan2(tan[1], tan[0]) * 180) / Math.PI;
    return `<ellipse cx="${f1(c[0])}" cy="${f1(c[1])}" rx="${f1(w * 0.42)}" ry="${f1(w * 0.3)}" ` +
           `transform="rotate(${f1(deg)} ${f1(c[0])} ${f1(c[1])})" fill="#f8dcd2" stroke="#c9937e" stroke-width=".8"/>`;
  }

  // -- the drawing ------------------------------------------------------------------------------
  const COLORS = { U: "#f5f5f4", F: "#16a34a", body: "#1e2530", skin: "#f4cdaa", skinDark: "#d99f78", skinEdge: "#a8714f",
                   work: "#fb923c", workEdge: "#c2410c", arrow: "#2563eb" };
  let uid = 0;          // gradient ids must be unique in a page showing many pictures

  /**
   * The stickers of the U and F faces; those outside the turning layer fade. `glass`:
   * a finger works behind the cube, so the cube turns see-through and its hidden edges
   * show dashed — the finger is then seen *through* it, not on its front.
   */
  function cubeSvg(turn, glass) {
    const out = [];
    const quad = (ps) => `<polygon points="${ps.map(project).map(pt).join(" ")}"/>`;
    const C = 1.5;
    out.push(`<g fill="${COLORS.body}" stroke="${COLORS.body}" stroke-width="3" stroke-linejoin="round"${glass ? ' opacity=".45"' : ""}>` +
             quad([[-C, C, -C], [C, C, -C], [C, C, C], [-C, C, C]]) + quad([[-C, C, C], [C, C, C], [C, -C, C], [-C, -C, C]]) + "</g>");
    const inset = 0.07, layer = IN_LAYER[turn[0]];
    for (const face of ["U", "F"]) {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const a = -C + i + inset, b = -C + i + 1 - inset, c = -C + j + inset, d = -C + j + 1 - inset;
        const ps = face === "U" ? [[a, C, c], [b, C, c], [b, C, d], [a, C, d]] : [[a, -c, C], [b, -c, C], [b, -d, C], [a, -d, C]];
        const centre = face === "U" ? [a + 0.43, C, c + 0.43] : [a + 0.43, -c - 0.43, C];
        const on = layer(centre);
        const opacity = glass ? (on ? 0.6 : 0.15) : on ? 1 : 0.3;
        out.push(`<polygon class="hf-sticker${on ? " on" : ""}" fill="${COLORS[face]}" opacity="${opacity}" ` +
                 `points="${ps.map(project).map(pt).join(" ")}"/>`);
      }
    }
    if (glass) {
      const edges = [[[-C, -C, -C], [C, -C, -C]], [[C, -C, -C], [C, C, -C]], [[-C, -C, -C], [-C, C, -C]],
                     [[-C, -C, -C], [-C, -C, C]], [[C, -C, -C], [C, -C, C]]];
      out.push(`<g stroke="#94a3b8" stroke-width="2" stroke-dasharray="5 4">` +
               edges.map(([a, b]) => `<line x1="${f1(project(a)[0])}" y1="${f1(project(a)[1])}" x2="${f1(project(b)[0])}" y2="${f1(project(b)[1])}"/>`).join("") +
               "</g>");
    }
    return out.join("");
  }

  /** An arrowhead at the end of a polyline (last two points a, b). */
  function head(a, b, size, color) {
    const d = [b[0] - a[0], b[1] - a[1]], n = Math.hypot(d[0], d[1]) || 1, u = [d[0] / n, d[1] / n];
    const l = [b[0] - u[0] * size - u[1] * size * 0.6, b[1] - u[1] * size + u[0] * size * 0.6];
    const r = [b[0] - u[0] * size + u[1] * size * 0.6, b[1] - u[1] * size - u[0] * size * 0.6];
    return `<polygon fill="${color}" points="${pt(b)} ${pt(l)} ${pt(r)}"/>`;
  }

  /** The arc showing the way the layer turns, floating just off the cube. */
  function layerArrow(turn, double) {
    const f = turn[0], k = scale(omega(turn), 1);
    const START = { R: [1, -0.2, 1.75], L: [-1, -0.2, 1.75], M: [0, -0.2, 1.75], U: [0, 1, 1.75], D: [0, -1, 1.75],
                    F: [0, 1.05, 1.62], B: [0, 1.05, -1.62] };
    const round = f === "F" || f === "B";
    const from = round ? -0.9 : -0.6, to = round ? 3.6 : 1.1, n = 24;
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push(project(rotate(START[f], k, from + ((to - from) * i) / n)));
    const d = "M " + pts.map(pt).join(" L ");
    const dash = f === "B" ? ' stroke-dasharray="7 5"' : "";
    const end = pts[n], label = double ? `<text class="hf-times" x="${f1(end[0] + 8)}" y="${f1(end[1] - 6)}" ` +
      `font-size="20" font-weight="700" fill="${COLORS.arrow}">×2</text>` : "";
    return `<g class="hf-layer"><path d="${d}" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".85"/>` +
           `<path d="${d}" fill="none" stroke="${COLORS.arrow}" stroke-width="4" stroke-linecap="round"${dash}/>` +
           head(pts[n - 2], end, 13, COLORS.arrow) + label + "</g>";
  }

  /**
   * The SVG of `move` made with finger `code` ("" if there is no such pose).
   * opts.animate (default true): the finger pushes and comes back, every `opts.dur` s.
   * opts.label: the accessible name of the picture.
   */
  function svg(move, code, opts = {}) {
    const p = pose(move, code);
    if (!p) return "";
    const animate = opts.animate !== false, dur = opts.dur || 1.4;
    const working = new Map(p.tips.map((t) => [t.finger, t]));
    const reach = 16;

    const behind = [], front = [], xray = [];
    const id = "hfskin" + uid++;
    const repeat = `dur="${dur}s" repeatCount="${opts.once ? 1 : "indefinite"}"`;
    const morph = (from, to) => (animate ? `<animate attributeName="d" values="${from};${to};${to};${from}" keyTimes="0;0.35;0.55;1" ${repeat}/>` : "");
    const HALO = `fill="none" stroke="${COLORS.work}" stroke-width="8" stroke-linejoin="round" opacity=".95"`;
    const EDGE = `fill="none" stroke="${COLORS.skinEdge}" stroke-width="3" stroke-linejoin="round"`;
    for (const hand of ["L", "R"]) {
      const wristHere = !!(p.wrist && code[0] === hand);
      const flip = hand === "L" ? ` transform="matrix(-1 0 0 1 ${W} 0)"` : "";
      // Layers, back to front: orange halo of the working part, outlines, finger fills,
      // the palm (hiding the roots of the fingers), nails. Outlines drawn first and fills
      // over them make palm and fingers one silhouette.
      const L = { behind: { halo: [], edge: [], fill: [] }, front: { halo: [], edge: [], fill: [], nails: [] } };
      L.front.edge.push(`<path d="${PALM}"${flip} ${EDGE}/>`);
      if (wristHere) L.front.halo.push(`<path d="${PALM}"${flip} ${HALO}/>`);
      for (const f of ["T", "I", "M", "R", "P"]) {
        const tip = working.get(hand + f);
        const at = tip ? tip.at : mirror3(HOME[f], hand);
        const k = mirror(KNUCKLE[f], hand), dir = mirrorDir(DIR[f], hand), t = project(at);
        const shape = fingerShape(k, dir, t, WIDTH[f]);
        const hidden = tip ? tip.hidden : isHidden(at);
        let anim = "", slide = "";
        if (tip && animate) {
          const moved = fingerShape(k, dir, [t[0] + tip.push[0] * reach, t[1] + tip.push[1] * reach], WIDTH[f]);
          anim = morph(shape.d, moved.d);
          const m = `${f1(tip.push[0] * reach)} ${f1(tip.push[1] * reach)}`;
          slide = `<animateTransform attributeName="transform" type="translate" additive="sum" values="0 0;${m};${m};0 0" ` +
                  `keyTimes="0;0.35;0.55;1" ${repeat}/>`;
        }
        const layer = hidden ? L.behind : L.front;
        if (tip || wristHere) layer.halo.push(`<path class="hf-active" d="${shape.d}" ${HALO}>${anim}</path>`);
        layer.edge.push(`<path d="${shape.d}" ${EDGE}>${anim}</path>`);
        layer.fill.push(`<path d="${shape.d}" fill="${COLORS.skin}">${anim}</path>`);
        if (!hidden) L.front.nails.push(`<g>${nail(t, shape.tan, WIDTH[f][1])}${slide}</g>`);
        if (tip && hidden) {
          xray.push(`<g class="hf-active hf-xray"><path d="${shape.d}" fill="${COLORS.work}" fill-opacity=".3" stroke="${COLORS.workEdge}" ` +
                    `stroke-width="2.5" stroke-dasharray="7 4" stroke-linejoin="round">${anim}</path></g>`);
          const n = faceNormal(tip.at), side = [-tip.push[1], tip.push[0]], lift = side[1] > 0 ? -1 : 1;
          const lx = t[0] + side[0] * 18 * lift, ly = t[1] + side[1] * 18 * lift;
          xray.push(`<text class="hf-where" x="${f1(lx)}" y="${f1(ly + 4)}" text-anchor="middle" font-size="13" font-weight="700" ` +
                    `fill="${COLORS.workEdge}" stroke="#fff" stroke-width="4" paint-order="stroke">${n[1] === -1 ? "mặt dưới" : "mặt sau"}</text>`);
        }
        if (tip) {
          const a = [t[0] + tip.push[0] * 22, t[1] + tip.push[1] * 22], b = [t[0] + tip.push[0] * 50, t[1] + tip.push[1] * 50];
          xray.push(`<g class="hf-push"><path d="M ${pt(a)} L ${pt(b)}" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".9"/>` +
                    `<path d="M ${pt(a)} L ${pt(b)}" stroke="${COLORS.workEdge}" stroke-width="3.5" stroke-linecap="round"/>` +
                    head(a, b, 10, COLORS.workEdge) + "</g>");
        }
      }
      const palm = `<path d="${PALM}"${flip} fill="url(#${id})"/>` +
                   `<path d="${CREASE}"${flip} fill="none" stroke="${COLORS.skinEdge}" stroke-width="1.5" stroke-linecap="round" opacity=".45"/>`;
      let wrap = (x) => x;
      if (wristHere) {
        const d = p.wrist.push, m = `${f1(d[0] * 18)} ${f1(d[1] * 18)}`;
        const lift = animate ? `<animateTransform attributeName="transform" type="translate" values="0 0;${m};${m};0 0" ` +
          `keyTimes="0;0.35;0.55;1" ${repeat}/>` : "";
        wrap = (x) => `<g class="hf-active hf-wrist">${x}${lift}</g>`;
      }
      const B = L.behind, Fr = L.front;
      behind.push(wrap(B.halo.join("") + B.edge.join("") + B.fill.join("")));
      front.push(wrap(Fr.halo.join("") + Fr.edge.join("") + Fr.fill.join("") + palm + Fr.nails.join("")));
    }
    const defs = `<defs><linearGradient id="${id}" x1="0" x2="1" y1="0" y2="0">` +
                 `<stop offset="0" stop-color="${COLORS.skin}"/><stop offset=".55" stop-color="${COLORS.skin}"/>` +
                 `<stop offset="1" stop-color="${COLORS.skinDark}"/></linearGradient></defs>`;

    const label = opts.label ? ` aria-label="${String(opts.label).replace(/[<&"]/g, "")}"` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" class="hand-figure" viewBox="0 ${CROP} ${W} ${H - CROP}" role="img"${label}>` + defs +
      behind.join("") + cubeSvg(p.turn, p.tips.some((t) => t.hidden)) + front.join("") + layerArrow(p.turn, move.endsWith("2")) + xray.join("") + "</svg>";
  }

  return { POSES, project, omega, pose, svg };
})();

if (typeof module !== "undefined") module.exports = HandFigure;
