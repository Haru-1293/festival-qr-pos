import { Hono } from "hono";
import { z } from "zod";
import { zv as zValidator } from "../lib/validate";
import type { ActiveOrderDto, HistoryItem, WalletQrResponse } from "@shared/api";
import type { AppEnv } from "../env";
import { randomToken, sha256Hex } from "../lib/crypto";
import { conflict, forbidden, notFound } from "../lib/errors";
import { CART_QR_PREFIX, CART_QR_TTL_MINUTES, WALLET_QR_PREFIX } from "../lib/qr";
import { getCartOrderEnabled, getOperations } from "../lib/settings";
import { quoteCart } from "../lib/order";
import { cartSchema } from "./pos";
import { orderNo } from "../lib/order";
import { requireAuth, requireRole } from "../middleware/auth";
import { shopNameAtSql } from "../lib/shopname";

const HISTORY_KINDS: Record<string, string[] | undefined> = {
  all: undefined,
  charge: ["CHARGE", "CHARGE_CORRECTION", "ADJUSTMENT"],
  payment: ["PAYMENT"],
  refund: ["REFUND", "PAYOUT"],
};
const historyQuery = z.object({
  kind: z.enum(["all", "charge", "payment", "refund"]).default("all"),
  from: z.coerce.number().int().min(0).optional(),
  to: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().regex(/^\d{1,16}:[A-Za-z0-9]{26}$/).optional(),
});

/** 顧客のウォレット。支払い・受付で使うスマホQRを発行する */
export const walletRoutes = new Hono<AppEnv>()
  .use("*", requireRole("CUSTOMER"))
  // 受け取り待ちの注文(呼び出し番号)。受け渡し済み・取り消した注文は出さない。自分のウォレットの注文だけ
  .get("/active-orders", async (c) => {
    const auth = requireAuth(c);
    const { results } = await c.env.DB
      .prepare(
        `SELECT o.id, o.paid_at, COALESCE(t.call_label, CAST(t.call_no AS TEXT)) AS call_no, t.status, s.display_name,
                (SELECT group_concat(name_snapshot || '×' || quantity, ' / ') FROM order_lines l WHERE l.order_id = o.id) AS items
           FROM wallets w JOIN orders o ON o.wallet_id = w.id JOIN order_tracking t ON t.order_id = o.id JOIN shops s ON s.id = o.shop_id
          WHERE w.owner_user_id = ? AND o.paid_at >= ? AND t.status IN ('PREPARING','READY') AND (o.refunded_total < o.total_paid OR o.total_paid = 0)
          ORDER BY o.paid_at DESC LIMIT 20`,
      )
      .bind(auth.userId, Date.now() - 24 * 3600_000)
      .all<{ id: string; paid_at: number; call_no: string; status: "PREPARING" | "READY"; display_name: string; items: string | null }>();
    c.header("Cache-Control", "no-store");
    return c.json({
      orders: results.map((r) => ({ orderId: r.id, orderNo: orderNo(r.id), shopName: r.display_name, callNo: r.call_no, status: r.status, paidAt: r.paid_at, items: r.items }) satisfies ActiveOrderDto),
    });
  })
  // 新しいQRを作ると、以前のQR(未使用分)は直ちに無効になる。有効期間は設定値(既定5分)
  .post("/qr", async (c) => {
    const auth = requireAuth(c);
    const db = c.env.DB;
    const wallet = await db
      .prepare("SELECT id, status, expires_at FROM wallets WHERE owner_user_id = ?")
      .bind(auth.userId)
      .first<{ id: string; status: string; expires_at: number | null }>();
    if (!wallet) throw notFound("ウォレットが見つかりません");
    if (wallet.status !== "ACTIVE") throw forbidden("ご利用が停止されています。受付にお問い合わせください", "WALLET_INACTIVE");

    if (wallet.expires_at !== null && wallet.expires_at <= Date.now()) {
      throw forbidden("ウォレットの有効期限が切れています。残高のお取り扱いは受付にお問い合わせください", "WALLET_EXPIRED");
    }

    const { qrTtlSeconds } = await getOperations(db);
    const token = `${WALLET_QR_PREFIX}${randomToken(24)}`;
    const hash = await sha256Hex(token);
    const now = Date.now();
    const expiresAt = now + qrTtlSeconds * 1000;
    await db.batch([
      db
        .prepare("UPDATE pay_qr_tokens SET invalidated_at = ? WHERE wallet_id = ? AND invalidated_at IS NULL AND consumed_at IS NULL")
        .bind(now, wallet.id),
      db
        .prepare(
          `INSERT INTO pay_qr_tokens (token_hash, wallet_id, purpose, created_at, expires_at)
           VALUES (?, ?, 'PAY', ?, ?)`,
        )
        .bind(hash, wallet.id, now, expiresAt),
    ]);
    return c.json({ token, expiresAt, ttlSeconds: qrTtlSeconds } satisfies WalletQrResponse);
  })
  // カート入りQR。お客様がマイページで作ったカートを、店員がレジに読み込むためのQR(注文の確定でも決済でもない)。
  // 店舗ごとに、新しく作ると前の(未使用の)QRは使えなくなる。有効時間は30分
  .post("/cart-qr", zValidator("json", z.object({ shopId: z.string().length(26), items: cartSchema })), async (c) => {
    const auth = requireAuth(c);
    const db = c.env.DB;
    const { shopId, items } = c.req.valid("json");
    if (!(await getCartOrderEnabled(db))) throw forbidden("カート入りQRは現在ご利用いただけません", "CART_DISABLED");
    const shop = await db.prepare("SELECT status FROM shops WHERE id = ?").bind(shopId).first<{ status: string }>();
    if (!shop || shop.status !== "ACTIVE") throw notFound("店舗が見つかりません");
    // いま買えないもの(売り切れなど)が入っていないか確かめる(確定ではなく、目安として)
    const quote = await quoteCart(db, shopId, items, Date.now());
    if (quote.problems.length > 0) throw conflict(quote.problems[0].message, "CART_UNAVAILABLE", { problems: quote.problems.map((p) => p.message) });
    const token = `${CART_QR_PREFIX}${randomToken(24)}`;
    const hash = await sha256Hex(token);
    const now = Date.now();
    const expiresAt = now + CART_QR_TTL_MINUTES * 60_000;
    await db.batch([
      db.prepare("UPDATE cart_slips SET invalidated_at = ? WHERE user_id = ? AND shop_id = ? AND consumed_at IS NULL AND invalidated_at IS NULL").bind(now, auth.userId, shopId),
      db.prepare("INSERT INTO cart_slips (token_hash, shop_id, user_id, items_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)").bind(hash, shopId, auth.userId, JSON.stringify(items), now, expiresAt),
    ]);
    c.header("Cache-Control", "no-store");
    return c.json({ token, expiresAt, ttlSeconds: CART_QR_TTL_MINUTES * 60, total: quote.total });
  })
  // 自分の利用履歴(チャージ・支払い・返金・払戻し)。新しい順。種類・期間で絞り込み、1回に最大50件(続きは cursor)
  .get("/history", zValidator("query", historyQuery), async (c) => {
    const auth = requireAuth(c);
    const q = c.req.valid("query");
    const where = ["w.owner_user_id = ?"];
    const args: (string | number)[] = [auth.userId];
    const kinds = HISTORY_KINDS[q.kind];
    if (kinds) {
      where.push(`l.kind IN (${kinds.map(() => "?").join(",")})`);
      args.push(...kinds);
    }
    if (q.from !== undefined) {
      where.push("l.created_at >= ?");
      args.push(q.from);
    }
    if (q.to !== undefined) {
      where.push("l.created_at < ?");
      args.push(q.to);
    }
    if (q.cursor) {
      const [t, id] = q.cursor.split(":");
      where.push("(l.created_at < ? OR (l.created_at = ? AND l.id < ?))");
      args.push(Number(t), Number(t), id);
    }
    const { results } = await c.env.DB
      .prepare(
        `SELECT l.id, l.kind, l.amount, l.balance_after, l.created_at, l.ref_type, l.ref_id,
                COALESCE(${shopNameAtSql("so.id", "l.created_at", "so.display_name")}, ${shopNameAtSql("sr.id", "l.created_at", "sr.display_name")}) AS shop_name,
                COALESCE(o.id, ro.id) AS order_id
           FROM wallet_ledger l JOIN wallets w ON w.id = l.wallet_id
           LEFT JOIN orders o ON l.ref_type = 'ORDER' AND o.id = l.ref_id
           LEFT JOIN shops so ON so.id = o.shop_id
           LEFT JOIN refunds r ON l.ref_type = 'REFUND' AND r.id = l.ref_id
           LEFT JOIN orders ro ON ro.id = r.order_id
           LEFT JOIN shops sr ON sr.id = ro.shop_id
          WHERE ${where.join(" AND ")}
          ORDER BY l.created_at DESC, l.id DESC LIMIT ?`,
      )
      .bind(...args, q.limit + 1)
      .all<{ id: string; kind: HistoryItem["kind"]; amount: number; balance_after: number; created_at: number; shop_name: string | null; order_id: string | null }>();
    const more = results.length > q.limit;
    const page = more ? results.slice(0, q.limit) : results;
    c.header("Cache-Control", "no-store");
    const items: HistoryItem[] = page.map((r) => ({
      id: r.id,
      kind: r.kind,
      amount: r.amount,
      balanceAfter: r.balance_after,
      createdAt: r.created_at,
      shopName: r.shop_name,
      orderNo: r.order_id ? orderNo(r.order_id) : null,
    }));
    const last = page[page.length - 1];
    return c.json({ items, next: more && last ? `${last.created_at}:${last.id}` : null });
  });
