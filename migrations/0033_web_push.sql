-- 呼び出しのプッシュ通知(Web Push)。端末ごとの購読と、店舗ごとの通知オン・オフ。
CREATE TABLE push_subscriptions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_push_subscriptions_user ON push_subscriptions(user_id);
ALTER TABLE shops ADD COLUMN use_push INTEGER NOT NULL DEFAULT 1 CHECK (use_push IN (0, 1));
