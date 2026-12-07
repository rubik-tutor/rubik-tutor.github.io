/*
 * twisty_worker.js — the puzzle solvers (twisty_solver.js) in a Web Worker.
 *
 * Building a solver's tables takes about a second (the 2x2's covers all 3,674,160
 * positions), and some searches longer: in a worker the page never freezes.
 *
 * Protocol: the page posts {id, puzzle, rot, method} (the puzzle's id in Puzzles.LIST,
 * the rotation of every piece, one of TwistySolver.methodsOf(puzzle)); the worker
 * answers {id, result} or {id, error}.
 */
"use strict";
importScripts("twisty.js", "puzzles.js", "twisty_solver.js");

const built = new Map();   // puzzle id -> a Twisty.Puzzle to load states into

self.onmessage = ({ data: { id, puzzle, rot, method } }) => {
  try {
    if (!built.has(puzzle)) built.set(puzzle, Puzzles.LIST.find((p) => p.id === puzzle).build());
    const model = built.get(puzzle);
    model.rot = rot;
    self.postMessage({ id, result: TwistySolver.solve(puzzle, model, method) });
  } catch (error) {
    self.postMessage({ id, error: "Lỗi bộ giải: " + error.message });
  }
};
