"""The generic twisty-puzzle model (twisty.js + puzzles.js), run under Node.

One idea builds every puzzle: a convex solid cut by planes, moves = "turn the pieces on
one side of a plane". The strongest check that the idea is implemented right is the
3x3: built this generic way, it must agree with the Python Cube sticker for sticker.
The other puzzles are checked by their known anatomy (how many pieces and stickers of
each kind) and by group facts (a move repeated `order` times is the identity, ...).
"""

import json
import shutil
import subprocess
from importlib import resources

import pytest

from rubik.cube import Cube
from rubik.notation import random_scramble

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
WEB = resources.files("rubik.web")
PUZZLES = str(WEB.joinpath("puzzles.js"))
TWISTY = str(WEB.joinpath("twisty.js"))


def js(body: str):
    script = (f"const T = require({json.dumps(TWISTY)}); const P = require({json.dumps(PUZZLES)});\n"
              "let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;\n"
              f"process.stdout.write(JSON.stringify((() => {{ {body} }})()));")
    out = subprocess.run([NODE, "-e", script], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


# -- the 3x3, built generically, is the Python cube -------------------------------------------
@pytest.mark.parametrize("alg", [
    "R U R' U'",
    "M2 E S' x y' z2 r u' f2 l b d",
    " ".join(random_scramble(30, seed=4)),
])
def test_generic_3x3_agrees_with_python_sticker_for_sticker(alg):
    moves = alg.split()
    out = js(f"const p = P.cube(3); for (const m of {json.dumps(moves)}) p.apply(m); return P.cubeFacelets(p, 3);")
    assert out == Cube().apply(moves).facelets


def test_mirror_cube_uses_the_3x3_mechanism():
    # Same moves, same slots: after any sequence, each piece sits in the slot (and with
    # the orientation) it would have on a 3x3. Compare centres slot by slot.
    moves = random_scramble(25, seed=8)
    out = js(f"""
        const m = P.mirror(), c = P.cube(3), ms = {json.dumps(moves)};
        for (const t of ms) {{ m.apply(t); c.apply(t); }}
        const key = (v) => v.map((x) => Math.round(x)).join(',');
        // the 3x3's piece centres are the mechanism slots (-1..1) too
        const slotOfHome = new Map(c.pieces.map((p, i) => [key(p.center), i]));
        return m.pieces.map((p, i) => [key(m.center(i)), key(c.center(slotOfHome.get(key(p.center))))]);
    """)
    assert all(a == b for a, b in out)


# -- anatomy ----------------------------------------------------------------------------------
def anatomy(build):
    """Count pieces by number of stickers: {stickers per piece: how many pieces}."""
    return js(f"""
        const p = {build};
        const count = {{}};
        for (const piece of p.pieces) {{
            const k = piece.faces.filter(f => f.color !== null).length;
            count[k] = (count[k] || 0) + 1;
        }}
        return count;
    """)


@pytest.mark.parametrize("build, expected", [
    ("P.cube(2)", {"3": 8}),
    ("P.cube(3)", {"0": 1, "1": 6, "2": 12, "3": 8}),
    ("P.cube(4)", {"0": 8, "1": 24, "2": 24, "3": 8}),
    ("P.mirror()", {"0": 1, "1": 6, "2": 12, "3": 8}),
    # 4 tips + 4 three-coloured centres, 6 edges, and the inner core.
    ("P.pyraminx()", {"0": 1, "3": 8, "2": 6}),
    ("P.skewb()", {"1": 6, "3": 8}),
    ("P.megaminx()", {"0": 1, "1": 12, "2": 30, "3": 20}),
    # top and bottom: 4 corners (3 stickers) + 4 edges (2); middle: two halves (3 each).
    ("P.square1()", {"3": 10, "2": 8}),
])
def test_each_puzzle_has_its_real_pieces(build, expected):
    assert anatomy(build) == expected


# -- moves ------------------------------------------------------------------------------------
@pytest.mark.parametrize("build, move, order", [
    ("P.cube(2)", "R", 4), ("P.cube(4)", "2R", 4), ("P.cube(4)", "Rw", 4),
    ("P.pyraminx()", "U", 3), ("P.pyraminx()", "r", 3),
    ("P.skewb()", "R", 3), ("P.megaminx()", "BR", 5), ("P.megaminx()", "R++", 5),
    ("P.square1()", "U", 12), ("P.square1()", "/", 2), ("P.mirror()", "M", 4),
])
def test_a_move_repeated_order_times_is_the_identity(build, move, order):
    out = js(f"""
        const p = {build};
        const states = [];
        for (let k = 1; k <= {order}; k++) {{ p.apply({json.dumps(move)}); states.push(p.isSolved()); }}
        return states;
    """)
    assert out == [False] * (order - 1) + [True]


@pytest.mark.parametrize("build, move, turned", [
    ("P.cube(4)", "R", 16), ("P.cube(4)", "Rw", 32), ("P.cube(4)", "2R", 16),
    ("P.pyraminx()", "u", 1), ("P.pyraminx()", "U", 1 + 1 + 3),   # tip, centre, 3 edges
    ("P.skewb()", "R", 4 + 3), ("P.megaminx()", "U", 1 + 5 + 5),
    ("P.megaminx()", "D++", 62 + 1 - 11),                          # all but the U layer
    ("P.square1()", "U", 8), ("P.square1()", "/", 4 + 1 + 4),
])
def test_a_move_turns_the_right_pieces(build, move, turned):
    assert js(f"const p = {build}; return p.layer(p.parse({json.dumps(move)}).move).length;") == turned


def test_tokens_parse_and_invert_in_each_notation():
    out = js("""
        const c = P.cube(4), m = P.megaminx(), s = P.square1();
        return [c.invert("R"), c.invert("R'"), c.invert("R2"), c.invert("3Rw"), c.invert("2R2'"),
                m.invert("R++"), m.invert("D--"), m.invert("BR2"),
                s.invert("U"), s.invert("D3"), s.invert("U-5"), s.invert("U6"), s.invert("/")];
    """)
    assert out == ["R'", "R", "R2", "3Rw'", "2R2",
                   "R--", "D++", "BR2'",
                   "U'", "D-3", "U5", "U6", "/"]


def test_unknown_moves_are_refused():
    out = js("""
        const p = P.pyraminx(), bad = [];
        for (const t of ["M", "R0", "Rx", "", "U++"]) { try { p.parse(t); } catch (e) { bad.push(t); } }
        return bad;
    """)
    assert out == ["M", "R0", "Rx", "", "U++"]


# -- the Square-1 slice rule ----------------------------------------------------------------------
def test_square1_slice_is_blocked_by_a_piece_across_the_cut():
    # In cube shape the cut runs between an edge and a corner. Turning U by 30° (an
    # edge's width) keeps a boundary on the cut — (1,0) / is a legal, common move — but
    # 60° puts a corner right across it.
    out = js("""
        const s = P.square1(), seen = [s.canApply('/')];
        for (let k = 0; k < 3; k++) { s.apply('U'); seen.push(s.canApply('/')); }
        s.apply("U'");
        let refused = false; try { s.apply('/'); } catch (e) { refused = true; }
        return [...seen, refused];
    """)
    assert out == [True, True, False, True, True]


def test_square1_out_of_shape_is_not_solved_even_if_faces_look_plain():
    out = js("""
        const s = P.square1(); s.apply('/'); s.apply('U6'); s.apply('/');
        const a = s.isSolved(); s.apply('/'); s.apply('U6'); s.apply('/');
        return [a, s.isSolved()];
    """)
    assert out == [False, True]


def test_square1_notation_text():
    assert js("return P.square1Text(['U3', \"D'\", '/', 'D2', '/', 'U']);") == "(3,-1) / (0,2) / (1,0)"


# -- solved, in any orientation ------------------------------------------------------------------
def test_solved_means_plain_flat_faces_in_any_orientation():
    out = js("""
        const c = P.cube(2); c.apply('x'); c.apply("y2");
        const m = P.mirror(); m.apply('R'); const mirrorAfterR = m.isSolved(); m.apply("R'");
        return [c.isSolved(), mirrorAfterR, m.isSolved()];
    """)
    assert out == [True, False, True]


# -- which inner faces show -------------------------------------------------------------------------
def test_inner_plastic_shows_only_where_a_shape_mod_leaves_it_uncovered():
    out = js("""
        const m = P.mirror(), s = P.square1(), k = P.skewb();
        const counts = [m.exposedInner().size, s.exposedInner().size, k.exposedInner().size];
        m.apply('R'); s.apply('U'); s.apply('/'); k.apply('R');
        counts.push(m.exposedInner().size, s.exposedInner().size, k.exposedInner().size);
        m.apply("R'"); s.apply('/'); s.apply("U'");
        counts.push(m.exposedInner().size, s.exposedInner().size);
        return counts;
    """)
    solved, turned, back = out[:3], out[3:6], out[6:]
    assert solved == [0, 0, 0]
    assert turned[0] > 0 and turned[1] > 0     # an uneven R, and Square-1 out of shape, uncover plastic
    assert turned[2] == 0                      # a Skewb keeps its shape: never computed, never shown
    assert back == [0, 0]


# -- scrambles ------------------------------------------------------------------------------------
def test_every_scramble_applies_and_its_inverse_solves():
    out = js("""
        return P.LIST.filter(p => !p.cube3).map(def => {
            const p = def.build(), moves = def.scramble(p, rand);
            moves.forEach(t => p.apply(t));
            const scrambled = !p.isSolved();
            [...moves].reverse().forEach(t => p.apply(p.invert(t)));
            return [def.id, moves.length, scrambled, p.isSolved()];
        });
    """)
    lengths = {"222": 11, "444": 40, "555": 60, "mirror": 20, "skewb": 11, "megaminx": 77}
    for pid, n, scrambled, solved in out:
        assert scrambled and solved, pid
        if pid in lengths:
            assert n == lengths[pid], pid
        if pid == "pyraminx":
            assert 11 <= n <= 15
        if pid == "sq1":
            assert n >= 24


def test_every_pad_button_is_a_valid_move():
    out = js("""
        const bad = [];
        for (const def of P.LIST.filter(p => !p.cube3)) {
            const p = def.build();
            for (const t of [...def.pad, ...def.more]) { try { p.parse(t); } catch (e) { bad.push(def.id + ':' + t); } }
            for (const k of def.keys) { try { p.parse(k === 'X' || k === 'Y' || k === 'Z' ? k.toLowerCase() : k); }
                                        catch (e) { bad.push(def.id + ':key ' + k); } }
        }
        return bad;
    """)
    assert out == []


# -- the polygon renderer's maths ---------------------------------------------------------------
RENDERER = str(WEB.joinpath("twisty_renderer.js"))


def render_js(body: str):
    script = (f"const R = require({json.dumps(RENDERER)});\n"
              f"process.stdout.write(JSON.stringify((() => {{ {body} }})()));")
    return json.loads(subprocess.run([NODE, "-e", script], capture_output=True, text=True, check=True).stdout)


def test_a_face_div_faces_outwards():
    # The front face of a cube (normal +z) must land in CSS like an untransformed div:
    # local x -> CSS x, local y -> CSS y (down), local z (the div's front) -> CSS +z.
    out = render_js("""
        const f = R.faceFrame([[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], [0, 0, 1], 60);
        return {css: f.css, w: f.width, h: f.height};
    """)
    nums = [float(x) for x in out["css"][len("matrix3d("):-1].split(",")]
    assert nums[0:3] == [1, 0, 0] and nums[4:7] == [0, 1, 0] and nums[8:11] == [0, 0, 1]
    assert nums[12:15] == [-60, -60, 60]        # top-left corner: x = -1, y = +1 (up), z = 1
    assert out["w"] == out["h"] == 120


def test_inset_polygon_moves_every_edge_inwards():
    out = render_js("""
        const sq = R.insetPolygon([[0, 0], [10, 0], [10, 10], [0, 10]], 2);
        const tri = R.insetPolygon([[0, 0], [0, 10], [10, 0]], 1);      // clockwise order
        const tiny = R.insetPolygon([[0, 0], [2, 0], [2, 2], [0, 2]], 5);
        return {sq, tri, tiny};
    """)
    assert [[round(v, 6) for v in p] for p in out["sq"]] == [[2, 2], [8, 2], [8, 8], [2, 8]]
    assert all(min(p) >= 1 - 1e-9 for p in out["tri"])      # 1 px from both legs
    assert all(0 < v < 2 for p in out["tiny"] for v in p)   # too small: shrunk, not flipped


def test_rounded_path_is_closed():
    path = render_js("return R.roundedPath([[0, 0], [10, 0], [10, 10]], 2);")
    assert path.startswith("M") and path.endswith("Z") and path.count("Q") == 3
