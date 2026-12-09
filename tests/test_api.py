"""Tests for rubik.api: the web app's brain, as pure functions (dict in -> dict out).

Testing the API without HTTP keeps the tests fast and focused; test_server.py only
checks the thin HTTP layer on top.
"""

import json

import pytest

from rubik import api
from rubik.cube import Cube
from rubik.cubie import CubieCube


def test_model_describes_geometry_moves_and_colours():
    m = api.model()
    assert len(m["geometry"]) == 54
    assert set(m["colors"]) == set("URFDLB")
    assert m["solved"] == Cube().facelets


def test_scramble_returns_moves_and_state():
    out = api.scramble({"length": 10, "seed": 3})
    assert len(out["moves"]) == 10
    assert Cube().apply(out["moves"]).facelets == out["facelets"]


def test_state_accepts_a_scramble():
    out = api.state({"scramble": "R U"})
    assert out["valid"] and out["facelets"] == Cube().apply("R U").facelets


@pytest.mark.parametrize(
    "kind, cube",
    [
        # (1, 2) would be legal: 1 + 2 = 3 ≡ 0 (mod 3). Two clockwise twists are not.
        ("twist", CubieCube(co=(1, 1) + (0,) * 6)),
        ("flip", CubieCube(eo=(1,) + (0,) * 11)),
        ("parity", CubieCube(ep=(1, 0) + tuple(range(2, 12)))),
    ],
)
def test_state_explains_which_law_is_broken(kind, cube):
    out = api.state({"facelets": cube.to_cube().facelets})
    assert not out["valid"]
    assert out["error_kind"] == kind
    assert out["error"]  # a Vietnamese sentence for the player


def test_state_reports_wrong_sticker_counts():
    out = api.state({"facelets": "U" * 54})
    assert not out["valid"] and out["error_kind"] == "counts"


@pytest.mark.parametrize(
    "payload",
    [{}, {"facelets": 12}, {"facelets": "X" * 54}, {"scramble": "R Q"}, {"scramble": "R " * 400}],
)
def test_bad_requests_raise_api_error(payload):
    with pytest.raises(api.ApiError):
        api.read_cube(payload)


def test_algorithms_lists_cases_with_pictures():
    out = api.algorithms()
    assert [s["stage"] for s in out["sets"]] == ["C", "F", "O", "O", "O", "P", "P", "P"]
    assert [len(s["cases"]) for s in out["sets"]] == [17, 41, 3, 7, 57, 2, 4, 21]
    for group in out["sets"]:
        assert group["view"] in ("top", "pair", "net")
        for case in group["cases"]:
            # The picture is the case itself: executing the algorithm solves its stage.
            after = CubieCube.from_cube(Cube(case["facelets"]).apply(case["alg"]))
            assert after.ep[4:8] == (4, 5, 6, 7)  # the cross is in place
            if group["stage"] != "C":
                assert after.cp[4:] == (4, 5, 6, 7)
            # Shown the CFOP way: the last layer (on top) is yellow, i.e. the D colour.
            assert case["facelets"][4] == "D"
            assert len(case["picture"]) == 54


def test_pictures_grey_out_what_the_step_does_not_look_at():
    sets = {s["name"]: s for s in api.algorithms()["sets"]}
    f2l = sets["F2L"]["cases"][0]["picture"]
    # Pieces of the last layer (with a yellow "D" sticker) are grey: only the pair counts.
    assert "D" not in f2l.replace(f2l[4], "", 1) and "." in f2l
    cross = sets["Cross"]["cases"][0]["picture"]
    # Only the centres and the four white edges keep their colours.
    assert sum(c != "." for c in cross) == 6 + 8
    oll = sets["OLL đủ 57"]["cases"][0]
    assert oll["picture"] == oll["facelets"]


def test_responses_are_json_serialisable():
    json.dumps(api.algorithms())
    json.dumps(api.model())


@pytest.mark.slow
@pytest.mark.parametrize("method", ["cfop", "twophase", "optimal"])
def test_solve_methods(method):
    start = Cube().apply("R U R' U' F2 D")
    out = api.solve({"facelets": start.facelets, "method": method, "cross": "D"})
    assert start.apply(out["moves"]).is_solved()
    assert out["steps"] and out["count"] == len(out["moves"])
    json.dumps(out)


@pytest.mark.slow
def test_solve_rejects_invalid_cube():
    with pytest.raises(api.ApiError):
        api.solve({"facelets": CubieCube(eo=(1,) + (0,) * 11).to_cube().facelets})


@pytest.mark.slow
def test_hint():
    out = api.hint({"scramble": "R U R'", "cross": "D"})
    assert out["stage"].startswith("F2L")
    assert out["shortest"]["optimal"] and out["shortest"]["moves"] == ["R", "U'", "R'"]
    assert out["best_first"] == {"distance": 3, "moves": ["R"]}
    assert out["next_step"]["stage"] == "F2L"
    json.dumps(out)
