# 08 — API & Giao diện

Backend: `backend/src/server.js` · Frontend: `frontend/src/{App.jsx,api.js,i18n.js}`

## 1. Hợp đồng REST

> **Xác thực & giới hạn:** khi `API_KEY` được cấu hình (bắt buộc với
> `NODE_ENV=production`), mọi route `/api` trừ `/api/health` yêu cầu header
> `X-API-Key`; sai key → `401`. Các route `/api/demo/*` chỉ tồn tại khi
> `ENABLE_DEMO_ROUTES` bật (mặc định: chỉ ở development) → `404` nếu tắt.
> Tham số `date` phải là `YYYY-MM-DD`, `status`/`type` phải thuộc tập cho phép,
> `ids`/`assetIds` tối đa 100 phần tử — sai định dạng trả `400`.

### Nạp dữ liệu & demo
| Method | Đường dẫn | Mô tả |
|--------|-----------|-------|
| `POST` | `/api/movements/ingest` | Nhận mảng log từ đầu đọc → phát vào Kafka |
| `POST` | `/api/demo/simulate` | Phát bộ log mẫu có sẵn |
| `POST` | `/api/demo/generate?count=N` | Sinh N kịch bản ngẫu nhiên + purpose event kèm theo |
| `POST` | `/api/demo/anomaly` | Bơm log bất thường (xuất trùng / thẻ lạ / trả không cặp) |
| `GET` | `/api/movements/count` | Đếm log thô — để thấy dữ liệu đang chảy vào |

### Engine
| Method | Đường dẫn | Mô tả |
|--------|-----------|-------|
| `POST` | `/api/grouping/run?date=` | **Chạy pipeline** → trả `{ activities, stats }` |

### Duyệt hoạt động
| Method | Đường dẫn | Mô tả |
|--------|-----------|-------|
| `GET` | `/api/activities?date=&status=` | Danh sách hoạt động kèm item |
| `GET` | `/api/activities/:id` | Chi tiết một hoạt động |
| `POST` | `/api/activities/:id/confirm` | Duyệt (body `{ type }` để ghi đè loại) |
| `POST` | `/api/activities/:id/reject` | Từ chối |
| `POST` | `/api/activities/:id/split` | Tách các `assetIds` sang hoạt động mới |
| `POST` | `/api/activities/merge` | Gộp nhiều `ids` vào id đầu tiên |
| `POST` | `/api/activities/:id/skip-item` | Bỏ item thẻ lạ khỏi hoạt động |

### Kho & thiết bị
| Method | Đường dẫn | Mô tả |
|--------|-----------|-------|
| `GET` | `/api/inventory?date=` | Tồn theo UPN + tổng |
| `GET` | `/api/assets?q=&status=&page=&pageSize=` | Danh mục thiết bị, phân trang server-side |
| `GET` | `/api/assets/:ref` | Chi tiết thiết bị + lịch sử chuyển động |
| `GET` | `/api/movements/outstanding?date=` | Danh sách chưa trả |
| `GET` | `/api/summary?date=` | Thẻ số tổng quan |

### Nghiệp vụ & ngoại lệ
| Method | Đường dẫn | Mô tả |
|--------|-----------|-------|
| `GET` | `/api/purpose-events?date=` | Phiếu + đối soát kỳ vọng/thực quét |
| `GET` | `/api/exceptions` | Ngoại lệ **chưa xử lý** |
| `POST` | `/api/exceptions/resolve` | `{ sig, action }` → đánh dấu đã xử lý |
| `POST` | `/api/exceptions/register` | Đăng ký thẻ lạ vào danh mục asset |

## 2. Quy ước API

- **Phong cách:** REST theo tài nguyên; động từ nghiệp vụ là sub-resource
  (`/confirm`, `/split`) chứ không nhét vào body.
- **Lọc:** query string, tuỳ chọn, `null` = không lọc — khớp với thế
  `($1::type IS NULL OR ...)` trong SQL.
- **Lỗi:** `{ error: "thông điệp" }` với `400` (đầu vào sai) / `404` (không tìm
  thấy) / `500` (bọc bởi helper `wrap()`).
- **Thời gian:** chuỗi ISO-8601 UTC. `activity_date` là chuỗi `YYYY-MM-DD` thuần.
- **Đặt tên:** DB dùng `snake_case`, API dùng `camelCase`; chuyển đổi bằng bí danh
  cột SQL (`rfid_tag AS "rfidTag"`) — không có tầng map trung gian.

## 3. Luồng giao diện

```
┌── Thanh pipeline ───────────────────────────────────────────────┐
│ ① Giả lập đầu đọc RFID   →   ② Chạy nhóm tự động                │
│    (n log thô)                  (n hoạt động)                    │
│ [Tạo hoạt động demo]  [Tạo tình huống lỗi]                       │
└─────────────────────────────────────────────────────────────────┘
┌── ⚠ 3 ngoại lệ cần xử lý                    [Xem & xử lý →] ────┐
└─────────────────────────────────────────────────────────────────┘
┌── Thẻ số: Log thô · Hoạt động · Chờ duyệt · Đã duyệt · Chưa trả ┐
└─────────────────────────────────────────────────────────────────┘
┌── Tồn kho theo UPN ─────────────────────────────────────────────┐
┌── Đối soát phiếu (kỳ vọng vs thực quét) ────────────────────────┐
┌── ⭐ HOẠT ĐỘNG CẦN DUYỆT ───────────────────────────────────────┐
│  ┌───────────────────────────────────────────────────────────┐  │
│  │ Rental          98%   🔗 từ SO-8842                        │  │
│  │ UPN 100000000002 · Gate A · 2026-07-23                     │  │
│  │  ▸ Sony A7 III #2   ra 08:15 → trả 12:30  (255 phút)       │  │
│  │  ▸ Đèn LED 300W     ra 08:16 → chưa trả                    │  │
│  │ [Duyệt ▾]  [Từ chối]  [Tách]                               │  │
│  └───────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
┌── Chưa trả ─────────────────────────────────────────────────────┐
┌── Danh sách thiết bị (tìm kiếm + phân trang) ───────────────────┐
```

## 4. Chi tiết giao diện đáng chú ý

### 4.1 Badge nguồn loại hoạt động
`🔗 từ SO-8842` (nối phiếu) vs `⚙ gợi ý theo rule` (engine đoán). Người duyệt biết
ngay cái nào cần soi kỹ — không phải suy ra từ con số confidence.

### 4.2 Thẻ hoạt động có thẻ lạ
Viền đỏ + banner "Có 2 thẻ lạ — phải đăng ký hoặc bỏ qua trước khi duyệt". Nút
Duyệt bị vô hiệu hoá, nút Tách bị ẩn. Mỗi item lạ có form đăng ký ngay tại chỗ.

### 4.3 Chờ dữ liệu ổn định (burst-settle)
Ingest là **bất đồng bộ** (HTTP → Kafka → consumer → DB). Bấm "Chạy nhóm tự động"
ngay sau khi bơm log sẽ xử lý dữ liệu chưa về đủ.

```js
async function waitForLogs(before) {
  let last = before, stable = 0;
  for (let i = 0; i < 30; i++) {
    await sleep(300);
    const { count } = await api.rawCount();
    if (count > last) { last = count; stable = 0; } else { stable += 1; }
    if (count > before && stable >= 3) return;     // đã có log mới VÀ đã lặng 3 nhịp
    if (count === before && i >= 8) return;        // hết giờ chờ
  }
}
```

Không chỉ chờ "có log mới về" — mà chờ **dòng chảy lặng đi**. Trước đây chỉ chờ log
đầu tiên nên grouping chạy trên dữ liệu một phần và ngoại lệ không hiện lên. Đây là
đặc thù của giao diện demo; hệ thống thật sẽ chạy grouping theo lịch hoặc theo sự
kiện.

### 4.4 Đa ngôn ngữ
Từ điển gọn nhẹ trong `i18n.js`, có nội suy `{n}`. Việt / Anh. Không dùng thư viện —
một object và một hàm `makeT(lang)`.

## 5. Giới hạn hiện tại

| Giới hạn | Ghi chú |
|----------|---------|
| Không xác thực | Chưa có `user_id` trên `activity_feedback`; production cần |
| Không phân trang cho activity | Số lượng nhỏ trong MVP |
| Không realtime | UI hỏi lại (poll) sau mỗi hành động; production dùng SSE/WebSocket |
| Không optimistic locking | Hai người duyệt cùng lúc thì người cuối thắng |
