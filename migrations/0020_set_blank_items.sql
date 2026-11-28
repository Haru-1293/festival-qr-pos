-- セットの内訳に「空項目」(商品ではない選択肢。「ドリンクなし」などで値引きする)を入れられるようにする。
--  * set_segment_items: 商品の項目(product_id あり・追加料金 0 以上)と、空項目(product_id なし・名前必須・値引き = 負の追加料金・画像は任意)
--  * order_line_components: 空項目を選んだ記録(商品なし・負の追加料金)を持てるようにする

CREATE TABLE set_segment_items_new (
  id         TEXT PRIMARY KEY,
  segment_id TEXT NOT NULL REFERENCES set_segments(id),
  product_id TEXT REFERENCES products(id),
  label      TEXT,
  image_key  TEXT,
  surcharge  INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  CHECK ((product_id IS NOT NULL AND label IS NULL AND surcharge >= 0)
      OR (product_id IS NULL AND label IS NOT NULL AND surcharge <= 0))
);
INSERT INTO set_segment_items_new (id, segment_id, product_id, label, image_key, surcharge, sort_order)
  SELECT substr(lower(hex(randomblob(13))), 1, 26), segment_id, product_id, NULL, NULL, surcharge, sort_order FROM set_segment_items ORDER BY rowid;
DROP TABLE set_segment_items;
ALTER TABLE set_segment_items_new RENAME TO set_segment_items;
CREATE UNIQUE INDEX uq_set_segment_items_product ON set_segment_items(segment_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX idx_set_segment_items_segment ON set_segment_items(segment_id, sort_order);

CREATE TABLE order_line_components_new (
  id                    TEXT PRIMARY KEY,
  order_line_id         TEXT NOT NULL REFERENCES order_lines(id),
  segment_name_snapshot TEXT NOT NULL,
  product_id            TEXT REFERENCES products(id),
  name_snapshot         TEXT NOT NULL,
  quantity              INTEGER NOT NULL CHECK (quantity >= 1),
  surcharge             INTEGER NOT NULL DEFAULT 0
);
INSERT INTO order_line_components_new SELECT id, order_line_id, segment_name_snapshot, product_id, name_snapshot, quantity, surcharge FROM order_line_components ORDER BY rowid;
DROP TABLE order_line_components;
ALTER TABLE order_line_components_new RENAME TO order_line_components;
