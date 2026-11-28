-- 受付の場所(複数設置)。現金の記録・締めは、受付アカウントではなく「場所」に紐づける。
--  * 受付アカウントは場所に固定しない(担当者が別の受付へ移っても、そのまま働ける)
--  * 場所は全体管理者だけが追加・変更する。受付が1か所だけなら、受付端末で場所を選ぶ画面は出さない
--  * 既存の現金記録は、最初の場所「受付」に移す
CREATE TABLE reception_places (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX uq_reception_places_name ON reception_places(name);

INSERT INTO reception_places (id, name, sort_order, status, created_at)
VALUES ('00000000000000000000000PL1', '受付', 0, 'ACTIVE', CAST(strftime('%s','now') AS INTEGER) * 1000);

ALTER TABLE cash_events ADD COLUMN place_id TEXT REFERENCES reception_places(id);
ALTER TABLE cash_closings ADD COLUMN scope_place_id TEXT REFERENCES reception_places(id);

-- 締め済みの記録は変更できないトリガがあるので、移行のあいだだけ外す
DROP TRIGGER cash_events_limited_update;
UPDATE cash_events SET place_id = '00000000000000000000000PL1';
CREATE TRIGGER cash_events_limited_update BEFORE UPDATE ON cash_events
WHEN OLD.closing_id IS NOT NULL
   OR NEW.reception_user_id <> OLD.reception_user_id
   OR NEW.place_id IS NOT OLD.place_id
   OR NEW.kind <> OLD.kind
   OR NEW.amount <> OLD.amount
BEGIN SELECT RAISE(ABORT, 'cash_events is immutable except attaching a closing'); END;

CREATE INDEX idx_cash_place ON cash_events(place_id, created_at);
