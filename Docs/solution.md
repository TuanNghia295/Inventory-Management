# RFID Movement Auto Grouping – Solution Design

## 0. Context & Goal
Hệ thống Inventory Management sử dụng RFID để ghi nhận việc thiết bị ra/vào kho. Mỗi lần RFID Reader đọc tag sẽ sinh ra Movement Log (Movement Event). Hàng chục nghìn logs/ngày gây tốn thời gian cho nhân viên trong việc tự gán mỗi log vào một Activity (Rental, Training, Maintenance, Internal Usage, Other).

**Mục tiêu:** Tự động group các movement logs thành các **Activity Groups/Activity Proposals**, sau đó người dùng chỉ **Review & Confirm** (hoặc chỉnh sửa) thay vì xử lý từng log.

**Dữ liệu hiện có (theo mô tả):**
- Movement Log tối thiểu có:
  - `tag` (ID tag/asset)
  - `timestamp` (ngày/giờ)
  - `direction`: `IN` / `OUT`
  - `reader_location` (vị trí/door/zone)
- Hạ tầng cửa:
  - **2 cổng OUT** (OUT door A, OUT door B)
  - **1 cổng IN** (IN door)
- Mapping UPN:
  - iPhone có **mã định danh (UPN/device id)**.
  - UPN có thể gắn cho **nhiều Product**, mô tả “chuỗi 12 chữ số”.
- Grouping:
  - Group theo **UPN + date**
  - Trong ngày đó: bao nhiêu product ra/vào
  - Group theo **Asset + Activity + date**
- Tracking theo Activity:
  - `IN`, `OUT`, và `Return`
  - **Return = IN** về mặt ý nghĩa (ví dụ mượn đồ xong trả lại thì “trả” được gắn Return)
- Rule-based cần giải quyết scenario phức tạp:
  - Ví dụ “một hộp sản phẩm đưa ra ngoài” gồm **100 assets** nhiều UPN khác nhau:
    - có cái **đã tạo request**
    - có cái **đã nhập hàng**
    - có cái **đã xuất**
    - phải phân biệt để group & đề xuất đúng Activity

---

## 1. Business Analysis

### 1.1 Nên group movement logs theo tiêu chí nào?
**Nguyên tắc:** Group theo “ngữ cảnh” (context) để giảm workload cho nhân viên và tăng độ chính xác.

#### (A) Partition theo thời gian & thiết bị
1. **Date partition**: xử lý theo từng ngày (theo yêu cầu).
2. **UPN partition**: trong cùng một ngày, group theo từng UPN (iPhone/device id).

> Output UI có thể là: “Ngày 21/7 – UPN A – Activity Proposals”.

#### (B) Truy vết theo cửa & thứ tự sự kiện
3. **Reader location / door**: phân loại sự kiện đi từ/out và vào/in.
4. **Sequence of events per asset**:
   - Với mỗi `asset/tag`, cần dựng **timeline IN/OUT/Return** trong ngày (và có thể nhìn qua biên ngày nếu cần).
5. **Activity boundaries**:
   - Activity “Rental/Training/…” thường là một “đợt” (session/episode), trong đó nhiều assets được OUT ra rồi sau đó Return/IN lại.

#### (C) Granularity Activity cho UI
6. **Activity grouping theo Activity candidate + Asset set**:
   - Một Activity proposal chứa tập assets thuộc UPN/date và có chung pattern sequence phù hợp với Activity type.

### 1.2 Những thông tin nào cần bổ sung nếu hệ thống chưa có?
Movement logs hiện chỉ có tag/time/inout/location. Để phân biệt Rental vs Training vs Maintenance chính xác, thường cần thêm dữ liệu tham chiếu:

1. **Asset registry / metadata**
   - `asset_id/tag` mapping → loại thiết bị (camera/tripod/laptop…)
   - loại tài sản có ảnh hưởng mạnh đến Activity candidate.
2. **UPN-Product assignment**
   - UPN/device id ↔ product(s)/asset(s) mapping “chuỗi 12 chữ số”.
3. **Request / Order / Check-in-check-out records (nếu tồn tại)**
   - trạng thái: request created / received / shipped/exported / returned.
   - Thông tin này đặc biệt quan trọng cho scenario “hộp nhiều asset” có assets ở nhiều trạng thái.
4. **Rules configuration**
   - cấu hình whitelist/blacklist assets theo Activity
   - cấu hình mapping door/location → kiểu hoạt động (mang tính nghiệp vụ).
5. **Allowed windows / thresholds**
   - thời gian tối đa giữa OUT và Return cho Rental/Training…
   - ví dụ: Rental thường trả trong X giờ/ngày.

Nếu hệ thống chưa có request/order, rule-based vẫn chạy được nhưng độ chính xác giảm; phần “Review & Confirm” sẽ gánh việc điều chỉnh.

---

## 2. Solution Design

### 2.1 Approach tổng thể (Rule-based + Human-in-the-loop)
Mô hình đề xuất:
1. **Ingestion & Normalization**
   - Chuẩn hoá movement events:
     - chuẩn hoá `direction` từ door/location (nếu hệ thống chỉ gửi location)
     - chuẩn hoá `tag` (asset id)
2. **De-duplication & Sessionization**
   - Xử lý duplicate reads (nhiều event cho cùng tag cùng door cùng khoảng thời gian)
3. **Build per-Asset Timeline**
   - Với mỗi `asset/tag` (trong UPN/date), dựng chuỗi event theo thứ tự thời gian:
     - OUT events
     - IN events
     - xác định event IN nào là **Return** (IN sau OUT của cùng asset trong cùng episode)
4. **Rule Engine để tạo Activity Candidates**
   - Từ timeline + metadata + request status (nếu có), rule engine sinh ra:
     - Activity type candidate
     - confidence score
     - lý do (explanation) cho UI
5. **Cluster assets vào Activity Proposal**
   - Gom assets cùng episode theo Activity candidate:
     - cùng “episode window” (từ OUT time đến Return time hoặc end-of-day)
     - cùng UPN + date partition
6. **Human Review & Confirm**
   - UI hiển thị proposal:
     - Activity type (đề xuất)
     - trạng thái tracking IN/OUT/Return cho từng asset
     - list assets thành phần
   - user Confirm/Adjust → ghi audit & feedback.
7. **Learning / Feedback loop (tuỳ chọn)**
   - Ghi lại rule outcome để tinh chỉnh threshold và mapping.

> Với requirement nhấn mạnh rule-based giải quyết scenario phát sinh, phần “Rule Engine” là lõi.

---

### 2.2 Algorithm / Flow (pseudocode)

#### Step 1: Dedupe
Input: raw movement events for (date).
Output: canonical events.

- Với cùng `tag + reader_location + direction` trong khoảng thời gian `Δt` (vd 2-5 giây):
  - giữ lại 1 event (cái có timestamp “đại diện”, hoặc min/max tuỳ logic).

#### Step 2: Partition & normalize
- Partition theo `(UPN, date, asset/tag)`
- Map `reader_location` → `door_type` (OUT_A / OUT_B / IN).

#### Step 3: Build timeline per asset
Cho mỗi asset:
- Sắp xếp events theo timestamp.
- Xử lý “Return = IN”:
  - Nếu trong timeline có một OUT trước đó (episode đang “active”), thì IN tiếp theo được gắn trạng thái `Return`.
  - Nếu IN xuất hiện nhưng không có OUT tương ứng trong cửa sổ → gắn IN nhưng không coi là Return (edge case: missing IN/OUT).
- Tạo “episodes”:
  - episode bắt đầu tại OUT đầu tiên
  - kết thúc tại Return (IN) hoặc end-of-day (nếu vẫn OUT chưa trả)

#### Step 4: Rule engine – propose Activity type
Rule input:
- timeline summary: first_out_time, last_out_time, return_time(s), counts (num_out, num_return), duration
- metadata: asset category/type; maybe request status for that asset/UPN
- door usage pattern: OUT_A vs OUT_B; sequence pattern
- optional: “box export” markers (nếu có)

**Ví dụ rule features:**
- `has_request_created` (true/false)
- `has_received_input` (true/false) (đã nhập hàng)
- `has_exported_out` (true/false)
- `duration_out_to_return`
- `asset_category_group`

**Pseudocode rule:**
```text
for each asset episode in UPN/date:
  candidateScores = {}

  if asset_category in [camera, tripod, light] and duration_out_to_return within [rental_min, rental_max]:
      add score to Rental

  if door pattern indicates training bay OR assets include laptop/monitor group:
      add score to Training

  if asset_category in [device needing maintenance] OR request type is maintenance:
      add score to Maintenance

  if request/order absent but there is OUT from OUT doors and eventual Return within window:
      add score to Internal Usage (low/medium confidence)

  else:
      add score to Other (fallback)

  output proposal: (ActivityType, confidence, explanation)
```

#### Step 5: Cluster assets into Activity Proposal
Trong cùng (UPN, date, ActivityType candidate):
- Nếu assets có episode windows chồng lấp đáng kể (overlap threshold):
  - gom vào cùng Activity proposal
- Tránh gom các episode quá khác nhau:
  - khoảng cách giữa OUT times > threshold → tách proposal

#### Step 6: UI suggestion
- Activity proposal hiển thị:
  - ActivityType đề xuất + confidence
  - tổng số assets
  - timeline aggregate: OUT window, Return window
  - expandable: asset-level tracking (IN/OUT/Return) và door details

---

### 2.3 Giải thích ưu/nhược điểm

#### Ưu điểm
- **Rule-based kiểm soát được nghiệp vụ**: phù hợp requirement “phải giải quyết scenario complex”.
- **Có thể chạy offline/batch mỗi ngày** để xử lý hàng chục nghìn logs.
- **Giải thích được** (explanation per rule) → UI có lý do để user tin tưởng.
- **Human-in-the-loop** giúp cải thiện dần mà không cần huấn luyện ML sớm.

#### Nhược điểm
- Rule phức tạp cho scenario “hộp nhiều asset/ nhiều UPN/ request states”.
- Nếu dữ liệu request/order không đầy đủ → accuracy giảm.
- Cần quản trị rule versioning và threshold tuning theo thời gian.

---

## 3. Database Design

### 3.1 Tables đề xuất

#### (1) movement_event (raw / canonical)
- `id`
- `tag` (asset id)
- `timestamp`
- `direction_raw` (nếu có)
- `door_type` (OUT_A / OUT_B / IN)
- `reader_location`
- `uplink_batch_id` (để tracing ingestion)
- `dedupe_group_key` + `deduped_at` (tuỳ chọn)

#### (2) upn_device
- `upn_id` (device/iPhone identifier)
- `product_code` (chuỗi 12 chữ số) (nếu product code là string 12 số)
- quan hệ mapping sang asset/product.

#### (3) asset_registry
- `asset_tag` / `asset_id`
- `asset_category` (camera/tripod/laptop…)
- metadata khác (optional)

#### (4) asset_upn_mapping
- `asset_tag`
- `upn_id`
- `valid_from`, `valid_to`
- (giúp biết asset thuộc UPN nào trong thời gian nào)

#### (5) activity_proposal
- `id`
- `activity_date`
- `upn_id`
- `activity_type_candidate` (Rental/Training/…)
- `confidence`
- `episode_window_start`, `episode_window_end` (hoặc OUT/Return window)
- `explanation_json` (lý do)
- `status`: `PENDING_REVIEW / CONFIRMED / REJECTED / ADJUSTED`
- `created_at`

#### (6) activity_proposal_item (asset-level tracking)
- `proposal_id`
- `asset_tag`
- `episode_index` (nếu có multi episodes)
- `tracking_out_times[]`
- `tracking_in_times[]`
- `tracking_return_times[]` (Return=IN) + mapping rule
- `item_explanation_json`

#### (7) grouping_run (batch)
- `id`
- `grouping_date`
- `started_at`, `finished_at`
- `rule_version`
- `event_count`
- `status`

#### (8) confirmation_audit
- `id`
- `proposal_id`
- `user_id`
- `action`: CONFIRM / ADJUST / REJECT
- `before_activity_type`, `after_activity_type`
- `diff_json` (assets changed)
- `timestamp`

### 3.2 Indexing & Constraints
- Index movement_event on `(tag, timestamp)`, `(door_type, timestamp)`.
- Index activity_proposal on `(activity_date, upn_id, status)`.
- Unique dedupe key nếu có để đảm bảo idempotency cho ingestion & dedupe.

---

## 4. API Design

### 4.1 Grouping APIs
1. **POST** `/api/grouping/runs`
   - Body: `{ date: "YYYY-MM-DD", upnId?: string, scope?: "all" }`
   - Action: chạy batch grouping cho date (hoặc theo UPN)
   - Response: `{ runId }`

2. **GET** `/api/grouping/runs/{runId}`
   - Trả trạng thái, số lượng proposals/items.

### 4.2 Retrieve proposals for review
3. **GET** `/api/proposals?date=YYYY-MM-DD&upnId=...&status=PENDING_REVIEW`
   - Response: list Activity proposals summary (id, activity_type, confidence, asset count)

4. **GET** `/api/proposals/{proposalId}`
   - Response: chi tiết proposal + items + timeline tracking.

### 4.3 Review & confirm
5. **POST** `/api/proposals/{proposalId}/confirm`
   - Body: `{ confirmedActivityType?: string }`
   - Ghi audit và update status CONFIRMED

6. **POST** `/api/proposals/{proposalId}/adjust`
   - Body:
     ```json
     {
       "activityType": "Rental",
       "items": [
         { "assetTag": "A001", "trackingOverride": "RETURN|IN|OUT", "notes": "..." }
       ]
     }
     ```
   - Update status ADJUSTED + audit.

7. **POST** `/api/proposals/{proposalId}/reject`
   - Body: `{ reason: "..." }`

### 4.4 Explanation & debug
8. **GET** `/api/proposals/{proposalId}/explain`
   - Trả `explanation_json` từng rule đã áp dụng.

---

## 5. UI/Wireframe

### 5.1 Web Review Screen (dành cho nhân viên)
**Trang: /review?date=YYYY-MM-DD&upnId=...**
- Header:
  - Date picker
  - UPN dropdown (hoặc “All UPN”)
  - Button: “Run grouping” (admin) / “Refresh proposals”

- Panel danh sách Activity Proposals:
  - Card/Row mỗi proposal:
    - Activity type (đề xuất)
    - Confidence bar (vd 95%)
    - Asset count
    - Time window (OUT → Return/end)
    - Status badge: PENDING / CONFIRMED

- Click vào proposal → mở drawer/modal:
  - Tab 1: **Overview**
    - Activity type đề xuất
    - Explanation “vì sao hệ thống chọn”
  - Tab 2: **Assets (table)**
    - asset tag
    - category
    - trạng thái tracking: OUT/IN/Return
    - timestamps
  - Tab 3: **Timeline**
    - timeline theo thứ tự thời gian cho UPN/date
  - Bottom actions:
    - Confirm
    - Adjust (select activity type, override items)
    - Reject

### 5.2 Mobile/Scanning flow (tuỳ dự án)
- Khi người dùng quét RFID tại cổng:
  - movement events được gửi lên backend ngay.
- Nhân viên/giám sát có thể xem proposals theo ngày.

---

## 6. Edge Cases

### 6.1 Duplicate reads
- Nhiều lần đọc cùng tag do antenna/motion.
- Xử lý:
  - dedupe theo `tag + door_type + time window`.
  - giữ event đại diện để không “phình” OUT/IN counts.

### 6.2 Missing IN/OUT
- Case: asset OUT nhưng không thấy IN trong cùng ngày.
- Rule:
  - tạo episode kết thúc tại end-of-day (pending return).
  - Activity proposal có thể vẫn được tạo (confidence thấp hơn).
- Case: asset IN nhưng không có OUT trong ngày.
  - có thể là:
    - đã OUT ngày trước → cần nhìn qua biên ngày (lookback window).
    - hoặc đọc sai/return nhầm → UI cần giải thích.

### 6.3 Assets đi nhiều đợt trong ngày
- Một asset có thể OUT→Return→OUT→Return trong cùng date.
- Phải tạo **nhiều episode per asset**.
- Khi cluster assets thành proposal:
  - chỉ gom theo episode windows tương ứng.

### 6.4 Reader lỗi / mất kết nối
- Movement events bị gap.
- Rule-based:
  - confidence giảm khi có “incomplete timeline”.
  - UI hiển thị “partial data warning”.

### 6.5 Scenario complex: “Một hộp nhiều asset, nhiều UPN khác nhau”
Tình huống:
- Một lần “export hộp” có thể làm nhiều asset OUT cùng lúc.
- Assets có thể ở các trạng thái:
  - đã tạo request (planned export)
  - đã nhập hàng (received but not exported yet)
  - đã xuất rồi
- Cách xử lý đề xuất:
  1. Dựng timeline per asset/UPN trong date.
  2. Với từng asset episode:
     - rule engine dựa trên:
       - existence of request/inventory events (nếu có)
       - pattern OUT door selection & timestamps
       - asset category mix
  3. Cluster theo Activity candidate và episode window overlap:
     - Assets “đúng đợt xuất hộp” có OUT times đồng pha → gom chung proposal.
  4. Nếu trong cùng UPN/date có nhiều “đợt”:
     - tách proposal theo OUT window.
  5. Nếu assets thuộc nhiều UPN:
     - partition theo UPN vẫn đúng yêu cầu; mỗi UPN có proposals riêng.
- Kết quả UI:
  - nhân viên review theo UPN/date sẽ thấy “Activity #k” tương ứng,
  - mỗi proposal hiển thị subset assets thuộc đợt export.

### 6.6 Return = IN nhưng ngữ nghĩa khác
- Trong timeline theo Activity:
  - IN sau một OUT active episode → Return
  - IN không có OUT active → IN “không phải Return” (cần ghi warning)

---

## 7. Scalability

Nếu hệ thống xử lý **hàng triệu movement logs mỗi ngày**:

### 7.1 Partition & Storage
- Partition dữ liệu theo `activity_date`.
- Sharding theo `tag` hoặc `upn_id` (tuỳ query patterns).
- Index tối thiểu cho dedupe & timeline build:
  - `(tag, timestamp)` và `(door_type, timestamp)`.

### 7.2 Processing: Batch + Queue + Idempotency
- Dùng background workers:
  - “grouping run” cho từng date partition.
- Idempotency:
  - dedupe_group_key giúp không tạo proposals trùng.
- Parallelism:
  - xử lý theo `(upn_id, date)` hoặc `(tag-range, date)`.

### 7.3 Incremental grouping
- Thay vì chạy lại toàn bộ ngày:
  - chỉ regroup cho range mới (ví dụ events đến muộn).
- Maintain materialized summaries:
  - asset-level timeline summary table/cached view để rule engine đọc nhanh.

### 7.4 Caching & Explain payload control
- UI không cần timeline chi tiết cho mọi proposal:
  - trả summary trước
  - fetch chi tiết khi mở proposal.

---

## 8. Summary of Deliverables Mapping
- **Business Analysis:** tiêu chí group UPN/date, door/location, asset timeline, và yêu cầu dữ liệu bổ sung.
- **Solution Design:** pipeline rule-based + dedupe + sessionization + clustering + human review.
- **Database Design:** movement_event, upn/asset mapping, activity_proposal + proposal items + audit + grouping_run.
- **API Design:** run grouping, list proposals, get details, confirm/adjust/reject, explain.
- **UI/Wireframe:** màn review proposals theo UPN/date với bảng assets + timeline và nút confirm.
- **Edge Cases:** duplicate, missing IN/OUT, multi episodes, reader lỗi, scenario hộp nhiều asset.
- **Scalability:** partition theo date, batch/queue, indexing, incremental grouping.
