# Kế hoạch — Ứng dụng web tương tác

> Trạng thái: **đề xuất** (chưa triển khai). Mỗi giai đoạn = 1–2 commit, theo TDD.

## 1. Quyết định nền tảng: facelet hay cubie?

Không mô hình nào "tốt hơn" tuyệt đối. Mỗi mô hình mạnh ở một tầng, và dự án dùng cả ba
theo một đường ống: **facelet → cubie → toạ độ**.

| Tiêu chí | Facelet (54 nhãn dán) | Cubie (20 mảnh) | Toạ độ (số nguyên) |
|---|---|---|---|
| Gần với thứ người chơi nhìn thấy | ✅ đúng như mắt thấy | ❌ trừu tượng | ❌ |
| Nhập khối thật, vẽ hình | ✅ trực tiếp | cần chuyển đổi | ❌ |
| Mọi loại nước đi (M, r, x, y, z) | ✅ sinh từ hình học | ❌ chỉ 18 nước mặt (tâm cố định) | ❌ |
| Biểu diễn được trạng thái **không** giải được | ❌ có (cần kiểm tra) | ✅ lộ rõ 3 định luật | — |
| Phép nhân, nghịch đảo, cấu trúc nhóm | khó thấy | ✅ tự nhiên | — |
| Nền cho tìm kiếm (bảng nước đi, pattern DB) | ❌ | ✅ nguồn của toạ độ | ✅ |
| Tốc độ một nước đi (Python, đo thật) | ~2,3 µs | ~6,6 µs | **~0,12 µs** |

Bài học từ số đo: trong Python, nhân cubie còn *chậm hơn* hoán vị chuỗi 54 ký tự (dựng 4
tuple). Lợi thế thật của cubie không phải tốc độ từng phép, mà là **cấu trúc**: nó cho ta
định luật chẵn lẻ/xoay/lật, phép nhân nhóm, và từ đó sinh ra *toạ độ* — nhanh hơn ~20 lần
và có thể dựng pattern database.

**Quy tắc cho ứng dụng web:**

* Trình duyệt chỉ cần **facelet** (hiển thị, hoạt ảnh, nhập liệu) — chính là `cube_model.js`.
* Mọi tính toán (kiểm tra hợp lệ, giải, gợi ý) dùng **cubie/toạ độ** ở Python.
* Giao tiếp giữa hai bên bằng **chuỗi facelet 54 ký tự** — định dạng đơn giản, ai cũng đọc được.

## 2. Kiến trúc đề xuất: "Python là bộ não, trình duyệt là mắt và tay"

```
Trình duyệt (ES modules, không build, không thư viện)
  cube_model.js   mô hình facelet (đã có, đã test với Node)
  renderer3d.js   vẽ 3D bằng CSS (tách từ viewer.html)
  net_editor.js   tô màu lưới để nhập khối thật
  api.js          gọi JSON API
  app.js          các tab: Chơi · Nhập khối · Giải & học · Công thức · Phòng thí nghiệm
        │  JSON (facelets 54 ký tự)
        ▼
Python (thư viện chuẩn: http.server)
  rubik/api.py     hàm thuần: dict vào → dict ra (test không cần HTTP)
  rubik/server.py  lớp mỏng: định tuyến URL → api.py   (`rubik serve`)
        │
        ▼
  thư viện hiện có: cube, cubie, twophase, cfop, tutor
```

Vì sao không viết lại bộ giải bằng JavaScript? Vì sẽ thành **hai nguồn sự thật**. Phương
án khác (giai đoạn 8): chạy chính gói Python trong trình duyệt bằng **Pyodide** để có bản
tĩnh, không cần server, chia sẻ được như một trang web.

### API (bản nháp)

| Phương thức | Đường dẫn | Vào | Ra |
|---|---|---|---|
| GET | `/api/scramble?mode=moves\|state` | — | `{moves, facelets}` |
| POST | `/api/state` | `{scramble}` hoặc `{facelets}` | `{facelets, valid, error, stage}` |
| POST | `/api/solve` | `{facelets, method, cross, ll}` | `{steps:[{stage,title,moves,explanation,case_view}], total}` |
| POST | `/api/hint` | `{facelets, cross}` | `{stage, next_step, shortest, optimal, best_first_moves}` |
| GET | `/api/algorithms` | — | các ca OLL/PLL + facelets của hình mẫu |
| POST | `/api/search-lab` | `{scramble, engine}` | số nút theo độ sâu, h(s) dọc lời giải |

## 3. Các giai đoạn

| # | Giai đoạn | Kết quả người dùng thấy | Test |
|---|---|---|---|
| 0 | **Tách renderer**: `renderer3d.js` thành ES module dùng chung cho trang xuất tĩnh và app | không đổi gì (refactor) | test hiện có vẫn xanh; `node --test` cho phép biến đổi ma trận |
| 1 | **Lớp API** `rubik/api.py` + `rubik serve` (ThreadingHTTPServer, chỉ 127.0.0.1) | `rubik serve` mở được trang trống | pytest cho từng hàm API; test tích hợp qua socket thật |
| 2 | **Khối tương tác**: nút + phím tắt (R, U, …, Shift = ngược), hoàn tác/làm lại, lịch sử nước, nút xáo trộn | tự xoay khối trên web | `node --test`: lịch sử, hoàn tác |
| 3 | **Nhập khối thật**: tô màu lưới; báo lỗi theo *định luật bị vi phạm* (góc bị xoay, cạnh bị lật, hai mảnh đổi chỗ) | nhập khối đang cầm trên tay | pytest: thông báo lỗi cho từng loại vi phạm |
| 4 | **Giải & học**: bảng bước CFOP (đã có) + so sánh CFOP / hai pha / tối ưu (số nước, thời gian) | xem lời giải 3D, so sánh phương pháp | pytest API solve |
| 5 | **Gợi ý trực tiếp**: nút "Gợi ý" trên khối đang xoay; tô sáng nước tối ưu tiếp theo; theo dõi tiến độ giai đoạn CFOP | học bằng cách tự làm | pytest API hint |
| 6 | **Thư viện công thức & luyện tập**: thẻ OLL/PLL kèm hình nhìn từ trên (SVG); chế độ luyện: ra đề ngẫu nhiên, bấm giờ, kiểm tra | học thuộc 4LLL/PLL | pytest: mọi ca có hình mẫu hợp lệ |
| 7 | **Phòng thí nghiệm tìm kiếm**: biểu đồ số trạng thái theo độ sâu; BFS vs IDDFS vs IDA* (số nút); h(s) so với khoảng cách thật dọc lời giải; tách pha 1/pha 2 | hiểu *vì sao* máy giải nhanh | pytest API search-lab |
| 8 | *(tuỳ chọn)* **Bản tĩnh Pyodide**: bảng tra dựng sẵn (~8 MB) tải như file tĩnh | chia sẻ bằng một đường link | kiểm tra thủ công theo checklist |

Thứ tự ưu tiên: 0 → 1 → 2 → 3 → 5 → 4 → 6 → 7 → 8 (khối tương tác + nhập khối + gợi ý là
giá trị cốt lõi cho người chơi; phòng thí nghiệm phục vụ người học thuật toán).

## 4. Nguyên tắc & rủi ro

* **Không thêm phụ thuộc**: `http.server`, `json`, ES modules thuần, CSS 3D (đã chứng minh chạy).
* **Hàm thuần trước, HTTP sau**: logic nằm ở `api.py` để test không cần mạng; server chỉ định tuyến.
* **Một nguồn sự thật**: hình học + định nghĩa nước đi vẫn gửi từ Python sang JS.
* **Tác vụ chậm**: lần đầu dựng bảng ~40 s → làm nóng khi khởi động server và hiện tiến độ;
  giới hạn `timeout` cho hai pha và `max_depth` cho tối ưu.
* **An toàn**: chỉ lắng nghe 127.0.0.1; kiểm tra kích thước & cú pháp đầu vào; mọi chuỗi từ
  API được hiển thị bằng `textContent`, không chèn HTML.
* **Kiểm thử giao diện**: không có trình duyệt tự động trong môi trường → tách logic JS khỏi
  DOM để test bằng Node; phần DOM kiểm tra thủ công theo checklist trong PR.

## 5. Cập nhật: bộ não cũng chạy trong trình duyệt (GitHub Pages)

Kiến trúc ở mục 2 cần một máy chủ Python. Để đưa ứng dụng lên **GitHub Pages** (chỉ phục
vụ tệp tĩnh), bộ giải được port sang JavaScript (`src/rubik/web/engine/`), mỗi tệp ứng
với một module Python:

| JavaScript | Python | Vai trò |
|---|---|---|
| `cube.js`, `notation.js` | `geometry`, `cube`, `notation` | facelet, ký hiệu |
| `cubie.js`, `coords.js`, `tables.js` | `cubie`, `coords`, `tables` | cubie, toạ độ, bảng tra |
| `search.js`, `twophase.js` | `search`, `twophase` | IDA*, hai pha, tối ưu |
| `cfop.js`, `tutor.js` | `cfop/*`, `tutor` | CFOP, gợi ý |
| `api.js`, `worker.js` | `api`, `server` | cùng JSON vào/ra; Web Worker thay máy chủ |

Ba nguyên tắc giữ hai bản không lệch nhau:

1. **Dữ kiện chỉ có một nguồn.** Hình học, nước xoay, bộ công thức, thông báo lỗi được
   `rubik.site` xuất từ Python vào `data.js` lúc build — JS không chép lại.
2. **Thuật toán port nguyên văn**, cùng thứ tự duyệt nước, nên cùng đầu vào cho cùng đầu
   ra. Nhờ vậy test có thể so *bằng nhau tuyệt đối*, không chỉ "lời giải hợp lệ".
3. **Test so khớp** (`tests/test_js_engine.py`) chạy bản JS bằng Node bên cạnh bản Python:
   nước xoay, parser, đọc cubie, toạ độ, histogram của từng bảng pruning, lời giải tối ưu,
   bài giảng CFOP từng chữ, gợi ý, thông báo lỗi.

Khác biệt có chủ ý duy nhất là *ngân sách thời gian*: JS nhanh hơn ~30 lần, nên trong
cùng ngân sách nó chứng minh được nhiều hơn (`tutor.js` 1,5 giây, `tutor.py` 3 giây; đồng
hồ chỉ chạy sau khi bảng tra đã dựng xong). Bảng tra dựng trong bộ nhớ khoảng 2 giây mỗi lần
mở trang, trong Web Worker để giao diện không bị đứng.

**Phiên bản theo nội dung.** GitHub Pages cho trình duyệt giữ *từng tệp* trong cache 10
phút, nên ngay sau một lần deploy trình duyệt có thể chạy `app.js` mới với `renderer3d.js` cũ.
Lỗi này đã xảy ra thật: tiếng xoay im hẳn, vì bộ vẽ cũ chưa có `onTurn`. `rubik.site` vì thế
gắn `?v=<hash nội dung>` vào mọi liên kết giữa các tệp: thẻ script/css, URL của worker, và
mọi lệnh `import` trong engine. Nội dung đổi thì URL đổi, nên một lần deploy được nhận
trọn bộ hoặc không nhận gì. Test chạy engine trong Node cũng phải import đúng URL có `?v=`;
nếu không, Node nạp *hai bản* của cùng một module (một có, một không có phiên bản), mỗi bản
có trạng thái riêng.

**Nhãn "Giai đoạn".** Nhãn chẩn đoán khối *từ đầu* (`cfop_stage`). Cách đó chỉ có nghĩa
*giữa hai công thức*: ở giữa `F R U R' U' F'`, một cạnh của cross đang bị nhấc lên, nên khối
"đang ở giai đoạn Cross" cho tới nước F' cuối. Vì vậy:

- khi phát lời giải, nhãn là giai đoạn chẩn đoán ở **đầu bước đang phát** (`stepAtCursor`,
  tính sẵn cho mọi bước), và cập nhật ngay sau mỗi nước;
- khi chạy một chuỗi nước (thư viện công thức, "Làm bước này"), chỉ chẩn đoán khi không còn
  nước nào đang chờ;
- câu trả lời về muộn hơn một yêu cầu mới thì bị bỏ (số thứ tự `stageSeq`).

## 6. Giao diện khối (skin)

Khối thật được phân biệt bởi ba thứ, và skin cũng tách đúng ba thứ đó:

| Thành phần | Ở khối thật | Trong code |
|---|---|---|
| Thân & kiểu mảnh | thân đen/trắng dán sticker, hoặc *stickerless* (nhựa màu, chỉ còn khe hở mỏng) | `--body`, `sticker` (cạnh ô màu trên mặt mảnh 59px → `--inset`), `--sticker-radius` |
| Bảng màu | mỗi hãng chỉnh sáu màu (xanh lá tươi hơn, vàng dịu hơn, pastel…) | `SKINS[i].colors` |
| Bề mặt | **UV**: phủ bóng, bắt ánh sáng · **Matte**: nhám, không phản chiếu, màu dịu hơn | lớp CSS `finish-uv` / `finish-matte` + `finishColor()` giảm độ bão hoà |

Logic nằm trong `app_logic.js` (không đụng DOM, test bằng Node): skin đầu tiên phải trùng
bảng màu Python; sáu màu của mọi skin phải cách nhau đủ xa trong không gian RGB (đỏ/cam là
cặp sát nhất), để người học nhận ra mảnh ngay; Matte giữ nguyên sắc độ, chỉ giảm độ bão hoà;
lựa chọn lưu trong `localStorage` hỏng hay lạ thì quay về mặc định.

Skin *theo hãng* (Rubik's, GAN, MoYu, QiYi) chỉ là cách phối ba thành phần trên cho giống
dáng vẻ quen thuộc của hãng. Hãng không công bố mã màu, nên đây là màu phỏng theo: tên luôn
là "Kiểu <hãng>", mô tả ghi "màu gần đúng", không vẽ logo (test kiểm tra cả hai điều này).
Mỗi skin hãng mang theo bề mặt hãng đó hay dùng (`chooseSkin()`), skin phong cách thì giữ
bề mặt người dùng đang chọn.

Hai lựa chọn nữa độc lập với skin, vì khối thật cũng tách như vậy:

- **Viền** (`BORDERS`): "có viền" giữ dáng skin; "tràn viền" cho ô phủ kín mặt mảnh
  (`--inset: 0`) và mảnh phủ kín ô lưới 60px. Chỉ còn một đường bóng mờ giữa các ô.

**Hình học của một mảnh: hộp kín, không lấn sang hàng xóm.** Mỗi mảnh vẽ bằng sáu mặt
phẳng cách tâm `depth`, các mảnh cách nhau 60px. Bản đầu dùng mặt cố định cách tâm 29px
nhưng rộng tuỳ skin (56–60,5px), và cả hai hướng đều hỏng:
mặt *hẹp* hơn 2·depth thì hộp hở ở mọi cạnh (thêm góc bo 7–9px thủng lỗ), nên nhìn xuyên
ra nền phía sau; mặt *rộng* hơn thì đâm xuyên mặt bên cạnh, và trình duyệt sắp thứ tự
trước-sau của các mặt phẳng cắt nhau không ổn định, nên **nháy** khi một lớp đang xoay. Giờ
`face = 2·depth` (59px, tràn viền 60px), `face ≤ 60`, góc hộp bo 2px; dáng của skin
(khung đen, độ bo) nằm *bên trong* mặt, ở sticker. Test kiểm tra đủ mọi skin × viền.

**Khe giữa các mảnh tối, trừ mặt cắt đang mở.** Ở kiểu tràn viền, người dùng thấy những
chấm xám ở chỗ bốn ô gặp nhau (chọn ruột trắng/trắng ngà). Đo ảnh chụp thì đúng là có một
điểm ảnh sáng ở mỗi giao điểm. Nguyên nhân có hai:

1. Ô bo góc 2px, nên bốn góc bo để hở một lỗ nhỏ.
2. Khử răng cưa (anti-aliasing): mỗi ô chỉ phủ *một phần* điểm ảnh nằm trên đường nối, phần
   còn lại lấy màu của thứ nằm phía sau, tức thành khe giữa các mảnh, vốn mang màu ruột.

Đo từng loại mặt thì ~90% chỗ lộ đến từ các thành khe vuông góc với bề mặt. Cách sửa:

- ô tràn viền vuông hẳn;
- mọi mặt trong (`.face.inner`) là màu ruột *phủ bóng 60%*, như khe nằm trong bóng.
  Bản đầu tô hẳn màu đen, nhưng ở nơi một mặt bị nhìn gần như song song với tia nhìn, thành
  khe cũng lộ qua và màu đen trông như một lỗ thủng. Màu ruột phủ bóng thì trông như nhựa
  trong khe. Mức 55% đã đủ xoá chấm sáng với mọi màu ruột;
- lõi (mảnh ở tâm) cũng được vẽ. Nước xoay giữa và xoay rộng (M, E, S, r, Rw) xoay cả lõi,
  nên khi lõi không được vẽ, mặt cắt có một lỗ đúng bằng một ô;
- `isCutFace(pos, normal, axis, layers)` chọn ra đúng các mặt trên mặt phẳng mà nước xoay đang
  mở (R: giữa lớp x=1 và x=0, tức 9 + 8 mặt vì lõi không được vẽ). Chỉ các mặt đó mang màu ruột
  (`.cut`), và chỉ trong lúc xoay.

Số chấm sáng đo được giảm từ 122 xuống 0, với mọi màu ruột.

**Ánh sáng theo góc của mặt, không vẽ sẵn lên sticker.** Bản đầu vẽ độ bóng UV bằng một
gradient chéo *dán trên mỗi sticker*, cộng viền sáng 2px. Có hai lỗi: đường mảnh tương phản
cao bị răng cưa nên lấp lánh khi mặt nghiêng; và vệt bóng xoay theo sticker, nên sau vài nước
mỗi sticker bóng một hướng, còn lúc xoay thì các vệt bóng nhảy loạn. Ở khối thật, độ bóng
đến từ *ánh sáng*: mọi sticker trên cùng một mặt phẳng sáng như nhau. Giờ `renderer3d.js`
tính cho từng mặt pháp tuyến trong hệ toạ độ người xem (`viewNormal`), rồi
`faceLight` cho hai số mà CSS biến thành lớp phủ:

- `--light` (Lambert): `0,75 + 0,25·max(0, n·L)`; mức nền 0,75 để vàng không ngả màu ô liu;
- `--gloss` (chỉ UV): `0,6·h⁶ + 0,4·h⁶⁰`, với `h = n·GLOSS_DIR`, gồm một lớp bóng rộng và một
  điểm loé hẹp. Hướng bóng được chọn để ở góc nhìn mặc định mặt trên bóng, còn mặt trước và
  mặt phải thì không.

Lớp đang xoay vì thế sáng lên hoặc mờ đi *cùng lúc* và *mượt*. Test kiểm tra pháp tuyến theo
camera, các mức sáng, và cấm viền sáng mảnh trong CSS.

**Hạt nhám của Matte là ảnh bitmap**, không phải bộ lọc SVG `feTurbulence`. Ảnh SVG trong
phần tử biến đổi 3D bị raster lại theo từng tỉ lệ và có thể trống một khung. Hạt là ảnh nhiễu
24×24 tạo một lần bằng canvas, phóng 2 lần cho mềm, vì nhiễu từng điểm ảnh sẽ lấp lánh
(moiré) khi mặt nghiêng.
- **Bên trong** (`INNERS`): nhựa ruột chính là thân khối — viền quanh sticker, khe của khối
  stickerless, mặt trong lộ ra khi đang xoay — nên lựa chọn này chỉ thay `--body`.

## 7. Cảm giác nam châm và finger trick

Khối speedcube có một cặp nam châm ở mỗi rãnh 90°. Một nước xoay vì thế có ba pha, và
`magnetEase(p, s)` trong `renderer3d.js` vẽ đúng ba pha đó cho mỗi phần tư vòng:

1. **Giữ** (`p < c`, với `c = 0,45 + 0,15·s`): nam châm níu lớp lại, góc tăng chậm
   (`0,5·(p/c)^(2+2s)`).
2. **Hút**: qua điểm bắt, nam châm kế tiếp kéo lớp vào nhanh hơn tay đẩy, nên vượt rãnh.
3. **Lắng**: một lò xo tắt dần `1 − 0,5·(1−u)·e^(−ku)·cos(2,5πu)` đưa về đúng rãnh. Thừa số
   `(1−u)` bảo đảm kết thúc *chính xác* ở 90°, và `cos(2,5π) = 0` nên vận tốc cuối bằng 0.

Đo trên trình duyệt (tốc độ chậm nhất): không nam châm thì lớp lên thẳng 90°; "Vừa" vượt
tới ~94°, "Mạnh" ~97°, rồi đều dừng đúng 90°. R2 đi qua rãnh giữa nên kêu hai tiếng.
`s = 0` trả về đúng đường cong cũ (test so từng điểm), nên trang bài giảng xuất ra từ Python
không đổi.

Tiếng xoay "xoạch" được *tổng hợp* (Web Audio), không cần tệp âm thanh. Một nước xoay thật
là nhựa miết lên nhựa, nên:

- **độ to = tốc độ góc của lớp** (`turnSpeedEnvelope`): nhỏ khi nam châm còn giữ, to nhất
  lúc hút vào rãnh, im khi đã nằm yên. Đường bao được lấy mũ 1,8 nên đoạn trượt "xoạ-" lùi
  lại phía sau, cú hút "-ch" nổi lên: tiếng gọn;
- **kết cấu = nhiễu cắt thành "hạt" 0,5–2 ms** với cường độ ngẫu nhiên: tiếng lạo xạo giòn
  của mép các mảnh trượt qua nhau, không phải tiếng xì đều;
- **màu = lọc dải quanh 2–3 kHz cộng high-shelf +3 dB từ 3,5 kHz**: tiếng nhựa sáng, khô,
  nhưng vẫn nằm trong dải mà loa nào, tai nghe nào cũng phát được;
- **lúc nam châm bắt**: thêm một tiếng "-ch" 14 ms, và rung trên điện thoại;
- **một bộ cắt mềm** (WaveShaper: tuyến tính tới 0,7 rồi uốn êm về 1) trước loa: tiếng chồng
  nhau không bị vỡ, mà không có độ trễ hay thời gian "attack" như bộ nén.

**Bài học: tiếng ngắn có thể bị thiết bị nuốt mất.** Tai nghe/loa Bluetooth, loa HDMI và card
âm thanh tiết kiệm điện tự ngủ khi chỉ nhận toàn mẫu 0, và cần 0,1–0,3 giây để thức dậy. Một
tiếng "xoạch" 150 ms phát vào lúc đó bị nuốt trọn. Biểu tượng loa trên tab vẫn sáng, video
(phát liên tục) vẫn nghe được, nhưng tiếng xoay thì không. Cách chữa là giữ thiết bị luôn
thức: khi bật tiếng và trang đang hiển thị, phát liên tục một nhiễu cực nhỏ
`KEEP_ALIVE_LEVEL = 1e-4` (−80 dBFS). Mức này khoảng 3 bậc của âm 16-bit nên không phải
"im lặng", nhưng thấp hơn ngưỡng Chrome coi là có tiếng (−72,25 dBFS) và thấp hơn xa ngưỡng
nghe. Test kiểm tra cả hai cận. Dù vậy Chrome vẫn hiện biểu tượng loa khi nhiễu này chạy, nên nó
chỉ chạy *quanh lúc xoay*: bật từ lúc ngón tay chạm xuống hoặc phím bấm (sớm hơn tiếng xoay
khoảng 0,1 giây, đủ để thiết bị thức), và tắt `KEEP_ALIVE_MS = 4000` sau tiếng cuối cùng.
Tắt nhiễu thôi chưa đủ: chừng nào AudioContext còn chạy, trình duyệt vẫn mở một luồng âm
thanh và có thể vẫn hiện biểu tượng loa. Vì vậy khi nghỉ, cả AudioContext được `suspend()`,
và lần chạm tiếp theo sẽ `resume()` nó, đúng lúc cần đánh thức thiết bị.

Mọi con số chỉnh tiếng nằm chung trong hằng `SOUND` (`app.js`). Để chỉnh có số liệu thay vì
chỉ nghe bằng tai, có thể render tiếng *sau bộ lọc* bằng `OfflineAudioContext`. So với bản
đầu (nam châm Vừa, một nước R): đỉnh 0,39 → 0,93, tần số đặc trưng ~4,8 → ~5,6 kHz, phần to
120 → 40 ms, cả tiếng 355 → 175 ms.

Nam châm càng mạnh thì cú hút càng nhanh, nên tiếng càng ngắn và gắt; R2 qua rãnh giữa nên
kêu "xoạch xoạch". Test kiểm tra đường bao: đỉnh nằm ngay sau điểm bắt, vùng to ngắn hơn
một nửa so với khi không có nam châm, và nửa vòng có hai đỉnh, nghỉ ở rãnh giữa.

Finger trick: `turnDuration(speed, quarters, queued)` rút ngắn nước đang xoay khi còn
`queued` nước chờ phía sau, `1/(1 + 0,45·queued)`, nhưng không dưới 35%, để vẫn nhìn rõ từng
nước. Renderer chỉ biết
`setColors()`; hình ca OLL/PLL gắn `data-f` cho từng ô nên đổi skin là tô lại tại chỗ.
