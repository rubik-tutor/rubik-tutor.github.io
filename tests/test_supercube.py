"""Two-phase with centre spins (web/engine/supercube.js): the Mirror cube's solver.

A Mirror cube is a 3x3 whose centres show which way they face. The old route solved
the 54 stickers with the 3x3's two-phase solver (~20 moves), then turned the centres
home with centre-only algorithms: ~53 moves more on average, 82 at worst. The
supercube solver searches the stickers and the spins together. These tests check that
its solutions really solve both, stay short, and come quickly even where the first
version took minutes (a solved cube with two side centres turned a quarter).

JavaScript only (the Mirror cube lives in the web app), run under Node.
"""

import json
import shutil
import subprocess
from importlib import resources

import pytest

from rubik.site import asset_version, build_site

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
WEB = resources.files("rubik.web")


@pytest.fixture(scope="module")
def js(tmp_path_factory):
    engine = tmp_path_factory.mktemp("site")
    build_site(engine)
    engine = engine / "static" / "engine"
    version = asset_version()
    url = lambda m: json.dumps((engine / f"{m}.js").as_uri() + "?v=" + version)  # noqa: E731
    classic = {name: json.dumps(str(WEB.joinpath(f"{name}.js"))) for name in ("twisty", "puzzles", "twisty_solver")}

    def run(body: str, timeout: float = 300):
        script = (f"import * as SC from {url('supercube')}; import * as api from {url('api')};\n"
                  f"import {{ CubieCube }} from {url('cubie')}; import {{ randomScramble }} from {url('notation')};\n"
                  "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);\n"
                  f"const T = require({classic['twisty']}), P = require({classic['puzzles']}), "
                  f"S = require({classic['twisty_solver']});\n"
                  "let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;\n"
                  f"const out = await (async () => {{ {body} }})();\nprocess.stdout.write(JSON.stringify(out));")
        done = subprocess.run([NODE, "--input-type=module", "-e", script], capture_output=True, text=True, timeout=timeout)
        if done.returncode:
            raise AssertionError(done.stderr)
        return json.loads(done.stdout)

    return run


def test_spins_add_up_per_face(js):
    assert js("return SC.spinsOf(['U', 'R', \"U'\", 'F2', 'R', 'R2']);") == [0, 0, 2, 0, 0, 0]
    assert js("return SC.spinsOf(['L', \"B'\"], [0, 0, 0, 0, 3, 1]);") == [0, 0, 0, 0, 0, 0]


def test_scrambles_are_solved_stickers_and_centres_in_few_moves(js):
    out = js("""
        SC.prepareTables();
        const res = [];
        for (let k = 0; k < 8; k++) {
            const scramble = randomScramble(25, 100 + k), cube = new CubieCube().apply(scramble);
            const spins = SC.spinsOf(scramble), r = SC.solve(cube, spins, { timeout: 1 });
            res.push([cube.apply(r.moves).isSolved(), SC.spinsOf(r.moves, spins), r.moves.length]);
        }
        return res;
    """)
    assert all(solved and spins == [0] * 6 for solved, spins, _ in out)
    lengths = [n for *_, n in out]
    assert max(lengths) <= 30
    assert sum(lengths) / len(lengths) <= 26      # the old route: ~20 + ~53


@pytest.mark.parametrize("spins", [
    "200000",   # the U centre half a turn: 12 moves of centre algorithm, 17 here
    "110000",   # U and R a quarter each
    "000011",   # L and B a quarter: two odd side centres — took minutes before phase 1's tables
    "322322",   # no odd side centre, but no short phase 2 either
    "311001",   # three odd side centres
])
def test_a_solved_cube_with_centres_turned(js, spins):
    out = js(f"""
        const spins = {json.dumps([int(c) for c in spins])}, started = performance.now();
        SC.prepareTables();
        const t = performance.now(), r = SC.solve(new CubieCube(), spins, {{ timeout: 1 }});
        return [new CubieCube().apply(r.moves).isSolved(), SC.spinsOf(r.moves, spins), r.moves.length,
                (performance.now() - t) / 1000];
    """)
    solved, after, length, seconds = out
    assert solved and after == [0] * 6
    assert length <= 26
    assert seconds < 15


def test_impossible_spins_are_refused(js):
    # One quarter turn too many: an odd total with the corners in place cannot happen.
    out = js("""
        let err = null;
        try { SC.solve(new CubieCube(), [1, 0, 0, 0, 0, 0]); } catch (e) { err = e.message; }
        return [err, SC.solve(new CubieCube(), [0, 0, 0, 0, 0, 0]).moves];
    """)
    assert "parity" in out[0]
    assert out[1] == []


def test_the_api_takes_the_centres_with_the_two_phase_method(js):
    out = js("""
        const facelets = new CubieCube().apply(["R", "U"]).toFacelets();
        const r = api.solve({ facelets, method: "twophase", centres: [1, 1, 0, 0, 0, 0] });
        const bad = [[1, 0, 0, 0, 0, 0], [0, 0, 0], "x"].map((centres) => {
            try { api.solve({ facelets, method: "twophase", centres }); return null; } catch (e) { return e.name; }
        });
        return { steps: r.steps.map((s) => s.stage), moves: r.moves, bad };
    """)
    assert out["steps"] == ["Pha 1", "Pha 2"]
    assert out["bad"] == ["ApiError"] * 3
    assert 2 <= len(out["moves"]) <= 26


def test_a_mirror_cube_is_solved_with_its_centres_and_needs_no_centre_step(js):
    # The whole route of the app: the Mirror read as a 3x3 in the frame of its centres,
    # the spins read in the same frame, the solution turned back to the way it is held.
    out = js("""
        const def = P.LIST.find((d) => d.id === "mirror"), res = [];
        for (let k = 0; k < 5; k++) {
            const p = def.build();
            def.scramble(p, rand).forEach((t) => p.apply(t));
            if (k === 1) ["x", "M", "y'"].forEach((t) => p.apply(t));
            if (k === 2) ["E", "S2", "R"].forEach((t) => p.apply(t));
            if (k === 3) { const q = def.build(); "U R L U2 R' L' U R L U2 R' L'".split(" ").forEach((t) => q.apply(t)); p.rot = q.rot; }
            const view = S.cube3View(p), spins = S.centreSpins(p, view.frame);
            const r = api.solve({ facelets: view.facelets, method: "twophase", centres: spins });
            const moves = S.fromCube3(p, r.moves, view.frame), left = S.mirrorCentres(p, moves);
            moves.forEach((t) => p.apply(t));
            res.push([p.isSolved(), left.length, moves.length]);
        }
        return res;
    """)
    assert [solved for solved, *_ in out] == [True] * 5
    assert [left for _, left, _ in out] == [0] * 5
    assert max(n for *_, n in out) <= 30
