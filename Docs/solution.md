# RFID Movement Auto Grouping — Phân tích & Các bước xử lý

> Tài liệu này phân tích yêu cầu từ `Describle.md`, `Requirement.md`, `Dataset.md`
> và trình bày giải pháp + **pipeline các bước xử lý** để tự động nhóm movement log
> thành Activity, đề xuất loại hoạt động, cho nhân viên Review & Confirm.

---

## 1. Tóm tắt bài toán

- **Input:** Hàng chục nghìn → hàng triệu `Movement Log` mỗi ngày. Mỗi log gồm:
  `(Time, RFID Tag → Asset, Direction, Gate)`.
- **Vấn đề:** Nhân viên phải xem từng log và tự gán vào Activity → tốn thời gian, dễ sai.
- **Mục tiêu:** Hệ thống tự **group** log thành các Activity, **suggest** loại
  (Rental / Training / Maintenance / Internal Usage / Other) kèm **confidence %**,
  người dùng chỉ **Review → Confirm → Edit**.

### 1.1. Cách dự án đang tracking hiện tại (làm rõ)

- Dự án hiện **tracking theo từng loại Activity gồm 3 trạng thái: `IN`, `OUT`, `RETURN`.**
  - `OUT` — món đồ được mang ra ngoài (ví dụ: cho mượn).
  - `RETURN` — món đồ **được trả lại** sau khi đã `OUT`. Về mặt vật lý, hàng đi vào kho
    nên **giống hướng của `IN`** — vì vậy trước đó ghi *"Return = IN"*.
  - **Lưu ý về logic:** `RETURN` và `IN` **KHÁC nhau về mặt nghiệp vụ** dù cùng hướng đi vào:
    - `IN` = hàng vào kho **không gắn với một lần OUT trước đó** (vd nhập hàng mới, hàng lần đầu vào).
    - `RETURN` = hàng vào kho để **đóng (close) một lần OUT trước đó** → nó luôn phải
      ghép cặp với một `OUT` đang mở (open movement). Đây là điểm khác biệt quan trọng
      khi ghép cặp ở bước xử lý B3.

### 1.2. Cách dự án đang Group hiện tại (làm rõ)

- Dự án hiện **group theo `Asset` + `Activity` + `Date`** (không chỉ theo cặp IN/OUT thuần).
- **Ví dụ:** Tại ngày **21/7**, **UPN A** có **2 Product / 2 Asset** cùng có activity là `OUT`
  → hệ thống gom thành một nhóm, và **User sẽ Verify** hoạt động đó là `OUT` hay `Training`
  (tức: hệ thống đề xuất loại, người dùng xác nhận / chỉnh lại).
- Như vậy chiều **group by date** vẫn được giữ; auto-grouping bổ sung thêm việc **gợi ý
  loại Activity + confidence** trên mỗi nhóm để user chỉ Review & Confirm.

- **Bối cảnh mở rộng:** Lấn sân sang OMS; hạ tầng gồm 2 Cổng OUT + 1 Cổng IN;
  1 UPN (mã định danh) có thể gắn nhiều product.

---

## 2. Business Analysis

### 2.1. Nên group theo tiêu chí nào?

Nhóm log dựa trên giả định: **các asset di chuyển cùng nhau trong một khoảng thời gian
ngắn, qua cùng khu vực, thường thuộc cùng một hoạt động.**

| Tiêu chí | Vai trò | Ghi chú |
|---|---|---|
| **Thời gian (time proximity)** | Chính | Các log cách nhau < ngưỡng gap (vd 5–15 phút) → cùng session |
| **Direction (OUT/IN)** | Chính | Một activity = 1 lượt OUT (mượn/mang đi) + 1 lượt IN (trả về) |
| **Gate / Zone** | Phụ | Cùng gate → khả năng cùng activity cao hơn |
| **Asset Category** | Phụ (suggest type) | Camera+Tripod+Light+Mic → Rental; Laptop+Projector → Internal/Training |
| **Người thực hiện (Operator/UPN)** | Bổ sung (cần thêm) | Ai quét thẻ ra vào — tăng độ chính xác lớn |
| **Lịch sử (historical pattern)** | Bổ sung | Combo asset đã từng được confirm là gì |

### 2.2. Thông tin cần bổ sung (hiện dataset chưa có)

1. **Operator / User ID** tại thời điểm quét (badge người mang đồ ra/vào).
2. **Request / Booking reference** (nếu đã có phiếu mượn / rental order) → map trực tiếp.
3. **Zone / Location** chi tiết hơn Gate (kho A, phòng training…).
4. **Asset metadata mở rộng:** giá trị, trạng thái (available/reserved/issued), owner team.
5. **Reader ID + tín hiệu RSSI** để lọc duplicate và phát hiện reader lỗi.
6. **Expected duration** theo loại activity (Rental thường nhiều ngày, Training trong ngày).

---

## 3. Solution Design — Cách tiếp cận

Đề xuất **Hybrid: Rule-based (lõi) + Scoring/ML (đề xuất type & confidence)**.
Giai đoạn MVP dùng rule-based; về sau bổ sung ML học từ dữ liệu đã confirm.

- **Rule-based** — Ưu: minh bạch, dễ giải thích, không cần data train, deterministic.
  Nhược: cứng nhắc, phải maintain rule khi phát sinh scenario mới.
- **ML/Clustering** — Ưu: tự học pattern, thích nghi; đề xuất type tốt hơn khi có lịch sử.
  Nhược: cần dữ liệu đã gán nhãn (từ các lần Confirm), khó giải thích, cold-start.
- **Hybrid (chọn):** Rule để **gom nhóm** (grouping) + Model điểm số để **gán type + confidence**.
  Feedback loop: mỗi lần user Confirm/Edit → làm training data cải thiện suggestion.

---

## 4. CÁC BƯỚC XỬ LÝ (Processing Pipeline)

Đây là phần trọng tâm — pipeline từ raw log → Activity đề xuất.

```
Raw Movement Logs
   │
   ▼
[B1] Ingestion & Normalize
   │
   ▼
[B2] Deduplication (lọc duplicate reads)
   │
   ▼
[B3] Pairing IN/OUT (ghép cặp ra–vào theo asset)
   │
   ▼
[B4] Sessionization / Clustering (gom theo time + gate)
   │
   ▼
[B5] Activity Type Suggestion + Confidence
   │
   ▼
[B6] Edge-case Resolution (missing IN, cross-day, late join…)
   │
   ▼
[B7] Persist "Draft Activity" → chờ Review
   │
   ▼
[B8] Human Review → Confirm / Edit
   │
   ▼
[B9] Feedback loop (cập nhật model + rule stats)
```

### B1 — Ingestion & Normalize
- Nhận log từ RFID Reader (batch/stream), chuẩn hóa timestamp về UTC.
- Map `RFID Tag → Asset (Asset ID, Name, Category)` qua bảng master.
- Validate: tag không tồn tại → đưa vào hàng "unknown tag" để xử lý riêng.

### B2 — Deduplication (Edge Case 1)
- **Quy tắc:** với cùng `(tag, direction, gate)`, các read cách nhau
  **≤ N giây** (vd 5s) được coi là **một** event → giữ read đầu tiên, gộp phần còn lại.
- Kỹ thuật: debounce theo cửa sổ thời gian; có thể dùng RSSI/reader để chắc chắn.
- Kết quả: mỗi asset chỉ còn 1 event OUT / 1 event IN cho mỗi lần di chuyển thực.

### B3 — Pairing OUT ↔ RETURN
- Phân biệt 3 trạng thái `IN` / `OUT` / `RETURN` (xem mục 1.1):
  - `OUT` mở ra một **open movement** cho asset.
  - `RETURN` **đóng** open movement gần nhất của chính asset đó → tạo cặp hoàn chỉnh.
  - `IN` (nhập mới, không gắn OUT trước) **không** đóng cặp — xử lý như sự kiện nhập kho độc lập.
- Sinh ra **Movement Pair** = `{asset, out_time, out_gate, return_time, return_gate, duration}`.
- Nếu `OUT` chưa có `RETURN` → **open movement** (xử lý ở B6 — Missing IN/RETURN).
- Nếu gặp `RETURN` mà không tìm thấy `OUT` mở tương ứng → flag "orphan return" để review.

### B4 — Sessionization / Clustering (Edge Case 3 & 4)
- Sắp xếp các event OUT theo thời gian. Bắt đầu một **cluster** mới, tiếp tục gom
  asset vào cluster nếu **gap thời gian với event trước ≤ ngưỡng** (vd 15 phút)
  **và** cùng/liền kề gate.
- **Late Join (EC3):** HDMI Cable OUT sau 32 phút vượt ngưỡng gap → tách activity riêng
  (hoặc gợi ý "có thể thuộc Activity #1" với confidence thấp để user quyết).
- **Different Gates (EC4):** khác gate → giảm điểm cùng-nhóm; cần thêm Operator/Request để
  quyết định. Mặc định: khác gate + khác thời điểm → tách nhóm.
- Output: mỗi cluster = một **Draft Activity** chứa danh sách asset.

### B5 — Activity Type Suggestion + Confidence
- Chấm điểm mỗi cluster cho từng loại Activity dựa trên:
  - Thành phần **Category** (Camera/Tripod/Light/Mic → Rental; Laptop/Projector → Internal/Training).
  - **Duration** (ngắn trong ngày → Training/Internal; nhiều ngày → Rental).
  - **Gate/Zone**, và **historical pattern** của combo asset đã confirm trước đó.
- `confidence = softmax(score theo type)` → chọn type điểm cao nhất + %.
- Ví dụ output khớp Dataset: Activity#1 Rental 96%, Activity#2 Internal Usage 89%, Activity#3 Training 92%.

### B6 — Edge-case Resolution
| Edge case | Cách xử lý |
|---|---|
| **Duplicate reads (EC1)** | Đã lọc ở B2 (debounce theo tag+gate+time). |
| **Missing IN (EC2)** | Movement để **Open / Outstanding**, đánh dấu "chưa trả"; cảnh báo nếu quá SLA; carry-over sang ngày sau. |
| **Late Join (EC3)** | Gap > ngưỡng → tách nhóm; hoặc gợi ý ghép với confidence thấp. |
| **Different Gates (EC4)** | Trừ điểm cùng-nhóm; cần Operator/Request để xác nhận. |
| **Cross-day (EC5)** | Activity gắn theo **Movement Pair**, không giới hạn 1 ngày; group by "activity session" thay vì by-date thuần. Vẫn hiển thị được theo ngày. |
| **Reader lỗi** | Phát hiện gap tín hiệu bất thường / read trùng liên tục → flag, không tự xóa dữ liệu. |
| **Hộp 100 asset nhiều UPN, trạng thái khác nhau** | Reconcile với trạng thái asset (đã có request / đã nhập / đã xuất): asset đã có phiếu → gán theo phiếu; còn lại mới đưa vào suggestion. |

### B7 — Persist Draft Activity
- Lưu cluster + type đề xuất + confidence + danh sách log nguồn vào DB (status = `PENDING_REVIEW`).

### B8 — Human Review → Confirm / Edit
- UI hiển thị danh sách Draft Activity thay vì hàng trăm log.
- User: **Confirm** (chốt), **Edit** (đổi type, thêm/bớt asset, tách/gộp activity), hoặc **Reject**.

### B9 — Feedback Loop
- Mỗi Confirm/Edit ghi lại làm nhãn → cập nhật thống kê rule + train lại model gợi ý type.
- Theo thời gian, confidence tăng, số lần phải Edit giảm.

---

## 5. Database Design (rút gọn)

```
assets(id, rfid_tag, name, category, status, ...)
gates(id, name, type[IN|OUT], zone_id)
movement_logs(id, tag, asset_id, direction, gate_id, ts, reader_id, rssi, is_duplicate, dedup_group_id)
movement_pairs(id, asset_id, out_log_id, in_log_id, out_ts, in_ts, duration, status[OPEN|CLOSED])
activities(id, date, type_suggested, type_confirmed, confidence, status[PENDING|CONFIRMED|REJECTED], operator_id, request_ref)
activity_items(id, activity_id, asset_id, movement_pair_id)
activity_feedback(id, activity_id, old_type, new_type, action, user_id, ts)  -- training data
activity_types(id, name)  -- Rental, Training, Maintenance, Internal Usage, Other
```

---

## 6. API Design (chính)

| Method | Endpoint | Mục đích |
|---|---|---|
| `POST` | `/api/movements/ingest` | Nhận batch log từ reader |
| `POST` | `/api/grouping/run` | Chạy pipeline B2–B7 cho một khoảng thời gian |
| `GET` | `/api/activities?date=&status=` | Danh sách Draft Activity để review |
| `GET` | `/api/activities/:id` | Chi tiết activity + log nguồn |
| `POST` | `/api/activities/:id/confirm` | Confirm (kèm type nếu chỉnh) |
| `PATCH` | `/api/activities/:id` | Edit: đổi type, thêm/bớt asset, split/merge |
| `POST` | `/api/activities/:id/reject` | Reject |
| `GET` | `/api/movements/outstanding` | Asset chưa trả (missing IN) |

---

## 7. UI / Wireframe (mô tả)

```
┌───────────────────────────────────────────────┐
│  Activities to Review        [Date: 21/07] ▼   │
├───────────────────────────────────────────────┤
│  ▸ Activity #1   Rental        96%   [Confirm] │
│      Camera Sony FX3, Tripod, LED, Mic         │
│      OUT 08:00 Gate A → IN 13:10 Gate A         │
│      [Edit type] [Split] [Reject]              │
│  ▸ Activity #2   Internal Usage 89%  [Confirm] │
│      Laptop Dell XPS, Projector Epson          │
│  ▸ Activity #3   Training       92%  [Confirm] │
│  ⚠ Outstanding: Monitor Dell 27 (OUT, no IN)   │
└───────────────────────────────────────────────┘
```
- Danh sách card gấp/mở; badge confidence màu (xanh cao / vàng thấp).
- Bulk action: "Confirm all > 90%".

---

## 8. Scalability (hàng triệu log/ngày)

- **Ingestion:** message queue (Kafka) + consumer; ghi log dạng append-only.
- **Xử lý:** stream/micro-batch theo cửa sổ thời gian; dedup & sessionization stateful
  (theo tag/gate) — song song hóa theo **partition = gate/zone**.
- **Storage:** partition `movement_logs` theo ngày; index `(tag, ts)`, `(gate, ts)`;
  dữ liệu cũ chuyển sang cold storage.
- **Grouping job:** chạy incremental theo cửa sổ, không quét lại toàn bộ.
- **Serving:** Draft Activity lưu bảng nhỏ đã tổng hợp → UI nhanh, không đọc raw log.
- **Cache** kết quả suggestion; model gợi ý type chạy async, không chặn ingest.

---

## 9. Khuyến nghị lộ trình MVP (React + NodeJS)

1. Backend NodeJS: ingest dataset mẫu → chạy pipeline B2–B5 (rule-based) → xuất Draft Activity.
2. Web React: màn Review hiển thị Activity + confidence, nút Confirm/Edit.
3. Xử lý đủ 5 edge case trong Dataset.md để demo.
4. Ghi feedback khi Confirm/Edit → chuẩn bị cho ML giai đoạn sau.
```

*Tài liệu phục vụ mục tiêu: xây Sample MVP demo trên Web.*
