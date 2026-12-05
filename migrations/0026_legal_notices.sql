-- 利用規約・プライバシーポリシーを更新したときの、利用者へのメール通知(送信は予約制)
CREATE TABLE legal_notices (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('TERMS','PRIVACY')),
  version INTEGER NOT NULL,
  -- 送信してよくなる時刻(ms)。夜間(21時〜翌9時)に更新したときは、翌朝9時(日本時間)
  send_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENDING','SENT','CANCELLED')),
  created_at INTEGER NOT NULL,
  created_by TEXT,
  -- メール内のリンクに使う、このサイトのアドレス(更新した時点のもの)
  base_url TEXT NOT NULL DEFAULT '',
  started_at INTEGER,
  finished_at INTEGER,
  sent_count INTEGER NOT NULL DEFAULT 0,
  fail_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_legal_notices_due ON legal_notices (status, send_at);

-- 送る相手ごとの進み具合(件数が多くても、何回かに分けて送れる)
CREATE TABLE legal_notice_recipients (
  notice_id TEXT NOT NULL REFERENCES legal_notices(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENDING','SENT','FAILED')),
  error TEXT,
  PRIMARY KEY (notice_id, user_id)
);
CREATE INDEX idx_legal_notice_recipients_pending ON legal_notice_recipients (notice_id, status);
