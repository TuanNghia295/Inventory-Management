# Scalability — Xử lý hàng triệu Movement Logs / ngày

> Thiết kế đảm bảo hiệu năng và khả năng mở rộng khi khối lượng log tăng từ
> hàng chục nghìn → hàng triệu / ngày (≈ 12–50 log/giây, đỉnh giờ cao điểm cao hơn).

---

## 1. Nguyên tắc thiết kế

1. **Tách Ingest (ghi) khỏi Grouping (xử lý):** log phải được nuốt nhanh, không chặn;
   việc nhóm chạy bất đồng bộ.
2. **Xử lý theo luồng/micro-batch, incremental** — không quét lại toàn bộ dữ liệu.
3. **Partition theo chiều tự nhiên** (gate/zone, ngày) để song song hóa.
4. **Tách tầng đọc phục vụ UI** khỏi dữ liệu thô — UI chỉ đọc bảng kết quả đã tổng hợp.
5. **Stateless compute, scale ngang**; state nằm ở queue + store.

---

## 2. Kiến trúc tổng thể

```mermaid
flowchart LR
    R[RFID Readers<br/>nhiều gate] -->|batch/stream| GW[Ingest API<br/>stateless, autoscale]
    GW --> Q[(Kafka / Kinesis<br/>partition by gate)]
    Q --> S[Stream Processor<br/>dedup + pairing<br/>per-key state]
    S --> RAW[(Movement Log Store<br/>partition theo ngày)]
    S --> SESS[Sessionizer<br/>windowed clustering]
    SESS --> SUG[Type Suggester<br/>rule + ML]
    SUG --> ACT[(Activity Store<br/>bảng tổng hợp nhỏ)]
    ACT --> API[Review API]
    API --> UI[React UI]
    ACT -.feedback.-> FS[(Feedback Store)]
    FS -.retrain.-> SUG
```

---

## 3. Tầng Ingestion (ghi nhanh)

- **Ingest API stateless** phía sau load balancer, **autoscale** theo QPS.
- Ghi log vào **message queue (Kafka/Kinesis)** thay vì ghi thẳng DB → chịu tải đỉnh,
  decouple, cho phép replay.
- **Partition key = gate_id (hoặc zone_id):** mọi log của cùng một gate đi vào cùng
  partition → giữ **đúng thứ tự thời gian** cho dedup & pairing của gate đó.
- Producer gộp **batch** (vd 100–500 log/lần) để giảm overhead.

## 4. Tầng Stream Processing (dedup + pairing)

- Consumer dạng **stateful stream** (Kafka Streams / Flink), **1 partition ↔ 1 xử lý tuần tự**.
- **Dedup (B2):** cửa sổ trượt theo `(tag, gate, direction)` trong N giây — state nhỏ, TTL ngắn.
- **Pairing (B3):** giữ **open movement per asset** trong state store (RocksDB/Redis).
  `RETURN` đóng pair, `OUT` mở pair, `IN` độc lập. State theo asset nên có thể phân mảnh.
- Scale ngang = **tăng số partition + số consumer** (cùng consumer group).

## 5. Tầng Sessionization + Suggestion

- **Windowed clustering** theo cửa sổ thời gian (vd 15 phút) trên các OUT đã ghép,
  group theo `(gate, upn)`. Vì đã partition theo gate → chạy song song tự nhiên.
- **Type suggestion:** rule-based chạy inline (rẻ). Model ML chạy **async, không chặn**;
  có thể batch-score. Kết quả ghi vào **Activity Store**.
- Ưu tiên **incremental**: chỉ xử lý cửa sổ mới đến, không tính lại lịch sử.

## 6. Tầng lưu trữ

| Dữ liệu | Chiến lược |
|---|---|
| `movement_log` (khối lượng lớn) | **Partition theo ngày** (`PARTITION BY RANGE(ts)`); index `(tag, ts)`, `(gate, ts)`. Append-only. |
| Dữ liệu cũ | **Rollup + tiering:** sau X ngày chuyển sang cold storage (S3/Parquet), drop partition nóng. |
| `movement_pair`, `activity` | Bảng nhỏ đã tổng hợp → phục vụ UI, đọc nhanh. |
| Read model cho UI | **Materialized view / cache (Redis)** kết quả activity theo ngày; UI **không** chạm log thô. |

- **Time-series DB** (TimescaleDB/Citus) hoặc Postgres partition + read-replica cho báo cáo.
- Tách **read replica** để truy vấn/analytics không ảnh hưởng đường ghi.

## 7. Hiệu năng phục vụ UI

- UI chỉ query **Activity Store** (đã group sẵn) → mỗi ngày chỉ vài trăm/nghìn activity
  thay vì triệu log → truy vấn nhẹ.
- **Pagination + filter** theo `(date, status)` với index tương ứng.
- Cache summary/counts; bulk-action "Confirm all > 90%" xử lý phía server.

## 8. Độ tin cậy & vận hành

- **Idempotency:** mỗi log có khóa tự nhiên `(tag, gate, ts, reader)` → replay không tạo trùng.
- **Backpressure:** queue hấp thụ đỉnh; consumer lag được monitor (Prometheus/Grafana).
- **Dead-letter queue** cho log lỗi (tag lạ, reader hỏng).
- **Reprocessing:** cần đổi rule → replay từ queue/log store theo khoảng thời gian.
- **Autoscaling** consumer theo consumer-lag; ingest theo QPS.

## 9. Ước lượng nhanh

- 1 triệu log/ngày ≈ **~12 log/s trung bình**, đỉnh giả sử ×10 = ~120 log/s → **rất nhẹ**
  với một cụm Kafka nhỏ + vài consumer. Kiến trúc trên còn dư địa tới hàng chục triệu/ngày
  chỉ bằng cách tăng partition + node, **không đổi thiết kế**.

## 10. Lộ trình từ MVP hiện tại

| Thành phần MVP | Nâng cấp production |
|---|---|
| In-memory store | Kafka + Postgres partition + Redis |
| `runPipeline()` chạy 1 lần | Stream processor stateful, incremental |
| Suggest inline rule-based | Giữ rule inline + ML async học từ `activity_feedback` |
| API đọc từ RAM | API đọc từ Activity Store + cache |

> Bản chất pipeline (dedup → pairing → sessionize → suggest) **giữ nguyên**; chỉ thay
> nơi chạy (batch → stream) và nơi lưu (RAM → queue + DB partition).
