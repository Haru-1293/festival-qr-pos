-- ログインの失敗の回数(Turnstileを「失敗が続いたときだけ」出すための数え。IPと、狙われたログインIDごと)
CREATE TABLE login_failures (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
