-- 追加の役割(店員・店舗責任者)を、複数の店舗に当てられるようにする。
-- extra_shops は役割ごとの店舗ID一覧のJSON(例: {"CLERK":["店舗ID","店舗ID"],"SHOP_MANAGER":["店舗ID"]})。
-- 本来の役割が店員・店舗責任者のときの所属店舗は、これまでどおり users.shop_id。
ALTER TABLE users ADD COLUMN extra_shops TEXT NOT NULL DEFAULT '{}';
UPDATE users SET extra_shops = json_object('CLERK', json_array(extra_shop_id), 'SHOP_MANAGER', json_array(extra_shop_id))
  WHERE extra_shop_id IS NOT NULL AND (',' || extra_roles || ',') LIKE '%,CLERK,%' AND (',' || extra_roles || ',') LIKE '%,SHOP_MANAGER,%';
UPDATE users SET extra_shops = json_object('CLERK', json_array(extra_shop_id))
  WHERE extra_shop_id IS NOT NULL AND (',' || extra_roles || ',') LIKE '%,CLERK,%' AND (',' || extra_roles || ',') NOT LIKE '%,SHOP_MANAGER,%';
UPDATE users SET extra_shops = json_object('SHOP_MANAGER', json_array(extra_shop_id))
  WHERE extra_shop_id IS NOT NULL AND (',' || extra_roles || ',') LIKE '%,SHOP_MANAGER,%' AND (',' || extra_roles || ',') NOT LIKE '%,CLERK,%';
