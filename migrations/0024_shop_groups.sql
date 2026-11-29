-- 店舗のグループ(学年ごと、など)。全体管理者が作る。グループなしの店舗もよい
CREATE TABLE shop_groups (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX uq_shop_groups_name ON shop_groups(name);
ALTER TABLE shops ADD COLUMN group_id TEXT REFERENCES shop_groups(id);
