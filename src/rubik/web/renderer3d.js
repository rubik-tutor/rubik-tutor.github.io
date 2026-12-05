/*
 * renderer3d.js — draws a CubeModel (cube_model.js) in 3D with CSS transforms.
 *
 * Shared by the exported lesson page (viewer.html) and the web app. No libraries:
 *   - each cubie is a div with six face divs; stickers are coloured children
 *   - a cubie's pose is a 4x4 matrix built from its integer position/orientation
 *   - a move animates the layer with Rodrigues' rotation, then bakes the quarter turn
 *   - optional magnets: each quarter holds, snaps past its slot and settles
 *
 * Our frame has y pointing up, CSS has y pointing down, so every matrix M is
 * conjugated by F = diag(1, -1, 1) before it becomes a CSS matrix3d().
 *
 * The pure maths (rotationMatrix, cssMatrix) is exported for Node tests.
 */
"use strict";

const RENDER_SIZE = 60; // cubie pitch in CSS pixels (before scaling)

const FACE_CSS = {  // local sticker normal -> transform of a face div
  "1,0,0": "rotateY(90deg)", "-1,0,0": "rotateY(-90deg)",
  "0,1,0": "rotateX(90deg)", "0,-1,0": "rotateX(-90deg)",
  "0,0,1": "", "0,0,-1": "rotateY(180deg)",
};

/** Rotation by `angle` radians about the unit vector `axis` (Rodrigues' formula). */
function rotationMatrix(axis, angle) {
  const [x, y, z] = axis, c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [
    [c + x * x * t, x * y * t - z * s, x * z * t + y * s],
    [y * x * t + z * s, c + y * y * t, y * z * t - x * s],
    [z * x * t - y * s, z * y * t + x * s, c + z * z * t],
  ];
}

const matMul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const matVec = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

/** CSS matrix3d() for a pose (rotation R, translation t in our y-up frame). */
function cssMatrix(R, t) {
  const f = [1, -1, 1], m = (i, j) => R[i][j] * f[i] * f[j];
  return `matrix3d(${m(0, 0)},${m(1, 0)},${m(2, 0)},0,${m(0, 1)},${m(1, 1)},${m(2, 1)},0,` +
         `${m(0, 2)},${m(1, 2)},${m(2, 2)},0,${t[0]},${-t[1]},${t[2]},1)`;
}

/** Ease-in-out curve for animations (0..1 -> 0..1). */
const ease = (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);

/*
 * Magnets. A magnetic speedcube has a small magnet pair at every quarter-turn slot.
 * Turning one layer therefore feels like this:
 *   1. hold:  the magnets keep the layer in its slot; it starts slowly
 *   2. snap:  past the capture point the next magnet pulls it in, faster than the
 *             finger pushed, so it overshoots the slot a few degrees...
 *   3. settle: ...and a damped spring brings it back: the "click" you feel and hear.
 * `strength` (0..1) sets how long the hold lasts and how hard the snap is.
 * 0 means no magnets: the plain ease, exactly as before.
 */
const captureAt = (s) => 0.45 + 0.15 * s;   // fraction of the quarter where the magnet grabs

/** Progress of one quarter turn (0..1 -> 0..1, may overshoot 1 for a moment). */
function magnetEase(p, strength) {
  if (!(strength > 0)) return ease(p);
  const s = Math.min(1, strength), c = captureAt(s);
  if (p < c) return 0.5 * Math.pow(p / c, 2 + 2 * s);               // 1. held back
  const u = (p - c) / (1 - c);                                       // 2-3. snap and settle:
  const k = 9 - 5 * s, w = 2.5 * Math.PI;                            // damping, spring frequency
  return 1 - 0.5 * (1 - u) * Math.exp(-k * u) * Math.cos(w * u);     // (1 - u) lands exactly on 1
}

/** Angle travelled, in quarter turns, at time p of a `quarters`-quarter move. */
function turnProgress(p, quarters, strength) {
  if (!(strength > 0)) return quarters * ease(p);
  // Each quarter is its own hold-snap-settle: a half turn clicks on the middle magnet.
  const t = Math.min(p, 1) * quarters, k = Math.min(Math.floor(t), quarters - 1);
  return k + magnetEase(t - k, strength);
}

/** Times (0..1) at which a magnet grabs the layer: when to play the click. */
function snapTimes(quarters, strength) {
  if (!(strength > 0)) return [];
  return Array.from({ length: quarters }, (_, k) => (k + captureAt(Math.min(1, strength))) / quarters);
}

/**
 * The sound of a turn ("xoạch") is plastic sliding on plastic, so its loudness follows
 * the layer's angular speed: n samples of |d angle / dt| over the move, scaled to max 1.
 * With magnets the speed is low while held and spikes at the snap, so the sound is a
 * short, sharp "xoạch" instead of an even "whoosh"; a half turn gives two of them.
 */
function turnSpeedEnvelope(quarters, strength, n) {
  const xs = Array.from({ length: n + 1 }, (_, i) => turnProgress(i / n, quarters, strength));
  const v = xs.slice(1).map((x, i) => Math.abs(x - xs[i]));
  const top = Math.max(...v) || 1;
  return v.map((s) => s / top);
}

/**
 * Duration of a move in ms. `queued` = moves still waiting behind it: a finger-trick
 * burst (R U R' U' tapped quickly) turns faster and faster, as real hands do, but
 * never faster than about a third of the normal time, so every move stays visible.
 */
function turnDuration(speed, quarters, queued = 0) {
  const base = (quarters === 2 ? 1.5 : 1) * (900 - speed * 80);
  return base * Math.max(0.35, 1 / (1 + 0.45 * queued));
}

class CubeRenderer {
  /**
   * @param {HTMLElement} scene  container; receives the 3D world and pointer events
   * @param {Object} data        {geometry, moves, colors} from Python (rubik.visual.model_data)
   */
  constructor(scene, data) {
    this.scene = scene;
    this.data = data;
    this.world = document.createElement("div");
    this.world.className = "cube-world";
    scene.appendChild(this.world);
    this.camera = { rx: -28, ry: -38 };
    this.elements = new Map();
    this.speed = 5;           // 1 (slow) .. 10 (fast)
    this.magnet = 0;          // magnet strength 0..1 (0: no magnets)
    this.onSnap = null;       // called when a magnet grabs the layer (vibration, clack)
    this.onTurn = null;       // called as a move starts: {duration, quarters, strength} (sound)
    this.colors = data.colors; // face letter -> CSS colour (a skin may replace it)
    this._enableOrbit();
    new ResizeObserver(() => this.draw()).observe(scene);
  }

  /** Show a 54-letter facelet string (rebuilds the model; no animation). */
  setState(facelets) {
    this.model = new CubeModel(this.data.geometry, this.data.moves, facelets);
    this.world.innerHTML = "";
    this.elements.clear();
    for (const cubie of this.model.cubies) {
      if (cubie.home.every((v) => v === 0)) continue; // the hidden core
      const el = document.createElement("div");
      el.className = "cubie";
      for (const [normal, css] of Object.entries(FACE_CSS)) {
        const face = document.createElement("div");
        face.className = "face";
        // --depth (set by the app's skin) keeps each piece a closed box: depth = face / 2.
        face.style.transform = `${css} translateZ(var(--depth, ${RENDER_SIZE / 2 - 1}px))`;
        const sticker = cubie.stickers.find((s) => s.normal.join(",") === normal);
        if (sticker) {
          const st = document.createElement("div");
          st.className = "sticker";
          st.dataset.face = sticker.color;
          // backgroundColor, not background: a skin's CSS may layer a gloss on top.
          st.style.backgroundColor = this.colors[sticker.color];
          face.appendChild(st);
        }
        el.appendChild(face);
      }
      this.world.appendChild(el);
      this.elements.set(cubie, el);
    }
    this.draw();
  }

  facelets() { return this.model.facelets(); }

  /** Repaint every sticker with a new colour map (a skin); the state is unchanged. */
  setColors(colors) {
    this.colors = colors;
    for (const st of this.world.querySelectorAll(".sticker")) st.style.backgroundColor = colors[st.dataset.face];
  }

  /** Re-draw every cubie; cubies in `animated` get the extra rotation `anim`. */
  draw(animated, anim) {
    const w = this.scene.clientWidth || 320, h = this.scene.clientHeight || 320;
    const scale = Math.min(1, Math.min(w, h) / 330);
    this.world.style.transform = `scale(${scale}) rotateX(${this.camera.rx}deg) rotateY(${this.camera.ry}deg)`;
    for (const [cubie, el] of this.elements) {
      let R = cubie.orient, t = cubie.pos.map((v) => v * RENDER_SIZE);
      if (animated && animated.has(cubie)) { R = matMul(anim, R); t = matVec(anim, t); }
      el.style.transform = cssMatrix(R, t);
    }
  }

  /** Apply a move instantly. */
  apply(token) { this.model.apply(token); this.draw(); }

  /** Animate a move (`queued` moves wait behind it); resolves once it is baked in. */
  animate(token, queued = 0) {
    return new Promise((resolve) => {
      const { base, quarters } = parseToken(token);
      const axis = this.data.moves[base].axis;
      const turns = quarters === 3 ? -1 : quarters;       // R' = -1 quarter
      const n = Math.abs(turns), sign = Math.sign(turns);
      const layer = new Set(this.model.layer(base));
      const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const duration = reduce ? 0 : turnDuration(this.speed, n, queued);
      const snaps = snapTimes(n, this.magnet);
      let clicked = 0;
      if (duration && this.onTurn) this.onTurn({ duration, quarters: n, strength: this.magnet });
      const start = performance.now();
      const frame = (now) => {
        const p = duration ? Math.min(1, (now - start) / duration) : 1;
        while (clicked < snaps.length && p >= snaps[clicked]) { clicked++; if (this.onSnap) this.onSnap(this.magnet); }
        // Clockwise seen from the face = negative angle about the outward axis.
        this.draw(layer, rotationMatrix(axis, -sign * turnProgress(p, n, this.magnet) * Math.PI / 2));
        if (p < 1) return requestAnimationFrame(frame);
        this.model.apply(token);
        this.draw();
        resolve();
      };
      requestAnimationFrame(frame);
    });
  }

  /** Drag (mouse or finger) to orbit the camera. */
  _enableOrbit() {
    let drag = null;
    this.scene.addEventListener("pointerdown", (e) => {
      drag = { x: e.clientX, y: e.clientY, ...this.camera };
      this.scene.setPointerCapture(e.pointerId);
    });
    this.scene.addEventListener("pointermove", (e) => {
      if (!drag) return;
      this.camera = {
        ry: drag.ry + (e.clientX - drag.x) * 0.4,
        rx: Math.max(-89, Math.min(89, drag.rx - (e.clientY - drag.y) * 0.4)),
      };
      this.draw();
    });
    const stop = () => { drag = null; };
    this.scene.addEventListener("pointerup", stop);
    this.scene.addEventListener("pointercancel", stop);
  }
}

if (typeof module !== "undefined") {
  module.exports = { rotationMatrix, cssMatrix, ease, magnetEase, turnProgress, snapTimes,
                     turnSpeedEnvelope, turnDuration };
}
