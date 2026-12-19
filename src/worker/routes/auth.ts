import { loadMyProfile, resolveProfileInput, getProfileConfig } from "../lib/profile";
import { turnstileGuard, loginTurnstileGuard, recordLoginFailure, clearLoginFailures } from "../lib/turnstile";
import { zv as zValidator } from "../lib/validate";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { MeResponse, SessionShop, WalletSummary } from "@shared/api";
import type { Role } from "@shared/roles";
import type { AppEnv, AuthContext } from "../env";
import { auditStmt, auditStmtIfExists } from "../lib/audit";
import { hashPassword, sha256Hex, verifyPassword } from "../lib/crypto";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "../lib/errors";
import { newId } from "../lib/ids";
import { DEFAULT_EXPIRY_POLICY, getExpiryPolicy, resolveExpiry } from "../lib/expiry";
import { assertNotLimited, clearFailures, loadLimitState, recordFailure } from "../lib/loginLimit";
import { buildSessionStmts, clearSessionCookie, deviceLabelFrom, writeSessionCookie } from "../lib/session";
import { capByGlobal } from "../lib/globalExpiry";
import { currentLegalVersions } from "../lib/legal";
import { assertAccountNotBlocked, clearAccountFailures, recordAccountFailure } from "../lib/accountLock";
import { parseExtraRoles, roleShopsOf } from "../lib/userPermission";
import { buildLoginQrIssue, isLoginQrRole, isUniqueViolation, readLoginQr, roleOfLoginQr } from "../lib/users";
import { vaultSecret } from "../lib/vault";
import { isCustomerAccount, requireAuth } from "../middleware/auth";
import { emailSchema, nicknameSchema, passwordSchema } from "../lib/validation";

async function verifyOwnPassword(c: Context<AppEnv>, userId: string, password: string) {
  const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(userId).first<{ password_hash: string | null }>();
  if (!row?.password_hash || !(await verifyPassword(password, row.password_hash))) throw unauthorized("パスワードが違います", "INVALID_CREDENTIALS");
}

interface MeRow {
  id: string;
  role: Role;
  nickname: string;
  login_id: string | null;
  shop_id: string | null;
  shop_name: string | null;
  customer_mode: number;
  extra_roles: string;
  extra_shops: string;
}

/** 店員・店舗責任者として所属する店舗(役割ごと)。複数の店舗を持つ人は、画面で店舗を切り替える */
async function loadMyShops(db: D1Database, row: MeRow): Promise<SessionShop[]> {
  const rs = roleShopsOf(row);
  const ids = [...new Set(Object.values(rs).flat())];
  if (ids.length === 0) return [];
  const { results } = await db.prepare(`SELECT id, display_name FROM shops WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<{ id: string; display_name: string }>();
  const names = new Map(results.map((s) => [s.id, s.display_name]));
  return ids.map((id) => ({ id, name: names.get(id) ?? "", roles: (["SHOP_MANAGER", "CLERK"] as const).filter((r) => rs[r]?.includes(id)) }));
}

/** ログイン中ユーザーの表示用情報(顧客はウォレットも返す) */
export async function loadMe(db: D1Database, auth: Pick<AuthContext, "userId">): Promise<MeResponse> {
  const row = await db
    .prepare(
      `SELECT u.id, u.role, u.nickname, u.login_id, u.shop_id, u.customer_mode, u.extra_roles, u.extra_shops, s.display_name AS shop_name
         FROM users u LEFT JOIN shops s ON s.id = u.shop_id WHERE u.id = ?`,
    )
    .bind(auth.userId)
    .first<MeRow>();
  if (!row) throw unauthorized();
  let wallet: WalletSummary | null = null;
  const customer = row.role === "CUSTOMER" || row.customer_mode === 1;
  if (customer) {
    const w = await db
      .prepare("SELECT id, balance, status, expires_at FROM wallets WHERE owner_user_id = ?")
      .bind(row.id)
      .first<{ id: string; balance: number; status: WalletSummary["status"]; expires_at: number | null }>();
    if (w) wallet = { id: w.id, balance: w.balance, status: w.status, expiresAt: w.expires_at };
  }
  return {
    user: {
      id: row.id,
      role: row.role,
      roles: [...new Set([row.role, ...parseExtraRoles(row.extra_roles)])],
      shops: await loadMyShops(db, row),
      nickname: row.nickname,
      loginId: row.login_id,
      shopId: row.shop_id,
      shopName: row.shop_name,
      ...(row.customer_mode === 1 ? { customerMode: true } : {}),
    },
    wallet,
    ...(customer ? { profile: await loadMyProfile(db, row.id) } : {}),
  };
}

/** トークンの先頭(R/C)と、QRを持つユーザーの役割が一致したときだけログインさせる */
async function loginWithQr(c: Context<AppEnv>, token: string) {
  const role: Role | null = roleOfLoginQr(token);
  if (!role) throw unauthorized("ログインQRが無効です", "INVALID_QR");
  const db = c.env.DB;
  const user = await db
    .prepare(
      `SELECT u.id, u.role FROM reception_login_qrs q JOIN users u ON u.id = q.user_id
        WHERE q.token_hash = ? AND q.revoked_at IS NULL AND u.status = 'ACTIVE' AND u.role <> 'CUSTOMER'`,
    )
    .bind(await sha256Hex(token))
    .first<{ id: string; role: Role }>();
  if (!user) throw unauthorized("ログインQRが無効、または失効しています", "INVALID_QR");
  const session = await buildSessionStmts(db, user, deviceLabelFrom(c));
  await db.batch([
    ...session.stmts,
    auditStmt(db, {
      actor: { userId: user.id, role: user.role },
      action: user.role === "CLERK" ? "auth.clerk_qr_login" : user.role === "RECEPTION" ? "auth.reception_login" : "auth.qr_login",
      targetType: "user",
      targetId: user.id,
    }),
  ]);
  writeSessionCookie(c, session.token, user.role);
  return c.json(await loadMe(db, { userId: user.id }));
}

export const authRoutes = new Hono<AppEnv>()
  // 顧客の新規登録(メールアドレスはログインIDとして使うだけ。メール送信・認証はしない)
  .post(
    "/register",
    turnstileGuard,
    zValidator("json", z.object({ email: emailSchema, password: passwordSchema, nickname: nicknameSchema, agree: z.boolean().optional(), profileChoiceId: z.string().max(40).nullish(), schoolName: z.string().max(200).nullish() })),
    async (c) => {
      const { email, password, nickname, agree, profileChoiceId, schoolName } = c.req.valid("json");
      const db = c.env.DB;
      const userId = newId();
      const now = Date.now();
      const passwordHash = await hashPassword(password);
      // 管理者が設定した有効期限(固定日が過ぎている等で決まらないときは、期限なしにせず既定の180日)
      const baseExpiry = resolveExpiry(await getExpiryPolicy(db), now) ?? resolveExpiry(DEFAULT_EXPIRY_POLICY, now)!;
      // 全体の有効期限でおさえる(期限が終わったあとは登録できない)
      const walletExpiresAt = await capByGlobal(db, baseExpiry, now);
      // 利用規約・プライバシーポリシーが公開されているときは、同意が必要。同意した版を記録する
      const legal = await currentLegalVersions(db);
      if ((legal.TERMS !== null || legal.PRIVACY !== null) && agree !== true) {
        throw badRequest("利用規約とプライバシーポリシーへの同意が必要です", "AGREE_REQUIRED");
      }
      // 属性(生徒・保護者など)。機能がオフなら何も保存しない
      const profile = await resolveProfileInput(db, { choiceId: profileChoiceId, schoolName });
      const session = await buildSessionStmts(db, { id: userId, role: "CUSTOMER" }, deviceLabelFrom(c));
      try {
        await db.batch([
          db
            .prepare(
              `INSERT INTO users (id, role, login_id, password_hash, nickname, status, created_at, created_by, terms_version, privacy_version, legal_accepted_at, profile_choice_id, school_name, profile_set_at)
               VALUES (?, 'CUSTOMER', ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(userId, email, passwordHash, nickname, now, userId, legal.TERMS, legal.PRIVACY, legal.TERMS !== null || legal.PRIVACY !== null ? now : null, profile.choiceId, profile.schoolName, profile.choiceId ? now : null),
          db
            .prepare("INSERT INTO wallets (id, owner_user_id, balance, status, expires_at, created_at) VALUES (?, ?, 0, 'ACTIVE', ?, ?)")
            .bind(newId(), userId, walletExpiresAt, now),
          auditStmt(db, {
            actor: { userId, role: "CUSTOMER" },
            action: "account.register",
            targetType: "user",
            targetId: userId,
          }),
          ...session.stmts,
        ]);
      } catch (e) {
        if (isUniqueViolation(e, "users.login_id")) throw conflict("このメールアドレスはすでに登録されています", "LOGIN_ID_TAKEN");
        throw e;
      }
      writeSessionCookie(c, session.token, "CUSTOMER");
      return c.json(await loadMe(db, { userId }), 201);
    },
  )
  // ログインID(顧客はメールアドレス)とパスワードでのログイン。全役割が使える。受付担当者は同時1端末のまま
  .post(
    "/login",
    loginTurnstileGuard,
    zValidator("json", z.object({ loginId: z.string().trim().min(1).max(200), password: z.string().min(1).max(200) })),
    async (c) => {
      const { loginId, password } = c.req.valid("json");
      const db = c.env.DB;
      const user = await db
        .prepare("SELECT id, role, password_hash, status FROM users WHERE login_id = ?")
        .bind(loginId)
        .first<{ id: string; role: Role; password_hash: string | null; status: string }>();
      // 顧客(と、存在しないID)のログインだけ、cookie ごとの試行回数を制限する(管理者が設定。0なら制限なし)
      const limited = !user || user.role === "CUSTOMER" ? await loadLimitState(c) : null;
      await assertNotLimited(db, limited);
      if (user) await assertAccountNotBlocked(db, user.id);
      const ok = await verifyPassword(password, user?.password_hash ?? null);
      if (!user || !ok || user.status !== "ACTIVE") {
        await recordFailure(db, limited);
        await recordLoginFailure(c, loginId);
        if (user) await recordAccountFailure(db, user.id);
        throw unauthorized("IDまたはパスワードが違います", "INVALID_CREDENTIALS");
      }
      await clearFailures(db, limited);
      await clearLoginFailures(c, loginId);
      await clearAccountFailures(db, user.id);
      const session = await buildSessionStmts(db, user, deviceLabelFrom(c));
      await db.batch([
        ...session.stmts,
        auditStmt(db, { actor: { userId: user.id, role: user.role }, action: "auth.login", targetType: "user", targetId: user.id }),
      ]);
      writeSessionCookie(c, session.token, user.role);
      return c.json(await loadMe(db, { userId: user.id }));
    },
  )
  // 受付担当者・店員のログインQRでのログイン(`/reception-login` は旧名の別名)。
  // 受付担当者は同じ担当者の古い端末がログアウトされる。店員は複数端末で使える
  .post("/qr-login", turnstileGuard, zValidator("json", z.object({ token: z.string().trim().max(100) })), (c) =>
    loginWithQr(c, c.req.valid("json").token),
  )
  .post("/reception-login", turnstileGuard, zValidator("json", z.object({ token: z.string().trim().max(100) })), (c) =>
    loginWithQr(c, c.req.valid("json").token),
  )
  // 自分のログインQRの発行(再発行)。パスワードで本人確認する。ほかの端末はログアウトされ、いまの端末は残る
  .post("/my-login-qr", zValidator("json", z.object({ password: z.string().min(1).max(200) })), async (c) => {
    const auth = requireAuth(c);
    if (!isLoginQrRole(auth.role)) throw forbidden("この種類のアカウントはログインQRを使えません");
    await verifyOwnPassword(c, auth.userId, c.req.valid("json").password);
    const qr = await buildLoginQrIssue(c.env.DB, auth, auth.userId, auth.role, "本人が発行", vaultSecret(c.env), auth.sessionHash);
    await c.env.DB.batch(qr.stmts);
    c.header("Cache-Control", "no-store");
    return c.json({ userId: auth.userId, token: qr.token });
  })
  // 自分の有効なログインQRをもう一度表示する(パスワードで本人確認。閲覧は記録される)
  .post("/my-login-qr/view", zValidator("json", z.object({ password: z.string().min(1).max(200) })), async (c) => {
    const auth = requireAuth(c);
    if (!isLoginQrRole(auth.role)) throw forbidden("この種類のアカウントはログインQRを使えません");
    await verifyOwnPassword(c, auth.userId, c.req.valid("json").password);
    const qr = await readLoginQr(c.env.DB, vaultSecret(c.env), auth.userId);
    if (!qr) throw notFound("ログインQRがまだありません(または再表示できません)。「発行」で作ってください", "QR_NOT_STORED");
    await c.env.DB.batch([auditStmt(c.env.DB, { actor: auth, action: "login_qr.view", targetType: "user", targetId: auth.userId })]);
    c.header("Cache-Control", "no-store");
    return c.json({ userId: auth.userId, token: qr.token, issuedAt: qr.issuedAt });
  })
  // 自分のログインQRを失効させる
  .post("/my-login-qr/revoke", zValidator("json", z.object({ password: z.string().min(1).max(200) })), async (c) => {
    const auth = requireAuth(c);
    await verifyOwnPassword(c, auth.userId, c.req.valid("json").password);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE reception_login_qrs SET revoked_at = ?, revoked_by = ?, revoke_reason = ? WHERE user_id = ? AND revoked_at IS NULL").bind(Date.now(), auth.userId, "本人が失効", auth.userId),
      auditStmt(c.env.DB, { actor: auth, action: "login_qr.revoke", targetType: "user", targetId: auth.userId, reason: "本人が失効" }),
    ]);
    return c.json({ ok: true });
  })
  .get("/my-login-qr", async (c) => {
    const auth = requireAuth(c);
    const r = await c.env.DB.prepare("SELECT issued_at FROM reception_login_qrs WHERE user_id = ? AND revoked_at IS NULL").bind(auth.userId).first<{ issued_at: number }>();
    return c.json({ supported: isLoginQrRole(auth.role), issuedAt: r?.issued_at ?? null });
  })
  .post("/logout", async (c) => {
    const auth = c.get("auth");
    if (auth) {
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(auth.sessionHash),
        auditStmt(c.env.DB, { actor: auth, action: "auth.logout", targetType: "user", targetId: auth.userId }),
      ]);
    }
    clearSessionCookie(c);
    return c.json({ ok: true });
  })
  .get("/me", async (c) => {
    const auth = requireAuth(c);
    return c.json(await loadMe(c.env.DB, auth));
  })
  // マイページから、自分の属性(生徒・保護者など)と学校名を変える。必須でなければ、空にして消すこともできる
  .put(
    "/profile",
    zValidator("json", z.object({ choiceId: z.string().max(40).nullable(), schoolName: z.string().max(200).nullish() })),
    async (c) => {
      const auth = requireAuth(c);
      if (!isCustomerAccount(auth)) throw forbidden();
      const b = c.req.valid("json");
      const db = c.env.DB;
      const cur = await db.prepare("SELECT profile_choice_id, profile_locked FROM users WHERE id = ?").bind(auth.userId).first<{ profile_choice_id: string | null; profile_locked: number }>();
      if (cur?.profile_locked === 1) throw forbidden("属性は運営が設定しているため、変更できません", "PROFILE_LOCKED");
      const next = await resolveProfileInput(db, { choiceId: b.choiceId, schoolName: b.schoolName }, { current: cur?.profile_choice_id });
      if (!next.choiceId && (await getProfileConfig(db)).required) throw badRequest("属性を選んでください", "PROFILE_REQUIRED");
      await db.batch([
        db.prepare("UPDATE users SET profile_choice_id = ?, school_name = ?, profile_set_at = ? WHERE id = ?").bind(next.choiceId, next.schoolName, next.choiceId ? Date.now() : null, auth.userId),
        auditStmt(db, { actor: auth, action: "account.profile", targetType: "user", targetId: auth.userId, after: next }),
      ]);
      return c.json(await loadMe(db, { userId: auth.userId }));
    },
  )
  // お客様のブラウザの GA4 クライアントID・セッションIDを控える(店頭での購入・返金を、同じ利用者のものとして GA4 に送るため)
  .put(
    "/analytics-client",
    zValidator("json", z.object({ clientId: z.string().regex(/^[0-9A-Za-z._-]{1,64}$/), sessionId: z.string().regex(/^[0-9]{1,20}$/).nullable().optional() })),
    async (c) => {
      const auth = requireAuth(c);
      if (!isCustomerAccount(auth)) return c.json({ ok: true });
      const b = c.req.valid("json");
      await c.env.DB.prepare("UPDATE users SET ga_client_id = ?, ga_session_id = ?, ga_synced_at = ? WHERE id = ?").bind(b.clientId, b.sessionId ?? null, Date.now(), auth.userId).run();
      return c.json({ ok: true });
    },
  )
  // 自分のパスワード変更(店員・店舗責任者・全体管理者・顧客)。現在のパスワードが必要
  .post(
    "/change-password",
    zValidator("json", z.object({ currentPassword: z.string().min(1).max(200), newPassword: passwordSchema })),
    async (c) => {
      const auth = requireAuth(c);
      const { currentPassword, newPassword } = c.req.valid("json");
      const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?")
        .bind(auth.userId)
        .first<{ password_hash: string | null }>();
      if (!row?.password_hash) throw badRequest("このアカウントはパスワードを使いません");
      if (!(await verifyPassword(currentPassword, row.password_hash))) {
        throw unauthorized("現在のパスワードが違います", "INVALID_CREDENTIALS");
      }
      const hash = await hashPassword(newPassword);
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(hash, auth.userId),
        // 他の端末のセッションは破棄し、いまの端末だけ残す
        c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash <> ?").bind(auth.userId, auth.sessionHash),
        auditStmt(c.env.DB, { actor: auth, action: "account.change_password", targetType: "user", targetId: auth.userId }),
      ]);
      return c.json({ ok: true });
    },

  )
  // 利用者(顧客)が自分で退会する。残高が0のときだけ。履歴・監査のための情報は消さず、ログインとウォレットの利用だけ止める
  .post(
    "/delete-account",
    zValidator("json", z.object({ password: z.string().min(1).max(200) })),
    async (c) => {
      const auth = requireAuth(c);
      if (auth.role !== "CUSTOMER") throw forbidden("退会できるのはお客様のアカウントだけです");
      const db = c.env.DB;
      const { password } = c.req.valid("json");
      const row = await db.prepare("SELECT password_hash FROM users WHERE id = ? AND status = 'ACTIVE'").bind(auth.userId).first<{ password_hash: string | null }>();
      if (!row?.password_hash || !(await verifyPassword(password, row.password_hash))) throw unauthorized("パスワードが違います", "INVALID_CREDENTIALS");
      const w = await db.prepare("SELECT id, balance FROM wallets WHERE owner_user_id = ?").bind(auth.userId).first<{ id: string; balance: number }>();
      if (w && w.balance !== 0) {
        throw conflict("残高が残っているため退会できません。受付で払戻しを受けて、残高を0にしてからお手続きください", "BALANCE_NOT_ZERO");
      }
      const now = Date.now();
      // 残高0の確認は更新と同じ文の中で行う(確認のあとに入金されても退会が通らないように)
      const res = await db
        .prepare(
          `UPDATE users SET status = 'DELETED', deleted_at = ?, ga_client_id = NULL, ga_session_id = NULL
            WHERE id = ? AND role = 'CUSTOMER' AND status = 'ACTIVE'
              AND NOT EXISTS (SELECT 1 FROM wallets w WHERE w.owner_user_id = users.id AND w.balance <> 0)`,
        )
        .bind(now, auth.userId)
        .run();
      if (res.meta.changes !== 1) throw conflict("残高が残っているため退会できません", "BALANCE_NOT_ZERO");
      const doneSelect = "SELECT 1 FROM users WHERE id = ? AND status = 'DELETED' AND deleted_at = ?";
      const done = `EXISTS (${doneSelect})`;
      await db.batch([
        db.prepare(`UPDATE wallets SET status = 'CLOSED' WHERE owner_user_id = ? AND ${done}`).bind(auth.userId, auth.userId, now),
        db.prepare(`UPDATE pay_qr_tokens SET invalidated_at = ? WHERE wallet_id IN (SELECT id FROM wallets WHERE owner_user_id = ?) AND consumed_at IS NULL AND invalidated_at IS NULL`).bind(now, auth.userId),
        db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(auth.userId),
        auditStmtIfExists(db, { actor: auth, action: "account.self_delete", targetType: "user", targetId: auth.userId }, doneSelect, [auth.userId, now]),
      ]);
      clearSessionCookie(c);
      return c.json({ ok: true });
    },
  );
