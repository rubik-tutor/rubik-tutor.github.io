"""CFOP algorithm sets — Cross, F2L, OLL, PLL: data, not code.

**Cross** and **F2L** are usually solved by intuition, but every case has a short,
known answer. Here, one case per way a single piece (cross) or a single pair (F2L)
can lie, with the shortest answer the computer found that keeps everything else
already built. They are numbered by group, our own numbering (charts on the web
number F2L differently); the algorithms were found by IDA* in the turns R, U, F
(D, B for the cross), preferring R and U, which are the easiest for the fingers.

After F2L only the U layer is unsolved. There are 57 OLL cases and 21 PLL cases, so
CFOP learners usually start with **4-look last layer (4LLL)**:

1. OLL edges   — 3 algorithms: make a cross of the top colour
2. OLL corners — 7 algorithms: finish the top face
3. PLL corners — 2 algorithms: put the corners in place
4. PLL edges   — 4 algorithms: put the edges in place

and later learn the full sets: PLL (21 algorithms) and OLL (57), one look each.
OLL is numbered as on every chart (OLL 1–57) and grouped by the shape the yellow
stickers make (dot, line, L, fish, lightning...).

Each case carries a Vietnamese *recognition hint*. The tutor does not need the hints
to recognise a case (it tries every algorithm with every U adjustment, see
:mod:`.last_layer`), but humans do.

Every algorithm here is *verified by the test suite*: it must keep F2L solved, OLL
algorithms must reach their goal for some case, every PLL must permute only the last
layer, and together the sets must cover every possible last-layer state.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Case:
    name: str
    alg: str
    hint: str  # how to recognise the case (Vietnamese)
    group: str = ""  # cases that look alike are shown together (Vietnamese)


# The cross is built on the bottom (white, held as in CFOP: yellow on top, green in
# front). Each case brings the white-green edge home; the other three cross edges are
# already in place and stay there.
CROSS: tuple[Case, ...] = (
    Case("Cross 1", "F2",
         "Cạnh trắng-xanh lá ở tầng trên, phía trước, màu trắng nhìn lên.", "Cạnh ở tầng trên"),
    Case("Cross 2", "U L F' L'",
         "Cạnh trắng-xanh lá ở tầng trên, phía trước, màu trắng nhìn ra trước.", "Cạnh ở tầng trên"),
    Case("Cross 3", "D R' D'",
         "Cạnh trắng-xanh lá ở tầng giữa, khe trước-phải, màu trắng nhìn ra trước.", "Cạnh ở tầng giữa"),
    Case("Cross 4", "F",
         "Cạnh trắng-xanh lá ở tầng giữa, khe trước-phải, màu trắng nhìn sang phải.", "Cạnh ở tầng giữa"),
    Case("Cross 5", "D' L D",
         "Cạnh trắng-xanh lá ở tầng giữa, khe trước-trái, màu trắng nhìn ra trước.", "Cạnh ở tầng giữa"),
    Case("Cross 6", "F'",
         "Cạnh trắng-xanh lá ở tầng giữa, khe trước-trái, màu trắng nhìn sang trái.", "Cạnh ở tầng giữa"),
    Case("Cross 7", "D R D'",
         "Cạnh trắng-xanh lá ở tầng giữa, khe sau-phải, màu trắng nhìn ra sau.", "Cạnh ở tầng giữa"),
    Case("Cross 8", "R2 F R2",
         "Cạnh trắng-xanh lá ở tầng giữa, khe sau-phải, màu trắng nhìn sang phải.", "Cạnh ở tầng giữa"),
    Case("Cross 9", "D' L' D",
         "Cạnh trắng-xanh lá ở tầng giữa, khe sau-trái, màu trắng nhìn ra sau.", "Cạnh ở tầng giữa"),
    Case("Cross 10", "L2 F' L2",
         "Cạnh trắng-xanh lá ở tầng giữa, khe sau-trái, màu trắng nhìn sang trái.", "Cạnh ở tầng giữa"),
    Case("Cross 11", "F D' L D",
         "Cạnh trắng-xanh lá ở đáy, phía trước, màu trắng nhìn ra trước.", "Cạnh ở đáy"),
    Case("Cross 12", "R2 U F2 U' R2",
         "Cạnh trắng-xanh lá ở đáy, bên phải, màu trắng nhìn xuống; cạnh trắng đang chiếm chỗ đáy-trước phải đổi chỗ với nó.", "Cạnh ở đáy"),
    Case("Cross 13", "F' R U F R'",
         "Cạnh trắng-xanh lá ở đáy, bên phải, màu trắng nhìn sang phải; cạnh trắng đang chiếm chỗ đáy-trước phải đổi chỗ với nó.", "Cạnh ở đáy"),
    Case("Cross 14", "F2 U L2 U' F2",
         "Cạnh trắng-xanh lá ở đáy, bên trái, màu trắng nhìn xuống; cạnh trắng đang chiếm chỗ đáy-trước phải đổi chỗ với nó.", "Cạnh ở đáy"),
    Case("Cross 15", "F L' U' F' L",
         "Cạnh trắng-xanh lá ở đáy, bên trái, màu trắng nhìn sang trái; cạnh trắng đang chiếm chỗ đáy-trước phải đổi chỗ với nó.", "Cạnh ở đáy"),
    Case("Cross 16", "R L D2 R' L'",
         "Cạnh trắng-xanh lá ở đáy, phía sau, màu trắng nhìn xuống; cạnh trắng đang chiếm chỗ đáy-trước phải đổi chỗ với nó.", "Cạnh ở đáy"),
    Case("Cross 17", "F D2 F' D' R' D'",
         "Cạnh trắng-xanh lá ở đáy, phía sau, màu trắng nhìn ra sau; cạnh trắng đang chiếm chỗ đáy-trước phải đổi chỗ với nó.", "Cạnh ở đáy"),
)


# One case per way the front-right pair (white-green-orange corner, green-orange edge)
# can lie, up to a U turn before the algorithm. The other slots and the cross stay.
F2L: tuple[Case, ...] = (
    Case("F2L 1", "R U2 R' U' R U R'",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn lên; cạnh ở tầng trên, bên phải, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 2", "F U R U' R' F' R U' R'",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn lên; cạnh ở tầng trên, bên phải, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 3", "R2 U2 R' U' R U' R2",
         "Góc ở tầng trên, góc sau-trái, màu trắng nhìn lên; cạnh ở tầng trên, phía sau, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 4", "F' U2 F U F' U' F",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn lên; cạnh ở tầng trên, phía trước, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 5", "R U R' U R U' R'",
         "Góc ở tầng trên, góc sau-trái, màu trắng nhìn lên; cạnh ở tầng trên, bên phải, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 6", "F' U2 F2 R' F' R",
         "Góc ở tầng trên, góc sau-phải, màu trắng nhìn lên; cạnh ở tầng trên, phía trước, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 7", "R U2 R' U R U' R'",
         "Góc ở tầng trên, góc trước-trái, màu trắng nhìn lên; cạnh ở tầng trên, bên phải, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 8", "R U R' F' U' F",
         "Góc ở tầng trên, góc sau-trái, màu trắng nhìn lên; cạnh ở tầng trên, phía trước, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 9", "R U' R' U R U R'",
         "Góc ở tầng trên, góc sau-phải, màu trắng nhìn ra sau; cạnh ở tầng trên, phía sau, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 10", "R U' R' U2 F' U' F",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn sang phải; cạnh ở tầng trên, bên phải, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 11", "R' U2 R2 U R2 U R",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn sang phải; cạnh ở tầng trên, phía trước, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 12", "F' U F",
         "Góc ở tầng trên, góc sau-phải, màu trắng nhìn ra sau; cạnh ở tầng trên, bên phải, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 13", "R U' R' U' R U R'",
         "Góc ở tầng trên, góc sau-trái, màu trắng nhìn sang trái; cạnh ở tầng trên, bên phải, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 14", "R' U' R F R' F' U R",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn sang phải; cạnh ở tầng trên, bên trái, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 15", "R U R'",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn sang phải; cạnh ở tầng trên, phía sau, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 16", "R2 U2 F R2 F' U2 R2",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn sang phải; cạnh ở tầng trên, phía sau, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 17", "R U' R'",
         "Góc ở tầng trên, góc trước-trái, màu trắng nhìn sang trái; cạnh ở tầng trên, phía trước, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 18", "R U2 R' U F' U' F",
         "Góc ở tầng trên, góc sau-phải, màu trắng nhìn sang phải; cạnh ở tầng trên, phía sau, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 19", "F' U F U2 R U R'",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn ra trước; cạnh ở tầng trên, phía trước, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 20", "F' U F U' F' U' F",
         "Góc ở tầng trên, góc trước-trái, màu trắng nhìn sang trái; cạnh ở tầng trên, bên trái, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 21", "R U2 R' U2 R U' R'",
         "Góc ở tầng trên, góc sau-phải, màu trắng nhìn sang phải; cạnh ở tầng trên, phía trước, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 22", "F' U' F",
         "Góc ở tầng trên, ngay trên khe, màu trắng nhìn ra trước; cạnh ở tầng trên, bên trái, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 23", "R U R' U2 R U' R'",
         "Góc ở tầng trên, góc sau-phải, màu trắng nhìn sang phải; cạnh ở tầng trên, bên trái, màu xanh lá nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 24", "R U' R' U F' U' F",
         "Góc ở tầng trên, góc sau-phải, màu trắng nhìn sang phải; cạnh ở tầng trên, bên trái, màu cam nhìn lên.", "Góc và cạnh ở tầng trên"),
    Case("F2L 25", "R2 U2 R2 U' R2 U' R2",
         "Góc ở tầng trên, góc sau-trái, màu trắng nhìn lên; cạnh đã nằm đúng trong khe.", "Góc ở tầng trên, cạnh trong khe"),
    Case("F2L 26", "F' U2 F R U R'",
         "Góc ở tầng trên, góc sau-phải, màu trắng nhìn lên; cạnh trong khe nhưng bị lật.", "Góc ở tầng trên, cạnh trong khe"),
    Case("F2L 27", "R U R' U2 R U R'",
         "Góc ở tầng trên, góc trước-trái, màu trắng nhìn ra trước; cạnh đã nằm đúng trong khe.", "Góc ở tầng trên, cạnh trong khe"),
    Case("F2L 28", "F' U' F U' R U R'",
         "Góc ở tầng trên, góc trước-trái, màu trắng nhìn ra trước; cạnh trong khe nhưng bị lật.", "Góc ở tầng trên, cạnh trong khe"),
    Case("F2L 29", "R U' R' U2 R U' R'",
         "Góc ở tầng trên, góc sau-phải, màu trắng nhìn sang phải; cạnh đã nằm đúng trong khe.", "Góc ở tầng trên, cạnh trong khe"),
    Case("F2L 30", "R U R' U' F' U F",
         "Góc ở tầng trên, góc sau-trái, màu trắng nhìn ra sau; cạnh trong khe nhưng bị lật.", "Góc ở tầng trên, cạnh trong khe"),
    Case("F2L 31", "R' F R F' R U R'",
         "Góc đã nằm đúng trong khe; cạnh ở tầng trên, phía sau, màu xanh lá nhìn lên.", "Góc trong khe, cạnh ở tầng trên"),
    Case("F2L 32", "R U R' U' F' U' F",
         "Góc đã nằm đúng trong khe; cạnh ở tầng trên, bên trái, màu cam nhìn lên.", "Góc trong khe, cạnh ở tầng trên"),
    Case("F2L 33", "R U' R' U R U' R'",
         "Góc trong khe, màu trắng nhìn ra trước; cạnh ở tầng trên, bên phải, màu xanh lá nhìn lên.", "Góc trong khe, cạnh ở tầng trên"),
    Case("F2L 34", "R U' R' F' U' F",
         "Góc trong khe, màu trắng nhìn ra trước; cạnh ở tầng trên, phía sau, màu cam nhìn lên.", "Góc trong khe, cạnh ở tầng trên"),
    Case("F2L 35", "R U R' U' R U R'",
         "Góc trong khe, màu trắng nhìn sang phải; cạnh ở tầng trên, bên phải, màu xanh lá nhìn lên.", "Góc trong khe, cạnh ở tầng trên"),
    Case("F2L 36", "R U2 R' F' U2 F",
         "Góc trong khe, màu trắng nhìn sang phải; cạnh ở tầng trên, phía trước, màu cam nhìn lên.", "Góc trong khe, cạnh ở tầng trên"),
    Case("F2L 37", "R U' R U2 F R2 F' U2 R2",
         "Góc đã nằm đúng trong khe; cạnh trong khe nhưng bị lật.", "Góc và cạnh đều trong khe"),
    Case("F2L 38", "R2 U2 R' U' R U' R' U2 R'",
         "Góc trong khe, màu trắng nhìn ra trước; cạnh đã nằm đúng trong khe.", "Góc và cạnh đều trong khe"),
    Case("F2L 39", "R F U R U' R' F' U' R'",
         "Góc trong khe, màu trắng nhìn ra trước; cạnh trong khe nhưng bị lật.", "Góc và cạnh đều trong khe"),
    Case("F2L 40", "R U2 R U R' U R U2 R2",
         "Góc trong khe, màu trắng nhìn sang phải; cạnh đã nằm đúng trong khe.", "Góc và cạnh đều trong khe"),
    Case("F2L 41", "R U F R U R' U' F' R'",
         "Góc trong khe, màu trắng nhìn sang phải; cạnh trong khe nhưng bị lật.", "Góc và cạnh đều trong khe"),
)


OLL_EDGES: tuple[Case, ...] = (
    Case("Line", "F R U R' U' F'",
         "Hai cạnh đối diện đã đúng màu, tạo thành một đường thẳng ngang (cầm đường nằm ngang)."),
    Case("L-shape", "f R U R' U' f'",
         "Hai cạnh kề nhau đã đúng màu, tạo hình chữ L (cầm chữ L ở góc sau-trái)."),
    Case("Dot", "F R U R' U' F' f R U R' U' f'",
         "Chỉ có tâm đúng màu, không cạnh nào đúng: làm 'Line' rồi 'L-shape'."),
)

# Corner hints describe the *pattern*, not a hand position: the tutor prints a
# top-view picture of the case already turned into the position the algorithm expects.
OLL_CORNERS: tuple[Case, ...] = (
    Case("Sune", "R U R' U R U2 R'",
         "Đúng một góc đã đúng màu; ba góc còn lại cần xoay cùng một chiều (hình 'con cá')."),
    Case("Antisune", "R U2 R' U' R U' R'",
         "Đúng một góc đã đúng màu; ba góc còn lại xoay theo chiều ngược với Sune."),
    Case("H", "R U R' U R U' R' U R U2 R'",
         "Không góc nào đúng màu; hai cặp 'đèn pha' nằm ở hai mặt đối diện."),
    Case("Pi", "R U2 R2 U' R2 U' R2 U2 R",
         "Không góc nào đúng màu; chỉ có một cặp đèn pha."),
    Case("Headlights", "R2 D R' U2 R D' R' U2 R'",
         "Hai góc kề nhau đúng màu; hai góc kia tạo thành một cặp đèn pha."),
    Case("T", "r U R' U' r' F R F'",
         "Hai góc kề nhau đúng màu; hai góc kia nhìn ra hai mặt đối diện (hình chữ T)."),
    Case("Bowtie", "F' r U R' U' r' F R",
         "Hai góc chéo nhau đúng màu (hình chiếc nơ)."),
)

# Full OLL, one look: the yellow stickers' shape names the group (charts use these names).
OLL: tuple[Case, ...] = (
    Case("OLL 1", "R U2 R2 F R F' U2 R' F R F'", "Nhóm Chấm: 0 cạnh và 0 góc đã vàng ở mặt trên.", "Chấm"),
    Case("OLL 2", "r U r' U2 r U2 R' U2 R U' r'", "Nhóm Chấm: 0 cạnh và 0 góc đã vàng ở mặt trên.", "Chấm"),
    Case("OLL 3", "r' R2 U R' U r U2 r' U M'", "Nhóm Chấm: 0 cạnh và 1 góc đã vàng ở mặt trên.", "Chấm"),
    Case("OLL 4", "M U' r U2 r' U' R U' R' M'", "Nhóm Chấm: 0 cạnh và 1 góc đã vàng ở mặt trên.", "Chấm"),
    Case("OLL 5", "l' U2 L U L' U l", "Nhóm Hình vuông: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Hình vuông"),
    Case("OLL 6", "r U2 R' U' R U' r'", "Nhóm Hình vuông: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Hình vuông"),
    Case("OLL 7", "r U R' U R U2 r'", "Nhóm Tia chớp nhỏ: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Tia chớp nhỏ"),
    Case("OLL 8", "l' U' L U' L' U2 l", "Nhóm Tia chớp nhỏ: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Tia chớp nhỏ"),
    Case("OLL 9", "R U R' U' R' F R2 U R' U' F'", "Nhóm Con cá: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Con cá"),
    Case("OLL 10", "R U R' U R' F R F' R U2 R'", "Nhóm Con cá: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Con cá"),
    Case("OLL 11", "r U R' U R' F R F' R U2 r'", "Nhóm Tia chớp nhỏ: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Tia chớp nhỏ"),
    Case("OLL 12", "M' R' U' R U' R' U2 R U' R r'", "Nhóm Tia chớp nhỏ: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Tia chớp nhỏ"),
    Case("OLL 13", "F U R U' R2 F' R U R U' R'", "Nhóm Nước mã: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Nước mã"),
    Case("OLL 14", "R' F R U R' F' R F U' F'", "Nhóm Nước mã: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Nước mã"),
    Case("OLL 15", "l' U' l L' U' L U l' U l", "Nhóm Nước mã: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Nước mã"),
    Case("OLL 16", "r U r' R U R' U' r U' r'", "Nhóm Nước mã: 2 cạnh và 1 góc đã vàng ở mặt trên.", "Nước mã"),
    Case("OLL 17", "F R' F' R2 r' U R U' R' U' M'", "Nhóm Chấm: 0 cạnh và 2 góc đã vàng ở mặt trên.", "Chấm"),
    Case("OLL 18", "r U R' U R U2 r2 U' R U' R' U2 r", "Nhóm Chấm: 0 cạnh và 2 góc đã vàng ở mặt trên.", "Chấm"),
    Case("OLL 19", "r' R U R U R' U' M' R' F R F'", "Nhóm Chấm: 0 cạnh và 2 góc đã vàng ở mặt trên.", "Chấm"),
    Case("OLL 20", "r U R' U' M2 U R U' R' U' M'", "Nhóm Chấm: 0 cạnh và 4 góc đã vàng ở mặt trên.", "Chấm"),
    Case("OLL 21", "R U2 R' U' R U R' U' R U' R'", "Nhóm Thập tự (OCLL): 4 cạnh và 0 góc đã vàng ở mặt trên.", "Thập tự (OCLL)"),
    Case("OLL 22", "R U2 R2 U' R2 U' R2 U2 R", "Nhóm Thập tự (OCLL): 4 cạnh và 0 góc đã vàng ở mặt trên.", "Thập tự (OCLL)"),
    Case("OLL 23", "R2 D' R U2 R' D R U2 R", "Nhóm Thập tự (OCLL): 4 cạnh và 2 góc đã vàng ở mặt trên.", "Thập tự (OCLL)"),
    Case("OLL 24", "r U R' U' r' F R F'", "Nhóm Thập tự (OCLL): 4 cạnh và 2 góc đã vàng ở mặt trên.", "Thập tự (OCLL)"),
    Case("OLL 25", "F' r U R' U' r' F R", "Nhóm Thập tự (OCLL): 4 cạnh và 2 góc đã vàng ở mặt trên.", "Thập tự (OCLL)"),
    Case("OLL 26", "R U2 R' U' R U' R'", "Nhóm Thập tự (OCLL): 4 cạnh và 1 góc đã vàng ở mặt trên.", "Thập tự (OCLL)"),
    Case("OLL 27", "R U R' U R U2 R'", "Nhóm Thập tự (OCLL): 4 cạnh và 1 góc đã vàng ở mặt trên.", "Thập tự (OCLL)"),
    Case("OLL 28", "r U R' U' r' R U R U' R'", "Nhóm Góc đã đúng: 2 cạnh và 4 góc đã vàng ở mặt trên.", "Góc đã đúng"),
    Case("OLL 29", "R U R' U' R U' R' F' U' F R U R'", "Nhóm Hình lệch: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Hình lệch"),
    Case("OLL 30", "F R' F R2 U' R' U' R U R' F2", "Nhóm Hình lệch: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Hình lệch"),
    Case("OLL 31", "R' U' F U R U' R' F' R", "Nhóm Chữ P: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ P"),
    Case("OLL 32", "L U F' U' L' U L F L'", "Nhóm Chữ P: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ P"),
    Case("OLL 33", "R U R' U' R' F R F'", "Nhóm Chữ T: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ T"),
    Case("OLL 34", "R U R2 U' R' F R U R U' F'", "Nhóm Chữ C: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ C"),
    Case("OLL 35", "R U2 R2 F R F' R U2 R'", "Nhóm Con cá: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Con cá"),
    Case("OLL 36", "L' U' L U' L' U L U L F' L' F", "Nhóm Chữ W: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ W"),
    Case("OLL 37", "F R' F' R U R U' R'", "Nhóm Con cá: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Con cá"),
    Case("OLL 38", "R U R' U R U' R' U' R' F R F'", "Nhóm Chữ W: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ W"),
    Case("OLL 39", "L F' L' U' L U F U' L'", "Nhóm Tia chớp lớn: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Tia chớp lớn"),
    Case("OLL 40", "R' F R U R' U' F' U R", "Nhóm Tia chớp lớn: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Tia chớp lớn"),
    Case("OLL 41", "R U R' U R U2 R' F R U R' U' F'", "Nhóm Hình lệch: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Hình lệch"),
    Case("OLL 42", "R' U' R U' R' U2 R F R U R' U' F'", "Nhóm Hình lệch: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Hình lệch"),
    Case("OLL 43", "F' U' L' U L F", "Nhóm Chữ P: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ P"),
    Case("OLL 44", "F U R U' R' F'", "Nhóm Chữ P: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ P"),
    Case("OLL 45", "F R U R' U' F'", "Nhóm Chữ T: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ T"),
    Case("OLL 46", "R' U' R' F R F' U R", "Nhóm Chữ C: 2 cạnh và 2 góc đã vàng ở mặt trên.", "Chữ C"),
    Case("OLL 47", "R' U' R' F R F' R' F R F' U R", "Nhóm Chữ L nhỏ: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ L nhỏ"),
    Case("OLL 48", "F R U R' U' R U R' U' F'", "Nhóm Chữ L nhỏ: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ L nhỏ"),
    Case("OLL 49", "r U' r2 U r2 U r2 U' r", "Nhóm Chữ L nhỏ: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ L nhỏ"),
    Case("OLL 50", "r' U r2 U' r2 U' r2 U r'", "Nhóm Chữ L nhỏ: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ L nhỏ"),
    Case("OLL 51", "F U R U' R' U R U' R' F'", "Nhóm Chữ I: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ I"),
    Case("OLL 52", "R U R' U R U' B U' B' R'", "Nhóm Chữ I: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ I"),
    Case("OLL 53", "l' U2 L U L' U' L U L' U l", "Nhóm Chữ L nhỏ: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ L nhỏ"),
    Case("OLL 54", "r U2 R' U' R U R' U' R U' r'", "Nhóm Chữ L nhỏ: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ L nhỏ"),
    Case("OLL 55", "R' F R U R U' R2 F' R2 U' R' U R U R'", "Nhóm Chữ I: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ I"),
    Case("OLL 56", "r' U' r U' R' U R U' R' U R r' U r", "Nhóm Chữ I: 2 cạnh và 0 góc đã vàng ở mặt trên.", "Chữ I"),
    Case("OLL 57", "R U R' U' M' U R U' r'", "Nhóm Góc đã đúng: 2 cạnh và 4 góc đã vàng ở mặt trên.", "Góc đã đúng"),
)

# PLL hints describe *what the case swaps* (accurate for every orientation); the tutor
# additionally prints the exact piece cycles it computed for the cube in hand.
PLL: tuple[Case, ...] = (
    Case("Aa", "x R' U R' D2 R U' R' D2 R2 x'", "Ba góc xoay vòng, cạnh đã đúng (có một cặp đèn pha)."),
    Case("Ab", "x R2 D2 R U R' D2 R U' R x'", "Ba góc xoay vòng theo chiều ngược Aa, cạnh đã đúng."),
    Case("E", "x' R U' R' D R U R' D' R U R' D R U' R' D' x", "Hai cặp góc đổi chỗ, cạnh đã đúng: không có đèn pha nào."),
    Case("F", "R' U' F' R U R' U' R' F R2 U' R' U' R U R' U R", "Đổi hai góc kề nhau và hai cạnh đối diện; một mặt có thanh 1×3 liền."),
    Case("Ga", "R2 U R' U R' U' R U' R2 U' D R' U R D'", "Ba góc và ba cạnh cùng xoay vòng (họ G)."),
    Case("Gb", "R' U' R U D' R2 U R' U R U' R U' R2 D", "Ba góc và ba cạnh cùng xoay vòng (họ G)."),
    Case("Gc", "R2 U' R U' R U R' U R2 U D' R U' R' D", "Ba góc và ba cạnh cùng xoay vòng (họ G)."),
    Case("Gd", "R U R' U' D R2 U' R U' R' U R' U R2 D'", "Ba góc và ba cạnh cùng xoay vòng (họ G)."),
    Case("H", "M2 U M2 U2 M2 U M2", "Góc đã đúng; hai cặp cạnh đối diện đổi chỗ."),
    Case("Ja", "R' U L' U2 R U' R' U2 R L", "Đổi hai góc kề và hai cạnh kề; có một khối 1×3 liền màu."),
    Case("Jb", "R U R' F' R U R' U' R' F R2 U' R'", "Đổi hai góc kề và hai cạnh kề; có một khối 1×3 liền màu."),
    Case("Na", "R U R' U R U R' F' R U R' U' R' F R2 U' R' U2 R U' R'", "Đổi hai góc chéo và hai cạnh đối diện (họ N)."),
    Case("Nb", "R' U R U' R' F' U' F R U R' F R' F' R U' R", "Đổi hai góc chéo và hai cạnh đối diện (họ N, chiều ngược)."),
    Case("Ra", "R U' R' U' R U R D R' U' R D' R' U2 R'", "Đổi hai góc kề và hai cạnh kề; có đèn pha (họ R)."),
    Case("Rb", "R2 F R U R U' R' F' R U2 R' U2 R", "Đổi hai góc kề và hai cạnh kề; có đèn pha (họ R, chiều ngược)."),
    Case("T", "R U R' U' R' F R2 U' R' U' R U R' F'", "Đổi hai góc kề và hai cạnh đối diện; đèn pha hai bên tạo chữ T."),
    Case("Ua", "R U' R U R U R U' R' U' R2", "Góc đã đúng; ba cạnh xoay vòng (một mặt đã hoàn chỉnh, cầm ở sau)."),
    Case("Ub", "R2 U R U R' U' R' U' R' U R'", "Góc đã đúng; ba cạnh xoay vòng theo chiều ngược Ua."),
    Case("V", "R' U R' U' y R' F' R2 U' R' U R' F R F", "Đổi hai góc chéo và hai cạnh kề; có khối 2×2 liền màu."),
    Case("Y", "F R U' R' U' R U R' F' R U R' U' R' F R F'", "Đổi hai góc chéo và hai cạnh kề."),
    Case("Z", "M' U M2 U M2 U M' U2 M2", "Góc đã đúng; hai cặp cạnh kề đổi chỗ."),
)

_PLL_BY_NAME = {case.name: case for case in PLL}

#: 2-look PLL uses a subset of the full PLL set.
PLL_CORNERS: tuple[Case, ...] = (
    Case("T", _PLL_BY_NAME["T"].alg, "Đèn pha trên một mặt: hai góc kề nhau cần đổi chỗ (cầm đèn pha ở bên trái)."),
    Case("Y", _PLL_BY_NAME["Y"].alg, "Không có đèn pha: hai góc chéo nhau cần đổi chỗ."),
)
PLL_EDGES: tuple[Case, ...] = tuple(_PLL_BY_NAME[n] for n in ("Ua", "Ub", "H", "Z"))
