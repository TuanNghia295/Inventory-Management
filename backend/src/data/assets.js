// Asset master data (from Docs/reference/Dataset.md)
export const ASSETS = [
  { assetId: 'A001', rfidTag: 'TAG0001', name: 'Camera Sony FX3', category: 'Camera' },
  { assetId: 'A002', rfidTag: 'TAG0002', name: 'Camera Sony A7IV', category: 'Camera' },
  { assetId: 'A003', rfidTag: 'TAG0003', name: 'Tripod Manfrotto', category: 'Accessory' },
  { assetId: 'A004', rfidTag: 'TAG0004', name: 'LED Light Godox', category: 'Lighting' },
  { assetId: 'A005', rfidTag: 'TAG0005', name: 'Wireless Mic DJI', category: 'Audio' },
  { assetId: 'A006', rfidTag: 'TAG0006', name: 'Laptop Dell XPS', category: 'IT' },
  { assetId: 'A007', rfidTag: 'TAG0007', name: 'Projector Epson', category: 'IT' },
  { assetId: 'A008', rfidTag: 'TAG0008', name: 'Speaker JBL', category: 'Audio' },
  { assetId: 'A009', rfidTag: 'TAG0009', name: 'HDMI Cable', category: 'Accessory' },
  { assetId: 'A010', rfidTag: 'TAG0010', name: 'Monitor Dell 27', category: 'IT' },
];

export const ASSET_BY_TAG = Object.fromEntries(ASSETS.map((a) => [a.rfidTag, a]));

export const ACTIVITY_TYPES = ['Rental', 'Training', 'Maintenance', 'Internal Usage', 'Other'];
