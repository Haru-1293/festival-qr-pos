import { assertMenuImage, dropMenuImageIfUnused, menuImageKeySchema, menuImageUrl } from "../lib/menuImages";
import { vaultSecret } from "../lib/vault";
import { zv as zValidator } from "../lib/validate";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, AuthContext } from "../env";
import { auditStmt } from "../lib/audit";
import type { ReceptionQrIssued, ShopNameHistoryItem, ShopOptions } from "@shared/api";
import { renameStmts } from "../lib/shopname";
import { hashPassword } from "../lib/crypto";
import { badRequest, conflict, notFound } from "../lib/errors";
import { BULK_ACTION_MAX, bulkUserAction } from "../lib/userActions";
import { setExtraRole } from "../lib/userRoles";
import { allShopsOf, canGrantRole } from "../lib/userPermission";
import { ROLES } from "@shared/roles";
import { setCustomerMode, readLoginQr, buildLoginQrIssue, collectLoginQrs, qrIssuable, type LoginQrRole, createStaffUser, getUserBasic, isUniqueViolation, listUsers } from "../lib/users";
import { nicknameSchema, passwordSchema, staffLoginIdSchema } from "../lib/validation";
import { BULK_EXECUTE_MAX, BULK_VALIDATE_MAX, TEMPLATE_MAX_CHARS, bulkRowSchema, createBulkUser, loadShops, resolveTemplate, saveTemplate, validateBulk } from "../lib/bulkUsers";
import { assertShopAccess, requireAuth, requireRole } from "../middleware/auth";

const shopParam = zValidator("param", z.object({ shopId: z.string().length(26) }));
const staffParam = zValidator("param", z.object({ shopId: z.string().length(26), userId: z.string().length(26) }));

/**
 * 店舗単位のAPI。店舗責任者は自店舗だけ、全体管理者は全店舗を操作できる。
 * 店員のアカウント登録は店舗責任者が行う(店員自身は不可)。
 */
/** 店舗責任者(全体管理者)が、この店舗のスタッフのログインQRを扱えるか: お客様・全体管理者以外で、自分より下位・同じ店舗の人 */
function shopQrTarget(auth: AuthContext, t: Parameters<typeof canGrantRole>[1], shopId: string): boolean {
  return qrIssuable(t.role) && allShopsOf(t).includes(shopId) && canGrantRole(auth, t, "CLERK");
}

export const shopRoutes = new Hono<AppEnv>()
  .use("*", requireRole("SHOP_MANAGER", "ADMIN"))

  // 注文ステータス・呼び出しボードのオプション(店舗ごと)
  .get("/:shopId/options", shopParam, async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const r = await c.env.DB.prepare("SELECT use_order_tracking, use_call_board, call_mode, use_push FROM shops WHERE id = ?").bind(shopId).first<{ use_order_tracking: number; use_call_board: number; call_mode: "AUTO" | "TAG"; use_push: number }>();
    if (!r) throw notFound("店舗が見つかりません");
    return c.json({ options: { orderTracking: r.use_order_tracking === 1, callBoard: r.use_call_board === 1, callMode: r.call_mode, push: r.use_push === 1 } satisfies ShopOptions });
  })
  .put("/:shopId/options", shopParam, zValidator("json", z.object({ orderTracking: z.boolean(), callBoard: z.boolean(), callMode: z.enum(["AUTO", "TAG"]).default("AUTO"), push: z.boolean().default(true) })), async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const b = c.req.valid("json");
    if (b.callBoard && !b.orderTracking) throw badRequest("呼び出しボードを使うには、注文ステータスもオンにしてください");
    const res = await c.env.DB.batch([
      c.env.DB.prepare("UPDATE shops SET use_order_tracking = ?, use_call_board = ?, call_mode = ?, use_push = ? WHERE id = ?").bind(b.orderTracking ? 1 : 0, b.callBoard ? 1 : 0, b.callMode, b.push ? 1 : 0, shopId),
      auditStmt(c.env.DB, { actor: auth, action: "shop.options", targetType: "shop", targetId: shopId, after: b }),
    ]);
    if ((res[0].meta.changes ?? 0) === 0) throw notFound("店舗が見つかりません");
    return c.json({ ok: true });
  })
  // 店舗の紹介文(お客様のメニュー画面に出る)
  .get("/:shopId/description", shopParam, async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const r = await c.env.DB.prepare("SELECT code, description, location, image_key FROM shops WHERE id = ?").bind(shopId).first<{ code: string; description: string | null; location: string | null; image_key: string | null }>();
    if (!r) throw notFound("店舗が見つかりません");
    return c.json({ code: r.code, description: r.description ?? "", location: r.location ?? "", imageUrl: menuImageUrl(r.image_key) });
  })
  .put("/:shopId/description", shopParam, zValidator("json", z.object({ description: z.string().trim().max(500, "紹介文は500文字以内にしてください"), location: z.string().trim().max(60, "場所は60文字以内にしてください").optional(), imageKey: menuImageKeySchema.nullable().optional() })), async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const { description, location, imageKey } = c.req.valid("json");
    await assertMenuImage(c.env, imageKey);
    const before = await c.env.DB.prepare("SELECT image_key FROM shops WHERE id = ?").bind(shopId).first<{ image_key: string | null }>();
    const res = await c.env.DB.batch([
      c.env.DB.prepare("UPDATE shops SET description = ?, location = CASE WHEN ? = 1 THEN ? ELSE location END, image_key = CASE WHEN ? = 1 THEN ? ELSE image_key END WHERE id = ?").bind(description || null, location === undefined ? 0 : 1, location || null, imageKey === undefined ? 0 : 1, imageKey ?? null, shopId),
      auditStmt(c.env.DB, { actor: auth, action: "shop.description", targetType: "shop", targetId: shopId, after: { length: description.length, location: location ?? "(変更なし)", image: imageKey === undefined ? "(変更なし)" : imageKey } }),
    ]);
    if ((res[0].meta.changes ?? 0) === 0) throw notFound("店舗が見つかりません");
    if (imageKey !== undefined && before?.image_key && before.image_key !== imageKey) c.executionCtx.waitUntil(dropMenuImageIfUnused(c.env, before.image_key));
    return c.json({ ok: true });
  })
  // 店舗名と変更履歴。店舗責任者(自店舗)と全体管理者が見られる
  .get("/:shopId/name", shopParam, async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const shop = await c.env.DB.prepare("SELECT display_name FROM shops WHERE id = ?").bind(shopId).first<{ display_name: string }>();
    if (!shop) throw notFound("店舗が見つかりません");
    const { results } = await c.env.DB
      .prepare(
        `SELECT h.display_name, h.valid_from, u.nickname FROM shop_name_history h LEFT JOIN users u ON u.id = h.changed_by
          WHERE h.shop_id = ? ORDER BY h.valid_from DESC, h.id DESC LIMIT 50`,
      )
      .bind(shopId)
      .all<{ display_name: string; valid_from: number; nickname: string | null }>();
    return c.json({
      displayName: shop.display_name,
      history: results.map((r) => ({ displayName: r.display_name, validFrom: r.valid_from, changedBy: r.nickname }) satisfies ShopNameHistoryItem),
    });
  })
  // 店舗名の変更。店舗責任者(自店舗)と全体管理者。過去の注文・ログは同じ店舗のまま、その時点の名前で見られる
  .post("/:shopId/rename", shopParam, zValidator("json", z.object({ displayName: z.string().trim().min(1, "店舗名を入力してください").max(50, "店舗名は50文字までです") })), async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const { displayName } = c.req.valid("json");
    const db = c.env.DB;
    const cur = await db.prepare("SELECT display_name FROM shops WHERE id = ?").bind(shopId).first<{ display_name: string }>();
    if (!cur) throw notFound("店舗が見つかりません");
    if (cur.display_name === displayName) return c.json({ ok: true, displayName, changed: false });
    const dup = await db.prepare("SELECT 1 FROM shops WHERE display_name = ? AND id <> ? LIMIT 1").bind(displayName, shopId).first();
    if (dup) throw conflict("同じ名前の店舗がすでにあります。別の名前にしてください", "SHOP_NAME_TAKEN");
    const res = await db.batch(renameStmts(db, auth, shopId, cur.display_name, displayName, Date.now()));
    if ((res[0].meta.changes ?? 0) === 0) throw conflict("店舗名がほかの操作で変わりました。画面を開き直してください", "STATE_CHANGED");
    return c.json({ ok: true, displayName, changed: true });
  })
  .get("/:shopId/staff", shopParam, async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    return c.json({ staff: await listUsers(c.env.DB, { shopId, roles: ["CLERK", "SHOP_MANAGER"] }) });
  })
  .post(
    "/:shopId/staff",
    shopParam,
    zValidator("json", z.object({ loginId: staffLoginIdSchema, password: passwordSchema, nickname: nicknameSchema, role: z.enum(["CLERK", "SHOP_MANAGER"]).default("CLERK"), alsoCustomer: z.boolean().default(false) })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const shop = await c.env.DB.prepare("SELECT status FROM shops WHERE id = ?").bind(shopId).first<{ status: string }>();
      if (!shop) throw notFound("店舗が見つかりません");
      const b = c.req.valid("json");
      const id = await createStaffUser(c.env.DB, auth, {
        role: b.role,
        shopId,
        loginId: b.loginId,
        passwordHash: await hashPassword(b.password),
        nickname: b.nickname,
        alsoCustomer: b.alsoCustomer,
      });
      return c.json({ id }, 201);
    },
  )
  // ---------- 自店舗のスタッフのCSV一括登録(店舗は自店舗に固定。CSVの店舗列は使わない) ----------
  .post(
    "/:shopId/staff/bulk/validate",
    shopParam,
    zValidator("json", z.object({ kind: z.enum(["CLERK", "SHOP_MANAGER"]).default("CLERK"), rows: z.array(bulkRowSchema).min(1, "行がありません").max(BULK_VALIDATE_MAX, `一度に登録できるのは${BULK_VALIDATE_MAX}行までです`) })),
    async (c) => {
      const { shopId } = c.req.valid("param");
      assertShopAccess(requireAuth(c), shopId);
      const { kind, rows } = c.req.valid("json");
      c.header("Cache-Control", "no-store");
      return c.json({ results: await validateBulk(c.env.DB, kind, rows, { forcedShopId: shopId }) });
    },
  )
  .post(
    "/:shopId/staff/bulk",
    shopParam,
    zValidator("json", z.object({ kind: z.enum(["CLERK", "SHOP_MANAGER"]).default("CLERK"), alsoCustomer: z.boolean().default(false), rows: z.array(bulkRowSchema).min(1).max(BULK_EXECUTE_MAX, `一度に登録できるのは${BULK_EXECUTE_MAX}行までです`) })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const { kind, rows, alsoCustomer } = c.req.valid("json");
      const shops = await loadShops(c.env.DB);
      const results = [];
      for (const r of rows) results.push(await createBulkUser(c.env.DB, auth, kind, shops, { forcedShopId: shopId, alsoCustomer }, r));
      c.header("Cache-Control", "no-store");
      return c.json({ results });
    },
  )
  // この店舗のCSVテンプレート(店舗の設定 → 全体共通 → 標準の順に使う)
  .get("/:shopId/staff/bulk-template", shopParam, zValidator("query", z.object({ kind: z.enum(["CLERK", "SHOP_MANAGER"]).default("CLERK") })), async (c) => {
    const { shopId } = c.req.valid("param");
    assertShopAccess(requireAuth(c), shopId);
    return c.json({ template: await resolveTemplate(c.env.DB, c.req.valid("query").kind, shopId) });
  })
  .put(
    "/:shopId/staff/bulk-template",
    shopParam,
    zValidator("json", z.object({ kind: z.enum(["CLERK", "SHOP_MANAGER"]).default("CLERK"), body: z.string().min(1, "テンプレートが空です").max(TEMPLATE_MAX_CHARS, `テンプレートは${TEMPLATE_MAX_CHARS}文字までです`) })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const { kind, body } = c.req.valid("json");
      await saveTemplate(c.env.DB, auth, kind, shopId, body);
      return c.json({ ok: true });
    },
  )
  .delete("/:shopId/staff/bulk-template", shopParam, zValidator("query", z.object({ kind: z.enum(["CLERK", "SHOP_MANAGER"]).default("CLERK") })), async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    await saveTemplate(c.env.DB, auth, c.req.valid("query").kind, shopId, null);
    return c.json({ ok: true });
  })
  // 自店舗の店員のログインQRをまとめて印刷するためのデータ(QRがない人には新しく発行する)
  .post("/:shopId/staff/login-qrs", shopParam, zValidator("json", z.object({ ids: z.array(z.string().length(26)).min(1).max(100) })), async (c) => {
    const auth = requireAuth(c);
    const { shopId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const r = await collectLoginQrs(c.env.DB, auth, vaultSecret(c.env), c.req.valid("json").ids, (u) => shopQrTarget(auth, u, shopId));
    c.header("Cache-Control", "no-store");
    return c.json(r);
  })
  // 店員のパスワード再設定(忘れた場合に店舗責任者が行う)。対象は自店舗の店員だけ
  .post(
    "/:shopId/staff/:userId/reset-password",
    staffParam,
    zValidator("json", z.object({ password: passwordSchema })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId, userId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const target = await getUserBasic(c.env.DB, userId);
      if (!target || (target.role !== "CLERK" && target.role !== "SHOP_MANAGER") || target.shop_id !== shopId) throw notFound("スタッフが見つかりません");
      // 共同の店舗責任者の操作は、他の責任者に対してだけ(自分のパスワード・IDは各自の設定から変える)
      if (target.role === "SHOP_MANAGER" && target.id === auth.userId) throw badRequest("自分自身のアカウントはここでは変更できません");
      const hash = await hashPassword(c.req.valid("json").password);
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hash, userId),
        c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
        auditStmt(c.env.DB, { actor: auth, action: "user.reset_password", targetType: "user", targetId: userId }),
      ]);
      return c.json({ ok: true });
    },
  )
  // 店員をお客様としても使う設定にする/やめる(あとから変更できる)。対象は自店舗のスタッフだけ
  .patch("/:shopId/staff/:userId/customer-mode", staffParam, zValidator("json", z.object({ enabled: z.boolean() })), async (c) => {
    const auth = requireAuth(c);
    const { shopId, userId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const target = await getUserBasic(c.env.DB, userId);
    if (!target || !allShopsOf(target).includes(shopId)) throw notFound("スタッフが見つかりません");
    await setCustomerMode(c.env.DB, auth, userId, c.req.valid("json").enabled);
    return c.json({ ok: true });
  })
  // 役割の追加・外し。自分より下のスタッフに、そのスタッフと同じレベルの役割まで(全体管理者はどの役割も)
  .post(
    "/:shopId/staff/:userId/roles",
    staffParam,
    zValidator("json", z.object({ role: z.enum(ROLES), enabled: z.boolean(), shopIds: z.array(z.string().length(26)).max(200).optional() })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId, userId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const target = await getUserBasic(c.env.DB, userId);
      if (!target || !allShopsOf(target).includes(shopId)) throw notFound("スタッフが見つかりません");
      const b = c.req.valid("json");
      return c.json({ ok: true, changed: await setExtraRole(c.env.DB, auth, userId, b.role, b.enabled, { shopIds: b.shopIds ?? [shopId] }) });
    },
  )
  // 選んだスタッフへの一括操作(お客様兼用のオン/オフ・削除)。店舗責任者が扱えるのは自店舗の店員だけ(責任者は全体管理者が扱う)
  .post(
    "/:shopId/staff/bulk-action",
    zValidator("param", z.object({ shopId: z.string().length(26) })),
    zValidator("json", z.object({ ids: z.array(z.string().length(26)).min(1).max(BULK_ACTION_MAX, `一度に操作できるのは${BULK_ACTION_MAX}人までです`), action: z.enum(["customerOn", "customerOff", "delete", "roleAdd", "roleRemove"]), role: z.enum(ROLES).optional(), shopIds: z.array(z.string().length(26)).max(200).optional() })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const b = c.req.valid("json");
      return c.json(await bulkUserAction(c.env.DB, auth, b.ids, b.action, { shopId, role: b.role, shopIds: b.shopIds ?? [shopId] }));
    },
  )
  // 店員の利用停止/再開(退店・シフト外し)。対象は自店舗の店員だけ
  .patch(
    "/:shopId/staff/:userId/status",
    staffParam,
    zValidator("json", z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]) })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId, userId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const { status } = c.req.valid("json");
      if (userId === auth.userId) throw badRequest("自分自身のアカウントは停止できません");
      const target = await getUserBasic(c.env.DB, userId);
      if (!target || (target.role !== "CLERK" && target.role !== "SHOP_MANAGER") || target.shop_id !== shopId) throw notFound("スタッフが見つかりません");
      // 共同の店舗責任者の操作は、他の責任者に対してだけ(自分のパスワード・IDは各自の設定から変える)
      if (target.role === "SHOP_MANAGER" && target.id === auth.userId) throw badRequest("自分自身のアカウントはここでは変更できません");
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE users SET status = ? WHERE id = ?").bind(status, userId),
        ...(status === "SUSPENDED" ? [c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId)] : []),
        auditStmt(c.env.DB, {
          actor: auth,
          action: status === "SUSPENDED" ? "user.suspend" : "user.resume",
          targetType: "user",
          targetId: userId,
          before: { status: target.status },
          after: { status },
        }),
      ]);
      return c.json({ ok: true });
    },
  )
  // 店員のログインIDの変更(IDは店舗責任者が設定する)。ログイン中の端末はログアウトされる
  .patch(
    "/:shopId/staff/:userId/login-id",
    staffParam,
    zValidator("json", z.object({ loginId: staffLoginIdSchema })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId, userId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const { loginId } = c.req.valid("json");
      const target = await getUserBasic(c.env.DB, userId);
      if (!target || (target.role !== "CLERK" && target.role !== "SHOP_MANAGER") || target.shop_id !== shopId) throw notFound("スタッフが見つかりません");
      // 共同の店舗責任者の操作は、他の責任者に対してだけ(自分のパスワード・IDは各自の設定から変える)
      if (target.role === "SHOP_MANAGER" && target.id === auth.userId) throw badRequest("自分自身のアカウントはここでは変更できません");
      try {
        await c.env.DB.batch([
          c.env.DB.prepare("UPDATE users SET login_id = ? WHERE id = ?").bind(loginId, userId),
          c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
          auditStmt(c.env.DB, {
            actor: auth,
            action: "user.change_login_id",
            targetType: "user",
            targetId: userId,
            before: { loginId: target.login_id },
            after: { loginId },
          }),
        ]);
      } catch (e) {
        if (isUniqueViolation(e, "users.login_id")) throw conflict("このログインIDはすでに使われています", "LOGIN_ID_TAKEN");
        throw e;
      }
      return c.json({ ok: true });
    },
  )
  // 店員のログインQRの発行・再発行。古いQRは即時失効し、ログイン中の端末もログアウトされる
  .post(
    "/:shopId/staff/:userId/qr",
    staffParam,
    zValidator("json", z.object({ reason: z.string().trim().max(200).optional() })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId, userId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const target = await getUserBasic(c.env.DB, userId);
      if (!target || !shopQrTarget(auth, target, shopId)) throw notFound("対象のスタッフが見つかりません");
      if (target.status !== "ACTIVE") throw badRequest("停止中の店員にはQRを発行できません");
      const qr = await buildLoginQrIssue(c.env.DB, auth, userId, target.role as LoginQrRole, c.req.valid("json").reason ?? "再発行", vaultSecret(c.env));
      await c.env.DB.batch(qr.stmts);
      return c.json({ userId, token: qr.token } satisfies ReceptionQrIssued);
    },
  )
  // 店員の有効なログインQRを何度でも表示する。閲覧は監査ログに残る
  .get("/:shopId/staff/:userId/qr", staffParam, async (c) => {
    const auth = requireAuth(c);
    const { shopId, userId } = c.req.valid("param");
    assertShopAccess(auth, shopId);
    const target = await getUserBasic(c.env.DB, userId);
    if (!target || !shopQrTarget(auth, target, shopId)) throw notFound("対象のスタッフが見つかりません");
    const qr = await readLoginQr(c.env.DB, vaultSecret(c.env), userId);
    if (!qr) throw notFound("このQRは再表示できません(保存される前に発行されたQRです)。「QR再発行」で作り直してください", "QR_NOT_STORED");
    await c.env.DB.batch([auditStmt(c.env.DB, { actor: auth, action: "login_qr.view", targetType: "user", targetId: userId })]);
    c.header("Cache-Control", "no-store");
    return c.json({ userId, token: qr.token, issuedAt: qr.issuedAt });
  })
  // 店員のログインQRの即時失効(再発行はしない)
  .post(
    "/:shopId/staff/:userId/qr/revoke",
    staffParam,
    zValidator("json", z.object({ reason: z.string().trim().min(1, "理由を入力してください").max(200) })),
    async (c) => {
      const auth = requireAuth(c);
      const { shopId, userId } = c.req.valid("param");
      assertShopAccess(auth, shopId);
      const { reason } = c.req.valid("json");
      const target = await getUserBasic(c.env.DB, userId);
      if (!target || !shopQrTarget(auth, target, shopId)) throw notFound("対象のスタッフが見つかりません");
      await c.env.DB.batch([
        c.env.DB.prepare(
          "UPDATE reception_login_qrs SET revoked_at = ?, revoked_by = ?, revoke_reason = ? WHERE user_id = ? AND revoked_at IS NULL",
        ).bind(Date.now(), auth.userId, reason, userId),
        c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
        auditStmt(c.env.DB, { actor: auth, action: "clerk_qr.revoke", targetType: "user", targetId: userId, reason }),
      ]);
      return c.json({ ok: true });
    },
  );
