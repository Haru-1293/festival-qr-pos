-- 店員・店舗責任者のアカウントを、お客様(ウォレット・マイページ)としても使えるようにする印。
-- 生徒が学祭で店員をしながら、自分のアカウントで買い物もする、という使い方。
ALTER TABLE users ADD COLUMN customer_mode INTEGER NOT NULL DEFAULT 0;
-- 属性(生徒・保護者など)を本人が変えられないようにする印。全体管理者だけが変更できる。
ALTER TABLE users ADD COLUMN profile_locked INTEGER NOT NULL DEFAULT 0;

-- 全体管理者による一括チャージ(学校が事前に集めたお金を、生徒のアカウントに入れる、など)のまとまり
CREATE TABLE bulk_charge_batches (
  id         TEXT PRIMARY KEY,
  label      TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
