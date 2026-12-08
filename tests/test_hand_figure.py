"""Tests for the hand pictures of the finger-trick tab (hand_figure.js), run under Node.

A picture of a finger pushing the cube teaches as much as the text — and misleads as
much when it is wrong. So the pictures are not drawn by hand: each finger has a contact
point on a 3D cube, and the arrow of its push is the true velocity of the turning
layer at that point. What is left to check is the physics of each contact:

* it is on the cube's surface, in the layer that turns, and away from the turning
  axis (a push on the axis turns nothing);
* that finger can reach it (a right finger on the right half, a thumb on the front,
  a ring finger at the back or the bottom);
* the push goes the way the text of the move says (U: the front goes left...);
* every move and every finger the trainer names has a picture, and each picture is
  well-formed SVG.
"""

import json
import math
import re
import shutil
import subprocess
import xml.etree.ElementTree as ET
from importlib import resources

import pytest

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
APP = resources.files("rubik.web.app")
SOURCES = [str(APP.joinpath("fingertricks.js")), str(APP.joinpath("hand_figure.js"))]


def js(body: str):
    script = (f"const F = require({json.dumps(SOURCES[0])});\nconst H = require({json.dumps(SOURCES[1])});\n"
              f"process.stdout.write(JSON.stringify((() => {{ {body} }})()));")
    out = subprocess.run([NODE], input=script, capture_output=True, text=True, check=True).stdout
    return json.loads(out)


DATA = None


def data():
    """Every (move, finger) the trainer uses, with its pose, computed once."""
    global DATA
    if DATA is None:
        DATA = js("""
          const pairs = [];
          for (const m of F.MOVES) for (const f of [m.finger, ...(m.also || [])]) pairs.push([m.move, f]);
          for (const s of F.SEQUENCES) F.fingering(s).forEach((x) => pairs.push([x.move, x.finger]));
          const out = {};
          for (const [m, f] of pairs) out[m + " " + f] = H.pose(m, f);
          return out;""")
    return DATA


def contacts():
    """(key, turn, finger, point, push3d, push2d) for every fingertip that pushes."""
    for key, p in data().items():
        for tip in p["tips"]:
            yield key, p["turn"], tip["finger"], tip["at"], tip["push3d"], tip["push"]


# The layer of each face letter: which cubies turn (coordinates -1.5..1.5, x right, y up, z front).
LAYER = {
    "R": lambda x, y, z: x > 0.5, "L": lambda x, y, z: x < -0.5,
    "U": lambda x, y, z: y > 0.5, "D": lambda x, y, z: y < -0.5,
    "F": lambda x, y, z: z > 0.5, "B": lambda x, y, z: z < -0.5,
    "M": lambda x, y, z: abs(x) < 0.5,
}
# The faces each finger can reach without letting go of the cube.
REACH = {"T": "F", "I": "UF", "M": "UFB", "R": "BD", "P": "BD"}


def face_of(p):
    """The face letter of a point on the surface."""
    x, y, z = p
    for v, pos, neg in ((x, "R", "L"), (y, "U", "D"), (z, "F", "B")):
        if abs(abs(v) - 1.5) < 1e-9:
            return pos if v > 0 else neg
    return None


# -- coverage -----------------------------------------------------------------------------------

def test_every_move_and_finger_the_trainer_names_has_a_picture():
    missing = [k for k, p in data().items() if p is None]
    assert not missing
    assert len(data()) >= 30


def test_a_pose_turns_the_move_or_for_a_double_its_base_one_way():
    for key, p in data().items():
        move = key.split()[0]
        if move.endswith("2"):
            assert p["turn"] in (move[0], move[0] + "'"), key
        else:
            assert p["turn"] == move, key


def test_pair_codes_push_with_two_fingers_and_wrists_with_none():
    for key, p in data().items():
        code = key.split()[1]
        if code.endswith("W"):
            assert p["tips"] == [] and p["wrist"] is not None, key
        else:
            assert len(p["tips"]) == (2 if code.endswith("IM") else 1), key
            assert p["wrist"] is None, key


# -- the physics of each contact ----------------------------------------------------------------

def test_every_fingertip_is_on_the_surface_of_the_cube():
    for key, _, _, at, _, _ in contacts():
        assert all(abs(c) <= 1.5 + 1e-9 for c in at), key
        assert face_of(at) is not None, key


def test_every_fingertip_touches_the_layer_that_turns():
    for key, turn, _, at, _, _ in contacts():
        assert LAYER[turn[0]](*at), key


def test_every_push_is_along_the_surface_and_away_from_the_axis():
    """The finger slides on the face it touches: the push must have a real component in it."""
    for key, _, _, at, v, _ in contacts():
        face = face_of(at)
        axis = "xyz".index({"R": "x", "L": "x", "U": "y", "D": "y", "F": "z", "B": "z"}[face])
        along = [c for i, c in enumerate(v) if i != axis]
        assert math.hypot(*along) >= 0.8, key


def test_each_hand_stays_on_its_own_side():
    for key, _, finger, at, _, _ in contacts():
        assert (at[0] >= 0) if finger[0] == "R" else (at[0] <= 0), key


def test_each_finger_touches_only_faces_it_can_reach():
    for key, _, finger, at, _, _ in contacts():
        assert face_of(at) in REACH[finger[1]], key


# -- the push agrees with the words of the move (on screen: x right, y down) --------------------

@pytest.mark.parametrize("key, sign", [
    ("U RI", (-1, 0)), ("U' LI", (1, 0)), ("U LI", (1, 0)), ("U' RI", (-1, 0)),
    ("F RI", (0, 1)), ("F' RT", (0, -1)), ("F LT", (0, -1)), ("F' LI", (0, 1)),
    ("D LR", (0, 1)), ("D' RR", (0, 1)), ("B RR", (0, -1)), ("B' LR", (0, -1)),
    ("M LR", (0, -1)), ("M' RR", (0, 1)),
])
def test_the_push_on_screen_goes_the_way_the_text_says(key, sign):
    push = data()[key]["tips"][0]["push"]
    for s, c in zip(sign, push):
        if s:
            assert c * s > 0, (key, push)


def test_the_flick_of_u_goes_sideways_not_down():
    """The index flicks U along the front: its arrow on screen is nearly horizontal."""
    for key in ("U RI", "U' LI", "U2 RIM", "U2 LIM"):
        dx, dy = data()[key]["tips"][0]["push"]
        assert abs(dy) < 0.2 * abs(dx), (key, dx, dy)


@pytest.mark.parametrize("key, up", [("R RW", True), ("R' RW", False), ("L LW", False), ("L' LW", True)])
def test_a_wrist_move_lifts_or_lowers_the_whole_hand(key, up):
    dy = data()[key]["wrist"]["push"][1]
    assert (dy < 0) if up else (dy > 0)


def test_a_finger_hidden_behind_the_cube_is_marked_so():
    for key, _, _, at, _, _ in contacts():
        tip = next(t for t in data()[key]["tips"] if t["at"] == at)
        assert tip["hidden"] == (face_of(at) not in ("U", "F")), key


# -- the drawing --------------------------------------------------------------------------------

def test_the_projection_puts_the_front_face_where_the_drawing_expects():
    pts = js("return [H.project([-1.5, 1.5, 1.5]), H.project([1.5, -1.5, 1.5]), H.project([0, 1.5, -1.5])];")
    assert [round(c) for c in pts[0]] == [105, 120]
    assert [round(c) for c in pts[1]] == [255, 270]
    assert pts[2][1] < 120     # the back edge of the top face is above the front one


def test_every_picture_is_well_formed_svg_with_its_finger_highlighted():
    svgs = js("""
      const out = {};
      for (const m of F.MOVES) for (const f of [m.finger, ...(m.also || [])]) {
        out[m.move + " " + f] = H.svg(m.move, f);
        out[m.move + " " + f + " still"] = H.svg(m.move, f, { animate: false });
      }
      return out;""")
    for key, svg in svgs.items():
        root = ET.fromstring(svg)
        assert root.tag.endswith("svg"), key
        assert 'class="hf-active' in svg, key
        assert ("<animate" in svg) != key.endswith("still"), key


def test_an_unknown_move_or_finger_has_no_picture():
    assert js("return [H.pose('R', 'LI'), H.pose('x', 'RW'), H.svg('Q', 'RI')];") == [None, None, ""]


def test_every_stroke_of_every_picture_lies_inside_its_view_box():
    """The picture is cropped to the drawing: no fingertip or arrowhead may fall outside."""
    out = js("""
      const res = [];
      for (const m of F.MOVES) for (const f of [m.finger, ...(m.also || [])]) {
        const s = H.svg(m.move, f, { animate: false });
        const [x0, y0, w, h] = s.match(/viewBox="([^"]+)"/)[1].split(" ").map(Number);
        for (const attr of s.matchAll(/(?:points|d)="([^"]*)"/g))
          for (const p of attr[1].matchAll(/(-?[\\d.]+)[ ,](-?[\\d.]+)/g))
            res.push([m.move + " " + f, +p[1] - x0, +p[2] - y0, w, h]);
      }
      return res;""")
    assert len(out) > 1000
    for key, x, y, w, h in out:
        assert 0 <= x <= w + 5 and 0 <= y <= h + 5, (key, x, y)


# -- the drawing: a hand like an icon ---------------------------------------------------------------
FINGER = re.compile(r'<path class="[^"]*hf-finger[^"]*" data-f="(\w\w)" d="([^"]+)"([^>]*)>')


def drawn_fingers(svg):
    """{code: (width, centre line, rest of the tag)} of the fingers drawn in a picture."""
    out = {}
    for code, d, rest in FINGER.findall(svg):
        pts = [tuple(map(float, p)) for p in re.findall(r"(-?[\d.]+) (-?[\d.]+)", d)]
        out[code] = (float(re.search(r'stroke-width="([\d.]+)"', rest).group(1)), pts, rest)
    return out


def still_pictures():
    return js("""
      const out = {};
      for (const m of F.MOVES) for (const f of [m.finger, ...(m.also || [])]) out[m.move + " " + f] = H.svg(m.move, f, { animate: false });
      return out;""")


def test_every_picture_shows_both_hands_with_five_fingers_each():
    for key, svg in still_pictures().items():
        assert sorted(drawn_fingers(svg)) == sorted(h + f for h in "LR" for f in "TIMRP"), key


def test_a_finger_is_one_even_round_ended_stroke_with_a_dark_outline():
    """Like an icon: a finger keeps its width from root to tip, its end is round, and a
    dark outline (the same few pixels for every part of the hand) runs round it."""
    for key, svg in still_pictures().items():
        for code, (width, pts, rest) in drawn_fingers(svg).items():
            assert 'stroke-linecap="round"' in rest, (key, code)
            outline = re.search(r'<path d="[^"]+"[^>]* stroke="#2b1d16" stroke-width="([\d.]+)"[^>]*>(?:</path>)?'
                                r'<path class="[^"]*hf-finger[^"]*" data-f="' + code, svg)
            assert outline and float(outline.group(1)) == width + 6, (key, code)


def test_the_fingers_are_in_proportion():
    """A thumb is the widest, a little finger the narrowest; no finger is a stub or longer
    than the palm is wide twice over."""
    for key, svg in still_pictures().items():
        fingers = drawn_fingers(svg)
        for hand in "LR":
            w = {f: fingers[hand + f][0] for f in "TIMRP"}
            assert w["T"] > w["I"] == w["M"] >= w["R"] > w["P"], (key, w)
            for f in "TIMRP":
                pts = fingers[hand + f][1]
                length = sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))
                assert 25 <= length <= 120, (key, hand + f, round(length))
