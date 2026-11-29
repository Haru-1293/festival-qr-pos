-- 店舗の画像(メニュー画像と同じ保存先。キーはアップロードのたびに新しく作られるので、差し替えても名前は被らない)
ALTER TABLE shops ADD COLUMN image_key TEXT;
