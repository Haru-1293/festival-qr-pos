import { z } from "zod";
import type { AuthContext } from "../env";
import { auditStmt } from "./audit";
import { hashPassword } from "./crypto";
import { DEFAULT_EXPIRY_POLICY, getExpiryPolicy, resolveExpiry } from "./expiry";
import { capByGlobal } from "./globalExpiry";
import { newId } from "./ids";
import { emailSchema, nicknameSchema, passwordSchema, staffLoginIdSchema } from "./validation";

/** CSVでまとめて登録できるアカウント種別(全体管理者は、安全のため対象外) */
export const BULK_KINDS = ["CLERK", "SHOP_MANAGER", "RECEPTION", "CUSTOMER"] as const;
export type BulkKind = (typeof BULK_KINDS)[number];
export const BULK_VALIDATE_MAX = 1000;
export const BULK_EXECUTE_MAX = 20;

export const bulkRowSchema = z.object({
  line: z.number().int().min(1).max(1_000_000),
  loginId: z.string().max(300),
  password: z.string().max(300),
  nickname: z.string().max(300),
});
export type BulkRow = z.infer<typeof bulkRowSchema>;

export interface BulkResult {
  line: number;
  ok: boolean;
  error: string | null;
}

interface Normalized {
  loginId: string;
  password: string;
  nickname: string;
}

/** 1行の形式チェック(顧客はメールアドレス、それ以外はログインID)。問題があれば、理由を返す */
export function normalizeRow(kind: BulkKind, r: BulkRow): Normalized | string {
  const id = (kind === "CUSTOMER" ? emailSchema : staffLoginIdSchema).safeParse(r.loginId);
  if (!id.success) return id.error.issues[0]?.message ?? "ログインIDが正しくありません";
  const pw = passwordSchema.safeParse(r.password);
  if (!pw.success) return pw.error.issues[0]?.message ?? "パスワードが正しくありません";
  const nn = nicknameSchema.safeParse(r.nickname);
  if (!nn.success) return nn.error.issues[0]?.message ?? "ニックネームが正しくありません";
  return { loginId: id.data, password: pw.data, nickname: nn.data };
}

/** すでに登録されているログインIDを調べる(D1 の変数の上限に収まるよう、まとめて問い合わせる) */
export async function existingLoginIds(db: D1Database, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const { results } = await db.prepare(`SELECT login_id FROM users WHERE login_id IN (${part.map(() => "?").join(",")})`).bind(...part).all<{ login_id: string }>();
    for (const r of results) found.add(r.login_id);
  }
  return found;
}

/** 登録せずに、全行を事前チェックする(形式・ファイル内の重複・登録済み)。行の順に結果を返す */
export async function validateBulk(db: D1Database, kind: BulkKind, rows: BulkRow[]): Promise<BulkResult[]> {
  const norm = rows.map((r) => normalizeRow(kind, r));
  const ids = norm.filter((n): n is Normalized => typeof n !== "string").map((n) => n.loginId);
  const existing = await existingLoginIds(db, [...new Set(ids)]);
  const seen = new Map<string, number>();
  return rows.map((r, i) => {
    const n = norm[i];
    if (typeof n === "string") return { line: r.line, ok: false, error: n };
    if (existing.has(n.loginId)) return { line: r.line, ok: false, error: `${kind === "CUSTOMER" ? "このメールアドレス" : "このログインID"}はすでに登録されています` };
    const first = seen.get(n.loginId);
    if (first !== undefined) return { line: r.line, ok: false, error: `${first}行目と重複しています` };
    seen.set(n.loginId, r.line);
    return { line: r.line, ok: true, error: null };
  });
}

/** 1人を登録する(行ごとに独立。失敗しても、ほかの行には影響しない) */
export async function createBulkUser(db: D1Database, actor: AuthContext, kind: BulkKind, shopId: string | null, row: BulkRow): Promise<BulkResult> {
  const n = normalizeRow(kind, row);
  if (typeof n === "string") return { line: row.line, ok: false, error: n };
  const id = newId();
  const now = Date.now();
  const passwordHash = await hashPassword(n.password);
  try {
    const audit = auditStmt(db, { actor, action: "user.create", targetType: "user", targetId: id, after: { role: kind, loginId: n.loginId, nickname: n.nickname, shopId, bulk: true } });
    if (kind === "CUSTOMER") {
      const baseExpiry = resolveExpiry(await getExpiryPolicy(db), now) ?? resolveExpiry(DEFAULT_EXPIRY_POLICY, now)!;
      const walletExpiresAt = await capByGlobal(db, baseExpiry, now);
      await db.batch([
        db.prepare("INSERT INTO users (id, role, login_id, password_hash, nickname, status, created_at, created_by) VALUES (?, 'CUSTOMER', ?, ?, ?, 'ACTIVE', ?, ?)").bind(id, n.loginId, passwordHash, n.nickname, now, actor.userId),
        db.prepare("INSERT INTO wallets (id, owner_user_id, balance, status, expires_at, created_at) VALUES (?, ?, 0, 'ACTIVE', ?, ?)").bind(newId(), id, walletExpiresAt, now),
        audit,
      ]);
    } else {
      await db.batch([
        db.prepare("INSERT INTO users (id, role, login_id, password_hash, nickname, shop_id, status, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)").bind(id, kind, n.loginId, passwordHash, n.nickname, kind === "RECEPTION" ? null : shopId, now, actor.userId),
        audit,
      ]);
    }
    return { line: row.line, ok: true, error: null };
  } catch (e) {
    if (String(e).includes("users.login_id")) return { line: row.line, ok: false, error: "すでに登録されています" };
    return { line: row.line, ok: false, error: "登録に失敗しました" };
  }
}
