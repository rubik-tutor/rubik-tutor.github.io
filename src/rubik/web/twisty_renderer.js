/*
 * twisty_renderer.js — draws a twisty.js puzzle (any polyhedral pieces) with CSS 3D.
 *
 * It extends CubeRenderer (renderer3d.js) and keeps everything that is not about
 * shape: the camera and its orbit, per-face light and gloss, magnets, the timing of a
 * turn, the sound hooks and the skins' CSS (.face, .sticker, finishes, borders).
 * What changes is the geometry: a cubie of the 3x3 is a box of six squares, a piece
 * here is any convex polyhedron, so every face is a div laid in its own plane:
 *
 *   - frame: an orthonormal basis (e1, e2) of the face's plane and the outward normal n.
 *     A div's local x, y, z become e1, e2, n (in CSS coordinates, y flipped: see
 *     cssMatrix), so the div's front side faces outwards and backface-visibility hides
 *     the faces turned away from the camera;
 *   - shape: the polygon, in px of that frame, cut out with clip-path. The sticker is
 *     the same polygon pulled in by the skin's inset, with rounded corners (a path).
 *
 * The browser sorts the planes in depth itself (preserve-3d), as for the 3x3, but it
 * sorts each div by its whole rectangle, not by the polygon clip-path cuts out of it.
 * A long triangle of inner plastic then "pokes through" a sticker in front of it. So
 * inner faces are drawn only when they can be seen: those a shape mod leaves uncovered
 * at rest (Puzzle.exposedInner) and, during a turn, those on the plane it opens.
 * The pure maths (faceFrame, insetPolygon, roundedPath) is exported for Node tests.
 */
"use strict";

const TWISTY_PX = 60;   // px per unit: a 3x3 piece is one unit, as in renderer3d.js

/**
 * Lay a planar polygon (3D points, outward normal n) into a div. Returns the div's size,
 * the polygon in its px coordinates and the CSS matrix3d placing it in the piece.
 * (e1, e2) are chosen so that e1 × e2 = -n: with CSS's flipped y, the div's own +z (its
 * front) then points along n.
 */
function faceFrame(verts, n, px = TWISTY_PX) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a) => { const k = Math.hypot(...a); return a.map((x) => x / k); };
  const e1 = unit(sub(verts[1], verts[0]));
  const e2 = [e1[1] * n[2] - e1[2] * n[1], e1[2] * n[0] - e1[0] * n[2], e1[0] * n[1] - e1[1] * n[0]];
  const uv = verts.map((p) => [d(sub(p, verts[0]), e1) * px, d(sub(p, verts[0]), e2) * px]);
  const u0 = Math.min(...uv.map((p) => p[0])), v0 = Math.min(...uv.map((p) => p[1]));
  const points = uv.map(([u, v]) => [u - u0, v - v0]);
  const origin = verts[0].map((x, i) => (x + (u0 * e1[i] + v0 * e2[i]) / px) * px);
  const f = (v) => [v[0], -v[1], v[2]];                       // our y-up frame -> CSS y-down
  const [a, b, c, t] = [f(e1), f(e2), f(n), f(origin)];
  const css = `matrix3d(${a.join(",")},0,${b.join(",")},0,${c.join(",")},0,${t.join(",")},1)`;
  return {
    width: Math.max(...points.map((p) => p[0])), height: Math.max(...points.map((p) => p[1])),
    points, css,
  };
}

/** Signed area of a 2D polygon (positive: counter-clockwise in y-up axes). */
const polygonArea = (pts) => pts.reduce((s, p, i) => {
  const q = pts[(i + 1) % pts.length];
  return s + (p[0] * q[1] - q[0] * p[1]) / 2;
}, 0);

/**
 * Move every edge of a convex polygon `d` px inwards (the sticker inside the piece's
 * face). Consecutive offset edges meet at the new corners. A polygon too small for
 * that is shrunk towards its centre instead.
 */
function insetPolygon(pts, d) {
  if (!(d > 0)) return pts.map((p) => [...p]);
  const sign = polygonArea(pts) > 0 ? 1 : -1;
  const lines = pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const nx = -sign * (q[1] - p[1]) / len, ny = sign * (q[0] - p[0]) / len;   // inward normal
    return { p: [p[0] + nx * d, p[1] + ny * d], dir: [(q[0] - p[0]) / len, (q[1] - p[1]) / len] };
  });
  const out = lines.map((a, i) => {
    const b = lines[(i + lines.length - 1) % lines.length];
    const den = b.dir[0] * a.dir[1] - b.dir[1] * a.dir[0];
    if (Math.abs(den) < 1e-9) return a.p;
    const t = ((a.p[0] - b.p[0]) * a.dir[1] - (a.p[1] - b.p[1]) * a.dir[0]) / den;
    return [b.p[0] + b.dir[0] * t, b.p[1] + b.dir[1] * t];
  });
  // Too much inset turns edges around (a square inset past its middle comes out rotated
  // by 180°, with the same area sign): then fall back to a plain shrink.
  const reversed = lines.some((a, i) => {
    const p = out[i], q = out[(i + 1) % out.length];
    return (q[0] - p[0]) * a.dir[0] + (q[1] - p[1]) * a.dir[1] <= 0;
  });
  if (reversed || Math.abs(polygonArea(out)) < 0.05 * Math.abs(polygonArea(pts))) {
    const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]);
    return pts.map((p) => [c[0] + (p[0] - c[0]) * 0.6, c[1] + (p[1] - c[1]) * 0.6]);
  }
  return out;
}

/** An SVG path of the polygon with corners rounded by radius r (a quadratic curve each). */
function roundedPath(pts, r) {
  const n = pts.length, f = (x) => x.toFixed(2);
  const along = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  let path = "";
  for (let i = 0; i < n; i++) {
    const prev = pts[(i + n - 1) % n], p = pts[i], next = pts[(i + 1) % n];
    const k1 = Math.min(0.5, r / (Math.hypot(p[0] - prev[0], p[1] - prev[1]) || 1));
    const k2 = Math.min(0.5, r / (Math.hypot(next[0] - p[0], next[1] - p[1]) || 1));
    const a = along(p, prev, k1), b = along(p, next, k2);
    path += `${i ? "L" : "M"}${f(a[0])} ${f(a[1])}Q${f(p[0])} ${f(p[1])} ${f(b[0])} ${f(b[1])}`;
  }
  return path + "Z";
}

const polygonCSS = (pts) => "polygon(" + pts.map(([u, v]) => `${u.toFixed(2)}px ${v.toFixed(2)}px`).join(",") + ")";

if (typeof CubeRenderer !== "undefined") {
  // eslint-disable-next-line no-var
  var TwistyRenderer = class extends CubeRenderer {
    /** @param {HTMLElement} scene  shared with the 3x3's renderer; only one is active. */
    constructor(scene, colors) {
      super(scene, { colors });
      this.world.classList.add("twisty");
      this.look = { inset: 4, radius: 4, gap: 1 };    // px; the app sets them from the skin
      this.model = null;
    }

    /** Show a twisty.js Puzzle (its current state). */
    setPuzzle(puzzle) { this.model = puzzle; this._build(); }

    /** Sticker inset, corner radius and the seam between pieces, in px (from the skin). */
    setLook(look) {
      const changed = ["inset", "radius", "gap"].some((k) => look[k] !== this.look[k]);
      this.look = { ...look };
      if (changed && this.model) this._build();
    }

    _build() {
      this.world.innerHTML = "";
      this.elements.clear();
      const { inset, radius, gap } = this.look;
      this.model.pieces.forEach((piece, index) => {
        const el = document.createElement("div");
        el.className = "cubie";
        el.faces = [];
        // A small seam: pull the piece's faces towards its middle by gap / 2 px.
        const corners = piece.corners || (piece.corners = Twisty.vertices(piece.faces));
        const mid = Twisty.mean(corners);
        const reach = Math.min(...piece.faces.map((f) => Twisty.dot(f.verts[0].map((x, i) => x - mid[i]), f.normal)));
        const k = Math.max(0.8, 1 - (gap / 2) / (TWISTY_PX * Math.max(reach, 0.05)));
        for (const f of piece.faces) {
          const verts = f.verts.map((p) => p.map((x, i) => mid[i] + (x - mid[i]) * k));
          const frame = faceFrame(verts, f.normal);
          const face = document.createElement("div");
          face.className = "face" + (f.color === null ? " inner" : "");
          Object.assign(face.style, {
            width: frame.width + "px", height: frame.height + "px", left: "0", top: "0",
            transformOrigin: "0 0", transform: frame.css, borderRadius: "0", clipPath: polygonCSS(frame.points),
          });
          if (f.color !== null) {
            // Small faces (Megaminx) get a proportionally smaller frame around the tile.
            const size = Math.sqrt(Math.abs(polygonArea(frame.points)));
            const scale = Math.min(1, size / 59);
            const st = document.createElement("div");
            st.className = "sticker";
            st.dataset.face = f.color;
            st.style.backgroundColor = this.colors[f.color];
            Object.assign(st.style, { inset: "0", borderRadius: "0",
                                      clipPath: `path("${roundedPath(insetPolygon(frame.points, inset * scale), radius * scale)}")` });
            face.appendChild(st);
          }
          el.faces.push({ face, normal: f.normal, source: f, key: index + ":" + piece.faces.indexOf(f), light: -1, gloss: -1 });
          el.appendChild(face);
        }
        el.index = index;
        this.world.appendChild(el);
        this.elements.set(index, el);
      });
      this.refresh();
    }

    /** Show the inner faces that can be seen now (plus `extra`, the cut of a turn), and draw. */
    refresh(extra = new Set()) {
      const exposed = this.model.exposedInner();
      for (const el of this.elements.values()) {
        for (const f of el.faces) {
          if (f.source.color === null) f.face.style.display = exposed.has(f.key) || extra.has(f.face) ? "" : "none";
        }
      }
      this.draw();
    }

    facelets() { return null; }

    draw(animated, anim) {
      if (!this.model) return;
      const w = this.scene.clientWidth || 320, h = this.scene.clientHeight || 320;
      const scale = Math.min(1, Math.min(w, h) / 330);
      this.world.style.transform = `scale(${scale}) rotateX(${this.camera.rx}deg) rotateY(${this.camera.ry}deg)`;
      for (const [i, el] of this.elements) {
        let R = this.model.rot[i];
        if (animated && animated.has(i)) R = Twisty.matMul(anim, R);
        el.style.transform = cssMatrix(R, [0, 0, 0]);
        for (const f of el.faces) {
          const { light, gloss } = faceLight(viewNormal(R, f.normal, this.camera));
          if (Math.abs(light - f.light) > 0.004) { f.light = light; f.face.style.setProperty("--light", light.toFixed(3)); }
          if (Math.abs(gloss - f.gloss) > 0.004) { f.gloss = gloss; f.face.style.setProperty("--gloss", gloss.toFixed(3)); }
        }
      }
    }

    apply(token) { this.model.apply(token); this.refresh(); }

    /**
     * Animate a move; resolves to false (and does nothing) when the puzzle refuses it
     * (a Square-1 slice across a piece). Each step of the move is one magnet click:
     * a Square-1 U3 clicks three times, a Megaminx R++ once.
     */
    animate(token, queued = 0) {
      const model = this.model;
      if (!model.canApply(token)) return Promise.resolve(false);
      const { move, amount } = model.parse(token);
      const clicks = Math.abs(amount), angle = Math.abs(amount) * move.step;
      const layer = new Set(model.layer(move));
      const cut = [];
      for (const [i, el] of this.elements) {
        for (const f of el.faces) {
          if (f.source.color !== null) continue;
          const n = Twisty.matVec(model.rot[i], f.normal);
          if (Math.abs(Math.abs(Twisty.dot(n, move.axis)) - 1) > 1e-6) continue;
          const at = Twisty.dot(Twisty.matVec(model.rot[i], f.source.verts[0]), move.axis);
          if ([move.min, move.max].some((c) => Math.abs(at - c) < 1e-6)) { f.face.classList.add("cut"); cut.push(f.face); }
        }
      }
      this.refresh(new Set(cut));
      const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      // A half turn of a cube (or more than a third of any turn) takes 1.5x as long.
      const duration = reduce ? 0 : turnDuration(this.speed, angle > 2.1 ? 2 : 1, queued);
      const snaps = snapTimes(clicks, this.magnet);
      let clicked = 0;
      if (duration && this.onTurn) this.onTurn({ duration, quarters: clicks, strength: this.magnet });
      return new Promise((resolve) => {
        const start = performance.now();
        const frame = (now) => {
          const p = duration ? Math.min(1, (now - start) / duration) : 1;
          while (clicked < snaps.length && p >= snaps[clicked]) { clicked++; if (this.onSnap) this.onSnap(this.magnet); }
          const travelled = turnProgress(p, clicks, this.magnet) / clicks;     // 0..1 of the whole move
          this.draw(layer, model.turnMatrix(move, amount * travelled));
          if (p < 1) return requestAnimationFrame(frame);
          model.apply(token);
          for (const face of cut) face.classList.remove("cut");
          this.refresh();
          resolve(true);
        };
        requestAnimationFrame(frame);
      });
    }
  };
}

if (typeof module !== "undefined") module.exports = { faceFrame, insetPolygon, roundedPath, polygonArea };
