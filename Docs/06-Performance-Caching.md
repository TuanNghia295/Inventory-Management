# 06 — Hiệu năng, Caching & Khả năng mở rộng

> **Trung thực trước:** MVP này **chưa có tầng cache ứng dụng nào** (không Redis,
> không memoize, không materialized view). Mục 1 mô tả những gì **đã có trong mã
> nguồn**; mục 3 trở đi là **đề xuất kiến trúc**, chưa cài đặt. Khi trình bày nên
> giữ nguyên ranh giới này.

## 1. Những gì ĐÃ có trong mã nguồn

### 1.1 Connection pooling
```js
export const pool = new pg.Pool({ connectionString: config.databaseUrl });
```
Toàn bộ ứng dụng dùng chung một pool `pg` (mặc định 10 kết nối). Không có chỗ nào
mở kết nối riêng lẻ.

### 1.2 Producer Kafka dùng lại (lazy singleton)
```js
let producer;
export async function getProducer() {
  if (!producer) { producer = kafka.producer(); await producer.connect(); }
  return producer;
}
```
Bắt tay TCP + metadata với broker chỉ trả một lần, không phải mỗi request.

### 1.3 Phân trang + tìm kiếm ở phía server
Danh mục thiết bị **không** tải hết về client. `LIMIT/OFFSET` + `COUNT(*) OVER()`
lấy trang dữ liệu và tổng số hàng trong **một** vòng gọi DB. Kích thước trang bị
chặn trên ở 100.

### 1.4 Truy vấn "top-1 mỗi nhóm" dùng đúng index
`LEFT JOIN LATERAL (... ORDER BY ts DESC LIMIT 1)` khai thác trực tiếp
`idx_mlog_tag_ts`, thay vì quét toàn bộ log rồi lọc trong bộ nhớ.

### 1.5 Idempotency thay cho khoá phân tán
`ON CONFLICT (ingest_key) DO NOTHING` — ghi trùng bị loại ở tầng DB. Không cần
kiểm tra "đã tồn tại chưa" (một vòng gọi thừa cộng với race condition).

### 1.6 Engine chạy in-memory, một lần đọc DB
`runPipeline()` nhận **ba tập dữ liệu đã nạp sẵn** (logs, purposeEvents,
assetByTag) rồi chạy hoàn toàn trong bộ nhớ. Không có truy vấn nào trong vòng lặp
— tránh hẳn vấn đề N+1.

### 1.7 Chỉ mục phục vụ đúng dạng truy vấn

| Index | Phục vụ |
|-------|---------|
| `idx_mlog_ts` | pipeline quét theo ngày |
| `idx_mlog_tag_ts` | LATERAL "chuyển động gần nhất", `DISTINCT ON` tồn kho |
| `idx_pevent_upn_date` | khoá nối B4.5 |
| `idx_activity_date_status` | danh sách "hoạt động cần duyệt" |
| `idx_mexc_sig` UNIQUE | upsert ngoại lệ giữ trạng thái resolved |
| `idx_actitem_activity` | tải item của một activity |

## 2. Đặc tính hiệu năng hiện tại

| Thao tác | Độ phức tạp | Ghi chú |
|----------|-------------|---------|
| Ingest 1 log | O(1) | 1 INSERT có ràng buộc UNIQUE |
| Chạy grouping | **O(N log N)** CPU + 3 truy vấn đọc + O(A) truy vấn ghi | Ghi là điểm nghẽn: mỗi activity/item một INSERT riêng |
| Tồn kho | O(N) quét + `DISTINCT ON` | Chưa cache |
| Danh mục thiết bị | O(số asset · log N) | LATERAL trên từng asset của trang |

**Điểm nghẽn rõ nhất hiện nay:** `saveGrouping()` ghi tuần tự từng
activity và từng item bằng câu lệnh riêng. Với 100 hoạt động × 100 item là ~10.000
vòng round-trip.

**Cách sửa** (chưa làm, nhưng là việc nên làm trước tiên): gộp thành insert nhiều
dòng hoặc dùng `COPY`, và bọc toàn bộ trong một transaction.

```js
// hiện tại — N vòng round-trip
for (const it of a.items) await query('INSERT INTO activity_item ... VALUES ($1,...)', [...]);

// đề xuất — 1 vòng
await query(`INSERT INTO activity_item (...) SELECT * FROM UNNEST($1::text[], $2::text[], ...)`, [...]);
```

Ngoài ra `saveGrouping` hiện **không có transaction** — nếu lỗi giữa chừng, activity
bị xoá rồi mà chưa dựng lại xong. Chạy lại grouping sẽ khắc phục (thao tác này
idempotent), nhưng bọc `BEGIN/COMMIT` vẫn đúng hơn.

## 3. Chiến lược caching đề xuất (theo tầng)

Nguyên tắc: **cache thứ đắt để tính và ít thay đổi; không cache thứ người dùng cần
thấy tức thì.**

### Tầng 0 — Không cache (giữ nguyên)
Hoạt động chờ duyệt, ngoại lệ, chi tiết thiết bị. Người dùng vừa bấm là phải thấy
kết quả mới; dữ liệu nhỏ; cache ở đây chỉ mang lại lỗi hiển thị sai.

### Tầng 1 — Bộ nhớ tiến trình (đơn giản nhất, hiệu quả nhất)

**`assetByTag`** — bảng tra thẻ → thiết bị, đọc lại từ DB ở **mỗi** lần chạy
grouping dù dữ liệu master gần như không đổi.

```js
let assetCache = null;
export async function getAssetByTag() {
  if (assetCache) return assetCache;
  assetCache = await loadFromDb();
  return assetCache;
}
export const invalidateAssetCache = () => { assetCache = null; };  // gọi trong registerAsset()
```

Vô hiệu hoá theo **sự kiện ghi**, không theo TTL: chỉ có `registerAsset()` làm thay
đổi bảng này. Vô hiệu hoá theo sự kiện luôn đúng; TTL thì lúc nào cũng có cửa sổ
sai lệch.

Áp dụng tương tự cho danh mục `upn`, `gate`, `activity_type`.

### Tầng 2 — Materialized view cho tồn kho

Tồn kho quét toàn bộ `movement_log`. Khi bảng này lên hàng triệu dòng:

```sql
CREATE MATERIALIZED VIEW mv_inventory AS
SELECT m.upn,
       COUNT(*) FILTER (WHERE m.direction IN ('IN','RETURN')) AS on_hand,
       COUNT(*) FILTER (WHERE m.direction = 'OUT')            AS out_count
FROM (SELECT DISTINCT ON (rfid_tag) rfid_tag, upn, direction, ts
      FROM movement_log ORDER BY rfid_tag, ts DESC) m
WHERE m.upn IS NOT NULL GROUP BY m.upn;

CREATE UNIQUE INDEX ON mv_inventory(upn);
REFRESH MATERIALIZED VIEW CONCURRENTLY mv_inventory;   -- sau mỗi lần chạy grouping
```

`CONCURRENTLY` (đòi hỏi unique index) cho phép đọc trong lúc làm mới.

### Tầng 3 — Redis (chỉ khi chạy nhiều instance)

Cache tiến trình sẽ **lệch nhau giữa các instance** khi mở rộng ngang. Lúc đó mới
cần Redis:

| Khoá | Nội dung | TTL / Vô hiệu hoá |
|------|----------|-------------------|
| `asset:bytag` | bảng tra master | vô hiệu hoá khi ghi (pub/sub) |
| `inv:{date}` | tồn kho theo ngày | sau mỗi lần chạy grouping |
| `summary:{date}` | thẻ số tổng quan | TTL 30 giây |
| `lock:grouping:{date}` | khoá chạy độc quyền | TTL 60 giây |

Khoá `lock:grouping` là cái **cần nhất** khi chạy nhiều instance: hai lần
`saveGrouping()` đồng thời sẽ giẫm lên nhau vì cùng `DELETE ... PENDING_REVIEW`.

### Tầng 4 — HTTP / trình duyệt
`ETag` + `Cache-Control: no-cache` cho `GET /api/assets`. Danh mục thiết bị thay đổi
hiếm; phản hồi `304` tiết kiệm băng thông mà vẫn luôn tươi.

## 4. Lộ trình mở rộng

| Quy mô | Nút thắt | Xử lý |
|--------|----------|-------|
| ~10K log/ngày (hiện tại) | không có | giữ nguyên |
| ~100K log/ngày | ghi trong `saveGrouping` | insert theo lô + transaction |
| ~1M log/ngày | quét toàn bảng | phân vùng `movement_log` theo ngày; grouping chỉ đọc partition của ngày đó |
| Nhiều cổng, nhiều kho | 1 partition Kafka | tăng partition (khoá `gate` đã sẵn); tách consumer khỏi API |
| Nhiều instance API | cache lệch, đua khi ghi | Redis + khoá phân tán |
| Grouping gần thời gian thực | chạy lại toàn bộ ngày | grouping tăng dần: chỉ xử lý cụm bị ảnh hưởng bởi log mới |

## 5. Vì sao chưa tối ưu ngay bây giờ

Với quy mô MVP, chạy grouping mất **hàng chục mili giây**. Thêm Redis ở giai đoạn
này sẽ mang vào: bất nhất cache, thêm một thành phần phải vận hành, và khó gỡ lỗi
hơn — đổi lấy hiệu năng không đo được.

Điều **đã** làm là giữ cho các tối ưu đó sau này rẻ: engine là hàm thuần (cache
được kết quả bất kỳ lúc nào), mọi SQL nằm gọn trong `repo.js` (một chỗ duy nhất để
chèn tầng cache), và dữ liệu dẫn xuất tái tạo được (nên cache sai bao giờ cũng
sửa được bằng cách chạy lại).
