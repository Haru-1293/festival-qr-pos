/** アクセス解析(Google アナリティクス 4 / Google タグ マネージャー)の設定 */
export interface AnalyticsSettings {
  /** GA4 の測定ID(G-XXXXXXXXXX)。未設定は null */
  ga4Id: string | null;
  /** GTM のコンテナID(GTM-XXXXXXX)。未設定は null */
  gtmId: string | null;
  /** GA4 に送る通貨コード(ISO 4217。例 JPY)。売上の集計に使う。独自の通貨名(pt など)とは別 */
  currency: string;
}

export const GA4_ID_RE = /^G-[A-Z0-9]{4,14}$/;
export const GTM_ID_RE = /^GTM-[A-Z0-9]{4,12}$/;
export const CURRENCY_CODE_RE = /^[A-Z]{3}$/;
export const DEFAULT_ANALYTICS: AnalyticsSettings = { ga4Id: null, gtmId: null, currency: "JPY" };

/** GA4 の Eコマースの「アイテム」(items[])。GA4 の仕様の項目名 */
export interface GaItem {
  item_id: string;
  item_name: string;
  item_brand?: string;
  item_category?: string;
  item_list_id?: string;
  item_list_name?: string;
  price: number;
  quantity?: number;
  discount?: number;
  index?: number;
  promotion_id?: string;
  promotion_name?: string;
  creative_name?: string;
  coupon?: string;
}

/** 計測に含めない画面(運営・店舗の画面、パスワード再設定など)。お客様向けの画面だけを計測する */
const EXCLUDED_PREFIXES = ["/admin", "/manager", "/clerk", "/reception", "/setup", "/reset-password", "/forgot-password", "/qr-login"];

export function isTrackablePath(pathname: string): boolean {
  return !EXCLUDED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
