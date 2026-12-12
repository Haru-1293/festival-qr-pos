import type { NotificationKind } from "@shared/notifications";
import type { Bindings } from "../env";
import { newId } from "./ids";
import { callLabelSql } from "./callno";
import { getVapid, pushSubject, sendPush, type PushMessage, type PushSubscriptionRow } from "./webpush";

/** 1回の実行で送るプッシュの上限(Workers の外部通信の上限に収める。有料プランなら PUSH_FANOUT_LIMIT で増やせる) */
export function fanoutLimit(env: Bindings): number {
  const n = Number(env.PUSH_FANOUT_LIMIT);
  return Number.isInteger(n) && n >= 1 && n <= 900 ? n : 45;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

async function pushTo(env: Bindings, subs: PushSubscriptionRow[], msg: PushMessage, origin?: string): Promise<number> {
  if (subs.length === 0) return 0;
  const vapid = await getVapid(env);
  const subject = await pushSubject(env, origin);
  const results = await Promise.all(subs.map((s) => sendPush(env, vapid, s, msg, subject)));
  return results.filter(Boolean).length;
}

/**
 * 1人宛ての通知(呼び出し・メッセージ)。通知一覧に1行つくり、その人の端末へプッシュする。
 * 必須の種類は、お客様の設定にかかわらず必ず届く。
 */
export async function notifyUser(
  env: Bindings,
  o: { userId: string; kind: Extract<NotificationKind, "CALL" | "SHOP_MESSAGE" | "ADMIN_MESSAGE">; shopId: string | null; senderId: string | null; title: string; body: string; url?: string; origin?: string; push?: boolean },
): Promise<{ id: string; pushed: number }> {
  const id = newId();
  const url = o.url ?? (o.kind === "CALL" ? "/my" : "/my/notifications");
  await env.DB.prepare("INSERT INTO notifications (id, user_id, kind, shop_id, sender_id, title, body, url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, o.userId, o.kind, o.shopId, o.senderId, o.title, o.body, url, Date.now())
    .run();
  if (o.push === false) return { id, pushed: 0 };
  const { results } = await env.DB.prepare("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?").bind(o.userId).all<PushSubscriptionRow>();
  const pushed = await pushTo(env, results, { title: o.title, body: clip(o.body, 120), url, tag: `n-${id}` }, o.origin).catch(() => 0);
  return { id, pushed };
}

/**
 * 全員向けのお知らせ(セール・お知らせ)。お知らせ一覧に1行つくる(見る人ごとの設定で絞って表示)。
 * プッシュは、その種類をオフにしていないお客様の端末へ、上限(fanoutLimit)まで。
 */
export async function broadcast(
  env: Bindings,
  o: { kind: Extract<NotificationKind, "SALE" | "SHOP_NEWS" | "ADMIN_NEWS">; shopId: string | null; createdBy: string | null; title: string; body: string; url?: string; origin?: string; push: boolean },
): Promise<{ id: string; pushed: number; target: number }> {
  const id = newId();
  const url = o.url ?? "/my/notifications";
  let subs: PushSubscriptionRow[] = [];
  let target = 0;
  if (o.push) {
    const where = "NOT EXISTS (SELECT 1 FROM notification_prefs np WHERE np.user_id = ps.user_id AND np.kind = ? AND np.enabled = 0)";
    target = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM push_subscriptions ps WHERE ${where}`).bind(o.kind).first<{ n: number }>())?.n ?? 0;
    // 上限を超えるときは、毎回同じ人に偏らないよう無作為に選ぶ
    const r = await env.DB.prepare(`SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth FROM push_subscriptions ps WHERE ${where} ORDER BY RANDOM() LIMIT ?`).bind(o.kind, fanoutLimit(env)).all<PushSubscriptionRow>();
    subs = r.results;
  }
  const pushed = await pushTo(env, subs, { title: o.title, body: clip(o.body, 120), url, tag: `a-${id}` }, o.origin).catch(() => 0);
  await env.DB.prepare("INSERT INTO announcements (id, kind, shop_id, title, body, url, created_at, created_by, push_sent, push_target) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, o.kind, o.shopId, o.title, o.body, url, Date.now(), o.createdBy, pushed, target)
    .run();
  return { id, pushed, target };
}

/** 注文が「呼び出し(提供可能)」になったとき、その注文のお客様へ通知する。店舗が通知をオフなら何もしない */
export async function notifyOrderReady(env: Bindings, shopId: string, orderId: string, origin: string): Promise<void> {
  try {
    const row = await env.DB
      .prepare(
        `SELECT w.owner_user_id AS user_id, s.display_name, s.use_push, ${callLabelSql("t")} AS label
           FROM orders o JOIN wallets w ON w.id = o.wallet_id JOIN shops s ON s.id = o.shop_id JOIN order_tracking t ON t.order_id = o.id
          WHERE o.id = ? AND o.shop_id = ?`,
      )
      .bind(orderId, shopId)
      .first<{ user_id: string | null; display_name: string; use_push: number; label: string | null }>();
    if (!row || row.use_push !== 1 || !row.user_id) return;
    await notifyUser(env, {
      userId: row.user_id,
      kind: "CALL",
      shopId,
      senderId: null,
      title: `${row.display_name}: できあがりました`,
      body: row.label ? `呼び出し番号 ${row.label} の商品をお受け取りください` : "ご注文の商品をお受け取りください",
      origin,
    });
  } catch (e) {
    console.error("notifyOrderReady failed", e instanceof Error ? e.message : e);
  }
}

