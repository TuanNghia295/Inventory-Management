# RFID Movement Auto Grouping — Database Design & Flow

> Tài liệu thiết kế **toàn bộ database** và mô tả **luồng hoạt động** của bài toán
> bằng ER Diagram, Flowchart và Pseudocode. Đi kèm `Solution.md`.

---

## 1. ER Diagram (Tổng thể)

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
    REQUEST ||--o{ ACTIVITY : "linked_to"

    ASSET_CATEGORY {
        int    id PK
        string name
    }
    UPN {
        string upn PK "mã định danh 12 số"
        string description
    }
    ASSET {
        int    id PK
        string rfid_tag UK
        string upn FK
        string name
        int    category_id FK
        string status "AVAILABLE|OUT|RESERVED|MAINTENANCE"
        decimal value
    }
    ZONE {
        int    id PK
        string name
    }
    GATE {
        int    id PK
        string name
        string type "IN|OUT"
        int    zone_id FK
    }
    READER {
        int    id PK
        int    gate_id FK
        string status "OK|FAULTY"
    }
    OPERATOR {
        int    id PK
        string name
        string badge_id
    }
    REQUEST {
        int    id PK
        string ref_code
        string type "RENTAL|TRAINING|..."
        date   created_date
    }
    MOVEMENT_LOG {
        bigint id PK
        string rfid_tag
        int    asset_id FK
        string direction "IN|OUT|RETURN"
        int    gate_id FK
        int    reader_id FK
        int    operator_id FK
        datetime ts
        float  rssi
        boolean is_duplicate
        bigint dedup_group_id
    }
    MOVEMENT_PAIR {
        bigint id PK
        int    asset_id FK
        bigint out_log_id FK
        bigint return_log_id FK
        datetime out_ts
        datetime return_ts
        int    duration_min
        string status "OPEN|CLOSED|ORPHAN_RETURN"
    }
    ACTIVITY_TYPE {
        int    id PK
        string name "Rental|Training|Maintenance|Internal Usage|Other"
    }
    ACTIVITY {
        bigint id PK
        date   activity_date
        string upn FK
        int    type_suggested_id FK
        int    type_confirmed_id FK
        float  confidence
        string status "PENDING_REVIEW|CONFIRMED|REJECTED"
        int    gate_id FK
        int    request_id FK
        int    reviewed_by FK
        datetime created_at
        datetime reviewed_at
    }
    ACTIVITY_ITEM {
        bigint id PK
        bigint activity_id FK
        int    asset_id FK
        bigint movement_pair_id FK
        string direction "OUT|RETURN|IN"
    }
    ACTIVITY_FEEDBACK {
        bigint id PK
        bigint activity_id FK
        int    old_type_id
        int    new_type_id
        string action "CONFIRM|EDIT_TYPE|SPLIT|MERGE|REJECT"
        int    user_id FK
        datetime ts
    }
```

---

## 2. Chi tiết các bảng

### 2.1. Master / Reference
| Bảng | Vai trò | Ghi chú |
|---|---|---|
| `asset_category` | Danh mục loại asset (Camera, IT, Audio…) | Dùng để suggest activity type |
| `upn` | Mã định danh 12 số | 1 UPN gắn nhiều asset/product |
| `asset` | Thiết bị vật lý, map 1-1 với RFID tag | `status` phản ánh trạng thái hiện thời |
| `zone` / `gate` | Khu vực & cổng | `gate.type` = IN hoặc OUT (2 OUT + 1 IN) |
| `reader` | Đầu đọc RFID | Track `status` để phát hiện reader lỗi |
| `operator` | Người quét thẻ ra/vào | **Cần bổ sung** — tăng độ chính xác grouping |
| `request` | Phiếu mượn / booking nếu có | Map trực tiếp activity → giảm suy đoán |
| `activity_type` | 5 loại activity | Rental/Training/Maintenance/Internal/Other |

### 2.2. Transaction
| Bảng | Vai trò |
|---|---|
| `movement_log` | Log thô mỗi lần đọc tag. `direction ∈ {IN, OUT, RETURN}`. `is_duplicate`/`dedup_group_id` cho B2 |
| `movement_pair` | Cặp OUT ↔ RETURN sau ghép. `status`: OPEN (chưa trả), CLOSED, ORPHAN_RETURN |

### 2.3. Result / Review
| Bảng | Vai trò |
|---|---|
| `activity` | Draft/Confirmed activity — group theo **UPN + type + date** |
| `activity_item` | Chi tiết asset trong 1 activity, trỏ về `movement_pair` nguồn |
| `activity_feedback` | Ghi lại mọi Confirm/Edit/Split/Merge → training data cho ML |

> **Phân biệt `IN` vs `RETURN`:** `movement_log.direction` giữ cả 3 giá trị.
> `RETURN` bắt buộc ghép với 1 `OUT` đang mở (đóng `movement_pair`);
> `IN` là sự kiện nhập kho độc lập, không đóng cặp.

---

## 3. Flowchart — Luồng xử lý tổng thể

```mermaid
flowchart TD
    A([RFID Reader đọc tag]) --> B[B1: Ingest & Normalize<br/>map Tag→Asset, chuẩn hoá time]
    B --> C{B2: Duplicate?<br/>cùng tag+gate+dir<br/>trong N giây}
    C -- Yes --> C1[Đánh dấu is_duplicate<br/>gộp dedup_group] --> D
    C -- No --> D[B3: Pairing theo direction]

    D --> D1{direction?}
    D1 -- OUT --> D2[Mở OPEN movement_pair]
    D1 -- RETURN --> D3{Có OUT mở<br/>của asset?}
    D3 -- Yes --> D4[Đóng pair → CLOSED]
    D3 -- No --> D5[flag ORPHAN_RETURN]
    D1 -- IN --> D6[Sự kiện nhập kho độc lập]

    D2 --> E
    D4 --> E
    D5 --> E
    D6 --> E[B4: Sessionization / Clustering<br/>gom theo time-gap + gate + UPN]
    E --> F[B5: Suggest Activity Type + Confidence]
    F --> G[B6: Edge-case resolution<br/>missing IN, cross-day, reader lỗi]
    G --> H[(B7: Lưu Draft Activity<br/>status=PENDING_REVIEW)]
    H --> I{{B8: User Review}}
    I -- Confirm --> J[status=CONFIRMED]
    I -- Edit/Split/Merge --> K[Cập nhật activity]
    I -- Reject --> L[status=REJECTED]
    J --> M[B9: Ghi activity_feedback<br/>→ cải thiện model/rule]
    K --> M
    L --> M
```

---

## 4. Flowchart — Sessionization & Grouping (B4)

```mermaid
flowchart TD
    S([Danh sách event OUT đã dedup,<br/>sort theo ts]) --> T[cluster = event đầu tiên]
    T --> U{Còn event kế tiếp?}
    U -- No --> Z([Xuất các cluster])
    U -- Yes --> V[Lấy event e]
    V --> W{gap ts với event trước<br/>≤ GAP_THRESHOLD<br/>AND cùng/liền kề gate<br/>AND cùng UPN?}
    W -- Yes --> X[Thêm e vào cluster hiện tại] --> U
    W -- No --> Y[Chốt cluster cũ,<br/>mở cluster mới với e] --> U
```

---

## 5. Pseudocode

### 5.1. B2 — Deduplication
```text
function deduplicate(logs, WINDOW = 5s):
    sort logs by (rfid_tag, gate, direction, ts)
    group_id = 0
    for each group G of logs having same (rfid_tag, gate, direction):
        prev = null
        for log in G ordered by ts:
            if prev != null AND (log.ts - prev.ts) <= WINDOW:
                log.is_duplicate = true
                log.dedup_group_id = prev.dedup_group_id
            else:
                group_id += 1
                log.is_duplicate = false
                log.dedup_group_id = group_id
                prev = log
    return logs where is_duplicate = false   // đại diện mỗi nhóm
```

### 5.2. B3 — Pairing OUT ↔ RETURN (phân biệt IN)
```text
function build_pairs(clean_logs):
    open = {}                      // asset_id -> open MovementPair
    pairs = []
    for log in clean_logs ordered by ts:
        switch log.direction:
            case OUT:
                p = MovementPair(asset=log.asset_id, out_log=log,
                                 out_ts=log.ts, status=OPEN)
                open[log.asset_id] = p
                pairs.append(p)
            case RETURN:
                if open contains log.asset_id:
                    p = open[log.asset_id]
                    p.return_log = log; p.return_ts = log.ts
                    p.duration_min = minutes(log.ts - p.out_ts)
                    p.status = CLOSED
                    remove open[log.asset_id]
                else:
                    pairs.append(MovementPair(asset=log.asset_id,
                                 return_log=log, status=ORPHAN_RETURN))
            case IN:
                // nhập kho độc lập, không đóng cặp OUT
                mark_stock_in(log)
    // các pair còn OPEN = missing RETURN (Edge Case 2)
    return pairs
```

### 5.3. B4 — Sessionization / Clustering
```text
function sessionize(out_events, GAP = 15min):
    sort out_events by ts
    clusters = []
    current = null
    for e in out_events:
        if current == null:
            current = new Cluster([e]); continue
        last = current.last_event
        same_context = (e.gate == last.gate OR adjacent(e.gate, last.gate))
                       AND (e.upn == last.upn)
        if (e.ts - last.ts) <= GAP AND same_context:
            current.add(e)
        else:
            clusters.append(current)
            current = new Cluster([e])
    if current != null: clusters.append(current)
    return clusters
```

### 5.4. B5 — Suggest Type + Confidence
```text
function suggest_type(cluster):
    scores = {}                    // activity_type -> score
    for type in ACTIVITY_TYPES:
        s = 0
        s += category_match(cluster.categories, type)     // Camera+Tripod+Light → Rental
        s += duration_signal(cluster.avg_duration, type)  // dài ngày → Rental
        s += gate_signal(cluster.gate, type)
        s += historical_prior(cluster.asset_set, type)    // combo đã confirm trước đó
        if cluster.request != null AND request.type == type:
            s += REQUEST_STRONG_BONUS
        scores[type] = s
    probs = softmax(scores)
    best = argmax(probs)
    return (best, confidence = probs[best])
```

### 5.5. B6 — Edge cases (rút gọn)
```text
function resolve_edge_cases(pairs, clusters):
    for p in pairs where p.status == OPEN and older_than(p, SLA):
        flag "OUTSTANDING / missing return"          // EC2
    detect readers with abnormal read rate -> flag FAULTY   // reader lỗi
    // EC5 cross-day: pair xác định theo out_ts/return_ts, không giới hạn 1 ngày
    // activity.activity_date = date(out_ts); vẫn hiển thị được theo ngày
```

---

## 6. Sequence Diagram — Review & Confirm (B8)

```mermaid
sequenceDiagram
    actor User
    participant UI as React UI
    participant API as NodeJS API
    participant DB as Database

    User->>UI: Mở màn Review (date=21/7)
    UI->>API: GET /activities?date=21/7&status=PENDING_REVIEW
    API->>DB: query activities + items
    DB-->>API: danh sách Draft Activity
    API-->>UI: [Activity#1 Rental 96%, ...]
    User->>UI: Confirm Activity#1 (hoặc Edit type)
    UI->>API: POST /activities/1/confirm {type}
    API->>DB: update status=CONFIRMED, ghi activity_feedback
    DB-->>API: OK
    API-->>UI: 200
    UI-->>User: Cập nhật danh sách
```

---

## 7. Ánh xạ trạng thái Asset

```mermaid
stateDiagram-v2
    [*] --> AVAILABLE: IN (nhập kho)
    AVAILABLE --> OUT: OUT (mang ra)
    OUT --> AVAILABLE: RETURN (trả về)
    AVAILABLE --> MAINTENANCE: chuyển bảo trì
    MAINTENANCE --> AVAILABLE: xong
    AVAILABLE --> RESERVED: có request
    RESERVED --> OUT: xuất theo request
```

---

## 8. SQL DDL (PostgreSQL)

> Dialect PostgreSQL. Dùng `ENUM` cho các giá trị cố định, `BIGINT` cho bảng log
> khối lượng lớn, và **partition theo ngày** cho `movement_log` (Scalability).

```sql
-- ========================================================
--  ENUM TYPES
-- ========================================================
CREATE TYPE gate_type       AS ENUM ('IN', 'OUT');
CREATE TYPE direction_type  AS ENUM ('IN', 'OUT', 'RETURN');
CREATE TYPE reader_status   AS ENUM ('OK', 'FAULTY');
CREATE TYPE asset_status    AS ENUM ('AVAILABLE', 'OUT', 'RESERVED', 'MAINTENANCE');
CREATE TYPE pair_status     AS ENUM ('OPEN', 'CLOSED', 'ORPHAN_RETURN');
CREATE TYPE activity_status AS ENUM ('PENDING_REVIEW', 'CONFIRMED', 'REJECTED');
CREATE TYPE feedback_action AS ENUM ('CONFIRM', 'EDIT_TYPE', 'SPLIT', 'MERGE', 'REJECT');

-- ========================================================
--  MASTER / REFERENCE
-- ========================================================
CREATE TABLE asset_category (
    id      SERIAL PRIMARY KEY,
    name    VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE upn (
    upn         CHAR(12) PRIMARY KEY,               -- mã định danh 12 số
    description VARCHAR(255)
);

CREATE TABLE zone (
    id      SERIAL PRIMARY KEY,
    name    VARCHAR(100) NOT NULL
);

CREATE TABLE gate (
    id       SERIAL PRIMARY KEY,
    name     VARCHAR(50) NOT NULL,
    type     gate_type   NOT NULL,
    zone_id  INT REFERENCES zone(id)
);

CREATE TABLE reader (
    id       SERIAL PRIMARY KEY,
    gate_id  INT REFERENCES gate(id),
    status   reader_status NOT NULL DEFAULT 'OK'
);

CREATE TABLE operator (
    id        SERIAL PRIMARY KEY,
    name      VARCHAR(150) NOT NULL,
    badge_id  VARCHAR(50) UNIQUE
);

CREATE TABLE activity_type (
    id      SERIAL PRIMARY KEY,
    name    VARCHAR(50) NOT NULL UNIQUE           -- Rental, Training, Maintenance, Internal Usage, Other
);

CREATE TABLE request (
    id            SERIAL PRIMARY KEY,
    ref_code      VARCHAR(50) NOT NULL UNIQUE,
    type          VARCHAR(50),
    created_date  DATE NOT NULL DEFAULT CURRENT_DATE
);

CREATE TABLE asset (
    id           SERIAL PRIMARY KEY,
    rfid_tag     VARCHAR(50) NOT NULL UNIQUE,
    upn          CHAR(12) REFERENCES upn(upn),
    name         VARCHAR(200) NOT NULL,
    category_id  INT REFERENCES asset_category(id),
    status       asset_status NOT NULL DEFAULT 'AVAILABLE',
    value        NUMERIC(14,2)
);
CREATE INDEX idx_asset_rfid ON asset(rfid_tag);
CREATE INDEX idx_asset_upn  ON asset(upn);

-- ========================================================
--  TRANSACTION — MOVEMENT LOG (partition theo ngày)
-- ========================================================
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

-- Ví dụ partition theo ngày (tạo tự động bằng job / pg_partman)
CREATE TABLE movement_log_2026_07_21 PARTITION OF movement_log
    FOR VALUES FROM ('2026-07-21') TO ('2026-07-22');

CREATE INDEX idx_mlog_tag_ts  ON movement_log (rfid_tag, ts);
CREATE INDEX idx_mlog_asset   ON movement_log (asset_id, ts);
CREATE INDEX idx_mlog_gate_ts ON movement_log (gate_id, ts);

-- ========================================================
--  TRANSACTION — MOVEMENT PAIR (OUT <-> RETURN)
-- ========================================================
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

-- ========================================================
--  RESULT / REVIEW
-- ========================================================
CREATE TABLE activity (
    id                 BIGSERIAL PRIMARY KEY,
    activity_date      DATE NOT NULL,
    upn                CHAR(12) REFERENCES upn(upn),
    type_suggested_id  INT REFERENCES activity_type(id),
    type_confirmed_id  INT REFERENCES activity_type(id),
    confidence         REAL,
    status             activity_status NOT NULL DEFAULT 'PENDING_REVIEW',
    gate_id            INT REFERENCES gate(id),
    request_id         INT REFERENCES request(id),
    reviewed_by        INT REFERENCES operator(id),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_at        TIMESTAMPTZ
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
    id           BIGSERIAL PRIMARY KEY,
    activity_id  BIGINT REFERENCES activity(id) ON DELETE CASCADE,
    old_type_id  INT REFERENCES activity_type(id),
    new_type_id  INT REFERENCES activity_type(id),
    action       feedback_action NOT NULL,
    user_id      INT REFERENCES operator(id),
    ts           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_feedback_activity ON activity_feedback (activity_id);

-- ========================================================
--  SEED — Activity Types
-- ========================================================
INSERT INTO activity_type (name) VALUES
    ('Rental'), ('Training'), ('Maintenance'), ('Internal Usage'), ('Other');
```

> **Lưu ý:** `movement_log.id` dùng `BIGSERIAL` (ở trên gõ minh hoạ) và khoá chính gồm
> `(id, ts)` do PostgreSQL yêu cầu partition key nằm trong PK khi partition theo `ts`.
> `out_log_id` / `return_log_id` trỏ tới `movement_log` nhưng **không** đặt FK cứng để
> tránh ràng buộc qua partition — kiểm tra toàn vẹn ở tầng ứng dụng.

---

*Kết hợp với `Solution.md` để có đầy đủ Business Analysis, API, UI và Scalability.*
