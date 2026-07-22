# RFID Movement Auto Grouping — Giải pháp hoàn chỉnh

> Tài liệu tổng hợp toàn bộ: phân tích yêu cầu, business analysis, solution design,
> pipeline xử lý, database (ER + DDL), API, UI, edge cases, scalability và MVP.
> Nguồn: `Requirement.md`, `Describle.md`, `Dataset.md` (đã gộp cả `Solution.md`,
> `Database_And_Flow.md`, `Scalability.md` — nay bỏ). Thiết kế chuyên sâu:
> `PurposeEvents_Design.md`, `Inconsistencies.md`.
>
> **Mô hình chuẩn:** UPN = mã 12 số của *nhóm product*; group theo **UPN + Date**;
> activity type đến từ **Purpose Event** (link UPN+Date), rule-based chỉ là fallback.

---

## Mục lục

1. [Bối cảnh & Yêu cầu](#1-bối-cảnh--yêu-cầu)
2. [Tóm tắt bài toán & làm rõ nghiệp vụ](#2-tóm-tắt-bài-toán--làm-rõ-nghiệp-vụ)
3. [Business Analysis](#3-business-analysis)
4. [Solution Design — Cách tiếp cận](#4-solution-design--cách-tiếp-cận)
5. [Pipeline các bước xử lý (B1–B9)](#5-pipeline-các-bước-xử-lý-b1b9)
6. [Edge Cases](#6-edge-cases)
7. [Database Design (ER + Bảng + DDL)](#7-database-design)
8. [Flow & Pseudocode](#8-flow--pseudocode)
9. [API Design](#9-api-design)
10. [UI / Wireframe](#10-ui--wireframe)
11. [Scalability — triệu log/ngày](#11-scalability--triệu-logngày)
12. [MVP đã xây dựng](#12-mvp-đã-xây-dựng)

---

## 1. Bối cảnh & Yêu cầu

Hệ thống Inventory Management dùng **RFID** ghi nhận thiết bị ra/vào kho. Mỗi lần Reader
đọc tag sinh ra một **Movement Log**. Mỗi ngày hàng chục nghìn → hàng triệu log; nhân viên
phải xem từng log và tự gán vào một **Activity** (Rental, Training, Maintenance, Internal
Usage, Other) — rất tốn thời gian.

**Yêu cầu:** thiết kế giải pháp **tự động nhóm (group)** movement log thành Activity và
**đề xuất loại** để nhân viên chỉ cần **Review & Confirm**.

**Deliverables:** Business Analysis · Solution Design · Database Design · API Design ·
UI/Wireframe · Edge Cases · Scalability.

**Tech:** NodeJS (backend), ReactJS (web), React Native (mobile gắn vào thiết bị scan/cổng RFID).
**Bối cảnh mở rộng:** lấn sân sang OMS; hạ tầng 2 Cổng OUT + 1 Cổng IN; 1 UPN (mã định danh
12 số) có thể gắn nhiều product. Mục tiêu trước mắt: **Sample MVP demo trên Web**.

---

## 2. Tóm tắt bài toán & làm rõ nghiệp vụ

- **Input:** `Movement Log = (Time, RFID Tag → Asset, Direction, Gate)`.
- **Mục tiêu:** tự **group** → **suggest** loại + **confidence %** → user **Review → Confirm → Edit**.

### 2.1. Cách tracking hiện tại — 3 trạng thái `IN` / `OUT` / `RETURN`

- `OUT` — món đồ được mang ra ngoài (ví dụ: cho mượn).
- `RETURN` — món đồ **được trả lại** sau khi đã `OUT`. Về mặt vật lý hàng đi vào kho nên
  **giống hướng `IN`** — vì vậy trước đó ghi *"Return = IN"*.
- **Khác biệt logic quan trọng:**
  - `IN` = hàng vào kho **không gắn với một lần OUT trước đó** (nhập hàng mới, lần đầu vào).
  - `RETURN` = hàng vào kho để **đóng (close) một lần OUT trước đó** → luôn phải ghép cặp
    với một `OUT` đang mở. Đây là điểm mấu chốt khi ghép cặp ở bước B3.

- **Tác động lên số lượng tồn (on-hand quantity):**

  | Direction | Cơ chế vật lý | Số lượng |
  |---|---|---|
  | `IN` | Quét thẻ bằng thiết bị scan để **thêm vào** | **+1** |
  | `OUT` | Đi ngang thiết bị cổng (mang ra) | **−1** |
  | `RETURN` | Đi ngang cổng, **trả lại** (về số lượng = `IN`) | **+1** |

  → `on_hand = Σ(IN) + Σ(RETURN) − Σ(OUT)`. Trong MVP tính theo **trạng thái mới nhất của
  mỗi asset** (asset đang trong kho = +1) để **miễn nhiễm duplicate reads** và không cần tồn
  đầu kỳ; hiển thị on-hand theo **UPN + tổng** (`GET /api/inventory`). Asset có `OUT` chưa
  được `RETURN` đóng = **đang ở ngoài** (trùng danh sách Outstanding).

### 2.2. Cách Group hiện tại — theo `UPN` + `Date`

- **UPN là mã định danh 12 số của một *nhóm product* (giống SKU/model), KHÔNG phải ID của
  tag trên từng thiết bị.** Một UPN gom **nhiều Asset vật lý**, mỗi asset có RFID tag riêng
  nhưng cùng chung một UPN.
- **Tiêu chí group chính:** `UPN + Date` (mỗi ngày, một UPN có bao nhiêu asset ra/vào →
  gom thành nhóm). Time-proximity + gate chỉ đóng vai trò tie-breaker khi tách phiên.
- **Ví dụ:** Ngày **21/7**, **UPN A** có **2 Product / 2 Asset** cùng chiều `OUT`
  → hệ thống gom thành một nhóm và **đề xuất loại Activity + confidence**; **User Verify /
  Confirm / Edit**.

### 2.3. Activity Type đến từ **Purpose Event**, KHÔNG suy ra từ Direction

- `IN` / `OUT` / `RETURN` chỉ mô tả **chuyển động vật lý** — không phải loại activity.
- Loại activity (`Rental` / `Training` / `Maintenance` / `Internal Usage` / `Other`) đến từ
  một **dataset nghiệp vụ riêng — Purpose Event** (đơn thuê, yêu cầu dùng nội bộ, lịch
  training, phiếu bảo trì…). Mỗi event mang **mục đích + UPN + ngày**.
- Pipeline **link** cụm movement với purpose event theo `(UPN + Date)`:
  - **Match** → type lấy từ event, `type_source = EVENT`, confidence cao (≈0.98).
  - **Không match** → fallback **rule-based** (§5 B5), `type_source = RULE` để user chú ý verify.
- Chi tiết: [`PurposeEvents_Design.md`](./PurposeEvents_Design.md);
  các mâu thuẫn giữa `Describle.md` ↔ `Requirement.md` ↔ `Dataset.md`:
  [`Inconsistencies.md`](./Inconsistencies.md).

---

## 3. Business Analysis

### 3.1. Nên group theo tiêu chí nào?

Giả định: **các asset di chuyển cùng nhau trong khoảng thời gian ngắn, qua cùng khu vực,
thường thuộc cùng một hoạt động.**

| Tiêu chí | Vai trò | Ghi chú |
|---|---|---|
| **UPN (nhóm product)** | **Chính** | Khóa gom nhóm: `UPN + Date` |
| **Thời gian (time proximity)** | Phụ (tách phiên) | Log cách nhau < ngưỡng gap (5–15 phút) → cùng session |
| **Direction (OUT/RETURN)** | Ghép cặp | Xác định pairing OUT↔RETURN, **không** quyết định type |
| **Gate / Zone** | Phụ | Cùng gate → khả năng cùng activity cao hơn |
| **Purpose Event (link UPN+Date)** | **Chính (quyết định type)** | Nguồn nghiệp vụ mang mục đích → type + confidence cao |
| **Asset Category** | Fallback suggest type | Khi không có event: Camera+Tripod+Light+Mic → Rental; Laptop+Projector → Internal/Training |
| **Lịch sử (historical pattern)** | Bổ sung | Combo asset đã từng được confirm là gì |

### 3.2. Thông tin cần bổ sung (dataset chưa có)

1. **Operator / User ID** tại thời điểm quét (badge).
2. **Request / Booking reference** (phiếu mượn / rental order) → **đã hiện thực dưới dạng
   `Purpose Event`**, link theo `UPN + Date` để gán type trực tiếp (§2.3).
3. **Zone / Location** chi tiết hơn Gate.
4. **Asset metadata mở rộng:** giá trị, trạng thái, owner team.
5. **Reader ID + RSSI** để lọc duplicate và phát hiện reader lỗi.
6. **Expected duration** theo loại activity.

---

## 4. Solution Design — Cách tiếp cận

Đề xuất **Hybrid: Rule-based (lõi) + Scoring/ML (đề xuất type & confidence)**.

- **Rule-based** — Ưu: minh bạch, dễ giải thích, không cần data train, deterministic.
  Nhược: cứng nhắc, phải maintain rule khi phát sinh scenario mới.
- **ML/Clustering** — Ưu: tự học pattern, thích nghi. Nhược: cần dữ liệu gán nhãn, khó
  giải thích, cold-start.
- **Hybrid (chọn):** Rule **gom nhóm** (theo UPN+Date) → **link Purpose Event** gán type
  (nguồn nghiệp vụ, ưu tiên cao) → **Rule/Model điểm số** làm **fallback** gán type +
  confidence khi không có event. Feedback loop: mỗi lần user Confirm/Edit → training data
  cải thiện suggestion.

---

## 5. Pipeline các bước xử lý (B1–B9)

```
Raw Movement Logs
   │
   ▼ [B1] Ingestion & Normalize
   ▼ [B2] Deduplication (lọc duplicate reads)
   ▼ [B3] Pairing OUT ↔ RETURN (phân biệt IN)
   ▼ [B4] Sessionization / Clustering (UPN + Date; time + gate tách phiên)
   ▼ [B4.5] Link Purpose Event (UPN + Date) → gán type nếu match
   ▼ [B5] Activity Type Suggestion + Confidence (fallback rule-based)
   ▼ [B6] Edge-case Resolution
   ▼ [B7] Persist "Draft Activity" → chờ Review
   ▼ [B8] Human Review → Confirm / Edit
   ▼ [B9] Feedback loop (cập nhật model + rule stats)
```

- **B1 — Ingestion & Normalize:** nhận log (batch/stream), chuẩn hóa timestamp UTC, map
  `Tag → Asset`, tách "unknown tag" xử lý riêng.
- **B2 — Deduplication (EC1):** cùng `(tag, direction, gate)` cách nhau ≤ N giây (vd 5s) →
  một event; giữ read đầu, có thể dùng RSSI để chắc chắn.
- **B3 — Pairing OUT ↔ RETURN:** `OUT` mở open movement; `RETURN` đóng movement gần nhất
  của chính asset đó; `IN` là nhập kho độc lập, không đóng cặp. `OUT` chưa có `RETURN` →
  open (B6); `RETURN` không có `OUT` mở → flag **orphan return**.
- **B4 — Sessionization (EC3 & EC4):** gom OUT theo **UPN + Date**; trong một UPN, tách phiên
  khi **gap > ngưỡng** (vd 15 phút) hoặc **khác gate**. Vượt gap → tách; khác gate → giảm điểm/tách.
- **B4.5 — Link Purpose Event:** tìm `purpose_event` có `upn == cluster.upn` **và**
  `event_date == cluster.date`. Match → `type = event.type`, `confidence ≈ 0.98`,
  `type_source = EVENT`, lưu `linked_event_id`. Không match → chuyển B5.
- **B5 — Suggest Type + Confidence (fallback):** chỉ chạy khi không có event; chấm điểm mỗi
  cluster theo Category + Duration + Gate/Zone + historical pattern;
  `confidence = softmax(scores)` → chọn type cao nhất, `type_source = RULE`.
- **B6 — Edge-case Resolution:** xem [mục 6](#6-edge-cases).
- **B7 — Persist Draft Activity:** lưu cluster + type + confidence + log nguồn, `status = PENDING_REVIEW`.
- **B8 — Human Review:** UI hiển thị Draft Activity; user **Confirm / Edit / Reject**.
- **B9 — Feedback Loop:** mỗi Confirm/Edit ghi nhãn → cập nhật rule stats + retrain model.

---

## 6. Edge Cases

| Edge case | Cách xử lý |
|---|---|
| **Duplicate reads (EC1)** | Lọc ở B2 (debounce theo tag+gate+time). |
| **Missing IN/RETURN (EC2)** | Movement để **Open / Outstanding**, đánh dấu "chưa trả"; cảnh báo nếu quá SLA; carry-over sang ngày sau. |
| **Late Join (EC3)** | Gap > ngưỡng → tách nhóm; hoặc gợi ý ghép với confidence thấp. |
| **Different Gates (EC4)** | Trừ điểm cùng-nhóm; cần Operator/Request để xác nhận. |
| **Cross-day (EC5)** | Activity gắn theo **Movement Pair**, không giới hạn 1 ngày; `activity_date = date(out_ts)`. |
| **Reader lỗi** | Phát hiện read trùng liên tục / gap tín hiệu bất thường → flag, không tự xóa dữ liệu. |
| **Hộp 100 asset nhiều UPN, trạng thái khác nhau** | Reconcile trạng thái asset (đã có request / đã nhập / đã xuất): asset có phiếu → gán theo phiếu; còn lại đưa vào suggestion. |

---

## 7. Database Design

### 7.1. ER Diagram

```mermaid
erDiagram
    ASSET_CATEGORY ||--o{ ASSET : classifies
    ASSET ||--o{ MOVEMENT_LOG : "generates"
    ASSET ||--o{ MOVEMENT_PAIR : "has"
    GATE ||--o{ MOVEMENT_LOG : "recorded_at"
    ZONE ||--o{ GATE : contains
    READER ||--o{ MOVEMENT_LOG : "read_by"
    UPN ||--o{ ASSET : "identifies"
    OPERATOR ||--o{ MOVEMENT_LOG : "scanned_by"
    MOVEMENT_LOG ||--o{ MOVEMENT_PAIR : "out_log"
    MOVEMENT_LOG ||--o{ MOVEMENT_PAIR : "return_log"
    ACTIVITY_TYPE ||--o{ ACTIVITY : "suggested/confirmed"
    ACTIVITY ||--o{ ACTIVITY_ITEM : contains
    ASSET ||--o{ ACTIVITY_ITEM : "belongs_to"
    MOVEMENT_PAIR ||--o| ACTIVITY_ITEM : "source"
    ACTIVITY ||--o{ ACTIVITY_FEEDBACK : "produces"
    OPERATOR ||--o{ ACTIVITY : "reviewed_by"
    PURPOSE_EVENT ||--o{ ACTIVITY : "links type"
    UPN ||--o{ PURPOSE_EVENT : "applies_to"

    ASSET_CATEGORY { int id PK  string name }
    UPN { string upn PK  string description "nhóm product / SKU" }
    ASSET {
        int id PK
        string rfid_tag UK
        string upn FK
        string name
        int category_id FK
        string status "AVAILABLE|OUT|RESERVED|MAINTENANCE"
        decimal value
    }
    ZONE { int id PK  string name }
    GATE { int id PK  string name  string type "IN|OUT"  int zone_id FK }
    READER { int id PK  int gate_id FK  string status "OK|FAULTY" }
    OPERATOR { int id PK  string name  string badge_id }
    PURPOSE_EVENT {
        string id PK
        string type "Rental|Training|Maintenance|Internal Usage"
        string upn FK
        date event_date
        string ref
        string note
    }
    MOVEMENT_LOG {
        bigint id PK
        string rfid_tag
        int asset_id FK
        string direction "IN|OUT|RETURN"
        int gate_id FK
        int reader_id FK
        int operator_id FK
        datetime ts
        float rssi
        boolean is_duplicate
        bigint dedup_group_id
    }
    MOVEMENT_PAIR {
        bigint id PK
        int asset_id FK
        bigint out_log_id FK
        bigint return_log_id FK
        datetime out_ts
        datetime return_ts
        int duration_min
        string status "OPEN|CLOSED|ORPHAN_RETURN"
    }
    ACTIVITY_TYPE { int id PK  string name }
    ACTIVITY {
        bigint id PK
        date activity_date
        string upn FK
        int type_suggested_id FK
        int type_confirmed_id FK
        float confidence
        string type_source "EVENT|RULE"
        string linked_event_id FK
        string status "PENDING_REVIEW|CONFIRMED|REJECTED"
        int gate_id FK
        int reviewed_by FK
        datetime created_at
        datetime reviewed_at
    }
    ACTIVITY_ITEM {
        bigint id PK
        bigint activity_id FK
        int asset_id FK
        bigint movement_pair_id FK
        string direction "OUT|RETURN|IN"
    }
    ACTIVITY_FEEDBACK {
        bigint id PK
        bigint activity_id FK
        int old_type_id
        int new_type_id
        string action "CONFIRM|EDIT_TYPE|SPLIT|MERGE|REJECT"
        int user_id FK
        datetime ts
    }
```

### 7.2. Vai trò các bảng

**Master/Reference:** `asset_category`, `upn` (**mã 12 số định danh nhóm product / SKU** —
1 UPN ↔ nhiều asset), `asset` (1-1 với RFID tag), `zone`/`gate` (`gate.type` IN|OUT —
2 OUT + 1 IN), `reader` (track lỗi), `operator` (**cần bổ sung**),
`purpose_event` (**nguồn nghiệp vụ mang mục đích** — Rental/Training/…; link `activity`
theo `upn + event_date`), `activity_type` (5 loại).

**Transaction:** `movement_log` (log thô, `direction ∈ {IN,OUT,RETURN}`, cờ dedup),
`movement_pair` (cặp OUT↔RETURN; `status`: OPEN | CLOSED | ORPHAN_RETURN).

**Result/Review:** `activity` (group theo **UPN + Date**; `type_source ∈ {EVENT,RULE}`,
`linked_event_id` → `purpose_event`), `activity_item` (asset trong activity, trỏ về pair
nguồn), `activity_feedback` (training data cho ML).

> **Phân biệt `IN` vs `RETURN`:** `RETURN` bắt buộc ghép với `OUT` đang mở (đóng
> `movement_pair`); `IN` là sự kiện nhập kho độc lập, không đóng cặp.

### 7.3. SQL DDL (PostgreSQL)

```sql
-- ENUM TYPES
CREATE TYPE gate_type       AS ENUM ('IN', 'OUT');
CREATE TYPE direction_type  AS ENUM ('IN', 'OUT', 'RETURN');
CREATE TYPE reader_status   AS ENUM ('OK', 'FAULTY');
CREATE TYPE asset_status    AS ENUM ('AVAILABLE', 'OUT', 'RESERVED', 'MAINTENANCE');
CREATE TYPE pair_status     AS ENUM ('OPEN', 'CLOSED', 'ORPHAN_RETURN');
CREATE TYPE activity_status AS ENUM ('PENDING_REVIEW', 'CONFIRMED', 'REJECTED');
CREATE TYPE feedback_action AS ENUM ('CONFIRM', 'EDIT_TYPE', 'SPLIT', 'MERGE', 'REJECT');
CREATE TYPE type_source     AS ENUM ('EVENT', 'RULE');

-- MASTER / REFERENCE
CREATE TABLE asset_category (
    id   SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE
);
CREATE TABLE upn (
    upn         CHAR(12) PRIMARY KEY,               -- mã định danh 12 số
    description VARCHAR(255)
);
CREATE TABLE zone (
    id   SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL
);
CREATE TABLE gate (
    id      SERIAL PRIMARY KEY,
    name    VARCHAR(50) NOT NULL,
    type    gate_type   NOT NULL,
    zone_id INT REFERENCES zone(id)
);
CREATE TABLE reader (
    id      SERIAL PRIMARY KEY,
    gate_id INT REFERENCES gate(id),
    status  reader_status NOT NULL DEFAULT 'OK'
);
CREATE TABLE operator (
    id       SERIAL PRIMARY KEY,
    name     VARCHAR(150) NOT NULL,
    badge_id VARCHAR(50) UNIQUE
);
CREATE TABLE activity_type (
    id   SERIAL PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE
);
-- Purpose Event: nguồn nghiệp vụ mang mục đích hoạt động (link theo upn + event_date).
CREATE TABLE purpose_event (
    id         VARCHAR(40) PRIMARY KEY,           -- vd EV-1001, SO-8842
    type       VARCHAR(50) NOT NULL,              -- Rental|Training|Maintenance|Internal Usage
    upn        CHAR(12) NOT NULL REFERENCES upn(upn),
    event_date DATE NOT NULL,
    ref        VARCHAR(50),                        -- số tham chiếu nghiệp vụ
    note       VARCHAR(255)
);
CREATE INDEX idx_pevent_upn_date ON purpose_event (upn, event_date);
CREATE TABLE asset (
    id          SERIAL PRIMARY KEY,
    rfid_tag    VARCHAR(50) NOT NULL UNIQUE,
    upn         CHAR(12) REFERENCES upn(upn),
    name        VARCHAR(200) NOT NULL,
    category_id INT REFERENCES asset_category(id),
    status      asset_status NOT NULL DEFAULT 'AVAILABLE',
    value       NUMERIC(14,2)
);
CREATE INDEX idx_asset_rfid ON asset(rfid_tag);
CREATE INDEX idx_asset_upn  ON asset(upn);

-- TRANSACTION — MOVEMENT LOG (partition theo ngày)
CREATE TABLE movement_log (
    id             BIGSERIAL,
    rfid_tag       VARCHAR(50) NOT NULL,
    asset_id       INT REFERENCES asset(id),
    direction      direction_type NOT NULL,
    gate_id        INT REFERENCES gate(id),
    reader_id      INT REFERENCES reader(id),
    operator_id    INT REFERENCES operator(id),
    ts             TIMESTAMPTZ NOT NULL,
    rssi           REAL,
    is_duplicate   BOOLEAN NOT NULL DEFAULT FALSE,
    dedup_group_id BIGINT,
    PRIMARY KEY (id, ts)
) PARTITION BY RANGE (ts);
CREATE TABLE movement_log_2026_07_21 PARTITION OF movement_log
    FOR VALUES FROM ('2026-07-21') TO ('2026-07-22');
CREATE INDEX idx_mlog_tag_ts  ON movement_log (rfid_tag, ts);
CREATE INDEX idx_mlog_asset   ON movement_log (asset_id, ts);
CREATE INDEX idx_mlog_gate_ts ON movement_log (gate_id, ts);

-- TRANSACTION — MOVEMENT PAIR (OUT <-> RETURN)
CREATE TABLE movement_pair (
    id            BIGSERIAL PRIMARY KEY,
    asset_id      INT REFERENCES asset(id),
    out_log_id    BIGINT,
    return_log_id BIGINT,
    out_ts        TIMESTAMPTZ,
    return_ts     TIMESTAMPTZ,
    duration_min  INT,
    status        pair_status NOT NULL DEFAULT 'OPEN'
);
CREATE INDEX idx_pair_asset  ON movement_pair (asset_id);
CREATE INDEX idx_pair_status ON movement_pair (status);

-- RESULT / REVIEW
CREATE TABLE activity (
    id                BIGSERIAL PRIMARY KEY,
    activity_date     DATE NOT NULL,
    upn               CHAR(12) REFERENCES upn(upn),
    type_suggested_id INT REFERENCES activity_type(id),
    type_confirmed_id INT REFERENCES activity_type(id),
    confidence        REAL,
    type_source       type_source NOT NULL DEFAULT 'RULE',   -- EVENT (từ purpose_event) | RULE
    linked_event_id   VARCHAR(40) REFERENCES purpose_event(id),
    status            activity_status NOT NULL DEFAULT 'PENDING_REVIEW',
    gate_id           INT REFERENCES gate(id),
    reviewed_by       INT REFERENCES operator(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_at       TIMESTAMPTZ
);
CREATE INDEX idx_activity_date_status ON activity (activity_date, status);

CREATE TABLE activity_item (
    id               BIGSERIAL PRIMARY KEY,
    activity_id      BIGINT REFERENCES activity(id) ON DELETE CASCADE,
    asset_id         INT REFERENCES asset(id),
    movement_pair_id BIGINT REFERENCES movement_pair(id),
    direction        direction_type
);
CREATE INDEX idx_actitem_activity ON activity_item (activity_id);

CREATE TABLE activity_feedback (
    id          BIGSERIAL PRIMARY KEY,
    activity_id BIGINT REFERENCES activity(id) ON DELETE CASCADE,
    old_type_id INT REFERENCES activity_type(id),
    new_type_id INT REFERENCES activity_type(id),
    action      feedback_action NOT NULL,
    user_id     INT REFERENCES operator(id),
    ts          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_feedback_activity ON activity_feedback (activity_id);

INSERT INTO activity_type (name) VALUES
    ('Rental'), ('Training'), ('Maintenance'), ('Internal Usage'), ('Other');
```

> **Lưu ý:** PK `movement_log` gồm `(id, ts)` do PostgreSQL yêu cầu partition key nằm trong
> PK. `out_log_id`/`return_log_id` không đặt FK cứng để tránh ràng buộc qua partition —
> kiểm tra toàn vẹn ở tầng ứng dụng.

---

## 8. Flow & Pseudocode

### 8.1. Flowchart — Luồng xử lý tổng thể

```mermaid
flowchart TD
    A([RFID Reader đọc tag]) --> B[B1: Ingest & Normalize]
    B --> C{B2: Duplicate?<br/>cùng tag+gate+dir<br/>trong N giây}
    C -- Yes --> C1[Đánh dấu is_duplicate] --> D
    C -- No --> D[B3: Pairing theo direction]
    D --> D1{direction?}
    D1 -- OUT --> D2[Mở OPEN movement_pair]
    D1 -- RETURN --> D3{Có OUT mở<br/>của asset?}
    D3 -- Yes --> D4[Đóng pair → CLOSED]
    D3 -- No --> D5[flag ORPHAN_RETURN]
    D1 -- IN --> D6[Nhập kho độc lập]
    D2 --> E
    D4 --> E
    D5 --> E
    D6 --> E[B4: Sessionization<br/>UPN + Date; time-gap + gate tách phiên]
    E --> LP{B4.5: Có Purpose Event<br/>khớp UPN + Date?}
    LP -- Yes --> LE[type = event.type<br/>source=EVENT, conf≈0.98]
    LP -- No --> F[B5: Suggest Type<br/>rule-based, source=RULE]
    LE --> G[B6: Edge-case resolution]
    F --> G[B6: Edge-case resolution]
    G --> H[(B7: Draft Activity<br/>PENDING_REVIEW)]
    H --> I{{B8: User Review}}
    I -- Confirm --> J[CONFIRMED]
    I -- Edit/Split/Merge --> K[Cập nhật activity]
    I -- Reject --> L[REJECTED]
    J --> M[B9: activity_feedback]
    K --> M
    L --> M
```

### 8.2. Pseudocode — Dedup, Pairing, Sessionize, Suggest

```text
function deduplicate(logs, WINDOW = 5s):
    sort logs by (rfid_tag, gate, direction, ts)
    for each group G same (rfid_tag, gate, direction):
        prev = null
        for log in G by ts:
            if prev != null AND (log.ts - prev.ts) <= WINDOW:
                log.is_duplicate = true
            else:
                log.is_duplicate = false; prev = log
    return logs where is_duplicate = false

function build_pairs(clean_logs):
    open = {}; pairs = []
    for log in clean_logs by ts:
        switch log.direction:
            case OUT:    p = Pair(out=log, status=OPEN); open[asset]=p; pairs.add(p)
            case RETURN: if open[asset]: close(open[asset], log); del open[asset]
                         else: pairs.add(Pair(return=log, status=ORPHAN_RETURN))
            case IN:     mark_stock_in(log)   // độc lập
    return pairs                              // OPEN còn lại = missing RETURN (EC2)

function sessionize(out_events, GAP = 15min):
    clusters = []; current = null
    for e in sort(out_events by ts):
        same = (e.gate == last.gate OR adjacent) AND e.upn == last.upn
        if current AND (e.ts - last.ts) <= GAP AND same: current.add(e)
        else: push(current); current = new Cluster([e])
    return clusters

function classify(cluster, purpose_events):          // B4.5 + B5
    ev = find(purpose_events, e => e.upn == cluster.upn AND e.date == cluster.date)
    if ev:                                            // link nghiệp vụ -> ưu tiên cao
        return { type: ev.type, confidence: 0.98,
                 type_source: EVENT, linked_event_id: ev.id }
    return suggest_type(cluster)                       // fallback rule-based

function suggest_type(cluster):                        // B5 fallback (source=RULE)
    for type in ACTIVITY_TYPES:
        s = category_match + duration_signal + gate_signal + historical_prior
        scores[type] = s
    return argmax(softmax(scores)) with type_source = RULE   // (type, confidence)
```

### 8.3. Sequence — Review & Confirm

```mermaid
sequenceDiagram
    actor User
    participant UI as React UI
    participant API as NodeJS API
    participant DB as Database
    User->>UI: Mở màn Review (date=21/7)
    UI->>API: GET /activities?date=21/7&status=PENDING_REVIEW
    API->>DB: query activities + items
    DB-->>API: Draft Activity
    API-->>UI: [Activity#1 Rental 96%, ...]
    User->>UI: Confirm / Edit type
    UI->>API: POST /activities/1/confirm {type}
    API->>DB: status=CONFIRMED + activity_feedback
    API-->>UI: 200
```

### 8.4. State — Vòng đời Asset

```mermaid
stateDiagram-v2
    [*] --> AVAILABLE: IN (nhập kho)
    AVAILABLE --> OUT: OUT (mang ra)
    OUT --> AVAILABLE: RETURN (trả về)
    AVAILABLE --> MAINTENANCE
    MAINTENANCE --> AVAILABLE
    AVAILABLE --> RESERVED: có purpose event
    RESERVED --> OUT: xuất theo purpose event
```

---

## 9. API Design

| Method | Endpoint | Mục đích |
|---|---|---|
| `POST` | `/api/movements/ingest` | Nhận batch log từ reader |
| `GET`  | `/api/purpose-events?date=` | Danh sách Purpose Event (nguồn gán type) |
| `POST` | `/api/grouping/run` | Chạy pipeline B2–B7 (nạp purpose events để link) |
| `GET`  | `/api/activities?date=&status=` | Danh sách Draft Activity |
| `GET`  | `/api/activities/:id` | Chi tiết activity + log nguồn |
| `POST` | `/api/activities/:id/confirm` | Confirm (kèm type nếu chỉnh) |
| `PATCH`| `/api/activities/:id` | Edit: đổi type, thêm/bớt asset, split/merge |
| `POST` | `/api/activities/:id/reject` | Reject |
| `GET`  | `/api/movements/outstanding` | Asset chưa trả (missing return) |
| `GET`  | `/api/inventory` | Tồn kho on-hand theo UPN (IN+RETURN−OUT) |
| `GET`  | `/api/assets` | Danh sách thiết bị + trạng thái + di chuyển gần nhất |
| `GET`  | `/api/assets/:ref` | Chi tiết 1 thiết bị + lịch sử di chuyển |
| `GET`  | `/api/summary` | Counts (pending/confirmed/outstanding) |

---

## 10. UI / Wireframe

```
┌───────────────────────────────────────────────┐
│  Activities to Review        [Date: 21/07] ▼   │
├───────────────────────────────────────────────┤
│  ▸ Activity #1   Rental   98% 🔗 SO-8842 [Conf] │
│      Camera Sony FX3, Tripod, LED, Mic         │
│      OUT 08:00 Gate A → RETURN 13:10 Gate A     │
│      [Edit type] [Split] [Reject]              │
│  ▸ Activity #2   Internal Usage 98% 🔗 IU-3310 │
│      Laptop Dell XPS, Projector Epson          │
│  ▸ Activity #3   Training  82% ⚙ rule   [Conf] │
│  ⚠ Outstanding: Monitor Dell 27 (OUT, no return)│
└───────────────────────────────────────────────┘
```

- Card gấp/mở; badge confidence màu (xanh ≥90%, vàng ≥75%, đỏ <75%).
- **Badge nguồn type:** `🔗 {ref}` khi type đến từ Purpose Event (source=EVENT); `⚙ rule`
  khi rule-based (source=RULE) → nhắc user verify kỹ hơn.
- Bulk action: "Confirm all > 90%".
- Panel **Outstanding** cảnh báo asset OUT chưa trả.

---

## 11. Scalability — triệu log/ngày

**Nguyên tắc:** tách Ingest khỏi Grouping · xử lý stream/incremental · partition theo
gate/ngày · UI chỉ đọc bảng kết quả đã tổng hợp · stateless compute scale ngang.

```mermaid
flowchart LR
    R[RFID Readers] -->|batch/stream| GW[Ingest API<br/>autoscale]
    GW --> Q[(Kafka / Kinesis<br/>partition by gate)]
    Q --> S[Stream Processor<br/>dedup + pairing<br/>per-key state]
    S --> RAW[(Movement Log<br/>partition theo ngày)]
    S --> SESS[Sessionizer<br/>windowed]
    SESS --> SUG[Type Suggester<br/>rule + ML async]
    SUG --> ACT[(Activity Store<br/>bảng tổng hợp)]
    ACT --> API[Review API] --> UI[React UI]
    ACT -.feedback.-> FS[(Feedback)] -.retrain.-> SUG
```

- **Ingestion:** API stateless sau LB → **queue** (partition key = `gate_id` để giữ đúng
  thứ tự thời gian mỗi cổng), producer gộp batch.
- **Stream processing:** consumer stateful (Kafka Streams/Flink), 1 partition ↔ xử lý tuần
  tự. Dedup = cửa sổ trượt TTL ngắn. Pairing = open-movement-per-asset trong state store
  (RocksDB/Redis). Scale = tăng partition + consumer.
- **Sessionization + Suggest:** windowed clustering theo `(gate, upn)`; rule inline, ML
  batch-score async không chặn. Incremental — chỉ xử lý cửa sổ mới.
- **Storage:** `movement_log` partition theo ngày, tiering dữ liệu cũ sang cold storage
  (S3/Parquet); `activity` là bảng nhỏ tổng hợp; read replica cho analytics.
- **Serving UI:** query Activity Store (vài trăm activity/ngày) + cache Redis, **không**
  chạm log thô.
- **Reliability:** idempotency theo `(tag, gate, ts, reader)`; backpressure qua queue;
  dead-letter queue cho log lỗi; reprocessing bằng replay; autoscale theo consumer-lag.

**Ước lượng:** 1 triệu log/ngày ≈ **~12 log/s** (đỉnh ~120/s) → rất nhẹ; kiến trúc dư tới
hàng chục triệu/ngày chỉ bằng thêm partition + node, **không đổi thiết kế**. Bản chất
pipeline giữ nguyên; chỉ đổi *nơi chạy* (batch → stream) và *nơi lưu* (RAM → queue + DB).

---

## 12. MVP đã xây dựng

Monorepo demo trên Web (React + NodeJS) chạy toàn bộ pipeline qua **Kafka + PostgreSQL**
(Docker). DDL mục 7.3 là target production; MVP dùng schema rút gọn idempotent
(`backend/src/db/schema.sql`).

**Luồng dữ liệu:** readers → `POST /api/movements/ingest` (hoặc demo simulate/generate) →
**Kafka topic `movement-logs`** → `kafka/consumer.js` → bảng `movement_log` (idempotent theo
`ingest_key = tag|gate|dir|ts`). `POST /api/grouping/run` đọc log + **purpose_event** từ
Postgres → `runPipeline(logs, events)` → lưu `activity`/`activity_item`. UI đọc REST.

**Layout:**
- `backend/` — NodeJS + Express (ESM). `src/pipeline/` = `dedup → pairing → sessionize →
  linkPurpose → suggestType`, orchestrate bởi `index.js#runPipeline`. `src/kafka/`
  (producer/consumer), `src/repo.js` (Postgres data-access), `src/db/` (schema+seed+migrate),
  `src/server.js` REST API. Docker: Postgres 16 + Kafka (KRaft) + kafka-ui.
- `frontend/` — React + Vite. Review board song ngữ VI/EN: stats, activity cards (dropdown
  type + badge confidence + **badge nguồn 🔗 event / ⚙ rule** + Confirm/Reject/Split/Merge),
  panel Outstanding, nút Simulate / Run grouping / Generate demo.

**Chạy:**
```bash
docker compose up -d                          # Postgres + Kafka + kafka-ui
cd backend  && npm install && npm start        # :4000 (prestart tự db:up + migrate; chạy consumer)
cd frontend && npm install && npm run dev       # :5173 (proxy /api -> :4000)
```
**Test:** `cd backend && npm test` — 11 scenario (S1–S9) phủ EC1–EC5 + orphan return +
group-by-UPN + type suggestion + mixed box (pipeline thuần, không cần infra).

**Kết quả demo** (dataset mẫu, 2026-07-21): 3 nhóm link **Purpose Event** (UPN-A → Rental
🔗 SO-8842; UPN-B → Internal Usage 🔗 IU-3310; UPN-C → Training 🔗 TR-2211, conf ≈98%),
Monitor 10:30 **tách nhóm** do time-gap + flag **Outstanding**, duplicate TAG0001 được lọc.
Nút **Generate demo** sinh thêm nhóm ngẫu nhiên gồm cả link-event lẫn rule-based fallback.

---

*Tài liệu hoàn chỉnh — thay thế vai trò tổng hợp của các file Docs riêng lẻ.
Chi tiết mô hình Purpose Event & UPN: [`PurposeEvents_Design.md`](./PurposeEvents_Design.md);
phân tích mâu thuẫn nguồn: [`Inconsistencies.md`](./Inconsistencies.md).*
