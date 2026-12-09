# Bài 3 — CFOP cho người chơi (và cách máy dạy nó)

> Mã nguồn: `src/rubik/cfop/` · Lệnh: `rubik solve "<xáo trộn>" --html bai-giai.html`

CFOP (Fridrich) là phương pháp phổ biến nhất của speedcuber, gồm 4 giai đoạn:

| Giai đoạn | Mục tiêu | Cách máy giải | Số nước điển hình |
|---|---|---|---|
| **C**ross | 4 cạnh mặt dưới về đúng chỗ | bảng khoảng cách chính xác, tối ưu | 5–8 |
| **F**2L | 4 cặp góc + cạnh vào 4 khe | IDA* + pattern database, chọn cặp ngắn nhất | 20–30 |
| **O**LL | mặt trên một màu | 2-look: 3 + 7 công thức | 10–20 |
| **P**LL | hoàn tất lớp trên | 2-look: 2 + 4 công thức, hoặc đủ 21 PLL | 10–25 |

## Lộ trình học đề xuất

1. **Cross**: luyện làm cross trắng ở mặt dưới. Dùng `rubik solve` để so sánh cross
   của bạn với cross tối ưu (luôn ≤ 8 nước). Gia sư cho biết có bao nhiêu cách tối ưu khác.
2. **F2L trực giác**: hiểu ba thao tác cơ bản — tách cặp, ghép cặp, đưa vào khe — rồi
   xem lời giải của gia sư cho từng cặp (`R U' R'`, `U R U' R'`, …). Gia sư luôn chọn
   cặp có lời giải ngắn nhất: đó là kỹ năng *look-ahead*.
3. **4LLL** (`--ll 4LLL`, mặc định): chỉ 16 công thức để hoàn thành lớp cuối.
4. **Full PLL** (`--ll full-pll`): 21 công thức, một lần nhìn.
5. Sau đó: full OLL (57 công thức, có sẵn trong tab Công thức), 41 ca F2L, color neutral (`--cross R` …).

## Cách gia sư nhận diện trường hợp

Người chơi nhìn hình mẫu nhãn dán. Gia sư thì "thử và kiểm tra": với mỗi cách chỉnh
mặt U (AUF) và mỗi công thức trong bộ, áp dụng thử và hỏi *vị từ đích* của giai đoạn.
Tối đa 4 × 21 lần thử, không cần luật nhận diện viết tay và **không thể nhận diện
sai**. Mỗi trường hợp được in kèm hình nhìn từ trên (mặt U và hàng trên của 4 mặt bên),
đã xoay sẵn đúng vị trí mà công thức yêu cầu.

## Thư viện công thức: đủ C, F, O, P

Tab **Công thức** trong web app xếp theo đúng thứ tự CFOP, mỗi ca có hình, gợi ý nhận
diện, nút "Đặt ca này" (khối 3D chuyển sang ca đó) và "Thực hiện":

| Giai đoạn | Bộ | Số ca | Hình |
|---|---|---|---|
| Cross | đưa một cạnh trắng về chỗ, giữ ba cạnh kia | 17 | khối trải phẳng (cạnh có thể nằm ở mặt nào cũng được) |
| F2L | cặp trước-phải ở mọi vị trí | 41 | khối nhìn từ góc trước-phải; tầng trên tô xám |
| OLL | 2 bước (3 + 7), đủ 57 | 67 | nhìn từ trên |
| PLL | 2 bước (2 + 4), đủ 21 | 27 | nhìn từ trên |

Cross và F2L vốn làm bằng trực giác, nên công thức của chúng **do máy tìm**, không chép:
với mỗi ca, IDA* liệt kê mọi lời giải ngắn nhất (và dài hơn tối đa 2 nước) chỉ dùng
R, U, F, rồi chọn lời giải dễ cho ngón tay nhất (phạt F, phạt nước 180°). Mỗi ca được
xét sai khác một nước U trước công thức, nên 4 × 3 + 3 vị trí góc nhân 4 × 2 + 2 vị trí
cạnh, trừ ca đã xong, chia theo U còn đúng 41 ca. Số thứ tự F2L là của gia sư (xếp
theo nhóm: cả hai ở tầng trên / cạnh trong khe / góc trong khe / cả hai trong khe), khác
bảng đánh số trên mạng. OLL thì đánh số như mọi bảng (OLL 1–57) và chia nhóm theo hình
các ô vàng (chấm, chữ L, chữ I, con cá, tia chớp...).

Hình của mỗi ca chính là *nghịch đảo của công thức áp vào khối đã giải* — nên hình
không bao giờ lệch với công thức. Phần mà giai đoạn không quan tâm được tô xám
(`api.picture`): F2L xám các mảnh có màu vàng, Cross chỉ giữ tâm và các cạnh trắng.

## Công thức chép từ trí nhớ có thể sai — nên chúng được test

`tests/test_cfop_algorithms.py` kiểm tra *tính chất* thay vì tin văn bản:

* mọi công thức OLL/PLL giữ nguyên F2L; mọi PLL không đổi hướng mảnh;
* 21 PLL là 21 trường hợp khác nhau; 57 OLL là 57 hình khác nhau;
* mỗi ca F2L giữ cross và ba khe kia; mỗi ca Cross giữ ba cạnh cross kia;
* **vét cạn**: cả 216 trạng thái định hướng và 288 trạng thái hoán vị lớp cuối đều giải
  được bởi bộ công thức tương ứng (OLL đủ 57: một lần nhìn); cả 149 cách đặt cặp
  trước-phải đều có ca F2L giải được; mọi vị trí của cạnh trắng-xanh lá ngoài đáy đều
  có ca Cross.

## Gợi ý khi đang giải dở

```bash
rubik hint "R U R' U' F2 D"          # giai đoạn hiện tại + bước CFOP tiếp + lời giải ngắn nhất
rubik hint --facelets <54 ký tự>      # nhập khối thật đang cầm trên tay
```

Gợi ý có hai góc nhìn: **máy** (lời giải ngắn nhất, có chứng minh tối ưu nếu gần đích)
và **thầy giáo** (bước tiếp theo của phương pháp — điều làm bạn giỏi lên).
