# Thiết kế: Purpose Events & mô hình UPN nhóm product

Tài liệu này chốt hai điều đã thống nhất và mô tả cách hiện thực vào MVP:

1. **UPN** = mã định danh 12 số của **một nhóm product** (giống SKU/model), **không phải** ID của tag trên thiết bị. Một UPN gom nhiều asset vật lý (mỗi asset có RFID tag riêng).
2. **Activity type** (Rental / Training / Maintenance / Internal Usage / Other) **không suy ra từ direction**. Chúng đến từ một **dataset nghiệp vụ riêng — Purpose Event** (đơn thuê, yêu cầu dùng nội bộ, lịch training, phiếu bảo trì…), được **link** với cụm chuyển động.

---

## 1. Mô hình dữ liệu

```
UPN (nhóm product, 12 số)
 └── Asset (thiết bị vật lý, có RFID Tag)          ──▶ Movement Log (IN/OUT/RETURN)
Purpose Event (nguồn nghiệp vụ ngoài)  ── link theo (UPN + Date) ──▶ Activity.type
```

- **UPN → nhiều Asset**: VD `100000000001` "Camera production kit" gồm A001, A003, A004, A005.
- **Movement Log**: chuyển động vật lý của từng asset qua cổng, mang theo `upn`.
- **Purpose Event**: một sự kiện nghiệp vụ có **mục đích** + **UPN** + **ngày** (± cửa sổ). Đây là "sự thật" về loại hoạt động.

### Bảng `purpose_event` (mới)

| Cột | Kiểu | Ý nghĩa |
|-----|------|---------|
| `id` | VARCHAR PK | VD `EV-1001` |
| `type` | VARCHAR | Rental / Training / Maintenance / Internal Usage |
| `upn` | VARCHAR(20) | UPN nhóm product mà event áp dụng |
| `event_date` | DATE | Ngày hiệu lực |
| `ref` | VARCHAR | Số tham chiếu nghiệp vụ (VD `SO-8842`, `TR-2211`) |
| `note` | VARCHAR | Mô tả ngắn |

```sql
CREATE TABLE IF NOT EXISTS purpose_event (
  id         VARCHAR(40) PRIMARY KEY,
  type       VARCHAR(50) NOT NULL,
  upn        VARCHAR(20) NOT NULL,
  event_date DATE NOT NULL,
  ref        VARCHAR(50),
  note       VARCHAR(255)
);
CREATE INDEX IF NOT EXISTS idx_pevent_upn_date ON purpose_event(upn, event_date);
```

### Bổ sung cột cho `activity`

| Cột | Ý nghĩa |
|-----|---------|
| `linked_event_id` | FK mềm tới `purpose_event.id` (NULL nếu không match) |
| `type_source` | `EVENT` (từ purpose event) hoặc `RULE` (rule-based fallback) |

```sql
ALTER TABLE activity ADD COLUMN IF NOT EXISTS linked_event_id VARCHAR(40);
ALTER TABLE activity ADD COLUMN IF NOT EXISTS type_source VARCHAR(10) DEFAULT 'RULE';
```

---

## 2. Dữ liệu mẫu (khớp SAMPLE_LOGS, ngày 2026-07-21)

| id | type | upn | event_date | ref | note |
|----|------|-----|-----------|-----|------|
| EV-1001 | Rental | 100000000001 | 2026-07-21 | SO-8842 | Thuê camera kit — Studio X |
| EV-1002 | Internal Usage | 100000000002 | 2026-07-21 | IU-3310 | IT nội bộ — phòng họp tầng 5 |
| EV-1003 | Training | 100000000003 | 2026-07-21 | TR-2211 | Buổi training quay dựng |

→ 3 cụm movement (theo 3 UPN) sẽ link được đúng type với confidence cao. Cụm nào **không** có event tương ứng → rơi về rule-based.

---

## 3. Luồng xử lý (pipeline)

```
dedup ─▶ pairing ─▶ sessionize (cụm theo UPN+Date) ─▶ linkPurpose ─▶ suggestType
```

**Bước mới `linkPurpose(cluster, events)`**:
1. Tìm `purpose_event` có `upn == cluster.upn` và `event_date == cluster.date`.
2. Nếu **match** → `type = event.type`, `confidence = 0.98`, `source = 'EVENT'`, `linkedEventId = event.id`.
3. Nếu **không match** → gọi `suggestType` (rule-based hiện tại), `source = 'RULE'`.

> Rule-based vẫn giữ vai trò fallback cho các cụm chưa có event nghiệp vụ (đúng tinh thần "Rule base phải giải quyết được các scenario phát sinh" trong `Describle.md`).

**Pseudocode:**
```js
function classify(cluster, events) {
  const ev = events.find(e => e.upn === cluster.upn && e.date === cluster.date);
  if (ev) return { type: ev.type, confidence: 0.98, source: 'EVENT', linkedEventId: ev.id };
  const { type, confidence, scores } = suggestType(cluster);
  return { type, confidence, source: 'RULE', linkedEventId: null, scores };
}
```

---

## 4. API

- `GET /api/purpose-events?date=` — liệt kê event nghiệp vụ (để UI hiển thị nguồn).
- `POST /api/grouping/run` — nạp events từ DB, truyền vào pipeline (không đổi contract ngoài).
- `POST /api/demo/generate` — ngoài publish logs, còn **sinh + lưu purpose event** cho một phần scenario để demo cả hai nhánh (EVENT & RULE).

---

## 5. UI

Trên mỗi ActivityCard:
- Nếu `type_source == 'EVENT'`: badge **"🔗 từ {ref}"** (VD "🔗 từ SO-8842") — cho thấy type đến từ nguồn nghiệp vụ, confidence cao.
- Nếu `type_source == 'RULE'`: badge **"⚙ gợi ý theo rule"** — để user chú ý verify kỹ hơn.

Song ngữ VI/EN qua `i18n.js`.

---

## 6. Phạm vi thay đổi MVP

| File | Thay đổi |
|------|----------|
| `db/schema.sql` | + bảng `purpose_event`; + cột `linked_event_id`, `type_source` cho `activity` |
| `db/seed.sql` | + seed 3 purpose event mẫu |
| `data/purposeEvents.js` (mới) | mảng `PURPOSE_EVENTS` cho demo tĩnh |
| `pipeline/linkPurpose.js` (mới) | hàm `linkPurpose(cluster, events)` |
| `pipeline/index.js` | nhận `events`, dùng linkPurpose thay cho gọi thẳng suggestType |
| `repo.js` | `getPurposeEvents`, `insertPurposeEvent`; lưu `linked_event_id`/`type_source`; hydrate trả thêm 2 field |
| `data/generate.js` | trả kèm purpose events cho một phần scenario |
| `server.js` | grouping/run nạp events; generate lưu events; route `GET /api/purpose-events` |
| `frontend/src/api.js`, `App.jsx`, `i18n.js`, `styles.css` | badge nguồn type |
