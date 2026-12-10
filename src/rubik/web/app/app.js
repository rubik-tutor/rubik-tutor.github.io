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
  let view = null;          // the active renderer: cube3 (the 3x3) or twisty (every other puzzle)
  let cube3 = null;         // CubeRenderer of the 3x3, fed by the engine's model
  let twisty = null;        // TwistyRenderer (twisty_renderer.js) for the other puzzles
  let puzzle = null;        // the selected entry of Puzzles.LIST
  const models = new Map(); // puzzle id -> its Twisty.Puzzle, kept so switching back keeps the state
  const trails = new Map(); // puzzle id -> every move since it was solved (for "rewind")
  const histories = new Map();
  let history = new MoveHistory();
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
  // The other puzzles' solvers (twisty_solver.js) run in a second, classic worker,
  // started on first use: its tables cost a second to build.
  let solverWorker = null;
  function solveIn(puzzleId, rot, method) {
    if (!solverWorker) {
      solverWorker = new Worker("static/twisty_worker.js");
      solverWorker.onmessage = ({ data }) => {
        const p = pending.get(data.id);
        pending.delete(data.id);
        if (data.error !== undefined) p.reject(new Error(data.error));
        else p.resolve(data.result);
      };
      solverWorker.onerror = (event) => {
        for (const p of pending.values()) p.reject(new Error("Bộ giải không chạy được: " + (event.message || "lỗi")));
        pending.clear();
        solverWorker = null;
      };
    }
    return new Promise((resolve, reject) => {
      const id = ++lastId;
      pending.set(id, { resolve, reject });
      solverWorker.postMessage({ id, puzzle: puzzleId, rot, method });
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
  const crossFace = () => faceOfColor(cube3.facelets(), $("crossColor").value) || "D";

  // -- moving the cube -------------------------------------------------------------
  const is3 = () => !!puzzle.cube3;
  const model = () => models.get(puzzle.id);

  /** Queue an animated move. `source` is "user", "undo", "playback", "rewind" or "solve". */
  function perform(token, source = "user") {
    queued++;
    queue = queue.then(async () => {
      queued--;
      if (await view.animate(token, queued) === false) return refused(token);
      if (source === "user" || source === "solve") history.push(token);
      if (!is3()) recordTrail(token, source);
      if (source === "user" || source === "undo" || source === "rewind") solutionStale();
      if (source !== "playback" && playback) playback.stale = true;
      cubeChanged();
    });
    return queue;
  }
  function setState(facelets) {
    queue = queue.then(() => { cube3.setState(facelets); history.clear(); cubeChanged(); });
    return queue;
  }

  let stateTimer = null;
  function cubeChanged() {
    const hist = $("history");
    hist.replaceChildren(...(history.moves.length ? history.moves.map((m) => el("span", "move", m))
                                                   : [el("span", "empty", "Chưa có nước nào — hãy xoay thử!")]));
    hist.scrollLeft = hist.scrollWidth;
    if (!is3()) return twistyChanged();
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
    if (!is3()) return;                     // a timer set on the 3x3, fired after a switch
    const seq = ++stageSeq;
    const p = playback;
    if (p && !p.stale && p.labels) {
      const i = stepAtCursor(p.steps, p.cursor);
      if (i !== null) return showStage(p.labels[i]);
    }
    if (queued > 0) return;                 // more moves coming: diagnose after the last
    try {
      const s = await call("state", { facelets: cube3.facelets(), cross: crossFace() });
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
    const pad = $("pad"), pad2 = $("pad2");
    pad.replaceChildren(); pad2.replaceChildren();
    if (is3()) {
      for (const suffix of ["", "'", "2"]) for (const f of FACES) addMoveButton(pad, f + suffix);
      for (const base of ["M", "E", "S", "x", "y", "z", "r", "u", "f", "l", "d", "b"]) {
        for (const suffix of ["", "'"]) addMoveButton(pad2, base + suffix);
      }
    } else {
      puzzle.pad.forEach((t) => addMoveButton(pad, t));
      puzzle.more.forEach((t) => addMoveButton(pad2, t));
    }
    const columns = `repeat(${puzzle.columns || 6}, minmax(0, 1fr))`;
    pad.style.gridTemplateColumns = pad2.style.gridTemplateColumns = columns;
    $("more").hidden = !pad2.children.length;
    $("pad2Label").textContent = is3() ? "Lớp giữa, xoay rộng và xoay cả khối" : "Thêm nước xoay";
    const keys = is3() ? "U R F D L B M E S X Y Z" : [...puzzle.keys].join(" ") + (model().moves["/"] ? " /" : "");
    $("keysHint").textContent = `Bàn phím: ${keys} · giữ Shift để xoay ngược · Ctrl+Z hoàn tác`;
  }
  function addMoveButton(pad, token) {
    const b = el("button", /'|--|-\d/.test(token) ? "prime" : "", token);
    b.setAttribute("aria-label", "Xoay " + token);
    b.onclick = () => perform(token);
    pad.appendChild(b);
  }
  document.addEventListener("keydown", (e) => {
    if (!puzzle || e.target.closest("input, select, textarea")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const letter = (e.code || "").replace("Key", "");
    const map = { U: "U", R: "R", F: "F", D: "D", L: "L", B: "B", M: "M", E: "E", S: "S", X: "x", Y: "y", Z: "z" };
    if (!is3() && e.code === "Slash" && model().moves["/"]) { e.preventDefault(); perform("/"); return; }
    if (!is3() && !puzzle.keys.includes(letter)) return;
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
        const data = await call("solve", { facelets: cube3.facelets(), method, ll, cross: crossFace() });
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
    if (cube3.facelets() !== data.start) cube3.setState(data.start);
    cubeChanged();
  }
  /**
   * Keep the step being played in view — on a wide screen only, where the cube stays put
   * beside the list (on a phone the cube is above it, and scrolling would hide it).
   */
  let shownStep = null;
  function followStep(card) {
    if (!card || card === shownStep) return;
    shownStep = card;
    if (window.matchMedia && window.matchMedia("(min-width: 901px)").matches) card.scrollIntoView({ block: "nearest", behavior: "smooth" });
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
    if (p.cursor > 0 && !p.stale) followStep($("step-" + active));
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
      cube3.setState(p.start);
      for (let i = 0; i < target; i++) cube3.model.apply(p.flat[i].move);
      cube3.draw();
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
        const h = await call("hint", { facelets: cube3.facelets(), cross: crossFace() });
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
      if (!cell.center) b.onclick = () => { editor[cell.index] = paint; doubts.delete(cell.index); drawEditor(); };
      net.appendChild(b);
    }
    loadEditor(DATA.solved);
  }
  let doubts = new Set();   // stickers the camera reading overruled: the learner should check them
  function loadEditor(facelets, check = []) { editor = [...facelets]; doubts = new Set(check); drawEditor(); }
  function drawEditor() {
    for (const b of $("net").children) {
      b.style.background = COLORS[editor[+b.dataset.index]];
      b.classList.toggle("doubt", doubts.has(+b.dataset.index));
    }
    const counts = colorCounts(editor.join(""));
    $("counts").replaceChildren(...FACES.map((c) => el("span", counts[c] === 9 ? "" : "off", `${COLOR_NAMES[c]}: ${counts[c]}/9`)));
  }
  async function checkNet(out = $("editOut")) {
    try {
      const s = await call("state", { facelets: editor.join(""), cross: "D" });
      if (!s.valid) return notice(out, s.error, "bad");
      await setState(s.facelets);
      playback = null; $("solveOut").replaceChildren();
      notice(out, "Hợp lệ! Khối 3D đã được cập nhật. Mở tab “Giải” hoặc “Gợi ý”.", "good");
    } catch (e) { notice(out, e.message, "bad"); }
  }
  /*
   * Camera scan (the pure logic is camera_scan.js). A small canvas copies the video ~8
   * times a second; the nine sticker colours inside the guide are painted on the guide,
   * so the learner sees what the machine sees. "Chụp" keeps them for the current face;
   * after the sixth, CameraScan.decode reads the cube and the colour net below receives
   * it, the stickers it overruled outlined, for a last check before "Kiểm tra & áp dụng".
   * The picture is mirrored for a front camera (a mirror is easier to aim with), never
   * the pixels: the camera sees a face the way a person facing it would.
   */
  const scan = { stream: null, timer: null, facing: "environment", mirror: false, faces: {}, step: 0, live: null };
  async function startScan() {
    const out = $("scanOut");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return notice(out, "Trình duyệt này không cho trang dùng camera (cần trang https, hoặc một trình duyệt mới hơn).", "bad");
    }
    stopCamera();
    try {
      scan.stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: scan.facing }, width: { ideal: 1280 }, height: { ideal: 720 } } });
    } catch (e) {
      const why = e.name === "NotAllowedError" ? "Bạn chưa cho phép dùng camera — hãy bật quyền camera cho trang này rồi thử lại."
                : e.name === "NotFoundError" ? "Không tìm thấy camera nào." : "Không mở được camera: " + e.message;
      return notice(out, why, "bad");
    }
    out.replaceChildren();
    const video = $("scanVideo");
    video.srcObject = scan.stream;
    await video.play().catch(() => {});
    const settings = scan.stream.getVideoTracks()[0].getSettings ? scan.stream.getVideoTracks()[0].getSettings() : {};
    scan.mirror = settings.facingMode ? settings.facingMode === "user" : true;    // a laptop's webcam faces the user
    $("scanView").classList.toggle("mirror", scan.mirror);
    $("scanner").hidden = false;
    $("scanStart").hidden = true;
    if (!Object.keys(scan.faces).length) scan.step = 0;
    drawScanFaces();
    scan.timer = setInterval(scanFrame, 120);
  }
  function stopCamera() {
    clearInterval(scan.timer); scan.timer = null;
    if (scan.stream) scan.stream.getTracks().forEach((t) => t.stop());
    scan.stream = null;
    const video = $("scanVideo");
    if (video) video.srcObject = null;
  }
  function stopScan() {
    if (!scan.stream && $("scanner").hidden) return;
    stopCamera();
    $("scanner").hidden = true;
    $("scanStart").hidden = false;
  }
  /** Read the guide's nine colours off the current video frame. */
  function scanFrame() {
    const video = $("scanVideo");
    if (!video.videoWidth) return;
    const w = 240, h = Math.round(240 * video.videoHeight / video.videoWidth);
    const canvas = scan.canvas || (scan.canvas = document.createElement("canvas"));
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, h);
    const box = CameraScan.gridBox(w, h);
    scan.live = CameraScan.sampleFace(ctx.getImageData(0, 0, w, h).data, w, h, box);
    // The guide in the page's coordinates (the video keeps its aspect ratio: width 100%).
    const grid = $("scanGrid");
    Object.assign(grid.style, { left: 100 * box.x / w + "%", top: 100 * box.y / h + "%",
                                width: 100 * box.size / w + "%", height: 100 * box.size / h + "%" });
    if (grid.children.length !== 9) grid.replaceChildren(...Array.from({ length: 9 }, () => el("span")));
    // Cell i of the picture is drawn where the learner sees it (mirrored with the video).
    scan.live.forEach((rgb, i) => {
      const shown = scan.mirror ? 3 * Math.floor(i / 3) + (2 - (i % 3)) : i;
      grid.children[shown].style.setProperty("--seen", `rgb(${rgb.join(",")})`);
    });
    // The current face's thumbnail shows the live reading until it is captured.
    const thumb = document.querySelector("#scanFaces .scan-face.current .mini");
    if (thumb && !scan.faces[CameraScan.SCAN_ORDER[scan.step].face]) {
      scan.live.forEach((rgb, i) => { thumb.children[i].style.background = `rgb(${rgb.join(",")})`; });
    }
  }
  function drawScanFaces() {
    const order = CameraScan.SCAN_ORDER, cur = order[scan.step];
    $("scanStep").replaceChildren(el("b", "", `${scan.step + 1}/6 · ${cur.name}: `), document.createTextNode(cur.how));
    $("scanFaces").replaceChildren(...order.map((o, k) => {
      const b = el("button", "scan-face" + (k === scan.step ? " current" : ""));
      b.title = `${o.name} — bấm để chụp lại`;
      const mini = el("span", "mini");
      for (let i = 0; i < 9; i++) {
        const c = el("span");
        if (scan.faces[o.face]) c.style.background = `rgb(${scan.faces[o.face][i].join(",")})`;
        mini.appendChild(c);
      }
      b.append(mini, el("span", "", o.name));
      b.onclick = () => { scan.step = k; delete scan.faces[o.face]; drawScanFaces(); };
      return b;
    }));
  }
  function captureFace() {
    if (!scan.live) return;
    const out = $("scanOut"), face = CameraScan.SCAN_ORDER[scan.step].face;
    // The centre must be new: the same centre twice means the cube was not turned.
    const centre = CameraScan.srgbToLab(scan.live[4]);
    for (const [f, cells] of Object.entries(scan.faces)) {
      if (f !== face && CameraScan.distance(centre, CameraScan.srgbToLab(cells[4])) < 6) {
        const other = CameraScan.SCAN_ORDER.find((o) => o.face === f).name.toLowerCase();
        return notice(out, `Tâm này giống tâm ${other} đã chụp — bạn đã xoay khối sang mặt mới chưa?`, "bad");
      }
    }
    scan.faces[face] = scan.live.map((c) => c.slice());
    out.replaceChildren();
    const next = CameraScan.SCAN_ORDER.findIndex((o) => !scan.faces[o.face]);
    if (next >= 0) { scan.step = next; drawScanFaces(); return; }
    drawScanFaces();
    finishScan();
  }
  function finishScan() {
    const out = $("scanOut");
    const res = CameraScan.decode(scan.faces);
    if (res.error) {
      scan.step = CameraScan.SCAN_ORDER.findIndex((o) => o.face === res.same[1]);
      drawScanFaces();
      return notice(out, res.error + " Hãy chụp lại mặt đang được chọn.", "bad");
    }
    stopScan();
    loadEditor(res.facelets, res.corrected);
    const names = Object.fromEntries(CameraScan.SCAN_ORDER.map((o) => [o.face, o.name.toLowerCase()]));
    const lines = [el("div", "", "Đã đọc xong khối! Bảng màu bên dưới là khối máy đọc được — so lại với khối thật, rồi bấm “Kiểm tra & áp dụng”.")];
    if (res.corrected.length) {
      lines.push(el("div", "", `Máy đã sửa ${res.corrected.length} ô (viền đỏ) cho khớp với một khối hợp lệ: ô đó trông giống ` +
                                "màu khác, nhưng các viên quanh nó chỉ cho phép màu này. Hãy nhìn kỹ những ô đó."));
    }
    const turned = Object.entries(res.rotations);
    if (turned.length) {
      lines.push(el("div", "", "Ảnh của " + turned.map(([f, k]) => `${names[f]} (${k === 2 ? "180°" : "90°"})`).join(", ") +
                               " bị cầm xoay — máy đã tự xoay lại."));
    }
    const box = el("div", "notice " + (res.corrected.length > 4 ? "bad" : "good"));
    box.append(...lines);
    if (res.corrected.length > 4) box.append(el("div", "", "Nhiều ô phải sửa: có thể ánh sáng quá tối/chói — nên chụp lại ở chỗ sáng đều."));
    const again = el("button", "", "Quét lại từ đầu");
    again.onclick = () => { scan.faces = {}; scan.step = 0; startScan(); };
    const apply = el("button", "primary", "Kiểm tra & áp dụng");
    apply.onclick = () => checkNet(out);
    const row = el("div", "form-row");
    row.append(apply, again);
    out.replaceChildren(box, row);
    $("net").scrollIntoView({ block: "nearest", behavior: "smooth" });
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
  /*
   * One library view for every puzzle: a row of stages (the 3x3: Cross, F2L, OLL, PLL),
   * the sets of the chosen stage, then the cases, those that look alike under one
   * heading. `ui` names the elements of one panel; a case is {name, alg, hint, group}
   * plus `picture()` (an SVG string), `setUp()` ("Đặt ca này") and `run()` ("Thực hiện").
   */
  function showLibrary(ui, stages) {
    const press = (row, button) => [...row.children].forEach((b) => b.setAttribute("aria-pressed", b === button));
    const showSet = (set, button) => {
      press($(ui.sets), button);
      const cards = [];
      let heading = null;
      for (const c of set.cases) {
        if (c.group && c.group !== heading) cards.push(el("h3", "alg-group", heading = c.group));
        cards.push(card(c));
      }
      $(ui.cards).replaceChildren(...cards);
    };
    let buttons = [];
    // A beginner guide (TwistyAlgs.guide): numbered steps, each with its algorithms (run on
    // the puzzle in hand) and a link to the stage that lists its cases.
    const showGuide = (stage, button) => {
      press($(ui.stages), button);
      $(ui.lead).textContent = stage.lead;
      $(ui.sets).replaceChildren();
      $(ui.sets).hidden = true;
      const list = el("ol", "guide");
      for (const step of stage.guide) {
        const item = el("li", "guide-step");
        item.append(el("div", "name", step.title), el("p", "", step.text));
        for (const a of step.algs || []) {
          const row = el("div", "guide-alg"), run = el("button", "", "Thực hiện");
          run.onclick = () => stage.run(a.alg);
          row.append(el("span", "alg", stage.text ? stage.text(a.alg) : a.alg));
          if (a.note) row.append(el("span", "hint", a.note));
          row.append(run);
          item.append(row);
        }
        const k = stages.findIndex((x) => step.see && x.id === step.see);
        if (k >= 0) {
          const go = el("button", "link", `Xem các ca: ${stages[k].title} →`);
          go.onclick = () => showStage(stages[k], buttons[k]);
          item.append(go);
        }
        list.append(item);
      }
      $(ui.cards).replaceChildren(list);
    };
    const showStage = (stage, button) => {
      if (stage.guide) return showGuide(stage, button);
      press($(ui.stages), button);
      $(ui.lead).textContent = stage.lead;
      $(ui.sets).replaceChildren(...stage.sets.map((set) => {
        const b = el("button", "", `${set.name} (${set.cases.length})`);
        b.onclick = () => showSet(set, b);
        return b;
      }));
      $(ui.sets).hidden = stage.sets.length < 2;
      showSet(stage.sets[0], $(ui.sets).firstChild);
    };
    buttons = stages.map((stage) => {
      const b = el("button", "", stage.title);
      b.onclick = () => showStage(stage, b);
      return b;
    });
    $(ui.stages).replaceChildren(...buttons);
    showStage(stages[0], buttons[0]);
  }
  function card(c) {
    const box = el("div", "card");
    box.insertAdjacentHTML("afterbegin", c.picture());
    box.append(el("div", "name", c.name), el("div", "alg", c.text || c.alg), el("div", "hint", c.hint));
    const actions = el("div", "actions");
    const tryIt = el("button", "", "Đặt ca này");
    tryIt.onclick = c.setUp;
    const run = el("button", "primary", "Thực hiện");
    run.onclick = c.run;
    actions.append(tryIt, run);
    box.appendChild(actions);
    return box;
  }

  /*
   * The 3x3: CFOP in order. Each set says how to draw its cases (`view`): the last layer
   * from above, an F2L pair from the front-right corner, a cross edge on the whole net.
   */
  const STAGES3 = [["C", "Cross"], ["F", "F2L"], ["O", "OLL"], ["P", "PLL"]];
  const STAGE_LEADS = {
    C: "Cross: bốn cạnh trắng ở đáy. Thường làm bằng trực giác; đây là cách đưa từng cạnh về chỗ mà không phá các cạnh đã xong.",
    F: "F2L: ghép góc và cạnh thành cặp rồi đưa vào khe trước-phải. 41 ca, phần tầng trên không liên quan được tô xám.",
    O: "OLL: làm cho mặt trên vàng hết. Người mới học 2 bước (10 công thức), sau đó học đủ 57 ca để làm một lần.",
    P: "PLL: đưa các mảnh tầng trên về đúng chỗ. Người mới học 2 bước (6 công thức), sau đó đủ 21 ca.",
  };
  const VIEWS = { top: (p) => topViewSVG(p, COLORS, 96), pair: (p) => pairViewSVG(p, COLORS, 96), net: (p) => netViewSVG(p, COLORS, 96) };
  let library3 = null;      // the 3x3's sets, from the engine (also shown on the Mirror cube)
  async function buildAlgorithms() {
    library3 = (await call("algorithms")).sets;
    const guide = TwistyAlgs.guide("333");
    showLibrary({ stages: "algStages", lead: "algLead", sets: "algSets", cards: "algCards" }, [
      { title: "Người mới", lead: guide.lead, guide: guide.steps, run: (alg) => TwistyAlgs.tokens(alg).forEach((t) => perform(t)) },
      ...STAGES3.map(([letter, title]) => ({
        id: letter, title, lead: STAGE_LEADS[letter],
        sets: library3.filter((g) => g.stage === letter).map((g) => ({
          name: g.name,
          cases: g.cases.map((c) => ({ ...c, picture: () => VIEWS[g.view](c.picture),
                                       setUp: () => { setState(c.facelets); playback = null; },
                                       run: () => c.moves.forEach((m) => perform(m)) })),
        })),
      }))]);
    // The Mirror cube shows this library: opened straight on #mirror, its tab was built
    // (and hidden) before the library arrived.
    if (puzzle && !puzzle.cube3) twistyLibrary();
  }

  /*
   * Every other puzzle: its library (twisty_algs.js). A picture is a scratch copy of the
   * puzzle put in the case — solved, then the inverse of the algorithm — and drawn by
   * TwistyAlgs.svg. "Đặt ca này" does the same on the puzzle in hand; rewinding it
   * afterwards plays the algorithm.
   */
  const scratch = new Map();
  function twistyLibrary() {
    const lib = TwistyAlgs.of(puzzle.id);
    const button = document.querySelector('#panelTwisty .tabs [data-tab="algs"]');
    button.hidden = !lib || (lib.fromCube3 && !library3);
    if (button.hidden) return;
    if (!scratch.has(puzzle.id)) scratch.set(puzzle.id, puzzle.build());
    const id = puzzle.id, copy = scratch.get(id), colors = { ...COLORS, ...Puzzles.EXTRA_COLORS };
    const textOf = (alg) => (puzzle.text ? puzzle.text(TwistyAlgs.tokens(alg)) : alg);
    const make = (c, set = {}) => ({
      ...c, text: textOf(c.alg),
      picture: () => TwistyAlgs.svg(TwistyAlgs.setCase(copy, c.alg), colors, 96, lib.view, set.show),
      setUp: () => twistySetCase(id, c.alg),
      run: () => TwistyAlgs.tokens(c.alg).forEach((t) => perform(t)),
    });
    const stages = lib.fromCube3
      ? STAGES3.map(([letter, title]) => ({
          id: letter, title, lead: STAGE_LEADS[letter] + " Trên Mirror cube: cùng công thức, nhận diện bằng độ dày thay vì màu.",
          sets: library3.filter((g) => g.stage === letter).map((g) => ({ name: g.name, cases: g.cases.map((c) => make(c)) })),
        }))
      : lib.stages.map((st) => ({ ...st, sets: st.sets.map((set) => ({ name: set.name, cases: set.cases.map((c) => make(c, set)) })) }));
    const guide = TwistyAlgs.guide(id);
    if (guide) {
      const mirrorNote = lib.fromCube3 ? " Trên Mirror cube: nhận ra từng viên bằng độ dày; mặt nào phẳng là mặt đã xong." : "";
      stages.unshift({ title: "Người mới", lead: guide.lead + mirrorNote, guide: guide.steps, text: textOf,
                       run: (alg) => TwistyAlgs.tokens(alg).forEach((t) => perform(t)) });
    }
    showLibrary({ stages: "twistyAlgStages", lead: "twistyAlgLead", sets: "twistyAlgSets", cards: "twistyAlgCards" }, stages);
  }
  function twistySetCase(id, alg) {
    queue = queue.then(() => {
      if (puzzle.id !== id) return;
      const m = model(), moves = TwistyAlgs.inverse(m, alg);
      m.reset();
      moves.forEach((t) => m.apply(t));
      trails.set(id, [...moves]);
      history.clear();
      clearSolution();
      $("twistyHintOut").replaceChildren();
      $("twistyOut").replaceChildren();
      twisty.refresh();
      cubeChanged();
    });
  }

  // -- tab: finger tricks ---------------------------------------------------------------------
  /*
   * Four sections: each move with its finger, the sequences everyone repeats (a finger
   * under every move), how the fingers work together, and the trainer. The trainer is a
   * metronome: the learner turns a real cube, one move per tick, while the 3D cube can
   * turn along. After a round they say how it went, and the next tempo follows
   * (FingerTricks.nextBpm: easy → 10 % faster, hard → same, lost → slower). A stopwatch
   * measures turns per second. The record (tempo, best TPS) is kept in localStorage.
   * Clicks are scheduled on the audio clock, so the beat stays even when the page is busy.
   */
  const FT = FingerTricks;
  const FINGER_KEY = "rubik-tutor.fingers";
  const FINGER_SECTIONS = [["moves", "Từng nước"], ["seqs", "Chuỗi hay gặp"], ["coord", "Phối hợp ngón tay"],
                           ["train", "Luyện tăng tốc"]];
  let fingerRecord = {};
  let drill = null;         // the running metronome: {timers, nodes}
  let watch = null;         // the running stopwatch: {start, timer}
  let trainSeq = FT.SEQUENCES[0].id;

  function buildFingerTricks() {
    try { fingerRecord = JSON.parse(localStorage.getItem(FINGER_KEY)) || {}; } catch (e) { fingerRecord = {}; }
    for (const [id, label] of FINGER_SECTIONS) {
      const b = el("button", "", label);
      b.dataset.section = id;
      b.onclick = () => showFinger(id);
      $("fingerSections").appendChild(b);
    }
    showFinger("moves");
    document.addEventListener("keydown", (e) => {    // Space starts/stops the stopwatch
      if (e.code !== "Space" || !$("ftWatch") || $("tab-finger").hidden || e.target.closest("input, select, textarea, button")) return;
      e.preventDefault();
      toggleWatch();
    });
  }
  function showFinger(id) {
    stopDrill();
    stopWatch(false);
    $("fingerSections").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.section === id));
    const body = $("fingerBody");
    if (id === "moves") body.replaceChildren(...fingerMoves());
    if (id === "seqs") body.replaceChildren(...fingerSequences());
    if (id === "coord") body.replaceChildren(fingerCoordination());
    if (id === "train") body.replaceChildren(...fingerTrainer());
  }
  /**
   * A picture of the hands making `move` with finger `code` (HandFigure: the finger at
   * work in orange, pushing the way the layer turns). Still when the reader asked for
   * less motion. `opts` go to HandFigure.svg.
   */
  const lessMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function handFigure(move, code, opts = {}) {
    const box = el("div", "ft-hand");
    box.innerHTML = HandFigure.svg(move, code, { label: `${move}: ${FT.FINGERS[code] || ""}`,
                                                 ...opts, animate: opts.animate !== false && !lessMotion() });
    return box;
  }

  /** Turn the 3D cube (the 3x3) through `moves`, as the learner would. */
  const showOnCube = (moves) => { if (is3()) moves.forEach((m) => perform(m)); };

  function fingerMoves() {
    const [title, text] = FT.COORDINATION[0];
    const grip = el("div", "notice");
    grip.append(el("strong", "", title + ". "), el("span", "", text));
    const groups = [["R và L — cổ tay", "RL"], ["U và D — ngón trỏ, ngón áp út", "UD"], ["F và B", "FB"], ["M — lớp giữa", "M"]];
    const out = [grip];
    for (const [name, faces] of groups) {
      out.push(el("h3", "ft-group", name));
      const cards = el("div", "cards ft-moves");
      for (const m of FT.MOVES.filter((x) => faces.includes(x.move[0]))) {
        const card = el("div", "ft-card");
        const head = el("div", "ft-head");
        head.append(el("span", "ft-token", m.move), el("span", "ft-finger", FT.FINGERS[m.finger]));
        const see = el("button", "", "Xem");
        see.title = "Xoay " + m.move + " trên khối 3D";
        see.onclick = () => showOnCube([m.move]);
        head.appendChild(see);
        // The picture, with a button per finger when there is more than one way.
        const figure = el("div", "ft-figure");
        const codes = [m.finger, ...(m.also || [])];
        const show = (code) => {
          figure.replaceChildren(handFigure(m.move, code));
          if (codes.length > 1) {
            const pick = el("div", "ft-pick");
            for (const c of codes) {
              const b = el("button", "", (c === m.finger ? "" : "Khác: ") + FT.FINGERS[c]);
              b.setAttribute("aria-pressed", c === code);
              b.onclick = () => show(c);
              pick.appendChild(b);
            }
            figure.appendChild(pick);
          }
        };
        show(m.finger);
        card.append(head, figure, el("p", "ft-how", m.how));
        cards.appendChild(card);
      }
      out.push(cards);
    }
    return out;
  }
  /**
   * A sequence's moves, each with its finger underneath. `idPrefix` gives each an id;
   * `onPick(x)`, if given, makes each move a button.
   */
  function fingeringRow(seq, idPrefix, onPick) {
    const row = el("div", "ft-row");
    FT.fingering(seq).forEach((x, i) => {
      const step = el(onPick ? "button" : "div", "ft-step");
      if (idPrefix) step.id = idPrefix + i;
      if (onPick) { step.title = `Xem tay làm ${x.move}`; step.onclick = () => onPick(x); }
      step.append(el("span", "move", x.move), el("span", "ft-label", x.label));
      row.appendChild(step);
    });
    return row;
  }
  function fingerSequences() {
    const out = [el("p", "lead", "Chữ dưới mỗi nước là ngón làm nước đó. “Lặp N lần” là cách tự kiểm tra trên khối thật: " +
                                 "làm đúng N lần, khối trở về như lúc đầu.")];
    for (const seq of FT.SEQUENCES) {
      const card = el("div", "step ft-seq");
      card.append(el("div", "stage", "Mức " + seq.level + (seq.lastLayer ? " · lớp cuối" : "")),
                  el("div", "title", `${seq.name} — ${seq.alg}`), fingeringRow(seq),
                  el("div", "explain", seq.use + " " + seq.tip),
                  el("div", "muted", `Lặp ${seq.order} lần → khối về như cũ.`));
      const actions = el("div", "choices");
      const see = el("button", "", "Xem trên khối 3D");
      see.onclick = () => showOnCube(FT.tokens(seq.alg));
      const train = el("button", "primary", "Luyện chuỗi này");
      train.onclick = () => { trainSeq = seq.id; showFinger("train"); };
      actions.append(see, train);
      card.appendChild(actions);
      out.push(card);
    }
    const list = el("div", "steps");
    list.append(...out.slice(1));
    return [out[0], list];
  }
  function fingerCoordination() {
    const list = el("ol", "ft-list");
    for (const [title, text] of FT.COORDINATION) {
      const li = el("li");
      li.append(el("strong", "", title + ". "), el("span", "", text));
      list.appendChild(li);
    }
    return list;
  }

  // the trainer
  const currentSeq = () => FT.SEQUENCES.find((s) => s.id === trainSeq);
  const tempoOf = (seq) => (fingerRecord[seq.id] && fingerRecord[seq.id].bpm) || 60;   // moves a minute
  /*
   * The tempo box: a unit (a beat per move, or per whole sequence), a number the learner
   * can type, and −/+ buttons. The record always keeps moves a minute; the box shows
   * them in the chosen unit, with the other units underneath.
   */
  const UNIT_KEY = "rubik-tutor.fingerUnit";
  let fingerUnit = "move";
  try { fingerUnit = localStorage.getItem(UNIT_KEY) === "seq" ? "seq" : "move"; } catch (e) { /* default */ }
  const seqLength = () => FT.tokens(currentSeq().alg).length;
  /** The tempo in the box, put back in range: {value, mpm}. */
  function readTempo() {
    const input = $("ftBpm"), n = seqLength(), r = FT.tempoRange(fingerUnit, n);
    const value = Math.min(r.max, Math.max(r.min, Math.round(+input.value || 0) || r.min));
    return { value, mpm: FT.movesPerMin(value, fingerUnit, n) };
  }
  function showTempo(mpm) {
    const input = $("ftBpm");
    if (!input) return;
    const n = seqLength(), r = FT.tempoRange(fingerUnit, n);
    Object.assign(input, { min: r.min, max: r.max, step: r.step, value: FT.tempoIn(mpm, fingerUnit, n) });
    showTempoInfo();
  }
  function showTempoInfo() {
    const info = $("ftTempoInfo");
    if (!info) return;
    const n = seqLength(), { mpm } = readTempo();
    info.textContent = `= ${mpm} nước/phút · ${(mpm / 60).toFixed(2)} nước/giây · ${(mpm / n).toFixed(1)} chuỗi/phút` +
                       ` (chuỗi ${n} nước) · tối đa ${FT.MAX_BPM} nước/phút`;
  }
  /** "33 chuỗi/phút (132 nước/phút)" or "132 nước/phút", in the learner's unit. */
  function tempoText(mpm) {
    if (fingerUnit !== "seq") return `${mpm} nước/phút`;
    return `${FT.tempoIn(mpm, "seq", seqLength())} chuỗi/phút (${mpm} nước/phút)`;
  }
  function fingerTrainer() {
    const seq = currentSeq();
    const plan = el("details", "ft-plan");
    plan.appendChild(el("summary", "", "Lộ trình luyện: từ đúng ngón tới nhanh"));
    const ol = el("ol", "ft-list");
    for (const [title, text] of FT.PLAN) {
      const li = el("li");
      li.append(el("strong", "", title + ". "), el("span", "", text));
      ol.appendChild(li);
    }
    plan.appendChild(ol);

    const pick = el("select");
    pick.id = "ftSeq";
    for (const s of FT.SEQUENCES) pick.appendChild(Object.assign(el("option", "", `${s.name} — ${s.alg}`), { value: s.id }));
    pick.value = seq.id;
    pick.onchange = () => { trainSeq = pick.value; showFinger("train"); };
    const seqLabel = el("label", "", "Chuỗi");
    seqLabel.appendChild(pick);

    const tempo = el("div", "ft-tempo");
    const unit = el("select");
    unit.id = "ftUnit";
    unit.setAttribute("aria-label", "Đơn vị nhịp");
    for (const [id, label] of Object.entries(FT.UNITS)) unit.appendChild(Object.assign(el("option", "", label), { value: id }));
    unit.value = fingerUnit;
    const slower = el("button", "", "−"), faster = el("button", "", "+");
    const bpm = el("input", "ft-bpm");
    Object.assign(bpm, { type: "number", id: "ftBpm", inputMode: "numeric" });
    bpm.setAttribute("aria-label", "Tốc độ");
    const step = (sign) => {
      const r = FT.tempoRange(fingerUnit, seqLength()), { value } = readTempo();
      // From an off-grid number (typed 123), the first step lands on the grid (125 / 120).
      const next = sign > 0 ? Math.floor(value / r.step) * r.step + r.step : Math.ceil(value / r.step) * r.step - r.step;
      bpm.value = Math.min(r.max, Math.max(r.min, next));
      showTempoInfo();
    };
    slower.onclick = () => step(-1);
    faster.onclick = () => step(+1);
    slower.title = "Chậm hơn"; faster.title = "Nhanh hơn";
    bpm.oninput = showTempoInfo;
    bpm.onchange = () => { bpm.value = readTempo().value; showTempoInfo(); };     // typed out of range: clamp
    bpm.onkeydown = (e) => { if (e.key === "Enter") bpm.blur(); };
    unit.onchange = () => {
      const { mpm } = readTempo();
      fingerUnit = unit.value;
      try { localStorage.setItem(UNIT_KEY, fingerUnit); } catch (e) { /* not saved */ }
      showTempo(mpm);
    };
    tempo.append(unit, slower, bpm, faster);
    const tempoInfo = el("p", "muted ft-tempo-info");
    tempoInfo.id = "ftTempoInfo";

    const reps = el("input");
    Object.assign(reps, { type: "number", min: 1, max: 30, value: seq.order, id: "ftReps" });
    const repsLabel = el("label", "", "Số lần lặp");
    repsLabel.appendChild(reps);
    const follow = el("input");
    Object.assign(follow, { type: "checkbox", checked: true, id: "ftFollow" });
    const followLabel = el("label", "ft-check");
    followLabel.append(follow, el("span", "", "Khối 3D làm theo"));

    const form = el("div", "form-row");
    form.append(seqLabel, repsLabel);
    const now = el("div", "ft-now");
    now.id = "ftNow";
    const first = FT.fingering(seq)[0];
    const words = el("div", "ft-words");
    words.append(el("span", "ft-token", "—"), el("span", "ft-finger", "Bấm “Theo nhịp” và làm theo trên khối thật. " +
                                                     "Bấm một nước ở trên để xem tay làm nước đó."));
    now.append(words, handFigure(first.move, first.finger));
    const go = el("button", "primary", "▶ Theo nhịp");
    go.id = "ftGo";
    go.onclick = () => (drill ? stopDrill() : startDrill());
    const timer = el("button", "", "⏱ Bấm giờ");
    timer.id = "ftWatch";
    timer.title = "Bấm (hoặc phím cách) để bắt đầu, làm chuỗi trên khối thật, bấm lần nữa để dừng";
    timer.onclick = toggleWatch;
    const buttons = el("div", "player");
    buttons.append(go, timer, followLabel);
    const result = el("div", "out");
    result.id = "ftResult";
    const record = el("p", "muted");
    record.id = "ftRecord";
    const box = [plan, form, tempo, tempoInfo, fingeringRow(seq, "ft-", (x) => { if (!drill) setNow(x.move, x.label, [x.move, x.finger]); }), now, buttons, result, record];
    setTimeout(() => { showTempo(tempoOf(seq)); showRecord(); });
    return box;
  }
  function showRecord() {
    const seq = currentSeq(), r = fingerRecord[seq.id], out = $("ftRecord");
    if (!out) return;
    if (!r) { out.textContent = "Chưa có lượt luyện nào cho chuỗi này. Bắt đầu ở 60 nước/phút: một nước mỗi giây."; return; }
    const lv = FT.levelOf(r.best);
    out.textContent = `Kỷ lục ${r.best} nước/giây — mức “${lv.name}”: ${lv.goal} · Lần tới: ${tempoText(r.bpm)} · ${r.sessions} lượt đã luyện.`;
  }
  /** Save a round; `value` is the tempo in the learner's unit (the next one is set from it). */
  function saveRound(result, value) {
    const seq = currentSeq(), n = seqLength();
    fingerRecord = FT.recordSession(fingerRecord, seq.id, result);
    const next = FT.movesPerMin(FT.nextTempo(value, fingerUnit, n, result.verdict), fingerUnit, n);
    fingerRecord = { ...fingerRecord, [seq.id]: { ...fingerRecord[seq.id], bpm: next } };
    try { localStorage.setItem(FINGER_KEY, JSON.stringify(fingerRecord)); } catch (e) { /* not saved */ }
    showTempo(next);
    showRecord();
  }
  /** A metronome click at audio time `when`: high for a sequence's first move, low for the count-in. */
  function click(ctx, when, kind) {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.value = kind === "accent" ? 1760 : kind === "lead" ? 660 : 1175;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(0.5, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
    osc.connect(gain).connect(out);
    osc.start(when);
    osc.stop(when + 0.06);
    return osc;
  }
  function highlight(k) {
    const n = FT.tokens(currentSeq().alg).length;
    for (let i = 0; i < n; i++) { const c = $("ft-" + i); if (c) c.classList.toggle("current", i === k); }
  }
  /** The big "now" box of the trainer; `hand`: [move, finger, opts] to picture. */
  function setNow(token, text, hand) {
    const box = $("ftNow");
    if (!box) return;
    const words = el("div", "ft-words");
    words.append(el("span", "ft-token", token), el("span", "ft-finger", text));
    box.replaceChildren(words);
    if (hand) box.appendChild(handFigure(...hand));
  }
  function startDrill() {
    stopWatch(false);
    const seq = currentSeq(), steps = FT.fingering(seq);
    const { value, mpm } = readTempo(), unit = fingerUnit;
    $("ftBpm").value = value;
    const reps = Math.max(1, Math.min(30, +$("ftReps").value || seq.order));
    const plan = FT.drillSchedule(value, unit, steps.length, reps);
    const gap = 60000 / FT.movesPerMin(value, unit, steps.length);    // ms between two moves
    const ctx = audioContext();
    const t0 = performance.now() + 200, a0 = ctx ? ctx.currentTime + 0.2 : 0;
    const follow = $("ftFollow").checked;
    drill = { timers: [], nodes: [] };
    $("ftGo").textContent = "■ Dừng";
    $("ftResult").replaceChildren();
    plan.events.forEach(({ t, click: kind, k, rep, count }) => {
      if (ctx && kind) drill.nodes.push(click(ctx, a0 + t / 1000, kind));
      drill.timers.push(setTimeout(() => {
        if (k < 0) {
          setNow(String(count), "Chuẩn bị — đặt tay lên khối…", [steps[0].move, steps[0].finger, { animate: false }]);
          return;
        }
        highlight(k);
        // The finger pushes once, within the beat.
        setNow(steps[k].move, `${steps[k].label} · lượt ${rep}/${reps}`,
               [steps[k].move, steps[k].finger, { once: true, dur: Math.min(1.2, (gap * 0.9) / 1000) }]);
        if (follow) showOnCube([steps[k].move]);
      }, t0 + t - performance.now()));
    });
    drill.timers.push(setTimeout(() => finishDrill(seq, mpm, value), t0 + plan.end - performance.now()));
  }
  function stopDrill() {
    if (!drill) return;
    drill.timers.forEach(clearTimeout);
    drill.nodes.forEach((n) => { try { n.stop(); } catch (e) { /* already done */ } });
    drill = null;
    if ($("ftGo")) $("ftGo").textContent = "▶ Theo nhịp";
    highlight(-1);
  }
  function finishDrill(seq, bpm, value) {
    stopDrill();
    setNow("✓", "Hết lượt. Bạn theo nhịp thế nào?");
    const box = el("div", "notice");
    box.appendChild(el("div", "", `${tempoText(bpm)} = ${(bpm / 60).toFixed(2)} nước/giây.`));
    const choices = el("div", "choices");
    for (const [verdict, label] of [["clean", "Dư sức — nhanh hơn"], ["ok", "Theo được, hơi gượng"], ["lost", "Bị rớt nhịp"]]) {
      const b = el("button", verdict === "clean" ? "primary" : "", label);
      b.onclick = () => {
        saveRound({ bpm, verdict, tps: verdict === "lost" ? 0 : Math.round(bpm / 60 * 100) / 100 }, value);
        const next = tempoText(fingerRecord[seq.id].bpm);
        notice($("ftResult"), verdict === "clean" ? `Tốt! Lần tới: ${next}.`
                            : verdict === "ok" ? `Giữ ${next} tới khi thấy dễ.`
                            : `Chậm lại một chút: ${next}. Đều tay quan trọng hơn nhanh.`, verdict === "lost" ? "" : "good");
      };
      choices.appendChild(b);
    }
    box.appendChild(choices);
    $("ftResult").replaceChildren(box);
  }
  function toggleWatch() { if (watch) stopWatch(true); else startWatch(); }
  function startWatch() {
    stopDrill();
    const start = performance.now();
    watch = { start, timer: setInterval(() => setNow(((performance.now() - start) / 1000).toFixed(1) + " s", "Đang bấm giờ — bấm lần nữa khi xong"), 100) };
    $("ftWatch").textContent = "■ Dừng giờ";
    $("ftResult").replaceChildren();
  }
  function stopWatch(save) {
    if (!watch) return;
    clearInterval(watch.timer);
    const ms = performance.now() - watch.start;
    watch = null;
    if ($("ftWatch")) $("ftWatch").textContent = "⏱ Bấm giờ";
    if (!save) return;
    const seq = currentSeq(), reps = Math.max(1, +$("ftReps").value || seq.order);
    const n = FT.tokens(seq.alg).length, speed = FT.tps(n, reps, ms), lv = FT.levelOf(speed);
    setNow((ms / 1000).toFixed(2) + " s", `${n * reps} nước`);
    const tempo = readTempo();
    saveRound({ bpm: tempo.mpm, verdict: "ok", tps: speed }, tempo.value);
    notice($("ftResult"), `${speed} nước/giây — mức “${lv.name}”. ${lv.goal}`, "good");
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
    if (cube3) cube3.setColors(COLORS);
    if (twisty) {
      twisty.setColors({ ...COLORS, ...Puzzles.EXTRA_COLORS });
      twisty.setLook({ inset: parseFloat(style.vars["--inset"]), radius: parseFloat(style.vars["--sticker-radius"]),
                       gap: style.border === "none" ? 0 : 1 });
    }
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
    cube3.magnet = twisty.magnet = MAGNETS.find((m) => m.id === feel.magnet).strength;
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
    cube3.onTurn = twisty.onTurn = turnSound;
    cube3.onSnap = twisty.onSnap = magnetSnap;
    applyFeel();
  }

  // -- the other puzzles (twisty.js) ------------------------------------------------------------
  /*
   * Every puzzle but the 3x3 runs on the generic model: a convex solid cut by planes
   * (twisty.js, puzzles.js). The panel teaches what the puzzle is, solves it when its
   * solver exists (twisty_solver.js, in a worker) and offers "rewind": the moves made
   * since it was solved, inverted in reverse order ((ABC)⁻¹ = C⁻¹B⁻¹A⁻¹). Adjacent
   * inverse moves cancel as they are recorded.
   */
  function recordTrail(token, source) {
    const trail = trails.get(puzzle.id);
    if (source === "rewind") { trail.pop(); return; }
    if (trail.length && model().invert(trail[trail.length - 1]) === token) trail.pop();
    else trail.push(token);
    if (model().isSolved()) trail.length = 0;     // solved again: a new starting point
  }
  function refused(token) {
    if (is3()) return;
    notice($("twistyOut"), `Chưa xoay “${token}” được: có viên nằm vắt ngang đường cắt. Xoay lớp trên/dưới cho thẳng hàng trước.`, "bad");
  }
  function twistyChanged() {
    renderSolution();
    const solved = model().isSolved(), left = trails.get(puzzle.id).length;
    const chip = $("stageChip");
    chip.className = "chip" + (solved ? " good" : "");
    chip.textContent = solved ? `${puzzle.label}: đã giải xong` : `${puzzle.label}: chưa giải`;
    $("rewind").disabled = !left;
    $("rewind").textContent = left ? `⏪ Tua ngược về khối đã giải (${left} nước)` : "⏪ Tua ngược về khối đã giải";
  }
  function twistyScramble() {
    queue = queue.then(() => {
      const m = model();
      m.reset();
      const moves = puzzle.scramble(m, Math.random);
      moves.forEach((t) => m.apply(t));
      trails.set(puzzle.id, [...moves]);
      history.clear();
      clearSolution();
      $("twistyHintOut").replaceChildren();
      twisty.refresh();
      const out = $("twistyOut");
      out.replaceChildren(el("div", "notice", "Xáo trộn (" + moves.length + " nước):"));
      out.firstChild.appendChild(el("div", "scramble-text", puzzle.text ? puzzle.text(moves) : moves.join(" ")));
      cubeChanged();
    });
  }
  function twistyReset() {
    queue = queue.then(() => {
      model().reset();
      trails.set(puzzle.id, []);
      history.clear();
      clearSolution();
      $("twistyHintOut").replaceChildren();
      twisty.refresh();
      $("twistyOut").replaceChildren();
      cubeChanged();
    });
  }
  function rewind() {
    if (queued) return;
    const m = model();
    [...trails.get(puzzle.id)].reverse().forEach((t) => perform(m.invert(t), "rewind"));
    history.clear();
  }
  /** Fill the four tabs (solve, hint, edit, lesson) for the selected puzzle. */
  function showLesson() {
    $("twistyName").textContent = puzzle.name;
    $("twistyIntro").textContent = puzzle.intro;
    $("twistyFacts").replaceChildren(...puzzle.facts.map((f) => el("li", "", f)));
    $("twistyLessonMethod").textContent = puzzle.method;
    $("twistyNotation").replaceChildren(...puzzle.notation.map((f) => el("li", "", f)));
    $("twistyEditNotation").replaceChildren(...puzzle.notation.map((f) => el("li", "", f)));
    $("twistySolveLead").textContent = puzzle.solver || puzzle.intro;
    fillMethods();
    const sample = puzzle.scramble(puzzle.build(), Math.random).slice(0, 8);
    $("twistyScrambleText").placeholder = "Ví dụ: " + (puzzle.text ? puzzle.text(sample) : sample.join(" "));
    $("twistyScrambleText").value = "";
    for (const id of ["twistyOut", "twistyHintOut", "twistyEditOut"]) $(id).replaceChildren();
    clearSolution();
    twistyLibrary();
    const solvable = TwistySolver.canSolve(puzzle.id);
    $("twistySolve").hidden = $("twistyHint").hidden = !solvable;
    $("twistyNote").textContent = solvable
      ? "“Giải” tìm lời giải bằng máy (chạy ngầm, không làm đứng trang). “Tua ngược” chỉ đi lại các nước đã " +
        "xoay theo thứ tự ngược — một phép nghịch đảo, không phải bộ giải."
      : "Khối này chưa có bộ giải. “Tua ngược” đi lại các nước đã xoay theo thứ tự ngược — một phép nghịch đảo.";
  }

  /** Tab "Nhập khối": a typed scramble, checked on a copy first, applied to a solved puzzle. */
  function twistyApplyScramble() {
    const out = $("twistyEditOut");
    const tokens = scrambleTokens($("twistyScrambleText").value);
    if (!tokens.length) return notice(out, "Hãy nhập ít nhất một nước.", "bad");
    try {
      const copy = puzzle.build();
      tokens.forEach((t) => copy.apply(t));       // throws on an unknown or blocked move
    } catch (e) { return notice(out, e.message, "bad"); }
    queue = queue.then(() => {
      const m = model();
      m.reset();
      tokens.forEach((t) => m.apply(t));
      trails.set(puzzle.id, [...tokens]);
      history.clear();
      clearSolution();
      $("twistyHintOut").replaceChildren();
      $("twistyOut").replaceChildren();
      twisty.refresh();
      cubeChanged();
    });
    notice(out, `Đã áp dụng ${tokens.length} nước lên khối 3D. Mở tab “Giải” hoặc “Gợi ý”.`, "good");
  }

  // -- solving the other puzzles -------------------------------------------------------------
  let solution = null;      // {id, moves, cursor, stale}: the last solution shown
  function clearSolution() { solution = null; $("twistySolution").replaceChildren(); }
  function solutionStale() {
    if (!solution || solution.stale) return;
    solution.stale = true;
    renderSolution();
  }
  /** The method picked for the current puzzle (remembered per puzzle). */
  const METHOD_KEY = "rubik-tutor.methods";
  let methodChoice = {};
  try { methodChoice = JSON.parse(localStorage.getItem(METHOD_KEY)) || {}; } catch (e) { /* defaults */ }
  function twistyMethod() {
    const list = TwistySolver.methodsOf(puzzle.id);
    return list.some((m) => m.id === methodChoice[puzzle.id]) ? methodChoice[puzzle.id] : list.length ? list[0].id : undefined;
  }
  function fillMethods() {
    const select = $("twistyMethod"), list = TwistySolver.methodsOf(puzzle.id);
    select.replaceChildren(...list.map((m) => Object.assign(el("option", "", m.label), { value: m.id })));
    select.value = twistyMethod();
    select.closest("label").hidden = list.length < 2;
  }
  async function askSolver() {
    await queue;
    const m = model();
    if (m.isSolved()) return { moves: [], count: 0, steps: [], seconds: 0 };
    const method = twistyMethod();
    if (TwistySolver.engineOf(puzzle.id) !== "cube3") return solveIn(puzzle.id, m.rot, method);
    // A 3x3 mechanism (Mirror): the 3x3 engine solves its virtual colours (two-phase),
    // and the moves are turned back to the way the puzzle is held.
    const view3 = TwistySolver.cube3View(m);
    // The 3x3 engine's own methods; CFOP builds its cross on the bottom face (D).
    const [base, ll] = method.split(":");
    const payload = { facelets: view3.facelets, method: base, ll, cross: "D" };
    // Two-phase searches the centres' spins too (engine/supercube.js): ~24 moves in all,
    // where solving the stickers first and the centres after took ~73.
    if (base === "twophase") payload.centres = TwistySolver.centreSpins(m, view3.frame);
    const data = await call("solve", payload);
    const steps = data.steps.filter((s) => s.moves.length).map((s, i) => ({
      title: s.title, moves: TwistySolver.fromCube3(m, s.moves, view3.frame),
      explanation: (i ? "" : "Mỗi viên mang “màu ảo” của ô nhà nó trên khối 3x3, rồi bộ giải 3x3 giải nó. Tên màu " +
                              "dưới đây là màu ảo, theo vị trí khi khối đã giải: trắng = mặt trên, vàng = mặt dưới, xanh lá = " +
                              "trước, xanh dương = sau, đỏ = phải, cam = trái. ") + s.explanation,
    }));
    // The facelets do not see a centre's spin; a Mirror cube does (an off-centre box
    // turned on its own leaves a gap): after CFOP or IDA*, which solve only the stickers,
    // turn the centres home with centre-only algorithms (none left after two-phase).
    let centres = TwistySolver.mirrorCentres(m, steps.flatMap((s) => s.moves));
    // Stickers already solved, one centre half a turn off: its 12-move algorithm beats
    // two-phase's 18 or so. Keep whichever is shorter.
    if (base === "twophase" && view3.facelets === DATA.solved) {
      const direct = TwistySolver.mirrorCentres(m, []);
      if (direct.length < steps.reduce((n, s) => n + s.moves.length, 0)) { steps.length = 0; centres = direct; }
    }
    if (centres.length) {
      steps.push({ title: `Xoay tâm về đúng hướng — ${centres.length} nước`, moves: centres,
                   explanation: "Các công thức chỉ xoay tâm tại chỗ, mọi viên khác về lại chỗ cũ: (X A B X2 A' B')×2 " +
                                "xoay một tâm nửa vòng; (T)×k — một chuỗi ngắn T lặp lại tới khi các viên trở về — " +
                                "xoay ¼ vòng hai tâm kề nhau. Máy chọn tổ hợp ngắn nhất (Dijkstra trên 4⁶ trạng thái)." });
    }
    const moves = steps.flatMap((s) => s.moves);
    return { steps, moves, count: moves.length, optimal: false, seconds: data.seconds };
  }
  async function twistySolve() {
    const out = $("twistySolution");
    await busy($("twistySolve"), "Đang giải…", async () => {
      try { showTwistySolution(await askSolver()); } catch (e) { notice(out, e.message, "bad"); }
    });
  }
  async function twistyHint() {
    const out = $("twistyHintOut");
    await busy($("twistyHint"), "Đang nghĩ…", async () => {
      try {
        const data = await askSolver();
        if (!data.count) return notice(out, "Khối đã giải xong — không cần nước nào.", "good");
        const box = el("div", "notice");
        box.append(el("span", "", "Nước tiếp theo: "), moveChips([data.moves[0]]),
                   el("span", "muted", data.optimal ? `Còn đúng ${data.count} nước tới đích (lời giải ngắn nhất).`
                                                    : `Lời giải còn ${data.count} nước.`));
        out.replaceChildren(box);
      } catch (e) { notice(out, e.message, "bad"); }
    });
  }
  /*
   * The solution player, the same as the 3x3's: ⏮ ◀ ▶ ▶|, a click on a step jumps to
   * it, the step being played is outlined and its next move filled. The cursor moves
   * one move at a time as the animation plays (not all at once when "▶" is pressed),
   * so the highlight follows the cube. Jumping sets the puzzle from the state the
   * solution started from, without animating.
   */
  function showTwistySolution(data) {
    const out = $("twistySolution");
    if (!data.count) { clearSolution(); return notice(out, "Khối đã giải xong — không cần nước nào.", "good"); }
    const stepOf = data.steps.flatMap((st, i) => st.moves.map(() => i));
    solution = { id: puzzle.id, moves: data.moves, stepOf, steps: data.steps, cursor: 0, stale: false, playing: false,
                 start: model().rot.slice(), trail: trails.get(puzzle.id).slice() };
    history.clear();
    const summary = el("div", "summary");
    summary.append(el("span", "big", String(data.count)), el("span", "", "nước"),
                   el("span", "muted", (data.optimal ? "ngắn nhất có thể · " : "") + `tìm trong ${data.seconds} giây`));
    const player = el("div", "player");
    const mk = (text, title, fn) => { const b = el("button", "", text); b.title = title; b.onclick = fn; player.appendChild(b); return b; };
    mk("⏮", "Về đầu", () => twistyJump(0));
    mk("◀", "Lùi một nước", twistyStepBack);
    const play = mk("▶ Chạy", "Chạy / dừng", twistyTogglePlay);
    play.id = "twistyPlay"; play.className = "primary";
    mk("▶|", "Tiến một nước", twistyStepForward);
    player.appendChild(el("span", "status")).id = "twistyStatus";
    const steps = el("div", "steps");
    let offset = 0;
    data.steps.forEach((st, i) => {
      const card = el("div", "step");
      card.id = "ts-" + i;
      const first = offset;
      card.onclick = () => twistyJump(first);
      const chips = el("div", "moves");
      st.moves.forEach((m, k) => { const c = el("span", "move", m); c.id = "tm-" + (offset + k); chips.appendChild(c); });
      offset += st.moves.length;
      card.append(el("div", "title", st.title), chips, el("div", "explain", st.explanation));
      steps.appendChild(card);
    });
    out.replaceChildren(summary, player, steps);
    cubeChanged();
  }
  function renderSolution() {
    const s = solution;
    if (!s || !$("twistyStatus") || s.id !== puzzle.id) return;
    s.moves.forEach((_, i) => {
      const c = $("tm-" + i);
      if (c) c.className = "move" + (i < s.cursor ? " done" : "") + (i === s.cursor && !s.stale ? " current" : "");
    });
    const active = s.cursor < s.moves.length ? s.stepOf[s.cursor] : s.steps.length - 1;
    s.steps.forEach((_, i) => { const card = $("ts-" + i); if (card) card.classList.toggle("active", i === active && !s.stale); });
    if (s.cursor > 0 && !s.stale) followStep($("ts-" + active));
    $("twistyStatus").textContent = s.stale ? "Khối đã thay đổi — bấm vào một bước để quay lại lời giải"
                                            : s.cursor < s.moves.length ? `Nước ${s.cursor}/${s.moves.length}` : "Xong!";
    $("twistyPlay").textContent = s.playing ? "⏸ Dừng" : "▶ Chạy";
  }
  async function twistyStepForward() {
    const s = solution;
    if (!s || s.stale || s.id !== puzzle.id || s.cursor >= s.moves.length) return false;
    await perform(s.moves[s.cursor++], "playback");
    return true;
  }
  async function twistyStepBack() {
    const s = solution;
    if (!s || s.stale || s.id !== puzzle.id || s.cursor === 0) return;
    await perform(model().invert(s.moves[--s.cursor]), "playback");
  }
  async function twistyTogglePlay() {
    const s = solution;
    if (!s || s.stale || s.id !== puzzle.id) return;
    s.playing = !s.playing;
    renderSolution();
    while (s.playing && solution === s && await twistyStepForward()) { /* keep going */ }
    s.playing = false;
    renderSolution();
  }
  /** Jump to move `target` of the solution: from its start state, without animation. */
  function twistyJump(target) {
    const s = solution;
    if (!s || s.id !== puzzle.id) return;
    s.playing = false;
    queue = queue.then(() => {
      const m = model();
      m.rot = s.start.slice();
      const trail = s.trail.slice();
      for (const t of s.moves.slice(0, target)) {
        m.apply(t);
        if (trail.length && m.invert(trail[trail.length - 1]) === t) trail.pop(); else trail.push(t);
      }
      trails.set(puzzle.id, m.isSolved() ? [] : trail);
      s.cursor = target; s.stale = false;
      history.clear();
      twisty.refresh();
      cubeChanged();
    });
  }


  /** Switch puzzle (a tab, or the URL's #id). The state of each puzzle is kept. */
  function selectPuzzle(id) {
    const next = Puzzles.LIST.find((p) => p.id === id) || Puzzles.LIST.find((p) => p.cube3);
    if (puzzle && next.id === puzzle.id) return;
    stopDrill();
    stopScan();
    queue = queue.then(() => {
      const camera = view && view.camera;
      puzzle = next;
      if (!histories.has(next.id)) histories.set(next.id, new MoveHistory());
      history = histories.get(next.id);
      if (next.cube3) {
        twisty.setActive(false);
        cube3.setActive(true, camera);
        view = cube3;
      } else {
        if (!models.has(next.id)) { models.set(next.id, next.build()); trails.set(next.id, []); }
        const m = models.get(next.id);
        history.invert = (t) => m.invert(t);
        cube3.setActive(false);
        twisty.setActive(true, camera);
        twisty.setPuzzle(m);
        view = twisty;
        showLesson();
      }
      $("panel3").hidden = !next.cube3;
      $("panelTwisty").hidden = !!next.cube3;
      $("puzzles").querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", b.dataset.puzzle === next.id));
      document.title = next.cube3 ? "Gia sư Rubik" : `${next.name} — Gia sư Rubik`;
      try { localStorage.setItem(PUZZLE_KEY, next.id); } catch (e) { /* not saved */ }
      if (location.hash.slice(1) !== next.id) replaceHash("#" + next.id);
      buildPads();
      cubeChanged();
    });
  }
  const PUZZLE_KEY = "rubik-tutor.puzzle";
  function replaceHash(hash) { try { window.history.replaceState(null, "", hash); } catch (e) { /* file:// */ } }
  function buildPuzzleTabs() {
    for (const p of Puzzles.LIST) {
      const b = el("button", "", p.label);
      b.setAttribute("role", "tab");
      b.dataset.puzzle = p.id;
      b.onclick = () => selectPuzzle(p.id);
      $("puzzles").appendChild(b);
    }
    window.addEventListener("hashchange", () => selectPuzzle(location.hash.slice(1)));
  }

  // -- tabs & start-up -------------------------------------------------------------------------
  /**
   * Each panel (the 3x3's, every other puzzle's) has its own tab bar. Picking a tab picks
   * the tab of that name in every bar that has one, so "Gợi ý" stays open across puzzles.
   */
  function selectTab(name) {
    if (name !== "finger") stopDrill();
    if (name !== "edit") stopScan();
    for (const bar of document.querySelectorAll(".tabs")) {
      const buttons = [...bar.querySelectorAll("button")];
      if (!buttons.some((b) => b.dataset.tab === name)) continue;
      buttons.forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
      bar.parentElement.querySelectorAll(":scope > .tab").forEach((t) => { t.hidden = t.dataset.pane !== name; });
    }
  }

  async function start() {
    DATA = await call("model");
    skinPrefs = loadSkinPrefs();
    buildSkinPicker();
    applySkin();
    view = cube3 = new CubeRenderer($("scene"), { ...DATA, colors: COLORS });
    twisty = new TwistyRenderer($("scene"), { ...COLORS, ...Puzzles.EXTRA_COLORS });
    twisty.setActive(false);
    applySkin();                       // again, now that both renderers exist (sticker look)
    cube3.speed = twisty.speed = +$("speed").value;
    buildFeel();
    cube3.setState(DATA.solved);
    puzzle = Puzzles.LIST.find((p) => p.cube3);
    histories.set(puzzle.id, history);
    const cross = $("crossColor");
    for (const c of FACES) cross.appendChild(Object.assign(el("option", "", COLOR_NAMES[c]), { value: c }));
    cross.value = "U";  // white cross: what most learners do
    cross.onchange = cubeChanged;
    buildPuzzleTabs();
    buildEditor();
    document.querySelectorAll(".tabs button").forEach((b) => { b.onclick = () => selectTab(b.dataset.tab); });
    $("undo").onclick = undo;
    $("redo").onclick = redo;
    $("speed").oninput = () => { cube3.speed = twisty.speed = +$("speed").value; };
    $("reset").onclick = () => {
      if (!is3()) return twistyReset();
      setState(DATA.solved); playback = null; $("solveOut").replaceChildren();
    };
    $("twistyApply").onclick = twistyApplyScramble;
    $("twistyMethod").onchange = () => {
      methodChoice = { ...methodChoice, [puzzle.id]: $("twistyMethod").value };
      try { localStorage.setItem(METHOD_KEY, JSON.stringify(methodChoice)); } catch (e) { /* not saved */ }
      clearSolution();
      $("twistyHintOut").replaceChildren();
    };
    $("twistyScrambleText").addEventListener("keydown", (e) => { if (e.key === "Enter") twistyApplyScramble(); });
    buildFingerTricks();
    $("rewind").onclick = rewind;
    $("twistySolve").onclick = twistySolve;
    $("twistyHint").onclick = twistyHint;
    $("scramble").onclick = async () => {
      if (!is3()) return twistyScramble();
      const s = await call("scramble", { length: 20 });
      await setState(s.facelets);
      playback = null;
      notice($("solveOut"), "Xáo trộn: " + s.text, "");
    };
    $("solve").onclick = solve;
    $("hint").onclick = hint;
    $("fromCube").onclick = () => loadEditor(cube3.facelets());
    $("editSolved").onclick = () => loadEditor(DATA.solved);
    $("checkNet").onclick = () => checkNet();
    $("scanStart").onclick = startScan;
    $("scanStop").onclick = stopScan;
    $("scanShot").onclick = captureFace;
    $("scanFlip").onclick = () => { scan.facing = scan.facing === "user" ? "environment" : "user"; startScan(); };
    document.addEventListener("visibilitychange", () => { if (document.hidden) stopScan(); });
    $("applyScramble").onclick = applyScramble;
    $("scrambleText").addEventListener("keydown", (e) => { if (e.key === "Enter") applyScramble(); });
    let saved = null;
    try { saved = localStorage.getItem(PUZZLE_KEY); } catch (e) { /* none */ }
    puzzle = null;                     // selectPuzzle sets it (and the pads, panels, tabs)
    selectPuzzle(location.hash.slice(1) || saved || "333");
    buildAlgorithms().catch((e) => notice($("algCards"), e.message, "bad"));
    // Build the search tables (~1-2 s) once the first answers are on screen.
    setTimeout(() => call("warm").catch(() => {}), 800);
  }

  start().catch((e) => { $("stageChip").textContent = "Không tải được: " + e.message; });
}
