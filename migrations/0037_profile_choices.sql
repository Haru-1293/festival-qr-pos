-- お客様の属性(生徒・保護者・中学生・小学生未満など)。選択肢は全体管理者が追加・削除・並べ替えできる
CREATE TABLE profile_choices (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  -- 1: この選択肢を選ぶと、学校名の入力を求める(中学生)
  ask_school INTEGER NOT NULL DEFAULT 0,
  -- 1: お客様が自分では選べない(学校からの一括登録だけで付く。生徒)
  bulk_only INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
ALTER TABLE users ADD COLUMN profile_choice_id TEXT;
ALTER TABLE users ADD COLUMN school_name TEXT;
ALTER TABLE users ADD COLUMN profile_set_at INTEGER;
INSERT INTO profile_choices (id, label, sort_order, ask_school, bulk_only, created_at) VALUES
  ('01PROFILECHOICE0000000STUDE', '生徒', 1, 0, 0, 0),
  ('01PROFILECHOICE00000PARENT0', '保護者', 2, 0, 0, 0),
  ('01PROFILECHOICE0000JUNIORHS', '中学生', 3, 1, 0, 0),
  ('01PROFILECHOICE000PRESCHOOL', '小学生未満', 4, 0, 0, 0);
