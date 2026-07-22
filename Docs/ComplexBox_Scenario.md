# Kịch bản "Hộp phức tạp" — 1 hộp 100 asset, nhiều UPN, trạng thái lẫn lộn

## 1. Đề bài

Một hộp sản phẩm được đưa ra ngoài, đi qua cổng RFID:
- Chứa **~100 asset**, thuộc **nhiều UPN** (nhóm product) khác nhau.
- Trạng thái nghiệp vụ **không đồng nhất**: có asset **đã tạo request/phiếu**, có asset **vừa nhập hàng (IN)**, có asset **đã xuất trước đó (OUT chưa trả)**.

Tín hiệu RFID chỉ có 3 loại, tác động lên **số lượng tồn**:

| Direction | Cơ chế | Tồn |
|---|---|---|
| `IN` | Quét thẻ bằng thiết bị để **thêm vào** | **+1** |
| `OUT` | Đi ngang cổng (mang ra) | **−1** |
| `RETURN` | Đi ngang cổng, **trả lại** (= IN về số lượng) | **+1** |

**Thách thức cốt lõi:** một lần đưa hộp qua cổng tạo ra **~100 read OUT cùng lúc (burst)**, nhưng ý nghĩa mỗi read khác nhau tùy **trạng thái asset ngay trước đó** và **link nghiệp vụ**. Không thể xử lý cả hộp như một khối.

---

## 2. Nguyên tắc xử lý: reconcile **per-asset** trước, group **per-UPN** sau

```
Burst 100 OUT reads
   │
   ▼ [B1] Chuẩn hóa + dedup (gộp read lặp của cùng 1 thẻ)
   ▼ [B2] Reconcile TỪNG asset: tra trạng thái trước đó + link request/purpose event
   ▼ [B3] Phân loại mỗi asset → HỢP LỆ / NGOẠI LỆ
   ▼ [B4] Group phần hợp lệ theo (UPN + Date + purpose event) → nhiều Activity
   ▼ [B5] Đối soát SỐ LƯỢNG với phiếu (kỳ vọng vs thực quét)
   ▼ [B6] Phần ngoại lệ → panel riêng, chờ người xử lý tay
```

Một hộp vật lý → **nhiều Activity** (mỗi UPN/purpose một nhóm) + **một danh sách ngoại lệ**.

### 2.1. Trạng thái mỗi asset tại thời điểm OUT (state machine)

| Trạng thái trước OUT | Ý nghĩa OUT này | Hành động |
|---|---|---|
| Có request/purpose event (RESERVED) | Xuất **theo phiếu** | Gán type = type phiếu, confidence cao, đánh dấu fulfill |
| Đang trong kho, không phiếu (AVAILABLE) | Xuất **mới, chưa có phiếu** | Mở OUT-pair, suggest type bằng rule, chờ verify |
| Đã OUT, chưa RETURN | Không thể xuất cái đang ở ngoài | **Ngoại lệ** double-out (hoặc dedup nếu trùng giây) |
| Chưa từng IN | Thẻ chưa nhập kho | **Ngoại lệ** unknown/ghost, không trừ tồn |
| Là RETURN lẫn trong hộp | Trả về (+1) | Ghép đóng OUT-pair trước đó |

---

## 3. DANH SÁCH NGOẠI LỆ CÓ THỂ GÂY LỖI

> Mỗi dòng: **Nguyên nhân** → **Dấu hiệu phát hiện** → **Cách xử lý** → **Kết quả**.

### A. Tầng đọc RFID (phần cứng / tín hiệu)

| # | Ngoại lệ | Nguyên nhân | Phát hiện | Xử lý | Kết quả |
|---|---|---|---|---|---|
| A1 | **Duplicate reads** | Reader quét 1 thẻ nhiều lần trong vài giây | cùng `(tag, dir, gate)` trong ≤ N giây | Debounce, giữ read đầu | Không nhân đôi số lượng |
| A2 | **Missed read (đọc hụt)** | Thẻ bị che/kim loại/đặt sâu trong hộp | Số asset quét < số kỳ vọng của phiếu | Đối soát với phiếu → cảnh báo "thiếu", cho quét bù | Không trừ nhầm; chờ bổ sung |
| A3 | **Cross-read / ghost read** | Đọc lẫn thẻ của hộp/khu vực bên cạnh | Asset không thuộc phiếu/hộp; RSSI thấp | Ngưỡng RSSI + so với manifest hộp → loại | Không gán nhầm asset |
| A4 | **Reader lỗi giữa chừng** | Mất điện/treo khi hộp đang qua | Chuỗi read đứt quãng bất thường | Flag reader FAULTY, không tự đóng số liệu, cho quét lại | Không kết luận sai |
| A5 | **Thẻ trùng ID / clone** | 2 asset khác nhau cùng mã thẻ | 1 tag map >1 asset trong master | Chặn ở master data, cảnh báo trùng | Ngăn nhầm định danh |
| A6 | **Unknown tag** | Thẻ chưa đăng ký trong hệ thống | tag không có trong bảng `asset` | Đưa vào panel "thẻ lạ", không trừ tồn | Chờ đăng ký/loại |
| A7 | **Sai hướng (cổng 2 chiều)** | Cổng vừa IN vừa OUT, suy hướng sai | hướng mâu thuẫn với trạng thái asset | Suy hướng theo trạng thái + vị trí reader, cảnh báo nếu nghịch lý | Hướng đúng |

### B. Trạng thái asset không nhất quán

| # | Ngoại lệ | Nguyên nhân | Phát hiện | Xử lý | Kết quả |
|---|---|---|---|---|---|
| B1 | **Double-out** | OUT một asset đang ở ngoài (OUT chưa RETURN) | có OUT-pair OPEN trước đó | Nếu trùng giây → dedup; nếu không → ngoại lệ "xuất trùng" | Không trừ tồn 2 lần |
| B2 | **Orphan return** | RETURN asset chưa từng OUT | RETURN không match OUT mở nào | Flag ORPHAN_RETURN, không +1 vô căn cứ | Chờ đối chiếu |
| B3 | **OUT chưa từng IN** | Xuất asset chưa nhập kho | on-hand = 0, không lịch sử IN | Ngoại lệ "ghost stock", không cho tồn âm | Chặn tồn âm |
| B4 | **IN khi đang OUT** | Nhập lại asset đang mượn mà không qua RETURN | last = OUT, giờ lại IN | Coi như RETURN ngầm (đóng OUT-pair) + cảnh báo quy trình | Tồn đúng |
| B5 | **Asset "đã xuất" ở phiếu khác** | Cùng asset dính 2 phiếu | asset đã OUT theo phiếu A, giờ trong hộp phiếu B | Ưu tiên phiếu đang mở gần nhất, cảnh báo xung đột phiếu | Không double-count |
| B6 | **Tồn âm (on-hand < 0)** | OUT nhiều hơn số đã IN | Σ(IN)+Σ(RETURN)−Σ(OUT) < 0 | Chặn/cảnh báo, yêu cầu kiểm kê | Dữ liệu tồn nhất quán |

### C. Nghiệp vụ — request / purpose event

| # | Ngoại lệ | Nguyên nhân | Phát hiện | Xử lý | Kết quả |
|---|---|---|---|---|---|
| C1 | **Không có phiếu (xuất chui)** | Asset ra ngoài không request | không match purpose event | Suggest type bằng rule, bắt buộc user verify | Vẫn kiểm soát được |
| C2 | **Nhiều phiếu cùng UPN+ngày** | Trùng đơn | >1 purpose event khớp | Chọn theo ref/độ ưu tiên; nếu mơ hồ → chờ chọn tay | Link đúng phiếu |
| C3 | **Xuất thừa so với phiếu** | Quét nhiều hơn số phiếu | count quét > qty phiếu | Cảnh báo "thừa", tách phần thừa thành ngoại lệ | Không auto-confirm sai |
| C4 | **Phiếu đã hoàn thành/hủy** | Asset vẫn ra dù phiếu đóng/hủy | trạng thái phiếu ≠ mở | Không link, đưa vào ngoại lệ | Không gán nhầm |
| C5 | **Sai UPN trên phiếu** | Phiếu ghi UPN khác thực tế quét | UPN quét ≠ UPN phiếu | Cảnh báo lệch, chờ đối chiếu | Tránh gán nhầm nhóm |

### D. Grouping — gom nhóm

| # | Ngoại lệ | Nguyên nhân | Phát hiện | Xử lý | Kết quả |
|---|---|---|---|---|---|
| D1 | **1 hộp nhiều UPN** | Bản chất đề bài | nhiều UPN trong 1 burst | Tách activity theo UPN, không ép 1 nhóm | Nhiều activity đúng |
| D2 | **Cùng UPN khác mục đích** | 1 phần cho thuê, 1 phần nội bộ | cùng UPN nhưng phiếu khác nhau | Tách theo purpose event | Type đúng từng phần |
| D3 | **Late join / early leave** | Asset vào burst trễ/rời sớm | gap thời gian > ngưỡng trong cùng lần quét | Gom theo cửa sổ; ngoài cửa sổ → nhóm/ngoại lệ riêng | Nhóm hợp lý |
| D4 | **Cross-day** | Hộp ra hôm nay, trả một phần hôm sau | RETURN khác ngày OUT | Activity gắn theo pair, `activity_date = date(out)` | Không vỡ nhóm |
| D5 | **Split một phần đã confirm** | Sau confirm mới phát hiện lẫn asset | user thao tác | Cho Split/Merge, rescore lại | Sửa được sau |

### E. Số lượng / đối soát tồn

| # | Ngoại lệ | Nguyên nhân | Phát hiện | Xử lý | Kết quả |
|---|---|---|---|---|---|
| E1 | **Thiếu so với phiếu** | miss read (A2) hoặc thất lạc | count quét < qty phiếu | Cảnh báo "thiếu X", cho quét bù/điều tra | Không confirm khống |
| E2 | **Đếm trùng làm phồng số** | duplicate (A1) không lọc | số OUT > số asset thực | Bắt buộc dedup trước khi đếm | Số lượng chính xác |
| E3 | **On-hand theo trạng thái mới nhất** | tránh phụ thuộc tồn đầu kỳ | — | Tính on-hand từ movement mới nhất của mỗi asset (đã áp dụng trong MVP) | Miễn nhiễm duplicate, không cần tồn đầu kỳ |

### F. Kỹ thuật / hệ thống

| # | Ngoại lệ | Nguyên nhân | Phát hiện | Xử lý | Kết quả |
|---|---|---|---|---|---|
| F1 | **Burst 100 read cùng lúc** | Cả hộp qua cổng 1 lần | spike message | Kafka partition theo gate (giữ thứ tự), xử lý stream | Không nghẽn, đúng thứ tự |
| F2 | **Gửi lại batch (retry)** | mạng chập chờn | cùng `ingest_key` | Idempotent ingest (`tag\|gate\|dir\|ts`) | Không nạp trùng |
| F3 | **Lệch timestamp / timezone** | reader sai giờ | ngày nhóm lệch | Chuẩn hóa UTC; lưu `DATE` dạng literal | Ngày đúng |
| F4 | **Nhiều cổng đồng thời** | asset qua nhiều gate | read song song khác gate | Partition theo gate, sessionize theo (gate, upn) | Không trộn nhầm |
| F5 | **Thứ tự OUT/RETURN đảo do độ trễ** | RETURN tới trước OUT trong log | pair không khớp thứ tự | Ghép theo timestamp thực, không theo thứ tự nhận | Pair đúng |

---

## 4. Kết quả kỳ vọng (ví dụ)

```
Box OUT @ Gate A, 08:00 — 100 reads (sau dedup: 96 asset)
├─ Activity #1  UPN-A  Rental        🔗 SO-8842   30 asset   [khớp phiếu, đủ SL] ✅
├─ Activity #2  UPN-B  Internal Usage ⚙ rule      25 asset   [không phiếu → verify]
├─ Activity #3  UPN-C  Training      🔗 TR-2211   38 asset   [phiếu 40 → thiếu 2] ⚠
└─ ⚠ Ngoại lệ (3 asset):
     • 1 double-out (B1)      • 1 unknown tag (A6)      • 1 orphan return (B2)
```

Người vận hành chỉ cần: **Review** phần đủ tin cậy → **Confirm**, và **xử lý tay** phần ngoại lệ.

---

## 5. Ánh xạ vào MVP hiện tại

| Bước | Thành phần đã có | Cần bổ sung cho kịch bản hộp |
|---|---|---|
| Dedup (A1) | `pipeline/dedup.js` | — |
| Pairing OUT↔RETURN (B1, B2) | `pipeline/pairing.js` (OPEN/CLOSED/ORPHAN_RETURN) | thêm phân loại double-out vs dedup |
| Sessionize theo UPN (D1–D4) | `pipeline/sessionize.js` | — |
| Link purpose event (C1–C5) | `pipeline/linkPurpose.js` | thêm đối soát **số lượng** phiếu (E1, C3) |
| On-hand (E3) | `repo.getInventory` | — |
| Outstanding (B1) | `repo.getOutstanding` | — |
| **Panel ngoại lệ (A6, B1, B2)** | ✅ đã có | `pairing.detectExceptions` + bảng `movement_exception` + `GET /api/exceptions` + UI panel. Bắt: UNKNOWN_TAG, DOUBLE_OUT, ORPHAN_RETURN. **Xử lý ngay trên UI:** nút "Đã xử lý" (ACK, lưu bền vững theo `sig`, không hồi sinh sau regroup) + "Đăng ký thẻ" cho UNKNOWN_TAG (thêm vào asset master → pipeline đọc danh mục **từ DB** nên hết cảnh báo ở lần group sau) |
| **Đối soát số lượng phiếu (E1, C3)** | ✅ đã có | `purpose_event.qty` + `getPurposeEvents` tính `scanned` (distinct OUT theo UPN+ngày) → `qtyStatus` MATCH/SHORT/OVER + UI panel |

> **Còn lại (nâng cao, chưa làm):** B3 OUT-chưa-từng-IN (cần lịch sử tồn đầy đủ), A3 cross-read (cần RSSI), A5 thẻ clone, C2 nhiều phiếu trùng — các ca này cần thêm dữ liệu (RSSI, master constraint, trạng thái phiếu) ngoài phạm vi MVP hiện tại.

> Xem thêm: [`PurposeEvents_Design.md`](./PurposeEvents_Design.md) (link nghiệp vụ), [`Complete_Solution.md`](./Complete_Solution.md) §6 Edge Cases, [`Inconsistencies.md`](./Inconsistencies.md).
