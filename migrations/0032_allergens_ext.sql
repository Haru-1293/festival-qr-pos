-- 商品のアレルゲンを29品目に拡張する。
-- 既存の allergens 列(0〜127)には CHECK 制約があり、変更できないので、7番目より上のビットは別の列に持つ。
-- 全体のビット列 = allergens | (allergens_ext << 7)
ALTER TABLE products ADD COLUMN allergens_ext INTEGER NOT NULL DEFAULT 0 CHECK (allergens_ext >= 0);
