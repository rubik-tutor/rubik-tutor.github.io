"""Solvers for the puzzles of the generic model (twisty_solver.js), run under Node.

The solver never looks at colours or geometry while it searches. It first turns the
geometric model (one rotation per piece) into the classic *piece model* — which piece
sits in which slot, turned how — by watching what each move does to a solved puzzle.
The first group of tests checks that translation: moving the piece model must always
agree with moving the geometric one. Then each puzzle's solver is checked on random
scrambles, and against facts known from the literature (God's number, the number of
positions at each distance).
"""

import json
import shutil
import subprocess
from importlib import resources

import pytest

from rubik.cube import Cube

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
WEB = resources.files("rubik.web")
FILES = {name: str(WEB.joinpath(f"{name}.js")) for name in ("twisty", "puzzles", "twisty_solver")}


def js(body: str):
    script = (f"const T = require({json.dumps(FILES['twisty'])}); const P = require({json.dumps(FILES['puzzles'])});\n"
              f"const S = require({json.dumps(FILES['twisty_solver'])});\n"
              "let seed = 11; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;\n"
              f"process.stdout.write(JSON.stringify((() => {{ {body} }})()));")
    out = subprocess.run([NODE, "-e", script], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


# -- the piece model -------------------------------------------------------------------------------
@pytest.mark.parametrize("build, moves", [
    ("P.cube(2)", "['U', 'R', 'F', 'D', 'L', 'B', 'x', 'y']"),
    ("P.cube(4)", "['U', 'R', 'F', 'D', 'Rw', 'Uw', '2R', '2F']"),
    ("P.pyraminx()", "['U', 'L', 'R', 'B', 'u', 'l']"),
    ("P.skewb()", "['R', 'U', 'L', 'B']"),
    ("P.megaminx()", "['U', 'F', 'R', 'BL', 'DBR', 'D']"),
    ("P.mirror()", "['U', 'R', 'F', 'M', 'E', 'x']"),
])
def test_piece_model_moves_like_the_geometric_model(build, moves):
    # Random sequences: read the state off the geometric puzzle, and compare it with the
    # state the piece model reaches by its own move tables.
    out = js(f"""
        const p = {build}, names = {moves}, tokens = names.flatMap(n => [n, p.invert(n)]);
        const model = S.pieceModel(p, tokens);
        let state = S.solvedState(model), agree = 0;
        for (let k = 0; k < 40; k++) {{
            const t = tokens[Math.floor(rand() * tokens.length)];
            p.apply(t); state = S.move(model, state, model.index[t]);
            if (JSON.stringify(S.readState(model, p)) === JSON.stringify(state)) agree++;
        }}
        return agree;
    """)
    assert out == 40


def test_orbits_are_found_from_the_moves():
    # A Skewb's corners form two tetrads (every other corner). R, U and L turn about
    # corners of the tetrad of the held up-front-right corner: they cycle the other
    # tetrad. B turns about a corner of the other tetrad and cycles the 3 free corners of
    # the held one's. So: centres (6), the other tetrad (4), 3 free corners, the held one.
    out = js("""
        const p = P.skewb(), model = S.pieceModel(p, ['R', 'U', 'L', 'B']);
        return S.orbits(model).map(o => o.length).sort((a, b) => a - b);
    """)
    assert out == [1, 3, 4, 6]


def test_a_rotated_puzzle_is_read_in_the_frame_of_its_reference_piece():
    # After x y the 2x2 is solved, only held differently: in the frame of the
    # reference corner it is the solved state, and the solution is empty.
    out = js("""
        const p = P.cube(2); p.apply('x'); p.apply("y'");
        return S.solve('222', p).moves;
    """)
    assert out == []


# -- 2x2x2 --------------------------------------------------------------------------------------------
def test_2x2_distance_table_matches_the_known_counts():
    # Positions of the 2x2 at each distance (half-turn metric), as published:
    # 3,674,160 in all, God's number 11.
    out = js("return S.distanceCounts('222');")
    assert out == [1, 9, 54, 321, 1847, 9992, 50136, 227536, 870072, 1887748, 623800, 2644]


def test_2x2_solutions_solve_and_are_optimal():
    out = js("""
        const def = P.LIST.find(d => d.id === '222'), results = [];
        for (let k = 0; k < 12; k++) {
            const p = def.build(), scramble = def.scramble(p, rand);
            if (k % 3 === 0) { p.apply('x'); p.apply('z\\''); }   // held another way: still solvable
            scramble.forEach(t => p.apply(t));
            const sol = S.solve('222', p);
            sol.moves.forEach(t => p.apply(t));
            results.push([p.isSolved(), sol.moves.length, scramble.length, sol.optimal]);
        }
        // a short scramble must be undone in at most as many moves
        const p = def.build(); ["R", "U'", "F2", "R"].forEach(t => p.apply(t));
        const short = S.solve('222', p).moves.length;
        return {results, short};
    """)
    for solved, length, scramble, optimal in out["results"]:
        assert solved and optimal
        assert length <= 11
    assert out["short"] == 4


def test_solve_reports_steps_for_the_lesson():
    out = js("""
        const p = P.cube(2); ["R", "U"].forEach(t => p.apply(t));
        const s = S.solve('222', p);
        return [s.count, s.steps.length, s.steps[0].moves, typeof s.steps[0].explanation];
    """)
    assert out == [2, 1, ["U'", "R'"], "string"]


def test_puzzles_without_a_solver_say_so():
    assert js("return [S.canSolve('222'), S.canSolve('nope')];") == [True, False]


def solve_scrambles(pid, count=10, extra=""):
    """Scramble puzzle `pid` `count` times, solve, apply: [[solved?, length, steps], ...]."""
    return js(f"""
        const def = P.LIST.find(d => d.id === {json.dumps(pid)}), out = [];
        for (let k = 0; k < {count}; k++) {{
            const p = def.build();
            def.scramble(p, rand).forEach(t => p.apply(t));
            {extra}
            const sol = S.solve({json.dumps(pid)}, p);
            sol.moves.forEach(t => p.apply(t));
            out.push([p.isSolved(), sol.count, sol.steps.map(s => s.moves.length), sol.optimal]);
        }}
        return out;
    """)


# -- Pyraminx --------------------------------------------------------------------------------------
def test_pyraminx_has_933120_positions_without_its_tips_and_gods_number_11():
    counts = js("return S.countPositions('pyraminx');")
    assert sum(counts) == 933_120
    assert len(counts) - 1 == 11


def test_pyraminx_is_solved_layers_first_then_tips():
    for solved, length, steps, optimal in solve_scrambles("pyraminx"):
        assert solved and optimal
        big, tips = steps
        assert big <= 11 and tips <= 4


# -- Skewb ---------------------------------------------------------------------------------------
def test_skewb_has_3149280_positions_and_gods_number_11():
    counts = js("return S.countPositions('skewb');")
    assert sum(counts) == 3_149_280
    assert len(counts) - 1 == 11


def test_skewb_solutions_solve_and_are_short():
    for solved, length, steps, optimal in solve_scrambles("skewb"):
        assert solved and optimal and length <= 11


# -- Mirror: the 3x3 engine, on virtual colours ------------------------------------------------------
ROTATIONS = [a + b for a in ("", "x", "x2", "x'", "z", "z'") for b in ("", "y", "y2", "y'")]


def held_standard(moves):
    """The Python cube after `moves`, turned as a whole so its centres are U R F D L B."""
    for r in ROTATIONS:
        cube = Cube().apply(moves).apply(r.replace("x", " x").replace("y", " y").replace("z", " z").split())
        if cube.facelets[4::9] == "URFDLB":
            return cube.facelets
    raise AssertionError("no rotation puts the centres home")


@pytest.mark.parametrize("moves", [
    "R U R' U' F2 D L'",
    "M2 E S' x y' z2 R u' f2 l b d",
    "U U U",    # the U centre spins, the frame of the centres does not
])
def test_mirror_reads_as_a_3x3_in_the_frame_of_its_centres(moves):
    tokens = moves.split()
    out = js(f"const p = P.mirror(); {json.dumps(tokens)}.forEach(t => p.apply(t)); return S.cube3View(p).facelets;")
    assert out == held_standard(tokens)


def test_a_mirror_with_a_centre_turned_on_its_own_is_not_solved():
    # A Mirror centre is an off-centre box: turned a quarter or a half on its own, it
    # leaves a gap and overlaps its neighbours, though every face is still flat.
    out = js("""
        const half = "U R L U2 R' L' U R L U2 R' L'".split(" "), p = P.mirror(), q = P.mirror();
        half.forEach(t => p.apply(t));
        ['x', "y'", 'z2'].forEach(t => q.apply(t));            // the whole cube turned: still solved
        return [p.isSolved(), q.isSolved()];
    """)
    assert out == [False, True]


def test_mirror_centre_algorithms_turn_only_centres_and_by_the_stated_amounts():
    out = js("""
        const res = [];
        for (const a of S.mirrorCentreAlgs()) {
            const p = P.cube(3);
            a.moves.forEach(t => p.apply(t));
            const spins = S.centreSpins(p, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
            const others = p.pieces.every((pc, i) => pc.faces.filter(f => f.color).length === 1 ||
                p.rot[i].every((row, r) => row.every((v, c) => Math.abs(v - (r === c ? 1 : 0)) < 1e-9)));
            res.push([others, spins.join() === a.spins.join(), a.spins.some(Boolean)]);
        }
        return res;
    """)
    assert len(out) >= 6 + 48
    assert all(r == [True, True, True] for r in out)


def test_any_centre_spins_are_fixed_by_the_shortest_combination():
    out = js("""
        const res = [];
        for (let k = 0; k < 40; k++) {
            const spins = Array.from({length: 6}, () => Math.floor(rand() * 4));
            if (spins.reduce((a, b) => a + b) % 2) spins[0] = (spins[0] + 1) % 4;   // reachable: even total
            const fix = S.centreFix(spins), p = P.cube(3);
            fix.forEach(t => p.apply(t));
            const after = S.centreSpins(p, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
            res.push([after.every((q, i) => (q + spins[i]) % 4 === 0), fix.length]);
        }
        return res;
    """)
    assert all(ok for ok, _ in out)
    assert max(n for _, n in out) <= 150


@pytest.mark.slow
def test_mirror_is_solved_by_the_two_phase_solver_then_its_centres_turned_home():
    from rubik.twophase import solve as two_phase
    views = js("""
        const def = P.LIST.find(d => d.id === 'mirror'), out = [];
        for (let k = 0; k < 4; k++) {
            const p = def.build(); def.scramble(p, rand).forEach(t => p.apply(t));
            if (k === 1) ['x', 'M', "y'"].forEach(t => p.apply(t));
            if (k === 2) ['E', 'S2', "R"].forEach(t => p.apply(t));
            out.push({rot: p.rot, view: S.cube3View(p)});
        }
        return out;
    """)
    for v in views:
        moves = two_phase(Cube(v["view"]["facelets"]), timeout=10).moves
        solved = js(f"""
            const p = P.mirror(); p.rot = {json.dumps(v["rot"])};
            const ms = S.fromCube3(p, {json.dumps(moves)}, {json.dumps(v["view"]["frame"])});
            const fix = S.mirrorCentres(p, ms);
            [...ms, ...fix].forEach(t => p.apply(t));
            return p.isSolved();
        """)
        assert solved


# -- Square-1: its own model, because it changes shape ----------------------------------------------
def test_square1_slot_model_moves_like_the_geometric_model():
    # Each layer as 12 slots of 30° (a corner fills two). Random legal sequences: the
    # slot model must read the same as the geometry after every move.
    out = js("""
        const def = P.LIST.find(d => d.id === 'sq1'), p = def.build(), Q = S.square1;
        const tokens = [...def.scramble(p, rand), "U'", 'D2', 'U-4', 'D5'];
        let st = Q.read(p), agree = 0;
        for (const t of tokens) {
            p.apply(t); st = Q.applyToken(st, t);
            if (JSON.stringify(Q.read(p)) === JSON.stringify(st)) agree++; else return ['differ at', t];
        }
        return [agree, tokens.length, tokens.filter(t => t === '/').length];
    """)
    assert out[0] == out[1] and out[2] == 12


def test_square1_solved_in_two_phases_shape_then_colours():
    out = solve_scrambles("sq1", count=6)
    for solved, length, steps, optimal in out:
        assert solved
        assert not optimal
    assert all(len(steps) >= 1 for _, _, steps, _ in out)


def test_square1_phase_one_ends_in_cube_shape_with_the_right_parity():
    # In cube shape, the moves that keep it (turns by 90°, slashes that keep the
    # square) can never change the corners' permutation parity without the edges'.
    # So phase 1 must reach the cube shape *with the right parity*, not just any cube.
    out = js("""
        const def = P.LIST.find(d => d.id === 'sq1'), res = [];
        for (let k = 0; k < 6; k++) {
            const p = def.build();
            def.scramble(p, rand).forEach(t => p.apply(t));
            const sol = S.solve('sq1', p);
            sol.steps[0].moves.forEach(t => p.apply(t));
            const st = S.square1.read(p);
            res.push([S.square1.isCube(st), S.square1.phase2Solvable(st)]);
        }
        return res;
    """)
    assert out == [[True, True]] * 6


# -- Megaminx: piece by piece, then commutators for the last layer ----------------------------------
def test_megaminx_last_layer_commutators_are_pure_and_enough():
    # Found by the machine, not typed in: every macro changes U-layer slots only, and
    # together they reach every last-layer position (even permutations: a fifth of a
    # turn cycles 5 pieces) — 5!/2 · 2^4 for the edges, 5!/2 · 3^4 for the corners.
    out = js("return S.megaminx.lastLayerReach();")
    assert out["pure"] and out["reach"] == [960, 4860]


def test_megaminx_solutions_solve_any_scramble():
    out = js("""
        const def = P.LIST.find(d => d.id === 'megaminx'), res = [];
        for (let k = 0; k < 2; k++) {
            const p = def.build();
            // a WCA-style scramble turns the centres too (R++ / D++): the frame comes from them
            def.scramble(p, rand).forEach(t => p.apply(t));
            const sol = S.solve('megaminx', p);
            sol.moves.forEach(t => p.apply(t));
            res.push([p.isSolved(), sol.steps.length >= 6]);
        }
        return res;
    """)
    assert out == [[True, True], [True, True]]


# -- 4x4x4: centres as colour sets, layers, commutators and parity ---------------------------------
def test_4x4_last_layer_macros_include_parity_and_reach_everything():
    # Step 1: corners into place, and the wings' permutation made even: every corner
    # state (4! · 3^3) with either parity, 1296 — the odd one only through a parity
    # algorithm, as commutators are even. Step 2: wings with pure 3-cycles, 8!/2.
    out = js("return S.cube4.lastLayerReach();")
    assert out["pure"] and out["reach"] == [1296, 20160]


@pytest.mark.slow
def test_4x4_solutions_solve_scrambles_held_any_way():
    out = js("""
        const def = P.LIST.find(d => d.id === '444'), res = [];
        for (let k = 0; k < 2; k++) {
            const p = def.build();
            def.scramble(p, rand).forEach(t => p.apply(t));
            if (k) { p.apply('x'); p.apply("y'"); }
            const sol = S.solve('444', p);
            sol.moves.forEach(t => p.apply(t));
            res.push(p.isSolved());
        }
        return res;
    """)
    assert out == [True, True]


@pytest.mark.slow
def test_5x5_solutions_solve_scrambles_held_any_way():
    # Turned as a whole, and with a middle slice (3R) and an inner slice: the frame comes
    # from the fixed centres, which outer turns and the second layers never move.
    out = js("""
        const def = P.LIST.find(d => d.id === '555'), res = [];
        for (let k = 0; k < 2; k++) {
            const p = def.build();
            def.scramble(p, rand).forEach(t => p.apply(t));
            if (k) ['x', '3R', "y'", '2F'].forEach(t => p.apply(t));
            const sol = S.solve('555', p, k ? 'll4' : 'll3');
            sol.moves.forEach(t => p.apply(t));
            res.push([p.isSolved(), sol.steps.length]);
        }
        return res;
    """)
    assert [ok for ok, _ in out] == [True, True]


def test_5x5_centre_cycles_move_exactly_three_pieces():
    # The table behind the last centres (and the wings): every entry a pure 3-cycle.
    out = js("""
        const P5 = P.cube(5), res = { checked: 0, bad: 0 };
        const cyc = S.cube5.cycles();
        let n = 0;
        for (const [pair, list] of cyc) {
            if (n++ % 97) continue;                       // a sample: the table is large
            const [a, b] = pair.split(">").map(Number), { r, moves } = list[0];
            const st = S.cube5.run(moves), changed = st.piece.filter((q, j) => q !== j).length;
            res.checked++;
            if (changed !== 3 || st.piece[b] !== a || st.piece[r] !== b || st.piece[a] !== r) res.bad++;
        }
        res.pairs = cyc.size;
        return res;
    """)
    assert out["checked"] > 10 and out["bad"] == 0
    assert out["pairs"] >= 3 * 24 * 23           # x-centres, t-centres and wings, every ordered pair


# -- methods: every puzzle offers a choice, as the 3x3 does ----------------------------------------
def test_every_puzzle_with_a_solver_offers_at_least_two_methods():
    out = js("return P.LIST.filter(p => !p.cube3).map(p => [p.id, S.methodsOf(p.id).map(m => m.id)]);")
    for pid, methods in out:
        assert len(methods) >= 2, pid
        assert len(set(methods)) == len(methods)


@pytest.mark.parametrize("pid, method, titles", [
    ("222", "lbl", ["Lớp đầu", "Lớp cuối — định hướng", "Lớp cuối — hoán vị"]),
    ("pyraminx", "lbl", ["Lớp đáy", "Lớp trên", "4 chóp"]),
    ("skewb", "lbl", ["Một mặt", "Phần còn lại"]),
    ("megaminx", "ll4", ["Lớp cuối 1/4", "Lớp cuối 2/4", "Lớp cuối 3/4", "Lớp cuối 4/4"]),
])
def test_beginner_methods_solve_in_their_steps(pid, method, titles):
    out = js(f"""
        const def = P.LIST.find(d => d.id === {json.dumps(pid)}), res = [];
        for (let k = 0; k < 3; k++) {{
            const p = def.build();
            def.scramble(p, rand).forEach(t => p.apply(t));
            const sol = S.solve({json.dumps(pid)}, p, {json.dumps(method)});
            sol.moves.forEach(t => p.apply(t));
            res.push([p.isSolved(), sol.steps.map(s => s.title)]);
        }}
        return res;
    """)
    assert all(ok for ok, _ in out)
    seen = {t for _, ts in out for t in ts}
    for want in titles:                      # each step shows up (a step can be empty by luck)
        assert any(t.startswith(want) for t in seen), (want, seen)


@pytest.mark.parametrize("call, reach", [
    ("S.cube2.lastLayerReach('lbl')", [27, 648]),             # 3^3 orientations, then 4! · 3^3
    ("S.pyraminxLBL.lastLayerReach()", [36]),                 # top centre 3 · even 3-cycles 3 · flips 4
    ("S.megaminx.lastLayerReach('ll4')", [16, 960, 81, 4860]),
    ("S.cube4.lastLayerReach('ll3')", [27, 1296, 20160]),
    # corners x wing parity; midges (even, flips in pairs: 12 x 8); wings (parity alg included)
    ("S.cube5.lastLayerReach('ll3')", [1296, 96, 40320]),
])
def test_each_last_layer_step_reaches_every_case_with_pure_algorithms(call, reach):
    out = js(f"return {call};")
    assert out["pure"] and out["reach"] == reach


def test_square1_short_method_never_uses_more_slashes_and_often_fewer():
    out = js("""
        const def = P.LIST.find(d => d.id === 'sq1'), res = [];
        for (let k = 0; k < 4; k++) {
            const p = def.build();
            def.scramble(p, rand).forEach(t => p.apply(t));
            const n = (m) => { const q = def.build(); q.rot = p.rot.slice(); const r = S.solve('sq1', q, m);
                               r.moves.forEach(t => q.apply(t)); return [q.isSolved(), r.moves.filter(t => t === '/').length]; };
            res.push([n('fast'), n('short')]);
        }
        return res;
    """)
    assert all(f[0] and s[0] for f, s in out)
    assert all(s[1] <= f[1] for f, s in out)


@pytest.mark.slow
def test_mirror_is_solved_by_cfop_then_its_centres_turned_home():
    # CFOP turns the whole cube and uses wide moves: the centres' frame must be read again.
    from rubik.api import solve as api_solve
    views = js("""
        const def = P.LIST.find(d => d.id === 'mirror'), out = [];
        for (let k = 0; k < 2; k++) {
            const p = def.build(); def.scramble(p, rand).forEach(t => p.apply(t));
            out.push({rot: p.rot, view: S.cube3View(p)});
        }
        return out;
    """)
    for v in views:
        for cross in "DU":
            moves = api_solve({"facelets": v["view"]["facelets"], "method": "cfop", "cross": cross, "ll": "4LLL"})["moves"]
            solved = js(f"""
                const p = P.mirror(); p.rot = {json.dumps(v["rot"])};
                const ms = S.fromCube3(p, {json.dumps(moves)}, {json.dumps(v["view"]["frame"])});
                const fix = S.mirrorCentres(p, ms);
                [...ms, ...fix].forEach(t => p.apply(t));
                return p.isSolved();
            """)
            assert solved, cross
