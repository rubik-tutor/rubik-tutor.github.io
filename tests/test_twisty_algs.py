"""The algorithm library of the other puzzles (twisty_algs.js), checked on the model.

A typed algorithm can be wrong, so every claim the library makes is tested, by colour
on the geometric model (what the eye would see on the real puzzle):

* every algorithm is valid notation for its puzzle and changes something;
* it leaves alone what its set says (`keep`), e.g. everything below the last layer;
* it changes exactly the pieces its case says (`changes`), e.g. two corners;
* the 2x2 OLL cases show as many top stickers facing up as their name says, and the
  cases of a set are all different, even after a U turn;
* the cases found by search are complete: Pyraminx (5 cases = all 11 states of the
  last three edges) and the Skewb's centres (16 cases = all 59 states), counting each
  case once per way of turning the whole puzzle about the vertical axis;
* a hint that says where to look is right: the 2x2's "two adjacent corners" case has
  its headlights on the left (the hint said "at the back" until this test);
* every puzzle has a beginner guide whose algorithms are valid, change something, keep
  what they say, and point to stages that exist.
"""

import json
import shutil
import subprocess
from importlib import resources

import pytest

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
WEB = resources.files("rubik.web")
FILES = {name: str(WEB.joinpath(f"{name}.js")) for name in ("twisty", "puzzles", "twisty_algs")}


def js(body: str):
    script = (f"const T = require({json.dumps(FILES['twisty'])}); const P = require({json.dumps(FILES['puzzles'])});\n"
              f"const A = require({json.dumps(FILES['twisty_algs'])});\n"
              "const build = (id) => P.LIST.find((p) => p.id === id).build();\n"
              f"process.stdout.write(JSON.stringify((() => {{ {body} }})()));")
    out = subprocess.run([NODE, "-e", script], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def all_cases():
    return js("""
        const out = [];
        for (const [id, lib] of Object.entries(A.ALGS)) for (const st of lib.stages || [])
          for (const [k, set] of st.sets.entries()) for (const c of set.cases) out.push([id, st.id, k, c.name]);
        return out;
    """)


CASES = all_cases()


def test_every_puzzle_but_the_3x3_has_a_library():
    ids = {c[0] for c in CASES}
    assert ids == {"222", "444", "555", "pyraminx", "skewb", "megaminx", "sq1"}
    assert js("return A.of('mirror').fromCube3;") is True   # the Mirror shows the 3x3's library


@pytest.mark.parametrize("pid, stage, k, name", CASES, ids=lambda x: str(x))
def test_algorithm_keeps_what_it_says_and_changes_what_it_says(pid, stage, k, name):
    out = js(f"""
        const lib = A.of({json.dumps(pid)}), st = lib.stages.find((s) => s.id === {json.dumps(stage)});
        const set = st.sets[{k}], c = set.cases.find((x) => x.name === {json.dumps(name)});
        const p = build({json.dumps(pid)});
        const e = A.effect(p, c.alg);
        A.setCase(p, c.alg);                                   // the picture: inverse applied
        const shown = !p.isSolved();
        A.tokens(c.alg).forEach((t) => p.apply(t));            // ...and the algorithm solves it
        return {{ kept: e.kept(set.keep), counts: e.counts, want: c.changes || null, changed: e.changed,
                 shown, solved: p.isSolved() }};
    """)
    assert out["changed"] > 0 and out["shown"] and out["solved"]
    assert out["kept"], "the algorithm disturbs what its set keeps"
    if out["want"] is not None:
        assert out["counts"] == out["want"]


def test_2x2_oll_cases_show_their_number_of_top_stickers_and_differ():
    out = js("""
        const set = A.of("222").stages.find((s) => s.id === "OLL").sets[0], p = build("222");
        const ups = [], looks = [];
        for (const c of set.cases) {
          A.setCase(p, c.alg);
          let up = 0;   // stickers of the top colour on the top face
          p.pieces.forEach((pc, i) => pc.faces.forEach((f) => {
            if (f.color === "U" && T.matVec(p.rot[i], f.normal)[1] > 0.9) up++;
          }));
          ups.push([up, c.up]);
          const variants = [];
          for (let k = 0; k < 4; k++) { variants.push([...A.look(p)].sort().join(";")); p.apply("U"); }
          looks.push(variants);
        }
        const clash = looks.some((a, i) => looks.some((b, j) => j > i && b.includes(a[0])));
        return { ups, clash };
    """)
    assert all(up == want for up, want in out["ups"])
    assert not out["clash"]


@pytest.mark.parametrize("pid, stage, turns, states", [
    ("pyraminx", "L3E", 3, 11),     # even 3-cycles (3) x even flips (4), minus solved
    ("skewb", "centres", 4, 59),    # even permutations of 5 centres, minus solved
])
def test_cases_found_by_search_are_all_different_and_complete(pid, stage, turns, states):
    out = js(f"""
        const set = A.of({json.dumps(pid)}).stages.find((s) => s.id === {json.dumps(stage)}).sets[0];
        const p = build({json.dumps(pid)});
        const solved = A.look(p);
        // Turning the whole puzzle about the vertical axis: places move, colours are renamed.
        const rots = Array.from({{ length: {turns} }}, (_, k) => {{
          const a = 2 * Math.PI * k / {turns};
          return [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]];
        }});
        // A turned place is snapped to the nearest place of the solved puzzle (rounding
        // alone could split 0.3849 and 0.3851).
        const places = [...solved.keys()].map((k) => [k, k.split(",").map(Number)]);
        const snap = (v) => places.reduce((best, [k, q]) => {{
          const d = Math.hypot(q[0] - v[0], q[1] - v[1], q[2] - v[2]);
          return d < best[1] ? [k, d] : best;
        }}, [null, Infinity])[0];
        const moved = (Q, place) => snap(T.matVec(Q, place.split(",").map(Number)));
        const turned = (look, Q) => {{
          const rename = new Map(), out = [];
          for (const [place, c] of solved) rename.set(c, solved.get(moved(Q, place)));
          for (const [place, c] of look) out.push(moved(Q, place) + "=" + rename.get(c));
          return out.sort().join(";");
        }};
        const classes = new Set(); let total = 0;
        for (const c of set.cases) {{
          A.setCase(p, c.alg);
          const look = A.look(p), variants = new Set(rots.map((Q) => turned(look, Q)));
          total += variants.size;
          classes.add([...variants].sort()[0]);
        }}
        return {{ cases: set.cases.length, classes: classes.size, total }};
    """)
    assert out["classes"] == out["cases"]
    assert out["total"] == states


def test_pictures_draw_the_visible_stickers_and_grey_what_the_set_hides():
    out = js("""
        const p = build("222"), colors = { U: "#u", R: "#r", F: "#f", D: "#d", L: "#l", B: "#b" };
        const svg = A.svg(p, colors, 96, [1, 1.25, 1.5]);
        const set = A.of("222").stages[0].sets[0];
        const grey = A.svg(A.setCase(p, set.cases[0].alg), colors, 96, [1, 1.25, 1.5], set.show);
        return { polys: (svg.match(/data-f=/g) || []).length, fills: [...new Set(svg.match(/fill="#[a-z]"/g))].sort(),
                 grey: (grey.match(/fill="#888"/g) || []).length };
    """)
    assert out["polys"] == 12                      # three faces of four stickers
    assert out["fills"] == ['fill="#f"', 'fill="#r"', 'fill="#u"']
    assert 0 < out["grey"] < 12                    # the top layer is grey, the corner being inserted is not


def test_the_2x2_adjacent_swap_has_its_headlights_on_the_left():
    # Headlights: the two top-layer stickers of one side face have the same colour.
    out = js("""
        const c = A.of("222").stages.find((s) => s.id === "PLL").sets[0].cases[0];
        const f = P.cubeFacelets(A.setCase(build("222"), c.alg), 2);
        const row = (face) => f.slice(4 * "URFDLB".indexOf(face), 4 * "URFDLB".indexOf(face) + 2);
        return { L: row("L"), R: row("R"), F: row("F"), B: row("B"), hint: c.hint };
    """)
    lights = [face for face in "LRFB" if out[face][0] == out[face][1]]
    assert lights == ["L"]
    assert "bên trái" in out["hint"]


GUIDE_IDS = js("return P.LIST.map((p) => p.id);")


@pytest.mark.parametrize("pid", GUIDE_IDS)
def test_every_puzzle_has_a_beginner_guide_whose_algorithms_do_what_they_say(pid):
    out = js(f"""
        const id = {json.dumps(pid)}, g = A.guide(id);
        if (!g) return null;
        const lib = A.of(id), stageIds = lib && lib.fromCube3 || id === "333" ? ["C", "F", "O", "P"]
                                                         : (lib ? lib.stages.map((s) => s.id) : []);
        const buildIt = (x) => (x === "333" || x === "mirror" ? P.cube(3) : build(x));
        const algs = [];
        for (const step of g.steps) {{
          for (const a of step.algs || []) {{
            const e = A.effect(buildIt(id), a.alg);
            algs.push({{ alg: a.alg, changed: e.changed, kept: a.keep ? e.kept(a.keep) : true,
                         counts: e.counts, want: a.changes || null }});
          }}
        }}
        return {{ steps: g.steps.length, lead: g.lead.length, algs,
                  badSee: g.steps.filter((s) => s.see && !stageIds.includes(s.see)).map((s) => s.see),
                  texts: g.steps.every((s) => s.title && s.text.length > 40) }};
    """)
    assert out is not None, "no beginner guide"
    assert out["steps"] >= 3 and out["lead"] > 20 and out["texts"]
    assert out["badSee"] == []
    for a in out["algs"]:
        assert a["changed"] > 0, a["alg"]
        assert a["kept"], a["alg"] + " disturbs what its step keeps"
        if a["want"] is not None:
            assert a["counts"] == a["want"], a["alg"]
