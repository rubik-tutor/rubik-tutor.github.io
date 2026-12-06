"""Tests for the 3D viewer.

The JavaScript model is checked *against the Python model* by running it in Node:
two independent implementations that must agree sticker for sticker.
"""

import json
import shutil
import subprocess
from importlib import resources

import pytest

from rubik.cfop.solver import solve_cfop
from rubik.cube import Cube
from rubik.notation import parse, random_scramble
from rubik.visual import cfop_html, model_data, moves_html

NODE = shutil.which("node")


def run_js_model(start: Cube, moves: list[str]) -> str:
    model_js = resources.files("rubik.web").joinpath("cube_model.js")
    data = {**model_data(), "start": start.facelets, "moves_to_apply": moves}
    script = f"""
        const {{ CubeModel }} = require({json.dumps(str(model_js))});
        const d = {json.dumps(data)};
        const m = new CubeModel(d.geometry, d.moves, d.start);
        for (const t of d.moves_to_apply) m.apply(t);
        process.stdout.write(m.facelets());
    """
    return subprocess.run([NODE, "-e", script], capture_output=True, text=True, check=True).stdout


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
@pytest.mark.parametrize(
    "alg",
    [
        "R U R' U'",
        "M2 E S' x y' z2 r u' f2 l b d",
        " ".join(random_scramble(30, seed=9)),
    ],
)
def test_javascript_model_agrees_with_python(alg):
    moves = parse(alg)
    start = Cube().apply(random_scramble(10, seed=1))
    assert run_js_model(start, moves) == start.apply(moves).facelets


def test_model_data_is_complete():
    data = model_data()
    assert len(data["geometry"]) == 54
    assert set(data["moves"]) == set("URFDLBMESxyzurfdlb")


def test_moves_page_embeds_the_data():
    html = moves_html(Cube().apply("R U"), ["U'", "R'"], "Demo")
    assert html.startswith("<!DOCTYPE html>")
    assert "/*__DATA_JSON__*/" not in html and "/*__MODEL_JS__*/" not in html
    assert '"moves": ["U\'", "R\'"]' in html
    assert "class CubeModel" in html


def test_script_injection_is_escaped():
    html = moves_html(Cube(), [], "x</script><b>")
    assert "x</script><b>" not in html


@pytest.mark.slow
def test_cfop_page_lists_every_step():
    scramble = random_scramble(20, seed=3)
    solution = solve_cfop(Cube().apply(scramble))
    html = cfop_html(solution, scramble)
    for step in solution.steps:
        assert json.dumps(step.title, ensure_ascii=False) in html


def run_node(script: str) -> str:
    return subprocess.run([NODE, "-e", script], capture_output=True, text=True, check=True).stdout


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_renderer_maths():
    """Quarter-turn rotation matches the integer model; the CSS matrix flips y."""
    renderer = resources.files("rubik.web").joinpath("renderer3d.js")
    model = resources.files("rubik.web").joinpath("cube_model.js")
    out = run_node(f"""
        const r = require({json.dumps(str(renderer))});
        const m = require({json.dumps(str(model))});
        const axis = [1, 0, 0], v = [0, 0, 1];
        const R = r.rotationMatrix(axis, -Math.PI / 2);   // clockwise quarter seen from +x
        const fv = R.map(row => Math.round(row[0]*v[0] + row[1]*v[1] + row[2]*v[2]));
        const iv = m.rotateQuarter(v, axis);
        const I = [[1,0,0],[0,1,0],[0,0,1]];
        process.stdout.write(JSON.stringify({{fv, iv, css: r.cssMatrix(I, [0, 60, 0])}}));
    """)
    data = json.loads(out)
    assert data["fv"] == data["iv"] == [0, 1, 0]  # front goes up, as R should do
    assert data["css"].endswith("0,-60,0,1)")       # "up" in our frame is negative y in CSS


def test_viewer_embeds_the_shared_renderer():
    html = moves_html(Cube(), ["R"], "Demo")
    assert "class CubeRenderer" in html and "/*__RENDERER_JS__*/" not in html


# -- the feel of a magnetic cube -----------------------------------------------------------
def _renderer(body: str):
    renderer = resources.files("rubik.web").joinpath("renderer3d.js")
    return json.loads(run_node(f"const r = require({json.dumps(str(renderer))});\n"
                               f"process.stdout.write(JSON.stringify((() => {{ {body} }})()));"))


SAMPLES = "const ps = Array.from({length: 401}, (_, i) => i / 400);"


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_without_magnets_the_turn_is_the_old_smooth_ease():
    out = _renderer(SAMPLES + """
        return [1, 2].map(q => ps.map(p => [r.turnProgress(p, q, 0), q * r.ease(p)]));
    """)
    for curve in out:
        assert all(abs(a - b) < 1e-12 for a, b in curve)


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_magnets_hold_then_snap_with_a_small_overshoot():
    out = _renderer(SAMPLES + """
        return [0.35, 0.65, 1].map(s => ({s, xs: ps.map(p => r.magnetEase(p, s)), ease: ps.map(r.ease)}));
    """)
    overshoots = []
    for c in out:
        xs, ease = c["xs"], c["ease"]
        assert abs(xs[0]) < 1e-12 and abs(xs[-1] - 1) < 1e-12       # starts and ends on a magnet
        assert xs[120] < ease[120]                                    # p = 0.3: the magnet still holds
        assert abs(xs[392] - 1) < 0.01                                # p = 0.98: settled
        overshoot = max(xs) - 1
        assert 0 < overshoot <= 0.1                                   # past the slot, less than 9°
        overshoots.append(overshoot)
    assert overshoots == sorted(overshoots)                           # stronger magnets snap harder


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_a_half_turn_clicks_at_every_quarter_and_stays_continuous():
    out = _renderer(SAMPLES + """
        return {
          xs: ps.map(p => r.turnProgress(p, 2, 1)),
          snaps2: r.snapTimes(2, 0.65), snaps1: r.snapTimes(1, 0.65), none: r.snapTimes(2, 0),
        };
    """)
    xs = out["xs"]
    assert abs(xs[0]) < 1e-12 and abs(xs[-1] - 2) < 1e-12
    assert abs(xs[200] - 1) < 0.01                       # halfway: resting on the middle magnet
    assert max(abs(b - a) for a, b in zip(xs, xs[1:])) < 0.12   # no jumps
    assert len(out["snaps2"]) == 2 and len(out["snaps1"]) == 1 and out["none"] == []
    assert 0 < out["snaps2"][0] < 0.5 < out["snaps2"][1] < 1


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_queued_moves_turn_faster_like_a_finger_trick_burst():
    out = _renderer("""
        return {
          plain: [r.turnDuration(5, 1, 0), 900 - 5 * 80],
          half: [r.turnDuration(5, 2, 0), r.turnDuration(5, 1, 0)],
          burst: [0, 1, 2, 4, 50].map(n => r.turnDuration(5, 1, n)),
        };
    """)
    assert out["plain"][0] == out["plain"][1]                 # nothing queued: as before
    assert out["half"][0] == 1.5 * out["half"][1]
    burst = out["burst"]
    assert burst == sorted(burst, reverse=True) and burst[1] < burst[0]
    assert burst[-1] >= 0.35 * burst[0] - 1e-9                # but never a blur


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_turn_sound_follows_the_speed_of_the_layer():
    # The "xoạch" of a turn is plastic sliding on plastic: loud while the layer moves
    # fast, silent when it rests. So the sound's envelope is the layer's angular speed.
    out = _renderer("""
        return {
          plain: r.turnSpeedEnvelope(1, 0, 200),
          strong: r.turnSpeedEnvelope(1, 1, 200),
          half: r.turnSpeedEnvelope(2, 0.65, 400),
        };
    """)
    plain, strong, half = out["plain"], out["strong"], out["half"]
    for env in (plain, strong):
        assert len(env) == 200 and abs(max(env) - 1) < 1e-12 and min(env) >= 0
        assert env[0] < 0.1 and env[-1] < 0.1                        # silent at rest
    assert 90 <= plain.index(1) <= 110                               # plain ease: loudest mid-turn
    assert 120 <= strong.index(1) <= 150                             # magnets: loudest at the snap
    loud = lambda env: sum(v > 0.5 for v in env)
    assert loud(strong) < loud(plain) / 2                            # ...and short: "xoạch", not "whoosh"
    # A half turn with magnets snaps twice: one loud burst in each half.
    assert max(half[:200]) > 0.8 and max(half[200:]) > 0.8
    assert min(half[170:230]) < 0.2                                  # resting on the middle magnet


# -- lighting: a gloss that follows the light, not the sticker ------------------------------
@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_view_normal_follows_the_camera():
    out = _renderer("""
        const I = [[1,0,0],[0,1,0],[0,0,1]], rr = (v) => v.map(x => Math.round(x * 1000) / 1000 + 0);
        return {
          front: rr(r.viewNormal(I, [0, 0, 1], {rx: 0, ry: 0})),
          upFromAbove: rr(r.viewNormal(I, [0, 1, 0], {rx: -90, ry: 0})),
          rightAfterY: rr(r.viewNormal(I, [1, 0, 0], {rx: 0, ry: -90})),
        };
    """)
    assert out["front"] == [0, 0, 1]                     # front face looks at the viewer
    assert out["upFromAbove"] == [0, 0, 1]               # camera above: the U face faces us
    assert out["rightAfterY"] == [0, 0, 1]               # orbit 90°: the R face comes to the front


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_faces_are_lit_by_their_angle_to_the_light():
    out = _renderer("""
        const L = r.LIGHT, H = r.GLOSS_DIR, n = (v) => { const k = Math.hypot(...v); return v.map(x => x / k); };
        return {
          toLight: r.faceLight(L), away: r.faceLight(L.map(x => -x)),
          viewer: r.faceLight([0, 0, 1]), half: r.faceLight(H), edgeOn: r.faceLight(n([1, 0, 0.05])),
        };
    """)
    for v in out.values():
        assert 0 <= v["light"] <= 1 and 0 <= v["gloss"] <= 1
    assert out["toLight"]["light"] == 1                  # full light
    assert 0.72 <= out["away"]["light"] < 0.8            # ambient floor: yellow must not turn olive
    assert out["half"]["gloss"] > 0.99                   # the highlight peaks at GLOSS_DIR
    assert out["viewer"]["gloss"] < out["half"]["gloss"]
    assert out["edgeOn"]["gloss"] < 0.05                 # and is a tight spot, not a wash


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_at_rest_the_top_face_shines_and_the_sides_do_not():
    # Default camera (rx -28°, ry -38°): a glossy cube should show its sheen on the top
    # face, so UV and matte differ at a glance; front and right stay readable.
    out = _renderer("""
        const I = [[1,0,0],[0,1,0],[0,0,1]], cam = {rx: -28, ry: -38};
        return Object.fromEntries([['U', [0,1,0]], ['F', [0,0,1]], ['R', [1,0,0]]]
          .map(([k, n]) => [k, r.faceLight(r.viewNormal(I, n, cam))]));
    """)
    assert out["U"]["gloss"] > 0.3
    assert out["F"]["gloss"] < 0.05 and out["R"]["gloss"] < 0.05
    assert min(v["light"] for v in out.values()) >= 0.78    # front and right stay bright


# -- the gaps between pieces: dark at rest, inner plastic only where a layer opens ------------
@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_only_faces_on_the_turning_cut_show_the_inner_plastic():
    # The inner faces are the walls of the gaps between pieces. At rest a wall is seen
    # only through the anti-aliased seam between two tiles, where a light inner colour
    # reads as grey dots. So walls stay dark, and only the two faces on the plane that
    # opens during a turn (R: between x = 1 and x = 0) take the inner colour.
    out = _renderer("""
        const X = [1, 0, 0], Y = [0, 1, 0];
        return {
          rLayerWall:   r.isCutFace([1, 0, 1], [-1, 0, 0], X, [1]),    // R piece, facing M
          mSliceWall:   r.isCutFace([0, 1, 0], [1, 0, 0], X, [1]),     // M piece, facing R
          deeperWall:   r.isCutFace([0, 0, 1], [-1, 0, 0], X, [1]),    // M facing L: stays shut
          sideWall:     r.isCutFace([1, 0, 1], [0, 1, 0], X, [1]),     // inside the R layer
          outward:      r.isCutFace([1, 0, 0], [1, 0, 0], X, [1]),     // the R face itself
          sliceBothCut: [r.isCutFace([0, 0, 1], [0, 1, 0], Y, [0]), r.isCutFace([0, 0, 1], [0, -1, 0], Y, [0])],
          wideMove:     [r.isCutFace([0, 1, 1], [-1, 0, 0], X, [1, 0]), r.isCutFace([1, 1, 1], [-1, 0, 0], X, [1, 0])],
        };
    """)
    assert out["rLayerWall"] and out["mSliceWall"]
    assert not (out["deeperWall"] or out["sideWall"] or out["outward"])
    assert out["sliceBothCut"] == [True, True]           # E opens on both sides
    assert out["wideMove"] == [True, False]              # Rw: the cut is between M and L
