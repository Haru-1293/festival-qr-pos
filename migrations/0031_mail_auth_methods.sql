-- メールの認証方式を増やす(SMTPのパスワード認証をPLAIN/LOGINから選べる・認証なしも可)。
-- SQLite は CHECK 制約を変更できないので、テーブルを作り直す。
CREATE TABLE mail_accounts_new (
  slot            TEXT PRIMARY KEY CHECK (slot IN ('PRIMARY','SUB')),
  provider        TEXT NOT NULL CHECK (provider IN ('GOOGLE','MICROSOFT','SMTP')),
  auth            TEXT NOT NULL CHECK (auth IN ('OAUTH2','PASSWORD','PLAIN','LOGIN','NONE')),
  from_address    TEXT NOT NULL,
  from_name       TEXT,
  username        TEXT,
  host            TEXT,
  port            INTEGER,
  security        TEXT CHECK (security IN ('SSL','STARTTLS','NONE')),
  client_id       TEXT,
  tenant          TEXT,
  auth_url        TEXT,
  token_url       TEXT,
  scope           TEXT,
  secret_sealed   TEXT,
  authorized_at   INTEGER,
  last_status     TEXT CHECK (last_status IN ('OK','ERROR')),
  last_error      TEXT,
  last_used_at    INTEGER,
  updated_at      INTEGER NOT NULL,
  updated_by      TEXT
);
INSERT INTO mail_accounts_new SELECT slot, provider, auth, from_address, from_name, username, host, port, security, client_id, tenant, auth_url, token_url, scope, secret_sealed, authorized_at, last_status, last_error, last_used_at, updated_at, updated_by FROM mail_accounts;
DROP TABLE mail_accounts;
ALTER TABLE mail_accounts_new RENAME TO mail_accounts;
