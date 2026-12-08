import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { auditStmt } from "../lib/audit";
import { badRequest } from "../lib/errors";
import { newId } from "../lib/ids";
import { getVapid, isAllowedEndpoint } from "../lib/webpush";
import { zv as zValidator } from "../lib/validate";
import { requireAuth, requireRole } from "../middleware/auth";

/** お客様の端末のプッシュ通知(呼び出しのお知らせ)の登録。購読は端末(ブラウザ)ごと */
export const pushRoutes = new Hono<AppEnv>()
  .use("*", requireRole("CUSTOMER"))
  // 端末が購読するときに使うサーバーの公開鍵(VAPID)
  .get("/key", async (c) => {
    const v = await getVapid(c.env);
    c.header("Cache-Control", "no-store");
    return c.json({ publicKey: v.publicKey });
  })
  // 端末を登録する(同じ端末を別のアカウントで登録し直すと、そちらに付け替わる)
  .post(
    "/subscribe",
    zValidator("json", z.object({ endpoint: z.string().url().max(2048), keys: z.object({ p256dh: z.string().min(40).max(200), auth: z.string().min(8).max(100) }) })),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      if (!isAllowedEndpoint(c.env, b.endpoint)) throw badRequest("この端末の通知先は登録できません");
      const db = c.env.DB;
      const n = (await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ? AND endpoint <> ?").bind(auth.userId, b.endpoint).first<{ n: number }>())?.n ?? 0;
      if (n >= 10) throw badRequest("登録できる端末は10台までです。使わない端末は通知をオフにしてください");
      await db.batch([
        db
          .prepare(
            `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`,
          )
          .bind(newId(), auth.userId, b.endpoint, b.keys.p256dh, b.keys.auth, Date.now()),
        auditStmt(db, { actor: auth, action: "push.subscribe", targetType: "user", targetId: auth.userId }),
      ]);
      return c.json({ ok: true });
    },
  )
  // この端末の通知をやめる。自分の登録だけ消せる
  .post("/unsubscribe", zValidator("json", z.object({ endpoint: z.string().max(2048) })), async (c) => {
    const auth = requireAuth(c);
    await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(c.req.valid("json").endpoint, auth.userId).run();
    return c.json({ ok: true });
  })
  // この端末がサーバーに登録済みか(端末の endpoint で照会)
  .post("/status", zValidator("json", z.object({ endpoint: z.string().max(2048) })), async (c) => {
    const auth = requireAuth(c);
    const r = await c.env.DB.prepare("SELECT 1 AS x FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(c.req.valid("json").endpoint, auth.userId).first();
    return c.json({ subscribed: r !== null });
  });
