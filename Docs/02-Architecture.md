# 02 — Kiến trúc hệ thống

## 1. Sơ đồ khối

```
┌──────────────┐   HTTP    ┌──────────────────────────────────────────────┐
│ Đầu đọc RFID │──────────▶│  POST /api/movements/ingest                  │
│  (giả lập)   │           │  producer.js  ── key = gate ──▶ Kafka         │
└──────────────┘           └──────────────────────────────────────────────┘
                                              │
                                     topic: movement-logs
                                     (partition theo gate)
                                              │
                           ┌──────────────────▼──────────────────┐
                           │ consumer.js (in-process, group      │
                           │ "rfid-grouping", fromBeginning)     │
                           │   insertLog() — idempotent          │
                           └──────────────────┬──────────────────┘
                                              ▼
   ┌───────────────────────────────── PostgreSQL ─────────────────────────────┐
   │ TẦNG THÔ      movement_log (ingest_key UNIQUE)                           │
   │ TẦNG CHUẨN    asset · upn · gate · purpose_event                         │
   │ TẦNG DẪN XUẤT activity · activity_item · movement_exception              │
   └──────────────────────────────────┬──────────────────────────────────────┘
                                      │  POST /api/grouping/run
                                      ▼
   ┌────────────────── AUTO GROUPING ENGINE (thuần hàm, in-memory) ───────────┐
   │  B2 dedup → B3 pairing → B4 sessionize → B4.5 linkPurpose → B5 rule      │
   │  (song song: detectExceptions)                                           │
   └──────────────────────────────────┬──────────────────────────────────────┘
                                      ▼  saveGrouping()  (ghi lại Postgres)
   ┌──────────────────────── REST API (Express) ─────────────────────────────┐
   └──────────────────────────────────┬──────────────────────────────────────┘
                                      ▼
                      React + Vite — màn hình duyệt hoạt động
```

## 2. Nguyên tắc thiết kế

### 2.1 Engine là hàm thuần (pure function)

```js
runPipeline(rawLogs, purposeEvents, assetByTag) → { activities, outstanding, exceptions, stats }
```

Không I/O, không truy vấn DB, không phụ thuộc thời gian hệ thống.

**Vì sao quan trọng:**
- Test được toàn bộ logic nghiệp vụ mà **không cần Docker/Postgres/Kafka**
  (`backend/test/scenarios.test.js` chạy bằng `node --test`, không mock).
- **Tất định**: cùng input → cùng output. Chạy lại pipeline bao nhiêu lần cũng ra
  cùng kết quả — nền tảng cho tính năng replay ([05](05-Kafka-Streaming.md)).
- Thay engine (sang ML) chỉ cần giữ nguyên chữ ký hàm.

### 2.2 Tách 3 tầng dữ liệu

| Tầng | Bảng | Tính chất |
|------|------|-----------|
| **Thô** | `movement_log` | Append-only, **không bao giờ sửa/xoá**. Nguồn sự thật |
| **Chuẩn** | `asset`, `upn`, `purpose_event` | Dữ liệu master, thay đổi chậm |
| **Dẫn xuất** | `activity`, `activity_item`, `movement_exception` | **Tái tạo được** từ tầng thô |

Hệ quả: mỗi lần chạy grouping, các activity `PENDING_REVIEW` bị **xoá và dựng lại**
từ log; chỉ `CONFIRMED`/`REJECTED` (quyết định của con người) được giữ làm lịch sử.

### 2.3 Human-in-the-loop

Engine **không bao giờ tự chốt**. Nó đề xuất, con người duyệt. Mọi hành động của
người dùng (`confirm`, `reject`, đổi loại) ghi vào `activity_feedback` — chính là
tập dữ liệu huấn luyện cho bản ML sau này.

### 2.4 ID theo nội dung, không theo vị trí

```js
id = `ACT-${date}-${upn}-${HHMMSS}`   // ✅
id = `ACT-${date}-${i}`               // ❌ đã từng gây bug
```

Với ID theo chỉ số, khi log mới về làm thứ tự cụm thay đổi, một cụm khác sẽ "thừa
kế" trạng thái `CONFIRMED` của cụm cũ. ID theo nội dung neo trạng thái vào **đúng
cụm logic**. Đây là lỗi thật đã phát hiện và sửa — có test hoán vị thứ tự để chặn
tái phát.

## 3. Lý do chọn công nghệ

| Thành phần | Chọn | Lý do |
|-----------|------|-------|
| Vận chuyển | **Kafka (KRaft)** | Đầu đọc phát dữ liệu theo **Burst** (100 asset qua cổng trong vài giây). Kafka hấp thụ đỉnh tải, tách nhịp việc nhận dữ liệu khỏi nhịp xử lý, và cho phép **replay** khi đổi luật |
| Lưu trữ | **PostgreSQL** | Cần `DISTINCT ON`, `LATERAL`, window function, JSONB, giao dịch. Truy vấn quan hệ chiếm phần lớn tải |
| Backend | **Node/Express (ESM)** | Tải là I/O-bound; logic engine đồng bộ và nhẹ |
| Frontend | **React + Vite** | SPA một màn hình, cần dev server proxy nhanh |
| Vận hành | **Docker Compose** | Một lệnh dựng đủ Postgres + Kafka + Kafka UI |

## 4. Module (backend)

```
src/
├── kafka/       client · producer · consumer          ← vận chuyển
├── pipeline/    dedup · pairing · sessionize          ← THUẬT TOÁN (thuần)
│                linkPurpose · suggestType · index
├── db/          pool · schema.sql · seed.sql          ← hạ tầng
├── data/        assets · sampleLogs · generate        ← dữ liệu demo
│                anomaly
├── repo.js      truy cập dữ liệu (mọi câu SQL nằm ở đây)
└── server.js    tuyến REST
```

Quy tắc: `pipeline/` **không được** import `repo.js` hay `db/`. Đây là điều kiện
giữ cho engine thuần và test được độc lập.
