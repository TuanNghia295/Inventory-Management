# 05 — Streaming với Kafka

Mã nguồn: `backend/src/kafka/{client,producer,consumer}.js` · Ghi chú gốc:
[`reference/Kafka.md`](reference/Kafka.md)

## 1. Vì sao cần Kafka (một câu)

> Để **tách nhịp đọc thẻ khỏi nhịp xử lý**: đầu đọc cứ bắn log vào topic
> `movement-logs` không cần chờ ai; hệ thống hấp thụ được cụm nổ dữ liệu, xử lý
> lại được từ đầu khi đổi luật, và mở rộng bằng cách thêm partition/consumer.

## 2. Bốn lý do cụ thể

### 2.1 Hấp thụ cụm nổ (burst)
Một hộp 100 asset qua cổng sinh 100+ log **trong vài giây**, xen kẽ những lúc kho
im lìm hàng giờ. Nếu đầu đọc ghi thẳng vào Postgres, đỉnh tải phải được đáp ứng
đồng bộ, và một lần DB chậm là **mất dữ liệu vật lý không thể tái tạo**. Kafka làm
bộ đệm bền: producer ghi vào log, consumer tiêu thụ theo tốc độ của DB.

### 2.2 Tách rời (decoupling)
Đầu đọc không biết gì về Postgres, về pipeline, về UI. Muốn thêm một consumer mới
(cảnh báo real-time, đẩy sang data lake) thì thêm **consumer group** khác — producer
không đổi một dòng.

### 2.3 Replay khi đổi luật
Đây là lý do mạnh nhất về mặt thiết kế. `movement_log` là dữ liệu thô bất biến;
`activity` là **dẫn xuất**. Khi chỉnh `GAP_THRESHOLD_MIN` hay ma trận ái lực:

```
đọc lại log (từ Postgres, hoặc từ offset 0 của Kafka) → chạy pipeline mới → dựng lại activity
```

Không mất dữ liệu, không cần migration. Consumer đăng ký `fromBeginning: true`, nên
một consumer group mới có thể dựng lại toàn bộ trạng thái từ đầu.

### 2.4 Mở rộng ngang
Nhiều cổng → nhiều partition → nhiều instance consumer trong cùng group, Kafka tự
chia partition. Không phải sửa code ứng dụng.

## 3. Producer — khoá phân vùng là `gate`

```js
await p.send({
  topic: TOPIC,
  messages: logs.map((log) => ({ key: log.gate || 'default', value: JSON.stringify(log) })),
});
```

Kafka chỉ bảo đảm **thứ tự trong một partition**. Chọn `gate` làm khoá nghĩa là mọi
log của cùng một cổng luôn về cùng partition → **thứ tự theo cổng được giữ nguyên**.

Điều này quan trọng vì thuật toán pairing (B3) và phát hiện `DOUBLE_OUT` phụ thuộc
trình tự thời gian. Nếu chọn `rfidTag` làm khoá thì thứ tự **theo thẻ** cũng được
giữ (thậm chí chặt hơn cho pairing) nhưng phân bố tải sẽ lệch khi số thẻ ít; `gate`
khớp với ranh giới vật lý của hệ thống và số lượng cổng thì ổn định.

> Thực tế pipeline vẫn **sắp xếp lại theo `ts`** sau khi đọc từ DB, nên tính đúng
> đắn không phụ thuộc thứ tự Kafka — thứ tự chỉ giúp giảm sai lệch khi xử lý gần
> thời gian thực.

## 4. Consumer — at-least-once + idempotency

```js
const consumer = kafka.consumer({ groupId: config.kafka.groupId });   // "rfid-grouping"
await consumer.subscribe({ topic: TOPIC, fromBeginning: true });
await consumer.run({
  eachMessage: async ({ message }) => {
    const log = JSON.parse(message.value.toString());
    await insertLog(log);            // ON CONFLICT (ingest_key) DO NOTHING
  },
});
```

Kafka giao **at-least-once**. Việc khử trùng lặp được đẩy xuống DB qua
`ingest_key = tag|gate|dir|ts` với ràng buộc UNIQUE ⇒ toàn hệ thống là
**effectively-once**, không cần transaction phân tán.

Message hỏng bị bắt lỗi và ghi log, **không** làm chết consumer (production: đẩy
sang dead-letter topic).

Consumer chạy **trong tiến trình API** cho MVP, và được khởi động **non-fatal**:

```js
startConsumer().catch((e) => console.error('⚠ Kafka consumer not started:', e.message));
```

Kafka chết thì API vẫn phục vụ dữ liệu đã có. Có thể chạy riêng bằng
`npm run consumer` — cùng một file.

## 5. Hai tầng khử trùng lặp — khác nhau ở đâu

| | `ingest_key` (tầng DB) | `deduplicate()` (bước B2) |
|---|---|---|
| Chống | **Giao lại message** — cùng một sự kiện y hệt về hai lần | **Ăng-ten đọc lặp** — nhiều sự kiện *khác nhau* của cùng một hành động vật lý |
| So sánh | trùng khớp tuyệt đối kể cả `ts` | cùng `(tag, gate, direction)` trong cửa sổ 5 giây |
| Kết quả | mất hoàn toàn (no-op) | gom về một, có đếm `duplicatesRemoved` |

Hai tầng giải hai bài toán khác nhau, không thay thế được cho nhau.

## 6. Cấu hình

```yaml
# docker-compose.yml
kafka:  apache/kafka:3.8.0     # KRaft — không cần ZooKeeper
kafka-ui: kafbat/kafka-ui      # xem topic/message ở localhost:8080
```

```js
// backend/src/config.js
kafka: {
  brokers:  (process.env.KAFKA_BROKERS  || 'localhost:9092').split(','),
  topic:     process.env.KAFKA_TOPIC    || 'movement-logs',
  groupId:   process.env.KAFKA_GROUP_ID || 'rfid-grouping',
}
```

`retry: { retries: 8 }` ở client để chịu được lúc broker khởi động chậm hơn API.

> **Lưu ý vận hành:** script `db:up` phải khởi động Kafka UI **sau** khi Postgres và
> Kafka đã `--wait` xong. Trước đây prestart tạo lại container Kafka làm Kafka UI
> chết theo và không được bật lại — đã sửa trong `backend/package.json`.

## 7. Giới hạn hiện tại

| Giới hạn | Ảnh hưởng | Hướng xử lý |
|----------|-----------|-------------|
| 1 partition | Không chạy song song được | Tăng partition; khoá `gate` đã sẵn sàng |
| Consumer trong tiến trình API | Ingest và phục vụ HTTP dùng chung tài nguyên | Tách tiến trình (`npm run consumer` đã có sẵn) |
| Không có dead-letter topic | Message hỏng chỉ được ghi log | Thêm topic `movement-logs.dlq` |
| Grouping chạy thủ công | Không phải real-time | Chạy theo lịch, hoặc consumer thứ hai kích hoạt grouping tăng dần |
