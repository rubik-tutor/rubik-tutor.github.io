"""Tests for the hand pictures of the finger-trick tab (hand_figure.js), run under Node.

A picture of a finger pushing the cube teaches as much as the text — and misleads as
much when it is wrong. So the pictures are not drawn by hand: each finger has a contact
point on a 3D cube, and the arrow of its push is the true velocity of the turning
layer at that point. What is left to check is the physics of each contact:

* it is on the cube's surface, in the layer that turns, and away from the turning
  axis (a push on the axis turns nothing);
* that finger can reach it (a right finger on the right half, a thumb on the front,
  a ring finger at the back or the bottom, an index on its own side of the top layer);
* the push goes the way the text of the move says (U: the right index pulls the right
  edge of the top layer towards you...);
* every move and every finger the trainer names has a picture, and each picture is
  well-formed SVG: a cube seen from the side of the hand at work, whose layer turns,
  and one hand drawn like an icon whose finger at work is out and on its contact.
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
# The faces each finger can reach without letting go of the cube ("S": its hand's side).
REACH = {"T": "F", "I": "UFS", "M": "UFBS", "R": "BDS", "P": "BDS"}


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
        assert face_of(at) in REACH[finger[1]].replace("S", finger[0]), key


# -- the push agrees with the words of the move (on screen: x right, y down) --------------------

@pytest.mark.parametrize("key, sign", [
    ("U RI", (-1, 1)), ("U' LI", (1, 1)), ("U LI", (1, -1)), ("U' RI", (-1, -1)),
    ("F RI", (0, 1)), ("F' RT", (0, -1)), ("F LT", (0, -1)), ("F' LI", (0, 1)),
    ("D LR", (0, 1)), ("D' RR", (0, 1)), ("B RR", (0, -1)), ("B' LR", (0, -1)),
    ("M LR", (0, -1)), ("M' RR", (0, 1)),
])
def test_the_push_on_screen_goes_the_way_the_text_says(key, sign):
    push = data()[key]["tips"][0]["push"]
    for s, c in zip(sign, push):
        if s:
            assert c * s > 0, (key, push)


@pytest.mark.parametrize("key, side", [("U RI", 1), ("U2 RIM", 1), ("U' LI", -1), ("U2 LIM", -1),
                                       ("D' RR", 1), ("D LR", -1)])
def test_the_flick_pulls_the_edge_of_its_hands_side_towards_you(key, side):
    """U: the right index hooks the back of the right side of the top layer and pulls it
    forwards, along the right edge (D', with the ring finger, on the bottom layer)."""
    for tip in data()[key]["tips"]:
        x, y, z = tip["at"]
        assert x == 1.5 * side and z < 0, (key, tip["at"])
        vx, vy, vz = tip["push3d"]
        assert vz > 0 and abs(vx) < 1e-9 and abs(vy) < 1e-9, (key, tip["push3d"])


@pytest.mark.parametrize("key, up", [("R RW", True), ("R' RW", False), ("L LW", False), ("L' LW", True)])
def test_a_wrist_move_lifts_or_lowers_the_front_of_its_layer(key, up):
    dy = data()[key]["wrist"]["push"][1]
    assert (dy < 0) if up else (dy > 0)


def test_a_finger_hidden_behind_the_cube_is_marked_so():
    """Each picture is seen from its hand's side: U, F and that side show."""
    for key, _, finger, at, _, _ in contacts():
        tip = next(t for t in data()[key]["tips"] if t["at"] == at)
        assert tip["hidden"] == (face_of(at) not in ("U", "F", finger[0])), key


# -- the camera ---------------------------------------------------------------------------------

FACES = {  # corners of each face, counter-clockwise seen from outside
    "U": [(-1.5, 1.5, 1.5), (1.5, 1.5, 1.5), (1.5, 1.5, -1.5), (-1.5, 1.5, -1.5)],
    "D": [(-1.5, -1.5, -1.5), (1.5, -1.5, -1.5), (1.5, -1.5, 1.5), (-1.5, -1.5, 1.5)],
    "F": [(-1.5, -1.5, 1.5), (1.5, -1.5, 1.5), (1.5, 1.5, 1.5), (-1.5, 1.5, 1.5)],
    "B": [(1.5, -1.5, -1.5), (-1.5, -1.5, -1.5), (-1.5, 1.5, -1.5), (1.5, 1.5, -1.5)],
    "R": [(1.5, -1.5, 1.5), (1.5, -1.5, -1.5), (1.5, 1.5, -1.5), (1.5, 1.5, 1.5)],
    "L": [(-1.5, -1.5, -1.5), (-1.5, -1.5, 1.5), (-1.5, 1.5, 1.5), (-1.5, 1.5, -1.5)],
}


@pytest.mark.parametrize("side", ["R", "L"])
def test_the_camera_on_a_hands_side_sees_the_top_the_front_and_that_side(side):
    pts = js(f"return {json.dumps(FACES)};".replace("return", "const F2 =") +
             f"const out = {{}}; for (const k in F2) out[k] = F2[k].map((p) => H.project(p, {json.dumps(side)})); return out;")
    seen = set()
    for face, ps in pts.items():
        area = sum(ps[i][0] * ps[(i + 1) % 4][1] - ps[(i + 1) % 4][0] * ps[i][1] for i in range(4))
        if area < 0:          # counter-clockwise on a screen whose y goes down
            seen.add(face)
    assert seen == {"U", "F", side}
    for ps in pts.values():
        assert all(0 <= x <= 360 and 0 <= y <= 300 for x, y in ps)


# -- the drawing --------------------------------------------------------------------------------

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
    """No corner of the cube, arrowhead or label may fall outside (the hand has its own test)."""
    out = js("""
      const res = [];
      for (const m of F.MOVES) for (const f of [m.finger, ...(m.also || [])]) {
        const s = H.svg(m.move, f, { animate: false }).replace(/<g class="hf-hand[\s\S]*?<\/g><\/g><\/g>/, "");
        const [x0, y0, w, h] = s.match(/viewBox="([^"]+)"/)[1].split(" ").map(Number);
        for (const attr of s.matchAll(/(?:points|d)="([^"]*)"/g))
          for (const p of attr[1].matchAll(/(-?[\\d.]+)[ ,](-?[\\d.]+)/g))
            res.push([m.move + " " + f, +p[1] - x0, +p[2] - y0, w, h]);
      }
      return res;""")
    assert len(out) > 1000
    for key, x, y, w, h in out:
        assert 0 <= x <= w + 5 and 0 <= y <= h + 5, (key, x, y)


# -- the hand: one icon, with parameters ------------------------------------------------------
DIGIT = re.compile(r'<path class="[^"]*hf-finger[^"]*" data-f="(\w\w)" data-state="(\w+)"')


def pictures(animate=False):
    return js(f"""
      const out = {{}};
      for (const m of F.MOVES) for (const f of [m.finger, ...(m.also || [])]) out[m.move + " " + f] = H.svg(m.move, f, {{ animate: {json.dumps(animate)} }});
      return out;""")


def test_every_picture_shows_the_one_hand_at_work_with_its_thumb_and_four_fingers():
    for key, svg in pictures().items():
        code = key.split()[1]
        digits = [d for d, _ in DIGIT.findall(svg)]
        assert sorted(digits) == sorted(code[0] + f for f in "TIMRP"), key
        assert svg.count('class="hf-hand') == 1, key


def test_the_fingers_at_work_are_out_and_the_others_folded_like_the_icon():
    """A pointing hand for the index, two fingers out for index + middle, the thumb out
    for a thumb, the whole hand open for a wrist; the rest fold into bumps."""
    for key, svg in pictures().items():
        code = key.split()[1]
        state = {d[1]: s for d, s in DIGIT.findall(svg)}
        if code.endswith("W"):
            assert all(state[f] == "up" for f in "IMRP"), (key, state)
            continue
        working = set(code[1:])
        for f in "IMRP":
            assert state[f] == ("up" if f in working else "fold"), (key, f, state)
        assert state["T"] == ("up" if "T" in working else "out"), (key, state)


def test_the_fingertip_at_work_stands_on_its_contact():
    out = js(r"""
      const res = [];
      for (const m of F.MOVES) for (const f of [m.finger, ...(m.also || [])]) {
        const p = H.pose(m.move, f);
        if (p.wrist) continue;
        const s = H.svg(m.move, f, { animate: false });
        const at = s.match(/class="hf-hand[^"]*" transform="translate\(([-\d.]+) ([-\d.]+)\)"/);
        res.push([m.move + " " + f, [+at[1], +at[2]], H.project(p.tips[0].at, f[0])]);
      }
      return res;""")
    assert len(out) > 20
    for key, drawn, contact in out:
        assert math.dist(drawn, contact) < 0.1, (key, drawn, contact)


def test_the_hand_stays_inside_the_picture():
    """The corners of the icon (fingertips to the wrist) land inside the view box."""
    out = js(r"""
      const res = [];
      for (const m of F.MOVES) for (const f of [m.finger, ...(m.also || [])]) {
        const s = H.svg(m.move, f, { animate: false });
        const t = s.match(/class="hf-hand[^"]*" transform="translate\(([-\d.]+) ([-\d.]+)\)"><g transform="rotate\(([-\d.]+)\)"><g transform="scale\(([-\d.]+) ([-\d.]+)\) translate\(([-\d.]+) ([-\d.]+)\)"/);
        const [tx, ty, rot, sx, sy, ax, ay] = t.slice(1).map(Number), r = rot * Math.PI / 180;
        for (const [x, y] of [[-2.1, -3.35], [2.05, -3.35], [-2.1, 5.6], [2.05, 5.6]]) {
          const u = (x + ax) * sx, v = (y + ay) * sy;
          res.push([m.move + " " + f, tx + u * Math.cos(r) - v * Math.sin(r), ty + u * Math.sin(r) + v * Math.cos(r)]);
        }
      }
      return res;""")
    bad = sorted({(key, round(x), round(y)) for key, x, y in out if not (-2 <= x <= 362 and -2 <= y <= 302)})
    assert not bad


def test_while_it_plays_the_layer_turns_and_the_hand_goes_with_it():
    for key, svg in pictures(animate=True).items():
        assert '<animate attributeName="points"' in svg, key          # the stickers of the layer move
        hand = svg[svg.index('class="hf-hand'):]
        assert 'type="translate"' in hand, key                          # the hand rides the layer
        if key.split()[1].endswith("W"):
            assert 'type="rotate"' in hand, key                         # a wrist turns the hand


@pytest.mark.parametrize("key", ["R RW", "R' RW", "R2 RW", "L LW", "L' LW", "L2 LW"])
def test_a_wrist_move_rolls_the_palm_round_the_axis_of_the_layer(key):
    """A wrist turn is a turn: where the palm rests keeps its distance from the axis (the x
    axis) and goes the way the layer goes. Sliding the hand up or down was a wrong picture."""
    p = data()[key] if key in data() else js(f"return H.pose(...{json.dumps(key.split())});")
    w = {"R": (-1, 0, 0), "R'": (1, 0, 0), "L": (1, 0, 0), "L'": (-1, 0, 0)}[p["turn"]]
    a, b = p["wrist"]["roll"]["hand"]
    assert a[0] == pytest.approx(b[0])
    assert math.hypot(a[1], a[2]) == pytest.approx(math.hypot(b[1], b[2]))
    v = (w[1] * a[2] - w[2] * a[1], w[2] * a[0] - w[0] * a[2], w[0] * a[1] - w[1] * a[0])
    assert sum((bi - ai) * vi for ai, bi, vi in zip(a, b, v)) > 0
