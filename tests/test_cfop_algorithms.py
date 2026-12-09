"""Verify the last-layer algorithm sets — the way a careful cuber would.

Algorithms copied from memory or from the web can contain typos. Rather than trust
them, we test properties:

* an LL algorithm must not touch the first two layers,
* a PLL algorithm must not change orientation,
* the 21 PLLs must be 21 *different* cases,
* the sets must cover every last-layer state (exhaustive tests: 216 orientation
  states and 288 permutation states),
* every F2L case keeps the cross and the other three slots, and the 41 cases cover
  every way the front-right pair can lie (149 placements),
* every cross case puts the white-green edge home without moving the other three.
"""

from itertools import permutations, product

import pytest

from rubik.cfop.algorithms import CROSS, F2L, OLL, OLL_CORNERS, OLL_EDGES, PLL, PLL_CORNERS, PLL_EDGES
from rubik.cfop.last_layer import apply_alg, final_auf, recognise
from rubik.cfop.stages import (
    cross_solved,
    f2l_solved,
    last_layer_corners_permuted,
    last_layer_edges_oriented,
    oll_solved,
    slot_solved,
    solved_up_to_auf,
)
from rubik.cubie import CubieCube, permutation_parity
from rubik.notation import invert, parse

ALL_CASES = OLL_EDGES + OLL_CORNERS + OLL + PLL


@pytest.mark.parametrize("case", ALL_CASES, ids=lambda c: c.name)
def test_algorithm_preserves_the_first_two_layers(case):
    assert f2l_solved(apply_alg(CubieCube(), case.alg))


@pytest.mark.parametrize("case", PLL, ids=lambda c: c.name)
def test_pll_algorithm_only_permutes(case):
    after = apply_alg(CubieCube(), case.alg)
    assert oll_solved(after)
    assert after != CubieCube()


@pytest.mark.parametrize("case", PLL, ids=lambda c: c.name)
def test_pll_algorithm_is_its_own_case_solver(case):
    # Set up the case with the inverse algorithm, then the solver must find this case.
    cube = apply_alg(CubieCube(), " ".join(invert(parse(case.alg))))
    match = recognise(cube, PLL, solved_up_to_auf)
    assert match is not None
    solved = apply_alg(cube, match.auf + " " + match.case.alg)
    assert solved.apply(final_auf(solved)) == CubieCube()


def _canonical(cube: CubieCube) -> tuple:
    """A PLL case up to the U turns before and after: the smallest representative."""
    aufs = [CubieCube().apply(a) for a in ("", "U", "U2", "U'")]
    variants = (before * cube * after for before in aufs for after in aufs)
    return min((v.cp, v.ep) for v in variants)


def test_the_21_pll_cases_are_all_different():
    shapes = {_canonical(apply_alg(CubieCube(), c.alg)) for c in PLL}
    assert len(shapes) == 21


# -- exhaustive coverage ------------------------------------------------------------

def all_oll_states():
    for co in product(range(3), repeat=4):
        if sum(co) % 3:
            continue
        for eo in product(range(2), repeat=4):
            if sum(eo) % 2:
                continue
            yield CubieCube(co=co + (0,) * 4, eo=eo + (0,) * 8)


def all_pll_states():
    for cp in permutations(range(4)):
        for ep in permutations(range(4)):
            if permutation_parity(cp) == permutation_parity(ep):
                yield CubieCube(cp=cp + (4, 5, 6, 7), ep=ep + tuple(range(4, 12)))


def test_counts_of_last_layer_states():
    assert len(list(all_oll_states())) == 216
    assert len(list(all_pll_states())) == 288


def test_two_look_oll_solves_every_orientation():
    for cube in all_oll_states():
        m = recognise(cube, OLL_EDGES, last_layer_edges_oriented)
        if m:
            cube = apply_alg(cube, f"{m.auf} {m.case.alg}")
        m = recognise(cube, OLL_CORNERS, oll_solved)
        if m:
            cube = apply_alg(cube, f"{m.auf} {m.case.alg}")
        assert oll_solved(cube)


def test_full_pll_solves_every_permutation_in_one_look():
    for cube in all_pll_states():
        m = recognise(cube, PLL, solved_up_to_auf)
        if m:
            cube = apply_alg(cube, f"{m.auf} {m.case.alg}")
        assert solved_up_to_auf(cube)


def test_two_look_pll_solves_every_permutation():
    for cube in all_pll_states():
        for cases, goal in ((PLL_CORNERS, last_layer_corners_permuted), (PLL_EDGES, solved_up_to_auf)):
            m = recognise(cube, cases, goal)
            if m:
                cube = apply_alg(cube, f"{m.auf} {m.case.alg}")
        assert solved_up_to_auf(cube)


# -- full OLL: 57 cases, one look ---------------------------------------------------

def _oll_shape(cube: CubieCube) -> tuple:
    """An OLL case up to U turns: only the orientations of the last layer matter."""
    aufs = [CubieCube().apply(a) for a in ("", "U", "U2", "U'")]
    return min((v.co[:4], v.eo[:4]) for b in aufs for a in aufs for v in [b * cube * a])


def test_the_57_oll_cases_are_all_different():
    assert len(OLL) == 57
    shapes = {_oll_shape(apply_alg(CubieCube(), " ".join(invert(parse(c.alg))))) for c in OLL}
    assert len(shapes) == 57
    assert CubieCube() not in shapes


def test_full_oll_solves_every_orientation_in_one_look():
    for cube in all_oll_states():
        m = recognise(cube, OLL, oll_solved)
        if m:
            cube = apply_alg(cube, f"{m.auf} {m.case.alg}")
        assert oll_solved(cube)


# -- F2L: 41 cases for the front-right pair -------------------------------------------

def _case_of(case) -> CubieCube:
    """The state an algorithm solves: its inverse applied to a solved cube."""
    return apply_alg(CubieCube(), " ".join(invert(parse(case.alg))))


def _others_solved(cube: CubieCube) -> bool:
    return cross_solved(cube) and all(slot_solved(cube, s) for s in ("FL", "BL", "BR"))


@pytest.mark.parametrize("case", F2L, ids=lambda c: c.name)
def test_f2l_case_keeps_cross_and_other_slots(case):
    # Only the front-right pair is out of place in the picture, so the algorithm
    # never breaks what is already built.
    cube = _case_of(case)
    assert _others_solved(cube) and not slot_solved(cube, "FR")


def _place(cube: CubieCube, corner: int, twist: int, edge: int, flip: int) -> CubieCube:
    """Move the DFR corner and the FR edge to the given spots (swapping with the occupant)."""
    cp, co, ep, eo = list(cube.cp), list(cube.co), list(cube.ep), list(cube.eo)
    cp[4], cp[corner] = cp[corner], cp[4]
    ep[8], ep[edge] = ep[edge], ep[8]
    # Twists must add up to 0 (mod 3) and flips to 0 (mod 2): a last-layer piece
    # (the occupant, or ULB / UB when the pair stays in its slot) takes the rest.
    co[corner], co[4 if corner != 4 else 2] = twist, (-twist) % 3
    eo[edge], eo[8 if edge != 8 else 3] = flip, flip
    return CubieCube(cp=tuple(cp), co=tuple(co), ep=tuple(ep), eo=tuple(eo))


def all_f2l_pair_states():
    for corner in (0, 1, 2, 3, 4):
        for twist in range(3):
            for edge in (0, 1, 2, 3, 8):
                for flip in range(2):
                    if (corner, twist, edge, flip) != (4, 0, 8, 0):
                        yield _place(CubieCube(), corner, twist, edge, flip)


def test_the_41_f2l_cases_cover_every_placement_of_the_pair():
    states = list(all_f2l_pair_states())
    assert len(states) == 149
    for cube in states:
        assert _others_solved(cube)
        m = recognise(cube, F2L, f2l_solved)
        assert m is not None


def test_the_41_f2l_cases_are_all_different():
    assert len(F2L) == 41

    def shape(cube):  # where the pair is, up to U turns before the algorithm
        return min((v.cp.index(4), v.co[v.cp.index(4)], v.ep.index(8), v.eo[v.ep.index(8)])
                   for v in (CubieCube().apply(a) * cube for a in ("", "U", "U2", "U'")))
    assert len({shape(_case_of(c)) for c in F2L}) == 41


# -- Cross: one edge at a time ---------------------------------------------------------

@pytest.mark.parametrize("case", CROSS, ids=lambda c: c.name)
def test_cross_case_brings_the_edge_home_and_keeps_the_others(case):
    cube = _case_of(case)
    assert not cross_solved(cube)
    # The three other cross edges never move in the picture... except in the bottom
    # cases, where the white-green edge sits in another cross edge's spot.
    misplaced = [i for i in (4, 5, 6, 7) if (cube.ep[i], cube.eo[i]) != (i, 0)]
    assert 5 in misplaced and len(misplaced) <= 2
    assert cross_solved(apply_alg(cube, case.alg))


def test_cross_cases_cover_every_spot_outside_the_bottom():
    for edge in (0, 1, 2, 3, 5, 8, 9, 10, 11):
        for flip in range(2):
            if (edge, flip) == (5, 0):
                continue
            ep, eo = list(range(12)), [0] * 12
            ep[5], ep[edge] = ep[edge], ep[5]
            eo[edge], eo[5 if edge != 5 else 3] = flip, flip  # flips add up to 0 (mod 2)
            cube = CubieCube(ep=tuple(ep), eo=tuple(eo))
            assert recognise(cube, CROSS, cross_solved) is not None, (edge, flip)
