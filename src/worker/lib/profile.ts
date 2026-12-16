import { DEFAULT_PROFILE_SETTINGS, SCHOOL_NAME_MAX, type MyProfile, type ProfileChoiceAdmin, type ProfileSettings } from "@shared/profile";
import { badRequest } from "./errors";
import { getSetting, SETTING_KEYS } from "./settings";

export interface ProfileConfig {
  enabled: boolean;
  required: boolean;
}

export async function getProfileConfig(db: D1Database): Promise<ProfileConfig> {
  const v = await getSetting<Partial<ProfileConfig> | null>(db, SETTING_KEYS.profile, null);
  return { enabled: v?.enabled ?? true, required: v?.required ?? false };
}

interface ChoiceRow {
  id: string;
  label: string;
  ask_school: number;
  bulk_only: number;
}

export async function loadChoices(db: D1Database): Promise<ChoiceRow[]> {
  const { results } = await db.prepare("SELECT id, label, ask_school, bulk_only FROM profile_choices ORDER BY sort_order, created_at, id").all<ChoiceRow>();
  return results;
}

/** 公開の設定(お客様が自分で選べる選択肢だけ) */
export async function getPublicProfile(db: D1Database): Promise<ProfileSettings> {
  const cfg = await getProfileConfig(db);
  if (!cfg.enabled) return { ...DEFAULT_PROFILE_SETTINGS };
  const choices = (await loadChoices(db)).filter((c) => c.bulk_only === 0).map((c) => ({ id: c.id, label: c.label, askSchool: c.ask_school === 1 }));
  return { enabled: true, required: cfg.required, choices };
}

export async function listChoicesAdmin(db: D1Database): Promise<ProfileChoiceAdmin[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.label, c.ask_school, c.bulk_only,
              (SELECT COUNT(*) FROM users u WHERE u.profile_choice_id = c.id AND u.status <> 'DELETED') AS users
         FROM profile_choices c ORDER BY c.sort_order, c.created_at, c.id`,
    )
    .all<ChoiceRow & { users: number }>();
  return results.map((r) => ({ id: r.id, label: r.label, askSchool: r.ask_school === 1, bulkOnly: r.bulk_only === 1, users: r.users }));
}

export const normalizeSchool = (s: string | null | undefined) => (s ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");

/**
 * 選んだ属性と学校名を確かめる。
 * - 機能がオフのときは何も保存しない
 * - 「一括登録だけ」の選択肢は、お客様が新しく選べない(いま持っている人が、そのままにするのは可)
 * - 学校名が必要な選択肢では学校名が必須。それ以外では学校名は保存しない
 */
export async function resolveProfileInput(
  db: D1Database,
  input: { choiceId?: string | null; schoolName?: string | null },
  opts: { current?: string | null; viaBulk?: boolean } = {},
): Promise<{ choiceId: string | null; schoolName: string | null }> {
  const cfg = await getProfileConfig(db);
  if (!cfg.enabled) return { choiceId: null, schoolName: null };
  const choiceId = input.choiceId || null;
  if (!choiceId) {
    if (cfg.required && !opts.viaBulk) throw badRequest("属性を選んでください", "PROFILE_REQUIRED");
    return { choiceId: null, schoolName: null };
  }
  const choice = (await loadChoices(db)).find((c) => c.id === choiceId);
  if (!choice) throw badRequest("選択肢が見つかりません。選び直してください", "PROFILE_INVALID");
  if (choice.bulk_only === 1 && !opts.viaBulk && opts.current !== choice.id) throw badRequest(`「${choice.label}」は、学校からの一括登録でのみ設定されます`, "PROFILE_BULK_ONLY");
  let schoolName: string | null = null;
  if (choice.ask_school === 1) {
    schoolName = normalizeSchool(input.schoolName);
    if (!schoolName && !opts.viaBulk) throw badRequest(`「${choice.label}」の場合は、学校名を入力してください`, "SCHOOL_REQUIRED");
    if (schoolName.length > SCHOOL_NAME_MAX) throw badRequest(`学校名は${SCHOOL_NAME_MAX}文字以内で入力してください`);
    schoolName = schoolName || null;
  }
  return { choiceId: choice.id, schoolName };
}

/** マイページに返す、自分の属性。必須なのに未入力なら needsInput */
export async function loadMyProfile(db: D1Database, userId: string): Promise<MyProfile | undefined> {
  const cfg = await getProfileConfig(db);
  const row = await db
    .prepare("SELECT u.profile_choice_id, u.school_name, u.profile_locked, c.label, c.ask_school, c.bulk_only FROM users u LEFT JOIN profile_choices c ON c.id = u.profile_choice_id WHERE u.id = ?")
    .bind(userId)
    .first<{ profile_choice_id: string | null; school_name: string | null; label: string | null; ask_school: number | null; bulk_only: number | null; profile_locked: number }>();
  if (!row) return undefined;
  const has = row.profile_choice_id !== null && row.label !== null;
  const askSchool = row.ask_school === 1;
  return {
    choiceId: has ? row.profile_choice_id : null,
    label: has ? row.label : null,
    askSchool,
    schoolName: row.school_name,
    bulkOnly: row.bulk_only === 1,
    locked: row.profile_locked === 1,
    // 固定されているときは、本人には入力を求めない(全体管理者が設定する)
    needsInput: cfg.enabled && cfg.required && row.profile_locked !== 1 && (!has || (askSchool && !row.school_name)),
  };
}
