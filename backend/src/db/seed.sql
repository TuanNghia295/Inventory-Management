-- Seed reference data (from Docs/reference/Dataset.md). Idempotent.

INSERT INTO activity_type (name) VALUES
  ('Rental'), ('Training'), ('Maintenance'), ('Internal Usage'), ('Other')
ON CONFLICT (name) DO NOTHING;

INSERT INTO gate (name, type) VALUES
  ('Gate A', 'OUT'), ('Gate B', 'OUT'), ('Gate C', 'IN')
ON CONFLICT (name) DO NOTHING;

-- UPN = mã định danh 12 số (nhóm product / SKU).
INSERT INTO upn (upn, description) VALUES
  ('100000000001', 'Camera production kit'),
  ('100000000002', 'IT / internal equipment'),
  ('100000000003', 'Training set')
ON CONFLICT (upn) DO UPDATE SET description = EXCLUDED.description;

-- Upsert (DO UPDATE) để chuẩn hoá cả những DB đã seed bằng UPN cũ.
INSERT INTO asset (rfid_tag, asset_ref, upn, name, category) VALUES
  ('TAG0001','A001','100000000001','Camera Sony FX3','Camera'),
  ('TAG0002','A002','100000000003','Camera Sony A7IV','Camera'),
  ('TAG0003','A003','100000000001','Tripod Manfrotto','Accessory'),
  ('TAG0004','A004','100000000001','LED Light Godox','Lighting'),
  ('TAG0005','A005','100000000001','Wireless Mic DJI','Audio'),
  ('TAG0006','A006','100000000002','Laptop Dell XPS','IT'),
  ('TAG0007','A007','100000000002','Projector Epson','IT'),
  ('TAG0008','A008','100000000003','Speaker JBL','Audio'),
  ('TAG0009','A009','100000000003','HDMI Cable','Accessory'),
  ('TAG0010','A010','100000000002','Monitor Dell 27','IT')
ON CONFLICT (rfid_tag) DO UPDATE SET
  asset_ref = EXCLUDED.asset_ref, upn = EXCLUDED.upn,
  name = EXCLUDED.name, category = EXCLUDED.category;

-- Purpose Events: nguồn nghiệp vụ mang mục đích hoạt động (link theo upn+date).
-- qty = số lượng kỳ vọng trên phiếu (để đối soát). EV-1003 cố tình đặt 4 (thực quét 3)
-- để minh hoạ trường hợp THIẾU khi đối soát số lượng.
INSERT INTO purpose_event (id, type, upn, event_date, ref, note, qty) VALUES
  ('EV-1001','Rental',         '100000000001','2026-07-21','SO-8842','Thuê camera kit — Studio X', 4),
  ('EV-1002','Internal Usage', '100000000002','2026-07-21','IU-3310','IT nội bộ — phòng họp tầng 5', 3),
  ('EV-1003','Training',       '100000000003','2026-07-21','TR-2211','Buổi training quay dựng', 4)
ON CONFLICT (id) DO UPDATE SET qty = EXCLUDED.qty, note = EXCLUDED.note;
