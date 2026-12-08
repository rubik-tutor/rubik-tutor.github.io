# Bài 8 — Finger trick: xoay bằng ngón tay, nhanh dần

Người giải nhanh không xoay nhanh hơn bạn bao nhiêu. Họ **không bao giờ dừng**. Chỗ chậm nhất
của người mới là khoảng nghỉ giữa hai nước: nhìn tay, đổi cách cầm, nghĩ xem ngón nào làm. Finger
trick là quy ước "nước này, ngón này". Khi tay đã thuộc quy ước, các khoảng nghỉ biến mất.

Tab **Finger trick** (ở khối 3x3x3) có bốn phần. Dữ liệu nằm trong
`src/rubik/web/app/fingertricks.js`, không phụ thuộc giao diện, và được test bằng Node:
`tests/test_finger_tricks.py`.

## 1. Từng nước

Cầm chuẩn: hai ngón cái ở mặt trước, hai ngón trỏ đặt nhẹ trên mặt trên, các ngón còn lại đỡ
mặt sau. Từ tư thế đó:

| Nước | Ngón | Cách làm |
|---|---|---|
| R, R' | cổ tay phải | gập lên (mặt trước của lớp phải đi lên) / gập xuống |
| L, L' | cổ tay trái | gập xuống / gập lên |
| U | ngón trỏ phải | móc phía sau bên phải lớp trên, kéo về phía bạn dọc cạnh phải |
| U' | ngón trỏ trái | móc phía sau bên trái lớp trên, kéo về phía bạn dọc cạnh trái |
| U2 | trỏ + giữa phải | hai cú kéo liền nhau dọc cạnh phải, không đổi tay cầm |
| D / D' | áp út trái / áp út phải | kéo lớp dưới về phía bạn |
| F / F' | trỏ phải / cái phải | đẩy mép phải mặt trước xuống / lên |
| B / B' | áp út phải / áp út trái | đẩy mép phải / mép trái của lớp sau lên |
| M / M' | áp út | lớp giữa đi xuống / đi lên ở mặt trước |

Mỗi ngón được chọn sao cho cú đẩy **thật sự** quay lớp đúng chiều. Ví dụ với U: nhìn từ trên
xuống, lớp trên quay theo chiều kim đồng hồ, nên mặt trước đi sang trái và mặt phải đi **về phía
bạn**. Vì vậy ngón trỏ phải móc vào mặt phải, ở phía sau, rồi kéo về phía trước. Nếu cùng ngón đó
đẩy mặt phải ra phía sau thì lại là U'.
Bảng trong app ghi cả cách thay thế (`also`), vì nước trước để tay ở đâu thì chọn ngón ở đó.

### Hình bàn tay

Mỗi nước trong app có một hình: khối 3D và bàn tay đang làm. Ngón đang làm tô màu cam và đẩy
theo mũi tên cam. Mũi tên xanh cho biết lớp quay theo chiều nào. Nếu nước có cách thay thế, có
nút “Khác: …” để đổi hình. Khi luyện theo nhịp, hình đổi theo từng nước và ngón đẩy đúng nhịp.
Bấm một nước trong chuỗi để xem riêng hình của nước đó.

Hình không vẽ tay từng cái mà tính ra từ một khối 3D thật (`hand_figure.js`):

- Khối được chiếu phối cảnh, nhìn **chéo** từ phía tay đang làm: thấy mặt trên, mặt trước và
  mặt bên của tay đó (mặt phải cho tay phải, mặt trái cho tay trái).
- Khối được vẽ thành từng khối con: lớp đang quay và phần còn lại. Khi hình chạy, lớp đó **quay
  thật** một phần tư vòng (nửa vòng với U2, R2…), dừng một chút, rồi quay về.
- Mỗi ngón có một **điểm chạm** trên khối. Chiều đẩy là vận tốc thật của lớp tại điểm đó,
  **v = ω × p** (ω là vector quay của lớp, p là điểm chạm), bỏ đi phần vuông góc với mặt ngón
  đang chạm. Vì vậy mũi tên không thể chỉ sai chiều.
- Test kiểm tra các định luật vật lý của từng điểm chạm:
  - nằm trên mặt khối và thuộc lớp đang quay;
  - đủ xa trục quay (đẩy ngay trên trục thì không quay được gì);
  - ngón đó với tới được: tay phải ở nửa phải, ngón cái ở mặt trước, ngón trỏ ở mặt trên, mặt
    trước hoặc mặt bên của nó, áp út ở mặt sau, mặt dưới hoặc mặt bên;
  - chiều đẩy khớp với lời mô tả. Với U: điểm chạm nằm trên mặt phải, ở lớp trên, phía sau, và
    lớp ở đó đi thẳng về phía người cầm.
- Bài học từ test (và từ người dùng): lúc đầu ngón trỏ làm U được đặt ở mặt trước, búng sang
  trái. Mũi tên đúng chiều, nhưng không phải cách tay thật làm. Ngón trỏ thật móc ra sau mặt
  phải rồi kéo về phía mình, miết dọc cạnh phải lớp trên.

**Bàn tay là một icon có tham số**, giống các bàn tay trong bộ icon: lòng bàn tay bo tròn, cắt
phẳng ở cổ tay; mỗi ngón là một cột đều, đầu tròn; một đường viền đậm. Mọi hình đều là cùng một
bàn tay, chỉ khác tham số:

- ngón nào duỗi, ngón nào gập. Ngón đang làm duỗi ra (trỏ: tay chỉ; trỏ + giữa: hai ngón), các
  ngón khác gập thành một gờ nhỏ trên mép lòng bàn tay. Với cổ tay, cả bàn tay mở ra;
- góc và độ vươn của ngón cái (vươn dài khi ngón cái là ngón làm);
- vị trí, góc xoay, kích thước, tay trái hay phải (tay trái là ảnh soi gương).

Đầu ngón đang làm đặt đúng điểm chạm, và ngón chỉ vào mặt nó chạm, từ phía tay của nó. Khi lớp
quay, bàn tay đi theo lớp: với U, đầu ngón trỏ trượt dọc cạnh phải về phía trước. Với cổ tay
(R, L), cả bàn tay **quay** quanh trục của lớp chứ không chỉ trượt lên xuống.

Những bản trước đều bị chê, và mỗi lần chê là một bài học:

- ống thẳng gắn vào khối tròn: trông như máy;
- ngón thon có móng trên lòng bàn tay to: bàn tay chiếm hết chỗ;
- hai bàn tay icon đủ năm ngón, ôm khối: quá nhiều ngón, rối mắt;
- bàn tay 3D có khớp, có móng, nhìn chéo: cố giống thật nhưng lại thành dị dạng.

Hình dạy học cần **ít mà đúng**: một bàn tay, ngón đang làm thật rõ, đặt đúng chỗ, đi đúng chiều.

Ngón ở mặt sau hoặc mặt dưới bị khối che. Khi ngón đang làm nằm ở đó, khối chuyển sang trong
suốt và có nhãn “mặt sau” hoặc “mặt dưới” ở điểm chạm.

## 2. Chuỗi hay gặp

13 chuỗi, xếp theo ba mức: sexy move `R U R' U'`, bản ngược và bản tay trái, sledgehammer,
`R' D' R D`, Sune, Anti-Sune, OLL 45, rồi T-, J-, Y-, U- và H-perm. Mỗi nước trong chuỗi có
ngón của nó, nên khi học chuỗi bạn học luôn cả cách tay chạy.

Mỗi chuỗi ghi kèm **bậc** của nó: lặp đúng bấy nhiêu lần thì khối trở về như cũ (sexy move: 6,
T-perm: 2, U-perm: 3). Đó là cách tự kiểm tra trên khối thật mà không cần ai xem giúp. Một
lời khẳng định như vậy cần được kiểm chứng, nên test dùng khối Python để kiểm tra từng chuỗi:

- Chuỗi đọc được, và có đúng một ngón cho mỗi nước. Ngón đó là ngón chính hoặc ngón thay thế
  mà bảng từng nước đã ghi.
- Bậc ghi kèm đúng bằng bậc thật: lặp `order` lần thì khối về đúng trạng thái ban đầu, và không
  sớm hơn.
- Chuỗi ghi "lớp cuối" thì không đụng tới mặt D và hai hàng dưới của bốn mặt bên.

Test đã bắt được một lỗi thật ngay lần chạy đầu: J-perm được viết thiếu nước `U'` cuối. Bản
thiếu nước có bậc 3, tức là nó không phải phép đổi chỗ hai viên như J-perm. Công thức đúng là
`R U R' F' R U R' U' R' F R2 U' R' U'`, bậc 2.

## 3. Phối hợp ngón tay

Tám nguyên tắc. Quan trọng nhất là ba điều:

- **Một tay xoay, một tay giữ.** Hai tay không bao giờ cùng giằng co một khối.
- **Luân phiên.** Trong `R U R' U'`, U bằng trỏ phải, U' bằng trỏ trái: ngón này búng trong lúc
  ngón kia đang trở về. Hai cú búng liền nhau bằng cùng một ngón là chỗ chậm nhất.
- **Chọn ngón theo chỗ tay đang ở.** Sau R', ngón trỏ phải nằm sẵn ở mép phải mặt trước, nên F
  bằng trỏ phải là tự nhiên (sledgehammer `R' F R F'`).

## 4. Luyện tăng tốc

Tốc độ đo bằng **TPS**: số nước mỗi giây. Có bốn giai đoạn:

1. **Đúng ngón.** Bắt đầu ở 60 nước/phút, tức một nước mỗi giây, và làm đúng mà không nhìn tay.
2. **Theo nhịp.** Máy đếm ngược 3 – 2 – 1, mỗi giây một số và không phụ thuộc tốc độ, để bạn kịp
   đặt tay lên khối. Một giây sau số 1, mỗi tiếng tích là một nước. Tiếng cao đánh
   dấu đầu chuỗi. Bạn làm theo trên khối thật, khối 3D có thể làm theo. Hết lượt, bạn tự chấm:

   | Bạn thấy | Nhịp lần sau |
   |---|---|
   | dư sức | nhanh hơn ~10 % (ít nhất +5), tối đa 500 nước/phút (8,3 nước/giây) |
   | theo được nhưng gượng | giữ nguyên, tới khi thấy dễ |
   | rớt nhịp | chậm lại 10 %, không dưới 40 |

   Đây là quy tắc **tăng tải từ từ** của việc luyện kỹ năng: luôn tập ở mức vừa quá sức, không
   tập ở mức làm tay rối. Quy tắc nằm trong `nextBpm`, và test kiểm tra cả các biên (40, 500).

   **Hai cách đếm nhịp.** Tốc độ gõ thẳng vào ô số, hoặc chỉnh bằng nút −/+:

   - **Nước/phút:** mỗi tiếng tích là một nước. Đây là cách học một chuỗi cho đều tay. Nút −/+
     nhảy 5.
   - **Chuỗi/phút:** mỗi tiếng tích là *cả chuỗi*, và các nước được chia đều giữa hai tiếng tích
     (khối 3D làm đúng như vậy). Đây là cách luyện khi chuỗi đã thuộc tay: bạn canh cả chuỗi như
     một động tác. Nút −/+ nhảy 1.

   Bên dưới, hai cách là cùng một tốc độ: 30 chuỗi/phút của `R U R' U'` = 120 nước/phút. Kỷ lục
   luôn lưu theo nước/phút, nên đổi đơn vị không làm mất gì.

   Có một cái bẫy nhỏ khi tính theo chuỗi. Với T-perm (14 nước) ở 3 chuỗi/phút = 42 nước/phút,
   tăng 10 % thành 47 nước/phút, tức 3,4 chuỗi, làm tròn lại thành 3: lần sau chẳng nhanh hơn
   chút nào. `nextTempo` vì vậy bảo đảm "dư sức" luôn tăng ít nhất 1, và "rớt nhịp" luôn giảm ít
   nhất 1.
3. **Bấm giờ.** Làm chuỗi N lần liền (mặc định N = bậc, nên làm đúng thì khối cũng về như cũ),
   rồi bấm (hoặc phím cách) để dừng. App tính TPS và xếp mức: làm quen < 2, đều tay < 4, trôi
   chảy < 6, nhanh < 9, rất nhanh.
4. **Đưa vào lúc giải.** Giải chậm mà không dừng, dùng đúng các ngón đã luyện.

Kỷ lục của từng chuỗi (nhịp lần tới, TPS tốt nhất, số lượt) được lưu trong `localStorage`.
`recordSession` trả về một bản ghi **mới** thay vì sửa bản cũ (hàm thuần), nên dễ test.

**Vì sao tiếng tích lúc nào cũng đều?** `setTimeout` có thể trễ vài chục mili giây khi trang
đang bận, chẳng hạn lúc khối 3D đang quay. Vì vậy các tiếng tích được hẹn trước trên **đồng hồ
âm thanh** (`AudioContext.currentTime`), một đồng hồ chạy riêng và chính xác tới từng mẫu âm.
`setTimeout` chỉ dùng để cập nhật chữ trên màn hình, nên nó có trễ một chút cũng không sao.
