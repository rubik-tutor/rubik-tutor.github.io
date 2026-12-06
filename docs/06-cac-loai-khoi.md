# Bài 6 — Một mô hình cho mọi loại khối

Ứng dụng web có 8 tab: **2x2x2, 3x3x3, 4x4x4, Pyraminx, Mirror, Megaminx, Skewb, Square-1**.
3x3x3 giữ mô hình riêng (54 ô, nối với bộ giải Python/JS). Bảy loại còn lại chạy trên **một**
mô hình chung, trong hai file không phụ thuộc DOM:

* `src/rubik/web/twisty.js` — hình học và trạng thái;
* `src/rubik/web/puzzles.js` — từng loại khối, viết dưới dạng *dữ liệu* cho `twisty.js`.

## 1. Khối xoay = đa diện lồi bị cắt bởi các mặt phẳng

Mọi khối trong danh sách đều được dựng theo cùng ba bước:

1. **Lấy một vật thể lồi** có các mặt tô màu: lập phương, tứ diện (Pyraminx), khối 12 mặt
   (Megaminx). Vật thể được tạo bằng cách cắt một hộp lớn bằng từng mặt phẳng
   `p · n ≤ d` (hàm `solidFromFaces`).
2. **Cắt nó bằng các mặt phẳng.** Mỗi ô giữa các mặt cắt là một *viên* (piece). Phần mặt
   ngoài nằm trên viên là *sticker*; mặt mới sinh ra do cắt là *nhựa bên trong* (không màu).
   Hàm `split` cắt một đa diện lồi thành hai (thuật toán Sutherland–Hodgman cho từng mặt,
   rồi thêm "nắp" trên mặt phẳng cắt).
3. **Một nước xoay** = quay mọi viên nằm ở một phía của mặt cắt quanh pháp tuyến của nó.
   Viên nào quay được quyết định bởi **một điểm** của viên — *tâm* `c` — và một khoảng:
   `min < c · trục < max`.

| Khối | Vật thể | Mặt cắt | Một bước xoay |
|---|---|---|---|
| NxNxN | lập phương | `x, y, z = -H + k·w` | 90° |
| Pyraminx | tứ diện | 2 mặt cắt / đỉnh, chia ba khoảng cách | 120° |
| Skewb | lập phương | 4 mặt qua tâm, vuông góc đường chéo | 120° |
| Megaminx | 12 mặt | 1 mặt cắt song song mỗi mặt | 72° |
| Square-1 | lập phương | 2 lớp ngang + 4 mặt đứng (chỉ lớp trên/dưới) + lát cắt giữa | 30°, `/` = 180° |
| Mirror | hộp lệch tâm | như 3x3, nhưng lớp dày mỏng khác nhau | 90° |

**Trạng thái** chỉ là một ma trận quay cho mỗi viên. Đây chính là mô hình *cubie* của 3x3
(`rubik/cubie.py`) được tổng quát hoá: không có bảng hoán vị nào phải gõ tay, nên không có gì
để gõ nhầm.

## 2. Bằng chứng: 3x3 dựng kiểu chung phải khớp Python

`tests/test_puzzles.py` dựng 3x3 bằng `Puzzles.cube(3)`, đọc lại 54 ô theo đúng cách đánh số
của `rubik.geometry`, và so với `rubik.cube.Cube` sau cùng một chuỗi nước (kể cả `M E S x y z`
và xoay rộng). Hai cách cài đặt độc lập phải khớp từng ô. Các khối khác được kiểm tra bằng
"giải phẫu" (đếm viên theo số sticker: Megaminx có 12 tâm, 30 cạnh, 20 góc...) và bằng sự
thật về nhóm: lặp một nước đủ `order` lần thì về trạng thái ban đầu.

## 3. Hai khối "khó chịu" — và vì sao mô hình vẫn đúng

**Mirror cube.** Cơ chế là 3x3, nhưng các viên là những hộp có kích thước khác nhau, cắt lệch
tâm, cùng một màu. Vì vậy *tâm* của mỗi viên (để chọn lớp quay) là **vị trí của nó trong cơ chế**
`(-1|0|1)³`, không phải điểm giữa hộp. Nhờ tách hai khái niệm này, Mirror dùng lại y nguyên
bộ nước xoay của 3x3, và hình dạng tự "méo" đi khi xáo — đúng như khối thật.

**Square-1.** Lát cắt `/` chỉ xoay được khi không viên nào nằm vắt ngang mặt phẳng cắt.
`canApply` kiểm tra điều đó trên **các đỉnh thật** của từng viên: có đỉnh ở cả hai phía là bị
chặn. Từ hình vuông, xoay U 30° rồi `/` vẫn được (một cạnh rộng đúng 30°), còn 60° thì một góc
nằm vắt qua và bị chặn.

## 4. "Đã giải" nghĩa là gì?

`isSolved` không so với một trạng thái cố định (2x2 và 4x4 không có tâm cố định, cầm hướng nào
cũng được). Thay vào đó: nhóm các sticker theo hướng chúng nhìn ra; khối đã giải khi số nhóm
bằng số mặt, và mỗi nhóm **một màu** và **phẳng** (cùng khoảng cách tới tâm). Điều kiện "phẳng"
là thứ giải được Mirror cube (mọi sticker cùng màu); điều kiện "số nhóm" bắt được Square-1 còn
méo hình.

## 5. Vẽ bằng CSS 3D

`twisty_renderer.js` kế thừa `CubeRenderer` (camera, ánh sáng theo góc, nam châm, âm thanh,
skin) và chỉ thay phần hình học: mỗi mặt đa giác là một `div` đặt vào mặt phẳng của nó bằng
`matrix3d` (cơ sở `e1, e2` sao cho `e1 × e2 = -n`, vì CSS lật trục y), rồi cắt hình bằng
`clip-path`.

Một bài học thực tế: trình duyệt sắp xếp chiều sâu theo **hình chữ nhật** của div, không theo
đa giác đã cắt. Một mặt nhựa bên trong hình tam giác dài sẽ "đâm xuyên" qua sticker phía trước.
Cách sửa đi từ bản chất vật lý: lúc đứng yên, nhựa bên trong chỉ cần vẽ ở chỗ thật sự lộ ra
(`exposedInner`, chỉ xảy ra với khối đổi hình), và khi đang xoay thì chỉ cần vẽ các mặt nằm
trên mặt cắt vừa mở.

## 6. Còn thiếu gì

Các khối mới có xáo trộn, hoàn tác và "tua ngược" (nghịch đảo chuỗi nước:
`(ABC)⁻¹ = C⁻¹B⁻¹A⁻¹`), **chưa có bộ giải**. Bước tự nhiên tiếp theo là 2x2x2 và Skewb: không
gian trạng thái nhỏ (3.674.160 và 3.149.280), đủ để BFS toàn bộ ngay trong trình duyệt và
cho lời giải tối ưu — áp dụng nguyên vẹn bài 2.
