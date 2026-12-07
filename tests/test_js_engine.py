"""The JavaScript engine (rubik/web/engine/*.js) must agree with the Python package.

The static site (GitHub Pages) has no Python, so the solver runs in the browser.
Rather than trusting a hand port, every test here runs the JS engine under Node and
compares it with the Python implementation it was ported from:

* the same facelet moves, parser and notation algebra,
* the same cubie reading and the same verdict on invalid cubes,
* the same coordinates and the same pattern databases (compared by histogram),
* the same CFOP lesson, word for word, and the same optimal solutions —
  both engines search in the same order, so they find the same answer.

The site is built once per session with :func:`rubik.site.build_site`, so these
tests also check that the build contains everything the engine imports.
"""

import json
import re
import shutil
import subprocess
from collections import Counter

import pytest

from rubik import api
from rubik.cube import MOVES, Cube
from rubik.cubie import CubieCube, InvalidCube
from rubik.notation import invert, move_count, parse, random_scramble, simplify
from rubik.site import asset_version, build_site, site_files

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")

MODULES = ("cube", "notation", "cubie", "coords", "tables", "search", "twophase", "cfop", "tutor", "api")


@pytest.fixture(scope="session")
def engine_dir(tmp_path_factory):
    out = tmp_path_factory.mktemp("site")
    build_site(out)
    return out / "static" / "engine"


@pytest.fixture(scope="session")
def js(engine_dir):
    """Run an async JS function body with every engine module imported; return its JSON."""

    def run(body: str, timeout: float = 120):
        # Same URLs as in the browser, version included: a module imported once with
        # and once without "?v=" would be two separate copies with separate state.
        version = asset_version()
        imports = "\n".join(f"import * as {m} from {json.dumps((engine_dir / (m + '.js')).as_uri() + '?v=' + version)};"
                            for m in MODULES)
        script = f"{imports}\nconst out = await (async () => {{ {body} }})();\n" \
                 "process.stdout.write(JSON.stringify(out));"
        done = subprocess.run([NODE, "--input-type=module", "-e", script],
                              capture_output=True, text=True, timeout=timeout)
        if done.returncode:
            raise AssertionError(done.stderr)
        return json.loads(done.stdout)

    return run


SCRAMBLES = [
    "R U R' U'",
    "F2 D' L B2 U R' F D2",
    " ".join(random_scramble(25, seed=1)),
    " ".join(random_scramble(25, seed=2)),
]


# ---------------------------------------------------------------------------
# The site itself
# ---------------------------------------------------------------------------

def test_site_has_the_app_the_engine_and_its_data():
    files = site_files()
    for path in ("index.html", "static/app.js", "static/app.css", "static/renderer3d.js",
                 "static/engine/worker.js", "static/engine/api.js", "static/engine/data.js"):
        assert path in files, path
    # GitHub Pages serves a project under /<repo>/: every link must be relative.
    index = files["index.html"].decode()
    assert 'src="/' not in index and 'href="/' not in index
    assert ".nojekyll" in files  # keep GitHub Pages from running Jekyll


def test_every_asset_link_carries_the_content_version():
    # GitHub Pages lets browsers cache each file for 10 minutes. Right after a deploy a
    # browser could mix a new app.js with an old renderer3d.js and break. A version
    # computed from the content of every file, on every link, makes a deploy all-or-nothing.
    files = site_files()
    v = asset_version()
    assert re.fullmatch(r"[0-9a-f]{10}", v)
    refs = re.findall(r'(?:src|href)="(static/[^"]+)"', files["index.html"].decode())
    linked = {r.split("?")[0] for r in refs}
    workers = {"static/twisty_worker.js"}   # started by app.js, not linked by the page
    pages = {n for n in files if n.startswith("static/") and not n.startswith("static/engine/")} - workers
    assert linked == pages and all(r.endswith("?v=" + v) for r in refs), refs
    assert f'"static/engine/worker.js?v={v}"' in files["static/app.js"].decode()
    assert f'"static/twisty_worker.js?v={v}"' in files["static/app.js"].decode()
    # the classic worker loads its scripts with importScripts: versioned too
    loaded = re.findall(r'"([\w.]+\.js[^"]*)"', files["static/twisty_worker.js"].decode())
    assert loaded and all(s.endswith("?v=" + v) for s in loaded), loaded
    for name, data in files.items():
        if name.startswith("static/engine/") and name.endswith(".js"):
            imports = re.findall(r'from "(\./[^"]+)"', data.decode())
            assert all(i.endswith("?v=" + v) for i in imports), (name, imports)
    assert asset_version({"a": b"1"}) != asset_version({"a": b"2"})


def test_engine_data_comes_from_python(js):
    out = js("return {model: await api.handle('model', {}), algs: await api.handle('algorithms', {})};")
    assert out["model"] == json.loads(json.dumps(api.model()))
    assert out["algs"] == json.loads(json.dumps(api.algorithms()))


# ---------------------------------------------------------------------------
# Facelets and notation
# ---------------------------------------------------------------------------

def test_every_move_permutes_stickers_like_python(js):
    tokens = sorted(MOVES)
    out = js(f"return {json.dumps(tokens)}.map((t) => new cube.Cube().apply(t).facelets);")
    assert out == [Cube().apply(t).facelets for t in tokens]


@pytest.mark.parametrize("text", ["[R, U]", "(R U)3 R2'", "Rw2 M' x y2 z'", "[F: R U R' U']", "R’ U′ (f r)2"])
def test_parser_agrees_with_python(js, text):
    assert js(f"return notation.parse({json.dumps(text)});") == parse(text)


def test_parser_rejects_what_python_rejects(js):
    out = js("return ['R Q', '(R U', '[R U]'].map((t) => { try { notation.parse(t); return 'ok'; } "
             "catch (e) { return 'error'; } });")
    assert out == ["error"] * 3


def test_notation_algebra(js):
    alg = parse("R U U' R' L R L2 M2 x F")
    out = js(f"const a = {json.dumps(alg)}; return [notation.invert(a), notation.simplify(a), "
             "notation.moveCount(a), notation.moveCount(a, 'QTM')];")
    assert out == [invert(alg), simplify(alg), move_count(alg), move_count(alg, "QTM")]


def test_random_scramble_follows_the_rules(js):
    moves = js("return notation.randomScramble(200, 7);")
    assert len(moves) == 200 and moves == js("return notation.randomScramble(200, 7);")  # seeded
    for a, b in zip(moves, moves[1:]):
        assert a[0] != b[0]


# ---------------------------------------------------------------------------
# Cubies and coordinates
# ---------------------------------------------------------------------------

def test_cubie_reading_agrees_with_python(js):
    facelets = [Cube().apply(s).apply("y x'").facelets for s in SCRAMBLES]
    out = js(f"return {json.dumps(facelets)}.map((f) => {{ const c = cubie.CubieCube.fromFacelets(f); "
             "return [c.cp, c.co, c.ep, c.eo, c.toFacelets()]; });")
    for f, (cp, co, ep, eo, back) in zip(facelets, out):
        c = CubieCube.from_cube(Cube(f))
        assert (tuple(cp), tuple(co), tuple(ep), tuple(eo)) == (c.cp, c.co, c.ep, c.eo)
        assert back == c.to_cube().facelets


def _broken(kind: str) -> str:
    s = list(Cube().facelets)
    if kind == "twist":  # turn the URF corner in place
        s[8], s[9], s[20] = s[20], s[8], s[9]
    elif kind == "flip":  # flip the UF edge
        s[7], s[19] = s[19], s[7]
    elif kind == "parity":  # swap two edges
        s[5], s[7], s[10], s[19] = s[7], s[5], s[19], s[10]
    elif kind == "colors":  # UF edge shows white + yellow (and DF green + green)
        s[19], s[28] = s[28], s[19]
    return "".join(s)


@pytest.mark.parametrize("kind", ["twist", "flip", "parity", "colors"])
def test_invalid_cubes_are_explained_like_python(js, kind):
    facelets = _broken(kind)
    with pytest.raises(InvalidCube) as info:
        CubieCube.from_cube(Cube(facelets)).verify()
    assert info.value.kind == kind
    out = js(f"return await api.handle('state', {{facelets: {json.dumps(facelets)}}});")
    assert out == api.state({"facelets": facelets})


def test_coordinates_agree_with_python(js):
    from rubik.coords import COORDS
    import random

    rng = random.Random(3)
    cubes = [CubieCube.random(rng) for _ in range(20)]
    data = [[list(c.cp), list(c.co), list(c.ep), list(c.eo)] for c in cubes]
    names = [n for n in COORDS if n != "ud_edges"]
    out = js(f"return {json.dumps(data)}.map(([cp, co, ep, eo]) => {{ const c = new cubie.CubieCube(cp, co, ep, eo); "
             f"return {json.dumps(names)}.map((n) => coords.COORDS[n].get(c)); }});")
    assert out == [[COORDS[n].get(c) for n in names] for c in cubes]


def test_pruning_tables_have_the_same_depth_histograms(js):
    from rubik.tables import pruning_table

    names = ["phase1_twist", "phase1_flip", "phase2_corners", "phase2_edges", "corners", "u_edges", "d_edges"]
    out = js(f"return {json.dumps(names)}.map((n) => {{ const h = {{}}; "
             "for (const d of tables.pruningTable(n)) h[d] = (h[d] || 0) + 1; return h; });")
    for name, histogram in zip(names, out):
        assert {int(k): v for k, v in histogram.items()} == dict(Counter(pruning_table(name))), name


# ---------------------------------------------------------------------------
# Solvers
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("scramble", ["R U2 F' L D", "F2 D' L B2 U R' F"])
def test_optimal_solutions_are_identical(js, scramble):
    from rubik.twophase import optimal_solve

    out = js(f"return twophase.optimalSolve(cubie.CubieCube.fromFacelets(new cube.Cube().apply({json.dumps(scramble)}).facelets), 9);")
    assert out == optimal_solve(CubieCube.from_cube(Cube().apply(scramble)), max_depth=9)


def test_two_phase_solves_random_states(js):
    import random

    rng = random.Random(11)
    cubes = [CubieCube.random(rng) for _ in range(5)]
    data = [[list(c.cp), list(c.co), list(c.ep), list(c.eo)] for c in cubes]
    out = js(f"return {json.dumps(data)}.map(([cp, co, ep, eo]) => "
             "twophase.solve(new cubie.CubieCube(cp, co, ep, eo), {timeout: 5}).moves);")
    for c, moves in zip(cubes, out):
        assert c.apply(moves) == CubieCube()
        assert len(moves) <= 22


@pytest.mark.parametrize("scramble", SCRAMBLES[1:])
@pytest.mark.parametrize("cross", ["U", "D", "F"])
def test_cfop_lesson_is_identical(js, scramble, cross):
    payload = {"scramble": scramble, "method": "cfop", "cross": cross, "ll": "4LLL"}
    out = js(f"return await api.handle('solve', {json.dumps(payload)});")
    expected = api.solve(payload)
    out.pop("seconds"), expected.pop("seconds")
    assert out == json.loads(json.dumps(expected))


def test_full_pll_lesson_is_identical(js):
    payload = {"scramble": SCRAMBLES[2], "method": "cfop", "cross": "U", "ll": "full-pll"}
    out = js(f"return await api.handle('solve', {json.dumps(payload)});")
    expected = api.solve(payload)
    out.pop("seconds"), expected.pop("seconds")
    assert out == json.loads(json.dumps(expected))


def test_hint_is_identical_near_the_end(js):
    payload = {"scramble": "R U R' F2 D", "cross": "D"}
    assert js(f"return await api.handle('hint', {json.dumps(payload)});") == json.loads(json.dumps(api.hint(payload)))


@pytest.mark.parametrize("payload", [{"scramble": "R Q"}, {"facelets": "abc"}, {}, {"scramble": "R", "cross": "X"}])
def test_bad_requests_fail_with_the_same_message(js, payload):
    with pytest.raises(api.ApiError) as info:
        api.state(payload)
    out = js(f"try {{ await api.handle('state', {json.dumps(payload)}); return null; }} "
             "catch (e) { return [e.name, e.message]; }")
    assert out == ["ApiError", str(info.value)]


def test_the_browser_proves_optimality_deeper_than_python(js):
    # 9 moves from solved: beyond Python's cheap depth (8), within the browser's (11).
    payload = {"scramble": "R U F2 L D B2 R2 U2 F", "cross": "D"}
    out = js(f"return await api.handle('hint', {json.dumps(payload)});")
    assert out["shortest"]["optimal"] and len(out["shortest"]["moves"]) == 9
    assert out["best_first"]["distance"] == 9 and "F'" in out["best_first"]["moves"]


def test_ida_star_lower_bound_and_deadline_like_python(js):
    out = js("""
        const start = new cube.Cube().apply("F2 U' R L B D2 F' U2").facelets;
        const apply = (s, m) => new cube.Cube(s).applyMove(m).facelets;
        const solved = (s) => new cube.Cube(s).isSolved();
        const r = search.iddfs(start, solved, cube.FACE_TURNS, apply, 8, search.now() + 0.2);
        const short = search.iddfs(new cube.Cube().apply("F2 U' R L").facelets, solved, cube.FACE_TURNS, apply, 2);
        return [r.timedOut, r.path, r.lowerBound >= 1, short.lowerBound];
    """)
    assert out == [True, None, True, 3]


@pytest.mark.parametrize("name", ["E", "Na", "V", "Ua"])
def test_pll_hints_answer_within_the_budget(js, name):
    # These took 45-55 s each before the search got a time budget.
    from rubik.cfop.algorithms import PLL

    alg = next(c.alg for c in PLL if c.name == name)
    facelets = Cube().apply(invert(parse(alg))).facelets
    out = js(f"""
        api.handle('warm');
        const t = performance.now();
        const h = api.handle('hint', {{facelets: {json.dumps(facelets)}, cross: 'D'}});
        return [h, (performance.now() - t) / 1000];
    """)
    hint, seconds = out
    assert seconds < 4.0
    assert hint["stage"] == "PLL" and hint["next_step"]["stage"] == "PLL"
    moves = hint["shortest"]["moves"]
    assert Cube(facelets).apply(moves).is_solved()
    assert hint["shortest"]["lower_bound"] <= len(moves)


def test_the_time_budget_does_not_pay_for_building_tables(js):
    # A cold engine (no "warm") still proves a 9-move hint optimal: the ~2 s table
    # build happens before the clock starts.
    out = js("""return tutor.shortestSolution(new cube.Cube().apply("R U F2 L D B2 R2 U2 F"));""")
    assert out["optimal"] and len(out["moves"]) == 9
