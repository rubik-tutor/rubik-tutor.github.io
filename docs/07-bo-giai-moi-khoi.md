# Bài 7 — Bộ giải cho mọi khối

Bài 6 dựng mọi khối bằng **hình học**: mỗi viên một ma trận quay. Cách đó rất hợp để vẽ, nhưng
rất tệ để *tìm kiếm*: tìm kiếm cần duyệt hàng triệu trạng thái, mỗi trạng thái lại là cả một
danh sách ma trận 3x3. Bài này kể cách `src/rubik/web/twisty_solver.js` biến mô hình hình học
thành mô hình mà các thuật toán của bài 2 dùng được, **tự động**, rồi giải từng loại khối.

Bộ giải chạy trong một Web Worker (`twisty_worker.js`), nên trang không bị đứng khi nó dựng
bảng hay tìm kiếm.

## 1. Từ hình học sang mô hình viên (piece model)

Ba khái niệm, đúng như mô hình *cubie* của 3x3 (bài 1):

* **Ô (slot):** nơi một viên có thể nằm, tức vị trí "nhà" của một viên nào đó.
* **Trạng thái:** với mỗi ô, *viên nào* đang ở đó và nó *xoay thế nào*. Hướng (orientation) là
  số thứ tự của sticker đầu tiên của viên trong danh sách sticker của ô. Danh sách đó được xếp
  ngược chiều kim đồng hồ quanh tâm viên, nên một phép quay chỉ dịch vòng danh sách này.
* **Nước đi:** quan sát **một lần** trên khối đã giải: viên ở ô `j` đi tới ô `dest[j]`, xoay
  thêm `twist[j]`. Nước đi tác động lên *ô* chứ không lên *viên*, nên bảng này đúng ở mọi
  trạng thái.

Không có bảng hoán vị nào gõ tay. Cùng một đoạn mã đọc ra 2x2, Pyraminx hay Megaminx. Test
`test_piece_model_moves_like_the_geometric_model` kiểm tra điều quan trọng nhất: với một
chuỗi nước ngẫu nhiên, mô hình viên và mô hình hình học luôn cho cùng một trạng thái.

**Quỹ đạo (orbit)** cũng được tìm tự động, bằng cách gộp các chu trình của mọi nước đi. Một ví
dụ bất ngờ: trên Skewb, khi giữ yên góc Trên-Trước-Phải, ba góc còn lại cùng "tứ diện" với
nó vẫn đổi chỗ được cho nhau (nước B quay quanh một góc của tứ diện kia). Kết quả là quỹ đạo
có kích thước 1, 3, 4 và 6. Đoán bằng tay rất dễ sai; để máy đếm thì không.

## 2. Khối không có tâm cố định: giải "quanh" một viên mốc

2x2 không có tâm: cầm hướng nào cũng là khối đã giải. Bộ giải chọn một **viên mốc** (góc
Dưới-Trái-Sau). Nó đọc trạng thái trong hệ quy chiếu mà viên mốc nằm đúng nhà, tức nhân mọi
ma trận với `Q = R_mốc⁻¹`, rồi chỉ dùng các nước không chạm vào viên mốc (U, R, F). Lời giải
tìm được sau đó được **dịch ngược** về đúng cách bạn đang cầm khối: nước có trục `a` trong hệ
mốc là nước có trục `R_mốc · a` trên tay bạn. Vì vậy nếu bạn đã xoay cả khối (x, y), lời giải
có thể là `L D B...` thay vì `R U F...`, và nó không bao giờ đụng tới viên mốc.

## 3. Tọa độ, bảng nước đi, pattern database

Như bài 2:

* `perm(quỹ đạo)`: hạng (rank) của hoán vị các viên trong quỹ đạo, có `n!` giá trị.
* `ori(quỹ đạo)`: hướng của từng ô, viết thành `n` chữ số cơ số `k`, có `kⁿ` giá trị. Hướng
  đọc theo *ô*, nên cách nó thay đổi chỉ phụ thuộc vào ô. Đó là lý do bảng nước đi cho hướng
  tồn tại được (ý tưởng của Kociemba).
* **Pattern database:** khoảng cách chính xác tới trạng thái đã giải của một *phép chiếu*
  (vài tọa độ gộp lại), được điền bằng BFS từ trạng thái đã giải. Bảng không bao giờ đánh giá
  quá khoảng cách thật, nên là heuristic chấp nhận được cho IDA*. Khi các tọa độ phủ cả khối,
  bảng chính **là** khoảng cách thật.
* **IDA\*** cắt các nhánh thừa: hai nước liền nhau quanh cùng một trục thì giao hoán được
  (R L = L R) hoặc gộp được (R R = R2). Vì vậy sau một nước, bộ giải bỏ qua cùng lớp đó, và
  chỉ cho các lớp khác cùng trục đi theo một thứ tự cố định.

## 4. 2x2x2 — lời giải ngắn nhất

Giữ yên một góc, 7 góc còn lại tạo một quỹ đạo: `7! · 3⁷` ô bảng, trong đó 3.674.160 ô với
tới được. Bộ giải duyệt BFS **toàn bộ** không gian này một lần (khoảng 1 giây), nên mọi trạng
thái đều biết khoảng cách chính xác. IDA* với heuristic chính xác không bao giờ phải quay lui:
cứ đi tới trạng thái gần đích hơn một nước.

Test kiểm tra bảng với số liệu đã được công bố về số trạng thái ở mỗi khoảng cách:

| Khoảng cách | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Số trạng thái | 1 | 9 | 54 | 321 | 1.847 | 9.992 | 50.136 | 227.536 | 870.072 | 1.887.748 | 623.800 | 2.644 |

Dòng cuối chính là **"con số của Chúa" (God's number) của 2x2 là 11**: chỉ có 2.644 trạng thái
cần đủ 11 nước.

## 5. Bộ giải nhiều giai đoạn

Một bộ giải là một **danh sách giai đoạn**. Mỗi giai đoạn có bộ nước riêng và các pattern
database riêng. Đích của nó là "mọi bảng của giai đoạn bằng 0", và giai đoạn sau không được
phá thành quả của giai đoạn trước. Ở 2x2 và Skewb chỉ có một giai đoạn; ở Pyraminx có hai.

## 6. Pyraminx — lớp lớn trước, chóp sau

Chóp (tip) xoay riêng và không đụng tới viên nào khác. Vì vậy bộ giải tách làm hai:

1. **Lớp lớn** (U L R B): 6 cạnh (đổi chỗ, lật) và 4 tâm ba màu (xoay), tạo bảng
   `720 · 64 · 81` ô, trong đó 933.120 ô với tới được. BFS toàn bộ cho lời giải ngắn nhất.
2. **Chóp** (u l r b): mỗi chóp cần nhiều nhất 1 nước.

Hai giai đoạn ghép lại vẫn ngắn nhất: mỗi chóp lệch cần ít nhất một nước chóp, và nước lớp
lớn không sửa được độ lệch giữa chóp và tâm bên dưới (chúng luôn xoay cùng nhau).

Test đếm lại bằng BFS: **933.120 trạng thái, con số của Chúa là 11** (không tính chóp).

## 7. Skewb — khi một bảng không đủ chỗ

Giữ yên góc Trên-Trước-Phải (không nước nào trong R U L B chạm vào nó). Không gian trạng
thái gộp mọi tọa độ có `720 · 24 · 81 · 6 · 27 ≈ 226 triệu` ô. Như vậy là quá lớn cho một bảng
khoảng cách trong trình duyệt. Thay vào đó, bộ giải dùng **hai bảng nhỏ**:

* chỗ của 6 tâm: 720 ô;
* chỗ và hướng của 7 góc: 314.928 ô.

IDA* lấy giá trị **lớn hơn** của hai bảng làm heuristic. Cả hai đều không đánh giá quá, nên
lời giải vẫn ngắn nhất; nó chỉ phải thử nhiều nút hơn (vài mili-giây).

Để kiểm tra mà không cần bảng 226 triệu ô, test đếm bằng BFS với **một bit cho mỗi trạng
thái** (28 MB): **3.149.280 trạng thái, con số của Chúa là 11**, đúng như các tài liệu đã
công bố.

## 8. Mirror — mượn bộ giải 3x3

Mirror là cơ chế 3x3, nên không cần bộ giải mới. Bộ giải gán cho mỗi viên **"màu ảo"**: màu
của ô nhà nó trên một khối 3x3 (`P.cube(3)` dựng song song), đọc ra 54 ô theo đúng cách đánh
số của Python, rồi gửi cho bộ giải hai pha Kociemba có sẵn (bài 2, chạy trong worker của
engine). Các nước tìm được lại được dịch về cách bạn đang cầm khối.

Chỗ dễ sai là **hệ quy chiếu**. Lấy ma trận của tâm U làm mốc (như góc mốc của 2x2) là *sai*:
nước U làm tâm U tự xoay tại chỗ, nhưng bộ khung sáu tâm không hề đổi. Hệ quy chiếu đúng
được dựng từ **vị trí** của hai tâm: `Q` có các hàng `(U × F, U, F)`, nên `Q·U = (0,1,0)` và
`Q·F = (0,0,1)`. Test `"U U U"` giữ đúng điều này: sau ba nước U, khối ảo phải khớp với khối
Python mà không cần xoay cả khối.

**Tâm cũng có hướng — một lỗi thật.** Bản đầu tiên coi tâm xoay hướng nào cũng được, vì 54
ô màu ảo không thấy tâm xoay, và `isSolved()` khi đó chỉ kiểm tra "mọi mặt đều phẳng". Một người
dùng chụp màn hình: chip báo "đã giải xong" mà khối vẫn hở. Lý do là tâm Mirror là một khối hộp
**lệch khỏi trục xoay**. Bị xoay ¼ hay ½ vòng một mình, nó vẫn nằm trên mặt phẳng cũ (mặt vẫn
"phẳng") nhưng chờm sang viên bên cạnh và để lộ chỗ hở. Mirror vì vậy giống một **supercube**
(3x3 dán hình), không giống 3x3 thường. Sửa hai chỗ:

1. `isSolved()`: với khối có cờ `solvedByPose`, khối chỉ được coi là đã giải khi **mọi viên
   cùng một phép quay** (cả khối cầm theo hướng nào cũng được, ngoài ra không gì khác).
2. Thêm một bước cuối: **xoay tâm về đúng hướng**. Khi chỉ dùng nước xoay mặt ngoài, tâm không
   đổi chỗ, và độ xoay của tâm X đúng bằng tổng số ¼ vòng của mặt X (mod 4). Các công thức chỉ
   đụng tới tâm:
   - `(X A B X2 A' B')×2`: tâm X xoay nửa vòng (12 nước; A, B là một trục vuông góc với X);
   - `(T)×k`: một chuỗi ngắn T lặp lại cho tới khi mọi viên trở về (k là **bậc** của T). Độ
     xoay của các tâm khi đó là k × số lần xoay mỗi mặt trong T, ví dụ `(U R U' F)×7` xoay ¼
     vòng hai tâm R và F. Máy tìm các T này bằng cách duyệt mọi chuỗi tới 5 nước, tính bậc
     của chúng, rồi giữ lại chuỗi có tổng độ dài ≤ 28.

   Các công thức cộng dồn và giao hoán với nhau, vì mỗi công thức giữ nguyên mọi viên khác. Vì
   vậy chỉ cần một bảng: chạy Dijkstra một lần từ "không xoay" qua cả 4⁶ = 4096 trạng thái của
   6 tâm (hàng đợi theo xô, chi phí = số nước). Khi tổng độ xoay là số chẵn (luôn đúng sau khi
   giải xong phần 3x3), mọi trạng thái đều tới được. Bước này trung bình 53 nước, tối đa 82.

Test kiểm tra từng công thức trên mô hình (chỉ tâm đổi, đúng độ xoay ghi kèm) và kiểm tra
`centreFix` trên các trạng thái tâm ngẫu nhiên. Test chậm (`-m slow`) giải Mirror đã xáo (kể
cả sau `x M y'`, `E S2 R`) bằng bộ giải hai pha của Python, thêm bước xoay tâm, áp lên Mirror
và kiểm tra `isSolved()` theo nghĩa chặt.

### Hai pha có tính hướng tâm (`engine/supercube.js`)

Cách "giải 54 ô trước, xoay tâm sau" tốn kém: hai pha cho khoảng 20 nước, rồi bước xoay tâm
thêm trung bình 53 nước, tổng khoảng 73. Lý do là có rất nhiều lời giải dài ngang nhau cho 54 ô,
mỗi lời giải để tâm ở một hướng khác. Máy chọn đại một lời giải rồi mới tính tới tâm. Cách sửa
là cho Kociemba biết **độ xoay của 6 tâm** ngay từ đầu, như bộ giải supercube:

- **Pha 2** dùng U, D, R2, L2, F2, B2, nên tâm U, D xoay 0..3, còn bốn tâm bên chỉ 0 hoặc nửa
  vòng: 4·4·2⁴ = 256 trạng thái tâm, thêm vào ba toạ độ cũ (góc, cạnh U/D, cạnh lớp giữa).
- **Pha 1** vì vậy phải đạt G1 *và* đưa khối vào phần G1 mà pha 2 còn giải được:
  1. bốn tâm bên lệch chẵn (0 hoặc ½ vòng). Một tâm lệch ¼ vòng sẽ không bao giờ sửa được bằng R2;
  2. **số tâm bên lệch ½ vòng phải cùng tính chẵn lẻ với hoán vị 4 cạnh lớp giữa.** R2 vừa đổi
     chỗ FR với BR, vừa xoay tâm R nửa vòng, nên trong G1 hai tính chẵn lẻ này luôn đổi cùng
     nhau. Bản đầu thiếu điều kiện này: pha 1 dừng ở những trạng thái mà pha 2 không bao giờ
     giải được, và máy treo. Đếm bằng BFS xác nhận đây là ràng buộc duy nhất còn thiếu: trong G1,
     (góc × cạnh lớp giữa × tâm) chỉ tới được đúng ¼ số trạng thái, ứng với hai điều kiện chẵn lẻ
     (điều kiện còn lại là tổng độ xoay của U và D cùng tính chẵn lẻ với hoán vị góc).

  Muốn kiểm tra điều kiện 2, pha 1 phải theo dõi **thứ tự** 4 cạnh lớp giữa (toạ độ
  `slice_sorted`, 11880 giá trị) thay vì chỉ "nằm ở đâu", và độ xoay của 4 tâm bên (256).

**Heuristic.** Mỗi lần làm nhanh hơn đều nhờ đo trên một trường hợp chậm:

| Trường hợp (khối đã giải, chỉ tâm lệch) | Thiếu bảng nào | Thời gian |
|---|---|---|
| tâm U lệch ½ vòng | pha 2 chỉ có bảng góc × tâm U/D (16) | 18 giây |
| … | thêm góc × 256 tâm, cạnh × 256 tâm (mỗi bảng 10 triệu ô, khoảng 2 giây để dựng) | 1,5 giây |
| tâm L và B lệch ¼ vòng | pha 1 chỉ có "mỗi tâm lẻ cần ít nhất 1 nước" | hơn 30 giây |
| … | thêm xoắn góc × tâm lẻ, lật cạnh × tâm lẻ (2187 × 16, 2048 × 16) | 1 giây |

Thêm nữa, pha 2 không bao giờ tìm sâu quá **14 nước**: nếu một đường pha 1 cần pha 2 dài, máy
bỏ qua và thử đường khác. Đã so 13, 14, 16, 18: 14 tốt nhất, từ 18 trở lên chậm hẳn.

**Kết quả.** Với 25 lần xáo ngẫu nhiên, lời giải trung bình **24,2 nước** (dài nhất 25), so với
khoảng 73 nước trước đây. Khi khối đã giải nhưng tâm lệch, lời giải dài 18–26 nước và tìm
xong trong vài giây. Chỉ có một trường hợp cách cũ vẫn ngắn hơn: các ô đã xong và chỉ **một**
tâm lệch ½ vòng (công thức 12 nước, máy tìm ra khoảng 19). App vì vậy so cả hai cách khi các ô đã
xong và giữ cách ngắn hơn. Chỉ cần một tâm lệch ¼ vòng, cách cũ đã cần 24–36 nước.

Chỉ phương pháp "Hai pha" dùng bộ giải này. CFOP là cách người giải, nên vẫn giữ bước "xoay tâm
về đúng hướng" ở cuối; "Ngắn nhất (IDA*)" cũng vậy, vì nó chỉ tối ưu cho 54 ô. Bộ giải này chỉ
có bản JavaScript, vì Mirror chỉ có trong ứng dụng web. `tests/test_supercube.py` kiểm tra:
lời giải đưa cả 54 ô lẫn 6 tâm về đúng chỗ; các trường hợp từng chậm nay chạy nhanh; trạng
thái tâm sai chẵn lẻ bị từ chối; và cả đường đi của app. Đường đi này gồm: đọc Mirror thành
khối 3x3 cùng độ xoay tâm trong hệ quy chiếu của tâm, giải, dịch lời giải về cách đang cầm
khối, rồi kiểm tra khối đã giải theo nghĩa chặt và không còn tâm nào phải xoay.

## 9. Square-1 — khi chính các ô cũng thay đổi

Mô hình viên ở mục 1 cần các ô đứng yên, nhưng Square-1 đổi hình nên ô của nó cũng thay đổi.
Vì vậy nó có mô hình riêng, theo Jaap Scherphuis: mỗi lớp trên/dưới gồm **12 nấc 30°**, viên
góc chiếm 2 nấc và viên cạnh chiếm 1. Thêm 1 bit cho lớp giữa (đã lật hay chưa). Nấc `s` trải
từ góc phương vị `15° + 30°·s`. Nước "/" xoay nửa gồm các nấc 9, 10, 11, 0, 1, 2. Nó chỉ hợp
lệ khi cả hai lớp đều có một viên **bắt đầu** ở nấc 3 và nấc 9, và nó đưa nấc `s` ở trên xuống
nấc `11 − s` ở dưới. Test so mô hình nấc với mô hình hình học sau từng nước của một chuỗi xáo
trộn thật.

Bộ giải chạy hai pha, đếm theo số lần "/":

1. **Về hình lập phương:** BFS trên "xoay hai lớp rồi /", dừng ở hình lập phương đầu tiên mà
   pha 2 giải được.
2. **Xếp màu trong hình lập phương:** IDA* chỉ dùng các nước giữ hình lập phương, với hai
   pattern database: thứ tự 8 góc và thứ tự 8 cạnh. Mỗi bảng có `8! · 9 · 2` ô (9 cách lệch
   của hai lớp, 2 trạng thái của lớp giữa). Bảng được điền **ngược** từ "đã giải, chỉ còn
   thiếu một lần xoay lớp": vị trí X cách đích xa hơn Y một lần "/" nếu X là một cách xoay
   lớp của `/(Y)`.

**Parity — vì sao pha 1 phải cẩn thận.** Trong hình lập phương, xoay một lớp 90° hoán vị vòng
4 góc **và** 4 cạnh, còn "/" đổi chỗ 2 + 2 viên. Như vậy tính chẵn lẻ của góc và của cạnh luôn
đổi **cùng nhau**. Một khối hình lập phương chỉ bị đổi chỗ hai cạnh nằm ngoài tầm với của pha
2. Pha 1 vì thế phải nhắm tới hình lập phương với **đúng parity**. Các trạng thái "hình +
parity" mà pha 2 giải được không suy ra bằng tay mà được **tính**: đó là những trạng thái mà
các nước của pha 2 đi tới được từ trạng thái đã giải. Kết quả là đúng 9 trạng thái, một cho
mỗi cách lệch của hai lớp.

## 10. Megaminx — từng viên một, rồi máy tự tìm công thức

Megaminx có 50 viên chuyển động (20 góc, 30 cạnh), nên không bảng nào chứa hết được. Bộ giải
làm như người: từng lớp từ mặt D lên, mỗi lần một viên, rồi lớp cuối bằng công thức. Điểm
đặc biệt là các công thức do **máy tự tìm**.

**Hệ quy chiếu.** Nước xáo kiểu WCA (`R++`, `D++`) xoay gần hết khối, kéo theo các tâm. Như
với Mirror, hệ quy chiếu dựng từ **vị trí** của tâm U và tâm F (trực chuẩn hoá Gram–Schmidt,
vì hai pháp tuyến không vuông góc nhau).

**Từng viên một.** IDA* chỉ dùng các mặt quanh ô đích (và các ô kề nó) và quanh chỗ viên
đang nằm. Heuristic là giá trị lớn nhất của các pattern database nhỏ: của chính viên đó, và
của từng **cặp** viên đã xong, để tìm kiếm phải trả chúng về chỗ cũ. Bảng được dựng khi cần
và giữ lại cho lần sau. Mỗi lần tìm có **ngân sách nút**, kèm một "thang" dự phòng:

1. tìm thẳng (tối đa 7 nước);
2. đưa viên lên lớp U trước, rồi chèn xuống;
3. dùng cả 12 mặt.

Nhờ vậy mỗi bước đều có giới hạn thời gian. Đo thực tế: viên lớp D chỉ cần vài nút, còn vài
viên của lớp thứ hai từng tốn hàng triệu nút trước khi có thang này.

**Lớp cuối: commutator.** Với hai chuỗi nước X, Y, xét `[X, Y] = X Y X⁻¹ Y⁻¹`. Nếu các ô mà X
động tới và các ô mà Y động tới **chung đúng một ô** s, thì `[X, Y]` đổi vòng đúng 3 viên ở s,
X⁻¹(s), Y(s) và không đụng gì khác. Thoạt nhìn `[R' D' R, U]` có vẻ chỉ đổi vòng góc lớp trên,
nhưng tính ra thì ô thứ ba của nó nằm ở lớp dưới. Muốn cả ba ô đều nằm trong lớp U thì Y phải
là một mặt khác, kiểu A-perm `[R' F R', B2]`. Máy làm như sau:

* thử mọi X dài ≤ 3 nước với mọi nước Y, giữ lại những `[X, Y]` chỉ đụng lớp U;
* thêm các cặp góc xoay ngược nhau `[(A B A⁻¹ B⁻¹)ᵏ, U]`;
* thêm kiểu lật cạnh kinh điển `A B U B⁻¹ U⁻¹ A⁻¹`.

Kết quả là 89 công thức, tìm trong khoảng 2 giây. Test kiểm tra chúng **thuần** (chỉ đụng
lớp U) và **đủ**: đi tới được 960 trạng thái cạnh (`5!/2 · 2⁴`) và 4.860 trạng thái góc
(`5!/2 · 3⁴`). Chỉ có hoán vị chẵn, vì mỗi nước ⅕ vòng đổi vòng 5 viên. Cuối cùng, BFS trên
các công thức giải xong cạnh, rồi giải góc bằng những công thức không đụng tới cạnh.

Kết quả thường là **200–245 nước**, tìm trong 2–5 giây. Con số này cùng cỡ với một người giải
theo phương pháp cơ bản.

## 11. 4x4x4 — tâm theo màu, rồi từng lớp, và parity

Cùng bộ máy với Megaminx (`kit(X)` trong `twisty_solver.js`: "từng viên một, rồi commutator").
Chỉ khác ở mô tả khối và ở ba điểm riêng của 4x4.

**Hệ quy chiếu.** 4x4 không có tâm cố định. Như 2x2, bộ giải lấy góc Dưới-Trái-Sau làm mốc,
và cũng nhờ góc này mà biết màu của từng mặt.

**Tâm là tập hợp, không phải viên.** Bốn tâm trắng như nhau: viên nào nằm ở mặt trắng cũng
được. Vì vậy tọa độ là **tập 4 ô đang chứa màu trắng**, có `C(24,4) = 10.626` giá trị. Pha tâm
có hai bước:

1. Tâm trắng và vàng, mỗi màu một bảng.
2. Bốn tâm bên. Bước này chỉ dùng các nước không đưa tâm nào ra khỏi mặt trên/dưới (xoay
   mặt ngoài, hai lát ngang giữa), với hai bảng **chính xác** cho từng cặp màu đối diện.
   Mỗi bảng có `C(16,4) · C(12,4) = 900.900` ô; BFS đi tới đủ cả 900.900 ô, xa nhất là 13 nước.

Sau đó khi đặt từng viên, heuristic có thêm bảng của 6 tập màu, nên một lát trong (2R) phá
tâm thì sẽ phải trả lại.

**Bảng "viên đích + hàng xóm".** Hai viên cánh (wing) của cùng một cạnh luôn cản nhau: chèn
viên sau phải dời viên trước rồi trả lại. Bảng của từng viên riêng không thấy điều đó, nên với
mỗi viên đã xong chung hai mặt với ô đích, bộ giải thêm một bảng cho **cặp** (viên đích, viên
đó).

**Parity.** Commutator luôn là hoán vị **chẵn**. Khi các cạnh lớp cuối nằm trong một hoán vị
lẻ ("OLL parity", tình huống không bao giờ có trên 3x3), chỉ một công thức lẻ mới sửa được. Hai
công thức parity quen thuộc được đưa vào như macro, nhưng **máy kiểm tra** trước khi dùng
chúng: chỉ đụng lớp U, và tâm giữ đúng màu. Lớp cuối giải theo hai bước:

1. Góc vào chỗ **và** hoán vị cạnh trở về chẵn. Khoá BFS gồm góc và tính chẵn lẻ của cạnh;
   test kiểm tra bước này đi tới được cả `4! · 3³ · 2 = 1.296` trạng thái.
2. Các cạnh, bằng 3-cycle thuần (không đụng góc): đi tới được `8!/2 = 20.160` trạng thái.

Lời giải thường dài **150–200 nước**, tìm trong khoảng 3–10 giây (trong worker). Lời giải này dài
hơn của người giải giỏi, nhưng mỗi bước đều có lý do rõ ràng.

## 12. 5x5x5 — tâm từng viên, vòng 3 viên do máy tìm

Cùng bộ máy `kit(X)` với 4x4, nhưng khối lớn hơn gấp đôi (98 viên có màu) và có những thứ 4x4
không có.

**Hệ quy chiếu từ tâm cố định.** Tâm giữa mỗi mặt không bao giờ di chuyển khi xoay mặt ngoài
hay lớp thứ hai (2R, 2U…). Vì vậy, như Mirror và Megaminx, hệ quy chiếu dựng từ vị trí tâm U
và tâm F (`frameFromTwo`). Người chơi xoay cả khối hay xoay lớp giữa (3R, M) thì máy vẫn đọc
đúng.

**Ba loại tâm.** Quanh tâm cố định có 4 *tâm chéo* (x) và 4 *tâm cạnh* (t). Hai loại này không
bao giờ lẫn vào nhau: mỗi loại là một quỹ đạo 24 viên, và mỗi màu là một tập có
`C(24,4) = 10.626` giá trị. Cạnh cũng có hai loại: 12 *cạnh giữa* (midge, đúng là cạnh của 3x3)
và 24 *cánh* (wing).

**Tâm: một lần tìm cho cả trắng lẫn vàng thì quá sâu.** Bản đầu làm như 4x4: giải 16 tâm
trắng, vàng trong một lần IDA*, với 4 bảng. Sau 10 phút vẫn chưa xong. Tâm trắng riêng thì
chỉ mất dưới 1 giây (8–9 nước). Từ tâm vàng trở đi, máy đặt **từng viên một**, như người chơi:

- Tâm cùng màu như nhau, nên trước mỗi viên máy **chia lại nhãn**: viên vàng nào đã ở mặt
  vàng coi như đã về chỗ, các viên vàng còn lại nhận các ô trống. Sau đó `place()` đưa một
  viên về ô của nó như mọi viên khác, giữ nguyên các tập màu đã xong (bảng của tập) và các
  viên vàng đã đặt.
- Mấy viên cuối của một mặt không còn đường ngắn nào an toàn: phải dùng **commutator**. Máy tự
  dựng bảng mọi vòng 3 viên thuần dạng `[s, a t a⁻¹]` (s là một lát, a là một mặt, t là một lát
  hoặc một mặt; giữ những chuỗi chỉ đổi đúng 3 ô), rồi thêm tối đa 4 nước chuẩn bị `u C u⁻¹`.
  Bảng có đủ mọi cặp (từ ô p tới ô q) của ba quỹ đạo. Một phát hiện khi dựng bảng: chỉ dùng
  2R, 2L thì chỉ xoay được **tâm chéo**. **Tâm cạnh** cần lớp chính giữa: `[3R, U' 2L' U]`.
  Lớp 3R đi rồi về, nên tâm cố định không đổi.

**Cánh** cũng được đặt như vậy: thử một đường ngắn (≤ 5 nước, ngân sách nhỏ), nếu không có thì
dùng vòng 3 cánh `[2R, U R' U']` từ bảng. Trước khi làm thế, có một viên cánh mất 18 giây vì
phải lùi qua mọi bước dự phòng của `placeAll`.

**Lớp cuối.** Góc giữ nguyên như 4x4. Thêm hai điểm:

1. Không commutator nào (X tới 3 nước, Y một nước) đổi chỗ **cạnh giữa** mà không đụng góc.
   Test `lastLayerReach` báo bước này chỉ đi tới được 1 trạng thái. Lời giải là các công thức
   3x3 quen thuộc, U-perm và `M' U M' U M' U2 M U M U M U2` (lật hai cạnh). Trong đó M là **ba
   lớp giữa** (`2L 3L 2R'`) và mọi nước khác chỉ là mặt ngoài, nên cạnh giữa và hai cánh của nó
   đi cùng nhau như một cạnh 3x3. Máy thêm các bản liên hợp `U A U⁻¹` (vẫn không đụng góc) và
   kiểm tra từng công thức. Sau đó bước này đi tới được đủ `4!/2 · 2⁴/2 = 96` trạng thái.
2. **Parity cánh.** 2R xoay ¼ vòng là một vòng 4 cánh, tức là hoán vị lẻ. Công thức OLL parity
   của 4x4, chỉ dùng lớp trong, đổi chỗ đúng hai cánh của cạnh UF. Máy kiểm tra nó đúng là thuần
   trên 5x5. Còn "PLL parity" không có: tính chẵn lẻ của cạnh giữa luôn bằng của góc, như 3x3.

**Một lỗi chỉ lộ ra ở lần giải thứ hai.** Danh sách "tập màu đã giải" (để giữ nguyên khi đặt
viên) là của bộ giải, nhưng không được xoá giữa hai lần giải. Lần thứ hai vì thế đòi giữ
nguyên cả những tâm chưa giải và không bao giờ tìm ra. Test chậm của 5x5 giải hai khối liên
tiếp trong cùng một tiến trình, và chính test đó đã bắt được lỗi này.

Lời giải khoảng **370–440 nước** (tâm khoảng 120, lớp dưới và lớp giữa khoảng 170, lớp cuối khoảng
100), tìm trong khoảng **9 giây**. Lời giải dài, nhưng mỗi bước là một việc người chơi cũng làm.

## 13. Chọn phương pháp — như ở khối 3x3

Tab "Giải" của mỗi khối có ô **Phương pháp**, giống ô CFOP / hai pha / ngắn nhất của 3x3.
Danh sách nằm trong `methodsOf(id)` (`twisty_solver.js`); phương pháp đầu tiên là mặc định, và
app nhớ lựa chọn của từng khối.

| Khối | Các phương pháp |
|---|---|
| 2x2x2 | ngắn nhất · **từng lớp**: lớp đầu, rồi định hướng 4 góc (OLL), rồi hoán vị (PLL) |
| Pyraminx | ngắn nhất · **từng lớp**: lớp đáy, lớp trên bằng công thức, chóp sau cùng |
| Skewb | ngắn nhất · **người mới**: một mặt từng viên, rồi phần còn lại |
| Mirror | đúng bốn phương pháp của 3x3: CFOP 4LLL, CFOP đủ PLL, hai pha (tính cả hướng tâm), ngắn nhất |
| Square-1 | hai pha nhanh · hai pha **ít lần "/" hơn** |
| Megaminx | lớp cuối 2 bước · lớp cuối **4 bước** (định hướng cạnh, hoán vị cạnh, định hướng góc, hoán vị góc) |
| 4x4x4 | lớp cuối 2 bước · lớp cuối **3 bước** (định hướng góc, hoán vị góc + parity, cạnh) |
| 5x5x5 | lớp cuối **3 bước** (góc + parity cánh, cạnh giữa, cánh) · lớp cuối **4 bước** (định hướng góc trước) |

**Phương pháp người mới dùng chung bộ máy của Megaminx.** `kit(X)` không gắn với mặt nào: với
Pyraminx và Skewb, nước xoay quay quanh *đỉnh* chứ không quanh mặt. Vì vậy "các mặt" của một ô
được hiểu là *các nước chạm vào ô đó*, và kit chỉ dùng chúng để chọn nước quanh một viên. Chóp
Pyraminx được bỏ qua (`ignore`) trong lúc làm hai lớp, rồi chỉnh sau cùng bằng bộ giải tối ưu.
Phần còn lại của Skewb cũng vậy.

**Một lỗi gặp khi chia lớp cuối thành nhiều bước.** Bước "định hướng" cần biết viên đã đúng
hướng hay chưa, tức là màu U có nằm trên không. Nhưng hướng 0 của mô hình (mục 1) lại đếm từ ô
màu *đầu tiên theo chiều quanh ô*, và ô màu đó khác nhau giữa các ô. Lúc đầu bước "hoán vị góc"
chỉ đi tới được 1 trạng thái, vì công thức nào cũng bị coi là "xoay góc". Cách sửa: ở lớp cuối,
hướng được đếm từ ô màu hướng lên (`upIdx`). Khi đổi quy ước, mỗi công thức cũng đổi: độ xoay
mới = độ xoay cũ + `up(từ ô)` − `up(tới ô)`, *không phụ thuộc viên nào*, nên chỉ cần đổi các công
thức một lần. Test kiểm tra mỗi bước đi tới đủ mọi trường hợp của nó, ví dụ 2x2: 27 cách định
hướng rồi 648 = 4!·3³ trạng thái; Megaminx 4 bước: 16, 960, 81, 4.860.

**Mirror với CFOP.** CFOP xoay cả khối (`x2`) và dùng nước xoay rộng (`r`, `f`), nên các tâm
đổi chỗ. Vì vậy bước xoay tâm (mục 8) đọc lại hệ quy chiếu sau khi đã chạy lời giải 3x3. Test chậm
giải Mirror bằng CFOP của Python với cross ở mặt dưới và cả ở mặt trên.

**Square-1 "ít lần / hơn".** Pha 1 tìm theo *hình dạng*, nên mỗi hình chỉ giữ một đường. Nhưng
hai đường tới cùng một hình để lại màu khác nhau, và pha 2 có thể ngắn hơn hẳn với một trong
hai. Phương pháp thứ hai làm thế này:

1. BFS trên các hình dạng, nhớ **mọi** cha nằm trên một đường ngắn nhất.
2. Đi ngược từ các hình đích để đánh dấu những hình nằm trên các đường ấy.
3. Liệt kê các đường (tối đa 400) và chạy pha 2 cho từng đường, với giới hạn độ sâu "phải ngắn
   hơn lời giải tốt nhất hiện có". Giới hạn này cắt bỏ phần lớn công việc.

Trên 8 bản xáo, số lần "/" trung bình giảm từ 12,5 xuống 11,5, đổi lại thời gian tìm khoảng 1,4
giây thay vì 0,5 giây. Đây là cùng ý tưởng đánh đổi giữa thời gian và độ dài như thuật toán hai
pha của 3x3.

## 14. Thư viện công thức cho mọi khối

Tab **Công thức** của mỗi khối đi theo các bước của cách giải người mới, như CFOP của 3x3
(dữ liệu: `src/rubik/web/twisty_algs.js`):

| Khối | Các bước | Số ca | Nguồn công thức |
|---|---|---|---|
| 2x2x2 | lớp đầu · OLL · PLL | 5 + 7 + 2 | công thức quen thuộc (OLL = OLL góc của 3x3) |
| 4x4x4 | ghép cạnh · parity | 1 + 2 | parity chỉ dùng lớp trong (2R, 2L, 2U) và nửa vòng mặt ngoài |
| 5x5x5 | tâm · ghép cạnh · parity | 2 + 2 + 1 | commutator tâm (tâm cạnh cần lớp giữa 3R), vòng 3 cánh, parity của 4x4 |
| Pyraminx | 3 cạnh cuối | 5 | **máy tìm** (BFS) |
| Skewb | góc · tâm | 2 + 16 | **máy tìm** (BFS) |
| Megaminx | định hướng cạnh · hoán vị cạnh · hoán vị góc · định hướng góc | 2 + 2 + 2 + 2 | Sune, đổi vòng 3 góc, (R' DR' R DR)×2 |
| Square-1 | lớp giữa · hoán vị · parity | 1 + 3 + 2 | bộ giải hai pha (mục 9) tìm từ trạng thái dựng sẵn |
| Mirror | Cross · F2L · OLL · PLL | như 3x3 | cùng cơ chế, nên dùng chung thư viện 3x3 |

**Hình của ca không vẽ tay**: lấy khối đã giải, áp *nghịch đảo* của công thức, rồi chiếu
trực giao từ một hướng nhìn (`TwistyAlgs.svg`: mỗi ô quay mặt về phía người xem thành một đa
giác, vẽ từ xa đến gần). Hình và công thức vì vậy không thể lệch nhau.

**Đếm ca bằng máy.** Với Pyraminx: sau mặt đáy, 3 cạnh cuối có 3 hoán vị chẵn × 4 cách lật
chẵn = 12 trạng thái, trừ trạng thái đã giải còn 11. BFS từ khối đã giải cho công thức ngắn
nhất của từng trạng thái; gom các trạng thái chỉ khác nhau bởi một lần xoay *cả khối* quanh
đỉnh trên còn đúng 5 ca. Điều thú vị: hai ca "xoay vòng" quen thuộc (`R U R' U R U R'`) đối
xứng — xoay khối thế nào cũng y nguyên — nên mỗi ca chỉ là 1 trạng thái, còn ba ca kia mỗi
ca là 3: 1 + 1 + 3 + 3 + 3 = 11. Skewb: mặt đầu xong thì 4 góc dưới không bao giờ đổi chỗ, chỉ
xoay (2 ca); khi mọi góc đúng, 5 tâm còn 59 hoán vị chẵn, gom theo phép xoay quanh trục
trên–dưới còn 16 ca (3 tâm xoay vòng, hai cặp đổi chỗ, 5 tâm xoay vòng).

**Kiểm chứng bằng màu** (`tests/test_twisty_algs.py`): công thức có thể chép sai, nên mỗi
bộ ghi rõ phần phải giữ nguyên (`keep`), mỗi ca ghi số viên bị đổi (`changes`), và test so
màu ở từng vị trí trên mô hình hình học — như mắt nhìn khối thật: trên 4x4 hai tâm cùng màu
đổi chỗ cho nhau thì không ai thấy. Nhờ vậy test bắt được một công thức OLL parity nhớ sai
(nó đổi luôn hai góc) và chỉ ra rằng `r2 U2 r2 Uw2 r2 Uw2` để lại một U2 ở lớp trên. Test
còn kiểm tra: số ô màu mặt trên nhìn lên của mỗi ca OLL 2x2 đúng như tên (1: Sune, 0: H/Pi,
2: U/T/L), các ca trong một bộ khác nhau kể cả sau một nước U, và với các bộ máy tìm thì đủ
(Pyraminx 11 trạng thái, tâm Skewb 59 trạng thái).

**Người mới: hướng dẫn từng bước.** Nút đầu tiên của tab Công thức ở **mọi** khối (cả 3x3 và
Mirror) là **Người mới**: cách giải cho người mới, từng bước, bằng lời đơn giản. Bước nào cần
công thức thì có công thức kèm nút "Thực hiện" (chạy trên khối đang cầm) và nút "Xem các ca"
dẫn tới bước tương ứng của thư viện. 3x3 dùng phương pháp từng lớp 7 bước: dấu cộng trắng, góc
trắng (`R U R' U'`), tầng giữa, dấu cộng vàng (`F R U R' U' F'`), cạnh vàng (U-perm), góc vàng
(`U R U' L' U R' U' L`), xoay góc (`R' D' R D`). Mirror dùng chung hướng dẫn này. Dữ liệu nằm
ở `GUIDES` trong `twisty_algs.js`. Công thức nào có ghi phần phải giữ nguyên thì test cũng kiểm
tra bằng màu.

Khi viết các ghi chú "nhìn chỗ nào" cho hướng dẫn, tôi kiểm tra cả ghi chú của ca "Đổi 2 góc
kề" trên 2x2 và thấy nó **sai**. Ghi chú bảo cầm đèn pha ở phía sau, nhưng ca này có đèn pha ở
bên **trái** (hai góc bên phải đổi chỗ). Bây giờ test đọc màu của hình ca đó để kiểm tra lại.

