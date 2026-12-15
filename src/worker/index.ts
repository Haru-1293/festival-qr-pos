import { passwordResetRoutes } from "./routes/passwordReset";
import { adminMailRoutes } from "./routes/adminMail";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import type { AppEnv, Bindings } from "./env";
import { handleQueue, safetyNet } from "./lib/jobs";
import type { JobMsg } from "./lib/queue";
import { ApiError } from "./lib/errors";
import { configurePbkdf2 } from "./lib/crypto";
import { originCheck, sessionLoader } from "./middleware/auth";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { cashRoutes } from "./routes/cash";
import { balanceRoutes } from "./routes/balance";
import { cardRoutes } from "./routes/cards";
import { catalogRoutes } from "./routes/catalog";
import { setRoutes } from "./routes/sets";
import { posRoutes } from "./routes/pos";
import { discountRoutes, shopCouponRoutes } from "./routes/discounts";
import { reportRoutes } from "./routes/reports";
import { orderRoutes } from "./routes/orders";
import { pushRoutes } from "./routes/push";
import { notificationRoutes } from "./routes/notifications";
import { noticeRoutes } from "./routes/notices";
import { publicRoutes } from "./routes/public";
import { emergencyStop } from "./lib/emergency";
import { refundRoutes } from "./routes/refunds";
import { receptionRoutes } from "./routes/reception";
import { settingsRoutes } from "./routes/settings";
import { printTemplateRoutes } from "./routes/printTemplates";
import { systemRoutes } from "./routes/system";
import { setupRoutes } from "./routes/setup";
import { shopRoutes } from "./routes/shops";
import { walletRoutes } from "./routes/wallet";

// 入力検証のエラーメッセージを日本語にする(画面にそのまま表示されるため)
z.config(z.locales.ja());

const api = new Hono<AppEnv>()
  .use("*", secureHeaders())
  .use("*", async (c, next) => {
    configurePbkdf2(c.env.PBKDF2_ITERATIONS);
    await next();
  })
  // 残高・取引・個人情報を含むので、APIの応答はブラウザや中間装置に保存させない
  .use("*", async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  })
  .use("*", originCheck)
  .use("*", sessionLoader)
  .use("*", emergencyStop)
  .route("/auth/password-reset", passwordResetRoutes)
  .route("/auth", authRoutes)
  .route("/setup", setupRoutes)
  .route("/settings", settingsRoutes)
  .route("/print-templates", printTemplateRoutes)
  .route("/admin/system", systemRoutes)
  .route("/admin/mail", adminMailRoutes)
  .route("/admin", adminRoutes)
  .route("/shops", shopRoutes)
  .route("/wallet", walletRoutes)
  .route("/reception", receptionRoutes)
  .route("/cash", cashRoutes)
  .route("/cards", cardRoutes)
  .route("/balance", balanceRoutes)
  .route("/catalog", catalogRoutes)
  .route("/catalog", setRoutes)
  .route("/pos", posRoutes)
  .route("/refunds", refundRoutes)
  .route("/discounts", discountRoutes)
  .route("/shop-coupons", shopCouponRoutes)
  .route("/reports", reportRoutes)
  .route("/orders", orderRoutes)
  .route("/push", pushRoutes)
  .route("/notifications", notificationRoutes)
  .route("/notices", noticeRoutes)
  .route("/public", publicRoutes)
  .get("/health", (c) => c.json({ ok: true, time: Date.now() }));

const app = new Hono<AppEnv>().route("/api", api);

app.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "見つかりません" } }, 404));

app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json({ error: { code: err.code, message: err.message, ...(err.details === undefined ? {} : { details: err.details }) } }, err.status);
  }
  if (err instanceof HTTPException) {
    return c.json({ error: { code: "HTTP_ERROR", message: err.message || "リクエストが正しくありません" } }, err.status);
  }
  // 内部情報(SQL・スタック)は返さない。ログにだけ残す
  console.error("unhandled", err);
  return c.json({ error: { code: "INTERNAL", message: "サーバーでエラーが発生しました" } }, 500);
});

export type AppType = typeof app;
export default {
  fetch: app.fetch,
  // 裏方の仕事は Cloudflare Queues で動かす(やることがあるときだけ起きる)。
  async queue(batch: MessageBatch<JobMsg>, env: Bindings) {
    await handleQueue(batch, env);
  },
  // 1時間ごとの保険: キューの合図が失われた(上限・障害・初回デプロイ前の予約)ときに、同じ処理を呼んで続きを出し直す
  async scheduled(_event: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(safetyNet(env));
  },
};
