import type { ClosingMode, OperationSettings } from "@shared/api";
import { CURRENCY_CODE_RE, DEFAULT_ANALYTICS, GA4_ID_RE, GTM_ID_RE, type AnalyticsSettings } from "@shared/analytics";
import { DEFAULT_CURRENCY, type CurrencySettings } from "@shared/currency";

export const SETTING_KEYS = {
  currency: "currency",
  festivalName: "festival.name",
  operations: "operations",
  expiry: "expiry",
  globalExpiry: "expiry.global",
  passwordReset: "password_reset.enabled",
  imageCacheSeconds: "images.cache_seconds",
  loginLimit: "auth.customer_login_limit",
  resetTtlMinutes: "password_reset.ttl_minutes",
  shopImageSize: "shops.image_size",
  theme: "ui.theme",
  cartOrder: "orders.cart_qr_enabled",
  publicBaseUrl: "mail.public_base_url",
  analytics: "analytics.ids",
  /** GA4 の Measurement Protocol の API シークレット(公開しない。PIN_PEPPER があれば暗号化して保存) */
  analyticsSecret: "analytics.secret",
  /** お客様の属性(生徒・保護者など)の入力のオン・オフと、必須かどうか */
  profile: "profile.config",
  /** Cloudflare Turnstile(bot排除)の設定。サイトキーは公開、シークレットキーは非公開 */
  turnstile: "turnstile.config",
  turnstileSecret: "turnstile.secret",
  allergenImageCacheSeconds: "images.allergen_cache_seconds",
} as const;

export const DEFAULT_OPERATIONS: OperationSettings = { closingMode: "DAY", qrTtlSeconds: 300, paymentSessionSeconds: 300 };

export async function getSetting<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setSettingStmt(db: D1Database, key: string, value: unknown, actorUserId: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .bind(key, JSON.stringify(value), Date.now(), actorUserId);
}

export async function getCurrency(db: D1Database): Promise<CurrencySettings> {
  const saved = await getSetting<Partial<CurrencySettings>>(db, SETTING_KEYS.currency, {});
  return { ...DEFAULT_CURRENCY, ...saved };
}

export async function getFestivalName(db: D1Database): Promise<string> {
  return getSetting<string>(db, SETTING_KEYS.festivalName, "学園祭");
}

export async function getOperations(db: D1Database): Promise<OperationSettings> {
  const saved = await getSetting<Partial<OperationSettings>>(db, SETTING_KEYS.operations, {});
  return { ...DEFAULT_OPERATIONS, ...saved };
}

export type { ClosingMode };

/** メニュー画像などをブラウザ・エッジに覚えさせておく時間(秒)。既定は1時間、0で覚えさせない */
export const DEFAULT_IMAGE_CACHE_SECONDS = 3600;
export const MAX_IMAGE_CACHE_SECONDS = 31_536_000;
let imageCacheMemo: { value: number; at: number } | null = null;
export async function getImageCacheSeconds(db: D1Database): Promise<number> {
  // 画像1枚ごとに設定を読まないよう、同じ isolate では30秒だけ覚えておく
  if (imageCacheMemo && Date.now() - imageCacheMemo.at < 30_000) return imageCacheMemo.value;
  const v = await getSetting<number>(db, SETTING_KEYS.imageCacheSeconds, DEFAULT_IMAGE_CACHE_SECONDS);
  const value = Number.isInteger(v) && v >= 0 && v <= MAX_IMAGE_CACHE_SECONDS ? v : DEFAULT_IMAGE_CACHE_SECONDS;
  imageCacheMemo = { value, at: Date.now() };
  return value;
}
export function resetImageCacheMemo() {
  imageCacheMemo = null;
}

/** アレルゲン画像のキャッシュ時間(秒)。既定は48時間。ファイル名が変わらないので、immutable にはしない */
export const DEFAULT_ALLERGEN_IMAGE_CACHE_SECONDS = 172_800;
let allergenCacheMemo: { value: number; at: number } | null = null;
export async function getAllergenImageCacheSeconds(db: D1Database): Promise<number> {
  if (allergenCacheMemo && Date.now() - allergenCacheMemo.at < 30_000) return allergenCacheMemo.value;
  const v = await getSetting<number>(db, SETTING_KEYS.allergenImageCacheSeconds, DEFAULT_ALLERGEN_IMAGE_CACHE_SECONDS);
  const value = Number.isInteger(v) && v >= 0 && v <= MAX_IMAGE_CACHE_SECONDS ? v : DEFAULT_ALLERGEN_IMAGE_CACHE_SECONDS;
  allergenCacheMemo = { value, at: Date.now() };
  return value;
}
export function resetAllergenImageCacheMemo() {
  allergenCacheMemo = null;
}

/** 画像の Cache-Control。0なら毎回確認(ETag で変わっていなければ中身は送り直さない) */
export function imageCacheControl(seconds: number, visibility: "public" | "private" = "public"): string {
  return seconds > 0 ? `${visibility}, max-age=${seconds}, immutable` : `${visibility}, no-cache`;
}

/** 顧客ログインの試行回数の制限。既定は10分に10回まで。maxAttempts が 0 なら制限しない */
export const DEFAULT_LOGIN_LIMIT = { maxAttempts: 10, windowSeconds: 600 };
export const MAX_LOGIN_LIMIT_ATTEMPTS = 1000;
export const MAX_LOGIN_LIMIT_WINDOW = 86_400;
export async function getLoginLimit(db: D1Database): Promise<{ maxAttempts: number; windowSeconds: number }> {
  const saved = await getSetting<Partial<{ maxAttempts: number; windowSeconds: number }>>(db, SETTING_KEYS.loginLimit, {});
  return { ...DEFAULT_LOGIN_LIMIT, ...saved };
}

/** パスワード再設定URLの有効時間(分)。既定は60分(1時間) */
export const DEFAULT_RESET_TTL_MINUTES = 60;
export const MAX_RESET_TTL_MINUTES = 10_080;
export async function getResetTtlMinutes(db: D1Database): Promise<number> {
  const v = await getSetting<number>(db, SETTING_KEYS.resetTtlMinutes, DEFAULT_RESET_TTL_MINUTES);
  return Number.isInteger(v) && v >= 1 && v <= MAX_RESET_TTL_MINUTES ? v : DEFAULT_RESET_TTL_MINUTES;
}
/** 分を「1時間」「90分」のように読みやすくする */
export function formatMinutes(m: number): string {
  if (m % 1440 === 0) return `${m / 1440}日`;
  if (m % 60 === 0) return `${m / 60}時間`;
  return `${m}分`;
}

/** お客様が作るカート入りQR(店員がレジに読み込む)を使うか。既定はオフ */
export async function getCartOrderEnabled(db: D1Database): Promise<boolean> {
  return (await getSetting<boolean>(db, SETTING_KEYS.cartOrder, false)) === true;
}

/** 店舗画像の表示サイズ(お客様の店舗一覧・メニュー)。既定は中 */
export type ShopImageSize = "SMALL" | "MEDIUM" | "LARGE";
export async function getShopImageSize(db: D1Database): Promise<ShopImageSize> {
  const v = await getSetting<string>(db, SETTING_KEYS.shopImageSize, "MEDIUM");
  return v === "SMALL" || v === "LARGE" ? v : "MEDIUM";
}

/** 画面の色(主色)。ボタン・ヘッダーなどの緑の部分。text は主色の上の文字色(白/黒) */
export interface ThemeSetting {
  color: string;
  text: "WHITE" | "BLACK";
}
export const DEFAULT_THEME: ThemeSetting = { color: "#06c755", text: "WHITE" };
export async function getTheme(db: D1Database): Promise<ThemeSetting> {
  const v = await getSetting<Partial<ThemeSetting>>(db, SETTING_KEYS.theme, DEFAULT_THEME);
  const color = typeof v?.color === "string" && /^#[0-9a-f]{6}$/.test(v.color) ? v.color : DEFAULT_THEME.color;
  return { color, text: v?.text === "BLACK" ? "BLACK" : "WHITE" };
}

/** GA4 / GTM のID。形式が合わない値は使わない(保存時にも検査する) */
export async function getAnalytics(db: D1Database): Promise<AnalyticsSettings> {
  const v = await getSetting<Partial<AnalyticsSettings>>(db, SETTING_KEYS.analytics, DEFAULT_ANALYTICS);
  return {
    ga4Id: typeof v.ga4Id === "string" && GA4_ID_RE.test(v.ga4Id) ? v.ga4Id : null,
    gtmId: typeof v.gtmId === "string" && GTM_ID_RE.test(v.gtmId) ? v.gtmId : null,
    currency: typeof v.currency === "string" && CURRENCY_CODE_RE.test(v.currency) ? v.currency : DEFAULT_ANALYTICS.currency,
  };
}
