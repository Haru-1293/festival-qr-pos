-- カードのPINを総当たりで試されないよう、間違えた回数をサーバー側で数えて一定時間ロックする
ALTER TABLE cards ADD COLUMN pin_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cards ADD COLUMN pin_locked_until INTEGER;
