# Bài 9 — Quét khối thật bằng camera

Tô màu 54 ô bằng tay mất vài phút và rất dễ nhầm. Tab "Nhập khối" của 3x3 cho phép quét
thay: cho camera xem lần lượt 6 mặt, máy đọc ra khối rồi đưa vào bảng màu để bạn kiểm tra lần
cuối. Toàn bộ logic nằm trong `src/rubik/web/app/camera_scan.js`, là hàm thuần không đụng tới
DOM. Test là `tests/test_camera_scan.py`. Bài này giải thích vì sao cách làm đơn giản nhất lại
không đủ, và ba ý tưởng giúp việc đọc đáng tin.

## 1. Cách ngây thơ và vì sao nó hỏng

Cách đầu tiên ai cũng nghĩ tới: mỗi màu có một khoảng sắc độ (hue), ví dụ đỏ là 0–15°, cam là
15–40°… Cách này hỏng ngay:

- **Đỏ và cam rất gần nhau.** Dưới đèn vàng, đỏ trông như cam. Trong bóng râm, cam trông như đỏ.
- **Trắng và vàng cũng vậy.** Đèn sợi đốt làm ô trắng ngả vàng.
- **Mỗi hãng khối có bộ màu riêng.** Cam của hãng này gần đỏ, của hãng kia gần vàng.
- **Mỗi mặt được chụp dưới ánh sáng khác nhau.** Mặt quay về cửa sổ sáng gấp đôi mặt quay vào trong.

Không có ngưỡng cố định nào đúng cho mọi trường hợp.

## 2. Ý tưởng 1 — lấy mẫu, đừng tin một điểm ảnh

Mỗi ô là **trung vị** (median) theo từng kênh R, G, B của vùng giữa ô (50% chiều rộng). Vì sao
lại là trung vị?

- **Vết chói** (một đốm trắng do đèn phản chiếu) là thiểu số, nên trung vị bỏ qua nó. Trung bình
  thì bị nó kéo lệch.
- **Nhựa đen giữa các ô** nằm ngoài vùng giữa, nên không bao giờ được tính.
- **Điểm ảnh gần trắng và không màu** (rất sáng, ba kênh gần nhau) bị loại trước, trừ khi gần
  như cả ô đều như vậy. Khi đó đó là một ô trắng bị cháy sáng chứ không phải vết chói.

Camera chạy khoảng 8 khung hình mỗi giây. Mỗi khung được thu nhỏ còn 240 điểm ảnh chiều ngang
rồi mới lấy mẫu. Như vậy đủ nhanh cho điện thoại cũ, và 9 chấm trên khung ngắm cho bạn thấy máy
đang "nhìn" ra màu gì.

## 3. Ý tưởng 2 — sáu tâm là bảng màu

Tâm không bao giờ di chuyển, nên tâm của mặt chụp đầu tiên *chính là* "màu của mặt F": trên khối
này, dưới ánh đèn này, của hãng này. Máy không cần biết "đỏ" là gì. Nó chỉ hỏi **ô này giống
tâm nào nhất**.

"Giống" được đo trong không gian màu **CIELAB** chứ không phải RGB. Trong Lab, khoảng cách giữa
hai màu xấp xỉ mức khác nhau mà mắt người thấy:

- L là độ sáng.
- a là trục xanh lá ↔ đỏ.
- b là trục xanh dương ↔ vàng.

Có một chi tiết: **độ sáng chỉ được tính một nửa** trong khoảng cách. Bóng râm làm thay đổi độ
sáng nhiều hơn hẳn sắc màu.

Sau lần đọc đầu, máy lấy *trung bình 9 ô của mỗi màu* làm bảng màu mới, rồi đọc lại. Trung bình
của 9 ô ổn định hơn một ô tâm.

## 4. Ý tưởng 3 — giải mã theo viên, không theo ô

Đây là ý tưởng quan trọng nhất. Một ô đọc riêng lẻ có thể sai, nhưng các ô không độc lập với
nhau:

- Ba ô của một góc phải tạo thành **một trong 8 góc có thật**, theo đúng chiều quay. Góc
  trắng-đỏ-xanh lá đọc theo chiều kim đồng hồ khác với ảnh trong gương của nó.
- **Mỗi viên xuất hiện đúng một lần.**
- **Ba định luật của khối** (Bài 1) phải đúng: tổng độ xoay góc chia hết cho 3, tổng độ lật
  cạnh chia hết cho 2, và tính chẵn lẻ của hoán vị góc bằng của hoán vị cạnh.

Vì vậy máy không gán màu cho từng ô. Nó **gán viên cho từng vị trí**:

1. Với mỗi vị trí góc *s* và mỗi viên góc *p*, chi phí là tổng khoảng cách màu của 3 ô nếu đặt
   *p* vào *s*, lấy theo cách xoay rẻ nhất. Kết quả là một ma trận 8×8. Với cạnh là ma trận
   12×12.
2. Chọn hoán vị có tổng chi phí nhỏ nhất. Đây là **bài toán phân công** (assignment problem),
   giải chính xác bằng **thuật toán Hungary** trong O(n³). Test so nó với cách thử mọi hoán vị.
3. Nếu một định luật bị vi phạm, máy sửa với chi phí thấp nhất:
   - tổng độ xoay sai thì đổi độ xoay của một góc;
   - tổng độ lật sai thì lật một cạnh;
   - tính chẵn lẻ sai thì đổi chỗ hai viên.

Những ô mà kết quả khác với "màu gần nhất" được **viền đỏ** trong bảng màu. Bạn chỉ cần nhìn kỹ
đúng những ô đó.

**Vì sao một ô đọc sai luôn sửa được?**

- *Nếu ô đó thuộc một góc,* ba màu đọc được không tạo thành góc nào có thật, kể cả theo chiều
  gương.
- *Nếu ô đó thuộc một cạnh,* ví dụ cạnh xanh lá-đỏ bị đọc thành xanh lá-cam, thì máy thấy *hai*
  cạnh xanh lá-cam. Cái nào là thật? Nếu giao viên cho vị trí kia thì đó là đổi chỗ hai cạnh, và
  tính chẵn lẻ bị phá. Vậy khối hợp lệ rẻ nhất chính là khối thật.

**Hai ô sai thì không phải lúc nào cũng sửa được.** Hai lần đổi chỗ giữ nguyên tính chẵn lẻ, nên
có thể có một khối hợp lệ khác giải thích ảnh với chi phí ngang bằng. Test ghi rõ giới hạn này:
với hai ô sai, máy vẫn trả về một khối hợp lệ và chỉ ra các ô cần xem lại, nhưng không hứa đúng
100%.

Thử với ảnh giả lập (`photograph()` trong test: mỗi mặt có độ sáng và cân bằng trắng riêng, mỗi ô
có nhiễu), 60 khối mỗi mức:

| Ánh sáng | So từng ô với tâm | Giải mã theo viên |
|---|---|---|
| bình thường (độ sáng ±20%, lệch màu ±6%) | 53/60 khối đúng | **60/60** |
| khắc nghiệt (độ sáng 0,55–1,2, lệch ±12%) | 8/60 | **58/60** |
| rất khắc nghiệt (0,5–1,25, lệch ±18%, nhiễu lớn) | 0/60 | **55/60** |

## 5. Mặt bị cầm xoay

Lỗi hay gặp nhất là cầm một mặt lệch 90°. Tâm không đổi, nhưng các ô bị dồn sang những viên
không tồn tại. Vì vậy máy thử **cả 4⁶ = 4096 cách xoay** sáu ảnh và giữ cách rẻ nhất:

- Mỗi mặt bị xoay bị cộng thêm một chi phí nhỏ, nên một mặt có hình đối xứng (ví dụ cả mặt một
  màu) vẫn được giữ nguyên như lúc chụp.
- Máy báo lại những mặt đã tự xoay, ví dụ "mặt trước (180°)", để lần sau bạn cầm đúng.
- 4096 lần giải hai bài toán phân công mất khoảng 0,1 giây. Lần đọc thứ hai (với bảng màu mới)
  giữ nguyên cách xoay, nên không phải thử lại.

## 6. Cách cầm khối

Chuỗi 54 ký tự (Bài 1) đọc mặt U với mặt B ở trên, mặt D với mặt F ở trên, bốn mặt bên với U ở
trên. Thứ tự chụp được chọn để tay chỉ cần xoay khối sang trái:

1. Trước (xanh lá), trắng ở trên.
2. Phải (đỏ).
3. Sau (xanh dương).
4. Trái (cam).
5. Trên: về lại xanh lá ở trước, ngả mặt trắng về phía camera.
6. Dưới: ngả mặt vàng về phía camera.

Hai lỗi được chặn ngay khi chụp:

- **Chụp một mặt hai lần:** máy từ chối nếu tâm giống tâm một mặt đã chụp.
- **Hai tâm cùng màu:** `decode` từ chối, và giao diện chọn sẵn mặt cần chụp lại.

## 7. Camera trên trang web

- `getUserMedia` chỉ chạy trên trang **https** (GitHub Pages) hoặc `localhost`.
- Camera sau là mặc định trên điện thoại. Nút "Đổi camera" chuyển sang camera trước.
- Với camera trước, **chỉ hình hiển thị** bị lật như gương, để dễ ngắm. Điểm ảnh thì không lật:
  camera nhìn một mặt khối giống như người đứng đối diện nó, tức là đúng chiều đọc.
- Camera tự tắt khi bạn rời tab, đổi khối hoặc ẩn trang.

**Kiểm thử trên trình duyệt** (Playwright):

- Một canvas thay cho camera (`canvas.captureStream()`). Test vẽ 6 mặt của một khối đã xáo, mỗi
  mặt có ánh sáng riêng, nghiêng vài độ, có vết chói và nhiễu, ba mặt cầm xoay. Bảng màu đọc được
  phải trùng từng ô với đáp án.
- Camera giả của Chromium (`--use-fake-device-for-media-stream`) kiểm tra đường `getUserMedia`
  thật.
- Kiểm tra thêm trường hợp bị từ chối quyền camera.

Phần chưa kiểm chứng được là camera thật với khối thật. Ảnh thật có phối cảnh, ô cong và bóng đổ,
nên đừng quên bước "so lại với khối thật".
