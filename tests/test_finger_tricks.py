"""Tests for the finger-trick trainer's data and logic (fingertricks.js), run under Node.

The data is what a learner trusts most — "do this sequence six times and the cube is
back" — so every claim in it is checked against the Python cube: each algorithm
parses, its fingering has one finger per move, its stated order is the true one, and a
last-layer algorithm really leaves the first two layers alone.
"""

import json
import shutil
import subprocess
from importlib import resources

import pytest

from rubik.cube import Cube
from rubik.notation import parse

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
SOURCE = str(resources.files("rubik.web.app").joinpath("fingertricks.js"))


def js(body: str):
    script = f"const F = require({json.dumps(SOURCE)});\nprocess.stdout.write(JSON.stringify((() => {{ {body} }})()));"
    out = subprocess.run([NODE, "-e", script], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


DATA = None


def data():
    global DATA
    if DATA is None:
        DATA = js("return {moves: F.MOVES, sequences: F.SEQUENCES, fingers: F.FINGERS, levels: F.LEVELS};")
    return DATA


# -- the single moves ---------------------------------------------------------------------------
def test_every_face_turn_and_the_middle_slice_has_a_finger_trick():
    moves = [m["move"] for m in data()["moves"]]
    expected = [f + s for f in "UDRLFBM" for s in ("", "'", "2")]
    assert sorted(moves) == sorted(expected)
    for m in data()["moves"]:
        assert m["finger"] in data()["fingers"], m
        assert m["how"].strip(), m


# -- the sequences ------------------------------------------------------------------------------
def order(alg: str) -> int:
    """How many times `alg` must be repeated to bring a solved cube back (exactly)."""
    cube, k = Cube().apply(alg), 1
    while cube != Cube():
        cube, k = cube.apply(alg), k + 1
    return k


@pytest.mark.parametrize("seq", js("return F.SEQUENCES;"), ids=lambda s: s["id"])
def test_sequence_claims_hold_on_the_real_cube(seq):
    tokens = parse(seq["alg"])
    assert tokens == js(f"return F.tokens({json.dumps(seq['alg'])});")
    assert len(seq["fingers"]) == len(tokens)                 # one finger per move
    assert all(f in data()["fingers"] for f in seq["fingers"])
    assert seq["order"] == order(seq["alg"])                  # "repeat N times and it is back"
    if seq.get("lastLayer"):
        after = Cube().apply(seq["alg"])
        solved = Cube()
        assert after.face("D") == solved.face("D")
        for f in "RFLB":                                       # lower two rows of each side
            assert after.face(f)[3:] == solved.face(f)[3:]


def test_sequences_use_the_finger_the_single_move_table_suggests_or_a_listed_alternative():
    # A sequence may choose another finger (context matters: after R the right hand has
    # moved), but only one the move's own entry names.
    by_move = {m["move"]: {m["finger"], *m.get("also", [])} for m in data()["moves"]}
    for seq in data()["sequences"]:
        for t, f in zip(parse(seq["alg"]), seq["fingers"]):
            assert f in by_move[t], (seq["id"], t, f)


def test_fingering_lists_each_move_with_its_finger_name():
    out = js("return F.fingering(F.SEQUENCES.find(s => s.id === 'sexy'));")
    assert [x["move"] for x in out] == ["R", "U", "R'", "U'"]
    assert out[1]["finger"] == "RI" and out[1]["label"] == "ngón trỏ phải"


# -- practice: metronome, turns per second, progression -----------------------------------------
def test_beats_are_evenly_spaced():
    assert js("return F.beatTimes(120, 4);") == [0, 500, 1000, 1500]
    assert js("return F.beatTimes(60, 3, 250);") == [250, 1250, 2250]


def test_turns_per_second():
    assert js("return F.tps(14, 2, 7000);") == 4.0           # 2 reps of 14 moves in 7 s
    assert js("return F.tps(4, 1, 0);") == 0


@pytest.mark.parametrize("bpm, verdict, expected", [
    (60, "clean", 66),      # clean and easy: about 10 % faster next time
    (200, "clean", 220),
    (290, "clean", 300),    # the metronome's top speed
    (100, "ok", 100),       # made it, with effort: stay here until it is easy
    (100, "lost", 90),      # fell off the beat: slow down
    (42, "lost", 40),       # never slower than 40
])
def test_next_tempo(bpm, verdict, expected):
    assert js(f"return F.nextBpm({bpm}, {json.dumps(verdict)});") == expected


def test_levels_cover_every_speed_in_order():
    levels = data()["levels"]
    assert levels[0]["min"] == 0
    assert [lv["min"] for lv in levels] == sorted(lv["min"] for lv in levels)
    assert js("return [0, 1.5, 3, 20].map(t => F.levelOf(t).name);") == [
        levels[0]["name"], levels[0]["name"], js("return F.levelOf(3).name;"), levels[-1]["name"]]


def test_a_session_updates_the_record_without_changing_the_old_one():
    out = js("""
        const old = {};
        const a = F.recordSession(old, 'sexy', {bpm: 80, verdict: 'clean', tps: 2.5});
        const b = F.recordSession(a, 'sexy', {bpm: 88, verdict: 'lost', tps: 2.1});
        return {old, a, b};
    """)
    assert out["old"] == {}
    assert out["a"]["sexy"] == {"bpm": 88, "best": 2.5, "sessions": 1}
    assert out["b"]["sexy"] == {"bpm": 79, "best": 2.5, "sessions": 2}
