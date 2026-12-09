"""Unit tests for the web app's DOM-free JavaScript (app_logic.js), run under Node.

Each test sends a tiny script to Node and checks the JSON it prints. The logic is
compared with the Python implementation wherever there is one.
"""

import colorsys
import json
import re
import shutil
import subprocess
from importlib import resources

import pytest

from rubik.cube import Cube
from rubik.render import top_view

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
LOGIC = str(resources.files("rubik.web.app").joinpath("app_logic.js"))


def js(body: str):
    script = f"const L = require({json.dumps(LOGIC)});\nprocess.stdout.write(JSON.stringify((() => {{ {body} }})()));"
    out = subprocess.run([NODE, "-e", script], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def test_invert_token():
    assert js("return ['R', \"R'\", 'R2', 'x'].map(L.invertToken);") == ["R'", "R", "R2", "x'"]


def test_history_undo_redo():
    out = js("""
        const h = new L.MoveHistory();
        h.push('R'); h.push('U');
        const u1 = h.undo(), u2 = h.undo(), u3 = h.undo();
        const r1 = h.redo();
        h.push('F');                       // a new move clears the redo stack
        return {u1, u2, u3, r1, redo: h.redo(), moves: h.moves};
    """)
    assert out == {"u1": "U'", "u2": "R'", "u3": None, "r1": "R", "redo": None, "moves": ["R", "F"]}


def test_net_layout_matches_the_terminal_net():
    cells = js("return L.netLayout();")
    assert len({(c["x"], c["y"]) for c in cells}) == 54
    # The terminal renderer prints the same picture: compare sticker by sticker.
    cube = Cube().apply("R U F' L2 D B")
    from rubik.render import net
    rows = net(cube, color=False).splitlines()
    for c in cells:
        line = rows[c["y"]]
        assert line[2 * c["x"]] == cube.facelets[c["index"]]


def test_pair_view_shows_the_three_faces_around_the_front_right_corner():
    # An F2L picture: U, F and R seen from the front-right, 27 stickers.
    cube = Cube().apply("R U R'")
    colors = {c: f"#{i}{i}{i}" for i, c in enumerate("URFDLB")}
    svg = js(f"return L.pairViewSVG({json.dumps(cube.facelets)}, {json.dumps(colors)});")
    assert svg.startswith("<svg") and svg.count("<polygon") == 27
    letters = ["URFDLB"[int(i)] for i in re.findall(r'fill="#(\d)\d\d"', svg)]
    assert letters == list(cube.facelets[0:9] + cube.facelets[18:27] + cube.facelets[9:18])  # U, F, R
    # Grey ("." = not part of the step) stays grey.
    grey = js("return L.pairViewSVG('.'.repeat(54), {});")
    assert grey.count('fill="#888"') == 27


def test_net_view_draws_every_sticker_where_the_editor_net_puts_it():
    cube = Cube().apply("F")
    colors = {c: f"#{i}{i}{i}" for i, c in enumerate("URFDLB")}
    svg = js(f"return L.netViewSVG({json.dumps(cube.facelets)}, {json.dumps(colors)});")
    assert svg.count("<rect") == 54
    letters = ["URFDLB"[int(i)] for i in re.findall(r'fill="#(\d)\d\d"', svg)]
    assert letters == list(cube.facelets)


def test_colour_counts_and_face_of_colour():
    f = Cube().apply("x").facelets
    out = js(f"return [L.colorCounts({json.dumps(f)}), L.faceOfColor({json.dumps(f)}, 'U')];")
    assert out[0] == dict.fromkeys("URFDLB", 9)
    assert out[1] == "B"  # after x, the original Up centre looks backwards


def test_top_view_svg_agrees_with_the_terminal_top_view():
    cube = Cube().apply("R U R' U R U2 R'")  # a Sune case
    colors = {c: f"#{i}{i}{i}" for i, c in enumerate("URFDLB")}
    svg = js(f"return L.topViewSVG({json.dumps(cube.facelets)}, {json.dumps(colors)});")
    assert svg.startswith("<svg") and svg.count("<rect") == 9 + 12
    # Same stickers in the same order as rubik.render.top_view (row by row).
    fills = re.findall(r'fill="#(\d)\d\d"', svg)
    letters = ["URFDLB"[int(i)] for i in fills]
    t = top_view(cube, color=False).split()
    # Tokens of the 5-line picture: back row (3), then 3 lines "L U U U R", then front row.
    back, front = t[0:3], t[18:21]
    left, right = [t[3], t[8], t[13]], [t[7], t[12], t[17]]
    u = t[4:7] + t[9:12] + t[14:17]
    sides = [x for k in range(3) for x in (back[k], front[k], left[k], right[k])]
    assert letters == u + sides


# -- skins: the look of the cube (body, stickers, surface finish) ------------------------
def _rgb(hex_colour):
    return tuple(int(hex_colour[i:i + 2], 16) for i in (1, 3, 5))


def test_every_skin_is_complete():
    skins = js("return L.SKINS;")
    assert [s["id"] for s in skins][0] == "classic"           # the default comes first
    assert len({s["id"] for s in skins}) == len(skins)
    for s in skins:
        assert s["name"] and s["description"]                 # Vietnamese labels for the UI
        assert set(s["colors"]) == set("URFDLB")
        for value in [*s["colors"].values(), s["body"]]:
            assert re.fullmatch(r"#[0-9a-f]{6}", value), (s["id"], value)
        assert s["kind"] in ("stickered", "stickerless")
        assert 0 < s["radius"] <= 12
        # `sticker` = side of the coloured tile in px; the piece itself is ~59 px.
        assert 44 <= s["sticker"] <= 58
    stickerless = [s for s in skins if s["kind"] == "stickerless"]
    stickered = [s for s in skins if s["kind"] == "stickered"]
    assert stickerless and stickered
    # Stickerless plastic shows only thin seams; stickers sit on a visible black border.
    assert max(s["sticker"] for s in stickered) < min(s["sticker"] for s in stickerless)


def test_classic_skin_is_the_python_colour_scheme():
    from rubik.visual import HTML_COLORS
    assert js("return L.SKINS[0].colors;") == HTML_COLORS


def test_six_colours_of_every_skin_are_told_apart():
    # A learner must tell red from orange at a glance: no two stickers of a skin may be
    # closer than this in RGB space (red/orange is always the tightest pair).
    for s in js("return L.SKINS;"):
        cols = [_rgb(c) for c in s["colors"].values()]
        closest = min(sum((a - b) ** 2 for a, b in zip(p, q)) ** 0.5
                      for i, p in enumerate(cols) for q in cols[i + 1:])
        assert closest > 70, (s["id"], closest)


def test_matte_finish_mutes_colours_and_uv_keeps_them():
    out = js("return ['#d32f2f', '#ffffff', '#2e9d48'].map(c => [L.finishColor(c, 'uv'), L.finishColor(c, 'matte')]);")
    for (uv, matte), original in zip(out, ["#d32f2f", "#ffffff", "#2e9d48"]):
        assert uv == original
        h0, l0, s0 = colorsys.rgb_to_hls(*(v / 255 for v in _rgb(original)))
        h1, l1, s1 = colorsys.rgb_to_hls(*(v / 255 for v in _rgb(matte)))
        assert s1 <= s0 and abs(h1 - h0) < 0.02        # same hue, less saturated
        assert matte != original or s0 == 0


def test_skin_style_and_saved_preferences():
    out = js("""
        const st = L.skinStyle('stickerless', 'matte');
        return {
          st,
          good: L.readSkinPrefs('{"skin":"pastel","finish":"uv"}'),
          bad: L.readSkinPrefs('{"skin":"nope","finish":"shiny"}'),
          garbage: L.readSkinPrefs('not json'),
          empty: L.readSkinPrefs(null),
        };
    """)
    st = out["st"]
    assert st["finish"] == "matte" and st["kind"] == "stickerless"
    assert set(st["colors"]) == set("URFDLB")
    assert set(st["vars"]) == {"--body", "--face", "--depth", "--face-radius", "--inset", "--sticker-radius"}
    assert out["good"] == {"skin": "pastel", "finish": "uv", "border": "on", "inner": "skin"}  # saved before borders existed
    default = {"skin": "classic", "finish": "uv", "border": "on", "inner": "skin"}
    assert out["bad"] == out["garbage"] == out["empty"] == default


def test_brand_skins_are_labelled_as_approximations():
    skins = js("return {skins: L.SKINS, finishes: L.FINISHES.map(f => f.id)};")
    brands = [s for s in skins["skins"] if s["group"] == "brand"]
    assert {s["brand"] for s in brands} >= {"Rubik's", "GAN", "MoYu", "QiYi"}
    for s in skins["skins"]:
        assert s["group"] in ("style", "brand")
    for s in brands:
        # "Kiểu GAN", never just "GAN": the colours are our approximation, not the maker's
        # product, and the description says so. No logos are drawn.
        assert s["name"] == f"Kiểu {s['brand']}"
        assert "gần đúng" in s["description"]
        assert s["finish"] in skins["finishes"]   # the finish that brand usually ships with


def test_choosing_a_brand_skin_adopts_its_usual_finish():
    out = js("""
        const p = {skin: 'classic', finish: 'uv', border: 'none'};
        const moyu = L.SKINS.find(s => s.brand === 'MoYu');
        return [L.chooseSkin(p, moyu.id), L.chooseSkin({skin: moyu.id, finish: 'uv', border: 'on'}, 'pastel'), p, moyu.finish];
    """)
    adopted, kept, original, moyu_finish = out
    assert adopted["finish"] == moyu_finish and adopted["skin"] != "classic"
    assert adopted["border"] == "none"                          # the border choice is yours
    assert kept == {"skin": "pastel", "finish": "uv", "border": "on"}   # style skins keep your finish
    assert original == {"skin": "classic", "finish": "uv", "border": "none"}  # no mutation


def test_edge_to_edge_border_removes_the_black_frame_for_any_skin():
    out = js("""
        return {
          borders: L.BORDERS.map(b => b.id),
          on: L.skinStyle('classic', 'uv', 'on'),
          none: L.SKINS.map(s => L.skinStyle(s.id, 'matte', 'none')),
          saved: L.readSkinPrefs('{"skin":"brand-gan","finish":"uv","border":"none"}'),
          odd: L.readSkinPrefs('{"border":"thick"}').border,
        };
    """)
    assert out["borders"] == ["on", "none"]
    assert out["on"]["border"] == "on" and out["on"]["vars"]["--inset"] == "5.5px"   # the skin's own frame
    for st in out["none"]:
        # Tile = whole face: no inset, and the face covers the full 60 px pitch, so no
        # black seam shows between neighbouring pieces either.
        assert st["border"] == "none"
        assert st["vars"]["--inset"] == "0px"
        assert float(st["vars"]["--face"].removesuffix("px")) == 60
        # Square tiles: a rounded corner leaves a pinhole where four tiles meet, and the
        # inner plastic (say ivory) shows through it as a light dot.
        assert st["vars"]["--sticker-radius"] == "0px"
    assert out["saved"] == {"skin": "brand-gan", "finish": "uv", "border": "none", "inner": "skin"}
    assert out["odd"] == "on"


def test_inner_plastic_colour_overrides_the_body():
    out = js("""
        return {
          inners: L.INNERS,
          own: L.skinStyle('pastel', 'uv', 'on', 'skin').vars['--body'],
          pastel: L.SKINS.find(s => s.id === 'pastel').body,
          ivory: L.skinStyle('classic', 'uv', 'on', 'ivory').vars['--body'],
          saved: L.readSkinPrefs('{"inner":"ivory"}').inner,
          odd: L.readSkinPrefs('{"inner":"rainbow"}').inner,
          kept: L.chooseSkin({skin: 'classic', finish: 'uv', border: 'on', inner: 'black'}, 'brand-gan').inner,
        };
    """)
    ids = [i["id"] for i in out["inners"]]
    assert ids[0] == "skin" and {"black", "ivory"} <= set(ids)        # "theo skin" is the default
    for inner in out["inners"][1:]:
        assert inner["name"] and re.fullmatch(r"#[0-9a-f]{6}", inner["color"])
    ivory = next(i["color"] for i in out["inners"] if i["id"] == "ivory")
    assert out["own"] == out["pastel"] and out["ivory"] == ivory
    assert out["saved"] == "ivory" and out["odd"] == "skin" and out["kept"] == "black"


def test_magnet_feel_preferences():
    out = js("""
        return {
          magnets: L.MAGNETS,
          empty: L.readFeelPrefs(null),
          saved: L.readFeelPrefs('{"magnet":"strong","sound":false,"vibrate":false}'),
          odd: L.readFeelPrefs('{"magnet":"neodymium","sound":"loud"}'),
        };
    """)
    ids = [m["id"] for m in out["magnets"]]
    assert ids == ["off", "light", "medium", "strong"]
    strengths = [m["strength"] for m in out["magnets"]]
    assert strengths[0] == 0 and strengths == sorted(strengths) and strengths[-1] == 1
    assert all(m["name"] for m in out["magnets"])
    default = {"magnet": "medium", "sound": True, "vibrate": True}
    assert out["empty"] == out["odd"] == default
    assert out["saved"] == {"magnet": "strong", "sound": False, "vibrate": False}


def test_keep_alive_signal_is_inaudible_but_not_digital_silence():
    # Bluetooth headsets, HDMI and power-saving sound cards fall asleep on digital
    # silence (all-zero samples) and need 0.1-0.3 s to wake: a short "xoạch" played
    # into a sleeping output is swallowed whole. A faint noise keeps them awake, so it
    # must be non-zero in 16-bit output yet below what Chrome counts as audible.
    import math
    level = js("return L.KEEP_ALIVE_LEVEL;")
    assert level * 32768 >= 2                  # at least a couple of 16-bit steps: not "silence"
    assert 20 * math.log10(level) < -72.3      # far below hearing (and Chrome's -72.25 dBFS threshold)


def test_step_at_cursor_names_the_step_being_played():
    # Mid-algorithm the cube is in a transient state (F R U R' U' F' lifts a cross
    # edge until the last F'), so re-diagnosing it would say "Cross" in the middle of
    # OLL. During playback the label follows the step being played instead.
    out = js("""
        const steps = [{moves: ['x2']}, {moves: ['F', 'R']}, {moves: []}, {moves: ['U', 'R', "U'"]}];
        return [0, 1, 2, 3, 4, 5, 6].map(c => L.stepAtCursor(steps, c));
    """)
    #       cursor: 0  1  2  3  4  5  6 (= all 6 moves done)
    assert out == [0, 1, 1, 3, 3, 3, None]   # the empty step is never "being played"


def test_keep_alive_runs_only_around_turning():
    # Long enough to bridge the pauses of a finger-trick session, short enough that
    # the browser's speaker icon clears soon after you stop turning.
    ms = js("return L.KEEP_ALIVE_MS;")
    assert 2000 <= ms <= 5000


def test_matte_grain_is_a_plain_bitmap_not_an_svg_filter():
    # An SVG feTurbulence filter is re-rasterised whenever a tilted, scaled 3D face is
    # repainted; mid-turn the browser falls behind and shows blank tiles (flicker, the
    # inside of the cube shows through). The grain is a small noise bitmap made once.
    css = resources.files("rubik.web.app").joinpath("app.css").read_text()
    assert "feTurbulence" not in css and "<filter" not in css.replace("%3Cfilter", "<filter")
    out = js("""
        let seed = 1; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const px = L.grainPixels(64, 0.12, rand);
        const alphas = []; let rgb = 0;
        for (let i = 0; i < px.length; i += 4) { alphas.push(px[i + 3]); rgb += px[i] + px[i + 1] + px[i + 2]; }
        return {length: px.length, rgb, max: Math.max(...alphas), mean: alphas.reduce((a, b) => a + b) / alphas.length};
    """)
    assert out["length"] == 64 * 64 * 4
    assert out["rgb"] == 0                                   # dark specks only
    assert out["max"] <= round(0.12 * 255)                   # faint
    assert 0.3 * 0.12 * 255 < out["mean"] < 0.7 * 0.12 * 255  # an even sprinkle


def test_every_piece_is_a_closed_box_that_never_pokes_into_its_neighbours():
    # Cubies sit 60 px apart. Each is drawn as six face planes at distance `depth` from
    # its centre. Two bugs to rule out, for every skin and border:
    # - open box: faces narrower than 2*depth leave slits along every edge (and big
    #   rounded corners leave holes): you see through the cube to the background;
    # - poking: faces wider than 2*depth, or a box wider than 60 px, cross the planes of
    #   other faces, and the browser's depth sorting flickers while a layer turns.
    styles = js("""
        return L.SKINS.flatMap(s => ['on', 'none'].map(b => [s.id, b, L.skinStyle(s.id, 'uv', b).vars]));
    """)
    px = lambda v: float(v.removesuffix("px"))
    for skin, border, v in styles:
        face, depth = px(v["--face"]), px(v["--depth"])
        assert face == 2 * depth, (skin, border)          # edges meet: a closed box
        assert 58 <= face <= 60, (skin, border)           # at most the 60 px pitch
        assert px(v["--face-radius"]) <= 3, (skin, border)  # corners: tiny holes at most
        assert 0 <= px(v["--inset"]) < face / 2
    renderer = resources.files("rubik.web").joinpath("renderer3d.js").read_text()
    assert "translateZ(var(--depth" in renderer           # the renderer follows the skin


def test_no_thin_bright_rims_that_shimmer_when_a_face_tilts():
    # A 2 px white inset line aliases on a tilted, moving face: it flickers. Gloss comes
    # from per-face lighting (renderer3d.faceLight) instead.
    css = resources.files("rubik.web.app").joinpath("app.css").read_text()
    assert not re.search(r"inset[^;{}]*rgba\(255, 255, 255", css)
    assert "var(--gloss" in css and "var(--light" in css


def test_edge_to_edge_gap_walls_are_dark_except_on_the_turning_cut():
    css = resources.files("rubik.web.app").joinpath("app.css").read_text()
    rule = css.split(".scene.border-none .face.inner:not(.cut)")[1].split("}")[0]
    # Shadowed inner plastic, not a fixed black: where a wall peeks through (a face seen
    # edge-on), black reads as a hole. 60 % shade is enough to hide white seams.
    assert "background-color" not in rule and "rgba(0, 0, 0, .6)" in rule


def test_history_undoes_with_the_puzzle_s_own_inverse():
    # A Megaminx R2 is undone by R2' (two fifths back), not by R2 again as on a cube.
    out = js("""
        const h = new L.MoveHistory(t => t === 'R2' ? "R2'" : L.invertToken(t));
        h.push('R2');
        return h.undo();
    """)
    assert out == "R2'"


# -- typing a scramble for any puzzle ----------------------------------------------------------------
@pytest.mark.parametrize("text, tokens", [
    ("R U  R'\tF2", ["R", "U", "R'", "F2"]),
    ("Rw 2R x' BR2'", ["Rw", "2R", "x'", "BR2'"]),
    # Square-1's own notation: (top, bottom) twelfths, then "/" — with or without spaces
    ("(1,0)/(3,-3)/ (0,-1) /", ["U1", "/", "U3", "D-3", "/", "D-1", "/"]),
    ("(-2, 3) / (6,0)", ["U-2", "D3", "/", "U6"]),
    ("", []),
])
def test_scramble_text_becomes_tokens(text, tokens):
    assert js(f"return L.scrambleTokens({json.dumps(text)});") == tokens


def test_every_id_in_the_page_is_unique():
    # getElementById returns the first of two equal ids: the lesson's "Cách giải"
    # paragraph shared its id with the method <select>, so its text went into the
    # select (and was wiped when the options were filled) and never showed.
    page = resources.files("rubik.web.app").joinpath("index.html").read_text(encoding="utf-8")
    ids = re.findall(r'\bid="([^"]+)"', page)
    assert sorted({i for i in ids if ids.count(i) > 1}) == []
