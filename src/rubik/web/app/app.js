/*
 * app.js — the web app's DOM layer.
 *
 * Responsibilities (and nothing more):
 *   - wire buttons, keys and tabs to the 3D renderer and to the engine
 *   - keep a queue of animated moves so fast taps never overlap
 *   - show engine results; every string goes through textContent
 *
 * The thinking happens elsewhere: CubeModel (cube_model.js), CubeRenderer
 * (renderer3d.js), pure helpers (app_logic.js) and the solver engine
 * (engine/*.js, a JavaScript port of the Python package) running in a Web Worker,
 * so the page needs no server and works on GitHub Pages.
 */
"use strict";
{
  const $ = (id) => document.getElementById(id);
  const COLOR_NAMES = { U: "Trắng", D: "Vàng", F: "Xanh lá", B: "Xanh dương", R: "Đỏ", L: "Cam" };
  const FACES = ["U", "R", "F", "D", "L", "B"];

  let DATA = null;          // geometry, moves, colors, solved (from the engine's "model")
  let COLORS = null;        // face letter -> colour of the current skin (3D cube and pictures)
  let view = null;          // CubeRenderer
  const history = new MoveHistory();
  let queue = Promise.resolve();
  let queued = 0;           // moves waiting in the queue (a finger-trick burst)
  let playback = null;      // {start, flat, cursor, stale, playing}

  // -- small helpers -------------------------------------------------------------
  // The engine lives in a Web Worker: searching for seconds never freezes the page.
  // call(name, payload) mirrors the Python API (rubik/api.py) and returns a Promise.
  const engine = new Worker("static/engine/worker.js", { type: "module" });
  const pending = new Map();
  let lastId = 0;
  engine.onmessage = ({ data }) => {
    const p = pending.get(data.id);
    pending.delete(data.id);
    if (data.error !== undefined) p.reject(new Error(data.error));
    else p.resolve(data.result);
  };
  engine.onerror = (event) => {
    for (const p of pending.values()) p.reject(new Error("Bộ giải không chạy được: " + (event.message || "lỗi")));
    pending.clear();
  };
  function call(name, payload = {}) {
    return new Promise((resolve, reject) => {
      const id = ++lastId;
      pending.set(id, { resolve, reject });
      engine.postMessage({ id, name, payload });
    });
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function moveChips(moves, idPrefix) {
    const box = el("div", "moves");
    moves.forEach((m, i) => { const c = el("span", "move", m); if (idPrefix) c.id = idPrefix + i; box.appendChild(c); });
    if (!moves.length) box.appendChild(el("span", "move", "(bỏ qua)"));
    return box;
  }
  function notice(box, text, kind) { box.replaceChildren(el("div", "notice " + (kind || ""), text)); }
  async function busy(button, label, fn) {
    const old = button.textContent;
    button.disabled = true; button.textContent = label;
    try { await fn(); } finally { button.disabled = false; button.textContent = old; }
  }
  const crossFace = () => faceOfColor(view.facelets(), $("crossColor").value) || "D";

  // -- moving the cube -------------------------------------------------------------
  /** Queue an animated move. `source` is "user", "undo" or "playback". */
  function perform(token, source = "user") {
    queued++;
    queue = queue.then(async () => {
      queued--;
      await view.animate(token, queued);
      if (source === "user") history.push(token);
      if (source !== "playback" && playback) playback.stale = true;
      cubeChanged();
    });
    return queue;
  }
  function setState(facelets) {
    queue = queue.then(() => { view.setState(facelets); history.clear(); cubeChanged(); });
    return queue;
  }

  let stateTimer = null;
  function cubeChanged() {
    const hist = $("history");
    hist.replaceChildren(...(history.moves.length ? history.moves.map((m) => el("span", "move", m))
                                                   : [el("span", "empty", "Chưa có nước nào — hãy xoay thử!")]));
    hist.scrollLeft = hist.scrollWidth;
    renderPlayback();
    clearTimeout(stateTimer);
    const p = playback;
    // A playback label is precomputed: show it now. A diagnosis waits for a pause.
    if (p && !p.stale && p.labels && stepAtCursor(p.steps, p.cursor) !== null) refreshStage();
    else stateTimer = setTimeout(refreshStage, 300);
  }
  /*
   * The stage chip diagnoses the cube from scratch (rubik.tutor.cfop_stage), which is
   * only meaningful between algorithms: halfway through F R U R' U' F' a cross edge is
   * lifted, so the cube "is" at the Cross stage until the final F'. Hence:
   *   - during playback of a solution, show the stage diagnosed at the start of the
   *     step being played (precomputed in playbackLabels);
   *   - otherwise diagnose only when no queued move is still coming;
   *   - drop answers that arrive after a newer label was asked for.
   */
  let stageSeq = 0;
  function showStage(s) {
    const chip = $("stageChip");
    chip.className = "chip" + (s.valid && s.solved ? " good" : "");
    chip.textContent = !s.valid ? "Khối không hợp lệ" : s.solved ? "Đã giải xong" : `Giai đoạn: ${s.stage}`;
  }
  async function refreshStage() {
    const seq = ++stageSeq;
    const p = playback;
    if (p && !p.stale && p.labels) {
      const i = stepAtCursor(p.steps, p.cursor);
      if (i !== null) return showStage(p.labels[i]);
    }
    if (queued > 0) return;                 // more moves coming: diagnose after the last
    try {
      const s = await call("state", { facelets: view.facelets(), cross: crossFace() });
      if (seq === stageSeq) showStage(s);
    } catch (e) {
      if (seq === stageSeq) { $("stageChip").className = "chip bad"; $("stageChip").textContent = "Lỗi bộ giải"; }
    }
  }
  /** The stage at the start of every step of a solution: clean states, between algorithms. */
  async function playbackLabels(p) {
    const model = new CubeModel(DATA.geometry, DATA.moves, p.start);
    const labels = [];
    for (const step of p.steps) {
      const facelets = model.facelets();
      labels.push(await call("state", { facelets, cross: faceOfColor(facelets, $("crossColor").value) || "D" }));
      step.moves.forEach((m) => model.apply(m));
    }
    p.labels = labels;
    if (playback === p) refreshStage();
  }

  // -- move pad & keyboard ------------------------------------------------------------
  function buildPads() {
    const pad = $("pad");
    for (const suffix of ["", "'", "2"]) for (const f of FACES) addMoveButton(pad, f + suffix);
    const pad2 = $("pad2");
    for (const base of ["M", "E", "S", "x", "y", "z", "r", "u", "f", "l", "d", "b"]) {
      for (const suffix of ["", "'"]) addMoveButton(pad2, base + suffix);
    }
  }
  function addMoveButton(pad, token) {
    const b = el("button", token.endsWith("'") ? "prime" : "", token);
    b.setAttribute("aria-label", "Xoay " + token);
    b.onclick = () => perform(token);
    pad.appendChild(b);
  }
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, textarea")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const letter = (e.code || "").replace("Key", "");
    const map = { U: "U", R: "R", F: "F", D: "D", L: "L", B: "B", M: "M", E: "E", S: "S", X: "x", Y: "y", Z: "z" };
    if (map[letter]) { e.preventDefault(); perform(map[letter] + (e.shiftKey ? "'" : "")); }
  });
  function undo() { const t = history.undo(); if (t) perform(t, "undo"); }
  function redo() { const t = history.redo(); if (t) perform(t, "undo"); }

  // -- tab: solve -----------------------------------------------------------------------
  async function solve() {
    const out = $("solveOut");
    const [method, ll] = $("method").value.split(":");
    await busy($("solve"), "Đang giải…", async () => {
      await queue;
      try {
        const data = await call("solve", { facelets: view.facelets(), method, ll, cross: crossFace() });
        showSolution(data);
      } catch (e) { notice(out, e.message, "bad"); }
    });
  }
  function showSolution(data) {
    const out = $("solveOut");
    const flat = [];
    data.steps.forEach((s, i) => s.moves.forEach((m) => flat.push({ move: m, step: i })));
    playback = { start: data.start, flat, cursor: 0, stale: false, playing: false, steps: data.steps, labels: null };
    playbackLabels(playback).catch(() => {});
    history.clear();
    const summary = el("div", "summary");
    summary.append(el("span", "big", String(data.count)), el("span", "", "nước"),
                   el("span", "muted", `tìm trong ${data.seconds} giây`));
    const max = Math.max(1, ...Object.values(data.by_stage));
    const bars = el("div", "bars");
    for (const [stage, n] of Object.entries(data.by_stage)) {
      const row = el("div", "bar"), track = el("div", "track"), fill = el("div", "fill");
      fill.style.width = (100 * n / max) + "%";
      track.appendChild(fill);
      row.append(el("span", "", stage), track, el("span", "n", String(n)));
      bars.appendChild(row);
    }
    const player = el("div", "player");
    const mk = (text, title, fn) => { const b = el("button", "", text); b.title = title; b.onclick = fn; player.appendChild(b); return b; };
    mk("⏮", "Về đầu", () => jumpTo(0));
    mk("◀", "Lùi một nước", stepBack);
    const play = mk("▶ Chạy", "Chạy / dừng", togglePlay); play.id = "playBtn"; play.className = "primary";
    mk("▶|", "Tiến một nước", stepForward);
    player.appendChild(el("span", "status")).id = "playStatus";
    const steps = el("div", "steps");
    let offset = 0;
    data.steps.forEach((s, i) => {
      const card = el("div", "step"); card.id = "step-" + i;
      const first = offset;
      card.onclick = () => jumpTo(first);
      card.append(el("div", "stage", s.stage), el("div", "title", s.title), moveChipsWithOffset(s.moves, offset));
      if (s.case_view) card.insertAdjacentHTML("beforeend", topViewSVG(s.case_view, COLORS, 76));
      card.appendChild(el("div", "explain", s.explanation));
      offset += s.moves.length;
      steps.appendChild(card);
    });
    out.replaceChildren(summary, bars, player, steps);
    if (view.facelets() !== data.start) view.setState(data.start);
    cubeChanged();
  }
  function moveChipsWithOffset(moves, offset) {
    const box = moveChips(moves);
    [...box.children].forEach((c, k) => { if (moves.length) c.id = "pm-" + (offset + k); });
    return box;
  }
  function renderPlayback() {
    if (!playback || !$("playStatus")) return;
    const p = playback;
    p.flat.forEach((_, i) => {
      const c = $("pm-" + i);
      if (c) c.className = "move" + (i < p.cursor ? " done" : "") + (i === p.cursor && !p.stale ? " current" : "");
    });
    const active = p.cursor < p.flat.length ? p.flat[p.cursor].step : p.steps.length - 1;
    p.steps.forEach((_, i) => $("step-" + i).classList.toggle("active", i === active && !p.stale));
    $("playStatus").textContent = p.stale ? "Khối đã thay đổi — bấm vào một bước để quay lại lời giải"
                                          : `Nước ${p.cursor}/${p.flat.length}`;
    $("playBtn").textContent = p.playing ? "⏸ Dừng" : "▶ Chạy";
  }
  async function stepForward() {
    const p = playback;
    if (!p || p.stale || p.cursor >= p.flat.length) return false;
    const move = p.flat[p.cursor++].move;
    await perform(move, "playback");
    return true;
  }
  async function stepBack() {
    const p = playback;
    if (!p || p.stale || p.cursor === 0) return;
    const move = invertToken(p.flat[--p.cursor].move);
    await perform(move, "playback");
  }
  function jumpTo(target) {
    const p = playback;
    if (!p) return;
    p.playing = false;
    queue = queue.then(() => {
      view.setState(p.start);
      for (let i = 0; i < target; i++) view.model.apply(p.flat[i].move);
      view.draw();
      p.cursor = target; p.stale = false;
      history.clear();
      cubeChanged();
    });
  }
  async function togglePlay() {
    const p = playback;
    if (!p || p.stale) return;
    p.playing = !p.playing; renderPlayback();
    while (p.playing && await stepForward()) { /* keep going */ }
    p.playing = false; renderPlayback();
  }

  // -- tab: hint --------------------------------------------------------------------------
  async function hint() {
    const out = $("hintOut");
    await busy($("hint"), "Đang suy nghĩ…", async () => {
      await queue;
      try {
        const h = await call("hint", { facelets: view.facelets(), cross: crossFace() });
        if (h.stage === "Solved") return notice(out, "Khối đã được giải xong. Bấm “Xáo trộn” để chơi tiếp!", "good");
        const blocks = [el("div", "notice", `Giai đoạn hiện tại: ${h.stage}`)];
        if (h.next_step) {
          const b = el("div", "hint-block");
          b.append(el("h3", "", "Bước CFOP tiếp theo — " + h.next_step.title), moveChips(h.next_step.moves));
          if (h.next_step.case_view) b.insertAdjacentHTML("beforeend", topViewSVG(h.next_step.case_view, COLORS, 96));
          b.appendChild(el("p", "muted", h.next_step.explanation));
          const go = el("button", "primary", "Làm bước này");
          go.onclick = () => h.next_step.moves.forEach((m) => perform(m));
          b.appendChild(go);
          blocks.push(b);
        }
        const s = el("div", "hint-block");
        s.append(el("h3", "", `Lời giải ngắn nhất: ${h.shortest.moves.length} nước` +
                              (h.shortest.optimal ? " (đã chứng minh tối ưu)"
                                                  : ` (gần tối ưu; chắc chắn cần ít nhất ${h.shortest.lower_bound} nước)`)),
                 moveChips(h.shortest.moves));
        blocks.push(s);
        if (h.best_first.distance > 0) {
          const f = el("div", "hint-block");
          f.appendChild(el("h3", "", `Còn đúng ${h.best_first.distance} nước. Nước nào cũng tối ưu:`));
          const choices = el("div", "choices");
          h.best_first.moves.forEach((m) => { const b = el("button", "", m); b.onclick = () => perform(m); choices.appendChild(b); });
          f.appendChild(choices);
          blocks.push(f);
        }
        out.replaceChildren(...blocks);
      } catch (e) { notice(out, e.message, "bad"); }
    });
  }

  // -- tab: edit (scramble text + colour net) -----------------------------------------------
  let paint = "U";
  let editor = null;  // array of 54 letters
  function buildEditor() {
    const palette = $("palette");
    for (const c of FACES) {
      const b = el("button", "swatch");
      b.style.background = COLORS[c];
      b.dataset.f = c;
      b.title = COLOR_NAMES[c]; b.setAttribute("aria-label", "Màu " + COLOR_NAMES[c]);
      b.onclick = () => { paint = c; [...palette.children].forEach((x) => x.setAttribute("aria-pressed", x === b)); };
      b.setAttribute("aria-pressed", c === paint);
      palette.appendChild(b);
    }
    const net = $("net");
    for (const cell of netLayout()) {
      const b = el("button", cell.center ? "center" : "");
      b.style.gridColumn = cell.x + 1; b.style.gridRow = cell.y + 1;
      b.dataset.index = cell.index;
      b.setAttribute("aria-label", `Ô ${cell.index}`);
      if (!cell.center) b.onclick = () => { editor[cell.index] = paint; drawEditor(); };
      net.appendChild(b);
    }
    loadEditor(DATA.solved);
  }
  function loadEditor(facelets) { editor = [...facelets]; drawEditor(); }
  function drawEditor() {
    for (const b of $("net").children) b.style.background = COLORS[editor[+b.dataset.index]];
    const counts = colorCounts(editor.join(""));
    $("counts").replaceChildren(...FACES.map((c) => el("span", counts[c] === 9 ? "" : "off", `${COLOR_NAMES[c]}: ${counts[c]}/9`)));
  }
  async function checkNet() {
    const out = $("editOut");
    try {
      const s = await call("state", { facelets: editor.join(""), cross: "D" });
      if (!s.valid) return notice(out, s.error, "bad");
      await setState(s.facelets);
      playback = null; $("solveOut").replaceChildren();
      notice(out, "Hợp lệ! Khối 3D đã được cập nhật. Mở tab “Giải” hoặc “Gợi ý”.", "good");
    } catch (e) { notice(out, e.message, "bad"); }
  }
  async function applyScramble() {
    const out = $("editOut");
    try {
      const s = await call("state", { scramble: $("scrambleText").value });
      await setState(s.facelets);
      playback = null; $("solveOut").replaceChildren();
      notice(out, "Đã áp dụng công thức lên khối 3D.", "good");
    } catch (e) { notice(out, e.message, "bad"); }
  }

  // -- tab: algorithm library ---------------------------------------------------------------
  async function buildAlgorithms() {
    const data = await call("algorithms");
    const sets = $("algSets");
    const show = (group, button) => {
      [...sets.children].forEach((b) => b.setAttribute("aria-pressed", b === button));
      $("algCards").replaceChildren(...group.cases.map(card));
    };
    data.sets.forEach((group, i) => {
      const b = el("button", "", `${group.name} (${group.cases.length})`);
      b.onclick = () => show(group, b);
      sets.appendChild(b);
      if (i === 0) show(group, b);
    });
  }
  function card(c) {
    const box = el("div", "card");
    box.insertAdjacentHTML("afterbegin", topViewSVG(c.facelets, COLORS, 96));
    box.append(el("div", "name", c.name), el("div", "alg", c.alg), el("div", "hint", c.hint));
    const actions = el("div", "actions");
    const tryIt = el("button", "", "Đặt ca này");
    tryIt.onclick = () => { setState(c.facelets); playback = null; };
    const run = el("button", "primary", "Thực hiện");
    run.onclick = () => c.moves.forEach((m) => perform(m));
    actions.append(tryIt, run);
    box.appendChild(actions);
    return box;
  }

  // -- skins: body, sticker colours, surface finish, frame and inner plastic ---------------------------------------
  const SKIN_KEY = "rubik-tutor.skin";
  let skinPrefs = null;
  function loadSkinPrefs() {
    try { return readSkinPrefs(localStorage.getItem(SKIN_KEY)); } catch (e) { return readSkinPrefs(null); }
  }
  /** The matte grain as a data-URL bitmap, made once (see grainPixels). */
  let grain = null;
  function grainURL() {
    if (grain) return grain;
    const size = 24, canvas = document.createElement("canvas");   // coarse: fine noise shimmers when tilted
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(size, size);
    image.data.set(grainPixels(size, 0.07));
    ctx.putImageData(image, 0, 0);
    return (grain = `url(${canvas.toDataURL("image/png")})`);
  }
  function applySkin() {
    const style = skinStyle(skinPrefs.skin, skinPrefs.finish, skinPrefs.border, skinPrefs.inner);
    const scene = $("scene");
    if (style.finish === "matte") scene.style.setProperty("--grain", grainURL());
    for (const [name, value] of Object.entries(style.vars)) scene.style.setProperty(name, value);
    scene.className = `scene skin-${style.kind} finish-${style.finish} border-${style.border}`;
    COLORS = style.colors;
    if (view) view.setColors(COLORS);
    // Pictures already on the page (case views, palette, colour net) follow the skin too.
    document.querySelectorAll("svg rect[data-f]").forEach((r) => r.setAttribute("fill", COLORS[r.dataset.f]));
    document.querySelectorAll("#palette .swatch").forEach((b) => { b.style.background = COLORS[b.dataset.f]; });
    if (editor) drawEditor();
    $("skins").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.skin === skinPrefs.skin));
    $("finishes").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.finish === skinPrefs.finish));
    $("borders").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.border === skinPrefs.border));
    $("inners").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.inner === skinPrefs.inner));
    // "Theo skin" shows the current skin's own body colour.
    $("inners").querySelector("[data-inner=skin] .dot").style.background = SKINS.find((s) => s.id === style.id).body;
    $("skinNote").textContent = SKINS.find((s) => s.id === style.id).description;
    try { localStorage.setItem(SKIN_KEY, JSON.stringify(skinPrefs)); } catch (e) { /* private mode: not saved */ }
  }
  function buildSkinPicker() {
    const groups = { style: "Phong cách", brand: "Theo hãng (màu gần đúng, không có logo)" };
    let group = null;
    for (const skin of SKINS) {
      if (skin.group !== group) { group = skin.group; $("skins").appendChild(el("p", "skin-group", groups[group])); }
      const b = el("button");
      b.dataset.skin = skin.id;
      const preview = el("span", "skin-preview");
      preview.style.background = skin.body;
      preview.setAttribute("aria-hidden", "true");
      for (const f of "URFDULBFR") { const i = el("i"); i.style.background = skin.colors[f]; preview.appendChild(i); }
      b.append(preview, el("span", "", skin.name));
      b.onclick = () => { skinPrefs = chooseSkin(skinPrefs, skin.id); applySkin(); };
      $("skins").appendChild(b);
    }
    for (const finish of FINISHES) {
      const b = el("button", "", finish.name);
      b.dataset.finish = finish.id;
      b.onclick = () => { skinPrefs.finish = finish.id; applySkin(); };
      $("finishes").appendChild(b);
    }
    for (const border of BORDERS) {
      const b = el("button", "", border.name);
      b.dataset.border = border.id;
      b.onclick = () => { skinPrefs.border = border.id; applySkin(); };
      $("borders").appendChild(b);
    }
    for (const inner of INNERS) {
      const b = el("button");
      b.dataset.inner = inner.id;
      const dot = el("span", "dot");
      dot.setAttribute("aria-hidden", "true");
      if (inner.color) dot.style.background = inner.color;
      b.append(dot, el("span", "", inner.name));
      b.onclick = () => { skinPrefs.inner = inner.id; applySkin(); };
      $("inners").appendChild(b);
    }
  }

  // -- feel: magnets, turning sound, vibration -----------------------------------------------
  const FEEL_KEY = "rubik-tutor.feel";
  let feel = null;
  let audio = null, out = null;
  /**
   * Tuning of the turn sound, in one place. Brighter = higher band and a high shelf;
   * louder = gain (a limiter keeps bursts from clipping); tighter = a steeper envelope
   * (the slide recedes, the snap dominates) and a short ring-out.
   */
  const SOUND = {
    band: 2000, bandPerStrength: 900, q: 0.8,    // band-pass centre (Hz) and width
    shelf: 3500, shelfGain: 3,                   // high shelf (Hz, dB): a touch of sparkle
    grainMs: [0.6, 2.5],                         // rattle grains: shorter = crisper
    shape: 1.3,                                  // envelope power: higher = tighter
    tailMs: 15, decayMs: 4,                      // ring-out after the move
    gain: 1.5,
    snapMs: 14, snapBand: 3000, snapGain: 0.35,  // the "-ch" when a magnet seats the piece
  };
  function audioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audio) {
      const ctx = new Ctx();
      // A soft clipper in front of the speakers: linear up to 0.7, then a smooth knee
      // towards 1, so overlapping sounds never clip harshly. Unlike a compressor it has
      // no look-ahead or attack time: what goes in comes out at once.
      out = ctx.createWaveShaper();
      const curve = new Float32Array(2049);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / 1024) - 1, a = Math.abs(x);
        curve[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3));
      }
      out.curve = curve;
      out.connect(ctx.destination);
      audio = ctx;
    }
    if (audio.state !== "running") audio.resume().catch(() => {});
    return audio;
  }
  /** Start (or stop) the inaudible noise that keeps a sleepy output awake (see KEEP_ALIVE_LEVEL). */
  let keepAlive = null;
  function keepOutputAwake(on) {
    if (!on) {
      if (keepAlive) { keepAlive.stop(); keepAlive.disconnect(); keepAlive = null; }
      // Idle: suspend the whole context. Silence alone is not enough: while the context
      // runs, the browser keeps an audio stream open and may show the tab's speaker
      // icon. The next touch or key press resumes it (wakeOutput).
      if (audio && audio.state === "running") audio.suspend().catch(() => {});
      return;
    }
    if (keepAlive) return;
    const ctx = audioContext();
    if (!ctx) return;
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);   // 1 s, looped
    const d = buffer.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * KEEP_ALIVE_LEVEL;
    keepAlive = ctx.createBufferSource();
    keepAlive.buffer = buffer; keepAlive.loop = true;
    keepAlive.connect(ctx.destination);
    keepAlive.start();
  }
  /** Resume audio and keep the output awake from now until KEEP_ALIVE_MS after the last call. */
  let keepAliveTimer = null;
  function wakeOutput() {
    if (!feel || !feel.sound || !audio) return;
    keepOutputAwake(true);
    clearTimeout(keepAliveTimer);
    keepAliveTimer = setTimeout(() => keepOutputAwake(false), KEEP_ALIVE_MS);
  }
  // A touch or key press comes ~0.1 s before the turn it starts: wake the output then,
  // so a sleepy Bluetooth/HDMI device is up by the time the "xoạch" plays.
  document.addEventListener("pointerdown", wakeOutput, true);
  document.addEventListener("keydown", wakeOutput, true);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) keepOutputAwake(false);
  });
  /**
   * Browsers only let a page start sound *inside* a user gesture, and the turn sound
   * starts later (when the animation does). So the first tap or key press unlocks the
   * audio right away: create/resume the context and play one silent sample (Safari on
   * iPhone/iPad needs that, or it stays muted for the whole visit).
   */
  function unlockAudio() {
    if (!feel || !feel.sound) return;
    const ctx = audioContext();
    if (!ctx) return;
    const silent = ctx.createBufferSource();
    silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    silent.connect(ctx.destination);
    silent.start();
    wakeOutput();
    if (ctx.state === "running") {
      document.removeEventListener("pointerdown", unlockAudio, true);
      document.removeEventListener("keydown", unlockAudio, true);
    }
  }
  document.addEventListener("pointerdown", unlockAudio, true);
  document.addEventListener("keydown", unlockAudio, true);
  /**
   * The "xoạch" of a turn, synthesised (no sound files). A real turn sounds like plastic
   * sliding on plastic, so:
   *   - loudness follows the layer's speed (turnSpeedEnvelope): quiet while the magnet
   *     holds, loudest at the snap, silent once it rests;
   *   - the texture is noise chopped into random "grains" a millisecond or two long: the
   *     rattle of piece edges passing each other ("x-"), not a smooth hiss;
   *   - a band-pass around 2-3 kHz and a gentle high shelf give a bright, dry plastic
   *     colour, still inside the band every speaker and headset reproduces.
   */
  function turnSound({ duration, quarters, strength }) {
    if (!feel.sound) return;
    const ctx = audioContext();
    if (!ctx) return;
    wakeOutput();
    const rate = ctx.sampleRate, tail = SOUND.tailMs / 1000;
    const length = Math.ceil(rate * (duration / 1000 + tail));
    const buffer = ctx.createBuffer(1, length, rate);
    const data = buffer.getChannelData(0);
    const points = Math.max(8, Math.round(duration / 2));   // one envelope point per 2 ms
    const env = turnSpeedEnvelope(quarters, strength, points);
    const moving = Math.ceil(rate * duration / 1000);
    let grain = 1, grainLeft = 0;
    for (let i = 0; i < length; i++) {
      if (grainLeft-- <= 0) {                               // next grain: random length and level
        const [g0, g1] = SOUND.grainMs;
        grainLeft = Math.round(rate * (g0 + (g1 - g0) * Math.random()) / 1000);
        grain = 0.25 + 0.75 * Math.random() ** 2;
      }
      const e = i < moving ? env[Math.min(points - 1, Math.floor(i / moving * points))]
                           : env[points - 1] * Math.exp(-(i - moving) / (rate * SOUND.decayMs / 1000));
      data[i] = (Math.random() * 2 - 1) * e ** SOUND.shape * grain;
    }
    const src = ctx.createBufferSource(); src.buffer = buffer;
    const band = ctx.createBiquadFilter(); band.type = "bandpass";
    band.frequency.value = SOUND.band + SOUND.bandPerStrength * strength; band.Q.value = SOUND.q;
    const shelf = ctx.createBiquadFilter(); shelf.type = "highshelf";
    shelf.frequency.value = SOUND.shelf; shelf.gain.value = SOUND.shelfGain;
    const gain = ctx.createGain(); gain.gain.value = SOUND.gain;
    src.connect(band).connect(shelf).connect(gain).connect(out);
    src.start();
  }
  /** The magnet seats the piece: a short dry "-ch" on top of the slide, and a buzz on phones. */
  function magnetSnap(strength) {
    if (feel.vibrate && navigator.vibrate) navigator.vibrate(Math.round(5 + 10 * strength));
    if (!feel.sound) return;
    const ctx = audioContext();
    if (!ctx) return;
    const length = Math.ceil(ctx.sampleRate * SOUND.snapMs / 1000);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const d = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
    const src = ctx.createBufferSource(); src.buffer = buffer;
    const band = ctx.createBiquadFilter(); band.type = "bandpass";
    band.frequency.value = SOUND.snapBand + 1500 * strength; band.Q.value = 1.1;
    const gain = ctx.createGain(); gain.gain.value = SOUND.snapGain * (0.5 + strength);
    src.connect(band).connect(gain).connect(out);
    src.start();
  }
  function applyFeel() {
    view.magnet = MAGNETS.find((m) => m.id === feel.magnet).strength;
    $("magnets").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.magnet === feel.magnet));
    $("feedback").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", feel[b.dataset.key]));
    try { localStorage.setItem(FEEL_KEY, JSON.stringify(feel)); } catch (e) { /* not saved */ }
  }
  function buildFeel() {
    try { feel = readFeelPrefs(localStorage.getItem(FEEL_KEY)); } catch (e) { feel = readFeelPrefs(null); }
    for (const m of MAGNETS) {
      const b = el("button", "", m.name);
      b.dataset.magnet = m.id;
      b.onclick = () => { feel.magnet = m.id; applyFeel(); turnSound({ duration: 420, quarters: 1, strength: m.strength }); };
      $("magnets").appendChild(b);
    }
    const toggles = [["sound", "🔊 Tiếng xoay"]];
    // Only phones and tablets buzz (desktop Chrome has the API but no motor).
    if (navigator.vibrate && matchMedia("(pointer: coarse)").matches) toggles.push(["vibrate", "📳 Rung"]);
    for (const [key, label] of toggles) {
      const b = el("button", "", label);
      b.dataset.key = key;
      b.onclick = () => {
        feel[key] = !feel[key]; applyFeel();
        if (key === "sound") {
          if (feel.sound) turnSound({ duration: 420, quarters: 1, strength: 0.65 });
          else keepOutputAwake(false);
        }
      };
      $("feedback").appendChild(b);
    }
    view.onTurn = turnSound;
    view.onSnap = magnetSnap;
    applyFeel();
  }

  // -- tabs & start-up -------------------------------------------------------------------------
  function selectTab(name) {
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
    document.querySelectorAll(".tab").forEach((t) => { t.hidden = t.id !== "tab-" + name; });
  }

  async function start() {
    DATA = await call("model");
    skinPrefs = loadSkinPrefs();
    buildSkinPicker();
    applySkin();
    view = new CubeRenderer($("scene"), { ...DATA, colors: COLORS });
    view.speed = +$("speed").value;
    buildFeel();
    view.setState(DATA.solved);
    const cross = $("crossColor");
    for (const c of FACES) cross.appendChild(Object.assign(el("option", "", COLOR_NAMES[c]), { value: c }));
    cross.value = "U";  // white cross: what most learners do
    cross.onchange = cubeChanged;
    buildPads();
    buildEditor();
    document.querySelectorAll(".tabs button").forEach((b) => { b.onclick = () => selectTab(b.dataset.tab); });
    $("undo").onclick = undo;
    $("redo").onclick = redo;
    $("speed").oninput = () => { view.speed = +$("speed").value; };
    $("reset").onclick = () => { setState(DATA.solved); playback = null; $("solveOut").replaceChildren(); };
    $("scramble").onclick = async () => {
      const s = await call("scramble", { length: 20 });
      await setState(s.facelets);
      playback = null;
      notice($("solveOut"), "Xáo trộn: " + s.text, "");
    };
    $("solve").onclick = solve;
    $("hint").onclick = hint;
    $("fromCube").onclick = () => loadEditor(view.facelets());
    $("editSolved").onclick = () => loadEditor(DATA.solved);
    $("checkNet").onclick = checkNet;
    $("applyScramble").onclick = applyScramble;
    $("scrambleText").addEventListener("keydown", (e) => { if (e.key === "Enter") applyScramble(); });
    cubeChanged();
    buildAlgorithms().catch((e) => notice($("algCards"), e.message, "bad"));
    // Build the search tables (~1-2 s) once the first answers are on screen.
    setTimeout(() => call("warm").catch(() => {}), 800);
  }

  start().catch((e) => { $("stageChip").textContent = "Không tải được: " + e.message; });
}
