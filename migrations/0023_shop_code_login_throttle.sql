-- 店舗コード(お客様向けURL /shop/店舗コード に使う短い英数字)。既存の店舗には自動で振る。
ALTER TABLE shops ADD COLUMN code TEXT;
UPDATE shops SET code = lower(hex(randomblob(4)));
CREATE UNIQUE INDEX uq_shops_code ON shops(code);

-- 顧客のログイン試行の記録(cookie の識別子ごと。管理者が設定する回数・時間で制限する)
CREATE TABLE login_throttle (
  key          TEXT PRIMARY KEY,
  attempts     INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
