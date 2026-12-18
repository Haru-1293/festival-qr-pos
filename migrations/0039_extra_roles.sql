-- 1つのアカウントに複数の役割を当てられるようにする。
-- users.role が「本来の役割」、extra_roles が「追加の役割」(カンマ区切り。例: 'SHOP_MANAGER,RECEPTION')。
-- お客様としての利用は、これまでどおり customer_mode で持つ。
ALTER TABLE users ADD COLUMN extra_roles TEXT NOT NULL DEFAULT '';
-- 追加の役割で店員・店舗責任者を持つ人の所属店舗。users.shop_id は「本来の役割が店舗の役割」のときだけ入る(CHECK制約)ので、別の列に持つ
ALTER TABLE users ADD COLUMN extra_shop_id TEXT REFERENCES shops(id);
