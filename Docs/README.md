# Tài liệu thiết kế — RFID Movement Auto Grouping (MVP)
## Thứ tự đọc / trình bày

| # | Tài liệu | Nội dung | Thời lượng gợi ý |
|---|----------|----------|------------------|
| 01 | [Bài toán & Phạm vi](01-Overview.md) | Vấn đề, domain, thuật ngữ (UPN, Purpose Event), quy ước số lượng | 3 phút |
| 02 | [Kiến trúc hệ thống](02-Architecture.md) | Sơ đồ khối, luồng dữ liệu, phân tầng, lý do chọn công nghệ | 4 phút |
| **03** | **[Auto Grouping Engine](03-Grouping-Engine.md)** | **Thuật toán từng bước, pseudocode, độ phức tạp, tham số** | **10 phút** |
| 04 | [Mô hình dữ liệu](04-Data-Model.md) | ERD, DDL, index, các truy vấn quan trọng | 4 phút |
| 05 | [Streaming với Kafka](05-Kafka-Streaming.md) | Vai trò Kafka, partition, idempotency, replay | 3 phút |
| 06 | [Hiệu năng & Caching](06-Performance-Caching.md) | Cái gì đã có, cái gì là đề xuất, chiến lược cache theo tầng | 4 phút |
| 07 | [Xử lý ngoại lệ](07-Exception-Handling.md) | 31 tình huống lỗi, 3 loại đã cài đặt, cơ chế resolve | 4 phút |
| 08 | [API & Giao diện](08-API-Contract.md) | Hợp đồng REST, luồng UI duyệt/gộp/tách | 3 phút |
| 09 | [Kịch bản demo](09-Demo-Script.md) | Bấm gì, nói gì, chờ thấy gì | 5 phút |

## Phụ lục

Nằm trong [`reference/`](reference/):

- [`Requirement.md`](reference/Requirement.md) — **yêu cầu ban đầu của đề bài**.
- [`Dataset.md`](reference/Dataset.md) — **cấu trúc dữ liệu mẫu ban đầu**.
- [`ComplexBox_Scenario.md`](reference/ComplexBox_Scenario.md) — phân tích đầy đủ 31
  ngoại lệ của kịch bản "một hộp 100 asset" (bản rút gọn nằm ở [07](07-Exception-Handling.md)).
- [`Kafka.md`](reference/Kafka.md) — ghi chú chi tiết về Kafka.

Hai file đầu là **đầu vào**; cách phân tích chúng thành các quyết định thiết kế nằm
ở [01 §5 — Từ yêu cầu đến thiết kế](01-Overview.md#5-từ-yêu-cầu-đến-thiết-kế).

## Bản đồ tài liệu → mã nguồn

| Tài liệu | Mã nguồn |
|----------|----------|
| 03 — Engine | `backend/src/pipeline/{dedup,pairing,sessionize,linkPurpose,suggestType,index}.js` |
| 04 — Dữ liệu | `backend/src/db/schema.sql`, `backend/src/repo.js` |
| 05 — Kafka | `backend/src/kafka/{client,producer,consumer}.js` |
| 07 — Ngoại lệ | `backend/src/pipeline/pairing.js` (`detectExceptions`), `repo.js` |
| 08 — API | `backend/src/server.js`, `frontend/src/{App.jsx,api.js}` |
| Kiểm thử | `backend/test/scenarios.test.js` |
