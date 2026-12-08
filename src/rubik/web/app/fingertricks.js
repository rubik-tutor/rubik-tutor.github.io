/*
 * fingertricks.js — the finger-trick trainer's data and logic (DOM-free, tested under Node).
 *
 * A finger trick is the way one move is made by the hand: R by the wrist, U by a flick
 * of the index finger, U' by the other index finger... Speed comes from never stopping
 * between moves, which comes from always knowing which finger makes the next one.
 *
 * The data: one entry per move (the usual finger, and the alternatives), the sequences
 * every solver repeats thousands of times (with a finger for each move), and the levels
 * of speed in turns per second (TPS). The logic: a metronome's beat times, TPS from a
 * stopwatch, the next tempo after a practice round, and the learner's record.
 *
 * Directions: R, U, F... turn clockwise looking at that face; a prime (') the other way.
 * Every finger below is chosen so that the push really turns the layer that way: for U,
 * the front of the top layer goes left; for D, the front of the bottom layer goes right.
 */
"use strict";

const FingerTricks = (() => {
  /** Finger codes used by MOVES and SEQUENCES, with their Vietnamese names. */
  const FINGERS = {
    RW: "cổ tay phải", LW: "cổ tay trái",
    RI: "ngón trỏ phải", LI: "ngón trỏ trái",
    RIM: "trỏ + giữa phải", LIM: "trỏ + giữa trái",
    RT: "ngón cái phải", LT: "ngón cái trái",
    RR: "ngón áp út phải", LR: "ngón áp út trái",
  };

  /** Each move: the usual finger, other fingers that work (`also`), and how to do it. */
  const MOVES = [
    { move: "R", finger: "RW", how: "Gập cổ tay phải lên: mặt trước của lớp phải đi lên. Tay trái giữ khối." },
    { move: "R'", finger: "RW", how: "Gập cổ tay phải xuống: mặt trước của lớp phải đi xuống." },
    { move: "R2", finger: "RW", how: "Hai lần gập cổ tay liền nhau (thường là lên–lên), không buông khối." },
    { move: "L", finger: "LW", how: "Gập cổ tay trái xuống: mặt trước của lớp trái đi xuống. Tay phải giữ khối." },
    { move: "L'", finger: "LW", how: "Gập cổ tay trái lên: mặt trước của lớp trái đi lên." },
    { move: "L2", finger: "LW", how: "Hai lần gập cổ tay trái liền nhau." },
    { move: "U", finger: "RI", also: ["LI"],
      how: "Ngón trỏ phải móc ở phía sau bên phải lớp trên, kéo về phía bạn, miết dọc cạnh phải (mặt trước " +
           "đi sang trái). Khác: ngón trỏ trái đẩy góc trên-trái-sau sang phải." },
    { move: "U'", finger: "LI", also: ["RI"],
      how: "Ngón trỏ trái móc ở phía sau bên trái lớp trên, kéo về phía bạn, miết dọc cạnh trái (mặt trước " +
           "đi sang phải). Khác: ngón trỏ phải đẩy góc trên-phải-sau sang trái (hay dùng ngay sau R')." },
    { move: "U2", finger: "RIM", also: ["LIM"],
      how: "Hai cú kéo liền dọc cạnh phải lớp trên: ngón trỏ phải rồi ngón giữa phải (hoặc trỏ + giữa trái). " +
           "Không đổi tay cầm." },
    { move: "D", finger: "LR", how: "Ngón áp út trái móc ở phía sau bên trái lớp dưới, kéo về phía bạn (mặt trước đi sang phải)." },
    { move: "D'", finger: "RR", how: "Ngón áp út phải móc ở phía sau bên phải lớp dưới, kéo về phía bạn (mặt trước đi sang trái)." },
    { move: "D2", finger: "LR", also: ["RR"], how: "Hai lần kéo liền bằng ngón áp út (hoặc áp út rồi ngón út)." },
    { move: "F", finger: "RI", also: ["LT"],
      how: "Ngón trỏ phải đặt ở mép phải mặt trước, đẩy xuống (mép phải đi xuống). Khác: ngón cái trái đẩy mép " +
           "trái lên." },
    { move: "F'", finger: "RT", also: ["LI"],
      how: "Ngón cái phải đẩy mép phải mặt trước lên. Khác: ngón trỏ trái đẩy mép trái xuống." },
    { move: "F2", finger: "RIM", also: ["RI"], how: "Hai cú đẩy liền: trỏ rồi giữa phải ở mép phải mặt trước." },
    { move: "B", finger: "RR", also: ["LR"],
      how: "Ngón áp út phải ở mặt sau, đẩy mép phải của lớp sau lên (nhìn từ trước: lớp sau quay ngược kim " +
           "đồng hồ). Ít gặp: người giải thường xoay cả khối để B thành R." },
    { move: "B'", finger: "LR", also: ["RR"], how: "Ngón áp út trái ở mặt sau, đẩy mép trái của lớp sau lên." },
    { move: "B2", finger: "RR", also: ["LR"], how: "Hai lần đẩy liền bằng ngón áp út." },
    { move: "M", finger: "LR", also: ["RR"],
      how: "Lớp giữa theo chiều L: ở mặt trước nó đi xuống. Ngón áp út đẩy mặt sau của lớp giữa lên." },
    { move: "M'", finger: "RR", also: ["LR"],
      how: "Lớp giữa đi lên ở mặt trước. Ngón áp út phải ở mặt dưới, sát mặt sau, gạt lớp giữa về phía trước." },
    { move: "M2", finger: "RR", also: ["LR"], how: "Hai cú gạt liền bằng ngón áp út (áp út rồi ngón giữa)." },
  ];

  /**
   * The sequences, easiest first. `order`: repeat it that many times and the cube is back
   * where it started — a built-in check when practising on a real cube. `lastLayer`:
   * only the top layer changes.
   */
  const SEQUENCES = [
    { id: "sexy", name: "Sexy move", alg: "R U R' U'", fingers: ["RW", "RI", "RW", "LI"], order: 6, level: 1,
      use: "Có mặt khắp nơi: chèn góc F2L, OLL, PLL. Chuỗi đầu tiên ai cũng luyện.",
      tip: "Tay phải chỉ gập cổ tay; U bằng trỏ phải, U' bằng trỏ trái — hai tay thay phiên nhau." },
    { id: "reverse", name: "Sexy ngược", alg: "U R U' R'", fingers: ["RI", "RW", "LI", "RW"], order: 6, level: 1,
      use: "Chèn cặp F2L ở khe phải-trước.",
      tip: "Bắt đầu bằng cú búng, rồi cổ tay. Giữ nhịp như sexy move." },
    { id: "left", name: "Sexy tay trái", alg: "L' U' L U", fingers: ["LW", "LI", "LW", "RI"], order: 6, level: 1,
      use: "Bản đối xứng cho khe bên trái — tay trái cũng phải nhanh.",
      tip: "Đổi vai: tay trái gập cổ tay, U' bằng trỏ trái, U bằng trỏ phải." },
    { id: "sledge", name: "Sledgehammer", alg: "R' F R F'", fingers: ["RW", "RI", "RW", "RT"], order: 6, level: 1,
      use: "Một nửa của nhiều OLL; chèn cạnh F2L.",
      tip: "Sau R', ngón trỏ phải nằm sẵn ở mép phải mặt trước: đẩy xuống là F. F' bằng ngón cái phải." },
    { id: "dtwist", name: "Xoay góc R' D' R D", alg: "R' D' R D", fingers: ["RW", "RR", "RW", "LR"], order: 6, level: 1,
      use: "Lớp cuối kiểu người mới: xoay từng góc cho đúng màu.",
      tip: "D' bằng áp út phải, D bằng áp út trái — luyện ngón áp út, thứ ít khi được dùng." },
    { id: "sune", name: "Sune", alg: "R U R' U R U2 R'", fingers: ["RW", "RI", "RW", "RI", "RW", "RIM", "RW"],
      order: 6, level: 2, lastLayer: true,
      use: "OLL 27; cũng là bước định hướng góc của người mới.",
      tip: "U2 là hai cú búng trỏ + giữa phải — không đổi tay cầm." },
    { id: "antisune", name: "Anti-Sune", alg: "R U2 R' U' R U' R'", fingers: ["RW", "RIM", "RW", "LI", "RW", "LI", "RW"],
      order: 6, level: 2, lastLayer: true,
      use: "OLL 26, gương của Sune.", tip: "U' bằng trỏ trái, hai lần; cổ tay phải về vị trí cũ giữa các lần." },
    { id: "oll45", name: "OLL 45 (F sexy F')", alg: "F R U R' U' F'", fingers: ["RI", "RW", "RI", "RW", "LI", "RT"],
      order: 6, level: 2, lastLayer: true,
      use: "Định hướng cạnh (chữ thập vàng) của người mới; OLL 45.",
      tip: "Sexy move kẹp giữa F và F'. F đầu bằng trỏ phải, F' cuối bằng ngón cái phải." },
    { id: "tperm", name: "T-perm", alg: "R U R' U' R' F R2 U' R' U' R U R' F'",
      fingers: ["RW", "RI", "RW", "LI", "RW", "RI", "RW", "LI", "RW", "LI", "RW", "RI", "RW", "RT"],
      order: 2, level: 3, lastLayer: true,
      use: "PLL hay gặp, và là chuỗi đo tốc độ quen thuộc (người nhanh làm dưới 1 giây).",
      tip: "Sexy move, rồi R' F R2 (cổ tay về lại), U' R' U' bằng trỏ trái, kết thúc R U R' F'." },
    { id: "jperm", name: "J-perm (Jb)", alg: "R U R' F' R U R' U' R' F R2 U' R' U'",
      fingers: ["RW", "RI", "RW", "RT", "RW", "RI", "RW", "LI", "RW", "RI", "RW", "LI", "RW", "LI"],
      order: 2, level: 3, lastLayer: true,
      use: "PLL đổi hai góc kề nhau và hai cạnh.", tip: "Nửa sau giống T-perm: R' F R2 U' R', thêm U' cuối để các viên về đúng chỗ." },
    { id: "yperm", name: "Y-perm", alg: "F R U' R' U' R U R' F' R U R' U' R' F R F'",
      fingers: ["RI", "RW", "LI", "RW", "LI", "RW", "RI", "RW", "RT", "RW", "RI", "RW", "LI", "RW", "RI", "RW", "RT"],
      order: 2, level: 3, lastLayer: true,
      use: "PLL đổi hai góc chéo nhau.", tip: "Hai nửa: F (R U' R' U') (R U R') F', rồi sexy + sledgehammer." },
    { id: "uperm", name: "U-perm (Ua)", alg: "R U' R U R U R U' R' U' R2",
      fingers: ["RW", "LI", "RW", "RI", "RW", "RI", "RW", "LI", "RW", "LI", "RW"],
      order: 3, level: 3, lastLayer: true,
      use: "PLL xoay vòng 3 cạnh, chỉ R và U: luyện tay phải và hai ngón trỏ.",
      tip: "Nhịp R–U đều tay; U bằng trỏ phải, U' bằng trỏ trái." },
    { id: "hperm", name: "H-perm", alg: "M2 U M2 U2 M2 U M2", fingers: ["RR", "RI", "RR", "RIM", "RR", "RI", "RR"],
      order: 2, level: 3, lastLayer: true,
      use: "PLL đổi hai cặp cạnh đối diện; luyện lớp giữa M.",
      tip: "M2 là hai cú gạt của áp út (rồi ngón giữa) ở mặt dưới-sau; tay phải không rời khối." },
  ];

  /** Speed levels in turns per second (`min` inclusive). */
  const LEVELS = [
    { min: 0, name: "Làm quen", goal: "Đúng ngón, không nhìn tay. Chậm cũng được: đúng trước, nhanh sau." },
    { min: 2, name: "Đều tay", goal: "Không dừng giữa các nước. Theo máy đếm nhịp, tăng dần tốc độ." },
    { min: 4, name: "Trôi chảy", goal: "Tay nhớ công thức; mắt rảnh để nhìn trước bước sau." },
    { min: 6, name: "Nhanh", goal: "Bớt đổi tay cầm; nước sau bắt đầu khi nước trước sắp xong." },
    { min: 9, name: "Rất nhanh", goal: "Tầm của người giải thi đấu ở các chuỗi quen tay." },
  ];

  /** How the fingers work together. */
  const COORDINATION = [
    ["Cầm chuẩn (home grip)", "Hai ngón cái ở mặt trước, khoảng hàng giữa–dưới; hai ngón trỏ đặt nhẹ trên mặt " +
      "trên, gần hai góc phía trước; ngón giữa, áp út, út đỡ mặt sau. Cầm bằng đầu ngón, không bóp bằng lòng bàn tay."],
    ["Một tay xoay, một tay giữ", "Khi tay phải gập cổ tay làm R, tay trái chỉ giữ khối; khi trỏ trái búng U', " +
      "tay phải giữ. Không bao giờ hai tay cùng giằng co một khối."],
    ["Búng, đừng đẩy", "U là một cú búng ngắn bằng đầu ngón trỏ, rồi ngón trở về chỗ cũ ngay. Ngón chưa về " +
      "thì nước sau phải chờ."],
    ["Luân phiên hai tay", "Trong R U R' U', U bằng trỏ phải, U' bằng trỏ trái: ngón này búng khi ngón kia " +
      "đang trở về. Hai cú búng liền nhau bằng cùng một ngón là chỗ chậm nhất."],
    ["Chọn ngón theo vị trí tay", "Sau R, ngón trỏ phải nằm sẵn ở mép phải mặt trước — F bằng trỏ phải là " +
      "tự nhiên. Ngón nào đang ở gần lớp cần xoay thì dùng ngón đó, đỡ phải đổi tay cầm (regrip)."],
    ["Nhẹ tay, cổ tay thả lỏng", "Xoay vừa đủ ¼ vòng; nam châm tự kéo lớp vào rãnh. Gồng tay là nhanh mỏi và chậm."],
    ["Đều trước, nhanh sau", "Chậm mà không dừng nhanh hơn nhanh–dừng–nhanh. Máy đếm nhịp dạy điều đó."],
    ["Nhìn trước (look-ahead)", "Khi tay đang làm một chuỗi quen, mắt đi tìm bước tiếp theo. Tay càng tự động, " +
      "mắt càng rảnh."],
  ];

  /** The training plan, from the first week to using the tricks in real solves. */
  const PLAN = [
    ["1. Đúng ngón", "Mỗi nước đơn 20 lần (bấm “Xem” để thấy chiều xoay). Các chuỗi mức 1 ở 60 nước/phút " +
      "(1 nước/giây). Mục tiêu: làm đúng mà không nhìn tay."],
    ["2. Theo nhịp", "Chọn chuỗi, bật máy đếm nhịp, làm theo trên khối thật — mỗi tiếng tích một nước. Hết " +
      "lượt, tự chấm: “dư sức” thì lần sau nhanh hơn 10 %, “gượng” thì giữ, “rớt nhịp” thì chậm lại. Khi chuỗi " +
      "đã thuộc tay, đổi sang “Chuỗi/phút”: mỗi tiếng tích là cả chuỗi, để luyện làm chuỗi liền một hơi."],
    ["3. Bấm giờ", "Làm chuỗi nhiều lần liền (mặc định đúng số lần để khối trở về như cũ), đo số nước mỗi giây " +
      "(TPS). Ghi lại kỷ lục, so tuần này với tuần trước."],
    ["4. Đưa vào lúc giải", "Giải chậm mà không dừng (slow solve), dùng đúng các ngón đã luyện. Gặp chỗ phải " +
      "đổi tay cầm, ghi lại và tìm cách ngón khác."],
    ["Thói quen", "10–15 phút mỗi ngày tốt hơn 2 giờ mỗi tuần. Tay mỏi hoặc đau thì nghỉ. Học chuỗi mới thì " +
      "quay về tốc độ chậm."],
  ];

  /** The moves of an algorithm, as tokens. */
  function tokens(alg) { return alg.trim().split(/\s+/).filter(Boolean); }

  /** Each move of a sequence with its finger code and name. */
  function fingering(seq) {
    return tokens(seq.alg).map((move, i) => ({ move, finger: seq.fingers[i], label: FINGERS[seq.fingers[i]] }));
  }

  /** Times (ms) of `n` metronome beats at `bpm`, starting at `start`. */
  function beatTimes(bpm, n, start = 0) {
    const gap = 60000 / bpm;
    return Array.from({ length: n }, (_, i) => Math.round(start + i * gap));
  }

  /** Turns per second for `reps` runs of a `moves`-move sequence in `ms` milliseconds. */
  function tps(moves, reps, ms) {
    if (!(ms > 0)) return 0;
    return Math.round((moves * reps) / (ms / 1000) * 100) / 100;
  }

  const MIN_BPM = 40, MAX_BPM = 500;          // moves a minute: 0.67 to 8.3 turns a second
  /**
   * The tempo for the next round. "clean" (easy): about 10 % faster. "ok" (made it,
   * with effort): the same, until it is easy. "lost" (fell off the beat): 10 % slower.
   */
  function nextBpm(bpm, verdict) {
    if (verdict === "clean") return Math.min(MAX_BPM, Math.max(bpm + 5, Math.round(bpm * 1.1)));
    if (verdict === "lost") return Math.max(MIN_BPM, Math.round(bpm * 0.9));
    return bpm;
  }

  /*
   * Two ways to count the tempo. "move": a click on every move (moves a minute), the
   * way to learn a sequence evenly. "seq": one click per whole sequence (sequences a
   * minute), the moves spread evenly in between: the learner times the sequence as a
   * whole, the way it is executed once it is in the fingers. Both are the same speed
   * underneath: the record and nextBpm always count moves a minute.
   */
  const UNITS = { move: "Nước/phút — mỗi nhịp một nước", seq: "Chuỗi/phút — mỗi nhịp cả chuỗi" };
  function tempoRange(unit, n) {
    if (unit !== "seq") return { min: MIN_BPM, max: MAX_BPM, step: 5 };
    return { min: Math.max(1, Math.ceil(MIN_BPM / n)), max: Math.floor(MAX_BPM / n), step: 1 };
  }
  /** Moves a minute of a tempo `value` in `unit`, for an n-move sequence. */
  function movesPerMin(value, unit, n) { return unit === "seq" ? value * n : value; }
  /** The tempo in `unit` closest to `mpm` moves a minute, within that unit's range. */
  function tempoIn(mpm, unit, n) {
    const r = tempoRange(unit, n), v = Math.round(unit === "seq" ? mpm / n : mpm);
    return Math.min(r.max, Math.max(r.min, v));
  }
  /**
   * The next round's tempo in the learner's unit. Counted in sequences a minute, 10 %
   * can round back to the same number (3 T-perms a minute: 42 -> 47 moves = 3.4), so a
   * "clean" round always gains at least one step and a "lost" one loses one.
   */
  function nextTempo(value, unit, n, verdict) {
    if (unit !== "seq") return nextBpm(value, verdict);
    const r = tempoRange(unit, n);
    let next = tempoIn(nextBpm(value * n, verdict), unit, n);
    if (verdict === "clean" && next <= value) next = Math.min(r.max, value + 1);
    if (verdict === "lost" && next >= value) next = Math.max(r.min, value - 1);
    return next;
  }

  /**
   * The timeline of a drill: `reps` runs of an n-move sequence at `value` in `unit`.
   * events: {t (ms from the start), click ("lead" | "accent" | "beat" | null), k (move
   * index, -1 during the countdown), rep (1-based), count (3, 2, 1 during the countdown)};
   * end: when the last beat is over.
   *
   * Every drill starts with the same countdown, "3, 2, 1", one count a second, whatever
   * the tempo: time to put the hands on the cube; the first move comes one second after
   * "1". (A count-in at the tempo would be a blur at 500 moves a minute, and 8 seconds
   * long at 15 sequences a minute.)
   */
  const COUNTDOWN = 3, COUNT_MS = 1000;
  function drillSchedule(value, unit, n, reps) {
    const gap = 60000 / value, seq = unit === "seq", start = COUNTDOWN * COUNT_MS;
    const events = [];
    for (let i = 0; i < COUNTDOWN; i++) events.push({ t: i * COUNT_MS, click: "lead", k: -1, rep: 0, count: COUNTDOWN - i });
    for (let r = 0; r < reps; r++) {
      for (let k = 0; k < n; k++) {
        const beat = seq ? r + k / n : r * n + k;
        events.push({ t: Math.round(start + beat * gap), click: k === 0 ? "accent" : seq ? null : "beat", k, rep: r + 1 });
      }
    }
    return { events, end: Math.round(start + (seq ? reps : reps * n) * gap) };
  }

  /** The level of a speed in turns per second. */
  function levelOf(t) {
    let out = LEVELS[0];
    for (const lv of LEVELS) if (t >= lv.min) out = lv;
    return out;
  }

  /**
   * The learner's record after one practice round (a new object; the old one is kept):
   * per sequence, the tempo to use next, the best TPS and the number of rounds.
   */
  function recordSession(store, id, { bpm, verdict, tps: speed }) {
    const old = store[id] || { bpm, best: 0, sessions: 0 };
    return { ...store, [id]: { bpm: nextBpm(bpm, verdict), best: Math.max(old.best, speed || 0), sessions: old.sessions + 1 } };
  }

  return { FINGERS, MOVES, SEQUENCES, LEVELS, COORDINATION, PLAN, MIN_BPM, MAX_BPM,
           UNITS, tokens, fingering, beatTimes, tps, nextBpm, levelOf, recordSession,
           tempoRange, movesPerMin, tempoIn, nextTempo, drillSchedule };
})();

if (typeof module !== "undefined") module.exports = FingerTricks;
