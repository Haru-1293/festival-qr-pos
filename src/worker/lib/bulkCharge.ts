import { z } from "zod";
import { cashToUnits } from "@shared/currency";
import type { AuthContext } from "../env";
import { auditStmt, auditStmtIfExists } from "./audit";
import { walletNotExpiredSql } from "./expiry";
import { newId } from "./ids";
import { getCurrency } from "./settings";

/**
 * 全体管理者による一括チャージ。学校が事前に集めたお金を、生徒のアカウントのウォレットに入れる、などに使う。
 * 受付の現金チャージとは別物で、現金の出入り(受付の締め)には含めない。台帳には CHARGE(ref_type=BULK_CHARGE)で残る。
 * 同じ「まとまり(batchId)」で同じ人に二重に入れないよう、台帳の idempotency_key(bulk:<batchId>:<ユーザー>)で守る。
 */
export const BULK_CHARGE_MAX_YEN = 1_000_000;
export const BULK_CHARGE_VALIDATE_MAX = 2000;
export const BULK_CHARGE_EXECUTE_MAX = 20;

export const bulkChargeRowSchema = z.object({
  line: z.number().int().min(1).max(1_000_000),
  /** メールアドレス / ログインID */
  loginId: z.string().trim().min(1).max(300),
  /** チャージする金額(円) */
  amount: z.number().int().min(1, "金額は1円以上にしてください").max(BULK_CHARGE_MAX_YEN, `1人あたり${BULK_CHARGE_MAX_YEN.toLocaleString()}円までです`),
});
export type BulkChargeRow = z.infer<typeof bulkChargeRowSchema>;

export interface BulkChargeResult {
  line: number;
  ok: boolean;
  error: string | null;
  nickname?: string;
  units?: number;
  balanceBefore?: number;
  balanceAfter?: number;
  /** すでに同じまとまりで入っていた(再送) */
  replayed?: boolean;
}

interface Target {
  user_id: string;
  nickname: string;
  login_id: string;
  wallet_id: string | null;
  balance: number | null;
  w_status: string | null;
  u_status: string;
  expires_at: number | null;
}

async function loadTargets(db: D1Database, loginIds: string[]): Promise<Map<string, Target>> {
  const map = new Map<string, Target>();
  for (let i = 0; i < loginIds.length; i += 80) {
    const part = loginIds.slice(i, i + 80);
    const { results } = await db
      .prepare(
        `SELECT u.id AS user_id, u.nickname, u.login_id, u.status AS u_status, w.id AS wallet_id, w.balance, w.status AS w_status, w.expires_at
           FROM users u LEFT JOIN wallets w ON w.owner_user_id = u.id
          WHERE u.login_id IN (${part.map(() => "?").join(",")}) AND (u.role = 'CUSTOMER' OR u.customer_mode = 1) AND u.status <> 'DELETED'`,
      )
      .bind(...part)
      .all<Target>();
    for (const r of results) map.set(r.login_id, r);
  }
  return map;
}

function problem(t: Target | undefined, now: number): string | null {
  if (!t) return "このアカウントは見つかりません(お客様、またはお客様としても使うアカウントではありません)";
  if (t.u_status !== "ACTIVE") return "このアカウントは停止中です";
  if (!t.wallet_id || t.w_status !== "ACTIVE") return "ウォレットが使えません";
  if (t.expires_at !== null && t.expires_at <= now) return "ウォレットの有効期限が切れています";
  return null;
}

/** 入れずに、全行を事前チェックする(アカウントがあるか・使えるか・金額・ファイル内の重複) */
export async function validateBulkCharge(db: D1Database, rows: BulkChargeRow[]): Promise<BulkChargeResult[]> {
  const currency = await getCurrency(db);
  const now = Date.now();
  const targets = await loadTargets(db, [...new Set(rows.map((r) => r.loginId))]);
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const t = targets.get(r.loginId);
    const p = problem(t, now);
    if (p) return { line: r.line, ok: false, error: p };
    const units = cashToUnits(r.amount, currency.yenPerUnit);
    if (units === null || units <= 0) return { line: r.line, ok: false, error: `${r.amount.toLocaleString()}円は換算できません(1${currency.shortName}=${currency.yenPerUnit}円)` };
    const first = seen.get(r.loginId);
    if (first !== undefined) return { line: r.line, ok: false, error: `${first}行目と重複しています` };
    seen.set(r.loginId, r.line);
    return { line: r.line, ok: true, error: null, nickname: t!.nickname, units, balanceBefore: t!.balance ?? 0, balanceAfter: (t!.balance ?? 0) + units };
  });
}

/** まとまりを作る(最初の呼び出しで。すでにあれば何もしない) */
export async function ensureBatch(db: D1Database, actor: AuthContext, batchId: string, label: string): Promise<void> {
  const res = await db.prepare("INSERT OR IGNORE INTO bulk_charge_batches (id, label, created_by, created_at) VALUES (?, ?, ?, ?)").bind(batchId, label, actor.userId, Date.now()).run();
  if ((res.meta.changes ?? 0) > 0) {
    await auditStmt(db, { actor, action: "bulk_charge.begin", targetType: "bulk_charge", targetId: batchId, after: { label } }).run();
  }
}

/** 行ごとに独立して入れる(失敗した行があっても、ほかの行は入る) */
export async function executeBulkCharge(db: D1Database, actor: AuthContext, batchId: string, label: string, rows: BulkChargeRow[]): Promise<BulkChargeResult[]> {
  const currency = await getCurrency(db);
  await ensureBatch(db, actor, batchId, label);
  const out: BulkChargeResult[] = [];
  for (const r of rows) {
    const now = Date.now();
    const t = (await loadTargets(db, [r.loginId])).get(r.loginId);
    const p = problem(t, now);
    if (p || !t) {
      out.push({ line: r.line, ok: false, error: p });
      continue;
    }
    const units = cashToUnits(r.amount, currency.yenPerUnit);
    if (units === null || units <= 0) {
      out.push({ line: r.line, ok: false, error: `${r.amount.toLocaleString()}円は換算できません` });
      continue;
    }
    const key = `bulk:${batchId}:${t.user_id}`;
    const ledgerId = newId();
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO wallet_ledger (id, wallet_id, kind, amount, balance_after, ref_type, ref_id, operator_user_id, reason, idempotency_key, created_at)
             SELECT ?, w.id, 'CHARGE', ?, w.balance + ?, 'BULK_CHARGE', ?, ?, ?, ?, ?
               FROM wallets w WHERE w.id = ? AND w.status = 'ACTIVE' AND ${walletNotExpiredSql(now)}
                AND EXISTS (SELECT 1 FROM users u WHERE u.id = w.owner_user_id AND u.status = 'ACTIVE')`,
          )
          .bind(ledgerId, units, units, batchId, actor.userId, label, key, now, t.wallet_id),
        db.prepare("UPDATE wallets SET balance = (SELECT balance_after FROM wallet_ledger WHERE id = ?) WHERE id = ? AND EXISTS (SELECT 1 FROM wallet_ledger WHERE id = ?)").bind(ledgerId, t.wallet_id, ledgerId),
        auditStmtIfExists(db, { actor, action: "bulk_charge.charge", targetType: "wallet", targetId: t.wallet_id!, after: { batchId, ledgerId, units, yen: r.amount, userId: t.user_id } }, "SELECT 1 FROM wallet_ledger WHERE id = ?", [ledgerId]),
      ]);
      const after = await db.prepare("SELECT balance_after FROM wallet_ledger WHERE id = ?").bind(ledgerId).first<{ balance_after: number }>();
      if (!after) {
        out.push({ line: r.line, ok: false, error: "入れられませんでした(ウォレットの状態が変わりました)" });
        continue;
      }
      out.push({ line: r.line, ok: true, error: null, nickname: t.nickname, units, balanceAfter: after.balance_after });
    } catch (e) {
      if (e instanceof Error && e.message.includes("UNIQUE constraint failed")) {
        const done = await db.prepare("SELECT amount, balance_after FROM wallet_ledger WHERE idempotency_key = ?").bind(key).first<{ amount: number; balance_after: number }>();
        out.push({ line: r.line, ok: true, error: null, nickname: t.nickname, units: done?.amount, balanceAfter: done?.balance_after, replayed: true });
      } else {
        out.push({ line: r.line, ok: false, error: "入れられませんでした" });
      }
    }
  }
  return out;
}
