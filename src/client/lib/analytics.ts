import { isTrackablePath, type AnalyticsSettings } from "@shared/analytics";

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

let loaded: string | null = null;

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
