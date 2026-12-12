import { Hono } from "hono";
import { z } from "zod";
import { NEWS_BODY_MAX, NOTIFY_BODY_MAX, NOTIFY_TITLE_MAX } from "@shared/notifications";
import type { AppEnv } from "../env";
import { auditStmt } from "../lib/audit";
import { badRequest, notFound, tooManyRequests } from "../lib/errors";
import { broadcast, notifyUser } from "../lib/notify";
import { zv as zValidator } from "../lib/validate";
import { assertShopAccess, requireAuth, requireRole } from "../middleware/auth";

const idSchema = z.string().regex(/^[A-Za-z0-9]{26}$/);
const title = z.string().trim().min(1, "タイトルを入力してください").max(NOTIFY_TITLE_MAX, `タイトルは${NOTIFY_TITLE_MAX}文字以内です`);
const body = z.string().trim().min(1, "本文を入力してください").max(NOTIFY_BODY_MAX, `本文は${NOTIFY_BODY_MAX}文字以内です`);
const newsBody = z.string().trim().min(1, "本文を入力してください").max(NEWS_BODY_MAX, `本文は${NEWS_BODY_MAX}文字以内です`);
const HOUR = 3_600_000;

/**
 * 店舗・運営がお客様へ送る通知(双方向ではない。お客様からの返信はない)。
 * - お知らせ(全員向け): 店舗責任者(自店舗)と全体管理者
 * - メッセージ(1人宛て): 店員・店舗責任者(注文からお客様を特定)と全体管理者(お客様を選ぶ)
 */
export const noticeRoutes = new Hono<AppEnv>()
  // 店舗のお知らせ(全員向け)
  .get("/shops/:shopId/news", requireRole("SHOP_MANAGER", "ADMIN"), zValidator("param", z.object({ shopId: idSchema })), async (c) => {
    const { shopId } = c.req.valid("param");
    assertShopAccess(requireAuth(c), shopId);
    const { results } = await c.env.DB.prepare("SELECT id, kind, title, body, created_at, push_sent, push_target FROM announcements WHERE shop_id = ? ORDER BY created_at DESC LIMIT 30").bind(shopId).all();
    return c.json({ items: results });
  })
  .post("/shops/:shopId/news", requireRole("SHOP_MANAGER", "ADMIN"), zValidator("param", z.object({ shopId: idSchema })), zValidator("json", z.object({ title, body: newsBody, push: z.boolean().default(true) })), async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const b = c.req.valid("json");
    const shop = await c.env.DB.prepare("SELECT display_name FROM shops WHERE id = ? AND status = 'ACTIVE'").bind(shopId).first<{ display_name: string }>();
    if (!shop) throw notFound("店舗が見つかりません");
    const recent = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM announcements WHERE shop_id = ? AND kind = 'SHOP_NEWS' AND created_at > ?").bind(shopId, Date.now() - HOUR).first<{ n: number }>())?.n ?? 0;
    if (recent >= 5) throw tooManyRequests("お知らせは1時間に5件までです。しばらくしてから送ってください");
    const r = await broadcast(c.env, { kind: "SHOP_NEWS", shopId, createdBy: auth.userId, title: `${shop.display_name}: ${b.title}`, body: b.body, push: b.push, origin: new URL(c.req.url).origin });
    await c.env.DB.batch([auditStmt(c.env.DB, { actor: auth, action: "notice.shop_news", targetType: "shop", targetId: shopId, after: { id: r.id, title: b.title, push: b.push, pushed: r.pushed } })]);
    return c.json({ id: r.id, pushed: r.pushed, target: r.target }, 201);
  })
  // 店舗のメッセージ(1人宛て)。注文のお客様に送る
  .post("/shops/:shopId/message", requireRole("CLERK", "SHOP_MANAGER", "ADMIN"), zValidator("param", z.object({ shopId: idSchema })), zValidator("json", z.object({ orderId: idSchema, body })), async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const b = c.req.valid("json");
    const row = await c.env.DB
      .prepare("SELECT w.owner_user_id AS user_id, s.display_name FROM orders o JOIN wallets w ON w.id = o.wallet_id JOIN shops s ON s.id = o.shop_id WHERE o.id = ? AND o.shop_id = ?")
      .bind(b.orderId, shopId)
      .first<{ user_id: string | null; display_name: string }>();
    if (!row) throw notFound("注文が見つかりません");
    if (!row.user_id) throw badRequest("この注文はアプリのアカウントがない(カードでの)お支払いのため、メッセージを送れません", "NO_RECIPIENT");
    const recent = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND shop_id = ? AND kind = 'SHOP_MESSAGE' AND created_at > ?").bind(row.user_id, shopId, Date.now() - HOUR).first<{ n: number }>())?.n ?? 0;
    if (recent >= 10) throw tooManyRequests("同じお客様へは1時間に10件までです");
    const r = await notifyUser(c.env, { userId: row.user_id, kind: "SHOP_MESSAGE", shopId, senderId: auth.userId, title: `${row.display_name}からのメッセージ`, body: b.body, origin: new URL(c.req.url).origin });
    await c.env.DB.batch([auditStmt(c.env.DB, { actor: auth, action: "notice.shop_message", targetType: "order", targetId: b.orderId, after: { id: r.id, pushed: r.pushed } })]);
    return c.json({ id: r.id, pushed: r.pushed }, 201);
  })
  // 運営のお知らせ(全員向け)
  .get("/admin/news", requireRole("ADMIN"), async (c) => {
    const { results } = await c.env.DB.prepare("SELECT id, kind, title, body, created_at, push_sent, push_target FROM announcements WHERE kind = 'ADMIN_NEWS' ORDER BY created_at DESC LIMIT 30").all();
    return c.json({ items: results });
  })
  .post("/admin/news", requireRole("ADMIN"), zValidator("json", z.object({ title, body: newsBody, push: z.boolean().default(true) })), async (c) => {
    const auth = requireAuth(c);
    const b = c.req.valid("json");
    const r = await broadcast(c.env, { kind: "ADMIN_NEWS", shopId: null, createdBy: auth.userId, title: b.title, body: b.body, push: b.push, origin: new URL(c.req.url).origin });
    await c.env.DB.batch([auditStmt(c.env.DB, { actor: auth, action: "notice.admin_news", targetType: "settings", targetId: r.id, after: { title: b.title, push: b.push, pushed: r.pushed } })]);
    return c.json({ id: r.id, pushed: r.pushed, target: r.target }, 201);
  })
  // 運営のメッセージ(1人宛て)
  .post("/admin/message", requireRole("ADMIN"), zValidator("json", z.object({ userId: idSchema, body })), async (c) => {
    const auth = requireAuth(c);
    const b = c.req.valid("json");
    const u = await c.env.DB.prepare("SELECT id FROM users WHERE id = ? AND role = 'CUSTOMER' AND status <> 'DELETED'").bind(b.userId).first();
    if (!u) throw notFound("お客様が見つかりません");
    const r = await notifyUser(c.env, { userId: b.userId, kind: "ADMIN_MESSAGE", shopId: null, senderId: auth.userId, title: "運営からのメッセージ", body: b.body, origin: new URL(c.req.url).origin });
    await c.env.DB.batch([auditStmt(c.env.DB, { actor: auth, action: "notice.admin_message", targetType: "user", targetId: b.userId, after: { id: r.id, pushed: r.pushed } })]);
    return c.json({ id: r.id, pushed: r.pushed }, 201);
  });

