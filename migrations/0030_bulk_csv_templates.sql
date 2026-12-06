-- ユーザー一括登録のCSVテンプレート。shop_id が空文字のものが全体共通、店舗IDのものが店舗ごとの上書き
CREATE TABLE bulk_csv_templates (
  shop_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('SHOP_MANAGER','CLERK','RECEPTION','CUSTOMER')),
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  PRIMARY KEY (shop_id, kind)
);
