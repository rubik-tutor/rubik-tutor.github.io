# rubik-tutor — học Rubik bằng code

Bộ công cụ **mang tính giáo dục** cho khối Rubik 3×3, viết bằng Python thuần (không
phụ thuộc thư viện ngoài) để mọi thuật toán đều nằm ngay trong repo và đọc được.

| Người học | Nhận được gì |
|---|---|
| **Người chơi Rubik** | Gia sư CFOP: giải từng bước Cross → F2L → OLL → PLL kèm giải thích tiếng Việt; gợi ý nước đi ngắn nhất; xem lời giải 3D có hoạt ảnh. |
| **Người học lập trình / thuật toán** | Mô hình hoá không gian trạng thái, BFS / IDDFS / IDA*, pattern database, thuật toán hai pha Kociemba, TDD, code sạch. |

## Cài đặt

```bash
uv venv .venv && uv pip install -e '.[dev]' --python .venv/bin/python
# hoặc: python -m venv .venv && .venv/bin/pip install -e '.[dev]'
```

Lần đầu chạy bộ giải, các bảng tra (pattern database) được dựng trong ~40 giây rồi lưu
vào `~/.cache/rubik-tutor` (đổi bằng biến môi trường `RUBIK_TUTOR_CACHE`).

## Dùng thử

```bash
rubik scramble                                  # xáo trộn ngẫu nhiên + hình net màu
rubik show "R U R' U'"                          # vẽ khối sau một công thức
rubik solve "R U F' L2 D B R' U2 F"             # gia sư CFOP (cross trắng, 4LLL)
rubik solve "<xáo trộn>" --ll full-pll --html bai-giai.html   # mở file HTML để xem 3D
rubik solve "<xáo trộn>" --method twophase      # gần tối ưu (~21 nước, ~1 giây)
rubik solve "R U R' U' F2" --method optimal     # tối ưu tuyệt đối (gần đích)
rubik hint "R U R' F"                           # đang kẹt? gợi ý bước tiếp theo
rubik alg "R U R' U'"                           # nghịch đảo, gương, độ dài, bậc
```

Nhập khối thật đang cầm: `--facelets` + 54 chữ cái `U R F D L B` (màu của tâm từng mặt),
thứ tự mặt U, R, F, D, L, B, mỗi mặt đọc từ trái sang phải, trên xuống dưới.

## Ứng dụng web

```bash
rubik serve --port 8447            # mở http://127.0.0.1:8447
```

Trang web gồm: khối 3D xoay được (nút bấm, bàn phím, hoàn tác), **Giải** (CFOP / hai pha /
ngắn nhất, phát lại từng bước), **Gợi ý**, **Nhập khối** (quét khối thật bằng camera —
[Bài 9](docs/09-quet-camera.md) — hoặc tô màu bằng tay, báo đúng định luật bị vi phạm), **Công thức** (đủ CFOP: 17 ca Cross, 41 F2L, 57 OLL, 21 PLL và bộ 2 bước, có hình) và **Finger trick**: ngón nào làm
nước nào (U D L R F B, M; nước ngược và hai lần — có hình bàn tay: ngón nào, đẩy chiều nào), 13 chuỗi hay gặp với ngón cho từng nước, cách
phối hợp các ngón, và bài luyện tăng tốc (máy đếm nhịp, bấm giờ, nhịp tự tăng khi bạn thấy dễ —
[Bài 8](docs/08-finger-trick.md)).

**Các loại khối:** thanh tab trên cùng chọn **2x2x2, 3x3x3, 4x4x4, 5x5x5, Pyraminx, Mirror, Megaminx,
Skewb, Square-1** (hoặc mở thẳng bằng `#222`, `#444`, `#555`, `#pyraminx`, `#mirror`, `#megaminx`,
`#skewb`, `#sq1`). Mọi loại đều xoay 3D, xáo trộn, hoàn tác, dùng chung skin và cảm giác nam
châm, và có các tab giống 3x3: **Giải** (chọn phương pháp — ví dụ 2x2: ngắn nhất hoặc từng lớp;
Mirror: CFOP / hai pha / ngắn nhất như 3x3; Megaminx: lớp cuối 2 hay 4 bước — kèm nút "tua ngược"), **Gợi ý**, **Nhập khối** (gõ công
thức xáo trộn; Square-1 viết `(1,0)/(3,-3)/`), **Công thức** (mở đầu bằng **Người mới**: hướng dẫn
từng bước cách giải cho người mới, có ở mọi khối; rồi các bước của thư viện, mỗi ca có hình, "Đặt ca
này" và "Thực hiện"; Mirror dùng chung thư viện CFOP của 3x3) và **Bài học** (cấu
tạo, số trạng thái, cách giải, ký hiệu). Bộ giải và gợi ý: 3x3x3 (đầy đủ, kèm thư viện công thức); 2x2x2, Pyraminx, Skewb
(lời giải ngắn nhất), Mirror (đọc như 3x3 với "màu ảo", giải bằng hai pha có tính hướng tâm, khoảng 24 nước), Square-1 (hai pha: hình dạng
rồi màu), Megaminx, 4x4x4 và 5x5x5 (từng lớp, lớp cuối bằng commutator máy tự tìm; 4x4 và 5x5 có thêm
tâm theo màu và parity; 5x5 đặt tâm từng viên, viên khó dùng vòng 3 viên do máy tìm). Mô hình chung: xem [Bài 6](docs/06-cac-loai-khoi.md);
bộ giải: [Bài 7](docs/07-bo-giai-moi-khoi.md).

**Giao diện khối (skin):** mục "Giao diện khối" dưới bàn phím xoay cho chọn kiểu khối —
Cổ điển (thân đen dán sticker), Stickerless rực rỡ / Stickerless dịu (nhựa màu nguyên khối
như các khối speedcube hiện đại), Thân trắng, Màu trầm; các skin *theo hãng* — Kiểu Rubik's,
Kiểu GAN, Kiểu MoYu, Kiểu QiYi (màu phỏng theo, gần đúng, không logo, không liên kết với hãng)
— và bề mặt **UV (bóng)** hoặc **Matte (nhám)**. Chọn skin theo hãng sẽ lấy luôn bề mặt hãng
đó hay dùng (GAN, Rubik's: UV; MoYu, QiYi: nhám); đổi lại tuỳ ý. Thêm hai lựa chọn dùng
được với mọi skin: **Viền** (có viền / *tràn viền* — ô màu phủ kín mặt mảnh, không viền đen)
và **Bên trong** (màu nhựa ruột: theo skin, đen, trắng ngà, trắng, xám khói, xanh đêm).

**Cảm giác xoay (nam châm):** như khối speedcube có nam châm — lớp bị giữ ở rãnh, rồi bị hút
"xoạch" vào rãnh kế tiếp, vượt quá vài độ rồi dừng đúng 90° (lực Tắt / Nhẹ / Vừa / Mạnh), kèm
tiếng xoay tổng hợp bằng Web Audio (to nhỏ theo tốc độ lớp) và rung nhẹ trên điện thoại. Bấm nhanh liên tiếp (finger
trick) thì các nước đang chờ xoay nhanh dần, tối đa gần gấp 3. Lựa chọn được nhớ trong trình duyệt (`localStorage`) và áp dụng cho cả khối
3D lẫn hình ca OLL/PLL, bảng tô màu.

Bộ giải chạy **ngay trong trình duyệt**: `rubik/web/engine/*.js` là bản port JavaScript của
gói Python, chạy trong một Web Worker. Vì vậy trang là **trang tĩnh**, không cần máy chủ:

```bash
rubik build-site _site                    # xuất trang tĩnh
python -m http.server -d _site            # thử trên máy: http://localhost:8000
```

**GitHub Pages:** push lên nhánh `main` của một repo GitHub, rồi bật Settings → Pages →
Source: "GitHub Actions". Workflow `.github/workflows/pages.yml` chạy toàn bộ test (kể cả
test so khớp JS với Python) rồi mới xuất bản.

Python vẫn là "nguồn sự thật": dữ kiện (hình học, nước xoay, công thức, thông báo lỗi) được
xuất từ Python vào `data.js` lúc build; thuật toán được port tay và
`tests/test_js_engine.py` chứng minh hai bản cho **cùng kết quả** (cùng bài giảng CFOP từng
chữ, cùng lời giải tối ưu). Gợi ý tìm lời giải ngắn nhất trong một *ngân sách thời gian*
(trình duyệt 1,5 giây, Python 3 giây): hết giờ thì trả lời giải hai pha kèm cận dưới đã chứng
minh ("chắc chắn cần ít nhất N nước").

Chạy lâu dài và chia sẻ trong tailnet (xem `deploy/rubik-tutor.service`; `rubik serve`
phục vụ đúng các tệp của trang tĩnh, kèm JSON API `/api/...` cho script):

```bash
cp deploy/rubik-tutor.service ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now rubik-tutor
sudo tailscale serve --bg --https=8447 http://127.0.0.1:18447
```

## Kiến trúc

```
geometry ─► cube (facelet) ─► notation        Bài 1: mô hình hoá trạng thái
                │
                ├─► cubie ─► coords ─► tables ─► twophase      Bài 2: tìm kiếm
                │                                  ▲
                ├─► search (BFS, IDDFS, IDA*) ─────┘
                │
                ├─► cfop/ (pieces, stages, cross, f2l,         Bài 3: CFOP
                │          algorithms, last_layer, solver)
                │
                ├─► tutor (gợi ý)   render (terminal)   visual + web/ (3D HTML)
                │
                └─► api ─► site ─► web/engine/*.js (bản port JS, chạy trong trình duyệt)
                └─► cli
```

Tầng dưới không biết tầng trên. Máy tìm kiếm trong `search.py` không biết gì về khối
Rubik nên được tái sử dụng cho toàn khối, cho cross và cho từng cặp F2L.

## Giáo trình

| Bài | Nội dung |
|---|---|
| [Bài 1 — Mô hình hoá trạng thái](docs/01-mo-hinh-trang-thai.md) | facelet, nước đi là hoán vị, ba định luật của khối Rubik, toạ độ |
| [Bài 2 — Máy tìm kiếm](docs/02-tim-kiem.md) | BFS/IDDFS/IDA*, cắt tỉa, pattern database, hai pha Kociemba |
| [Bài 3 — CFOP](docs/03-cfop.md) | lộ trình học cho người chơi, nhận diện trường hợp |
| [Bài 4 — TDD và code sạch](docs/04-tdd-va-clean-code.md) | đọc lịch sử git như một khoá học, kỹ thuật test |
| [Kế hoạch — Ứng dụng web](docs/05-ke-hoach-web.md) | facelet hay cubie? kiến trúc web, các giai đoạn tiếp theo |
| [Bài 6 — Một mô hình cho mọi loại khối](docs/06-cac-loai-khoi.md) | đa diện lồi bị cắt bởi mặt phẳng: Pyraminx, Megaminx, Skewb, Square-1, Mirror |
| [Bài 7 — Bộ giải cho mọi khối](docs/07-bo-giai-moi-khoi.md) | từ hình học sang mô hình viên tự động, quỹ đạo, viên mốc, BFS toàn bộ 2x2, Pyraminx hai giai đoạn, Skewb hai bảng, Mirror qua bộ giải 3x3, Square-1 hai pha và parity, Megaminx và commutator, 4x4 với tâm theo màu và parity, 5x5 với tâm từng viên và vòng 3 viên, chọn phương pháp cho mọi khối, hướng dẫn người mới |
| [Bài 8 — Finger trick](docs/08-finger-trick.md) | ngón nào làm nước nào và vì sao, chuỗi hay gặp (kiểm chứng bằng bậc của công thức), phối hợp ngón tay, luyện theo nhịp và đo TPS |
| [Bài 9 — Quét khối bằng camera](docs/09-quet-camera.md) | lấy mẫu bằng trung vị, 6 tâm làm bảng màu trong CIELAB, giải mã theo viên bằng thuật toán Hungary và 3 định luật của khối, tự phát hiện mặt cầm xoay |

Ví dụ chạy được: `examples/state_space.py` (không gian trạng thái bùng nổ ra sao),
`examples/compare_search.py` (BFS vs IDDFS vs IDA*).

## Quy trình: TDD

Mỗi tính năng theo vòng **Red → Green → Refactor**, và mỗi commit là một bài học
(`git log --reverse`).

```bash
.venv/bin/python -m pytest                  # toàn bộ (~20 giây khi đã có bảng tra)
.venv/bin/python -m pytest -m "not slow"    # chỉ test nhanh (không cần bảng tra)
```

Quy ước: mã nguồn và chú thích bằng tiếng Anh (chuẩn chung của ngành); tài liệu và nội
dung hiển thị cho người chơi bằng tiếng Việt.
