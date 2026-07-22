Tech: NodeJS, React Native, ReactJS
Core base: Web app
Mobile App: Cài vào phần cứng thiết bị (máy scan, cửa ra vào để quét RFID)

Mục đích: Mở rộng dự án
Lấn sân sang OMS ( dự án để chạy được 4-5 năm rồi )


Mô tả: 
Iphone Có mã định danh. mã này sẽ gắn cho nhiều product là chuỗi 12 chữ số. 
Mô hình log đang hoạt động hiện tại:
- Tag gì, ghi nhận ngày nào, out hay in, ghi nhận vị trí của nó

Hệ thống đang bao gồm 2 Cổng Out và 1 Cổng IN

Group By UPN, group by  date. Trong ngày hôm đó có bao nhiêu sản phẩm ra vào trong ngày. Group theo Asset, Activity và theo date
Ví dụ: Tại ngày 21/7, UPN A có 2 Product 2 asset có activies là OUT, User sẽ Verify hoạt động là OUT hoặc Training

Tracking Theo từng lại Acitvity. IN, OUT và Return. Return có nghĩa là IN. ví dụ là mượn đồ xong trả đồ lại thì lại là Return

Rule base phải giải quyết được các scenario phát sinh. 
Ví dụ: Trong 1 hộp sản phẩm đưa ra ngoài. Có 100 asset nhiều UPN khác nhau. Có cái tạo request rồi. có cái nhập hàng rồi, có cái đã xuất rồi. Nó bị complex và phải giải quyết vấn đề này


Mục Tiêu: Làm 1 Sample MVP Để demo trên Web với React, Backend là NodeJS