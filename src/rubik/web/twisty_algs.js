/*
 * twisty_algs.js — the algorithm library of every puzzle but the 3x3 ("Công thức" tab).
 *
 * As on the 3x3, a case is shown by its picture, and the picture is never drawn by
 * hand: it is the solved puzzle with the *inverse* of the algorithm applied, so it can
 * not disagree with the algorithm. Each puzzle lists the stages of its usual beginner
 * method, each stage one or more sets of cases.
 *
 * Every set states what its algorithms must leave alone (`keep`: a test on a sticker's
 * place and on the piece that belongs there), and every case how many pieces it
 * changes (`changes`: number of pieces by their number of stickers, e.g. {3: 2} = two
 * corners of a cube). tests/test_twisty_algs.py checks both on the geometric model,
 * by colour: on a 4x4 two centres of one colour may trade places unnoticed, exactly
 * as on the real puzzle. Where the cases were *found* rather than copied (Pyraminx,
 * Skewb), a breadth-first search listed every state the stage can be in and kept the
 * shortest algorithm of each, up to turning the whole puzzle: the tests check that
 * the cases are all different and that none is missing.
 *
 * A set may also say which pieces its pictures show (`show`, by home piece): the
 * others are grey, as the 3x3's F2L pictures hide the last layer.
 *
 * The Mirror cube is a 3x3 mechanism: it shows the 3x3's library (`fromCube3`).
 *
 * DOM-free: a classic script (global `TwistyAlgs`) for the page, a module for Node.
 */
"use strict";

const TwistyAlgs = (() => {
  const T = (typeof Twisty !== "undefined") ? Twisty : require("./twisty.js");
  const { dot, matVec } = T;

  // -- what a sticker or a piece is, in the solved puzzle -------------------------------------
  const top = (y) => (loc, piece) => piece.center[1] > y;          // the pieces of the top layer
  const notTop = (y) => (loc, piece) => piece.center[1] <= y;
  const colours = (piece) => piece.faces.filter((f) => f.color).map((f) => f.color);

  // Square-1 shows "(1,0) / (-1,-1) /..."; its tokens are "U D-3 / ...".
  const SQ1_NOTE = "Số trong ngoặc: (lớp trên, lớp dưới), mỗi nấc 30°. “/”: xoay nửa bên phải 180°.";

  const ALGS = {
    "222": {
      view: [1, 1.25, 1.5],
      stages: [
        { id: "L1", title: "Lớp đầu",
          lead: "Lớp đầu: đưa từng góc từ tầng trên xuống chỗ trước-phải ở tầng dưới, không phá các góc đã xong. " +
                "Nhìn màu của mặt đáy trên viên góc: nó hướng sang phải, ra trước hay lên trên?",
          sets: [{ name: "Chèn góc", keep: (loc, p) => p.center[1] < 0 && !(p.center[0] > 0 && p.center[2] > 0),
                   show: (p) => p.center[1] < 0, cases: [
            { name: "Màu đáy bên phải", alg: "R U R'", changes: null,
              hint: "Góc ở tầng trên, ngay trên chỗ của nó; màu đáy nhìn sang phải." },
            { name: "Màu đáy phía trước", alg: "F' U' F", changes: null,
              hint: "Góc ở tầng trên, ngay trên chỗ của nó; màu đáy nhìn ra trước." },
            { name: "Màu đáy nhìn lên", alg: "R U2 R' U' R U R'", changes: null,
              hint: "Góc ở tầng trên, màu đáy nhìn lên: xoay ra ngoài trước rồi mới chèn." },
            { name: "Trong chỗ, xoay sai (1)", alg: "R U' R' U R U' R'", changes: null,
              hint: "Góc đã ở đúng chỗ nhưng màu đáy nhìn ra trước: lấy ra rồi chèn lại." },
            { name: "Trong chỗ, xoay sai (2)", alg: "R U R' U' R U R'", changes: null,
              hint: "Góc đã ở đúng chỗ nhưng màu đáy nhìn sang phải: lấy ra rồi chèn lại." },
          ] }] },
        { id: "OLL", title: "OLL",
          lead: "Định hướng lớp cuối: làm mặt trên một màu, góc ở đâu cũng được. 7 ca — chính là OLL góc của 3x3. " +
                "Đếm số ô cùng màu mặt trên đang nhìn lên: 1 (Sune, Anti-Sune), 0 (H, Pi) hay 2 (U, T, L).",
          sets: [{ name: "Định hướng góc", keep: notTop(0), auf: "U", orient: true, cases: [
            { name: "Sune", alg: "R U R' U R U2 R'", up: 1, hint: "Một ô nhìn lên; ba góc kia xoay cùng một chiều." },
            { name: "Anti-Sune", alg: "R U2 R' U' R U' R'", up: 1, hint: "Một ô nhìn lên; ba góc kia xoay theo chiều ngược Sune." },
            { name: "H", alg: "R2 U2 R U2 R2", up: 0, hint: "Không ô nào nhìn lên; hai cặp “đèn pha” ở hai mặt đối diện." },
            { name: "Pi", alg: "R U2 R2 U' R2 U' R2 U2 R", up: 0, hint: "Không ô nào nhìn lên; chỉ một cặp đèn pha." },
            { name: "U", alg: "R2 D R' U2 R D' R' U2 R'", up: 2, hint: "Hai ô kề nhau nhìn lên; hai góc kia là một cặp đèn pha." },
            { name: "T", alg: "R U R' U' R' F R F'", up: 2, hint: "Hai ô kề nhau nhìn lên; hai góc kia nhìn ra hai phía đối diện." },
            { name: "L", alg: "F R U' R' U' R U R' F'", up: 2, hint: "Hai ô chéo nhau nhìn lên (hình chiếc nơ)." },
          ] }] },
        { id: "PLL", title: "PLL",
          lead: "Hoán vị lớp cuối: chỉ còn đổi chỗ các góc. Có đèn pha (hai ô cùng màu kề nhau ở một mặt bên) thì " +
                "đổi hai góc kề, cầm đèn pha ở bên trái; không có thì đổi hai góc chéo.",
          sets: [{ name: "Hoán vị góc", keep: notTop(0), cases: [
            { name: "Đổi 2 góc kề", alg: "R U2 R' U' R U2 L' U R' U' L", changes: { 3: 2 },
              hint: "Có một cặp đèn pha: cầm nó ở bên trái; hai góc bên phải đổi chỗ cho nhau." },
            { name: "Đổi 2 góc chéo", alg: "F R U' R' U' R U R' F' R U R' U' R' F R F'", changes: { 3: 2 },
              hint: "Không có đèn pha nào: hai góc chéo nhau đổi chỗ." },
          ] }] },
      ],
    },

    "444": {
      view: [1, 1.25, 1.5],
      stages: [
        { id: "edges", title: "Ghép cạnh",
          lead: "Sau khi ghép tâm, ghép từng cặp “cánh” thành cạnh. Hai nửa cùng màu nằm ở F và R: hạ lớp trong, " +
                "thay một cạnh đã ghép bằng cạnh chưa ghép, rồi trả lớp trong về — tâm không bị phá.",
          sets: [{ name: "Ghép một cặp", keep: (loc, p) => colours(p).length === 1, cases: [
            { name: "Lật – thay", alg: "Uw' R U R' F R' F' R Uw", changes: null,
              hint: "Cạnh ở FR đã ghép được đưa lên tầng trên và lật, một cạnh chưa ghép từ tầng trên vào thay — " +
                    "giữ nguyên mọi tâm." },
          ] }] },
        { id: "parity", title: "Parity",
          lead: "Parity: tình huống không có trên 3x3, vì lớp trong xoay được ¼ vòng một mình. Gặp lúc làm OLL (một " +
                "cạnh bị lật) hoặc PLL (hai cạnh đổi chỗ). Hai công thức này chỉ đụng tới tầng trên.",
          sets: [{ name: "Parity", keep: notTop(0.75), cases: [
            // Inner slices (2R, 2L, 2U) and half turns of faces only: nothing else moves for good.
            { name: "OLL parity", alg: "2R2 B2 U2 2L U2 2R' U2 2R U2 F2 2R F2 2L' B2 2R2", changes: { 2: 2 },
              hint: "Một cạnh ở tầng trên bị lật (hai nửa của nó đổi chỗ) — điều không thể có trên 3x3." },
            { name: "PLL parity", alg: "2R2 U2 2R2 Uw2 2R2 2U2", changes: { 2: 4 },
              hint: "Hai cạnh đối diện ở tầng trên đổi chỗ cho nhau, góc vẫn đúng." },
          ] }] },
      ],
    },

    "555": {
      view: [1, 1.25, 1.5],
      stages: [
        { id: "centres", title: "Tâm",
          lead: "Tâm trắng, tâm vàng, rồi 4 mặt bên; phần lớn làm bằng trực giác: hạ lớp trong, xoay mặt, nâng lớp " +
                "trong lên. Mấy viên cuối của một mặt cần commutator: đổi vòng 3 viên tâm, không đụng gì khác. Tâm " +
                "chéo (ở góc) dùng lớp 2R, tâm cạnh (kề tâm giữa) dùng lớp giữa 3R.",
          sets: [{ name: "Đổi vòng 3 tâm", keep: (loc, p) => colours(p).length > 1, cases: [
            { name: "Tâm chéo", alg: "2R U' 2L' U 2R' U' 2L U", changes: { 1: 2 },
              hint: "[2R, U' 2L' U]: ba tâm chéo xoay vòng — một ở mặt trên, hai ở mặt trước: một viên trước lên " +
                    "trên, viên trên xuống trước. Mọi viên khác đứng yên." },
            { name: "Tâm cạnh", alg: "3R U' 2L' U 3R' U' 2L U", changes: { 1: 2 },
              hint: "[3R, U' 2L' U]: như trên với tâm cạnh. 3R là lớp chính giữa; nó đi rồi về, tâm giữa không đổi." },
          ] }] },
        { id: "edges", title: "Ghép cạnh",
          lead: "Mỗi cạnh có 3 viên: cạnh giữa và hai cánh. Ghép từng cánh vào cạnh giữa cùng màu, không phá tâm.",
          sets: [{ name: "Ghép cánh", keep: (loc, p) => colours(p).length === 1, cases: [
            { name: "Lật – thay", alg: "Uw' R U R' F R' F' R Uw", changes: null,
              hint: "Như 4x4: hạ hai lớp trên, thay cạnh vừa ghép ở FR bằng một cạnh chưa ghép từ tầng trên, nâng " +
                    "hai lớp lên — giữ nguyên mọi tâm." },
            { name: "Đổi vòng 3 cánh", alg: "2R U R' U' 2R' U R U'", changes: { 2: 3 },
              hint: "[2R, U R' U']: ba cánh xoay vòng, mọi viên khác đứng yên — dùng cho hai cạnh cuối." },
          ] }] },
        { id: "parity", title: "Parity",
          lead: "Sau khi ghép cạnh, khối 5x5 là một khối 3x3 lớn: giải như 3x3 (tab 3x3). Có thể gặp một cạnh mà " +
                "hai cánh đổi chỗ cho nhau (“parity cánh”): công thức OLL parity của 4x4, chỉ với lớp trong.",
          sets: [{ name: "Parity cánh", keep: notTop(0.9), cases: [
            { name: "Hai cánh đổi chỗ", alg: "2R2 B2 U2 2L U2 2R' U2 2R U2 F2 2R F2 2L' B2 2R2", changes: { 2: 2 },
              hint: "Cạnh UF: hai cánh đổi chỗ cho nhau, cạnh giữa và mọi viên khác đứng yên." },
          ] }] },
      ],
    },

    pyraminx: {
      view: [0, 1, 0.45],
      stages: [
        { id: "L3E", title: "Lớp trên",
          lead: "Sau khi chỉnh 4 chóp và làm xong mặt đáy, chỉ còn 3 cạnh quanh đỉnh trên. Máy duyệt BFS mọi trạng " +
                "thái của chúng (11), gom theo phép xoay cả khối quanh đỉnh trên: đúng 5 ca, mỗi ca 6 – 8 nước.",
          sets: [{ name: "3 cạnh cuối", keep: (loc, p) => !(colours(p).length === 2 && p.center[1] > 0), cases: [
            { name: "Xoay vòng ↺", alg: "R U R' U R U R'", changes: { 2: 3 },
              hint: "Ba cạnh nằm đúng chiều nhưng sai chỗ: xoay vòng ngược chiều kim đồng hồ (nhìn từ trên xuống). " +
                    "Ca đối xứng: cầm khối hướng nào cũng như nhau." },
            { name: "Xoay vòng ↻", alg: "R U' R' U' R U' R'", changes: { 2: 3 },
              hint: "Như trên, xoay vòng theo chiều kim đồng hồ." },
            { name: "Xoay vòng ↺, hai cạnh lật", alg: "L R U R' U' L'", changes: { 2: 3 },
              hint: "Ba cạnh xoay vòng ngược chiều kim đồng hồ, và nhìn như có hai cạnh bị lật. Cầm cạnh “đúng chiều” ở phía sau." },
            { name: "Xoay vòng ↻, hai cạnh lật", alg: "L U R U' R' L'", changes: { 2: 3 },
              hint: "Ba cạnh xoay vòng theo chiều kim đồng hồ, nhìn như có hai cạnh bị lật." },
            { name: "Lật 2 cạnh", alg: "L U' R U R' U L' U'", changes: { 2: 2 },
              hint: "Ba cạnh đúng chỗ, hai cạnh bị lật." },
          ] }] },
      ],
    },

    skewb: {
      view: [1, -0.9, 1.5],
      stages: [
        { id: "corners", title: "Góc",
          lead: "Mặt đầu (trên) xong thì 4 góc dưới luôn ở đúng chỗ — chỉ có thể bị xoay. Máy tìm được đúng 2 ca " +
                "(sai khác một lần xoay cả khối). Công thức xáo các tâm: bước sau sẽ sửa. Hình nhìn từ dưới lên.",
          sets: [{ name: "Xoay góc dưới", keep: (loc, p) => colours(p).includes("U"), cases: [
            { name: "Hai góc", alg: "R' U L R' L' U' R'", changes: null,
              hint: "Hai góc đối diện nhau ở tầng dưới bị xoay, ngược chiều nhau." },
            { name: "Bốn góc", alg: "U' L U R'", changes: null,
              hint: "Cả bốn góc tầng dưới bị xoay: hai góc kề nhau một chiều, hai góc kia chiều ngược lại." },
          ] }] },
        { id: "centres", title: "Tâm",
          lead: "Mọi góc đã đúng, chỉ còn đổi chỗ 5 tâm. Máy duyệt BFS: 59 trạng thái, gom lại theo phép xoay cả khối " +
                "quanh trục trên–dưới còn 16 ca, mỗi ca 8 – 10 nước. Hình nhìn từ dưới lên.",
          sets: [{ name: "Đổi chỗ tâm", keep: (loc, p) => colours(p).length === 3, cases: [
            { group: "3 tâm xoay vòng", name: "T1", alg: "B R B' L' U R U' R'", changes: { 1: 3 },
              hint: "Ba tâm xung quanh (sau, phải, trước) xoay vòng." },
            { group: "3 tâm xoay vòng", name: "T2", alg: "U R L' B' U B U' R'", changes: { 1: 3 },
              hint: "Ba tâm xung quanh (trái, trước, phải) xoay vòng." },
            { group: "3 tâm xoay vòng", name: "T3", alg: "B' L B L' U' L U R'", changes: { 1: 3 },
              hint: "Hai tâm đối diện (trái, phải) và tâm dưới xoay vòng." },
            { group: "3 tâm xoay vòng", name: "T4", alg: "R' U B' U' B L R' U' R'", changes: { 1: 3 },
              hint: "Hai tâm kề nhau (trái, trước) và tâm dưới xoay vòng." },
            { group: "3 tâm xoay vòng", name: "T5", alg: "R B R B' L' U R U' R", changes: { 1: 3 },
              hint: "Hai tâm kề nhau (trước, phải) và tâm dưới xoay vòng, chiều ngược T4." },
            { group: "Hai cặp đổi chỗ", name: "Đ1", alg: "L' R L R U R' U' R'", changes: { 1: 4 },
              hint: "Trái ↔ phải và dưới ↔ sau." },
            { group: "Hai cặp đổi chỗ", name: "Đ2", alg: "L' R' L R U R U' R'", changes: { 1: 4 },
              hint: "Trái ↔ dưới và sau ↔ phải." },
            { group: "Hai cặp đổi chỗ", name: "Đ3", alg: "L U' L R U' L U' R'", changes: { 1: 4 },
              hint: "Trái ↔ dưới và trước ↔ phải." },
            { group: "Hai cặp đổi chỗ", name: "Đ4", alg: "B' U B' U R B' L R'", changes: { 1: 4 },
              hint: "Trái ↔ phải và sau ↔ trước: bốn tâm xung quanh đổi chéo." },
            { group: "Hai cặp đổi chỗ", name: "Đ5", alg: "R' L B R B' L' R' L' R'", changes: { 1: 4 },
              hint: "Trái ↔ sau và trước ↔ phải: bốn tâm xung quanh đổi với tâm kề." },
            { group: "5 tâm xoay vòng", name: "V1", alg: "L U' L U L R' U R' U' R'", changes: { 1: 5 },
              hint: "Cả năm tâm (trừ tâm trên) xoay vòng." },
            { group: "5 tâm xoay vòng", name: "V2", alg: "B' R U' R B R U' L U' R'", changes: { 1: 5 },
              hint: "Cả năm tâm (trừ tâm trên) xoay vòng." },
            { group: "5 tâm xoay vòng", name: "V3", alg: "B R U L' U R' B' R' U R'", changes: { 1: 5 },
              hint: "Cả năm tâm (trừ tâm trên) xoay vòng." },
            { group: "5 tâm xoay vòng", name: "V4", alg: "R L' U' L' U L' R U R U'", changes: { 1: 5 },
              hint: "Cả năm tâm (trừ tâm trên) xoay vòng." },
            { group: "5 tâm xoay vòng", name: "V5", alg: "U' B R L' U L R' B' U R'", changes: { 1: 5 },
              hint: "Cả năm tâm (trừ tâm trên) xoay vòng." },
            { group: "5 tâm xoay vòng", name: "V6", alg: "U R' U' R' L U' L U L R'", changes: { 1: 5 },
              hint: "Cả năm tâm (trừ tâm trên) xoay vòng." },
          ] }] },
      ],
    },

    megaminx: {
      view: [0, 1.6, 1],
      stages: [
        { id: "EO", title: "Định hướng cạnh",
          lead: "Lớp cuối 4 bước, cách người mới học (như 4LLL của 3x3). Bước 1: cho 5 cạnh trên cùng màu mặt trên. " +
                "Có 2 hoặc 4 cạnh sai; làm công thức, xoay U, lặp lại.",
          sets: [{ name: "Định hướng cạnh", keep: notTop(1.5), cases: [
            { name: "Hai cạnh kề", alg: "F U R U' R' F'", changes: null,
              hint: "Hai cạnh sai màu nằm kề nhau: cầm chúng ở trái và sau." },
            { name: "Hai cạnh cách nhau", alg: "F R U R' U' F'", changes: null,
              hint: "Hai cạnh sai màu không kề nhau; hoặc bốn cạnh sai: làm một lần, rồi nhìn lại." },
          ] }] },
        { id: "EP", title: "Hoán vị cạnh",
          lead: "Bước 2: đưa 5 cạnh về đúng chỗ. Sune và Anti-Sune đổi vòng 3 cạnh (góc bị xáo, bước sau mới " +
                "xếp góc). Xoay U cho 2 cạnh đúng chỗ nằm ở trước và trước-trái.",
          sets: [{ name: "Đổi vòng 3 cạnh", keep: notTop(1.5), cases: [
            { name: "Sune", alg: "R U R' U R U2' R'", changes: null,
              hint: "Ba cạnh (phải, sau-phải, sau-trái) cần xoay vòng theo một chiều." },
            { name: "Anti-Sune", alg: "R U2 R' U' R U' R'", changes: null,
              hint: "Ba cạnh như Sune, xoay vòng theo chiều ngược lại." },
          ] }] },
        { id: "CP", title: "Hoán vị góc",
          lead: "Bước 3: đưa 5 góc về đúng chỗ bằng đổi vòng 3 góc — chỉ đụng tới đúng ba góc đó.",
          sets: [{ name: "Đổi vòng 3 góc", keep: notTop(1.5), cases: [
            { name: "3 góc ↻", alg: "R' U L U' R U L' U'", changes: { 3: 3 },
              hint: "Ba góc trước-trái, trước-phải, sau-phải xoay vòng; hai góc ở phía sau-trái đứng yên." },
            { name: "3 góc ↺", alg: "U L U' R' U L' U' R", changes: { 3: 3 },
              hint: "Như ca trên, xoay vòng theo chiều ngược lại." },
          ] }] },
        { id: "CO", title: "Định hướng góc",
          lead: "Bước 4: xoay từng góc tại chỗ. Cầm góc cần xoay ở trước-phải, làm (R' DR' R DR) 2 hoặc 4 lần cho " +
                "tới khi màu trên nhìn lên, xoay U đưa góc kế tiếp tới, làm tiếp. Tầng dưới tạm rối, sẽ tự lành " +
                "khi mọi góc xong.",
          sets: [{ name: "Xoay một góc", keep: (loc, p) => p.center[1] > 1.5 && !(p.center[0] > 0.3 && p.center[2] > 0.3), cases: [
            { name: "×2", alg: "R' DR' R DR R' DR' R DR", changes: null,
              hint: "Xoay góc trước-phải ⅓ vòng (tầng dưới tạm rối)." },
            { name: "×4", alg: "R' DR' R DR R' DR' R DR R' DR' R DR R' DR' R DR", changes: null,
              hint: "Xoay góc trước-phải ⅓ vòng theo chiều kia." },
          ] }] },
      ],
    },

    sq1: {
      view: [1, 1.25, 1.5],
      stages: [
        { id: "middle", title: "Lớp giữa",
          lead: "Khi khối đã vuông, lớp giữa có thể bị lệch (hai nửa tạo hình chữ L thay vì hình chữ nhật). " + SQ1_NOTE,
          sets: [{ name: "Lật lớp giữa", keep: (loc, p) => Math.abs(p.center[1]) > 0.5, cases: [
            { name: "Lớp giữa", alg: "/ U6 / U6 / U6", changes: { 3: 1 },
              hint: "Lớp trên, dưới đúng; chỉ nửa phải của lớp giữa bị lật." },
          ] }] },
        { id: "perm", title: "Hoán vị",
          lead: "Khối vuông, màu trên và dưới đã đúng mặt: còn đổi chỗ các viên. Ba công thức ngắn (4 lần “/”) do " +
                "bộ giải hai pha tìm. " + SQ1_NOTE,
          sets: [{ name: "Đổi chỗ", keep: (loc, p) => Math.abs(p.center[1]) < 0.5, cases: [
            { name: "Góc kề, trên và dưới", alg: "U3 D-4 / U D-2 / U2 D2 / U-3 / U-3 D4", changes: { 3: 4 },
              hint: "Hai góc kề nhau ở lớp trên đổi chỗ, cùng lúc với hai góc kề nhau ở lớp dưới." },
            { name: "Góc chéo, trên và dưới", alg: "D-4 / U D-5 / U2 D2 / U-3 D3 / D4", changes: { 3: 4 },
              hint: "Hai góc chéo nhau ở lớp trên đổi chỗ, cùng lúc với hai góc chéo ở lớp dưới." },
            { name: "Cạnh, trên và dưới", alg: "U D-3 / U2 D' / U D / U-3 / U' D3", changes: { 2: 4 },
              hint: "Hai cạnh kề nhau ở lớp trên đổi chỗ, cùng lúc với hai cạnh kề nhau ở lớp dưới." },
          ] }] },
        { id: "parity", title: "Parity",
          lead: "Parity: chỉ hai cạnh đổi chỗ (một hoán vị lẻ). Không công thức ngắn nào ở trên làm được — cần một " +
                "chuỗi dài, ở đây 14 lần “/”, do bộ giải hai pha tìm. " + SQ1_NOTE,
          sets: [{ name: "Parity", keep: (loc, p) => Math.abs(p.center[1]) < 0.5, cases: [
            { name: "Cạnh đối diện", alg: "/ D-3 / U4 D' / U4 D-4 / U2 D-2 / U D-4 / D3 / U3 D-5 / U2 D5 / D-3 / U3 / U D-2 / D-3 / U6 D-3 / U2 D3",
              changes: { 2: 2 }, hint: "Chỉ hai cạnh đối diện ở lớp trên đổi chỗ." },
            { name: "Cạnh kề", alg: "/ D-3 / U4 D' / U4 D-4 / U2 D-2 / U4 D' / U3 D6 / D-4 / U4 D-2 / U5 D-4 / U4 D / U5 D2 / U4 D-2 / U3 D6 / U-4 D3",
              changes: { 2: 2 }, hint: "Chỉ hai cạnh kề nhau ở lớp trên đổi chỗ." },
          ] }] },
      ],
    },

    mirror: { fromCube3: true, view: [1, 1.25, 1.5] },
  };

  /*
   * Beginner guides ("Người mới", the first button of the "Công thức" tab): the usual
   * beginner method of each puzzle, step by step, in plain words. A step may give a few
   * algorithms (each runs on the puzzle in hand) and point to the stage of the library
   * that lists its cases (`see`: a stage id; the 3x3's stages are C F O P). Where an
   * algorithm makes a claim (`keep`, as in the library), the tests check it by colour.
   */
  const bottom = (y) => (loc, piece) => piece.center[1] < y;
  const GUIDES = {
    "333": {
      lead: "Phương pháp từng lớp: 7 bước, khoảng 6 công thức. Làm xong mặt trắng thì lật khối, mặt trắng ở dưới, " +
            "mặt vàng ở trên — mọi công thức dưới đây cầm như vậy. Nước 2 là nửa vòng, ' là ngược chiều.",
      steps: [
        { title: "Dấu cộng trắng", see: "C",
          text: "Đưa 4 cạnh trắng về quanh tâm trắng, sao cho màu thứ hai của mỗi cạnh trùng với tâm mặt bên. Làm " +
                "bằng trực giác: đưa cạnh lên tầng trên, xoay U cho màu bên của nó khớp tâm mặt trước, rồi xoay " +
                "mặt trước nửa vòng để hạ nó xuống.",
          algs: [{ alg: "F2", note: "hạ cạnh ở trước-trên xuống trước-dưới" }] },
        { title: "4 góc trắng",
          text: "Tìm một góc trắng ở tầng trên, xoay U để nó nằm ngay trên chỗ của nó (trước-phải-dưới). Lặp lại " +
                "R U R' U' cho tới khi góc vào đúng chỗ, mặt trắng nhìn xuống — 1, 3 hoặc 5 lần.",
          algs: [{ alg: "R U R' U'", note: "lặp đến khi góc vào chỗ" }] },
        { title: "Tầng giữa",
          text: "Tìm một cạnh không có màu vàng ở tầng trên. Xoay U cho màu mặt trước của nó khớp tâm trước. Màu " +
                "còn lại khớp tâm bên phải thì đưa sang phải, khớp tâm bên trái thì đưa sang trái.",
          algs: [{ alg: "U R U' R' U' F' U F", note: "sang phải", keep: bottom(-0.5) },
                 { alg: "U' L' U L U F U' F'", note: "sang trái", keep: bottom(-0.5) }] },
        { title: "Dấu cộng vàng", see: "O",
          text: "Nhìn các cạnh vàng trên mặt trên: chỉ có chấm giữa → hình chữ L → đường thẳng → dấu cộng. Mỗi " +
                "lần làm công thức tiến một bước. Cầm chữ L ở góc sau-trái, đường thẳng nằm ngang.",
          algs: [{ alg: "F R U R' U' F'", keep: bottom(0.5) }] },
        { title: "Cạnh vàng về chỗ", see: "P",
          text: "Xoay U cho tới khi có cạnh khớp màu tâm mặt bên. Cầm cạnh đúng ở phía sau: ba cạnh còn lại " +
                "xoay vòng — chọn một trong hai công thức theo chiều cần xoay. Chỉ hai cạnh kề nhau đúng: làm " +
                "một lần từ bất kỳ đâu rồi tìm lại.",
          algs: [{ alg: "R U' R U R U R U' R' U' R2", note: "Ua: trái → trước → phải", keep: bottom(0.5) },
                 { alg: "R2 U R U R' U' R' U' R' U R'", note: "Ub: phải → trước → trái", keep: bottom(0.5) }] },
        { title: "Góc vàng về chỗ",
          text: "Tìm một góc đã đúng chỗ (ba màu của nó trùng ba tâm quanh nó, hướng chưa cần đúng) và cầm nó ở " +
                "trước-phải: ba góc còn lại xoay vòng. Làm lại tới khi cả bốn góc đúng chỗ; không góc nào đúng " +
                "thì làm một lần rồi tìm lại.",
          algs: [{ alg: "U R U' L' U R' U' L", note: "góc trước-phải đứng yên", keep: bottom(0.5) }] },
        { title: "Xoay góc vàng",
          text: "Cầm khối với góc cần xoay ở trước-phải-trên. Làm R' D' R D 2 hoặc 4 lần cho tới khi màu vàng " +
                "nhìn lên. Chỉ xoay U (không xoay cả khối) để đưa góc tiếp theo tới trước-phải. Tầng dưới tạm " +
                "rối, sẽ tự lành khi góc cuối xong.",
          algs: [{ alg: "R' D' R D", note: "lặp 2 hoặc 4 lần cho mỗi góc" }] },
      ],
    },
    "222": {
      lead: "Ba bước, ba công thức: lớp đầu, mặt vàng, rồi đổi chỗ góc. Làm xong lớp đầu thì lật khối, lớp đầu ở dưới.",
      steps: [
        { title: "Lớp đầu", see: "L1",
          text: "Chọn một màu (trắng) làm mặt dưới. Đưa từng góc trắng lên tầng trên, ngay trên chỗ của nó " +
                "(trước-phải-dưới), rồi lặp R U R' U' cho tới khi nó vào đúng chỗ, màu trắng nhìn xuống.",
          algs: [{ alg: "R U R' U'", note: "lặp đến khi góc vào chỗ" }] },
        { title: "Mặt vàng", see: "OLL",
          text: "Đếm số ô vàng nhìn lên. Đúng một ô: cầm nó ở trước-trái, làm Sune. Không hoặc hai ô: xoay U cho " +
                "góc trước-trái có màu vàng nhìn sang trái, làm Sune; lặp lại tới khi mặt trên vàng hết.",
          algs: [{ alg: "R U R' U R U2 R'", note: "Sune", keep: bottom(0) }] },
        { title: "Đổi chỗ góc", see: "PLL",
          text: "Tìm “đèn pha”: hai ô cùng màu kề nhau ở tầng trên của một mặt bên. Cầm đèn pha ở bên trái và làm " +
                "công thức: hai góc bên phải đổi chỗ. Không có đèn pha: làm một lần từ bất kỳ đâu, sẽ có. Cuối " +
                "cùng xoay U cho khớp.",
          algs: [{ alg: "R U2 R' U' R U2 L' U R' U' L", note: "đèn pha ở bên trái", keep: bottom(0), changes: { 3: 2 } }] },
      ],
    },
    "444": {
      lead: "Phương pháp rút gọn: ghép tâm, ghép cạnh để 4x4 thành một khối 3x3 lớn, rồi giải như 3x3.",
      steps: [
        { title: "Tâm trắng và vàng",
          text: "Ghép 4 tâm trắng thành một khối 2x2: ghép từng cặp thành “thanh”, đưa thanh vào mặt trắng bằng " +
                "lớp trong — hạ lớp trong, xoay mặt cho thanh đổi chỗ, nâng lớp trong lên. Làm tâm vàng ở mặt đối diện." },
        { title: "4 tâm còn lại",
          text: "Nhớ thứ tự màu quanh khối như trên 3x3. Ghép từng mặt như trên; ưu tiên các nước 2U, 2D và xoay " +
                "mặt ngoài để không đưa tâm trắng, vàng ra khỏi chỗ." },
        { title: "Ghép cạnh", see: "edges",
          text: "Đặt một cạnh đã ghép đủ hai nửa ở FR, đưa hai nửa còn đang tách vào đúng chỗ rồi làm công thức: " +
                "cặp mới được ghép mà tâm không bị phá. Lặp lại cho đủ 12 cạnh.",
          algs: [{ alg: "Uw' R U R' F R' F' R Uw", keep: (loc, p) => colours(p).length === 1 }] },
        { title: "Giải như 3x3",
          text: "Từ đây chỉ xoay các mặt ngoài (U R F D L B): khối 2x2 tâm là tâm, cặp cạnh là cạnh. Làm đúng " +
                "các bước của 3x3 (chọn tab 3x3 → Công thức → Người mới)." },
        { title: "Parity", see: "parity",
          text: "Có thể gặp hai tình huống không có trên 3x3: một cạnh bị lật lúc làm mặt vàng (OLL parity), hoặc " +
                "hai cạnh đối diện cần đổi chỗ ở bước cuối (PLL parity). Mỗi trường hợp có một công thức.",
          algs: [{ alg: "2R2 B2 U2 2L U2 2R' U2 2R U2 F2 2R F2 2L' B2 2R2", note: "OLL parity: lật cạnh UF", keep: notTop(0.75) },
                 { alg: "2R2 U2 2R2 Uw2 2R2 2U2", note: "PLL parity: đổi UF và UB", keep: notTop(0.75) }] },
      ],
    },
    "555": {
      lead: "Phương pháp rút gọn, như 4x4: ghép tâm, ghép cạnh để 5x5 thành một khối 3x3 lớn, rồi giải như 3x3. " +
            "Tâm giữa không bao giờ đổi chỗ: nó cho biết màu của mặt.",
      steps: [
        { title: "Tâm trắng",
          text: "Quanh tâm trắng có 8 ô tâm rời. Ghép từng hàng 3 ô (“thanh”) rồi đưa thanh vào mặt trắng bằng lớp " +
                "trong: hạ lớp trong, xoay mặt, nâng lớp trong lên." },
        { title: "Tâm vàng, rồi 4 mặt bên", see: "centres",
          text: "Làm mặt vàng đối diện, rồi lần lượt các mặt bên. Mấy viên cuối của một mặt: dùng commutator đổi " +
                "vòng 3 viên tâm, không đụng gì khác.",
          algs: [{ alg: "2R U' 2L' U 2R' U' 2L U", note: "tâm chéo", keep: (loc, p) => colours(p).length > 1 },
                 { alg: "3R U' 2L' U 3R' U' 2L U", note: "tâm cạnh", keep: (loc, p) => colours(p).length > 1 }] },
        { title: "Ghép cạnh", see: "edges",
          text: "Mỗi cạnh có 3 viên: cạnh giữa và hai cánh. Ghép cánh vào cạnh giữa cùng màu như cách ghép cạnh của " +
                "4x4; hai cạnh cuối dùng commutator đổi vòng 3 cánh.",
          algs: [{ alg: "Uw' R U R' F R' F' R Uw", note: "lật – thay", keep: (loc, p) => colours(p).length === 1 },
                 { alg: "2R U R' U' 2R' U R U'", note: "đổi vòng 3 cánh", changes: { 2: 3 } }] },
        { title: "Giải như 3x3",
          text: "Chỉ xoay các mặt ngoài: 9 ô tâm là tâm, mỗi cạnh 3 viên là một cạnh. Làm theo các bước của 3x3." },
        { title: "Parity cánh", see: "parity",
          text: "Nếu một cạnh có hai cánh đổi chỗ cho nhau (cạnh giữa đúng, hai bên ngược màu): đưa nó tới UF và " +
                "làm công thức. 5x5 không có PLL parity.",
          algs: [{ alg: "2R2 B2 U2 2L U2 2R' U2 2R U2 F2 2R F2 2L' B2 2R2", keep: notTop(0.9), changes: { 2: 2 } }] },
      ],
    },
    pyraminx: {
      lead: "Ba bước, hai công thức. Đỉnh trên là đỉnh U, mặt dưới là mặt đáy.",
      steps: [
        { title: "Chóp",
          text: "Xoay mỗi chóp nhỏ (u, l, r, b) cho màu của nó khớp với viên tâm ba màu ngay bên dưới. Mỗi chóp chỉ " +
                "cần nhiều nhất một nước." },
        { title: "Mặt đáy",
          text: "Chọn một màu cho mặt đáy. Xoay các đỉnh lớn để ba viên tâm quanh đáy cùng màu đó nhìn xuống, rồi " +
                "đưa từng cạnh có màu đáy vào giữa hai tâm của nó — bằng trực giác, mỗi cạnh vài nước." },
        { title: "3 cạnh cuối", see: "L3E",
          text: "Còn 3 cạnh quanh đỉnh trên. Chúng đúng hướng nhưng sai chỗ: một trong hai công thức xoay vòng. " +
                "Còn cạnh bị lật: xem đủ 5 ca trong bước “Lớp trên”.",
          algs: [{ alg: "R U R' U R U R'", note: "xoay vòng ↺", keep: (loc, p) => !(colours(p).length === 2 && p.center[1] > 0) },
                 { alg: "R U' R' U' R U' R'", note: "xoay vòng ↻", keep: (loc, p) => !(colours(p).length === 2 && p.center[1] > 0) }] },
      ],
    },
    skewb: {
      lead: "Ba bước: một mặt, xoay các góc dưới, rồi đổi chỗ tâm.",
      steps: [
        { title: "Một mặt",
          text: "Chọn một màu cho mặt trên: đưa tâm của nó lên, rồi từng góc có màu đó vào quanh tâm, bằng trực giác " +
                "(mỗi nước xoay nửa khối quanh một đỉnh). Bốn góc phải khớp màu với nhau ở các mặt bên." },
        { title: "Góc dưới", see: "corners",
          text: "Giữ mặt vừa làm ở trên; hình trong thư viện nhìn từ dưới lên. Bốn góc dưới luôn đúng chỗ, chỉ có " +
                "thể bị xoay: chỉ có hai ca. Công thức xáo các tâm — bước sau sẽ sửa.",
          algs: [{ alg: "R' U L R' L' U' R'", note: "hai góc đối diện" }, { alg: "U' L U R'", note: "bốn góc" }] },
        { title: "Tâm", see: "centres",
          text: "Mọi góc đã xong, chỉ còn đổi chỗ 5 tâm: ba tâm xoay vòng, hai cặp đổi chỗ, hoặc cả năm xoay vòng — " +
                "tìm ca giống hình trong bước “Tâm”." },
      ],
    },
    megaminx: {
      lead: "Như 3x3 mở rộng: mặt trắng, rồi từng vòng các mặt xung quanh, cuối cùng lớp cuối 4 bước.",
      steps: [
        { title: "Ngôi sao trắng",
          text: "Đưa 5 cạnh trắng về quanh tâm trắng, màu thứ hai khớp tâm mặt bên — như dấu cộng của 3x3." },
        { title: "Góc trắng, rồi tầng hai",
          text: "Đưa 5 góc trắng vào chỗ, rồi 5 cạnh tầng hai, giống bước 2 và 3 của 3x3: đưa viên lên tầng trên, " +
                "xoay tới ngay trên chỗ của nó, rồi chèn xuống." },
        { title: "Các mặt xung quanh",
          text: "Lần lượt làm từng mặt quanh vòng dưới rồi vòng trên: mỗi mặt cần thêm một góc và hai cạnh, chèn " +
                "như tầng hai. Cuối cùng chỉ còn mặt trên." },
        { title: "Lớp cuối", see: "EO",
          text: "Bốn bước, mỗi bước 2 công thức: định hướng cạnh, hoán vị cạnh, hoán vị góc, định hướng góc — xem " +
                "lần lượt các bước trong thư viện.",
          algs: [{ alg: "F R U R' U' F'", note: "định hướng cạnh", keep: notTop(1.5) }] },
      ],
    },
    sq1: {
      lead: "Bốn bước: đưa về hình vuông, xếp màu trên dưới, đổi chỗ các viên, sửa lớp giữa và parity.",
      steps: [
        { title: "Hình vuông",
          text: "Khó nhất với người mới: đưa khối về hình lập phương. Gom các góc (viên to) và cạnh (viên nhỏ) sao " +
                "cho mỗi lớp có 4 góc, 4 cạnh xen kẽ. Có thể bấm “Giải” ở tab Giải và xem phần đầu của lời giải." },
        { title: "Màu trên và dưới",
          text: "Đưa 4 góc màu trên lên lớp trên, 4 góc màu dưới xuống lớp dưới, rồi tương tự với cạnh — mỗi lần " +
                "một viên, bằng “/” và xoay lớp, không phá hình vuông." },
        { title: "Đổi chỗ các viên", see: "perm",
          text: "Màu trên, dưới đã đúng mặt: còn đổi chỗ các góc rồi các cạnh. Mỗi công thức đổi chỗ hai cặp cùng lúc." },
        { title: "Lớp giữa và parity", see: "middle",
          text: "Lớp giữa lệch thì lật nó; nếu cuối cùng chỉ còn đúng hai cạnh đổi chỗ, đó là parity — xem bước “Parity”." },
      ],
    },
  };
  /** The guide of a puzzle: the Mirror cube shares the 3x3's. */
  const guide = (id) => GUIDES[id === "mirror" ? "333" : id] || null;

  // -- algorithms on the model ------------------------------------------------------------------
  const tokens = (alg) => alg.trim().split(/\s+/).filter(Boolean);

  /** Put `puzzle` in the case `alg` solves: reset, then the inverse of the algorithm. */
  function setCase(puzzle, alg) {
    puzzle.reset();
    for (const t of tokens(alg).reverse()) puzzle.apply(puzzle.invert(t));
    return puzzle;
  }
  /** The inverse of `alg` as tokens, in the puzzle's own notation. */
  const inverse = (puzzle, alg) => tokens(alg).reverse().map((t) => puzzle.invert(t));

  const round = (v) => v.map((x) => (Math.round(x * 1000) / 1000 + 0).toFixed(3)).join(",");
  const mid = (ps) => [0, 1, 2].map((a) => ps.reduce((s, p) => s + p[a], 0) / ps.length);

  /**
   * Every sticker of the puzzle as it stands: place (its middle, rounded) -> colour.
   * Comparing two of these by place is comparing what the eye sees.
   */
  function look(puzzle) {
    const out = new Map();
    puzzle.pieces.forEach((piece, i) => piece.faces.forEach((f) => {
      if (f.color) out.set(round(mid(f.verts.map((v) => matVec(puzzle.rot[i], v)))), f.color);
    }));
    return out;
  }

  /**
   * What the algorithm changes, seen by colour: `counts` = for every home piece whose
   * places show a different colour, its number of stickers; `kept(keep)` = whether every
   * sticker that `keep(place, home piece)` names still shows its own colour. (On a
   * shape mod a sticker can land where no sticker was: its own piece has changed.)
   */
  function effect(puzzle, alg) {
    puzzle.reset();
    const solved = look(puzzle);
    const homes = new Map();             // place -> home piece
    puzzle.pieces.forEach((piece) => piece.faces.forEach((f) => { if (f.color) homes.set(round(mid(f.verts)), piece); }));
    tokens(alg).forEach((t) => puzzle.apply(t));
    const now = look(puzzle), changed = new Set();
    puzzle.pieces.forEach((piece, i) => piece.faces.forEach((f) => {
      if (!f.color) return;
      const place = round(mid(f.verts.map((v) => matVec(puzzle.rot[i], v))));
      if (!homes.has(place)) changed.add(piece);
      else if (solved.get(place) !== f.color) changed.add(homes.get(place));
    }));
    const counts = {};
    for (const piece of changed) { const k = colours(piece).length; counts[k] = (counts[k] || 0) + 1; }
    const kept = (keep) => [...homes].every(([place, piece]) => !keep(place.split(",").map(Number), piece) ||
                                                                 now.get(place) === solved.get(place));
    return { counts, kept, changed: changed.size };
  }

  // -- the picture ----------------------------------------------------------------------------
  /**
   * SVG of the puzzle seen from direction `view` (y up): every sticker facing the
   * viewer, projected orthographically and drawn back to front. A convex puzzle's
   * front stickers never overlap, so depth order is only needed for the shape mods.
   * Pieces for which `show(home piece)` is false are drawn grey.
   */
  function svg(puzzle, colors, size = 96, view = [1, 1.25, 1.5], show = null) {
    const len = Math.hypot(...view), d = view.map((x) => x / len);
    const upHint = Math.abs(d[1]) > 0.99 ? [0, 0, -1] : [0, 1, 0];
    const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const unit = (a) => { const k = Math.hypot(...a); return a.map((x) => x / k); };
    const right = unit(cr(upHint, d)), up = cr(d, right);
    const polys = [];
    let extent = 0;
    puzzle.pieces.forEach((piece, i) => piece.faces.forEach((f) => {
      if (!f.color) return;
      const n = matVec(puzzle.rot[i], f.normal);
      if (dot(n, d) < 0.05) return;
      const verts = f.verts.map((v) => matVec(puzzle.rot[i], v));
      const pts = verts.map((v) => [dot(v, right), -dot(v, up)]);
      extent = Math.max(extent, ...pts.map((p) => Math.hypot(...p)));
      polys.push({ pts, depth: dot(mid(verts), d), color: show && !show(piece) ? "." : f.color,
                   light: 0.7 + 0.3 * dot(n, unit([d[0] + 0.3, d[1] + 0.6, d[2]])) });
    }));
    const k = (size / 2 - 2) / (extent || 1), c = size / 2;
    const fmt = (pts) => pts.map(([x, y]) => `${(c + x * k).toFixed(1)},${(c + y * k).toFixed(1)}`).join(" ");
    const shrink = (pts) => { const m = [0, 1].map((a) => pts.reduce((s, p) => s + p[a], 0) / pts.length);
                              return pts.map((p) => [0, 1].map((a) => m[a] + (p[a] - m[a]) * 0.84)); };
    polys.sort((a, b) => a.depth - b.depth);
    const body = polys.map((p) => `<polygon points="${fmt(p.pts)}" fill="#1d1f24" stroke="#1d1f24" stroke-width="1.2"/>`);
    const stickers = polys.map((p) => `<polygon points="${fmt(shrink(p.pts))}" fill="${colors[p.color] || "#888"}" ` +
      `style="filter:brightness(${Math.min(1, p.light).toFixed(2)})" data-f="${p.color}"/>`);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" ` +
           `role="img" aria-label="Hình của ca">${body.join("")}${stickers.join("")}</svg>`;
  }

  const of = (id) => ALGS[id] || null;
  return { ALGS, GUIDES, guide, of, setCase, inverse, effect, look, svg, tokens };
})();

if (typeof module !== "undefined") module.exports = TwistyAlgs;
