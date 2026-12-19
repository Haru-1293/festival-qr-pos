import { openText, sealText } from "./vault";
import type { UserDto } from "@shared/api";
import type { Role } from "@shared/roles";
import type { AuthContext } from "../env";
import { auditStmt } from "./audit";
import { randomToken, sha256Hex } from "./crypto";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { CUSTOMER_MODE_ROLES, canManageUser, parseExtraRoles, roleShopsOf } from "./userPermission";
import { newId } from "./ids";
import { DEFAULT_EXPIRY_POLICY, getExpiryPolicy, resolveExpiry } from "./expiry";
import { capByGlobal } from "./globalExpiry";

export function isUniqueViolation(e: unknown, column: string): boolean {
  return e instanceof Error && e.message.includes("UNIQUE constraint failed") && e.message.includes(column);
}

interface NewStaff {
  role: "CLERK" | "SHOP_MANAGER" | "ADMIN";
  shopId: string | null;
  loginId: string;
  passwordHash: string;
  nickname: string;
  /** お客様(ウォレット・マイページ)としても使う(店員・店舗責任者) */
  alsoCustomer?: boolean;
  profileChoiceId?: string | null;
  profileLocked?: boolean;
}

/** お客様のウォレットを作る SQL 文(期限は設定どおり)。持ち主1人につき1つ */
export async function newWalletStmt(db: D1Database, userId: string, now: number) {
  const baseExpiry = resolveExpiry(await getExpiryPolicy(db), now) ?? resolveExpiry(DEFAULT_EXPIRY_POLICY, now)!;
  const expiresAt = await capByGlobal(db, baseExpiry, now);
  return db.prepare("INSERT INTO wallets (id, owner_user_id, balance, status, expires_at, created_at) VALUES (?, ?, 0, 'ACTIVE', ?, ?)").bind(newId(), userId, expiresAt, now);
}

/** 店員・店舗責任者・全体管理者を作成する(ログインID重複は 409) */
export async function createStaffUser(db: D1Database, actor: AuthContext, s: NewStaff): Promise<string> {
  const id = newId();
  const now = Date.now();
  const customer = !!s.alsoCustomer && (s.role === "CLERK" || s.role === "SHOP_MANAGER");
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO users (id, role, login_id, password_hash, nickname, shop_id, status, created_at, created_by, customer_mode, profile_choice_id, profile_set_at, profile_locked)
           VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, s.role, s.loginId, s.passwordHash, s.nickname, s.shopId, now, actor.userId, customer ? 1 : 0, customer ? (s.profileChoiceId ?? null) : null, customer && s.profileChoiceId ? now : null, customer && s.profileChoiceId && s.profileLocked ? 1 : 0),
      ...(customer ? [await newWalletStmt(db, id, now)] : []),
      auditStmt(db, {
        actor,
        action: "user.create",
        targetType: "user",
        targetId: id,
        after: { role: s.role, loginId: s.loginId, nickname: s.nickname, shopId: s.shopId, ...(customer ? { alsoCustomer: true } : {}) },
      }),
    ]);
  } catch (e) {
    if (isUniqueViolation(e, "users.login_id")) throw conflict("このログインIDはすでに使われています", "LOGIN_ID_TAKEN");
    throw e;
  }
  return id;
}

export const RECEPTION_QR_PREFIX = "FES1:R:";
export const CLERK_QR_PREFIX = "FES1:C:";

/** ログインQRを使える役割(受付担当者・店員)。トークンの先頭で役割を区別する */
export const SHOP_MANAGER_QR_PREFIX = "FES1:M:";
export const ADMIN_QR_PREFIX = "FES1:A:";
export const LOGIN_QR_PREFIX = {
  RECEPTION: RECEPTION_QR_PREFIX,
  CLERK: CLERK_QR_PREFIX,
  SHOP_MANAGER: SHOP_MANAGER_QR_PREFIX,
  ADMIN: ADMIN_QR_PREFIX,
} as const;
export type LoginQrRole = keyof typeof LOGIN_QR_PREFIX;
export function isLoginQrRole(r: string): r is LoginQrRole {
  return r in LOGIN_QR_PREFIX;
}
/** 全体管理者が他のアカウントに発行できるログインQR: お客様と全体管理者(本人だけが自分のQRを扱う)を除く、すべての担当者 */
export function qrIssuable(role: string): boolean {
  return isLoginQrRole(role) && role !== "ADMIN";
}
/** トークンの先頭から役割を調べる(形式が正しくなければ null) */
export function roleOfLoginQr(token: string): LoginQrRole | null {
  const m = /^FES1:([RCMA]):[A-Za-z0-9_-]{32}$/.exec(token);
  if (!m) return null;
  return ({ R: "RECEPTION", C: "CLERK", M: "SHOP_MANAGER", A: "ADMIN" } as const)[m[1] as "R" | "C" | "M" | "A"];
}
const ISSUE_ACTION: Record<LoginQrRole, string> = { RECEPTION: "reception_qr.issue", CLERK: "clerk_qr.issue", SHOP_MANAGER: "login_qr.issue", ADMIN: "login_qr.issue" };

/**
 * 受付担当者・店員のログインQRを(再)発行する SQL 文と生トークン。
 * テーブル名・墓標の種別は受付用の名前のままだが、店員のQRも同じ仕組みで扱う。
 * 既存の有効QRは失効し、そのユーザーの全セッションを破棄する。
 * 生トークンは呼び出し元がレスポンスで1回だけ返し、DB・ログには残さない。
 */
export async function buildLoginQrIssue(
  db: D1Database,
  actor: AuthContext,
  userId: string,
  role: LoginQrRole,
  reason: string | null,
  secret: string | null = null,
  /** 自分のQRを作るときは、いまのセッションだけ残す(ほかの端末はログアウトされる) */
  keepSessionHash: string | null = null,
): Promise<{ token: string; stmts: D1PreparedStatement[] }> {
  const token = `${LOGIN_QR_PREFIX[role]}${randomToken(24)}`;
  const hash = await sha256Hex(token);
  const sealed = await sealText(secret, token); // 何度でも表示できるよう、暗号化して保存する
  const now = Date.now();
  return {
    token,
    stmts: [
      db
        .prepare(
          `UPDATE reception_login_qrs SET revoked_at = ?, revoked_by = ?, revoke_reason = ?
            WHERE user_id = ? AND revoked_at IS NULL`,
        )
        .bind(now, actor.userId, reason ?? "再発行", userId),
      db
        .prepare("INSERT INTO token_tombstones (token_hash, kind, created_at) VALUES (?, 'RECEPTION_LOGIN_QR', ?)")
        .bind(hash, now),
      db
        .prepare("INSERT INTO reception_login_qrs (token_hash, user_id, issued_at, issued_by, token_enc) VALUES (?, ?, ?, ?, ?)")
        .bind(hash, userId, now, actor.userId, sealed),
      keepSessionHash
        ? db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash <> ?").bind(userId, keepSessionHash)
        : db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
      auditStmt(db, {
        actor,
        action: ISSUE_ACTION[role],
        targetType: "user",
        targetId: userId,
        reason: reason ?? undefined,
      }),
    ],
  };
}

export function buildReceptionQrIssue(db: D1Database, actor: AuthContext, userId: string, reason: string | null, secret: string | null = null) {
  return buildLoginQrIssue(db, actor, userId, "RECEPTION", reason, secret);
}

interface UserRow {
  id: string;
  role: Role;
  login_id: string | null;
  nickname: string;
  shop_id: string | null;
  shop_name: string | null;
  status: UserDto["status"];
  created_at: number;
  qr_issued_at: number | null;
  customer_mode: number;
  extra_roles: string;
  extra_shops: string;
  profile_locked: number;
  profile_choice_id: string | null;
  school_name: string | null;
  profile_label: string | null;
}

export async function listUsers(
  db: D1Database,
  filter: { role?: Role; shopId?: string; roles?: Role[]; q?: string; cursor?: string; limit?: number },
): Promise<UserDto[]> {
  const where: string[] = ["u.status <> 'DELETED'"];
  const args: unknown[] = [];
  if (filter.role) {
    // お客様の一覧には、お客様としても使う店員・店舗責任者も含める
    // 追加の役割として持っている人も含める
    where.push(filter.role === "CUSTOMER" ? "(u.role = 'CUSTOMER' OR u.customer_mode = 1)" : "(u.role = ? OR (',' || u.extra_roles || ',') LIKE ?)");
    if (filter.role !== "CUSTOMER") args.push(filter.role, `%,${filter.role},%`);
  }
  if (filter.roles?.length) {
    where.push(`(u.role IN (${filter.roles.map(() => "?").join(",")}) OR ${filter.roles.map(() => "(',' || u.extra_roles || ',') LIKE ?").join(" OR ")})`);
    args.push(...filter.roles, ...filter.roles.map((r) => `%,${r},%`));
  }
  if (filter.shopId) {
    where.push("(u.shop_id = ? OR u.extra_shops LIKE ?)");
    args.push(filter.shopId, `%"${filter.shopId}"%`);
  }
  if (filter.q) {
    // 表示名・ログインID・店舗名の部分一致(%と_は文字として扱う)
    const like = `%${filter.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    where.push("(u.nickname LIKE ? ESCAPE '\\' OR u.login_id LIKE ? ESCAPE '\\' OR s.display_name LIKE ? ESCAPE '\\')");
    args.push(like, like, like);
  }
  if (filter.cursor) {
    const [t, id] = filter.cursor.split(":");
    where.push("(u.created_at < ? OR (u.created_at = ? AND u.id < ?))");
    args.push(Number(t), Number(t), id);
  }
  const { results } = await db
    .prepare(
      `SELECT u.id, u.role, u.login_id, u.nickname, u.shop_id, s.display_name AS shop_name, u.status, u.created_at, u.customer_mode, u.extra_roles, u.extra_shops, u.profile_locked, u.profile_choice_id, u.school_name, pc.label AS profile_label,
              (SELECT q.issued_at FROM reception_login_qrs q WHERE q.user_id = u.id AND q.revoked_at IS NULL) AS qr_issued_at
         FROM users u LEFT JOIN shops s ON s.id = u.shop_id LEFT JOIN profile_choices pc ON pc.id = u.profile_choice_id
        WHERE ${where.join(" AND ")}
        ORDER BY u.created_at DESC, u.id DESC LIMIT ?`,
    )
    .bind(...args, filter.limit ?? 500)
    .all<UserRow>();
  const names = new Map((await db.prepare("SELECT id, display_name FROM shops").all<{ id: string; display_name: string }>()).results.map((s) => [s.id, s.display_name]));
  return results.map((r) => ({
    id: r.id,
    role: r.role,
    loginId: r.login_id,
    nickname: r.nickname,
    shopId: r.shop_id,
    shopName: r.shop_name,
    status: r.status,
    createdAt: r.created_at,
    loginQrIssuedAt: r.qr_issued_at,
    customerMode: r.customer_mode === 1,
    extraRoles: parseExtraRoles(r.extra_roles).filter((x) => x !== r.role),
    roleShops: Object.fromEntries(Object.entries(roleShopsOf(r)).map(([role, ids]) => [role, (ids ?? []).map((id) => ({ id, name: names.get(id) ?? "(不明な店舗)" }))])),
    profileLabel: r.profile_label,
    profileChoiceId: r.profile_choice_id,
    schoolName: r.school_name,
    profileLocked: r.profile_locked === 1,
  }));
}

export async function getUserBasic(
  db: D1Database,
  id: string,
): Promise<{ id: string; role: Role; shop_id: string | null; status: string; nickname: string; login_id: string | null; extra_roles: string; extra_shops: string } | null> {
  return db
    .prepare("SELECT id, role, shop_id, status, nickname, login_id, extra_roles, extra_shops FROM users WHERE id = ? AND status <> 'DELETED'")
    .bind(id)
    .first();
}

/** 有効なログインQRの文字列を復号して返す(何度でも表示するため)。発行時に保存できていない古いQRは null */
export async function readLoginQr(db: D1Database, secret: string | null, userId: string): Promise<{ token: string; issuedAt: number } | null> {
  const r = await db
    .prepare("SELECT token_enc, issued_at FROM reception_login_qrs WHERE user_id = ? AND revoked_at IS NULL")
    .bind(userId)
    .first<{ token_enc: string | null; issued_at: number }>();
  const token = await openText(secret, r?.token_enc ?? null);
  return r && token ? { token, issuedAt: r.issued_at } : null;
}

export interface LoginQrItem {
  userId: string;
  token: string;
  nickname: string;
  loginId: string | null;
  role: Role;
  shopName: string | null;
}

/**
 * まとめて印刷するためのログインQRを集める。QRがまだない(または再表示できない)人には、新しく発行する。
 * 新しく発行した人は、ログイン中の端末がログアウトされる。閲覧と発行は監査ログに残る。
 */
export async function collectLoginQrs(
  db: D1Database,
  actor: AuthContext,
  secret: string | null,
  ids: string[],
  allowed: (u: { id: string; role: Role; shop_id: string | null; extra_roles: string | null; extra_shops: string | null }) => boolean,
): Promise<{ items: LoginQrItem[]; issued: number; skipped: number }> {
  const items: LoginQrItem[] = [];
  let issued = 0;
  let skipped = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const id of [...new Set(ids)]) {
    const u = await db
      .prepare("SELECT u.id, u.role, u.login_id, u.nickname, u.shop_id, u.extra_roles, u.extra_shops, u.status, s.display_name AS shop_name FROM users u LEFT JOIN shops s ON s.id = u.shop_id WHERE u.id = ? AND u.status = 'ACTIVE'")
      .bind(id)
      .first<{ id: string; role: Role; login_id: string | null; nickname: string; shop_id: string | null; extra_roles: string | null; extra_shops: string | null; shop_name: string | null }>();
    if (!u || !isLoginQrRole(u.role) || !allowed(u)) {
      skipped++;
      continue;
    }
    let token = (await readLoginQr(db, secret, id))?.token ?? null;
    if (!token) {
      const q = await buildLoginQrIssue(db, actor, id, u.role, "一括印刷のため発行", secret);
      stmts.push(...q.stmts);
      token = q.token;
      issued++;
    } else {
      stmts.push(auditStmt(db, { actor, action: "login_qr.view", targetType: "user", targetId: id }));
    }
    items.push({ userId: id, token, nickname: u.nickname, loginId: u.login_id, role: u.role, shopName: u.shop_name });
  }
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
  return { items, issued, skipped };
}

/**
 * 店員・店舗責任者・受付・全体管理者を「お客様としても使う」にする/やめる。オンならウォレットを作る(なければ)。
 * オフにできるのは、ウォレットの残高が0のとき。属性(profile)を付けるときは、後から付ける人にも同じ扱い。
 * 戻り値: 変わったか(すでにその状態なら false)
 */
export async function setCustomerMode(
  db: D1Database,
  actor: AuthContext,
  id: string,
  enabled: boolean,
  profile?: { choiceId: string | null; locked: boolean },
): Promise<boolean> {
  const u = await db.prepare("SELECT id, role, shop_id, customer_mode, extra_roles, extra_shops, status FROM users WHERE id = ? AND status <> 'DELETED'").bind(id).first<{ id: string; role: Role; shop_id: string | null; customer_mode: number; extra_roles: string; extra_shops: string; status: string }>();
  if (!u || !CUSTOMER_MODE_ROLES.includes(u.role)) throw notFound("対象のアカウントが見つかりません");
  // 自分より上の権限の人だけが設定できる(全体管理者は自分で設定)
  if (!canManageUser(actor, u, "customerMode")) throw forbidden("このアカウントのお客様兼用は、あなたの権限では設定できません。上の権限の人に依頼してください");
  const w = await db.prepare("SELECT id, balance FROM wallets WHERE owner_user_id = ?").bind(id).first<{ id: string; balance: number }>();
  if (!enabled && w && w.balance > 0) throw badRequest("ウォレットに残高があるため、お客様としての利用はやめられません。残高をなくしてからにしてください", "WALLET_NOT_EMPTY");
  const already = (u.customer_mode === 1) === enabled;
  const now = Date.now();
  await db.batch([
    db.prepare("UPDATE users SET customer_mode = ? WHERE id = ?").bind(enabled ? 1 : 0, id),
    ...(enabled && !w ? [await newWalletStmt(db, id, now)] : []),
    ...(enabled && profile?.choiceId ? [db.prepare("UPDATE users SET profile_choice_id = ?, profile_set_at = ?, profile_locked = ? WHERE id = ?").bind(profile.choiceId, now, profile.locked ? 1 : 0, id)] : []),
    ...(already && !profile?.choiceId ? [] : [auditStmt(db, { actor, action: enabled ? "user.customer_mode_on" : "user.customer_mode_off", targetType: "user", targetId: id, ...(profile?.choiceId ? { after: { choiceId: profile.choiceId, locked: profile.locked } } : {}) })]),
  ]);
  return !already;
}
