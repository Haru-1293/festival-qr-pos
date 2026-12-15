import { enqueue } from "./queue";
import { markdownToPlain, type NotificationKind } from "@shared/notifications";
import type { Bindings } from "../env";
import { newId } from "./ids";
import { callLabelSql } from "./callno";
import { getVapid, pushSubject, sendPush, type PushMessage, type PushSubscriptionRow } from "./webpush";

/** 1回の実行で送るプッシュの数(Workers の外部通信の上限に収める。有料プランなら PUSH_FANOUT_LIMIT で増やせる。超える分は定期実行が続きを送る) */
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
  const pushed = await pushTo(env, results, { title: o.title, body: clip(markdownToPlain(o.body), 120), url, tag: `n-${id}` }, o.origin).catch(() => 0);
  return { id, pushed };
}

const BROADCAST_WHERE = "NOT EXISTS (SELECT 1 FROM notification_prefs np WHERE np.user_id = ps.user_id AND np.kind = ? AND np.enabled = 0)";

/**
 * 1通のお知らせの、次の1まとまり(fanoutLimit 台)へプッシュを送る。購読の id 順に、前回の続きから。
 * 続きの印(push_cursor)を先に進めてから送るので、同時に動いても同じ端末へ二重に送らない。送り終えたら push_done を立てる。
 * 戻り値: 送った台数(0 なら送り終え)。
 */
async function pushNextBatch(env: Bindings, a: { id: string; kind: string; title: string; body: string; url: string | null; push_cursor: string | null }, origin?: string): Promise<number> {
  const limit = fanoutLimit(env);
  const { results } = await env.DB
    .prepare(`SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth FROM push_subscriptions ps WHERE ps.id > ? AND ${BROADCAST_WHERE} ORDER BY ps.id LIMIT ?`)
    .bind(a.push_cursor ?? "", a.kind, limit)
    .all<PushSubscriptionRow>();
  const last = results[results.length - 1];
  const finished = results.length < limit;
  const claim = await env.DB
    .prepare("UPDATE announcements SET push_cursor = ?, push_done = ? WHERE id = ? AND push_done = 0 AND COALESCE(push_cursor, '') = ?")
    .bind(last?.id ?? a.push_cursor, finished ? 1 : 0, a.id, a.push_cursor ?? "")
    .run();
  if ((claim.meta.changes ?? 0) === 0 || results.length === 0) return 0;
  const sent = await pushTo(env, results, { title: a.title, body: clip(markdownToPlain(a.body), 120), url: a.url ?? "/my/notifications", tag: `a-${a.id}` }, origin).catch(() => 0);
  if (sent > 0) await env.DB.prepare("UPDATE announcements SET push_sent = push_sent + ? WHERE id = ?").bind(sent, a.id).run();
  return results.length;
}

/**
 * 全員向けのお知らせ(セール・お知らせ)。お知らせ一覧に1行つくる(見る人ごとの設定で絞って表示)。
 * プッシュは、その種類をオフにしていない購読者全員へ。最初の1まとまりはすぐ、残りは定期実行(processPushQueue)が続きを送る。
 */
export async function broadcast(
  env: Bindings,
  o: { kind: Extract<NotificationKind, "SALE" | "SHOP_NEWS" | "ADMIN_NEWS">; shopId: string | null; createdBy: string | null; title: string; body: string; url?: string; origin?: string; push: boolean },
): Promise<{ id: string; pushed: number; target: number }> {
  const id = newId();
  const url = o.url ?? "/my/notifications";
  const target = o.push ? ((await env.DB.prepare(`SELECT COUNT(*) AS n FROM push_subscriptions ps WHERE ${BROADCAST_WHERE}`).bind(o.kind).first<{ n: number }>())?.n ?? 0) : 0;
  await env.DB.prepare("INSERT INTO announcements (id, kind, shop_id, title, body, url, created_at, created_by, push_sent, push_target, push_done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)")
    .bind(id, o.kind, o.shopId, o.title, o.body, url, Date.now(), o.createdBy, target, o.push && target > 0 ? 0 : 1)
    .run();
  if (o.push && target > 0) {
    await pushNextBatch(env, { id, kind: o.kind, title: o.title, body: o.body, url, push_cursor: null }, o.origin).catch((e) => console.error("broadcast push failed", e instanceof Error ? e.message : e));
    // 残りは、キューの合図で続きを送る(出せなくても1時間ごとの保険のcronが送る)
    await enqueue(env, { type: "push", origin: o.origin });
  }
  const pushed = (await env.DB.prepare("SELECT push_sent FROM announcements WHERE id = ?").bind(id).first<{ push_sent: number }>())?.push_sent ?? 0;
  return { id, pushed, target };
}

/** 定期実行: 送りきれていない全員向けのお知らせへ、続きのプッシュを1まとまり送る(1回の実行では、外部通信の上限のため1通ぶんだけ) */
export async function processPushQueue(env: Bindings, now = Date.now()): Promise<number> {
  const a = await env.DB
    .prepare("SELECT id, kind, title, body, url, push_cursor FROM announcements WHERE push_done = 0 AND created_at > ? ORDER BY created_at LIMIT 1")
    .bind(now - 2 * 86_400_000)
    .first<{ id: string; kind: string; title: string; body: string; url: string | null; push_cursor: string | null }>();
  if (!a) return 0;
  return pushNextBatch(env, a);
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

