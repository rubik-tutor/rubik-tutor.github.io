"""Tests for camera_scan.js: reading a real 3x3 cube's colours from camera frames.

The pipeline, tested stage by stage under Node with synthetic but realistic data:
  pixels  -> sampleFace (median of the inside of each sticker, glare dropped)
  colours -> decode (compare with the six centres in CIELAB, then decode *pieces*:
             every corner and edge must exist exactly once, the cube's laws must hold,
             and a face held at a quarter turn is found and turned back).
The ground truth comes from the Python model: random reachable states (CubieCube.random).
"""

import json
import random
import shutil
import subprocess
from importlib import resources

import pytest

from rubik.cube import Cube
from rubik.cubie import CORNER_FACELETS, CORNER_NAMES, EDGE_FACELETS, EDGE_NAMES, CubieCube

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
SCAN = str(resources.files("rubik.web.app").joinpath("camera_scan.js"))

# How cube stickers look on a phone photo (sRGB), not the ideal colours of a skin.
PHOTO = {"U": (222, 226, 228), "D": (232, 212, 46), "F": (38, 168, 84),
         "B": (28, 82, 188), "R": (186, 32, 42), "L": (238, 112, 34)}


def js(body: str):
    script = f"const C = require({json.dumps(SCAN)});\nprocess.stdout.write(JSON.stringify((() => {{ {body} }})()));"
    out = subprocess.run([NODE], input=script, capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def random_facelets(rng: random.Random) -> str:
    return CubieCube.random(rng).to_cube().facelets


def photograph(facelets: str, rng: random.Random, noise=10, gain=(0.72, 1.1), tint=0.06) -> dict:
    """Each face as a camera sees it: its own exposure and white balance, noisy stickers."""
    faces = {}
    for f, face in enumerate("URFDLB"):
        g = rng.uniform(*gain)
        wb = [1 + rng.uniform(-tint, tint) for _ in range(3)]
        cells = []
        for c in facelets[9 * f: 9 * f + 9]:
            cells.append([max(0, min(255, round(PHOTO[c][k] * g * wb[k] + rng.uniform(-noise, noise)))) for k in range(3)])
        faces[face] = cells
    return faces


def rotate(cells: list, quarter_turns: int) -> list:
    """The face's picture turned clockwise (what the camera sees if the cube is held turned)."""
    for _ in range(quarter_turns):
        cells = [cells[3 * (2 - c) + r] for r in range(3) for c in range(3)]
    return cells


# -- geometry shared with the Python model ----------------------------------------------------
def test_piece_stickers_match_the_python_model():
    out = js("return [C.CORNER_FACELETS, C.EDGE_FACELETS, C.CORNER_NAMES, C.EDGE_NAMES];")
    assert out == [[list(t) for t in CORNER_FACELETS], [list(t) for t in EDGE_FACELETS],
                   list(CORNER_NAMES), list(EDGE_NAMES)]


def test_scan_order_covers_every_face_once_with_the_facelet_reading_direction():
    order = js("return C.SCAN_ORDER.map(s => [s.face, s.top]);")
    assert sorted(f for f, _ in order) == sorted("URFDLB")
    # The facelet string reads U with B at the top, D with F at the top, the sides with U.
    assert dict(order) == {"F": "U", "R": "U", "B": "U", "L": "U", "U": "B", "D": "F"}


# -- colour ------------------------------------------------------------------------------------
def test_srgb_to_lab_matches_reference_values():
    out = js("return [[255,255,255],[0,0,0],[255,0,0],[0,0,255],[128,128,128]].map(C.srgbToLab);")
    want = [(100, 0, 0), (0, 0, 0), (53.24, 80.09, 67.20), (32.30, 79.19, -107.86), (53.59, 0, 0)]
    for got, w in zip(out, want):
        assert all(abs(a - b) < 0.05 for a, b in zip(got, w)), (got, w)


# -- pixels -> 9 colours -----------------------------------------------------------------------
def frame(width, height, box, colours, rng, glare=True):
    """An RGBA frame: grey background, black plastic, nine stickers, a glare spot on some."""
    data = bytearray(width * height * 4)
    x0, y0, size = box
    cell = size / 3
    for y in range(height):
        for x in range(width):
            rgb = (90, 96, 100)
            if x0 <= x < x0 + size and y0 <= y < y0 + size:
                cx, cy = int((x - x0) // cell), int((y - y0) // cell)
                fx, fy = (x - x0) / cell - cx, (y - y0) / cell - cy
                rgb = (12, 12, 14)
                if 0.08 < fx < 0.92 and 0.08 < fy < 0.92:
                    rgb = colours[3 * cy + cx]
                    if glare and (cx + cy) % 2 == 0 and 0.35 < fx < 0.55 and 0.3 < fy < 0.45:
                        rgb = (255, 255, 255)
            n = rng.randint(-6, 6)
            i = 4 * (y * width + x)
            data[i:i + 4] = bytes([max(0, min(255, v + n)) for v in rgb] + [255])
    return list(data)


def test_sample_face_reads_each_sticker_and_ignores_glare_and_the_black_plastic():
    rng = random.Random(1)
    colours = [PHOTO[c] for c in "URFDLBRFU"]
    w, h = 160, 120
    box = js(f"return C.gridBox({w}, {h});")
    data = frame(w, h, (box["x"], box["y"], box["size"]), colours, rng)
    got = js(f"return C.sampleFace({json.dumps(data)}, {w}, {h}, C.gridBox({w}, {h}));")
    for g, want in zip(got, colours):
        assert all(abs(a - b) <= 6 for a, b in zip(g, want)), (g, want)


def test_grid_box_is_a_centred_square():
    box = js("return C.gridBox(640, 480);")
    assert box["size"] <= 480 and box["x"] * 2 + box["size"] == 640 and box["y"] * 2 + box["size"] == 480


# -- matching pieces ---------------------------------------------------------------------------
def test_hungarian_finds_the_cheapest_assignment():
    import itertools
    rng = random.Random(7)
    for n in (1, 3, 6):
        cost = [[rng.randint(0, 50) for _ in range(n)] for _ in range(n)]
        got = js(f"return C.hungarian({json.dumps(cost)});")
        best = min(sum(cost[i][p[i]] for i in range(n)) for p in itertools.permutations(range(n)))
        assert sorted(got) == list(range(n)) and sum(cost[i][got[i]] for i in range(n)) == best


def decode(faces: dict):
    return js(f"return C.decode({json.dumps(faces)});")


def test_decode_reads_random_cubes_photographed_in_uneven_light():
    rng = random.Random(2026)
    states = [random_facelets(rng) for _ in range(25)]
    photos = [photograph(s, rng) for s in states]
    out = js(f"return {json.dumps(photos)}.map(C.decode);")
    for state, res in zip(states, out):
        assert res["facelets"] == state
        assert res["corrected"] == [] and res["rotations"] == {}


SWAP = {"R": "L", "L": "R", "U": "D", "D": "U", "F": "B", "B": "F"}


def test_one_misread_sticker_is_always_repaired_and_reported():
    # Paint one sticker the colour that is easiest to confuse with it (red <-> orange,
    # white <-> yellow...). On a corner the colours then form no real corner (a mirror
    # image). On an edge they form a second copy of an existing edge: which copy is the
    # wrong one? Giving the piece to the other position is a swap of two edges, which
    # breaks the permutation-parity law, so the cheapest *valid* cube is the true one.
    rng = random.Random(5)
    for _ in range(12):
        state = random_facelets(rng)
        spot = rng.choice([i for i in range(54) if i % 9 != 4])
        wrong = state[:spot] + SWAP[state[spot]] + state[spot + 1:]
        res = decode(photograph(wrong, rng, noise=4, gain=(0.95, 1.05), tint=0.02))
        assert res["facelets"] == state
        assert res["corrected"] == [spot]


def test_two_misread_stickers_give_a_valid_cube_and_point_at_what_to_check():
    # Two misreads can be explained by another valid cube just as cheaply (two swaps
    # keep the parity), so the reading cannot always be right: the decoder still
    # answers with a reachable cube and lists the stickers it overruled.
    rng = random.Random(6)
    for _ in range(6):
        state = random_facelets(rng)
        wrong = list(state)
        for i in rng.sample([i for i in range(54) if i % 9 != 4], 2):
            wrong[i] = SWAP[state[i]]
        res = decode(photograph("".join(wrong), rng, noise=4, gain=(0.95, 1.05), tint=0.02))
        CubieCube.from_cube(Cube(res["facelets"])).verify()
        assert res["corrected"]


def test_a_face_held_at_a_quarter_turn_is_turned_back():
    rng = random.Random(11)
    state = random_facelets(rng)
    faces = photograph(state, rng)
    faces["R"] = rotate(faces["R"], 1)
    faces["U"] = rotate(faces["U"], 2)
    res = decode(faces)
    assert res["facelets"] == state
    assert res["rotations"] == {"R": 3, "U": 2}       # the quarter turns that undo it


def test_a_solved_cube_is_not_turned():
    rng = random.Random(3)
    res = decode(photograph("U" * 9 + "R" * 9 + "F" * 9 + "D" * 9 + "L" * 9 + "B" * 9, rng))
    assert res["facelets"] == "U" * 9 + "R" * 9 + "F" * 9 + "D" * 9 + "L" * 9 + "B" * 9
    assert res["rotations"] == {} and res["corrected"] == []


def test_the_laws_of_the_cube_always_hold_in_the_answer():
    # A twisted corner and a flipped edge (a cube taken apart and put back wrong) are
    # unreachable: the decoder still answers with a reachable cube, and reports the
    # stickers it had to change so that the learner can check them.
    rng = random.Random(9)
    state = list(random_facelets(rng))
    a, b, c = CORNER_FACELETS[0]
    state[a], state[b], state[c] = state[b], state[c], state[a]
    x, y = EDGE_FACELETS[5]
    state[x], state[y] = state[y], state[x]
    res = decode(photograph("".join(state), rng, noise=3, gain=(1, 1), tint=0))
    CubieCube.from_cube(Cube(res["facelets"])).verify()          # raises if a law is broken
    assert len(res["corrected"]) >= 2


def test_two_faces_with_the_same_centre_colour_are_refused():
    rng = random.Random(4)
    faces = photograph("U" * 9 + "R" * 9 + "F" * 9 + "D" * 9 + "L" * 9 + "B" * 9, rng)
    faces["B"] = faces["F"]                               # the green face shot twice
    res = decode(faces)
    assert res["error"] and set(res["same"]) == {"F", "B"}


def test_decoding_is_fast_enough_for_a_phone():
    rng = random.Random(12)
    photo = photograph(random_facelets(rng), rng)
    ms = js(f"const p = {json.dumps(photo)}; C.decode(p); const t = Date.now(); for (let i = 0; i < 3; i++) C.decode(p); return (Date.now() - t) / 3;")
    assert ms < 400
