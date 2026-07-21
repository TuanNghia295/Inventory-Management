Technical Assignment – RFID Movement Auto Grouping

Background

Hệ thống Inventory Management của công ty sử dụng RFID để ghi nhận việc thiết bị ra/vào kho.

Mỗi lần RFID Reader đọc được tag sẽ sinh ra một Movement Log.

Hiện tại, mỗi ngày có hàng chục nghìn movement log. Nhân viên phải xem từng log và tự gán vào một hoạt động (Activity) như:

* Rental
* Training
* Maintenance
* Internal Usage
* Other

Quy trình này mất rất nhiều thời gian.

⸻

Requirement

Hãy thiết kế một giải pháp giúp hệ thống tự động nhóm (group) các movement logs thành các Activity và đề xuất loại Activity để nhân viên chỉ cần Review & Confirm, thay vì xử lý từng log.

Ví dụ:

Thay vì:

* 500 movement logs

Hệ thống hiển thị:

* Activity #1 – Rental (95%)
    * Camera A
    * Tripod A
    * Light A
* Activity #2 – Training (88%)
    * Laptop A
    * Monitor A

Người dùng chỉ cần Confirm hoặc chỉnh sửa nếu cần.

⸻

Deliverables

Vui lòng trình bày giải pháp bao gồm:

1. Business Analysis
    * Theo bạn nên group movement logs theo những tiêu chí nào?
    * Những thông tin nào cần bổ sung nếu hệ thống chưa có?
2. Solution Design
    * Mô tả thuật toán hoặc cách tiếp cận.
    * Có thể dùng Rule-based, AI/ML hoặc kết hợp.
    * Giải thích ưu, nhược điểm.
3. Database Design
    * Thiết kế hoặc bổ sung các bảng cần thiết.
4. API Design
    * Các API phục vụ việc grouping, review, confirm.
5. UI/Wireframe
    * Phác thảo màn hình để người dùng review và confirm Activity.
6. Edge Cases
    * Duplicate reads
    * Missing IN/OUT
    * Assets đi nhiều đợt trong ngày
    * Reader lỗi
    * Các trường hợp khác mà bạn cho là quan trọng.
7. Scalability
    * Nếu hệ thống xử lý hàng triệu movement logs mỗi ngày, bạn sẽ thiết kế như thế nào để đảm bảo hiệu năng và khả năng mở rộng?

⸻

Yêu cầu

* Không yêu cầu phải code hoàn chỉnh.
* Có thể sử dụng diagram, flowchart, pseudocode hoặc source code nếu muốn.
* Quan trọng nhất là tư duy phân tích, thiết kế và lý giải quyết định kỹ thuật.

⸻

Thời gian

2–4 ngày



Tech: NodeJS, React Native, ReactJS
Tech: NodeJS, React Native, ReactJS
Core base: Web app
Mobile App: Cài vào phần cứng thiết bị (máy scan, cửa ra vào để quét RFID)

Mục đích: Mở rộng dự án
Lấn sân sang OMS ( dự án để chạy được 4-5 năm rồi )


Mô tả: 
Iphone Có mã định danh. mã này sẽ gắn cho nhiều product gồm chuỗi 12 chữ số. 
Mô hình log
- Tag gì, ghi nhận ngày nào, out hay in, ghi nhận vị trí của nó thôi
2 Cổng Out và 1 Cổng IN

Group By UPN, group by theo date. Trong ngày hôm đó có bao nhiêu sản phẩm ra vào trong ngày
Group theo Asset, Activity và theo date
Ví dụ: Tại ngày 21/7, UPN A có 2 Product 2 asset có activies là OUT, User sẽ Verify hoạt động là OUT hoặc Training

Tracking Theo từng lại Acitvity. IN, OUT và Return. Return có nghĩa là IN. ví dụ là mượn đồ xong trả đồ lại thì lại là Return

Rule base phải giải quyết được các scenario phát sinh. 
Ví dụ: Trong 1 hộp sản phẩm đưa ra ngoài. Có 100 asset nhiều UPN khác nhau. Có cái tạo request rồi. có cái nhập hàng rồi, có cái đã xuất rồi. Nó bị complex và phải giải quyết vấn đề này
