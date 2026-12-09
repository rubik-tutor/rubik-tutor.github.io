"""The web app's API as pure functions: JSON-like dict in, JSON-like dict out.

Why pure functions? The HTTP server (:mod:`rubik.server`) is then only routing,
and every behaviour here is testable without sockets. The wire format for a cube is
the 54-letter facelet string, which the browser's ``CubeModel.facelets()`` produces.

Every request is validated: a web API must never trust its input.
"""

from __future__ import annotations

import time

from .cfop import algorithms as algorithm_sets
from .cfop.solver import ROTATION_TO_BOTTOM, solve_cfop
from .cube import Cube
from .cubie import CORNER_FACELETS, EDGE_FACELETS, CubieCube, InvalidCube
from .notation import invert, parse, random_scramble
from .visual import HTML_COLORS, model_data

MAX_SCRAMBLE_CHARS = 600
#: Seconds the "shortest solution" method may spend proving optimality (the player
#: asked for exactly that, so it gets more time than a hint).
OPTIMAL_METHOD_BUDGET = 10.0

#: The algorithm library shown in the app, in CFOP order:
#: (stage letter, title, name of the set in rubik.cfop.algorithms, picture kind).
#: Picture kinds: "top" = the last layer seen from above; "pair" = the cube seen from
#: the front-right corner (U, F, R faces), where an F2L pair lives; "net" = the whole
#: cube unfolded, because a cross edge can hide on any face.
ALGORITHM_SETS = (
    ("C", "Cross", "CROSS", "net"),
    ("F", "F2L", "F2L", "pair"),
    ("O", "2 bước: cạnh", "OLL_EDGES", "top"),
    ("O", "2 bước: góc", "OLL_CORNERS", "top"),
    ("O", "OLL đủ 57", "OLL", "top"),
    ("P", "2 bước: góc", "PLL_CORNERS", "top"),
    ("P", "2 bước: cạnh", "PLL_EDGES", "top"),
    ("P", "PLL đủ 21", "PLL", "top"),
)

#: Sticker of no interest in a picture (drawn grey).
GREY = "."

#: A solved cube held with yellow on top and green in front (z2 keeps the front face).
LAST_LAYER_HOLD = Cube().apply("z2")

#: Player-friendly explanation of every way a cube can be invalid.
ERRORS_VI = {
    "counts": "Mỗi màu phải xuất hiện đúng 9 lần. Hãy đếm lại các ô màu.",
    "colors": "Có một mảnh mang tổ hợp màu không tồn tại (ví dụ hai màu đối diện trên cùng một mảnh). "
              "Hãy kiểm tra lại các ô vừa tô.",
    "duplicate": "Có một mảnh xuất hiện hai lần (và một mảnh khác bị thiếu).",
    "twist": "Một góc đang bị xoay tại chỗ (tổng độ xoay các góc không chia hết cho 3). "
             "Trên khối thật điều này chỉ xảy ra khi có người vặn góc — hãy kiểm tra màu các góc.",
    "flip": "Một cạnh đang bị lật (tổng số cạnh bị lật là số lẻ). Hãy kiểm tra màu các cạnh.",
    "parity": "Hai mảnh bị đổi chỗ cho nhau (tính chẵn lẻ của góc và cạnh khác nhau). "
              "Thường do tô nhầm màu hai ô.",
}


class ApiError(ValueError):
    """A bad request; the server answers with HTTP 400 and this message."""


# ---------------------------------------------------------------------------
# Input helpers
# ---------------------------------------------------------------------------

def _choice(payload: dict, key: str, options: tuple[str, ...], default: str) -> str:
    value = payload.get(key, default)
    if value not in options:
        raise ApiError(f"{key} phải là một trong {', '.join(options)}")
    return value


def read_cube(payload: dict) -> Cube:
    """The cube described by ``{"facelets": ...}`` or ``{"scramble": ...}``.

    Raises :class:`ApiError` for malformed input. Sticker counts are checked here;
    the deeper laws are checked by :func:`state` / the solvers.
    """
    if "facelets" in payload:
        facelets = payload["facelets"]
        if not isinstance(facelets, str) or len(facelets) != 54 or set(facelets) - set("URFDLB"):
            raise ApiError("facelets phải là chuỗi 54 ký tự gồm U R F D L B")
        try:
            return Cube(facelets)
        except ValueError as error:
            raise ApiError(ERRORS_VI["counts"]) from error
    if "scramble" in payload:
        text = payload["scramble"]
        if not isinstance(text, str) or len(text) > MAX_SCRAMBLE_CHARS:
            raise ApiError("scramble phải là chuỗi ngắn hơn 600 ký tự")
        try:
            return Cube().apply(parse(text))
        except ValueError as error:
            raise ApiError(f"Không đọc được công thức: {error}") from error
    raise ApiError("cần 'facelets' hoặc 'scramble'")


def _verified(cube: Cube) -> CubieCube:
    try:
        cubie = CubieCube.from_cube(cube)
        cubie.verify()
        return cubie
    except InvalidCube as error:
        raise ApiError(ERRORS_VI.get(error.kind, str(error))) from error


def _step(stage: str, title: str, moves: list[str], explanation: str, case_view: Cube | None = None) -> dict:
    return {
        "stage": stage,
        "title": title,
        "moves": list(moves),
        "explanation": explanation,
        "case_view": case_view.facelets if case_view is not None else None,
    }


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

def model() -> dict:
    """Everything the browser needs to build its CubeModel."""
    return {**model_data(), "colors": HTML_COLORS, "solved": Cube().facelets}


def scramble(payload: dict) -> dict:
    length = payload.get("length", 25)
    if not isinstance(length, int) or not 1 <= length <= 100:
        raise ApiError("length phải từ 1 đến 100")
    seed = payload.get("seed")
    moves = random_scramble(length, seed=seed if isinstance(seed, int) else None)
    return {"moves": moves, "text": " ".join(moves), "facelets": Cube().apply(moves).facelets}


def state(payload: dict) -> dict:
    """Validate a cube and say which CFOP stage it is in."""
    from .tutor import cfop_stage

    try:
        cube = read_cube(payload)
    except ApiError as error:
        if "facelets" in payload and isinstance(payload["facelets"], str) and len(payload["facelets"]) == 54 \
                and not set(payload["facelets"]) - set("URFDLB"):
            return {"facelets": payload["facelets"], "valid": False, "error_kind": "counts", "error": str(error)}
        raise
    try:
        CubieCube.from_cube(cube).verify()
    except InvalidCube as error:
        return {"facelets": cube.facelets, "valid": False, "error_kind": error.kind,
                "error": ERRORS_VI.get(error.kind, str(error))}
    cross = _choice(payload, "cross", tuple("URFDLB"), "D")
    return {"facelets": cube.facelets, "valid": True, "error_kind": None, "error": None,
            "solved": cube.is_solved(), "stage": cfop_stage(cube.apply(ROTATION_TO_BOTTOM[cross]))}


def solve(payload: dict) -> dict:
    cube = read_cube(payload)
    cubie = _verified(cube)
    method = _choice(payload, "method", ("cfop", "twophase", "optimal"), "cfop")
    started = time.perf_counter()
    if method == "cfop":
        cross = _choice(payload, "cross", tuple("URFDLB"), "U")
        ll = _choice(payload, "ll", ("4LLL", "full-pll"), "4LLL")
        solution = solve_cfop(cube, cross_face=cross, last_layer=ll)
        steps = [_step(s.stage, s.title, s.moves, s.explanation, s.case_view) for s in solution.steps]
        moves = [m for s in solution.steps for m in s.moves]
        summary = solution.by_stage()
    elif method == "twophase":
        from .twophase import solve as two_phase

        result = two_phase(cubie, timeout=3.0)
        steps = [
            _step("Pha 1", "Pha 1 — vào nhóm con G1", result.phase1,
                  "Dùng cả 18 nước để đạt G1: không góc nào bị xoay, không cạnh nào bị lật, "
                  "4 cạnh lớp giữa nằm ở lớp giữa."),
            _step("Pha 2", "Pha 2 — giải trong G1", result.phase2,
                  "Chỉ dùng U, D, R2, L2, F2, B2 — các nước không phá vỡ thành quả của pha 1."),
        ]
        moves, summary = result.moves, {"Pha 1": len(result.phase1), "Pha 2": len(result.phase2)}
    else:
        from .tutor import shortest_solution

        best = shortest_solution(cubie, budget=OPTIMAL_METHOD_BUDGET)
        label = ("đã chứng minh là ngắn nhất" if best.optimal else
                 f"gần tối ưu (chưa kịp chứng minh; chắc chắn cần ít nhất {best.lower_bound} nước)")
        steps = [_step("Tối ưu", f"Lời giải ngắn nhất — {len(best.moves)} nước", best.moves,
                       f"Tìm bằng IDA* với pattern database; {label}.")]
        moves, summary = best.moves, {"Tối ưu": len(best.moves)}
    return {
        "method": method,
        "start": cube.facelets,
        "steps": steps,
        "moves": moves,
        "count": len(moves),
        "by_stage": summary,
        "seconds": round(time.perf_counter() - started, 2),
    }


def hint(payload: dict) -> dict:
    from .tutor import BEST_FIRST_BUDGET, best_first_moves
    from .tutor import hint as tutor_hint

    cube = read_cube(payload)
    _verified(cube)
    cross = _choice(payload, "cross", tuple("URFDLB"), "D")
    h = tutor_hint(cube, cross_face=cross)
    distance, first = best_first_moves(cube, max_depth=7, budget=BEST_FIRST_BUDGET)
    nxt = None
    if h.cfop is not None:
        steps = [s for s in h.cfop.steps if s.moves]
        if steps:
            s = steps[0]
            nxt = _step(s.stage, s.title, s.moves, s.explanation, s.case_view)
    return {
        "stage": h.stage,
        "text": h.text(),
        "next_step": nxt,
        "shortest": {"moves": h.shortest.moves, "optimal": h.shortest.optimal,
                     "lower_bound": h.shortest.lower_bound},
        "best_first": {"distance": distance, "moves": first},
    }


def picture(facelets: str, view: str) -> str:
    """The case as a learner should look at it: what the step ignores is grey.

    * F2L ("pair"): the last-layer pieces (those with a sticker of the top colour)
      are grey, so the eye goes straight to the pair.
    * Cross ("net"): only the centres and the edges of the bottom colour keep theirs.
    * Last layer ("top"): every sticker matters.
    """
    if view == "top":
        return facelets
    top, bottom = facelets[4], facelets[31]  # the U and D centres
    keep = [False] * 54
    for i in (4, 13, 22, 31, 40, 49):
        keep[i] = True
    pieces = EDGE_FACELETS if view == "net" else CORNER_FACELETS + EDGE_FACELETS
    for stickers in pieces:
        colors = {facelets[i] for i in stickers}
        if (bottom in colors) if view == "net" else (top not in colors):
            for i in stickers:
                keep[i] = True
    return "".join(c if k else GREY for c, k in zip(facelets, keep))


def algorithms() -> dict:
    """The algorithm library: every case with the picture of the case it solves."""
    sets = []
    for stage, name, key, view in ALGORITHM_SETS:
        cases = []
        for c in getattr(algorithm_sets, key):
            # The case = what the algorithm solves = its inverse applied to a solved
            # cube, held as in CFOP: white cross at the bottom, yellow last layer on top.
            facelets = LAST_LAYER_HOLD.apply(invert(parse(c.alg))).facelets
            cases.append({"name": c.name, "alg": c.alg, "hint": c.hint, "group": c.group,
                          "moves": parse(c.alg), "facelets": facelets, "picture": picture(facelets, view)})
        sets.append({"stage": stage, "name": name, "view": view, "cases": cases})
    return {"sets": sets}
