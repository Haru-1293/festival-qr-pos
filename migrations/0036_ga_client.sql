-- GA4 の計測と店頭の購入を結びつけるため、お客様のブラウザの GA4 クライアントID・セッションIDを、ログイン中に控える
-- (購入・返金は店のレジで確定するので、サーバーから GA4 へ送るときに同じ利用者として数えるため)
ALTER TABLE users ADD COLUMN ga_client_id TEXT;
ALTER TABLE users ADD COLUMN ga_session_id TEXT;
ALTER TABLE users ADD COLUMN ga_synced_at INTEGER;
