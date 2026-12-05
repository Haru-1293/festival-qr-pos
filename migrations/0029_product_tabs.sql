-- 商品一覧ページのタブ。標準の「商品一覧」タブは行を持たない(tab_id が NULL の商品が入る。削除不可)
CREATE TABLE product_tabs (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (shop_id, name)
);
CREATE INDEX idx_product_tabs_shop ON product_tabs (shop_id, sort_order);
ALTER TABLE products ADD COLUMN tab_id TEXT REFERENCES product_tabs(id) ON DELETE SET NULL;
