-- お客様がマイページで作る「カート入りQR」。店員がレジで読み取ると、カートの中身がレジに入る(決済は別。注文の確定ではない)
CREATE TABLE cart_slips (
  token_hash TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  user_id TEXT NOT NULL,
  items_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  invalidated_at INTEGER,
  consumed_at INTEGER,
  consumed_by_user_id TEXT
);
CREATE INDEX idx_cart_slips_user ON cart_slips (user_id, shop_id);
