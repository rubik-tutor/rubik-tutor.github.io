/*
 * api.js — the app's API, running in the browser (port of rubik/api.py).
 *
 * Same functions, same JSON in and out as the Python API, so the page does not care
 * which engine answers. `handle(name, payload)` is the single entry point used by the
 * Web Worker (worker.js) and by the tests.
 */
import DATA from "./data.js";
import { Cube } from "./cube.js";
import { byStage, solveCfop } from "./cfop.js";
import { CORNER_FACELETS, CubieCube, EDGE_FACELETS, InvalidCube } from "./cubie.js";
import { invert, parse, randomScramble } from "./notation.js";
import { BEST_FIRST_BUDGET, BEST_FIRST_DEPTH, bestFirstMoves, cfopStage, hint as tutorHint, shortestSolution } from "./tutor.js";
import { prepareTables, solve as twoPhase } from "./twophase.js";
import { solve as supercube } from "./supercube.js";
import { solvePair, solveCross, SLOTS } from "./cfop.js";

export const MAX_SCRAMBLE_CHARS = 600;
/** Seconds the "shortest solution" method may spend proving optimality. */
export const OPTIMAL_METHOD_BUDGET = 6.0;
export const ERRORS_VI = DATA.errorsVi;
/** A solved cube held with yellow on top and green in front. */
const LAST_LAYER_HOLD = new Cube().apply("z2");
const FACE_OPTIONS = [..."URFDLB"];

/** A bad request; its message is shown to the player. */
export class ApiError extends Error {
  constructor(message) { super(message); this.name = "ApiError"; }
}

const has = (payload, key) => Object.prototype.hasOwnProperty.call(payload, key);

function choice(payload, key, options, fallback) {
  const value = payload[key] === undefined ? fallback : payload[key];
  if (!options.includes(value)) throw new ApiError(`${key} phải là một trong ${options.join(", ")}`);
  return value;
}

/** The cube described by {facelets} or {scramble}. */
export function readCube(payload) {
  if (has(payload, "facelets")) {
    const f = payload.facelets;
    if (typeof f !== "string" || f.length !== 54 || /[^URFDLB]/.test(f)) {
      throw new ApiError("facelets phải là chuỗi 54 ký tự gồm U R F D L B");
    }
    try { return new Cube(f); } catch { throw new ApiError(ERRORS_VI.counts); }
  }
  if (has(payload, "scramble")) {
    const text = payload.scramble;
    if (typeof text !== "string" || text.length > MAX_SCRAMBLE_CHARS) throw new ApiError("scramble phải là chuỗi ngắn hơn 600 ký tự");
    try { return new Cube().apply(parse(text)); } catch (e) { throw new ApiError(`Không đọc được công thức: ${e.message}`); }
  }
  throw new ApiError("cần 'facelets' hoặc 'scramble'");
}

function verified(cube) {
  try {
    const c = CubieCube.fromFacelets(cube.facelets);
    c.verify();
    return c;
  } catch (e) {
    if (e instanceof InvalidCube) throw new ApiError(ERRORS_VI[e.kind] ?? e.message);
    throw e;
  }
}

const step = (stage, title, moves, explanation, caseView = null) =>
  ({ stage, title, moves: [...moves], explanation, case_view: caseView ? caseView.facelets : null });

// -- endpoints -----------------------------------------------------------------------------
export const model = () => ({ geometry: DATA.geometry, moves: DATA.moves, colors: DATA.colors, solved: DATA.solved });

export function scramble(payload) {
  const length = payload.length === undefined ? 25 : payload.length;
  if (!Number.isInteger(length) || length < 1 || length > 100) throw new ApiError("length phải từ 1 đến 100");
  const moves = randomScramble(length, Number.isInteger(payload.seed) ? payload.seed : undefined);
  return { moves, text: moves.join(" "), facelets: new Cube().apply(moves).facelets };
}

/** Validate a cube and say which CFOP stage it is in. */
export function state(payload) {
  let cube;
  try {
    cube = readCube(payload);
  } catch (e) {
    const f = payload.facelets;
    if (has(payload, "facelets") && typeof f === "string" && f.length === 54 && !/[^URFDLB]/.test(f)) {
      return { facelets: f, valid: false, error_kind: "counts", error: e.message };
    }
    throw e;
  }
  try {
    CubieCube.fromFacelets(cube.facelets).verify();
  } catch (e) {
    if (!(e instanceof InvalidCube)) throw e;
    return { facelets: cube.facelets, valid: false, error_kind: e.kind, error: ERRORS_VI[e.kind] ?? e.message };
  }
  const cross = choice(payload, "cross", FACE_OPTIONS, "D");
  return { facelets: cube.facelets, valid: true, error_kind: null, error: null,
           solved: cube.isSolved(), stage: cfopStage(cube.apply(DATA.rotationToBottom[cross])) };
}

export function solve(payload) {
  const cube = readCube(payload);
  const cubie = verified(cube);
  const method = choice(payload, "method", ["cfop", "twophase", "optimal"], "cfop");
  const started = performance.now();
  let steps, moves, summary;
  if (method === "cfop") {
    const cross = choice(payload, "cross", FACE_OPTIONS, "U");
    const ll = choice(payload, "ll", ["4LLL", "full-pll"], "4LLL");
    const solution = solveCfop(cube, cross, ll);
    steps = solution.steps.map((s) => step(s.stage, s.title, s.moves, s.explanation, s.caseView));
    moves = solution.steps.flatMap((s) => s.moves);
    summary = byStage(solution.steps);
  } else if (method === "twophase" && payload.centres !== undefined) {
    // A Mirror cube (JS only, no Python twin): the centres' spins are part of the search.
    const spins = payload.centres;
    if (!Array.isArray(spins) || spins.length !== 6 || spins.some((q) => !Number.isInteger(q) || q < 0 || q > 3)) {
      throw new ApiError("centres: cần 6 số 0..3 (số ¼ vòng của tâm U R F D L B)");
    }
    let result;
    try {
      result = supercube(cubie, spins, { timeout: 3.0 });
    } catch (e) {
      if (!/parity/.test(e.message)) throw e;
      throw new ApiError("hướng các tâm không khớp với khối (lệch chẵn lẻ)");
    }
    steps = [
      step("Pha 1", "Pha 1 — vào nhóm con G1, tâm bên lệch chẵn", result.phase1,
           "Dùng cả 18 nước để đạt G1 (không góc nào bị xoay, không cạnh nào bị lật, 4 cạnh lớp giữa " +
           "nằm ở lớp giữa) và thêm: mỗi tâm bên R, F, L, B lệch 0 hoặc nửa vòng — vì trong G1 chúng " +
           "chỉ còn quay nửa vòng (R2...), một tâm lệch ¼ vòng sẽ không bao giờ sửa được nữa."),
      step("Pha 2", "Pha 2 — giải trong G1, cả hướng tâm", result.phase2,
           "Chỉ dùng U, D, R2, L2, F2, B2. Máy tìm cùng lúc lời giải cho 54 ô và hướng 6 tâm, " +
           "nên không cần thêm công thức xoay tâm ở cuối."),
    ];
    moves = result.moves;
    summary = { "Pha 1": result.phase1.length, "Pha 2": result.phase2.length };
  } else if (method === "twophase") {
    const result = twoPhase(cubie, { timeout: 3.0 });
    steps = [
      step("Pha 1", "Pha 1 — vào nhóm con G1", result.phase1,
           "Dùng cả 18 nước để đạt G1: không góc nào bị xoay, không cạnh nào bị lật, " +
           "4 cạnh lớp giữa nằm ở lớp giữa."),
      step("Pha 2", "Pha 2 — giải trong G1", result.phase2,
           "Chỉ dùng U, D, R2, L2, F2, B2 — các nước không phá vỡ thành quả của pha 1."),
    ];
    moves = result.moves;
    summary = { "Pha 1": result.phase1.length, "Pha 2": result.phase2.length };
  } else {
    const best = shortestSolution(cubie, OPTIMAL_METHOD_BUDGET);
    const label = best.optimal ? "đã chứng minh là ngắn nhất"
      : `gần tối ưu (chưa kịp chứng minh; chắc chắn cần ít nhất ${best.lowerBound} nước)`;
    steps = [step("Tối ưu", `Lời giải ngắn nhất — ${best.moves.length} nước`, best.moves,
                  `Tìm bằng IDA* với pattern database; ${label}.`)];
    moves = best.moves;
    summary = { "Tối ưu": best.moves.length };
  }
  return { method, start: cube.facelets, steps, moves, count: moves.length, by_stage: summary,
           seconds: Math.round((performance.now() - started) / 10) / 100 };
}

export function hint(payload) {
  const cube = readCube(payload);
  verified(cube);
  const cross = choice(payload, "cross", FACE_OPTIONS, "D");
  const h = tutorHint(cube, cross);
  const [distance, first] = bestFirstMoves(cube, BEST_FIRST_DEPTH, BEST_FIRST_BUDGET);
  let next = null;
  if (h.cfop !== null) {
    const s = h.cfop.steps.find((x) => x.moves.length);
    if (s) next = step(s.stage, s.title, s.moves, s.explanation, s.caseView);
  }
  return { stage: h.stage, text: h.text(), next_step: next,
           shortest: { moves: h.shortest.moves, optimal: h.shortest.optimal, lower_bound: h.shortest.lowerBound },
           best_first: { distance, moves: first } };
}

/** Sticker of no interest in a picture (drawn grey). */
export const GREY = ".";

/**
 * The case as a learner should look at it: what the step ignores is grey.
 * F2L ("pair"): last-layer pieces are grey. Cross ("net"): only the centres and the
 * edges of the bottom colour keep theirs. Last layer ("top"): every sticker matters.
 */
export function picture(facelets, view) {
  if (view === "top") return facelets;
  const top = facelets[4], bottom = facelets[31];   // the U and D centres
  const keep = new Array(54).fill(false);
  for (const i of [4, 13, 22, 31, 40, 49]) keep[i] = true;
  const pieces = view === "net" ? EDGE_FACELETS : [...CORNER_FACELETS, ...EDGE_FACELETS];
  for (const stickers of pieces) {
    const colors = new Set(stickers.map((i) => facelets[i]));
    if (view === "net" ? colors.has(bottom) : !colors.has(top)) for (const i of stickers) keep[i] = true;
  }
  return [...facelets].map((c, i) => (keep[i] ? c : GREY)).join("");
}

/** The algorithm library, in CFOP order: every case with the picture of the case it solves. */
export function algorithms() {
  return {
    sets: DATA.algorithmSets.map(([stage, name, key, view]) => ({
      stage,
      name,
      view,
      cases: DATA.algorithms[key].map((c) => {
        // The case = the inverse of its algorithm applied to a solved cube, held as in
        // CFOP: white cross at the bottom, yellow last layer on top.
        const facelets = LAST_LAYER_HOLD.apply(invert(parse(c.alg))).facelets;
        return { name: c.name, alg: c.alg, hint: c.hint, group: c.group, moves: parse(c.alg),
                 facelets, picture: picture(facelets, view) };
      }),
    })),
  };
}

/** Build every table now (about a second), so the first solve or hint is instant. */
export function warm() {
  prepareTables();
  const solved = new CubieCube();
  solveCross(solved);
  for (const slot of Object.keys(SLOTS)) solvePair(solved, slot, [], 0);
  return { ok: true };
}

const ENDPOINTS = { model, algorithms, scramble, state, solve, hint, warm };

/** Entry point for the worker: run endpoint `name` on a JSON-like payload. */
export function handle(name, payload = {}) {
  const endpoint = ENDPOINTS[name];
  if (!endpoint) throw new ApiError("không tìm thấy");
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) throw new ApiError("cần một đối tượng JSON");
  return endpoint(payload);
}
