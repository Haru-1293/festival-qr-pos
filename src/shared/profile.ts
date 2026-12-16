/** お客様の属性(生徒・保護者・中学生・小学生未満など)。全体管理者が選択肢を決める */
export const SCHOOL_NAME_MAX = 40;
export const CHOICE_LABEL_MAX = 20;
export const CHOICES_MAX = 20;

/** お客様が選べる選択肢(公開) */
export interface ProfileChoicePublic {
  id: string;
  label: string;
  /** 選ぶと学校名の入力が必要 */
  askSchool: boolean;
}

export interface ProfileSettings {
  enabled: boolean;
  required: boolean;
  /** お客様が自分で選べる選択肢(「一括登録だけ」のものは含まない) */
  choices: ProfileChoicePublic[];
}
export const DEFAULT_PROFILE_SETTINGS: ProfileSettings = { enabled: false, required: false, choices: [] };

/** ログイン中のお客様の属性 */
export interface MyProfile {
  choiceId: string | null;
  label: string | null;
  askSchool: boolean;
  schoolName: string | null;
  /** いまの選択肢は、一括登録だけで付くもの(自分では選び直せない) */
  bulkOnly: boolean;
  /** 運営が固定していて、本人は変えられない */
  locked: boolean;
  /** 必須なのに未入力(学校名も含む)。マイページを開いたときに入力を求める */
  needsInput: boolean;
}

/** 管理画面用の選択肢 */
export interface ProfileChoiceAdmin extends ProfileChoicePublic {
  bulkOnly: boolean;
  /** この選択肢を選んでいるお客様の数 */
  users: number;
}
