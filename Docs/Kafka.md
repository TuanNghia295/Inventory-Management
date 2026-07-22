# Kafka trong dự án RFID Movement Auto Grouping

> Mục đích sử dụng Kafka, các thành phần, và sơ đồ luồng
> Producer → Topic/Partition → Consumer Group cho dự án này.

---

## 1. Mục đích dùng Kafka

Kafka đóng vai trò **lớp đệm (buffer) và tách rời (decoupling)** giữa nơi *sinh* movement
log (đầu đọc RFID) và nơi *xử lý* chúng (pipeline nhóm + Postgres).

| Vấn đề của bài toán | Kafka giải quyết |
|---|---|
| Hàng triệu log/ngày, đỉnh giờ cao điểm rất cao | **Hấp thụ tải đỉnh** — reader bắn log vào, không phải chờ DB ghi xong |
| Reader không nên phụ thuộc DB/pipeline có sống hay không | **Tách rời**: nếu consumer/DB tạm chết, log vẫn nằm an toàn trong Kafka |
| Cần đúng thứ tự thời gian mỗi cổng (dedup, pairing OUT/RETURN) | **Partition theo gate** → log cùng cổng vào cùng partition, giữ nguyên thứ tự |
| Đổi rule → cần xử lý lại dữ liệu cũ | **Retention + replay** từ offset cũ, không mất dữ liệu |
| Tải tăng → cần scale | Thêm consumer vào cùng **consumer group** → chia partition, xử lý song song |

> Ở quy mô demo, Kafka là "quá tay"; mục đích là **chứng minh kiến trúc scale được tới
> triệu log/ngày** theo yêu cầu phần Scalability của đề bài.

---

## 2. Các thành phần của Kafka

**Hạ tầng**
- **Broker** — server lưu & phục vụ message (dự án: 1 broker `rfid-kafka`).
- **Controller / KRaft** — quản lý metadata cụm, thay cho Zookeeper (không cần Zookeeper).
- **Cluster** — tập hợp broker.

**Dữ liệu**
- **Topic** — kênh chứa message theo chủ đề (dự án: `movement-logs`).
- **Partition** — chia nhỏ topic để song song hoá & giữ thứ tự trong từng partition (partition theo **gate**).
- **Offset** — số thứ tự message trong một partition; consumer nhớ đã đọc tới đâu.
- **Message (record)** — **key** (= tên gate → quyết định partition) + **value** (JSON log) + timestamp.

**Client**
- **Producer** — bên gửi (`backend/src/kafka/producer.js`).
- **Consumer** — bên đọc, ghi vào Postgres (`backend/src/kafka/consumer.js`).
- **Consumer Group** — nhóm consumer chia nhau partition (group `rfid-grouping`); Kafka theo dõi **lag**.

---

## 3. Sơ đồ luồng: Producer → Topic/Partition → Consumer Group

```mermaid
flowchart LR
    subgraph Readers["Đầu đọc RFID (giả lập)"]
        GA["Gate A"]
        GB["Gate B"]
    end

    subgraph Prod["Producer — producer.js"]
        P["publishLogs()\nkey = gate"]
    end

    GA --> P
    GB --> P

    subgraph Topic["Topic: movement-logs"]
        direction TB
        P0["Partition 0\n(key: Gate A)\noffset 0,1,2..."]
        P1["Partition 1\n(key: Gate B)\noffset 0,1,2..."]
    end

    P -->|"key=Gate A"| P0
    P -->|"key=Gate B"| P1

    subgraph Group["Consumer Group: rfid-grouping"]
        C["Consumer — consumer.js\ninsertLog()"]
    end

    P0 --> C
    P1 --> C

    C --> DB[("PostgreSQL\nmovement_log")]
    DB --> PIPE["POST /grouping/run\nrunPipeline()"]
    PIPE --> ACT[("activity /\nactivity_item")]

    UI["Kafka UI :8080"] -. quan sát topic/offset/lag .-> Topic
    UI -. lag của group .-> Group
```

**Cùng partition → giữ thứ tự:** vì `key = gate`, mọi log của Gate A luôn vào Partition 0
theo đúng thứ tự thời gian — điều kiện tiên quyết để dedup và ghép cặp OUT ↔ RETURN chính xác.

---

## 4. Scale ngang: nhiều consumer chia partition

Khi tải tăng, thêm consumer vào **cùng group** → Kafka tự chia partition cho từng consumer
(một partition chỉ do **một** consumer trong group xử lý tại một thời điểm).

```mermaid
flowchart LR
    subgraph T["Topic: movement-logs (4 partitions)"]
        P0["P0"]
        P1["P1"]
        P2["P2"]
        P3["P3"]
    end

    subgraph G["Consumer Group: rfid-grouping"]
        C1["Consumer 1"]
        C2["Consumer 2"]
    end

    P0 --> C1
    P1 --> C1
    P2 --> C2
    P3 --> C2

    C1 --> DB[("PostgreSQL")]
    C2 --> DB
```

> Muốn xử lý gấp đôi: tăng số partition + thêm consumer. Kiến trúc không đổi.

---

## 5. Replay khi đổi rule

Vì Kafka giữ log theo **retention**, có thể cho một consumer group mới đọc lại **từ offset 0**
để xử lý lại toàn bộ lịch sử với rule mới — không cần đầu đọc bắn lại dữ liệu.

```mermaid
flowchart LR
    T["Topic: movement-logs\n(offset 0 ... N, còn lưu)"]
    T -->|"consumer cũ: đọc tới offset N"| C1["Group: rfid-grouping"]
    T -->|"reset về offset 0"| C2["Group: rfid-grouping-v2\n(rule mới)"]
    C1 --> DB[("Postgres")]
    C2 --> DB
```

---

## 6. Cấu hình trong dự án

- **Broker listeners:** `PLAINTEXT://localhost:9092` (backend chạy trên host) +
  `INTERNAL://kafka:29092` (các container khác, ví dụ Kafka UI). Xem `docker-compose.yml`.
- **Topic:** `movement-logs` (cấu hình `KAFKA_TOPIC`).
- **Consumer group:** `rfid-grouping` (`KAFKA_GROUP_ID`).
- **Partition key:** tên gate (`producer.js`).
- **Quan sát:** Kafka UI tại http://localhost:8080; consumer in log mỗi message:
  `[kafka] #12 movement-logs[p0]@11 TAG0006 OUT @ Gate A`.

---

*Xem thêm kiến trúc scale tổng thể trong `Docs/Complete_Solution.md` §11.*
