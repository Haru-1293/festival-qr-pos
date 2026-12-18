import type { JobMsg } from "./lib/queue";
import type { Role } from "@shared/roles";

export interface Bindings {
  DB: D1Database;
  /** 裏方の仕事のキュー(Cloudflare Queues)。未設定でも動く(1時間ごとの保険のcronが処理する) */
  JOBS?: Queue<JobMsg>;
  /** 静的ファイル(クライアントのビルド結果と public/)。アレルゲン画像をキャッシュ時間つきで配るのに使う */
  ASSETS: Fetcher;
  /** 背景画像の保存先(任意)。未設定なら、画像はD1に縮小して保存する */
  IMAGES?: R2Bucket;
  /** 初回の全体管理者作成にだけ使うトークン(未設定なら /api/setup は無効) */
  SETUP_TOKEN?: string;
  /** 物理カードPINのハッシュに混ぜる秘密値 */
  PIN_PEPPER?: string;
  /** 試験用: 1 のとき、プッシュ通知の送信先に http のURLも許す */
  PUSH_ALLOW_INSECURE?: string;
  /** 1 にすると、Turnstile(bot排除)の確認を、設定に関わらず止める(設定を間違えてログインできなくなったときの非常用) */
  TURNSTILE_DISABLE?: string;
  /** 試験用: Turnstile の検証先を差し替える */
  TURNSTILE_VERIFY_URL?: string;
  /** 試験用: GA4 の送信先(Measurement Protocol)を差し替える(例 http://127.0.0.1:9999/mp/collect)。本番では未設定 */
  GA_MP_ENDPOINT?: string;
  /** 1回の実行で送るプッシュの上限(既定45。Workers の有料プランなら増やせる) */
  PUSH_FANOUT_LIMIT?: string;
  /** PBKDF2 の反復回数(任意。既定 10000。有料プランなら最大 100000) */
  PBKDF2_ITERATIONS?: string;
  /**
   * メールのOAuth2(Google / Microsoft)の既定のクライアント(任意)。ビルド変数(Workersの変数とシークレット)に入れておくと、
   * 運営のメール設定でクライアントID・シークレットを入力しなくても、登録できる。入力した値があれば、そちらを優先する。
   */
  OAUTH_GOOGLE_CLIENT_ID?: string;
  OAUTH_GOOGLE_CLIENT_SECRET?: string;
  OAUTH_MICROSOFT_CLIENT_ID?: string;
  OAUTH_MICROSOFT_CLIENT_SECRET?: string;
  /** 省略時は common */
  OAUTH_MICROSOFT_TENANT?: string;
}

export interface AuthContext {
  sessionHash: string;
  userId: string;
  /** いま使っている役割。複数の役割を持つ人は、リクエストごとに requireRole が、その入口に合う役割(いちばん高いもの)に切り替える */
  role: Role;
  /** 持っている役割すべて(本来の役割+追加の役割)。お客様兼用は customerMode で別に持つ */
  roles: Role[];
  nickname: string;
  loginId: string | null;
  shopId: string | null;
  /** いま使っている役割で扱える店舗(全体管理者は空。全店舗を扱える) */
  shopIds: string[];
  /** 役割ごとの所属店舗(複数の役割を持つ人が、役割を切り替えたときの店舗) */
  roleShops: Partial<Record<Role, string[]>>;
  /** 店員・店舗責任者のアカウントを、お客様(ウォレット・マイページ)としても使う */
  customerMode: boolean;
}

export interface Variables {
  auth: AuthContext | null;
}

export type AppEnv = { Bindings: Bindings; Variables: Variables };
