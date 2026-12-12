-- 全員向けのお知らせのプッシュを、購読者全員へ順に送る(1回の実行の外部通信の上限を超える分は、続きを定期実行で送る)
ALTER TABLE announcements ADD COLUMN push_cursor TEXT;
ALTER TABLE announcements ADD COLUMN push_done INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_announcements_push_pending ON announcements (push_done, created_at);
