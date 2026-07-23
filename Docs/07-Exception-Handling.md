# 07 — Xử lý ngoại lệ

Phân tích đầy đủ 31 tình huống: [`reference/ComplexBox_Scenario.md`](reference/ComplexBox_Scenario.md)

## 1. Kịch bản gốc

> "Một hộp hàng đưa ra ngoài có **100 asset** và **nhiều UPN** khác nhau. Có cái đã
> tạo phiếu, có cái đã nhập kho, có cái đã xuất rồi. Xử lý thế nào?"

Đây là kịch bản khó nhất vì nó phá vỡ mọi giả định đơn giản: một cụm không đồng
nhất về UPN, các asset không cùng trạng thái, và cổng đọc thì bắn ra một dòng log
liên tục không có ranh giới rõ ràng.

## 2. Bản đồ 31 ngoại lệ (6 nhóm)

| Nhóm | Số ca | Ví dụ |
|------|-------|-------|
| **A. Đọc RFID** | 7 | đọc trùng, đọc sót, đọc lẫn cổng bên cạnh, đầu đọc lỗi, thẻ nhân bản, **thẻ lạ**, sai hướng |
| **B. Trạng thái asset** | 6 | **xuất trùng**, **trả không cặp**, OUT mà chưa từng IN, IN khi đang ở ngoài, asset thuộc phiếu khác, tồn âm |
| **C. Nghiệp vụ / mục đích** | 5 | không có phiếu, nhiều phiếu cùng UPN cùng ngày, phiếu sai ngày, hộp trộn nhiều mục đích, phiếu bị huỷ |
| **D. Gom nhóm** | 5 | hộp bị cắt làm đôi, hai chuyến bị gộp làm một, đến muộn, đổi cổng giữa chừng, phiên bắc cầu qua nửa đêm |
| **E. Số lượng** | 3 | thực quét < kỳ vọng (thiếu), > kỳ vọng (thừa), phiếu không ghi số lượng |
| **F. Kỹ thuật** | 5 | trùng khi replay, lệch múi giờ, consumer chạy lại, tách/gộp đồng thời, mất trạng thái resolved |

## 3. Ba loại ĐÃ CÀI ĐẶT

Chọn ba ca có tần suất cao nhất và hậu quả nặng nhất, tự động phát hiện được từ
chính dòng log:

| Loại | Phát hiện thế nào | Vì sao nguy hiểm |
|------|-------------------|------------------|
| `UNKNOWN_TAG` | Thẻ trong log `OUT`/`RETURN` không có trong danh mục asset | Thiết bị rời kho mà **không ai biết nó là gì** |
| `DOUBLE_OUT` | Duyệt theo trục thời gian: `OUT` khi `openCount ≥ 1` | Kho **đếm âm**; hoặc đã có một lần `RETURN` bị sót |
| `ORPHAN_RETURN` | Pair có `RETURN` mà không có `OUT` trước | Hàng quay về từ hư không → sổ sách không khớp |

Thuật toán chi tiết: [03 §Phát hiện ngoại lệ](03-Grouping-Engine.md#-phát-hiện-ngoại-lệ-detectexceptions-trong-pairingjs).

**Nguyên tắc:** engine **không bao giờ tự sửa dữ liệu**. Nó phát hiện, phân loại,
đưa lên UI cho người xử lý. Tự động "sửa" một lần đọc sai chính là cách làm hỏng
sổ sách kho một cách âm thầm.

### 3.1 `ORPHAN_RETURN` — "trả không cặp"

Đây là ca dễ bị hiểu nhầm nhất, nên giải thích kỹ.

Máy trạng thái ghép cặp hoạt động như sau: `OUT` **mở** một cặp cho thẻ, `RETURN`
**đóng** cặp đang mở của thẻ đó. Khi gặp `RETURN` mà thẻ này chưa từng có `OUT`
(`open.get(tag)` rỗng), không có gì để đóng:

```js
case 'RETURN': {
  const pair = open.get(log.rfidTag);
  if (pair) { /* đóng cặp bình thường, tính durationMin */ }
  else {
    pairs.push({ ..., outTs: null, outGate: null,
                 returnTs: log.ts, status: 'ORPHAN_RETURN' });
  }
}
```

*Orphan* = mồ côi: lần `RETURN` này không có `OUT` cha để thuộc về.

**Về mặt vật lý:** hàng quay về từ hư không. Có thiết bị đi vào kho qua cổng mà hệ
thống chưa từng ghi nhận nó rời kho — tồn kho bị `+1` cho một món mà sổ sách vẫn
đang coi là nằm trong kho.

**Ba nguyên nhân thực tế:**

| Nguyên nhân | Chuyện gì đã xảy ra |
|---|---|
| Đầu đọc bỏ sót lúc xuất | Thiết bị có ra thật, nhưng cổng không bắt được log `OUT`. Lúc trả thì bắt được → mất vế đầu |
| Chạy grouping trên khoảng thời gian bị cắt | `OUT` xảy ra hôm qua, nhưng đang lọc log theo hôm nay → vế `OUT` nằm ngoài tập dữ liệu |
| Suy sai hướng ở cổng hai chiều | Một lần đi qua bị gán nhầm `RETURN` thay vì `OUT` |

**Hệ quả trong pipeline:** pair `ORPHAN_RETURN` có `outTs = null`, mà `sessionize()`
chỉ nhận pair **có `outTs`** — nên nó **không lọt vào cụm hoạt động nào**. Nó chỉ đi
ra ngoài dưới dạng ngoại lệ:

```js
{ type: 'ORPHAN_RETURN', rfidTag, assetName, gate, ts,
  detail: 'RETURN nhưng không có OUT trước đó' }
```

Engine **không bịa ra một log `OUT`** để chữa cháy — làm vậy là âm thầm ghi vào sổ
kho một sự kiện chưa bao giờ xảy ra.

`ORPHAN_RETURN` và `DOUBLE_OUT` là **cặp đối xứng** của nhau: một bên thừa `RETURN`,
một bên thừa `OUT`. Cả hai đều là triệu chứng của cùng một bệnh — **chuỗi trạng thái
của thẻ bị đứt gãy** — nên thường xuất hiện cùng nhau khi một đầu đọc hoạt động chập
chờn.

## 4. Ngoại lệ phải hành động được, không chỉ để xem

Ba hành động, ánh xạ đúng ba cách sự việc thực sự được giải quyết:

| Hành động | Khi nào | Hệ thống làm gì |
|-----------|---------|-----------------|
| **Đã xử lý** (acknowledge) | Đã kiểm tra ngoài đời, không cần đổi dữ liệu | `resolved = true`, ẩn khỏi panel, giữ lại làm dấu vết kiểm toán |
| **Đăng ký thẻ** | Thẻ lạ thực ra là thiết bị thật chưa nhập danh mục | Tạo bản ghi `asset` (tag, tên, loại, UPN) + **cập nhật tại chỗ** mọi `activity_item` đang mang thẻ đó |
| **Bỏ qua** | Đọc rác, thẻ của người ngoài đi ngang | Xoá item khỏi hoạt động; nếu hoạt động rỗng thì xoá luôn hoạt động |

### 4.1 Cập nhật tại chỗ khi đăng ký thẻ

```sql
UPDATE activity_item SET asset_ref = $2, asset_name = $3, category = $4
WHERE category = 'Unknown' AND asset_name = $1;   -- $1 = mã thẻ
```

Không cần chạy lại toàn bộ grouping. Người dùng bấm "Lưu" là thấy tên thiết bị
thật hiện ra ngay trong thẻ hoạt động. Nếu bắt họ chạy lại pipeline chỉ để thấy
kết quả thì luồng xử lý bị đứt gãy.

### 4.2 Chặn duyệt khi còn thẻ lạ

Một hoạt động còn item `Unknown` thì **không cho bấm Duyệt**:

```jsx
const unknownCount = a.items.filter((it) => it.category === 'Unknown').length;
<button disabled={unknownCount > 0} title={t('unknownBlock')}>Duyệt</button>
```

Duyệt một hoạt động chứa thiết bị không xác định nghĩa là **ghi vào sổ chính thức
một dòng vô nghĩa**. Chặn cứng ở UI buộc người dùng phải quyết định: đăng ký, hay
bỏ qua.

## 5. Giữ trạng thái xử lý qua các lần chạy lại

Ngoại lệ được tính lại từ đầu ở mỗi lần grouping — nhưng đánh dấu "đã xử lý" của
người dùng thì không được mất. Giải quyết bằng **chữ ký ổn định theo nội dung**:

```
sig = type | rfidTag | ts
```

Xem cơ chế upsert tại [04 §4](04-Data-Model.md#4-giữ-trạng-thái-xử-lý-ngoại-lệ-qua-các-lần-chạy-lại).
Điểm mấu chốt: cột `resolved` **không** nằm trong mệnh đề `DO UPDATE`, nên việc
tính lại làm mới phần mô tả mà không xoá quyết định của con người.

## 6. Đối soát số lượng (nhóm E)

Kiểm tra ở tầng **phiếu**, bổ sung cho việc kiểm tra ở tầng **thẻ**:

| Phiếu | Kỳ vọng | Thực quét | Kết quả |
|-------|---------|-----------|---------|
| SO-8842 | 4 | 4 | ✅ Khớp |
| SO-8843 | 3 | 3 | ✅ Khớp |
| SO-8844 | 4 | 3 | ⚠️ **Thiếu 1** |

`SHORT` = có thứ đáng lẽ phải ra mà chưa ra (bỏ quên trong kho, hoặc đọc sót).
`OVER` = có thứ ra ngoài mà không nằm trong phiếu (lấy nhầm, hoặc thẻ lạ).

Đây là lưới an toàn cho những ca mà **không có log nào bất thường cả** — kiểu lỗi
mà việc soi từng log không bao giờ bắt được, vì cái sai nằm ở chỗ **thiếu** log.

## 7. Nhóm D — ngoại lệ gom nhóm, xử lý bằng con người

Hộp bị cắt làm đôi, hay hai chuyến bị gộp làm một, **không tự phát hiện được** —
không có tín hiệu nào trong dữ liệu cho biết ranh giới đúng nằm ở đâu. Xử lý bằng
công cụ thủ công:

- **Tách** — chọn một số thiết bị, đẩy sang hoạt động mới
- **Gộp** — chọn nhiều hoạt động, nhập làm một

Sau khi tách/gộp, `rescoreActivity()` chạy lại B5 trên tập item mới và đặt
`type_source = 'RULE'`, `linked_event_id = NULL` — vì thành phần đã đổi thì việc
nối phiếu cũ không còn giá trị. Hoạt động quay lại `PENDING_REVIEW`.

## 8. Trình bày ngoại lệ trên giao diện

Đã chuyển từ panel nằm dưới đáy trang sang **thanh cảnh báo + modal**:

```
┌────────────────────────────────────────────────────────┐
│ ⚠  3 ngoại lệ cần xử lý            [ Xem & xử lý → ]   │  ← ngay dưới thanh pipeline
└────────────────────────────────────────────────────────┘
```

Lý do: mục đích chính của MVP là trình diễn **gom nhóm tự động**. Một panel ngoại
lệ dài nằm dưới đáy khiến người dùng phải cuộn qua nó, làm loãng thông điệp chính.
Thanh cảnh báo giữ mức độ hiển thị (không bỏ sót) nhưng chiếm một dòng; nội dung
chi tiết nằm trong modal chỉ mở khi cần. Nút **"Tạo tình huống lỗi"** tự mở modal
ngay để phục vụ demo.

## 9. Còn lại gì (đã cân nhắc, chưa làm)

| Ca | Vì sao hoãn |
|----|-------------|
| Thẻ nhân bản (một tag ở hai cổng cùng lúc) | Cần đồng bộ đồng hồ giữa các cổng; hiếm |
| Đầu đọc chết (không có log nào) | Cần giám sát tình trạng thiết bị, nằm ngoài pipeline |
| Nhiều phiếu cùng UPN cùng ngày | Hiện lấy phiếu đầu khớp; cần luật phân bổ theo số lượng |
| Phiên bắc cầu qua nửa đêm | Ngày của hoạt động lấy theo `OUT` (đã kiểm chứng bằng test S5) |
