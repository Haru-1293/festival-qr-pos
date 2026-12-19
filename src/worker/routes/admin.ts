import { getProfileConfig, listChoicesAdmin, resolveProfileInput } from "../lib/profile";
import { SITE_KEY_RE, getTurnstileAdmin, getTurnstileSecret, sealTurnstileSecret } from "../lib/turnstile";
import { CHOICES_MAX, CHOICE_LABEL_MAX } from "@shared/profile";
import { getGaSecret, sealGaSecret, sendGa } from "../lib/ga";
import { vaultSecret } from "../lib/vault";
import { zv as zValidator } from "../lib/validate";
import { Hono } from "hono";
import { z } from "zod";
import { CURRENCY_CODE_RE, GA4_ID_RE, GTM_ID_RE } from "@shared/analytics";
import type { ShopGroupDto, ExpiryPolicy, ReceptionQrIssued, ShopDto } from "@shared/api";
import { DEFAULT_CURRENCY } from "@shared/currency";
import { ROLES, SHOP_STATUSES } from "@shared/roles";
import type { AppEnv } from "../env";
import { auditStmt } from "../lib/audit";
import { EMERGENCY_KEY, getEmergency } from "../lib/emergency";
import { hashPassword } from "../lib/crypto";
import { badRequest, conflict, notFound } from "../lib/errors";
import { getExpiryPolicy, validatePolicy } from "../lib/expiry";
import { newId } from "../lib/ids";
import { listPlaces } from "../lib/places";
import { historyStmt } from "../lib/shopname";
import { DEFAULT_IMAGE_CACHE_SECONDS, MAX_IMAGE_CACHE_SECONDS, MAX_LOGIN_LIMIT_ATTEMPTS, MAX_LOGIN_LIMIT_WINDOW, MAX_RESET_TTL_MINUTES, SETTING_KEYS, getShopImageSize, getCartOrderEnabled, getTheme, getResetTtlMinutes, getLoginLimit, getAnalytics, getCurrency, getImageCacheSeconds, getOperations, resetImageCacheMemo, DEFAULT_ALLERGEN_IMAGE_CACHE_SECONDS, getAllergenImageCacheSeconds, resetAllergenImageCacheMemo, setSettingStmt } from "../lib/settings";
import { BULK_ACTION_MAX, bulkUserAction } from "../lib/userActions";
import { setExtraRole } from "../lib/userRoles";
import { setCustomerMode, collectLoginQrs, readLoginQr, buildReceptionQrIssue, buildLoginQrIssue, qrIssuable, type LoginQrRole, createStaffUser, getUserBasic, isUniqueViolation, listUsers } from "../lib/users";
import { nicknameSchema, passwordSchema, staffLoginIdSchema } from "../lib/validation";
import { BULK_CHARGE_EXECUTE_MAX, BULK_CHARGE_VALIDATE_MAX, bulkChargeRowSchema, executeBulkCharge, validateBulkCharge } from "../lib/bulkCharge";
import { BULK_EXECUTE_MAX, BULK_KINDS, BULK_VALIDATE_MAX, TEMPLATE_MAX_CHARS, bulkRowSchema, createBulkUser, loadShops, resolveTemplate, saveTemplate, validateBulk } from "../lib/bulkUsers";
import { requireAuth, requireRole } from "../middleware/auth";

const idSchema = z.string().length(26);

/** 店舗コード(お客様向けURL /shop/店舗コード)。小文字の英数字とハイフン、2〜20文字 */
const shopCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,19}$/, "店舗コードは英数字(小文字)とハイフンで2〜20文字にしてください");
function newShopCode(): string {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}
const groupNameSchema = z.string().trim().min(1, "グループの名前を入力してください").max(30, "30文字以内にしてください");
async function listGroups(db: D1Database): Promise<ShopGroupDto[]> {
  const { results } = await db
    .prepare("SELECT g.id, g.name, g.sort_order, (SELECT COUNT(*) FROM shops s WHERE s.group_id = g.id) AS n FROM shop_groups g ORDER BY g.sort_order, g.name")
    .all<{ id: string; name: string; sort_order: number; n: number }>();
  return results.map((r) => ({ id: r.id, name: r.name, sortOrder: r.sort_order, shopCount: r.n }));
}
const placeNameSchema = z.string().trim().min(1, "場所の名前を入力してください").max(30, "30文字以内にしてください");
const BULK_MODE_CHUNK = 50;
const idParam = zValidator("param", z.object({ id: idSchema }));

interface ShopRow {
  code: string;
  group_id: string | null;
  id: string;
  name: string;
  display_name: string;
  status: ShopDto["status"];
  sort_order: number;
}
const toShopDto = (r: ShopRow): ShopDto => ({
  id: r.id,
  code: r.code,
  groupId: r.group_id,
  name: r.name,
  displayName: r.display_name,
  status: r.status,
  sortOrder: r.sort_order,
});

const currencySchema = z.object({
  name: z.string().trim().min(1).max(20),
  shortName: z.string().trim().min(1).max(8),
  symbolPosition: z.enum(["before", "after"]),
  // 内部の金額は整数。小数表示に必要な最小単位の扱いが未実装のため、現時点では false のみ受け付ける
  allowDecimals: z.literal(false, { message: "小数の使用にはまだ対応していません" }),
  yenPerUnit: z.number().positive().max(1_000_000),
  description: z.string().trim().max(200),
});

/** 全体管理者専用。すべてサーバー側で ADMIN を確認する(画面側の非表示に頼らない) */
export const adminRoutes = new Hono<AppEnv>()
  .use("*", requireRole("ADMIN"))

  // ---------- 店舗 ----------
  .get("/shops", async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT s.id, s.code, s.group_id, s.name, s.display_name, s.status, s.sort_order FROM shops s LEFT JOIN shop_groups g ON g.id = s.group_id ORDER BY g.id IS NULL, g.sort_order, g.name, s.sort_order, s.created_at",
    ).all<ShopRow>();
    return c.json({ shops: results.map(toShopDto) });
  })
  .post(
    "/shops",
    zValidator(
      "json",
      z.object({
        name: z.string().trim().min(1).max(50),
        displayName: z.string().trim().min(1).max(50),
        sortOrder: z.number().int().min(0).max(10_000).default(0),
        /** 店舗コード(呼び出しボード /board/コード、お客様向けURL /shop/コード のID)。省略すると自動で決まる */
        code: shopCodeSchema.optional(),
      }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const { code: wanted, ...b } = c.req.valid("json");
      const id = newId();
      const code = wanted ?? newShopCode();
      if (wanted && (await c.env.DB.prepare("SELECT 1 AS x FROM shops WHERE code = ? OR id = ?").bind(wanted, wanted).first())) throw conflict("この店舗コードはすでに使われています");
      await c.env.DB.batch([
        c.env.DB.prepare(
          "INSERT INTO shops (id, code, name, display_name, status, sort_order, created_at) VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)",
        ).bind(id, code, b.name, b.displayName, b.sortOrder, Date.now()),
        c.env.DB.prepare("INSERT INTO shop_name_history (id, shop_id, display_name, valid_from, changed_by) VALUES (?, ?, ?, 0, NULL)").bind(newId(), id, b.displayName),
        auditStmt(c.env.DB, { actor: auth, action: "shop.create", targetType: "shop", targetId: id, after: { ...b, code } }),
      ]);
      return c.json({ shop: { id, code, groupId: null, name: b.name, displayName: b.displayName, status: "ACTIVE", sortOrder: b.sortOrder } satisfies ShopDto }, 201);
    },
  )
  .patch(
    "/shops/:id",
    idParam,
    zValidator(
      "json",
      z.object({
        name: z.string().trim().min(1).max(50).optional(),
        displayName: z.string().trim().min(1).max(50).optional(),
        status: z.enum(SHOP_STATUSES).optional(),
        sortOrder: z.number().int().min(0).max(10_000).optional(),
        code: shopCodeSchema.optional(),
        groupId: z.string().length(26).nullable().optional(),
      }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const { id } = c.req.valid("param");
      const b = c.req.valid("json");
      const before = await c.env.DB.prepare("SELECT id, code, group_id, name, display_name, status, sort_order FROM shops WHERE id = ?")
        .bind(id)
        .first<ShopRow>();
      if (!before) throw notFound("店舗が見つかりません");
      if (b.groupId) {
        const g = await c.env.DB.prepare("SELECT 1 AS x FROM shop_groups WHERE id = ?").bind(b.groupId).first();
        if (!g) throw notFound("グループが見つかりません");
      }
      const next = {
        code: b.code ?? before.code,
        group_id: b.groupId === undefined ? before.group_id : b.groupId,
        name: b.name ?? before.name,
        display_name: b.displayName ?? before.display_name,
        status: b.status ?? before.status,
        sort_order: b.sortOrder ?? before.sort_order,
      };
      try {
        await c.env.DB.batch([
          c.env.DB.prepare("UPDATE shops SET code = ?, group_id = ?, name = ?, display_name = ?, status = ?, sort_order = ? WHERE id = ?").bind(
            next.code,
            next.group_id,
            next.name,
            next.display_name,
            next.status,
            next.sort_order,
            id,
          ),
          ...(next.display_name !== before.display_name ? [historyStmt(c.env.DB, auth, id, next.display_name, Date.now())] : []),
          auditStmt(c.env.DB, {
            actor: auth,
            action: "shop.update",
            targetType: "shop",
            targetId: id,
            before: { code: before.code, groupId: before.group_id, name: before.name, displayName: before.display_name, status: before.status, sortOrder: before.sort_order },
            after: next,
          }),
        ]);
      } catch (e) {
        if (e instanceof Error && e.message.includes("UNIQUE constraint failed")) throw conflict("その店舗コードはすでに使われています", "SHOP_CODE_TAKEN");
        throw e;
      }
      return c.json({ shop: toShopDto({ id, ...next }) });
    },
  )

  // ---------- 店舗のグループ(学年ごと、など。グループなしの店舗もよい) ----------
  .get("/shop-groups", async (c) => c.json({ groups: await listGroups(c.env.DB) }))
  .post("/shop-groups", zValidator("json", z.object({ name: groupNameSchema, sortOrder: z.number().int().min(0).max(10_000).default(0) })), async (c) => {
    const auth = requireAuth(c);
    const b = c.req.valid("json");
    const id = newId();
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("INSERT INTO shop_groups (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)").bind(id, b.name, b.sortOrder, Date.now()),
        auditStmt(c.env.DB, { actor: auth, action: "shop_group.create", targetType: "shop_group", targetId: id, after: b }),
      ]);
    } catch (e) {
      if (e instanceof Error && e.message.includes("UNIQUE constraint failed")) throw conflict("同じ名前のグループがあります", "GROUP_NAME_TAKEN");
      throw e;
    }
    return c.json({ id }, 201);
  })
  .patch("/shop-groups/:id", idParam, zValidator("json", z.object({ name: groupNameSchema.optional(), sortOrder: z.number().int().min(0).max(10_000).optional() })), async (c) => {
    const auth = requireAuth(c);
    const { id } = c.req.valid("param");
    const b = c.req.valid("json");
    const cur = (await listGroups(c.env.DB)).find((g) => g.id === id);
    if (!cur) throw notFound("グループが見つかりません");
    const next = { name: b.name ?? cur.name, sortOrder: b.sortOrder ?? cur.sortOrder };
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE shop_groups SET name = ?, sort_order = ? WHERE id = ?").bind(next.name, next.sortOrder, id),
        auditStmt(c.env.DB, { actor: auth, action: "shop_group.update", targetType: "shop_group", targetId: id, before: { name: cur.name, sortOrder: cur.sortOrder }, after: next }),
      ]);
    } catch (e) {
      if (e instanceof Error && e.message.includes("UNIQUE constraint failed")) throw conflict("同じ名前のグループがあります", "GROUP_NAME_TAKEN");
      throw e;
    }
    return c.json({ ok: true });
  })
  // グループを消すと、所属していた店舗は「グループなし」になる(店舗は消えない)
  .delete("/shop-groups/:id", idParam, async (c) => {
    const auth = requireAuth(c);
    const { id } = c.req.valid("param");
    const cur = (await listGroups(c.env.DB)).find((g) => g.id === id);
    if (!cur) throw notFound("グループが見つかりません");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE shops SET group_id = NULL WHERE group_id = ?").bind(id),
      c.env.DB.prepare("DELETE FROM shop_groups WHERE id = ?").bind(id),
      auditStmt(c.env.DB, { actor: auth, action: "shop_group.delete", targetType: "shop_group", targetId: id, before: { name: cur.name, shopCount: cur.shopCount } }),
    ]);
    return c.json({ ok: true });
  })

  // ---------- ユーザー ----------
  .get(
    "/users",
    zValidator(
      "query",
      z.object({
        role: z.enum(ROLES).optional(),
        shopId: idSchema.optional(),
        q: z.string().trim().max(60).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        cursor: z.string().regex(/^\d{1,16}:[A-Za-z0-9]{26}$/).optional(),
      }),
    ),
    async (c) => {
      const { role, shopId, q, limit, cursor } = c.req.valid("query");
      const rows = await listUsers(c.env.DB, { role, shopId, q: q || undefined, cursor, limit: limit + 1 });
      const more = rows.length > limit;
      const users = more ? rows.slice(0, limit) : rows;
      const last = users[users.length - 1];
      return c.json({ users, next: more && last ? `${last.createdAt}:${last.id}` : null });
    },
  )
  // 全体管理者の追加
  .post(
    "/users/admin",
    zValidator("json", z.object({ loginId: staffLoginIdSchema, password: passwordSchema, nickname: nicknameSchema })),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      const id = await createStaffUser(c.env.DB, auth, {
        role: "ADMIN",
        shopId: null,
        loginId: b.loginId,
        passwordHash: await hashPassword(b.password),
        nickname: b.nickname,
      });
      return c.json({ id }, 201);
    },
  )
  // 店舗に登録されている店舗責任者の一覧(既存の店舗に責任者を追加する画面で使う)
  .get("/shops/:id/managers", idParam, async (c) => {
    const { id } = c.req.valid("param");
    const shop = await c.env.DB.prepare("SELECT id FROM shops WHERE id = ?").bind(id).first();
    if (!shop) throw notFound("店舗が見つかりません");
    const { results } = await c.env.DB
      .prepare("SELECT id, nickname, login_id, status FROM users WHERE role = 'SHOP_MANAGER' AND shop_id = ? AND status <> 'DELETED' ORDER BY created_at")
      .bind(id)
      .all<{ id: string; nickname: string; login_id: string | null; status: string }>();
    return c.json({ managers: results.map((m) => ({ id: m.id, nickname: m.nickname, loginId: m.login_id, status: m.status })) });
  })
  // 店舗責任者の登録(全体管理者が行う)
  .post(
    "/users/shop-manager",
    zValidator(
      "json",
      z.object({ shopId: idSchema, loginId: staffLoginIdSchema, password: passwordSchema, nickname: nicknameSchema, alsoCustomer: z.boolean().default(false) }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      const shop = await c.env.DB.prepare("SELECT id FROM shops WHERE id = ?").bind(b.shopId).first();
      if (!shop) throw notFound("店舗が見つかりません");
      const id = await createStaffUser(c.env.DB, auth, {
        role: "SHOP_MANAGER",
        shopId: b.shopId,
        loginId: b.loginId,
        passwordHash: await hashPassword(b.password),
        nickname: b.nickname,
        alsoCustomer: b.alsoCustomer,
      });
      return c.json({ id }, 201);
    },
  )
  // ---------- CSVでの一括登録(アカウント種別は画面で選ぶ。店員・店舗責任者の店舗は、画面で選ぶかCSVの4列目で指定する) ----------
  // 事前チェック: 登録はせず、行ごとの問題(形式・ファイル内の重複・登録済み・店舗)を返す
  .post(
    "/users/bulk/validate",
    zValidator("json", z.object({ kind: z.enum(BULK_KINDS), shopId: idSchema.optional(), rows: z.array(bulkRowSchema).min(1, "行がありません").max(BULK_VALIDATE_MAX, `一度に登録できるのは${BULK_VALIDATE_MAX}行までです`) })),
    async (c) => {
      const { kind, shopId, rows } = c.req.valid("json");
      c.header("Cache-Control", "no-store");
      return c.json({ results: await validateBulk(c.env.DB, kind, rows, { defaultShopId: shopId }) });
    },
  )
  // 登録: 行ごとに独立して登録する(失敗した行があっても、ほかの行は登録される)。画面から少しずつ呼ぶ
  .post(
    "/users/bulk",
    zValidator("json", z.object({ kind: z.enum(BULK_KINDS), shopId: idSchema.optional(), profileChoiceId: z.string().max(40).nullish(), profileLocked: z.boolean().default(false), alsoCustomer: z.boolean().default(false), rows: z.array(bulkRowSchema).min(1).max(BULK_EXECUTE_MAX, `一度に登録できるのは${BULK_EXECUTE_MAX}行までです`) })),
    async (c) => {
      const auth = requireAuth(c);
      const { kind, shopId, rows, profileChoiceId, profileLocked, alsoCustomer } = c.req.valid("json");
      const shops = await loadShops(c.env.DB);
      // お客様の一括登録に付ける属性(機能がオフなら付けない。「一括登録だけ」の選択肢もここでは付けられる)
      const takesProfile = kind === "CUSTOMER" || (alsoCustomer && (kind === "CLERK" || kind === "SHOP_MANAGER"));
      const profile = takesProfile && profileChoiceId ? await resolveProfileInput(c.env.DB, { choiceId: profileChoiceId }, { viaBulk: true }) : { choiceId: null };
      const results = [];
      for (const r of rows) results.push(await createBulkUser(c.env.DB, auth, kind, shops, { defaultShopId: shopId, profileChoiceId: profile.choiceId, profileLocked: profileLocked && !!profile.choiceId, alsoCustomer }, r));
      c.header("Cache-Control", "no-store");
      return c.json({ results });
    },
  )
  // CSVのテンプレート(全体共通、または店舗ごと)。店舗ごとの設定がなければ全体共通、それもなければ標準
  .get("/bulk-templates", zValidator("query", z.object({ kind: z.enum(BULK_KINDS), shopId: idSchema.optional() })), async (c) => {
    const { kind, shopId } = c.req.valid("query");
    return c.json({ template: await resolveTemplate(c.env.DB, kind, shopId ?? null) });
  })
  .put(
    "/bulk-templates",
    zValidator("json", z.object({ kind: z.enum(BULK_KINDS), shopId: idSchema.nullable().default(null), body: z.string().min(1, "テンプレートが空です").max(TEMPLATE_MAX_CHARS, `テンプレートは${TEMPLATE_MAX_CHARS}文字までです`) })),
    async (c) => {
      const { kind, shopId, body } = c.req.valid("json");
      await saveTemplate(c.env.DB, requireAuth(c), kind, shopId, body);
      return c.json({ ok: true });
    },
  )
  // 設定を消して、ひとつ上の設定(店舗→全体共通→標準)に戻す
  .delete("/bulk-templates", zValidator("query", z.object({ kind: z.enum(BULK_KINDS), shopId: idSchema.optional() })), async (c) => {
    const { kind, shopId } = c.req.valid("query");
    await saveTemplate(c.env.DB, requireAuth(c), kind, shopId ?? null, null);
    return c.json({ ok: true });
  })
  // ログインQRのまとめて印刷用データ(全体管理者より下の担当者: 店舗責任者・店員・受付)。QRがない人には新しく発行する
  .post("/users/login-qrs", zValidator("json", z.object({ ids: z.array(idSchema).min(1).max(100) })), async (c) => {
    const auth = requireAuth(c);
    const r = await collectLoginQrs(c.env.DB, auth, vaultSecret(c.env), c.req.valid("json").ids, (u) => qrIssuable(u.role));
    c.header("Cache-Control", "no-store");
    return c.json(r);
  })
  // 受付担当者の登録。恒久ログインQRを発行する(生トークンはこのレスポンスだけ)
  .post("/users/reception", zValidator("json", z.object({ nickname: nicknameSchema, loginId: staffLoginIdSchema.optional(), password: passwordSchema.optional() }).refine((b) => !b.loginId === !b.password, "ログインIDとパスワードは両方入力してください")), async (c) => {
    const auth = requireAuth(c);
    const { nickname, loginId, password } = c.req.valid("json");
    const passwordHash = password ? await hashPassword(password) : null;
    const id = newId();
    const qr = await buildReceptionQrIssue(c.env.DB, auth, id, "新規発行", vaultSecret(c.env));
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO users (id, role, login_id, password_hash, nickname, status, created_at, created_by)
         VALUES (?, 'RECEPTION', ?, ?, ?, 'ACTIVE', ?, ?)`,
      ).bind(id, loginId ?? null, passwordHash, nickname, Date.now(), auth.userId),
      auditStmt(c.env.DB, { actor: auth, action: "user.create", targetType: "user", targetId: id, after: { role: "RECEPTION", nickname } }),
      ...qr.stmts,
    ]).catch((e) => {
      if (isUniqueViolation(e, "users.login_id")) throw conflict("このログインIDはすでに使われています", "LOGIN_ID_TAKEN");
      throw e;
    });
    return c.json({ userId: id, token: qr.token } satisfies ReceptionQrIssued, 201);
  })
  // 受付担当者のID・パスワードの設定/変更(QRとは別のログイン手段)。端末はログアウトされる
  .post(
    "/users/:id/reception-credentials",
    idParam,
    zValidator("json", z.object({ loginId: staffLoginIdSchema, password: passwordSchema })),
    async (c) => {
      const auth = requireAuth(c);
      const { id } = c.req.valid("param");
      const b = c.req.valid("json");
      const target = await getUserBasic(c.env.DB, id);
      if (!target || target.role !== "RECEPTION") throw notFound("受付担当者が見つかりません");
      const hash = await hashPassword(b.password);
      try {
        await c.env.DB.batch([
          c.env.DB.prepare("UPDATE users SET login_id = ?, password_hash = ? WHERE id = ?").bind(b.loginId, hash, id),
          c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
          auditStmt(c.env.DB, { actor: auth, action: "user.set_credentials", targetType: "user", targetId: id, after: { loginId: b.loginId } }),
        ]);
      } catch (e) {
        if (isUniqueViolation(e, "users.login_id")) throw conflict("このログインIDはすでに使われています", "LOGIN_ID_TAKEN");
        throw e;
      }
      return c.json({ ok: true });
    },
  )
  // 受付ログインQRの再発行(紛失時など)。古いQRは即時失効し、その担当者の端末はログアウトされる
  .post(
    "/users/:id/reception-qr",
    idParam,
    zValidator("json", z.object({ reason: z.string().trim().max(200).optional() })),
    async (c) => {
      const auth = requireAuth(c);
      const { id } = c.req.valid("param");
      const { reason } = c.req.valid("json");
      const target = await getUserBasic(c.env.DB, id);
      if (!target || !qrIssuable(target.role)) throw notFound("対象の担当者が見つかりません");
      if (target.status !== "ACTIVE") throw badRequest("停止中の担当者にはQRを発行できません");
      const qr = await buildLoginQrIssue(c.env.DB, auth, id, target.role as LoginQrRole, reason ?? "再発行", vaultSecret(c.env));
      await c.env.DB.batch(qr.stmts);
      return c.json({ userId: id, token: qr.token } satisfies ReceptionQrIssued);
    },
  )
  // 有効なログインQRを何度でも表示する(印刷のやり直し・保存ミスのため)。閲覧は監査ログに残る
  .get("/users/:id/login-qr", idParam, async (c) => {
    const auth = requireAuth(c);
    const { id } = c.req.valid("param");
    const target = await getUserBasic(c.env.DB, id);
    if (!target || !qrIssuable(target.role)) throw notFound("対象の担当者が見つかりません");
    const qr = await readLoginQr(c.env.DB, vaultSecret(c.env), id);
    if (!qr) throw notFound("このQRは再表示できません(保存される前に発行されたQRです)。「QR再発行」で作り直してください", "QR_NOT_STORED");
    await c.env.DB.batch([auditStmt(c.env.DB, { actor: auth, action: "login_qr.view", targetType: "user", targetId: id })]);
    c.header("Cache-Control", "no-store");
    return c.json({ userId: id, token: qr.token, issuedAt: qr.issuedAt });
  })
  // 受付ログインQRの即時失効(再発行はしない)
  .post(
    "/users/:id/reception-qr/revoke",
    idParam,
    zValidator("json", z.object({ reason: z.string().trim().min(1, "理由を入力してください").max(200) })),
    async (c) => {
      const auth = requireAuth(c);
      const { id } = c.req.valid("param");
      const { reason } = c.req.valid("json");
      const target = await getUserBasic(c.env.DB, id);
      if (!target || !qrIssuable(target.role)) throw notFound("対象の担当者が見つかりません");
      await c.env.DB.batch([
        c.env.DB.prepare(
          "UPDATE reception_login_qrs SET revoked_at = ?, revoked_by = ?, revoke_reason = ? WHERE user_id = ? AND revoked_at IS NULL",
        ).bind(Date.now(), auth.userId, reason, id),
        c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
        auditStmt(c.env.DB, { actor: auth, action: "reception_qr.revoke", targetType: "user", targetId: id, reason }),
      ]);
      return c.json({ ok: true });
    },
  )
  // パスワード再設定(顧客・店員・店舗責任者・全体管理者)。メール送信は行わず、管理者が直接設定する
  .post(
    "/users/:id/reset-password",
    idParam,
    zValidator("json", z.object({ password: passwordSchema })),
    async (c) => {
      const auth = requireAuth(c);
      const { id } = c.req.valid("param");
      const { password } = c.req.valid("json");
      const target = await getUserBasic(c.env.DB, id);
      if (!target) throw notFound("ユーザーが見つかりません");
      if (target.role === "RECEPTION" && !target.login_id) throw badRequest("この受付担当者にはログインIDがありません。先にID・パスワードを設定してください");
      const hash = await hashPassword(password);
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hash, id),
        c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
        auditStmt(c.env.DB, { actor: auth, action: "user.reset_password", targetType: "user", targetId: id }),
      ]);
      return c.json({ ok: true });
    },
  )
  // お客様としても使う設定(店員・店舗責任者)。オンにするとウォレットを作る。オフにしても、残高があるうちはウォレットは残る
  .patch("/users/:id/customer-mode", idParam, zValidator("json", z.object({ enabled: z.boolean() })), async (c) => {
    const auth = requireAuth(c);
    const { id } = c.req.valid("param");
    const { enabled } = c.req.valid("json");
    const db = c.env.DB;
    await setCustomerMode(db, auth, id, enabled);
    return c.json({ ok: true });
  })
  // 役割の追加・外し(1つのアカウントに複数の役割)。全体管理者はどの役割も付けられる(店員・店舗責任者は店舗を選ぶ)
  .post(
    "/users/:id/roles",
    idParam,
    zValidator("json", z.object({ role: z.enum(ROLES), enabled: z.boolean(), shopIds: z.array(idSchema).max(200).optional() })),
    async (c) => {
      const { id } = c.req.valid("param");
      const b = c.req.valid("json");
      const changed = await setExtraRole(c.env.DB, requireAuth(c), id, b.role, b.enabled, { shopIds: b.shopIds });
      return c.json({ ok: true, changed });
    },
  )
  // 一覧で選んだアカウントへの一括操作(お客様兼用のオン/オフ・削除)。権限のないものは飛ばして、理由を返す
  .post(
    "/users/bulk-action",
    zValidator("json", z.object({ ids: z.array(idSchema).min(1).max(BULK_ACTION_MAX, `一度に操作できるのは${BULK_ACTION_MAX}人までです`), action: z.enum(["customerOn", "customerOff", "delete", "roleAdd", "roleRemove"]), role: z.enum(ROLES).optional(), shopIds: z.array(idSchema).max(200).optional() })),
    async (c) => {
      const b = c.req.valid("json");
      return c.json(await bulkUserAction(c.env.DB, requireAuth(c), b.ids, b.action, { role: b.role, shopIds: b.shopIds }));
    },
  )
  // 既存の店員・店舗責任者を、まとめて「お客様としても使う」にする(属性・固定も同時に付けられる)。
  // 対象は「店舗」か「ログインIDの一覧」で絞る(まだ兼用でない人だけ)。1回の呼び出しで最大 BULK_MODE_CHUNK 人を処理し、残りの人数を返す(画面が残りがなくなるまで繰り返す)
  .post(
    "/users/customer-mode/bulk",
    zValidator(
      "json",
      z.object({
        shopId: idSchema.optional(),
        loginIds: z.array(z.string().trim().min(1).max(200)).max(80, "ログインIDの一覧は80件ずつにしてください").optional(),
        roles: z.array(z.enum(["CLERK", "SHOP_MANAGER", "RECEPTION"])).min(1).default(["CLERK"]),
        profileChoiceId: z.string().max(40).nullish(),
        profileLocked: z.boolean().default(false),
        dryRun: z.boolean().default(false),
      }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      const db = c.env.DB;
      if (!b.shopId && !(b.loginIds && b.loginIds.length)) throw badRequest("店舗かログインIDの一覧のどちらかで、対象を絞ってください");
      const where = [`u.role IN (${b.roles.map(() => "?").join(",")})`, "u.status <> 'DELETED'", "u.customer_mode = 0"];
      const args: unknown[] = [...b.roles];
      if (b.shopId) {
        where.push("u.shop_id = ?");
        args.push(b.shopId);
      }
      if (b.loginIds?.length) {
        where.push(`u.login_id IN (${b.loginIds.map(() => "?").join(",")})`);
        args.push(...b.loginIds);
      }
      let targets = (
        await db.prepare(`SELECT u.id, u.nickname FROM users u WHERE ${where.join(" AND ")} ORDER BY u.created_at, u.id LIMIT ${BULK_MODE_CHUNK + 1}`).bind(...args).all<{ id: string; nickname: string }>()
      ).results;
      const more = targets.length > BULK_MODE_CHUNK;
      targets = targets.slice(0, BULK_MODE_CHUNK);
      let choiceId: string | null = null;
      if (b.profileChoiceId) choiceId = (await resolveProfileInput(db, { choiceId: b.profileChoiceId }, { viaBulk: true })).choiceId;
      if (b.dryRun) {
        const n = (await db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE ${where.join(" AND ")}`).bind(...args).first<{ n: number }>())?.n ?? 0;
        return c.json({ changed: 0, remaining: n, sample: targets.slice(0, 8).map((t) => t.nickname), more });
      }
      let changed = 0;
      for (const t of targets) {
        try {
          if (await setCustomerMode(db, auth, t.id, true, choiceId ? { choiceId, locked: b.profileLocked } : undefined)) changed++;
        } catch {
          /* 1人の失敗で止めない */
        }
      }
      return c.json({ changed, remaining: more ? targets.length : 0, more });
    },
  )
  // 属性(生徒など)・学校名・固定を、全体管理者が設定する。固定すると、本人はマイページで変えられない
  .put(
    "/users/:id/profile",
    idParam,
    zValidator("json", z.object({ choiceId: z.string().max(40).nullable(), schoolName: z.string().max(200).nullish(), locked: z.boolean().default(false) })),
    async (c) => {
      const auth = requireAuth(c);
      const { id } = c.req.valid("param");
      const b = c.req.valid("json");
      const db = c.env.DB;
      const u = await db.prepare("SELECT role, customer_mode, profile_choice_id, school_name, profile_locked FROM users WHERE id = ? AND status <> 'DELETED'").bind(id).first<{ role: string; customer_mode: number; profile_choice_id: string | null; school_name: string | null; profile_locked: number }>();
      if (!u || (u.role !== "CUSTOMER" && u.customer_mode !== 1)) throw notFound("お客様が見つかりません");
      // 管理者はどの選択肢(「一括登録だけ」も)でも付けられる。学校名を聞く選択肢でも、学校名は空でよい
      const next = await resolveProfileInput(db, { choiceId: b.choiceId, schoolName: b.schoolName }, { viaBulk: true });
      if (b.locked && !next.choiceId) throw badRequest("固定するには、属性を選んでください");
      await db.batch([
        db.prepare("UPDATE users SET profile_choice_id = ?, school_name = ?, profile_set_at = ?, profile_locked = ? WHERE id = ?").bind(next.choiceId, next.schoolName, next.choiceId ? Date.now() : null, b.locked && next.choiceId ? 1 : 0, id),
        auditStmt(db, { actor: auth, action: "user.profile", targetType: "user", targetId: id, before: { choiceId: u.profile_choice_id, schoolName: u.school_name, locked: u.profile_locked === 1 }, after: { ...next, locked: b.locked && !!next.choiceId } }),
      ]);
      return c.json({ ok: true });
    },
  )
  // ---------- 一括チャージ(全体管理者。学校が事前に集めた分を、アカウントのウォレットに入れる) ----------
  // 対象の一覧(属性で絞る)。画面で金額を付けて、事前チェック → 実行 の順に進める
  .get("/wallets/bulk-charge/targets", zValidator("query", z.object({ attributeId: z.string().max(40).optional(), q: z.string().trim().max(60).optional() })), async (c) => {
    const { attributeId, q } = c.req.valid("query");
    const where = ["(u.role = 'CUSTOMER' OR u.customer_mode = 1)", "u.status = 'ACTIVE'", "u.login_id IS NOT NULL"];
    const args: unknown[] = [];
    if (attributeId === "__none__") where.push("u.profile_choice_id IS NULL");
    else if (attributeId) {
      where.push("u.profile_choice_id = ?");
      args.push(attributeId);
    }
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      where.push("(u.nickname LIKE ? ESCAPE '\\' OR u.login_id LIKE ? ESCAPE '\\')");
      args.push(like, like);
    }
    const { results } = await c.env.DB
      .prepare(`SELECT u.login_id, u.nickname, w.balance FROM users u LEFT JOIN wallets w ON w.owner_user_id = u.id WHERE ${where.join(" AND ")} ORDER BY u.created_at, u.id LIMIT ${BULK_CHARGE_VALIDATE_MAX + 1}`)
      .bind(...args)
      .all<{ login_id: string; nickname: string; balance: number | null }>();
    const more = results.length > BULK_CHARGE_VALIDATE_MAX;
    return c.json({ users: (more ? results.slice(0, BULK_CHARGE_VALIDATE_MAX) : results).map((r) => ({ loginId: r.login_id, nickname: r.nickname, balance: r.balance ?? 0 })), more });
  })
  .post("/wallets/bulk-charge/validate", zValidator("json", z.object({ rows: z.array(bulkChargeRowSchema).min(1, "行がありません").max(BULK_CHARGE_VALIDATE_MAX, `一度にチェックできるのは${BULK_CHARGE_VALIDATE_MAX}行までです`) })), async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ results: await validateBulkCharge(c.env.DB, c.req.valid("json").rows) });
  })
  .post(
    "/wallets/bulk-charge",
    zValidator("json", z.object({ batchId: z.string().regex(/^[0-9A-Za-z_-]{8,64}$/), label: z.string().trim().min(1, "名前(メモ)を入力してください").max(100), rows: z.array(bulkChargeRowSchema).min(1).max(BULK_CHARGE_EXECUTE_MAX, `一度に入れられるのは${BULK_CHARGE_EXECUTE_MAX}行までです`) })),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      c.header("Cache-Control", "no-store");
      return c.json({ results: await executeBulkCharge(c.env.DB, auth, b.batchId, b.label, b.rows) });
    },
  )
  // 過去の一括チャージ(まとまりごとの人数・合計)
  .get("/wallets/bulk-charge/batches", async (c) => {
    const { results } = await c.env.DB
      .prepare(
        `SELECT b.id, b.label, b.created_at, u.nickname AS by_nickname, COUNT(l.id) AS n, COALESCE(SUM(l.amount), 0) AS units
           FROM bulk_charge_batches b JOIN users u ON u.id = b.created_by LEFT JOIN wallet_ledger l ON l.ref_type = 'BULK_CHARGE' AND l.ref_id = b.id
          GROUP BY b.id ORDER BY b.created_at DESC LIMIT 50`,
      )
      .all<{ id: string; label: string; created_at: number; by_nickname: string; n: number; units: number }>();
    return c.json({ batches: results.map((r) => ({ id: r.id, label: r.label, createdAt: r.created_at, by: r.by_nickname, count: r.n, units: r.units })) });
  })
  // 利用停止/再開。停止時はそのユーザーのセッションを破棄する
  .patch(
    "/users/:id/status",
    idParam,
    zValidator("json", z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]) })),
    async (c) => {
      const auth = requireAuth(c);
      const { id } = c.req.valid("param");
      const { status } = c.req.valid("json");
      if (id === auth.userId) throw badRequest("自分自身のアカウントは停止できません");
      const target = await getUserBasic(c.env.DB, id);
      if (!target) throw notFound("ユーザーが見つかりません");
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE users SET status = ? WHERE id = ?").bind(status, id),
        ...(status === "SUSPENDED" ? [c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id)] : []),
        auditStmt(c.env.DB, {
          actor: auth,
          action: status === "SUSPENDED" ? "user.suspend" : "user.resume",
          targetType: "user",
          targetId: id,
          before: { status: target.status },
          after: { status },
        }),
      ]);
      return c.json({ ok: true });
    },
  )

  // ---------- 共通設定 ----------
  .get("/settings/currency", async (c) => c.json({ currency: await getCurrency(c.env.DB), defaults: DEFAULT_CURRENCY }))
  // 通貨表示の変更。内部の残高・過去の取引金額は一切変えない(名称・表示位置・説明だけ)
  .put("/settings/currency", zValidator("json", currencySchema), async (c) => {
    const auth = requireAuth(c);
    const next = c.req.valid("json");
    const before = await getCurrency(c.env.DB);
    await c.env.DB.batch([
      setSettingStmt(c.env.DB, SETTING_KEYS.currency, next, auth.userId),
      auditStmt(c.env.DB, { actor: auth, action: "settings.currency", targetType: "settings", targetId: SETTING_KEYS.currency, before, after: next }),
    ]);
    return c.json({ currency: next });
  })
  // 画像のキャッシュ時間(秒)。既定1時間、0で無効
  .get("/settings/image-cache", async (c) => c.json({ seconds: await getImageCacheSeconds(c.env.DB), defaultSeconds: DEFAULT_IMAGE_CACHE_SECONDS, maxSeconds: MAX_IMAGE_CACHE_SECONDS }))
  .put("/settings/image-cache", zValidator("json", z.object({ seconds: z.number().int().min(0, "0秒以上にしてください").max(MAX_IMAGE_CACHE_SECONDS, "1年(31536000秒)以内にしてください") })), async (c) => {
    const auth = requireAuth(c);
    const { seconds } = c.req.valid("json");
    const before = await getImageCacheSeconds(c.env.DB);
    await c.env.DB.batch([
      setSettingStmt(c.env.DB, SETTING_KEYS.imageCacheSeconds, seconds, auth.userId),
      auditStmt(c.env.DB, { actor: auth, action: "settings.image_cache", targetType: "settings", targetId: SETTING_KEYS.imageCacheSeconds, before: { seconds: before }, after: { seconds } }),
    ]);
    resetImageCacheMemo();
    return c.json({ seconds });
  })
  // アレルゲン画像のキャッシュ時間(秒)。既定48時間、0で毎回確認
  .get("/settings/allergen-image-cache", async (c) => c.json({ seconds: await getAllergenImageCacheSeconds(c.env.DB), defaultSeconds: DEFAULT_ALLERGEN_IMAGE_CACHE_SECONDS, maxSeconds: MAX_IMAGE_CACHE_SECONDS }))
  .put("/settings/allergen-image-cache", zValidator("json", z.object({ seconds: z.number().int().min(0, "0秒以上にしてください").max(MAX_IMAGE_CACHE_SECONDS, "1年(31536000秒)以内にしてください") })), async (c) => {
    const auth = requireAuth(c);
    const { seconds } = c.req.valid("json");
    const before = await getAllergenImageCacheSeconds(c.env.DB);
    await c.env.DB.batch([
      setSettingStmt(c.env.DB, SETTING_KEYS.allergenImageCacheSeconds, seconds, auth.userId),
      auditStmt(c.env.DB, { actor: auth, action: "settings.allergen_image_cache", targetType: "settings", targetId: SETTING_KEYS.allergenImageCacheSeconds, before: { seconds: before }, after: { seconds } }),
    ]);
    resetAllergenImageCacheMemo();
    return c.json({ seconds });
  })
  // アクセス解析(GA4 / GTM)のID。空欄で無効。APIシークレットは保存だけで、画面には返さない(設定済みかどうかだけ返す)
  .get("/settings/analytics", async (c) => c.json({ ...(await getAnalytics(c.env.DB)), hasApiSecret: (await getGaSecret(c.env)) !== null }))
  .put(
    "/settings/analytics",
    zValidator(
      "json",
      z.object({
        ga4Id: z.string().trim().toUpperCase().refine((v) => v === "" || GA4_ID_RE.test(v), "GA4の測定IDは G- で始まる形式です(例: G-ABC123DEF4)").nullable(),
        gtmId: z.string().trim().toUpperCase().refine((v) => v === "" || GTM_ID_RE.test(v), "タグ マネージャーのIDは GTM- で始まる形式です(例: GTM-ABC1234)").nullable(),
        currency: z.string().trim().toUpperCase().regex(CURRENCY_CODE_RE, "通貨コードは英大文字3文字です(例: JPY)").default("JPY"),
        // 省略 = 変更しない / 空 = 削除 / 値 = 保存
        apiSecret: z.string().trim().max(100).regex(/^[A-Za-z0-9_-]*$/, "APIシークレットの形式が正しくありません").optional(),
      }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      const next = { ga4Id: b.ga4Id || null, gtmId: b.gtmId || null, currency: b.currency };
      const before = await getAnalytics(c.env.DB);
      const stmts = [
        setSettingStmt(c.env.DB, SETTING_KEYS.analytics, next, auth.userId),
        auditStmt(c.env.DB, { actor: auth, action: "settings.analytics", targetType: "settings", targetId: SETTING_KEYS.analytics, before, after: { ...next, apiSecret: b.apiSecret === undefined ? "unchanged" : b.apiSecret === "" ? "cleared" : "set" } }),
      ];
      if (b.apiSecret !== undefined) stmts.push(setSettingStmt(c.env.DB, SETTING_KEYS.analyticsSecret, b.apiSecret === "" ? null : await sealGaSecret(c.env, b.apiSecret), auth.userId));
      await c.env.DB.batch(stmts);
      return c.json({ ...next, hasApiSecret: (await getGaSecret(c.env)) !== null });
    },
  )
  // GA4 への送信の確認(Google の検証用の送信先に、テストの購入を送って、指摘がないか見る。実際の集計には入らない)
  .post("/settings/analytics/test", async (c) => {
    const ids = await getAnalytics(c.env.DB);
    if (!ids.ga4Id) throw badRequest("GA4の測定IDを先に保存してください");
    if ((await getGaSecret(c.env)) === null) throw badRequest("APIシークレットを先に保存してください");
    const r = await sendGa(
      c.env,
      "1000000000.1000000000",
      null,
      [{ name: "purchase", params: { transaction_id: "TEST-0001", value: 300, currency: ids.currency, tax: 0, shipping: 0, items: [{ item_id: "test", item_name: "テスト", price: 300, quantity: 1 }] } }],
      { debug: true },
    );
    return c.json({ ok: r.ok && (r.messages?.length ?? 0) === 0, messages: r.messages ?? [] });
  })
  // ---------- お客様の属性(生徒・保護者・中学生・小学生未満など) ----------
  .get("/settings/profile", async (c) => c.json({ ...(await getProfileConfig(c.env.DB)), choices: await listChoicesAdmin(c.env.DB) }))
  .put("/settings/profile", zValidator("json", z.object({ enabled: z.boolean(), required: z.boolean() })), async (c) => {
    const auth = requireAuth(c);
    const next = c.req.valid("json");
    const before = await getProfileConfig(c.env.DB);
    await c.env.DB.batch([
      setSettingStmt(c.env.DB, SETTING_KEYS.profile, next, auth.userId),
      auditStmt(c.env.DB, { actor: auth, action: "settings.profile", targetType: "settings", targetId: SETTING_KEYS.profile, before, after: next }),
    ]);
    return c.json({ ...next, choices: await listChoicesAdmin(c.env.DB) });
  })
  .post(
    "/profile-choices",
    zValidator("json", z.object({ label: z.string().trim().min(1, "名前を入力してください").max(CHOICE_LABEL_MAX, `名前は${CHOICE_LABEL_MAX}文字以内です`), askSchool: z.boolean().default(false), bulkOnly: z.boolean().default(false) })),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      const db = c.env.DB;
      const n = (await db.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(sort_order), 0) AS m FROM profile_choices").first<{ n: number; m: number }>())!;
      if (n.n >= CHOICES_MAX) throw badRequest(`選択肢は${CHOICES_MAX}個までです`);
      const id = newId();
      await db.batch([
        db.prepare("INSERT INTO profile_choices (id, label, sort_order, ask_school, bulk_only, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, b.label, n.m + 1, b.askSchool ? 1 : 0, b.bulkOnly ? 1 : 0, Date.now()),
        auditStmt(db, { actor: auth, action: "profile_choice.create", targetType: "profile_choice", targetId: id, after: b }),
      ]);
      return c.json({ choices: await listChoicesAdmin(db) }, 201);
    },
  )
  // 並べ替え(上から順のID一覧。足りないものは末尾へ)
  .put("/profile-choices/order", zValidator("json", z.object({ ids: z.array(z.string().max(40)).max(CHOICES_MAX) })), async (c) => {
    const auth = requireAuth(c);
    const db = c.env.DB;
    const all = (await listChoicesAdmin(db)).map((x) => x.id);
    const order = [...c.req.valid("json").ids.filter((id) => all.includes(id)), ...all];
    const uniq = [...new Set(order)];
    await db.batch([
      ...uniq.map((id, i) => db.prepare("UPDATE profile_choices SET sort_order = ? WHERE id = ?").bind(i + 1, id)),
      auditStmt(db, { actor: auth, action: "profile_choice.reorder", targetType: "profile_choice", targetId: "-", after: { ids: uniq } }),
    ]);
    return c.json({ choices: await listChoicesAdmin(db) });
  })
  .patch(
    "/profile-choices/:id",
    zValidator("json", z.object({ label: z.string().trim().min(1).max(CHOICE_LABEL_MAX).optional(), askSchool: z.boolean().optional(), bulkOnly: z.boolean().optional() })),
    async (c) => {
      const auth = requireAuth(c);
      const id = c.req.param("id");
      const b = c.req.valid("json");
      const db = c.env.DB;
      const cur = await db.prepare("SELECT label, ask_school, bulk_only FROM profile_choices WHERE id = ?").bind(id).first<{ label: string; ask_school: number; bulk_only: number }>();
      if (!cur) throw notFound("選択肢が見つかりません");
      await db.batch([
        db.prepare("UPDATE profile_choices SET label = ?, ask_school = ?, bulk_only = ? WHERE id = ?").bind(b.label ?? cur.label, (b.askSchool ?? cur.ask_school === 1) ? 1 : 0, (b.bulkOnly ?? cur.bulk_only === 1) ? 1 : 0, id),
        auditStmt(db, { actor: auth, action: "profile_choice.update", targetType: "profile_choice", targetId: id, before: cur, after: b }),
      ]);
      return c.json({ choices: await listChoicesAdmin(db) });
    },
  )
  // 削除: この選択肢を選んでいたお客様は「未選択」に戻る(必須のときは、次にマイページを開いたときに入力を求める)
  .delete("/profile-choices/:id", async (c) => {
    const auth = requireAuth(c);
    const id = c.req.param("id");
    const db = c.env.DB;
    const cur = await db.prepare("SELECT label FROM profile_choices WHERE id = ?").bind(id).first<{ label: string }>();
    if (!cur) throw notFound("選択肢が見つかりません");
    await db.batch([
      db.prepare("UPDATE users SET profile_choice_id = NULL, school_name = NULL, profile_set_at = NULL WHERE profile_choice_id = ?").bind(id),
      db.prepare("DELETE FROM profile_choices WHERE id = ?").bind(id),
      auditStmt(db, { actor: auth, action: "profile_choice.delete", targetType: "profile_choice", targetId: id, before: cur }),
    ]);
    return c.json({ choices: await listChoicesAdmin(db) });
  })
  // ---------- Cloudflare Turnstile(botの排除) ----------
  .get("/settings/turnstile", async (c) => c.json(await getTurnstileAdmin(c.env)))
  .put(
    "/settings/turnstile",
    zValidator(
      "json",
      z.object({
        enabled: z.boolean(),
        siteKey: z.string().trim().refine((v) => v === "" || SITE_KEY_RE.test(v), "サイトキーの形式が正しくありません").nullable(),
        loginMode: z.enum(["always", "onFailure"]).optional(),
        // 省略 = 変更しない / 値 = 保存
        secretKey: z.string().trim().max(200).regex(/^[0-9A-Za-z_-]*$/, "シークレットキーの形式が正しくありません").optional(),
      }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      const siteKey = b.siteKey || null;
      const hadSecret = (await getTurnstileSecret(c.env)) !== null;
      const willHaveSecret = b.secretKey ? true : hadSecret;
      if (b.enabled && (!siteKey || !willHaveSecret)) throw badRequest("オンにするには、サイトキーとシークレットキーの両方が必要です");
      const stmts = [
        setSettingStmt(c.env.DB, SETTING_KEYS.turnstile, { enabled: b.enabled, siteKey, loginMode: b.loginMode ?? (await getTurnstileAdmin(c.env)).loginMode }, auth.userId),
        auditStmt(c.env.DB, { actor: auth, action: "settings.turnstile", targetType: "settings", targetId: SETTING_KEYS.turnstile, after: { enabled: b.enabled, siteKey, loginMode: b.loginMode, secretKey: b.secretKey ? "set" : "unchanged" } }),
      ];
      if (b.secretKey) stmts.push(setSettingStmt(c.env.DB, SETTING_KEYS.turnstileSecret, await sealTurnstileSecret(c.env, b.secretKey), auth.userId));
      await c.env.DB.batch(stmts);
      return c.json(await getTurnstileAdmin(c.env));
    },
  )
  // 顧客ログインの試行回数の制限(cookie ごと)。回数0で制限なし
  .get("/settings/login-limit", async (c) => c.json(await getLoginLimit(c.env.DB)))
  .put(
    "/settings/login-limit",
    zValidator(
      "json",
      z.object({
        maxAttempts: z.number().int().min(0).max(MAX_LOGIN_LIMIT_ATTEMPTS),
        windowSeconds: z.number().int().min(10).max(MAX_LOGIN_LIMIT_WINDOW),
      }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      const before = await getLoginLimit(c.env.DB);
      await c.env.DB.batch([setSettingStmt(c.env.DB, SETTING_KEYS.loginLimit, b, auth.userId), auditStmt(c.env.DB, { actor: auth, action: "settings.login_limit", targetType: "settings", targetId: SETTING_KEYS.loginLimit, before, after: b })]);
      return c.json(b);
    },
  )

  // パスワード再設定URLの有効時間(分)。既定60分
  .get("/settings/reset-ttl", async (c) => c.json({ minutes: await getResetTtlMinutes(c.env.DB) }))
  .put("/settings/reset-ttl", zValidator("json", z.object({ minutes: z.number().int().min(1).max(MAX_RESET_TTL_MINUTES) })), async (c) => {
    const auth = requireAuth(c);
    const { minutes } = c.req.valid("json");
    const before = await getResetTtlMinutes(c.env.DB);
    await c.env.DB.batch([
      setSettingStmt(c.env.DB, SETTING_KEYS.resetTtlMinutes, minutes, auth.userId),
      auditStmt(c.env.DB, { actor: auth, action: "settings.reset_ttl", targetType: "settings", targetId: SETTING_KEYS.resetTtlMinutes, before: { minutes: before }, after: { minutes } }),
    ]);
    return c.json({ minutes });
  })

  // カート入りQR(お客様がカートを作り、QRを店員に読み取ってもらう)のオン・オフ。注文の確定や決済はしない
  .get("/settings/cart-order", async (c) => c.json({ enabled: await getCartOrderEnabled(c.env.DB) }))
  .put("/settings/cart-order", zValidator("json", z.object({ enabled: z.boolean() })), async (c) => {
    const auth = requireAuth(c);
    const { enabled } = c.req.valid("json");
    const before = await getCartOrderEnabled(c.env.DB);
    await c.env.DB.batch([
      setSettingStmt(c.env.DB, SETTING_KEYS.cartOrder, enabled, auth.userId),
      auditStmt(c.env.DB, { actor: auth, action: "settings.cart_order", targetType: "settings", targetId: SETTING_KEYS.cartOrder, before: { enabled: before }, after: { enabled } }),
    ]);
    return c.json({ enabled });
  })

  // 画面の色(主色と、その上の文字色)
  .get("/settings/theme", async (c) => c.json(await getTheme(c.env.DB)))
  .put(
    "/settings/theme",
    zValidator("json", z.object({ color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "色は #rrggbb の形式で指定してください").transform((v) => v.toLowerCase()), text: z.enum(["WHITE", "BLACK"]) })),
    async (c) => {
      const auth = requireAuth(c);
      const next = c.req.valid("json");
      const before = await getTheme(c.env.DB);
      await c.env.DB.batch([
        setSettingStmt(c.env.DB, SETTING_KEYS.theme, next, auth.userId),
        auditStmt(c.env.DB, { actor: auth, action: "settings.theme", targetType: "settings", targetId: SETTING_KEYS.theme, before, after: next }),
      ]);
      return c.json(next);
    },
  )

  // 店舗画像の表示サイズ(小・中・大)。全店舗で共通
  .get("/settings/shop-image-size", async (c) => c.json({ size: await getShopImageSize(c.env.DB) }))
  .put("/settings/shop-image-size", zValidator("json", z.object({ size: z.enum(["SMALL", "MEDIUM", "LARGE"]) })), async (c) => {
    const auth = requireAuth(c);
    const { size } = c.req.valid("json");
    const before = await getShopImageSize(c.env.DB);
    await c.env.DB.batch([
      setSettingStmt(c.env.DB, SETTING_KEYS.shopImageSize, size, auth.userId),
      auditStmt(c.env.DB, { actor: auth, action: "settings.shop_image_size", targetType: "settings", targetId: SETTING_KEYS.shopImageSize, before: { size: before }, after: { size } }),
    ]);
    return c.json({ size });
  })

  // 受付の場所(複数設置)。追加・変更は全体管理者だけ。受付アカウントは場所に固定しない
  .get("/places", async (c) => c.json({ places: await listPlaces(c.env.DB, { includeArchived: true }) }))
  .post("/places", zValidator("json", z.object({ name: placeNameSchema, sortOrder: z.number().int().min(0).max(100000).default(0) })), async (c) => {
    const auth = requireAuth(c);
    const b = c.req.valid("json");
    const id = newId();
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("INSERT INTO reception_places (id, name, sort_order, status, created_at) VALUES (?, ?, ?, 'ACTIVE', ?)").bind(id, b.name, b.sortOrder, Date.now()),
        auditStmt(c.env.DB, { actor: auth, action: "reception_place.create", targetType: "reception_place", targetId: id, after: { name: b.name } }),
      ]);
    } catch (e) {
      if (e instanceof Error && e.message.includes("UNIQUE constraint failed")) throw conflict("同じ名前の受付の場所があります", "PLACE_NAME_TAKEN");
      throw e;
    }
    return c.json({ id }, 201);
  })
  .patch(
    "/places/:id",
    idParam,
    zValidator("json", z.object({ name: placeNameSchema.optional(), sortOrder: z.number().int().min(0).max(100000).optional(), status: z.enum(["ACTIVE", "ARCHIVED"]).optional() })),
    async (c) => {
      const auth = requireAuth(c);
      const { id } = c.req.valid("param");
      const b = c.req.valid("json");
      const db = c.env.DB;
      const cur = (await listPlaces(db, { includeArchived: true })).find((p) => p.id === id);
      if (!cur) throw notFound("受付の場所が見つかりません");
      const next = { name: b.name ?? cur.name, sortOrder: b.sortOrder ?? cur.sortOrder, status: b.status ?? cur.status };
      if (cur.status === "ACTIVE" && next.status === "ARCHIVED") {
        const others = (await listPlaces(db)).filter((p) => p.id !== id).length;
        if (others === 0) throw conflict("最後の受付の場所は停止できません", "LAST_PLACE");
        const open = await db.prepare("SELECT COUNT(*) AS n FROM cash_events WHERE place_id = ? AND closing_id IS NULL").bind(id).first<{ n: number }>();
        if ((open?.n ?? 0) > 0) throw conflict("未締めの現金があります。先に現金を締めてください", "PLACE_HAS_OPEN_CASH");
      }
      try {
        await db.batch([
          db.prepare("UPDATE reception_places SET name = ?, sort_order = ?, status = ? WHERE id = ?").bind(next.name, next.sortOrder, next.status, id),
          auditStmt(db, { actor: auth, action: "reception_place.update", targetType: "reception_place", targetId: id, before: { name: cur.name, status: cur.status }, after: next }),
        ]);
      } catch (e) {
        if (e instanceof Error && e.message.includes("UNIQUE constraint failed")) throw conflict("同じ名前の受付の場所があります", "PLACE_NAME_TAKEN");
        throw e;
      }
      return c.json({ ok: true });
    },
  )
  // 運用設定: 現金の締めの単位、顧客QRの有効時間
  .get("/settings/operations", async (c) => c.json({ operations: await getOperations(c.env.DB) }))
  .put(
    "/settings/operations",
    zValidator(
      "json",
      z.object({
        closingMode: z.enum(["DAY", "SHIFT", "MANUAL"]),
        qrTtlSeconds: z.number().int().min(60, "60秒以上にしてください").max(1800, "30分(1800秒)以内にしてください"),
        paymentSessionSeconds: z.number().int().min(60, "60秒以上にしてください").max(1800, "30分(1800秒)以内にしてください").optional(),
      }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const before = await getOperations(c.env.DB);
      // 送られなかった項目は、いまの値を保つ(古い画面・呼び出しが他の設定を壊さない)
      const next = { ...before, ...Object.fromEntries(Object.entries(c.req.valid("json")).filter(([, v]) => v !== undefined)) };
      await c.env.DB.batch([
        setSettingStmt(c.env.DB, SETTING_KEYS.operations, next, auth.userId),
        auditStmt(c.env.DB, { actor: auth, action: "settings.operations", targetType: "settings", targetId: SETTING_KEYS.operations, before, after: next }),
      ]);
      return c.json({ operations: next });
    },
  )
  // 有効期限: 新しく発行・登録するカード/ウォレットの期限(発行からの日数 or 固定日)。すでに発行済みのものは変わらない
  .get("/settings/expiry", async (c) => c.json({ expiry: await getExpiryPolicy(c.env.DB) }))
  .put(
    "/settings/expiry",
    zValidator(
      "json",
      z.object({
        mode: z.enum(["DAYS", "DATE"]),
        days: z.number().int().min(1, "日数は1以上にしてください").max(184, "日数は184日(6か月)以内にしてください"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日付の形式が正しくありません").nullable(),
      }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const next: ExpiryPolicy = c.req.valid("json");
      const problem = validatePolicy(next, Date.now());
      if (problem) throw badRequest(problem);
      const before = await getExpiryPolicy(c.env.DB);
      await c.env.DB.batch([
        setSettingStmt(c.env.DB, SETTING_KEYS.expiry, next, auth.userId),
        auditStmt(c.env.DB, { actor: auth, action: "settings.expiry", targetType: "settings", targetId: SETTING_KEYS.expiry, before, after: next }),
      ]);
      return c.json({ expiry: next });
    },
  )
  .put(
    "/settings/festival-name",
    zValidator("json", z.object({ name: z.string().trim().min(1).max(50) })),
    async (c) => {
      const auth = requireAuth(c);
      const { name } = c.req.valid("json");
      await c.env.DB.batch([
        setSettingStmt(c.env.DB, SETTING_KEYS.festivalName, name, auth.userId),
        auditStmt(c.env.DB, { actor: auth, action: "settings.festival_name", targetType: "settings", targetId: SETTING_KEYS.festivalName, after: { name } }),
      ]);
      return c.json({ name });
    },
  )
  // 緊急停止: お金が動く入口(レジの読み取り・確定、受付のチャージ・払戻し、顧客のQR発行)を止める
  .get("/settings/emergency", async (c) => c.json({ emergency: await getEmergency(c.env.DB) }))
  .put(
    "/settings/emergency",
    zValidator("json", z.object({ on: z.boolean(), message: z.string().trim().max(100).default("") })),
    async (c) => {
      const auth = requireAuth(c);
      const next = c.req.valid("json");
      const before = await getEmergency(c.env.DB);
      await c.env.DB.batch([
        setSettingStmt(c.env.DB, EMERGENCY_KEY, next, auth.userId),
        auditStmt(c.env.DB, { actor: auth, action: next.on ? "emergency.start" : "emergency.end", targetType: "settings", targetId: EMERGENCY_KEY, before, after: next }),
      ]);
      c.header("Cache-Control", "no-store");
      return c.json({ emergency: next });
    },
  );
