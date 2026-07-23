# 01 — Bài toán & Phạm vi

## 1. Vấn đề

Kho thiết bị gắn thẻ RFID. Mỗi lần thiết bị đi qua cổng (gate) hoặc được quét bằng
đầu đọc cầm tay, hệ thống sinh ra **một log chuyển động thô**:

```json
{ "ts": "2026-07-23T08:15:03Z", "rfidTag": "TAG0006", "direction": "OUT",
  "gate": "Gate A", "upn": "100000000002" }
```

Log thô **không có ngữ nghĩa nghiệp vụ**. Một hộp hàng 100 asset đi qua cổng sinh ra
100+ log rời rạc (kèm đọc trùng, đọc sót, đọc lẫn). Người vận hành không thể ngồi
đọc từng dòng.

**Mục tiêu:** tự động gom log thô → **hoạt động (activity)** có ý nghĩa
("Rental phiếu SO-8842 lúc 08:15, 4 thiết bị, Gate A"), gắn đúng **mục đích**, và
chỉ để con người **duyệt** kết quả — không phải nhập liệu.

## 2. Thuật ngữ domain

| Thuật ngữ | Nghĩa | Lưu ý quan trọng |
|-----------|-------|------------------|
| **RFID tag** | Mã thẻ vật lý gắn trên **một** thiết bị | 1 tag ↔ 1 asset |
| **Asset** | Một thiết bị cụ thể (`A006`, "Sony A7 III #2") | |
| **UPN** | Mã định danh **12 chữ số của một NHÓM sản phẩm** (giống SKU) | ⚠️ **1 UPN → nhiều asset**. Đây là điểm hay bị hiểu nhầm thành "ID của thẻ" |
| **Gate** | Cổng đọc RFID (`Gate A`, `Gate B`) | Dùng làm khoá phân vùng Kafka |
| **Movement log** | Một lần đọc thẻ: `(tag, direction, gate, upn, ts)` | Tầng dữ liệu thô |
| **Pair** | Một cặp `OUT → RETURN` của cùng một tag | Đơn vị để gom cụm |
| **Activity** | Cụm pair cùng ngữ cảnh → một hoạt động nghiệp vụ | Sản phẩm đầu ra của engine |
| **Purpose Event** | Sự kiện nghiệp vụ từ **hệ thống khác** (phiếu thuê, phiếu mượn) mang **mục đích** | Nối vào activity theo `(UPN + ngày)` |
| **Exception** | Log bất thường cần người xử lý | Không tự sửa dữ liệu |

## 3. Ba hướng chuyển động và quy ước số lượng

| Direction | Hành vi vật lý | Tác động tồn kho |
|-----------|----------------|------------------|
| `IN` | Dùng đầu đọc quét thẻ để **nhập vào kho** | **+1** |
| `OUT` | Đi ngang cổng ra khỏi kho | **−1** |
| `RETURN` | Đi ngang cổng **quay lại** kho (trả hàng) | **+1** (giống `IN`) |

```
on_hand(UPN) = Σ(IN) + Σ(RETURN) − Σ(OUT)
```

Cách cài đặt thực tế **không cộng dồn theo lịch sử** (dễ sai khi có log trùng /
replay). Thay vào đó lấy **trạng thái mới nhất của mỗi asset**:

- log gần nhất của tag là `OUT` → asset đang ở ngoài
- log gần nhất là `IN`/`RETURN` → asset đang trong kho

Xem SQL tại [04 — Mô hình dữ liệu §5.1](04-Data-Model.md#51-tồn-kho-theo-upn).
Cách này **bất biến với log trùng** và không cần số dư đầu kỳ.

## 4. Mục đích hoạt động đến từ đâu?

> **Loại hoạt động (Rental / Training / Maintenance / Internal Usage) KHÔNG suy ra
> được từ log RFID.** RFID chỉ biết "thiết bị X qua cổng Y lúc Z".

Nên hệ thống có **hai nguồn**, theo thứ tự ưu tiên:

1. **EVENT** (ưu tiên) — nối với một Purpose Event từ dataset nghiệp vụ theo
   `(UPN + ngày)`. Đây là **sự thật**, confidence `0.98`.
2. **RULE** (dự phòng) — khi không có event nào khớp, engine **đoán** bằng luật
   cho điểm theo category + thời lượng mượn. 

UI hiển thị rõ nguồn: `🔗 từ SO-8842` vs `⚙ gợi ý theo rule`. Người duyệt biết ngay
cái nào đáng tin.

## 5. Từ yêu cầu đến thiết kế

Đầu vào của dự án là hai tài liệu: [`reference/Requirement.md`](reference/Requirement.md)
(yêu cầu chức năng) và [`reference/Dataset.md`](reference/Dataset.md) (cấu trúc dữ
liệu mẫu). Quá trình phân tích rút ra **năm nhận định** — mỗi nhận định dẫn thẳng
tới một quyết định thiết kế cụ thể:

| # | Nhận định từ yêu cầu & dataset | Quyết định thiết kế | Cài đặt ở |
|---|---|---|---|
| 1 | Dataset có `UPN` lặp lại trên nhiều asset khác nhau → **UPN là nhóm sản phẩm, không phải mã thẻ** | Gom cụm và nối phiếu đều lấy `UPN` làm chiều nghiệp vụ; `rfid_tag` chỉ là định danh vật lý | [03 §B4](03-Grouping-Engine.md#b4--gom-cụm-phiên-sessionizejs), [B4.5](03-Grouping-Engine.md#b45--nối-purpose-event-linkpurposejs) |
| 2 | Yêu cầu đòi biết "mượn bao lâu / đã trả chưa", nhưng dataset chỉ có các lần đọc rời rạc | Dựng **máy trạng thái ghép cặp `OUT ↔ RETURN`** để tái tạo chu kỳ mượn–trả | [03 §B3](03-Grouping-Engine.md#b3--ghép-cặp-out--return-pairingjs) |
| 3 | Loại hoạt động (Rental, Training…) **không có tín hiệu nào trong log RFID** để suy ra | Tách thành **hai nguồn**: nối dữ liệu nghiệp vụ (EVENT) là chính, luật đoán (RULE) là dự phòng — và **hiển thị rõ nguồn** cho người duyệt | [03 §B4.5, §B5](03-Grouping-Engine.md#b45--nối-purpose-event-linkpurposejs) |
| 4 | Dataset chứa các lần đọc trùng và các `RETURN` không có `OUT` tương ứng → dữ liệu RFID **vốn dĩ nhiễu** | Khử trùng bằng cửa sổ trượt; những gì không khử được thì **phát hiện và đẩy cho người xử lý**, engine không tự sửa dữ liệu | [03 §B2](03-Grouping-Engine.md#b2--khử-trùng-lặp-dedupjs), [07](07-Exception-Handling.md) |
| 5 | Yêu cầu là **hỗ trợ** người vận hành, không phải thay thế họ | Human-in-the-loop: engine đề xuất kèm độ tin cậy; mọi lần con người sửa đều được ghi lại làm dữ liệu học về sau | [02 §2.3](02-Architecture.md#23-human-in-the-loop), [08](08-API-Contract.md) |

Nhận định (3) là chỗ rẽ quan trọng nhất của cả thiết kế: nó biến bài toán từ "đoán
mục đích từ tín hiệu cảm biến" thành "**nối tín hiệu cảm biến với dữ liệu nghiệp vụ
sẵn có**" — chính xác hơn hẳn, và phần đoán chỉ còn là lưới đỡ cho những trường hợp
không có phiếu.

## 6. Trong / ngoài phạm vi MVP

**Trong phạm vi**
- Ingest log qua Kafka → Postgres (idempotent)
- Pipeline gom nhóm 5 bước (rule-based, tất định)
- Nối Purpose Event + đối soát số lượng kỳ vọng vs thực quét
- Phát hiện 3 loại ngoại lệ + luồng xử lý (acknowledge / đăng ký thẻ / bỏ qua)
- Tồn kho theo UPN, danh mục thiết bị (phân trang + tìm kiếm server-side)
- UI duyệt: confirm / reject / split / merge

**Ngoài phạm vi (đã cân nhắc, xem [06](06-Performance-Caching.md))**
- Mô hình ML học từ feedback (bảng `activity_feedback` đã chuẩn bị sẵn chỗ)
- Cache Redis / materialized view
- Phân vùng bảng theo ngày, multi-tenant, xác thực người dùng
