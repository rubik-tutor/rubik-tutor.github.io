/*
 * supercube.js — Kociemba's two-phase algorithm for a 3x3 whose centres show which
 * way they face: a Mirror cube (each centre is an off-centre box) or a "supercube"
 * (a 3x3 with pictures on its stickers).
 *
 * A centre's *spin* is how many quarter turns (clockwise, seen from outside) it is
 * away from home, mod 4. Face turns never move a centre, they only spin it: the spin
 * of face X is the sum of X's turns, mod 4. Spins are given in the order U R F D L B.
 *
 * Solving the 54 stickers first and the centres afterwards costs dearly: a centre
 * turned a quarter on its own needs a 24–36 move algorithm. Here the spins are part
 * of the search, so a solution that happens to leave the centres right is found
 * among the many of the same length:
 *
 *   Phase 1 (18 moves) reaches G1 as usual — no twist, no flip, the middle edges in
 *     the middle layer — and also the part of G1 from which phase 2 can finish:
 *     - the side centres R, F, L, B at an even spin: in G1 they turn only by halves
 *       (R2, F2, ...), so an odd spin could never be undone;
 *     - as many side centres at a half turn as the parity of the order of the four
 *       middle edges: R2 swaps FR and BR *and* turns the R centre half a turn, so in G1
 *       the two parities change together; they must already agree, as at the end.
 *     Phase 1 therefore follows the order of the middle edges (slice_sorted, 11880)
 *     and the spins of the four side centres (4⁴ = 256), not just "which slots".
 *   Phase 2 (U, D, R2, L2, F2, B2) also solves the spins: U and D 0..3 each, the four
 *     side centres 0 or 2 — 4·4·2⁴ = 256 states, tracked by a small move table.
 *
 * Heuristics: phase 1 adds two small pattern databases, twist × odd side centres and
 * flip × odd side centres (2187 × 16, 2048 × 16): with only "one move per odd
 * centre", a solved cube with two side centres turned a quarter took minutes. Phase 2 adds three pattern databases of the engine's kind, each a piece
 * group × all 256 centre states: corners (40320 × 256), U/D edges (40320 × 256) and
 * middle edges (24 × 256). Weaker ones (corners × U/D spins only) were tried first:
 * a solved cube with the U centre half turned took 18 s.
 *
 * JavaScript only (no Python twin): the Mirror cube lives in the web app. The search
 * itself is twophase.js's, with these extra coordinates.
 */
import * as coords from "./coords.js";
import { FACE_TURNS } from "./cube.js";
import { asCubie } from "./cubie.js";
import { now } from "./search.js";
import { bfsDistances, cached, moveTable, phase2Tables, pruningTable, SLICE_SOLVED_COMB } from "./tables.js";

const FACE = Array.from({ length: 18 }, (_, m) => Math.floor(m / 3));   // U R F D L B
const QUARTERS = Array.from({ length: 18 }, (_, m) => (m % 3) + 1);     // U, U2, U' = 1, 2, 3
const PHASE2_MOVE_INDEX = coords.PHASE2_MOVES.map((m) => FACE_TURNS.indexOf(m));
const PHASE2_FACE = PHASE2_MOVE_INDEX.map((m) => FACE[m]);
const SIDES = [1, 2, 4, 5];                                              // R F L B
const SIDE_INDEX = [-1, 0, 1, -1, 2, 3];

/*
 * Phase 2 is never searched deeper than this. Without a cap, the first phase-1 path
 * that happens to need a long phase 2 is searched to the end (a solved cube with the
 * L and B centres turned a quarter took over 30 s); with it, the search moves on to
 * another phase-1 path, which costs a few moves more at worst.
 */
const MAX_PHASE2 = 14;   // 13 and 16 were no better; 18 and up, much slower
const redundant = (lastFace, face) => lastFace === face || lastFace === face + 3;
const STOP = Symbol("stop");

/** Parity of a permutation of 4 from its Lehmer rank: the sum of its digits, mod 2. */
const PERM4_PARITY = Array.from({ length: 24 }, (_, r) => (Math.floor(r / 6) + Math.floor(r / 2) % 3 + (r % 2)) % 2);

/*
 * Phase 1's centre coordinate: the spins of R, F, L, B, two bits each (256 values).
 * From it: which of them are odd (a bit each), and which are at a half turn (phase 2's
 * "halves").
 */
const sideSpins = (spins) => SIDES.reduce((v, f, i) => v | (spins[f] << (2 * i)), 0);
const ODD_BITS = Array.from({ length: 256 }, (_, v) => [0, 1, 2, 3].reduce((o, i) => ((v >> (2 * i)) & 1 ? o | (1 << i) : o), 0));
const HALVES = Array.from({ length: 256 }, (_, v) => [0, 1, 2, 3].reduce((h, i) => (((v >> (2 * i)) & 3) === 2 ? h | (1 << i) : h), 0));
const HALF_COUNT = HALVES.map((h) => (h & 1) + ((h >> 1) & 1) + ((h >> 2) & 1) + ((h >> 3) & 1));

/** Phase 2's centre coordinate: U spin + 4·D spin + 16·halves (256 values). */
const centreCoord = (spins) => spins[0] + 4 * spins[3] + 16 * HALVES[sideSpins(spins)];

/** Move tables of the spins: side spins 256×18 and odd sides 16×18 (phase 1), centre 256×10 (phase 2). */
function centreTables() {
  return cached("super_centres", () => {
    const side = new Uint8Array(256 * 18);
    for (let v = 0; v < 256; v++) {
      for (let m = 0; m < 18; m++) {
        const i = SIDE_INDEX[FACE[m]];
        side[v * 18 + m] = i < 0 ? v : (v & ~(3 << (2 * i))) | ((((v >> (2 * i)) & 3) + QUARTERS[m]) % 4) << (2 * i);
      }
    }
    const odd = new Uint16Array(16 * 18);                              // bit i: side centre i is odd
    for (let o = 0; o < 16; o++) {
      for (let m = 0; m < 18; m++) {
        const i = SIDE_INDEX[FACE[m]];
        odd[o * 18 + m] = i >= 0 && QUARTERS[m] % 2 ? o ^ (1 << i) : o;
      }
    }
    const centre = new Uint8Array(256 * 10);
    for (let c = 0; c < 256; c++) {
      for (let k = 0; k < 10; k++) {
        const f = PHASE2_FACE[k], q = QUARTERS[PHASE2_MOVE_INDEX[k]];
        let u = c % 4, d = (c >> 2) % 4, h = c >> 4;
        if (f === 0) u = (u + q) % 4;
        else if (f === 3) d = (d + q) % 4;
        else h ^= 1 << SIDE_INDEX[f];                                    // R2: 0 <-> 2
        centre[c * 10 + k] = u + 4 * d + 16 * h;
      }
    }
    return { side, odd, centre };
  });
}

/** Phase-1 pattern databases: twist × odd sides, flip × odd sides. */
function oddPruning() {
  return cached("super_prune1", () => {
    const { odd } = centreTables();
    return { twist: bfsDistances(moveTable("twist"), 2187, odd, 16, 18, 0),
             flip: bfsDistances(moveTable("flip"), 2048, odd, 16, 18, 0) };
  });
}

/** Phase-2 pattern databases: corners, U/D edges, middle edges — each × the centres (~2 s, 20 MB). */
function centrePruning() {
  return cached("super_prune", () => {
    const [spMove, cpMove, epMove] = phase2Tables();
    const { centre } = centreTables();
    return {
      cp: bfsDistances(cpMove, 40320, centre, 256, 10, 0),
      ep: bfsDistances(epMove, 40320, centre, 256, 10, 0),
      sp: bfsDistances(spMove, 24, centre, 256, 10, 0),
    };
  });
}

/** Build the tables before starting a clock (see twophase.prepareTables). */
export function prepareTables() {
  ["twist", "flip", "slice_sorted"].forEach(moveTable);
  ["phase1_twist", "phase1_flip", "phase2_corners", "phase2_edges"].forEach(pruningTable);
  oddPruning();
  centrePruning();
}

class SupercubeSolver {
  constructor(cube, spins, targetLength, timeout, maxLength) {
    this.cube = cube;
    this.spins = spins;
    this.targetLength = targetLength;
    this.deadline = now() + timeout;
    this.maxLength = maxLength;
    this.best = null;
    this.nodes = 0;
    this.twistMove = moveTable("twist");
    this.flipMove = moveTable("flip");
    this.sliceMove = moveTable("slice_sorted");
    this.pruneTwist = pruningTable("phase1_twist");
    this.pruneFlip = pruningTable("phase1_flip");
    [this.spMove, this.cpMove, this.epMove] = phase2Tables();
    this.pruneCp = pruningTable("phase2_corners");
    this.pruneEp = pruningTable("phase2_edges");
    ({ side: this.sideMove, centre: this.centreMove } = centreTables());
    ({ twist: this.pruneTwistOdd, flip: this.pruneFlipOdd } = oddPruning());
    ({ cp: this.pruneCpCentre, ep: this.pruneEpCentre, sp: this.pruneSpCentre } = centrePruning());
  }

  /** Phase 1's heuristic: 0 only where phase 2 can finish (see the header). */
  h1(twist, flip, sliceSorted, side) {
    const slc = Math.floor(sliceSorted / 24);
    const o = ODD_BITS[side];
    const h = Math.max(this.pruneTwist[slc * 2187 + twist], this.pruneFlip[slc * 2048 + flip],
                       this.pruneTwistOdd[twist * 16 + o], this.pruneFlipOdd[flip * 16 + o]);
    if (h > 0) return h;
    return PERM4_PARITY[sliceSorted % 24] === HALF_COUNT[side] % 2 ? 0 : 1;
  }

  h2(cp, ep, sp, c) {
    return Math.max(this.pruneCp[sp * 40320 + cp], this.pruneEp[sp * 40320 + ep], this.pruneCpCentre[cp * 256 + c],
                    this.pruneEpCentre[ep * 256 + c], this.pruneSpCentre[sp * 256 + c]);
  }

  run() {
    const c = this.cube;
    const twist = coords.twist(c), flip = coords.flip(c);
    const sliceSorted = coords.edgeSubset(c, coords.SLICE_EDGES), side = sideSpins(this.spins);
    try {
      for (let depth = this.h1(twist, flip, sliceSorted, side); depth <= this.maxLength; depth++) {
        if (this.best && depth >= this.best.moves.length) break;
        this.phase1(twist, flip, sliceSorted, side, depth, -1, []);
      }
    } catch (e) {
      if (e !== STOP) throw e;
    }
    return this.best || { phase1: [], phase2: [], moves: [] };
  }

  phase1(twist, flip, sliceSorted, side, togo, lastFace, path) {
    if (togo === 0) {
      // A path ending with a G1 move was already tried without it (G1 moves keep the goal).
      if (!path.length || !PHASE2_MOVE_INDEX.includes(path[path.length - 1])) this.startPhase2(path);
      return;
    }
    this.nodes++;
    if ((this.nodes & 0x3ff) === 0 && now() > this.deadline && this.best) throw STOP;
    for (let m = 0; m < 18; m++) {
      const face = FACE[m];
      if (redundant(lastFace, face)) continue;
      const t = this.twistMove[twist * 18 + m], f = this.flipMove[flip * 18 + m];
      const s = this.sliceMove[sliceSorted * 18 + m], o = this.sideMove[side * 18 + m];
      const h = this.h1(t, f, s, o);
      if (h >= togo || (h === 0 && togo > 1)) continue;
      path.push(m);
      this.phase1(t, f, s, o, togo - 1, face, path);
      path.pop();
    }
  }

  startPhase2(path1) {
    const c = this.cube.apply(path1.map((m) => FACE_TURNS[m]));
    const cp = coords.corners(c), ep = coords.udEdges(c);
    const sp = coords.edgeSubset(c, coords.SLICE_EDGES) - SLICE_SOLVED_COMB * 24;
    const centre = centreCoord(spinsOf(path1.map((m) => FACE_TURNS[m]), this.spins));
    const limit = Math.min(MAX_PHASE2, (this.best ? this.best.moves.length : this.maxLength + 1) - path1.length - 1);
    const lastFace = path1.length ? FACE[path1[path1.length - 1]] : -1;
    const path2 = [];
    for (let depth = this.h2(cp, ep, sp, centre); depth <= limit; depth++) {
      if (this.phase2(cp, ep, sp, centre, depth, lastFace, path2)) {
        const phase1 = path1.map((m) => FACE_TURNS[m]), phase2 = path2.map((k) => coords.PHASE2_MOVES[k]);
        this.best = { phase1, phase2, moves: [...phase1, ...phase2] };
        if (this.best.moves.length <= this.targetLength) throw STOP;
        return;
      }
    }
  }

  phase2(cp, ep, sp, centre, togo, lastFace, path) {
    if (togo === 0) return cp === 0 && ep === 0 && sp === 0 && centre === 0;
    this.nodes++;
    for (let k = 0; k < 10; k++) {
      const face = PHASE2_FACE[k];
      if (redundant(lastFace, face)) continue;
      const ncp = this.cpMove[cp * 10 + k], nep = this.epMove[ep * 10 + k], nsp = this.spMove[sp * 10 + k];
      const nc = this.centreMove[centre * 10 + k];
      if (this.h2(ncp, nep, nsp, nc) >= togo) continue;
      path.push(k);
      if (this.phase2(ncp, nep, nsp, nc, togo - 1, face, path)) return true;
      path.pop();
    }
    return false;
  }
}

/** The spins that face turns give the centres (U R F D L B), from `start`. */
export function spinsOf(moves, start = [0, 0, 0, 0, 0, 0]) {
  const spins = [...start];
  for (const t of moves) {
    const m = FACE_TURNS.indexOf(t);
    if (m < 0) throw new Error("not a face turn: " + t);
    spins[FACE[m]] = (spins[FACE[m]] + QUARTERS[m]) % 4;
  }
  return spins;
}

/**
 * Two-phase solve of a cube and the spins of its six centres (U R F D L B, quarter
 * turns clockwise, 0..3): {phase1, phase2, moves}, every centre home at the end.
 */
export function solve(cube, spins, { targetLength = 24, timeout = 3.0, maxLength = 40 } = {}) {
  const c = asCubie(cube);
  c.verify();
  if (spins.length !== 6 || spins.some((q) => !Number.isInteger(q) || q < 0 || q > 3)) {
    throw new Error("spins: six quarter-turn counts 0..3, in the order U R F D L B");
  }
  // A quarter turn is an odd permutation of the corners and adds one to a spin.
  const parity = c.cp.reduce((p, x, i) => p + c.cp.slice(i + 1).filter((y) => y < x).length, 0) % 2;
  if (spins.reduce((a, b) => a + b, 0) % 2 !== parity) throw new Error("spins and corners disagree in parity");
  if (c.isSolved() && spins.every((q) => q === 0)) return { phase1: [], phase2: [], moves: [] };
  prepareTables();   // the first call builds them (~3 s): not out of the search's time
  return new SupercubeSolver(c, spins, targetLength, timeout, maxLength).run();
}
