import type { GaItem } from "@shared/analytics";
import type { Bindings } from "../env";
import { getAnalytics, getSetting, SETTING_KEYS } from "./settings";
import { openText, sealText, vaultSecret } from "./vault";

/**
 * GA4 への、サーバーからの送信(Measurement Protocol)。
 * 購入・返金は店のレジ(店員の端末)で確定し、お客様のブラウザを通らないので、サーバーから GA4 へ送る。
 * 失敗しても支払い・返金には影響させない(送れなかった分は記録しない)。
 */
const MP = "https://www.google-analytics.com/mp/collect";

interface StoredSecret {
  value: string;
  sealed: boolean;
}

export async function getGaSecret(env: Bindings): Promise<string | null> {
  const saved = await getSetting<StoredSecret | null>(env.DB, SETTING_KEYS.analyticsSecret, null);
  if (!saved?.value) return null;
  return saved.sealed ? openText(vaultSecret(env), saved.value) : saved.value;
}

export async function sealGaSecret(env: Bindings, secret: string): Promise<StoredSecret> {
  const sealed = await sealText(vaultSecret(env), secret);
  return { value: sealed ?? secret, sealed: sealed !== null };
}

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 利用者を区別するための匿名のID(ブラウザの情報がない=カード払いなど向け)。GA4 のクライアントIDの形(数字.数字) */
async function pseudoClientId(walletId: string): Promise<string> {
  const h = await sha256Hex(`ga:${walletId}`);
  const n = (x: string) => (BigInt(`0x${x}`) % 2_000_000_000n).toString();
  return `${n(h.slice(0, 12))}.${n(h.slice(12, 24))}`;
}

/** 注文のお客様の GA4 クライアントID。ログイン中に控えたブラウザのIDがあればそれ(同じ人として数えられる)、なければ財布から作る */
async function clientFor(env: Bindings, walletId: string): Promise<{ clientId: string; sessionId: string | null }> {
  const u = await env.DB
    .prepare("SELECT u.ga_client_id, u.ga_session_id FROM wallets w JOIN users u ON u.id = w.owner_user_id WHERE w.id = ?")
    .bind(walletId)
    .first<{ ga_client_id: string | null; ga_session_id: string | null }>();
  if (u?.ga_client_id) return { clientId: u.ga_client_id, sessionId: u.ga_session_id };
  return { clientId: await pseudoClientId(walletId), sessionId: null };
}

export interface GaEvent {
  name: string;
  params: Record<string, unknown>;
}

/** GA4 へ送る。設定(測定ID・APIシークレット)がなければ何もしない。戻り値: 送れたか */
export async function sendGa(env: Bindings, clientId: string, sessionId: string | null, events: GaEvent[], opts: { debug?: boolean } = {}): Promise<{ ok: boolean; messages?: unknown[] }> {
  const ids = await getAnalytics(env.DB);
  const secret = await getGaSecret(env);
  if (!ids.ga4Id || !secret) return { ok: false };
  const base = env.GA_MP_ENDPOINT || MP;
  const url = `${opts.debug ? base.replace("/mp/collect", "/debug/mp/collect") : base}?measurement_id=${encodeURIComponent(ids.ga4Id)}&api_secret=${encodeURIComponent(secret)}`;
  const body = {
    client_id: clientId,
    events: events.map((e) => ({
      name: e.name,
      // engagement_time_msec があると、アクティブユーザー・エンゲージメント時間に数えられる。session_id があれば、お客様の画面のセッションに結びつく
      params: { ...e.params, ...(sessionId ? { session_id: sessionId } : {}), engagement_time_msec: 1 },
    })),
  };
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (opts.debug) return { ok: r.ok, messages: ((await r.json().catch(() => ({}))) as { validationMessages?: unknown[] }).validationMessages ?? [] };
    return { ok: r.ok };
  } catch (e) {
    console.error("ga send failed", e instanceof Error ? e.message : e);
    return { ok: false };
  }
}

const money = (n: number) => Math.round(n * 100) / 100;

interface LineRow {
  id: string;
  kind: "PRODUCT" | "SET";
  product_id: string | null;
  set_id: string | null;
  name_snapshot: string;
  unit_price: number;
  list_unit_price: number | null;
  quantity: number;
  surcharge_total: number;
  line_paid: number;
  price_cut_id: string | null;
  price_cut_name: string | null;
}

/** 購入(purchase)を送る。取引ID = 取引番号。税・送料は使わないので 0。値下げ・割引は、アイテムの割引額として送る */
export async function trackPurchase(env: Bindings, orderId: string): Promise<void> {
  try {
    const ids = await getAnalytics(env.DB);
    if (!ids.ga4Id) return;
    const o = await env.DB
      .prepare("SELECT o.order_no, o.wallet_id, o.total_paid, s.display_name FROM orders o JOIN shops s ON s.id = o.shop_id WHERE o.id = ?")
      .bind(orderId)
      .first<{ order_no: string; wallet_id: string; total_paid: number; display_name: string }>();
    if (!o) return;
    const [{ results: lines }, { results: discounts }] = await Promise.all([
      env.DB
        .prepare("SELECT id, kind, product_id, set_id, name_snapshot, unit_price, list_unit_price, quantity, surcharge_total, line_paid, price_cut_id, price_cut_name FROM order_lines WHERE order_id = ? ORDER BY line_no")
        .bind(orderId)
        .all<LineRow>(),
      env.DB.prepare("SELECT kind, name_snapshot FROM order_discounts WHERE order_id = ? ORDER BY apply_seq").bind(orderId).all<{ kind: string; name_snapshot: string }>(),
    ]);
    const items: GaItem[] = lines.map((l, i) => {
      // 値下げ前の価格(定価 + セット追加料金)を単価にし、値下げ・割引ぶんを割引額にする。価格 × 数量 - 割引額 × 数量 = 実際に払った額
      const gross = (l.list_unit_price ?? l.unit_price) * l.quantity + l.surcharge_total;
      const item: GaItem = {
        item_id: (l.product_id ?? l.set_id) as string,
        item_name: l.name_snapshot,
        item_brand: o.display_name,
        item_category: l.kind === "SET" ? "セット" : "単品",
        price: money(gross / l.quantity),
        quantity: l.quantity,
        discount: money((gross - l.line_paid) / l.quantity),
        index: i + 1,
      };
      if (l.price_cut_id) {
        item.promotion_id = l.price_cut_id;
        item.promotion_name = l.price_cut_name ?? undefined;
      }
      return item;
    });
    const coupons = discounts.filter((d) => d.kind !== "AUTO").map((d) => d.name_snapshot);
    const { clientId, sessionId } = await clientFor(env, o.wallet_id);
    await sendGa(env, clientId, sessionId, [
      {
        name: "purchase",
        params: { transaction_id: o.order_no, value: o.total_paid, currency: ids.currency, tax: 0, shipping: 0, affiliation: o.display_name, ...(coupons.length ? { coupon: coupons.join(",").slice(0, 100) } : {}), items },
      },
    ]);
  } catch (e) {
    console.error("ga purchase failed", e instanceof Error ? e.message : e);
  }
}

/** 返金(refund)を送る。数量で返した行は、アイテムの払い戻し額にも反映される */
export async function trackRefund(env: Bindings, refundId: string): Promise<void> {
  try {
    const ids = await getAnalytics(env.DB);
    if (!ids.ga4Id) return;
    const r = await env.DB
      .prepare("SELECT r.amount, o.order_no, o.wallet_id, s.display_name FROM refunds r JOIN orders o ON o.id = r.order_id JOIN shops s ON s.id = o.shop_id WHERE r.id = ?")
      .bind(refundId)
      .first<{ amount: number; order_no: string; wallet_id: string; display_name: string }>();
    if (!r) return;
    const { results } = await env.DB
      .prepare(
        `SELECT l.kind, l.product_id, l.set_id, l.name_snapshot, f.quantity, f.amount
           FROM refund_lines f JOIN order_lines l ON l.id = f.order_line_id WHERE f.refund_id = ? ORDER BY l.line_no`,
      )
      .bind(refundId)
      .all<{ kind: string; product_id: string | null; set_id: string | null; name_snapshot: string; quantity: number; amount: number }>();
    const items: GaItem[] = results
      .filter((x) => x.quantity > 0)
      .map((x) => ({ item_id: (x.product_id ?? x.set_id) as string, item_name: x.name_snapshot, item_brand: r.display_name, item_category: x.kind === "SET" ? "セット" : "単品", price: money(x.amount / x.quantity), quantity: x.quantity }));
    const { clientId, sessionId } = await clientFor(env, r.wallet_id);
    await sendGa(env, clientId, sessionId, [
      { name: "refund", params: { transaction_id: r.order_no, value: r.amount, currency: ids.currency, affiliation: r.display_name, ...(items.length ? { items } : {}) } },
    ]);
  } catch (e) {
    console.error("ga refund failed", e instanceof Error ? e.message : e);
  }
}
