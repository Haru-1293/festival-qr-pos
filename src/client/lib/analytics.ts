import { isTrackablePath, type AnalyticsSettings, type GaItem } from "@shared/analytics";
import type { PublicMenuItem } from "@shared/api";
import { api } from "@/lib/api";

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

let loaded: string | null = null;
let current: AnalyticsSettings | null = null;
/** 店舗ごとの、いま開催中のセール(アイテムの promotion に使う) */
const promos = new Map<string, { id: string; name: string }>();
export function setPromotion(shopId: string, sale: { id: string; name: string } | null) {
  if (sale) promos.set(shopId, sale);
  else promos.delete(shopId);
}

function addScript(src: string) {
  const s = document.createElement("script");
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

/**
 * GA4 / GTM を読み込む(インラインのスクリプトを使わないので、CSP は googletagmanager.com の許可だけで足りる)。
 * 計測するのは、お客様向けの画面だけ。運営・店舗の画面(個人や売上の情報がある)では読み込まない。
 */
export function loadAnalytics(ids: AnalyticsSettings, pathname: string) {
  current = ids;
  const key = `${ids.ga4Id ?? ""}|${ids.gtmId ?? ""}`;
  if (key === "|" || loaded === key || !isTrackablePath(pathname)) return;
  if (loaded) return; // 途中でIDが変わったときは、次の読み込み(再読み込み)で反映する
  loaded = key;
  const w = window;
  w.dataLayer = w.dataLayer ?? [];
  if (ids.gtmId) {
    w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
    addScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(ids.gtmId)}`);
  }
  if (ids.ga4Id) {
    // gtag() の本体は arguments オブジェクトを積む決まり
    const gtag = function (..._a: unknown[]) {
      // eslint-disable-next-line prefer-rest-params
      w.dataLayer!.push(arguments);
    };
    gtag("js", new Date());
    // ページビューは自分で送る(URLの検索部分・#以降に入るものを送らないため)
    gtag("config", ids.ga4Id, { send_page_view: false });
    addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ids.ga4Id)}`);
  }
}

/** 画面の移動を送る。パスだけ(クエリ・#は含めない)。計測しない画面では何もしない */
export function trackPageView(ids: AnalyticsSettings, pathname: string) {
  if (!loaded || !isTrackablePath(pathname)) return;
  const location = `${window.location.origin}${pathname}`;
  const title = document.title;
  window.dataLayer = window.dataLayer ?? [];
  if (ids.ga4Id) {
    const gtag = function (..._a: unknown[]) {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
    gtag("event", "page_view", { page_location: location, page_path: pathname, page_title: title, send_to: ids.ga4Id });
  }
  if (ids.gtmId) window.dataLayer.push({ event: "virtual_page_view", page_location: location, page_path: pathname, page_title: title });
}

function gtagPush(...args: unknown[]) {
  window.dataLayer = window.dataLayer ?? [];
  // gtag() の本体は arguments オブジェクトを積む決まり
  const gtag = function (..._a: unknown[]) {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  gtag(...args);
}

/**
 * GA4 の Eコマースのイベント(view_item_list / add_to_cart など)を送る。計測しない画面・IDが未設定のときは何もしない。
 * 送るのは商品名・価格・数量だけ。お客様の氏名や残高などは入れない。
 */
export function trackEvent(name: string, params: Record<string, unknown>) {
  if (!loaded || !current || !isTrackablePath(window.location.pathname)) return;
  const withCurrency = { currency: current.currency, ...params };
  if (current.ga4Id) gtagPush("event", name, { ...withCurrency, send_to: current.ga4Id });
  if (current.gtmId) {
    window.dataLayer = window.dataLayer ?? [];
    window.dataLayer.push({ ecommerce: null });
    window.dataLayer.push({ event: name, ecommerce: withCurrency });
  }
}

/** メニューの商品を GA4 のアイテムにする。値下げ中は、定価を価格・値下げぶんを割引額にする */
export function gaItem(it: PublicMenuItem, shop: { id: string; name: string }, opts: { index?: number; quantity?: number; extra?: number; list?: boolean } = {}): GaItem {
  const price = it.price ?? 0;
  const promo = it.salePrice !== null ? promos.get(shop.id) : undefined;
  const item: GaItem = {
    item_id: it.id,
    item_name: it.name,
    item_brand: shop.name,
    item_category: it.kind === "SET" ? "セット" : "単品",
    price: price + (opts.extra ?? 0),
    ...(opts.quantity !== undefined ? { quantity: opts.quantity } : {}),
    ...(it.salePrice !== null ? { discount: price - it.salePrice } : {}),
    ...(opts.index !== undefined ? { index: opts.index } : {}),
    ...(opts.list ? { item_list_id: shop.id, item_list_name: shop.name } : {}),
  };
  if (promo) {
    item.promotion_id = promo.id;
    item.promotion_name = promo.name;
  }
  return item;
}

/** GA の cookie から、このブラウザのクライアントIDとセッションIDを取り出す */
function readGaIdentity(): { clientId: string; sessionId: string | null } | null {
  const jar = Object.fromEntries(document.cookie.split("; ").map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)]));
  const ga = jar["_ga"];
  const m = ga?.match(/^GA\d\.\d\.(\d+\.\d+)$/);
  if (!m) return null;
  let sessionId: string | null = null;
  for (const [k, v] of Object.entries(jar)) {
    if (!k.startsWith("_ga_")) continue;
    const gs1 = v.match(/^GS1\.\d\.(\d+)\./);
    const gs2 = v.match(/^GS2\.\d\.s(\d+)/);
    sessionId = (gs1 ?? gs2)?.[1] ?? sessionId;
  }
  return { clientId: m[1], sessionId };
}

let lastSynced = "";
/**
 * ログイン中のお客様のブラウザの GA4 クライアントID・セッションIDを、サーバーへ控える。
 * 店頭(レジ)での購入・返金は、サーバーから GA4 へ送るので、同じ利用者・同じセッションとして数えるために使う。
 */
export function syncGaIdentity() {
  if (!loaded) return;
  const id = readGaIdentity();
  if (!id) return;
  const sig = `${id.clientId}|${id.sessionId ?? ""}`;
  if (sig === lastSynced) return;
  lastSynced = sig;
  api("/auth/analytics-client", { method: "PUT", body: id }).catch(() => {
    lastSynced = "";
  });
}
