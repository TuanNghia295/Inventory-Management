# 04 — Mô hình dữ liệu

Nguồn: `backend/src/db/schema.sql` · Mọi câu SQL nằm ở `backend/src/repo.js`.

## 1. Sơ đồ quan hệ

```
    upn ──1:N──▶ asset ──1:1──▶ rfid_tag
     │                              │
     │                              │ (rfid_tag)
     │                              ▼
     │                        movement_log        ← TẦNG THÔ (append-only)
     │                              │
     └──1:N──▶ purpose_event        │  runPipeline()
                    │               ▼
                    └──0:1─▶  activity ──1:N──▶ activity_item
                                    │
                                    └──1:N──▶ activity_feedback

                              movement_exception  ← độc lập, khoá theo `sig`
```

## 2. Bảng theo tầng

### Tầng thô — `movement_log`

```sql
CREATE TABLE movement_log (
  id         BIGSERIAL PRIMARY KEY,
  rfid_tag   VARCHAR(50)  NOT NULL,
  direction  VARCHAR(10)  NOT NULL,   -- IN | OUT | RETURN
  gate       VARCHAR(50),
  upn        VARCHAR(20),
  ts         TIMESTAMPTZ  NOT NULL,
  ingest_key VARCHAR(120) UNIQUE      -- idempotency: tag|gate|dir|ts
);
CREATE INDEX idx_mlog_ts     ON movement_log(ts);
CREATE INDEX idx_mlog_tag_ts ON movement_log(rfid_tag, ts);
```

**`ingest_key` là điểm mấu chốt.** Consumer ghi bằng:

```sql
INSERT INTO movement_log (...) VALUES (...) ON CONFLICT (ingest_key) DO NOTHING;
```

Kafka bảo đảm **at-least-once** — một message có thể được giao lại khi consumer
restart hoặc rebalance. Ràng buộc UNIQUE biến ghi trùng thành no-op ở tầng DB, nên
toàn hệ thống đạt **effectively-once** mà không cần transaction phân tán.

Hai index phục vụ hai kiểu truy vấn: quét theo ngày (pipeline) và tra lịch sử của
một thẻ (`LATERAL` trong danh mục thiết bị).

> `upn` nằm **trên cả log** (phi chuẩn hoá có chủ đích, thay vì luôn join sang
> `asset`) vì đầu đọc phát kèm UPN và pipeline cần nó ở mọi bước. Ngoài ra thẻ lạ
> chưa có bản ghi `asset` nào để join.

### Tầng chuẩn

| Bảng | Vai trò |
|------|---------|
| `upn` | Danh mục nhóm sản phẩm (`upn` PK, `description`) |
| `asset` | Thiết bị: `rfid_tag` UNIQUE, `asset_ref`, `upn` FK, `name`, `category` |
| `gate`, `asset_category`, `activity_type` | Bảng tra cứu |
| `purpose_event` | Sự kiện nghiệp vụ mang mục đích |

```sql
CREATE TABLE purpose_event (
  id VARCHAR(40) PRIMARY KEY,
  type       VARCHAR(50) NOT NULL,   -- Rental | Training | ...
  upn        VARCHAR(20) NOT NULL,
  event_date DATE        NOT NULL,
  ref        VARCHAR(50),            -- số phiếu, vd SO-8842
  note       VARCHAR(255),
  qty        INT                     -- số lượng KỲ VỌNG (để đối soát)
);
CREATE INDEX idx_pevent_upn_date ON purpose_event(upn, event_date);
```

Index `(upn, event_date)` khớp đúng khoá nối của B4.5.

### Tầng dẫn xuất

```sql
CREATE TABLE activity (
  id              VARCHAR(60) PRIMARY KEY,    -- ACT-{date}-{upn}-{HHMMSS}
  activity_date   DATE NOT NULL,
  upn, gate,
  type_suggested  VARCHAR(50),                -- engine đề xuất
  type_confirmed  VARCHAR(50),                -- người duyệt chốt
  confidence      REAL,
  status          VARCHAR(20) DEFAULT 'PENDING_REVIEW',
  scores          JSONB,                      -- phân phối softmax đầy đủ
  type_source     VARCHAR(10) DEFAULT 'RULE', -- EVENT | RULE
  linked_event_id VARCHAR(40),
  created_at, reviewed_at TIMESTAMPTZ
);
CREATE INDEX idx_activity_date_status ON activity(activity_date, status);
```

`type_suggested` và `type_confirmed` **tách riêng có chủ đích**: giữ được cả đề
xuất của máy lẫn quyết định của người → đo được độ chính xác của engine theo thời
gian, và là nhãn huấn luyện cho ML.

`scores` dùng `JSONB` vì số loại hoạt động có thể thay đổi; nếu tách thành cột thì
mỗi lần thêm loại lại phải migrate.

## 3. Vòng đời dữ liệu dẫn xuất

```sql
-- saveGrouping(): dựng lại toàn bộ tập PENDING từ log
DELETE FROM activity WHERE status = 'PENDING_REVIEW';
-- ... INSERT ... ON CONFLICT (id) DO UPDATE cho từng activity ...
```

**Quy tắc:** activity `PENDING_REVIEW` là **dẫn xuất thuần** — xoá và dựng lại tự
do. `CONFIRMED`/`REJECTED` là **quyết định của con người** — không bao giờ đụng tới.

Xoá-trước-dựng-lại giải quyết một bug thật: khi log mới về làm một asset chuyển
sang cụm khác, bản ghi cũ vẫn còn lại và thiết bị xuất hiện ở hai hoạt động.

## 4. Giữ trạng thái xử lý ngoại lệ qua các lần chạy lại

Ngoại lệ được tính lại mỗi lần chạy grouping, nhưng người dùng đã đánh dấu "đã xử
lý" thì không được mất. Giải pháp: **chữ ký ổn định**.

```js
sig = `${type}|${rfidTag}|${ts}`
```

```sql
INSERT INTO movement_exception (..., sig) VALUES (...)
ON CONFLICT (sig) DO UPDATE SET asset_ref=..., asset_name=..., detail=...;
-- cột resolved / resolved_action / resolved_at KHÔNG nằm trong DO UPDATE
DELETE FROM movement_exception WHERE sig <> ALL($1);   -- ngoại lệ đã hết thì dọn
```

`sig` do **nội dung** quyết định (loại + thẻ + thời điểm), không phụ thuộc thứ tự
xử lý — nên cùng một bất thường vật lý luôn ánh xạ về cùng một hàng, và cờ
`resolved` sống sót. Câu `DELETE ... <> ALL` dọn ngoại lệ đã được khắc phục ở dữ
liệu gốc.

## 5. Các truy vấn đáng chú ý

### 5.1 Tồn kho theo UPN — `DISTINCT ON`

```sql
SELECT m.upn,
       COUNT(*) FILTER (WHERE m.direction IN ('IN','RETURN')) AS on_hand,
       COUNT(*) FILTER (WHERE m.direction = 'OUT')            AS out_count
FROM (
  SELECT DISTINCT ON (rfid_tag) rfid_tag, upn, direction, ts
  FROM movement_log
  WHERE ($1::date IS NULL OR ts::date = $1::date)
  ORDER BY rfid_tag, ts DESC          -- DISTINCT ON giữ hàng ĐẦU mỗi nhóm
) m
WHERE m.upn IS NOT NULL
GROUP BY m.upn ORDER BY m.upn;
```

`DISTINCT ON` (đặc thù PostgreSQL) lấy **log mới nhất của mỗi thẻ** trong một lần
quét, gọn hơn window function. Vì chỉ nhìn trạng thái cuối nên **log trùng hay
replay không làm sai số liệu** — khác hẳn cách cộng dồn `+1/−1` theo lịch sử.

### 5.2 Danh mục thiết bị — `LATERAL` + `COUNT(*) OVER()`

```sql
WITH a AS (
  SELECT a.asset_ref, a.rfid_tag, a.upn, a.name, a.category, u.description AS upn_desc,
         m.direction AS last_dir, m.gate AS last_gate, m.ts AS last_ts,
         CASE WHEN m.direction = 'OUT' THEN 'OUT' ELSE 'IN_WAREHOUSE' END AS status
  FROM asset a
  LEFT JOIN upn u ON u.upn = a.upn
  LEFT JOIN LATERAL (
    SELECT direction, gate, ts FROM movement_log ml
    WHERE ml.rfid_tag = a.rfid_tag ORDER BY ts DESC LIMIT 1
  ) m ON true
)
SELECT *, COUNT(*) OVER() AS total_count FROM a
WHERE ($1::text IS NULL OR name ILIKE $1 OR asset_ref ILIKE $1
                        OR upn ILIKE $1 OR rfid_tag ILIKE $1)
  AND ($2::text IS NULL OR status = $2)
ORDER BY asset_ref LIMIT $3 OFFSET $4;
```

Ba kỹ thuật:
- **`LEFT JOIN LATERAL ... LIMIT 1`** — bài toán "top-1 mỗi nhóm"; dùng thẳng index
  `idx_mlog_tag_ts`, không phải quét toàn bảng rồi lọc.
- **`COUNT(*) OVER()`** — lấy tổng số hàng **cùng lúc** với trang dữ liệu → phân
  trang server-side chỉ tốn **một** vòng gọi DB thay vì hai.
- **`($1::text IS NULL OR ...)`** — bộ lọc tuỳ chọn trong một câu SQL tĩnh, không
  nối chuỗi → không có nguy cơ SQL injection.

### 5.3 Đối soát số lượng — truy vấn con tương quan

```sql
SELECT pe.*, (
  SELECT COUNT(DISTINCT ml.rfid_tag) FROM movement_log ml
  WHERE ml.upn = pe.upn AND ml.direction = 'OUT'
    AND (ml.ts AT TIME ZONE 'UTC')::date = pe.event_date
) AS scanned
FROM purpose_event pe ...
```

So **kỳ vọng** (`qty` trên phiếu) với **thực quét** (số thẻ khác nhau đã ra cổng)
→ `MATCH` / `SHORT n` / `OVER n`. `COUNT(DISTINCT rfid_tag)` để log trùng không
thổi phồng con số.

## 6. Lỗi lệch múi giờ (đã sửa)

`activity_date` bị lệch một ngày. Nguyên nhân: `node-postgres` chuyển kiểu
PostgreSQL `DATE` thành `Date` của JS tại **nửa đêm giờ máy**; máy ở UTC+7 nên
`2026-07-23` thành `2026-07-22T17:00:00Z`, và mọi thao tác `.slice(0,10)` sau đó
đều lệch.

```js
// backend/src/db/pool.js
pg.types.setTypeParser(1082, (v) => v);   // 1082 = OID của DATE; giữ nguyên chuỗi
```

`DATE` là ngày lịch không có múi giờ — biểu diễn đúng của nó là **chuỗi**, không
phải mốc thời gian. Toàn hệ thống dùng UTC nhất quán; các truy vấn nào cần cắt
ngày từ `TIMESTAMPTZ` đều ghi rõ `AT TIME ZONE 'UTC'`.

## 7. Ghi chú cho môi trường production

| Vấn đề | MVP | Production |
|--------|-----|-----------|
| Kích thước `movement_log` | một bảng | `PARTITION BY RANGE (ts)` theo ngày; drop partition cũ |
| Kiểu liệt kê | `VARCHAR` + chú thích | `ENUM` (`direction`, `status`, `type_source`) |
| Migration | `schema.sql` idempotent (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`) | công cụ migration có đánh phiên bản |
| Tồn kho | tính trực tiếp | materialized view làm mới theo lịch (xem [06](06-Performance-Caching.md)) |
