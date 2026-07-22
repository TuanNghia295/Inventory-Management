# Phân tích mâu thuẫn giữa 3 file tài liệu

So sánh: **`Describle.md`** (mô tả nghiệp vụ gốc) ⟷ **`Requirement.md`** (đề bài) ⟷ **`Dataset.md`** (dữ liệu mẫu tham khảo cho DB).

> **Kết luận nhanh:** `Describle.md` mô tả một hệ thống **UPN-centric** (hệ thống thật của công ty), trong khi `Requirement.md` + `Dataset.md` mô tả một mô hình **session-centric** (bài test đã đơn giản hoá). Dữ liệu mẫu trong `Dataset.md` **không đủ trường** để hiện thực hoá mô hình trong `Describle.md`.

---

## Bảng tổng hợp mâu thuẫn

| # | Khía cạnh | `Describle.md` | `Requirement.md` | `Dataset.md` | Mức độ |
|---|-----------|----------------|------------------|--------------|--------|
| 1 | **Tiêu chí group** | Group by **UPN + Date** (và Asset + Activity + Date) | Group theo phiên (không nêu cụ thể) | Group theo **thời gian + cổng** (log gần nhau → 1 activity) | 🔴 Cao |
| 2 | **Trường UPN** | UPN = mã 12 số, **1 UPN → nhiều Product → nhiều Asset** | Không nhắc | **Không có cột UPN**; 1 RFID Tag = 1 Asset | 🔴 Cao |
| 3 | **Direction** | **IN / OUT / RETURN** (3 trạng thái) | Không nêu rõ | Chỉ **IN / OUT** (không có RETURN) | 🟠 Trung bình |
| 4 | **Kiến trúc cổng** | **2 cổng OUT + 1 cổng IN** | Không nêu | **Gate A / Gate B** đều dùng cho cả OUT lẫn IN | 🟠 Trung bình |
| 5 | **"OUT" là gì?** | OUT là một **activity type** (user verify "OUT" hay "Training") | OUT là direction | OUT là direction; activity type riêng biệt | 🟠 Trung bình |
| 6 | **Activity types** | OUT / Training… (trộn direction + business) | Rental / Training / Maintenance / Internal Usage / Other | 5 loại business (giống Requirement) | 🟠 Trung bình |
| 7 | **Quy mô log/ngày** | Không nêu | "hàng chục nghìn" — nhưng mục Scalability hỏi "hàng triệu" | Không nêu | 🟡 Thấp |

---

## Chi tiết từng mâu thuẫn

### 1 & 2. Group by UPN vs. group theo thời gian/cổng — và Dataset thiếu UPN ⬅️ mâu thuẫn nặng nhất

**`Describle.md` (dòng 16–17):**
> Group By UPN, group by date... Group theo Asset, Activity và theo date.
> Ví dụ: Tại ngày 21/7, UPN A có 2 Product 2 asset có activities là OUT, User sẽ Verify hoạt động là OUT hoặc Training.

→ Tiêu chí group **cốt lõi là UPN**. Mô hình phân tầng: **UPN (iPhone, 12 số) → nhiều Product → nhiều Asset**.

**`Dataset.md` (dòng 3–14):** bảng Asset chỉ có `Asset ID | RFID Tag | Asset Name | Category`.
Bảng Movement Logs chỉ có `Time | RFID Tag | Asset | Direction | Gate`.

→ **Không có bất kỳ cột UPN / Product nào.** Mỗi RFID Tag ứng với đúng 1 Asset. Grouping trong Dataset (qua các Edge Case) hoàn toàn dựa trên **thời gian + cổng** (VD Edge Case 3 "Late Join", Edge Case 4 "Different Gates").

**Hệ quả:** Với dữ liệu mẫu hiện tại, **không thể "group by UPN"** vì trường này không tồn tại. Hai file mô tả hai mô hình group khác nhau về bản chất.

---

### 3 & 4. IN/OUT/RETURN + "2 OUT/1 IN" vs. chỉ IN/OUT + Gate A/B hai chiều

**`Describle.md` (dòng 14, 19):**
> Hệ thống đang bao gồm 2 Cổng Out và 1 Cổng IN.
> Tracking theo từng loại Activity: IN, OUT và Return. Return có nghĩa là IN (mượn đồ xong trả lại thì là Return).

**`Dataset.md`:** chỉ dùng 2 giá trị direction là `OUT` và `IN` (không có `RETURN`), và cả hai gate đều song hướng:

| Time | Tag | Direction | Gate |
|------|-----|-----------|------|
| 08:00:01 | TAG0001 | **OUT** | Gate A |
| 13:10:15 | TAG0001 | **IN** | Gate A |

→ Gate A vừa OUT vừa IN ⟹ trái với kiến trúc "2 cổng OUT + 1 cổng IN". Và khái niệm **RETURN** (khác IN về mặt logic — phải ghép với một OUT trước đó) hoàn toàn vắng mặt trong dữ liệu mẫu.

---

### 5 & 6. "OUT" là activity type hay direction?

**`Describle.md` (dòng 17):** "...activities là OUT, User sẽ Verify hoạt động là **OUT hoặc Training**"
→ Coi **OUT như một loại activity** đứng ngang hàng với Training.

**`Requirement.md` (dòng 11–15) & `Dataset.md` (dòng 20–24):** Activity type chỉ gồm:
`Rental / Training / Maintenance / Internal Usage / Other`
→ IN/OUT là **direction**, không phải activity type. Expected Output (Dataset dòng 123–148) không bao giờ gán type = "OUT".

**✅ Giả định thống nhất (đã chốt):**
Activity type **KHÔNG suy ra từ direction**. Chúng đến từ **một dataset/hệ thống nghiệp vụ khác** — các **event có mục đích** (đơn thuê / Rental, yêu cầu dùng nội bộ / Internal Usage, lịch Training, phiếu Maintenance…).

- Direction (IN / OUT / RETURN) chỉ mô tả **chuyển động vật lý** qua cổng.
- Trong số các event IN/OUT khỏi inventory, **một số** được **gắn (link)** với một business event mang mục đích.
- Pipeline sẽ **ghép** cụm movement (theo UPN + Date) với event nghiệp vụ tương ứng để **đề xuất** activity type; những cụm không match event → gợi ý theo rule/`Other` để user verify.

→ Điều này giải quyết mâu thuẫn: "OUT" là **direction**, còn Rental/Training/… là **type đến từ nguồn ngoài** được link vào. Ta mô phỏng thêm một "purpose event" dataset trong MVP để phản ánh mô hình này.

---

### 7. Quy mô log/ngày (nhỏ)

- `Requirement.md` (dòng 9): "mỗi ngày có **hàng chục nghìn** movement log".
- `Requirement.md` (dòng 69, mục Scalability): "Nếu hệ thống xử lý **hàng triệu** movement logs mỗi ngày...".

→ Lệch một bậc độ lớn giữa phần mô tả hiện trạng và phần đặt câu hỏi mở rộng.

---

## Ảnh hưởng tới MVP hiện tại

MVP đang **trộn cả hai mô hình**:
- Dùng **UPN 12 số** (theo `Describle`) ✔
- Nhưng lại **group theo phiên thời gian/cổng** và **5 activity type** (theo `Dataset`) ✔

→ Cần thống nhất một mô hình chuẩn để căn chỉnh cả docs lẫn code.

---

## Khuyến nghị: chuẩn hoá theo `Describle.md` (UPN-centric)

Vì `Describle.md` phản ánh **hệ thống thật của công ty**, đề xuất lấy nó làm nguồn chuẩn và **bổ sung Dataset** cho khớp:

1. **Thêm trường `UPN` (12 số)** vào bảng Asset/Movement Log; thêm tầng **Product** (UPN → nhiều Product → nhiều Asset).
2. **Thêm direction `RETURN`** (ghép với một OUT trước đó — khác IN thuần).
3. **Chuẩn hoá cổng**: 2 gate OUT + 1 gate IN (hoặc ghi rõ mapping gate ↔ hướng).
4. **Tách bạch** *direction* (IN/OUT/RETURN) khỏi *activity type* (Rental/Training/Maintenance/Internal Usage/Other) — bỏ cách coi "OUT" là một activity type. **Activity type đến từ một dataset "purpose event" riêng** (đơn thuê, yêu cầu nội bộ, lịch training…) được **link** với cụm movement; pipeline ghép movement ↔ event để đề xuất type.
5. **Tiêu chí group chính thức**: `UPN + Date` (+ tinh chỉnh theo phiên thời gian/cổng như tie-breaker).
6. Thống nhất quy mô: mô tả "hàng chục nghìn/ngày", mở rộng "hàng triệu/ngày".
