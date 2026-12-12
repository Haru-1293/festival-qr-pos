-- お客様への通知(アプリ内の通知一覧 + プッシュ)。
-- notifications  : 1人宛て(呼び出し・店舗/運営からのメッセージ)
-- announcements  : 全員向け(セール・店舗/運営からのお知らせ)。既読は users.notif_seen_at より前かどうかで決める
-- notification_prefs : お客様が種類ごとに切り替える設定(必須の種類は切り替えできない)
CREATE TABLE notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('CALL','SHOP_MESSAGE','ADMIN_MESSAGE')),
  shop_id    TEXT REFERENCES shops(id),
  sender_id  TEXT,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  url        TEXT,
  created_at INTEGER NOT NULL,
  read_at    INTEGER
);
CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE announcements (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('SALE','SHOP_NEWS','ADMIN_NEWS')),
  shop_id     TEXT REFERENCES shops(id),
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  url         TEXT,
  created_at  INTEGER NOT NULL,
  created_by  TEXT,
  push_sent   INTEGER NOT NULL DEFAULT 0,   -- プッシュを送った端末の数
  push_target INTEGER NOT NULL DEFAULT 0    -- プッシュの対象だった端末の数(上限で送れなかった分との差が分かる)
);
CREATE INDEX idx_announcements_created ON announcements(created_at DESC);
CREATE INDEX idx_announcements_shop ON announcements(shop_id, created_at DESC);

CREATE TABLE notification_prefs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  PRIMARY KEY (user_id, kind)
);

ALTER TABLE users ADD COLUMN notif_seen_at INTEGER NOT NULL DEFAULT 0;

-- 値下げ(セール)を設定するとき、お客様へ通知するかを店舗が選ぶ。開始時刻になったら cron が送る
ALTER TABLE shop_price_cuts ADD COLUMN notify INTEGER NOT NULL DEFAULT 0 CHECK (notify IN (0, 1));
ALTER TABLE shop_price_cuts ADD COLUMN notified_at INTEGER;
