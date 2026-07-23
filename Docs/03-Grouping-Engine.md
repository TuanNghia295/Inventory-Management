# 03 — Auto Grouping Engine ⭐

> Tài liệu trọng tâm. Mã nguồn: `backend/src/pipeline/`.

## 0. Tổng quan pipeline

```
rawLogs (N log thô từ Postgres)
   │
   ├─ B2  deduplicate      cửa sổ trượt theo khoá     O(N log N)
   │       ↓ logs sạch
   ├─ B3  buildPairs       máy trạng thái theo tag    O(N log N)
   │       ↓ pairs (OPEN / CLOSED / ORPHAN_RETURN)
   ├─ ⚠   detectExceptions duyệt theo trục thời gian  O(N log N)
   │       ↓ exceptions
   ├─ B4  sessionize       gom cụm 1 chiều (gap)      O(P log P)
   │       ↓ clusters
   ├─ B4.5 linkPurpose     nối (UPN + ngày)           O(C·E)
   │       ↓ type từ EVENT, hoặc rơi xuống B5
   └─ B5  suggestType      chấm điểm luật + softmax   O(P·T)
           ↓
   activities · outstanding · exceptions · stats
```

Tổng thể **O(N log N)**, chi phối bởi các lần sắp xếp. Toàn bộ chạy in-memory,
một luồng, không I/O.

Điều phối: `pipeline/index.js` → `runPipeline()`.

---

## B2 — Khử trùng lặp (`dedup.js`)

### Vấn đề
Ăng-ten RFID đọc lại cùng một thẻ nhiều lần khi thẻ nằm trong vùng phủ sóng. Một
lần thiết bị đi qua cổng có thể sinh 5–20 log giống hệt nhau.

### Thuật toán — cửa sổ trượt trên khoá tổ hợp

**Khoá:** `(rfidTag, gate, direction)` · **Cửa sổ:** `5000 ms`

```
sắp xếp logs theo (khoá, ts)          # gom log cùng khoá thành khối liền nhau
prev ← null
với mỗi log theo thứ tự đó:
    nếu prev cùng khoá với log VÀ log.ts − prev.ts ≤ 5000ms:
        bỏ log            # đọc trùng
    ngược lại:
        giữ log; prev ← log
trả về logs đã giữ, sắp lại theo ts
```

### Vì sao là "trượt" chứ không phải "cố định"

`prev` được cập nhật thành log **vừa giữ**, không phải log vừa xét. Một chuỗi đọc
liên tục cách nhau 3s (3s, 6s, 9s, 12s) sẽ bị gom hết về một — đúng bản chất vật lý
"thẻ vẫn đang trong vùng phủ". Cửa sổ cố định 5s sẽ cắt sai ở mốc 6s.

### Vì sao khoá gồm cả `gate` và `direction`

`OUT` ở Gate A rồi `OUT` ở Gate B trong 5s là **hai sự kiện thật** (thiết bị đi qua
hai cổng), không phải trùng lặp. Nếu chỉ khoá theo tag sẽ mất mát dữ liệu.

### Tham số

| Tham số | Giá trị | Hiệu chỉnh |
|---------|---------|-----------|
| `DEDUP_WINDOW_MS` | `5000` | Tăng nếu ăng-ten đọc dày; giảm nếu có thao tác quét lặp hợp lệ trong thời gian ngắn |

**Độ phức tạp:** O(N log N) thời gian, O(N) bộ nhớ.

---

## B3 — Ghép cặp OUT ↔ RETURN (`pairing.js`)

### Vấn đề
Cần biết "thiết bị này ra rồi có quay lại không, bao lâu?" — nhưng phải phân biệt
với `IN` (nhập kho độc lập, không thuộc chu kỳ mượn-trả nào).

### Thuật toán — máy trạng thái theo từng tag

```
open ← Map<rfidTag, pair>      # các pair đang mở
với mỗi log theo thứ tự thời gian tăng dần:
    OUT:
        pair ← {tag, asset, upn, outTs, outGate, status: OPEN}
        open[tag] ← pair;  thêm pair vào kết quả
    RETURN:
        nếu open[tag] tồn tại:
            đóng pair: returnTs, returnGate,
                       durationMin = (returnTs − outTs)/60000,
                       status ← CLOSED
            xoá open[tag]
        ngược lại:
            thêm pair {returnTs, status: ORPHAN_RETURN}   # trả mà chưa từng ra
    IN:
        bỏ qua              # nhập kho độc lập, không tạo pair
```

### Ba trạng thái pair và ý nghĩa

| Trạng thái | Nghĩa | Hệ quả xuôi dòng |
|-----------|-------|------------------|
| `CLOSED` | Ra rồi đã trả | Có `durationMin` → tín hiệu cho B5 |
| `OPEN` | Ra, chưa trả | Vào danh sách **"Chưa trả"** (outstanding) |
| `ORPHAN_RETURN` | Trả mà không có OUT trước | Sinh **ngoại lệ**, không vào cụm |

### Điểm tinh tế: tra cứu asset

```js
const asset = assetByTag[log.rfidTag] || { name: log.rfidTag, category: 'Unknown' };
```

Thẻ lạ **không làm hỏng pipeline** — nó đi tiếp với `category: 'Unknown'` và được
đánh dấu ngoại lệ. Bảng `assetByTag` được **nạp từ DB** (không phải hằng số trong
code), nên khi người dùng đăng ký một thẻ lạ, lần chạy sau nó đã được nhận diện.

**Độ phức tạp:** O(N log N) thời gian, O(số tag đang mở) bộ nhớ.

---

## ⚠ Phát hiện ngoại lệ (`detectExceptions` trong `pairing.js`)

Chạy song song với dòng chính, **không** làm thay đổi kết quả gom nhóm.

### 1. `UNKNOWN_TAG` — quét một lượt
Thẻ xuất hiện trong log `OUT`/`RETURN` nhưng không có trong danh mục asset.
Khử trùng bằng `Set` → mỗi thẻ lạ chỉ báo một lần.

### 2. `ORPHAN_RETURN` — lọc từ pairs
Mọi pair có `status === 'ORPHAN_RETURN'`, tức `RETURN` mà thẻ chưa từng có `OUT`
mở cặp trước đó. Vì `outTs = null` nên pair này **không lọt vào cụm nào** ở B4 —
nó chỉ đi ra dưới dạng ngoại lệ. Nguyên nhân thực tế và cách xử lý:
[07 §3.1](07-Exception-Handling.md#31-orphan_return--trả-không-cặp).

### 3. `DOUBLE_OUT` — duyệt theo trục thời gian (đếm số lần mở)

```
openCount ← Map<tag, số nguyên>
với mỗi log theo thứ tự thời gian tăng dần:
    OUT:
        nếu openCount[tag] ≥ 1:  báo DOUBLE_OUT      # ra khi đang ở ngoài
        openCount[tag] += 1
    RETURN:
        nếu openCount[tag] > 0: openCount[tag] −= 1
```

**Vì sao không dùng "đếm pair còn OPEN cuối pipeline":** cách đó **bỏ sót** trường
hợp `OUT → OUT → RETURN`. Sau khi RETURN đóng bớt một pair, cuối cùng chỉ còn 1
pair OPEN → tưởng là bình thường. Bug thật đã gặp. Cách duyệt thời gian phát hiện
vi phạm **tại thời điểm xảy ra**, không phụ thuộc trạng thái cuối.

**Độ phức tạp:** O(N log N).

---

## B4 — Gom cụm phiên (`sessionize.js`)

### Vấn đề
100 pair `OUT` trong một buổi sáng thuộc về bao nhiêu hoạt động? Cần cắt thành các
cụm có ngữ cảnh đồng nhất.

### Thuật toán — gom cụm 1 chiều theo khoảng cách thời gian

Chỉ pair **có `outTs`** tham gia (bỏ orphan return). Sắp theo `outTs`, quét tuyến
tính:

```
với mỗi pair p (đã sắp theo outTs):
    last ← pair cuối của cụm hiện tại
    gap  ← (p.outTs − last.outTs) / 60000            # phút
    cùngNgữCảnh ← (p.outGate == last.outGate) VÀ (p.upn == last.upn)

    nếu gap ≤ 15 phút VÀ cùngNgữCảnh:
        thêm p vào cụm hiện tại
    ngược lại:
        chốt cụm hiện tại; mở cụm mới bắt đầu từ p
```

### Ba tiêu chí cắt cụm

| Tiêu chí | Cắt khi | Tình huống thực tế |
|----------|---------|-------------------|
| **Thời gian** | `gap > 15 phút` | Người đến muộn lấy thêm đồ → hoạt động khác |
| **Cổng** | `outGate` khác | Hai cổng khác nhau = hai chuyến hàng |
| **UPN** | `upn` khác | Nhóm sản phẩm khác = phiếu khác |

### Vì sao đo gap với **pair liền trước**, không phải với đầu cụm

Đây là gom cụm kiểu **chuỗi liên kết** (single-linkage). 100 asset của một hộp đi
qua cổng cách nhau 2 giây mỗi cái, tổng thời gian 200 giây — nếu đo với đầu cụm và
ngưỡng là 15 phút thì vẫn ổn, nhưng một hộp 1000 asset sẽ bị cắt vô cớ. Đo với
pair liền trước cho phép **cụm dài tuỳ ý miễn là dòng chảy không đứt quãng** —
đúng bản chất "một chuyến hàng liên tục".

Đánh đổi: một dòng chảy đều đặn không nghỉ sẽ không bao giờ bị cắt theo thời gian.
Trong thực tế `gate` + `upn` đã đóng vai trò ranh giới, và người dùng có nút
**Tách / Gộp** để chỉnh tay.

### Tham số

| Tham số | Giá trị | Ý nghĩa |
|---------|---------|---------|
| `GAP_THRESHOLD_MIN` | `15` | Khoảng lặng tối đa trong một hoạt động |

**Độ phức tạp:** O(P log P) sắp xếp + O(P) quét.

---

## B4.5 — Nối Purpose Event (`linkPurpose.js`)

Bước quyết định **mục đích** của hoạt động.

```js
export function classifyCluster(cluster, upn, date, events = []) {
  const ev = events.find((e) => e.upn === upn && e.date === date);
  if (ev) return { type: ev.type, confidence: 0.98, typeSource: 'EVENT',
                   linkedEventId: ev.id, linkedEventRef: ev.ref, ... };
  const { type, confidence, scores } = suggestType(cluster);   // rơi xuống B5
  return { type, confidence, scores, typeSource: 'RULE', linkedEventId: null, ... };
}
```

### Khoá nối: `(UPN, ngày)`

| Vì sao dùng khoá này | |
|---|---|
| **UPN** | Phiếu nghiệp vụ được lập theo **nhóm sản phẩm**, không theo từng thẻ. Người lập phiếu viết "5 máy quay Sony A7", không viết ra 5 mã thẻ |
| **Ngày** | Đủ mịn để tách các phiếu khác nhau, đủ thô để chịu được lệch giờ giữa lúc lập phiếu và lúc hàng thực sự qua cổng |

### Kỷ luật `confidence`

- `EVENT` → **`0.98`** cố định. Không phải xác suất — là "dữ liệu nghiệp vụ khẳng
  định vậy". Chừa 0.02 vì việc **nối** vẫn có thể sai (khớp nhầm phiếu).
- `RULE` → xác suất softmax **thật** từ B5, thường 0.3–0.7.

Khoảng cách rõ rệt này giúp người duyệt nhìn số là biết cần soi kỹ cái nào. UI in
kèm badge `🔗 từ SO-8842` hoặc `⚙ gợi ý theo rule`.

**Độ phức tạp:** O(C·E) — quét tuyến tính danh sách event cho mỗi cụm. Với E lớn
thì thay bằng `Map` khoá `upn|date` để về O(C).

---

## B5 — Đoán loại bằng luật (`suggestType.js`)

Chỉ chạy khi **không** nối được Purpose Event.

### Thuật toán — cho điểm tuyến tính + softmax

**Bước 1 — ma trận ái lực category × loại hoạt động**

| | Camera | Lighting | Audio | Accessory | IT |
|---|---|---|---|---|---|
| **Rental** | 3 | 3 | 2 | 2 | 0 |
| **Training** | 1 | 1 | 2 | 2 | 2 |
| **Internal Usage** | 0 | 0 | 1 | 1 | 3 |
| **Maintenance** | 1 | 1 | 1 | 1 | 1 |
| **Other** | 0 | 0 | 0 | 0 | 0 |

Diễn giải: đồ quay phim/ánh sáng ra khỏi kho → nhiều khả năng cho thuê. Đồ IT ra
khỏi kho → nhiều khả năng dùng nội bộ.

**Bước 2 — cộng điểm**

```
với mỗi loại t:
    s[t] ← 0.5                              # prior, để "Other" không bao giờ về 0
    với mỗi asset trong cụm:
        s[t] += ÁI_LỰC[t][category(asset)]

    avgDur ← trung bình durationMin của các pair đã CLOSED
    nếu avgDur tồn tại:
        nếu t == Rental                        và avgDur ≥ 240 phút:  s[t] += 2
        nếu t ∈ {Internal Usage, Training}     và avgDur <  240 phút: s[t] += 1
```

Tín hiệu thời lượng: mượn ≥ 4 tiếng thiên về cho thuê; mượn ngắn thiên về dùng nội
bộ / đào tạo.

**Bước 3 — softmax (ổn định số học)**

```
probs[t] = exp(s[t] − max(s)) / Σ exp(s[i] − max(s))
```

Trừ `max(s)` để tránh tràn số khi cụm lớn (điểm cộng dồn theo số asset). Kết quả:
`type` = argmax, `confidence` = xác suất của nó, `scores` = toàn bộ phân phối
(lưu JSONB → UI vẽ được thanh so sánh).

### Vì sao là softmax chứ không phải chuẩn hoá tuyến tính

Softmax cho **độ tự tin nhạy theo quy mô cụm**. Cụm 1 máy quay: điểm sát nhau →
confidence ~0.35, engine "chưa chắc". Cụm 10 máy quay: chênh lệch được khuếch đại →
confidence ~0.85. Đúng trực giác: càng nhiều bằng chứng cùng hướng thì càng chắc.
Chuẩn hoá tuyến tính sẽ cho cùng một con số ở cả hai trường hợp.

### Vì sao dùng luật thay vì ML trong MVP

| | Rule-based | ML |
|---|---|---|
| Dữ liệu huấn luyện | không cần | cần hàng nghìn nhãn |
| Giải thích được | có — chỉ được ra ô nào cộng điểm | khó |
| Tất định | có | không nhất thiết |
| Cải thiện | sửa bảng số | huấn luyện lại |

Hệ thống **chưa có dữ liệu gán nhãn**. Bảng `activity_feedback` ghi lại mọi lần
người dùng sửa loại — đó chính là tập huấn luyện đang được tích luỹ. Khi đủ dữ
liệu, thay `suggestType()` bằng lời gọi mô hình; chữ ký hàm giữ nguyên.

**Độ phức tạp:** O(P·T), T = 5 loại → thực tế là O(P).

---

## Tổng hợp: từ cụm → activity (`index.js`)

```js
const startHms = cluster.pairs[0].outTs.slice(11, 19).replace(/:/g, '');
id = `ACT-${date}-${upn}-${startHms}`
```

Ba đầu ra:

| Đầu ra | Nguồn | Đích UI |
|--------|-------|---------|
| `activities` | các cụm đã phân loại | "Hoạt động cần duyệt" |
| `outstanding` | pair `status === 'OPEN'` | "Chưa trả" |
| `exceptions` | `detectExceptions` | Modal "Ngoại lệ cần xử lý" |

`stats`: `{ duplicatesRemoved, pairs, exceptions }` — hiển thị ngay để chứng minh
engine đã làm gì ("đã lọc 12 bản trùng → gợi ý 4 hoạt động").

---

## Bảng tham số điều chỉnh

| Tham số | File | Mặc định | Ảnh hưởng nếu tăng |
|---------|------|----------|-------------------|
| `DEDUP_WINDOW_MS` | `dedup.js` | 5000 ms | Lọc trùng mạnh hơn, rủi ro mất sự kiện thật |
| `GAP_THRESHOLD_MIN` | `sessionize.js` | 15 phút | Cụm to hơn, ít hoạt động hơn |
| `EVENT_CONFIDENCE` | `linkPurpose.js` | 0.98 | Độ tin cậy của nguồn nghiệp vụ |
| `CATEGORY_AFFINITY` | `suggestType.js` | ma trận trên | Định hướng đoán loại |
| `BASE` | `suggestType.js` | 0.5 | Prior — cao hơn → phân phối phẳng hơn |
| Ngưỡng thời lượng | `suggestType.js` | 240 phút | Ranh giới "mượn dài" |

---

## Kiểm thử

`backend/test/scenarios.test.js` — 11 test, chạy bằng `node --test`, **không cần
hạ tầng**:

| Test | Kiểm chứng |
|------|-----------|
| S1 | Đọc trùng trong cửa sổ gom về một |
| S1b | Đọc ngoài cửa sổ **không** bị coi là trùng |
| S2 | `OUT` không có `RETURN` → OPEN, vào danh sách chưa trả |
| S3 | Đến muộn quá ngưỡng gap → tách hoạt động riêng |
| S3b | Đến muộn trong ngưỡng → vẫn cùng hoạt động |
| S4 | Cùng thời điểm nhưng khác cổng → tách |
| S5 | `OUT` ngày 1 + `RETURN` ngày 2 vẫn ghép cặp; hoạt động lấy ngày `OUT` |
| S6 | `RETURN` không có `OUT` trước → `ORPHAN_RETURN`, không crash |
| S7 | Cùng cổng/thời điểm nhưng khác UPN → tách |
| S8 | Bộ máy quay → `Rental`; đồ IT → `Internal Usage` |
| S9 | Lô hỗn hợp phức tạp: mọi item đều rơi vào một nhóm xác định |

Ngoài ra, các hành vi sau đã được kiểm chứng bằng test tạm trong quá trình sửa lỗi
(chưa đưa vào bộ test thường trực — **đây là khoảng trống cần bổ sung**): ưu tiên
EVENT hơn RULE, phát hiện `DOUBLE_OUT` khi có `RETURN` xen giữa, và **ổn định ID
khi đảo thứ tự log**.
