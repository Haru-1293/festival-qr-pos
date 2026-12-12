import { Hono } from "hono";
import { z } from "zod";
import { NOTIFICATION_KINDS, REQUIRED_KINDS, type NotificationDto, type NotificationKind, type NotificationPrefDto } from "@shared/notifications";
import type { AppEnv } from "../env";
import { badRequest } from "../lib/errors";
import { zv as zValidator } from "../lib/validate";
import { requireAuth, requireRole } from "../middleware/auth";

const ANNOUNCE_DAYS = 14; // 全員向けのお知らせを一覧に出す期間
const BROADCAST_KINDS: NotificationKind[] = ["SALE", "SHOP_NEWS", "ADMIN_NEWS"];

/** そのお客様がオフにしている全員向けの種類 */
async function disabledKinds(db: D1Database, userId: string): Promise<NotificationKind[]> {
  const { results } = await db.prepare("SELECT kind FROM notification_prefs WHERE user_id = ? AND enabled = 0").bind(userId).all<{ kind: NotificationKind }>();
  return results.map((r) => r.kind).filter((k) => !REQUIRED_KINDS.has(k));
}

/** 全員向けのお知らせのうち、見る設定になっているものの絞り込み条件(?を使う) */
function broadcastFilter(off: NotificationKind[]): { sql: string; binds: string[] } {
  const on = BROADCAST_KINDS.filter((k) => !off.includes(k));
  return { sql: `a.kind IN (${on.map(() => "?").join(",") || "''"})`, binds: on };
}

/** お客様の通知(アプリ内の通知一覧・未読・種類ごとの設定)。お客様だけ */
export const notificationRoutes = new Hono<AppEnv>()
  .use("*", requireRole("CUSTOMER"))
  // 未読の数(ベルの数字)。軽いので、画面を開いている間は何度か呼ばれる
  .get("/unread", async (c) => {
    const auth = requireAuth(c);
    const db = c.env.DB;
    const off = await disabledKinds(db, auth.userId);
    const f = broadcastFilter(off);
    const [p, b] = await Promise.all([
      db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL").bind(auth.userId).first<{ n: number }>(),
      db
        .prepare(`SELECT COUNT(*) AS n FROM announcements a WHERE a.created_at > (SELECT notif_seen_at FROM users WHERE id = ?) AND a.created_at > ? AND ${f.sql}`)
        .bind(auth.userId, Date.now() - ANNOUNCE_DAYS * 86_400_000, ...f.binds)
        .first<{ n: number }>(),
    ]);
    c.header("Cache-Control", "no-store");
    return c.json({ count: (p?.n ?? 0) + (b?.n ?? 0) });
  })
  // 通知の一覧(新しい順)。個人宛て + 設定でオンの全員向け
  .get("/", async (c) => {
    const auth = requireAuth(c);
    const db = c.env.DB;
    const off = await disabledKinds(db, auth.userId);
    const f = broadcastFilter(off);
    const seen = (await db.prepare("SELECT notif_seen_at AS s FROM users WHERE id = ?").bind(auth.userId).first<{ s: number }>())?.s ?? 0;
    const [mine, all] = await Promise.all([
      db
        .prepare(`SELECT n.id, n.kind, s.display_name AS shop_name, n.title, n.body, n.url, n.created_at, n.read_at FROM notifications n LEFT JOIN shops s ON s.id = n.shop_id WHERE n.user_id = ? ORDER BY n.created_at DESC LIMIT 100`)
        .bind(auth.userId)
        .all<{ id: string; kind: NotificationKind; shop_name: string | null; title: string; body: string; url: string | null; created_at: number; read_at: number | null }>(),
      db
        .prepare(`SELECT a.id, a.kind, s.display_name AS shop_name, a.title, a.body, a.url, a.created_at FROM announcements a LEFT JOIN shops s ON s.id = a.shop_id WHERE a.created_at > ? AND ${f.sql} ORDER BY a.created_at DESC LIMIT 100`)
        .bind(Date.now() - ANNOUNCE_DAYS * 86_400_000, ...f.binds)
        .all<{ id: string; kind: NotificationKind; shop_name: string | null; title: string; body: string; url: string | null; created_at: number }>(),
    ]);
    const items: NotificationDto[] = [
      ...mine.results.map((r) => ({ id: r.id, kind: r.kind, shopName: r.shop_name, title: r.title, body: r.body, url: r.url, createdAt: r.created_at, unread: r.read_at === null })),
      ...all.results.map((r) => ({ id: r.id, kind: r.kind, shopName: r.shop_name, title: r.title, body: r.body, url: r.url, createdAt: r.created_at, unread: r.created_at > seen })),
    ]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 100);
    c.header("Cache-Control", "no-store");
    return c.json({ items });
  })
  // すべて既読にする(通知一覧を開いたときに呼ぶ)
  .post("/read", async (c) => {
    const auth = requireAuth(c);
    const now = Date.now();
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").bind(now, auth.userId),
      c.env.DB.prepare("UPDATE users SET notif_seen_at = ? WHERE id = ?").bind(now, auth.userId),
    ]);
    return c.json({ ok: true });
  })
  // 種類ごとのオン・オフ
  .get("/prefs", async (c) => {
    const auth = requireAuth(c);
    const off = new Set(await disabledKinds(c.env.DB, auth.userId));
    const prefs: NotificationPrefDto[] = NOTIFICATION_KINDS.map((k) => ({ ...k, enabled: k.required || !off.has(k.kind) }));
    return c.json({ prefs });
  })
  .put("/prefs", zValidator("json", z.object({ kind: z.enum(["SALE", "SHOP_NEWS", "ADMIN_NEWS", "CALL", "SHOP_MESSAGE", "ADMIN_MESSAGE"]), enabled: z.boolean() })), async (c) => {
    const auth = requireAuth(c);
    const { kind, enabled } = c.req.valid("json");
    if (REQUIRED_KINDS.has(kind)) throw badRequest("この通知は必須のため、オフにできません");
    await c.env.DB.prepare("INSERT INTO notification_prefs (user_id, kind, enabled) VALUES (?, ?, ?) ON CONFLICT(user_id, kind) DO UPDATE SET enabled = excluded.enabled")
      .bind(auth.userId, kind, enabled ? 1 : 0)
      .run();
    return c.json({ ok: true });
  });
