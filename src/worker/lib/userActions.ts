import type { AuthContext } from "../env";
import { auditStmtIfExists } from "./audit";
import { badRequest, forbidden, notFound } from "./errors";
import { CUSTOMER_MODE_ROLES, canManageUser, type Target } from "./userPermission";
import { setCustomerMode } from "./users";

/** アカウントの削除(退会と同じ扱い: 履歴・監査は残し、ログインとウォレットの利用を止める)。ウォレットの残高が0のときだけ */
export async function deleteUserAccount(db: D1Database, actor: AuthContext, t: Target): Promise<void> {
  if (!canManageUser(actor, t, "delete")) throw forbidden("このアカウントは削除できません");
  const now = Date.now();
  const res = await db
    .prepare(
      `UPDATE users SET status = 'DELETED', deleted_at = ?, ga_client_id = NULL, ga_session_id = NULL
        WHERE id = ? AND status <> 'DELETED'
          AND NOT EXISTS (SELECT 1 FROM wallets w WHERE w.owner_user_id = users.id AND w.balance <> 0)`,
    )
    .bind(now, t.id)
    .run();
  if (res.meta.changes !== 1) throw badRequest("ウォレットに残高があるため削除できません。残高を0にしてからにしてください", "BALANCE_NOT_ZERO");
  const doneSelect = "SELECT 1 FROM users WHERE id = ? AND status = 'DELETED' AND deleted_at = ?";
  await db.batch([
    db.prepare(`UPDATE wallets SET status = 'CLOSED' WHERE owner_user_id = ? AND EXISTS (${doneSelect})`).bind(t.id, t.id, now),
    db.prepare("UPDATE pay_qr_tokens SET invalidated_at = ? WHERE wallet_id IN (SELECT id FROM wallets WHERE owner_user_id = ?) AND consumed_at IS NULL AND invalidated_at IS NULL").bind(now, t.id),
    db.prepare("UPDATE reception_login_qrs SET revoked_at = ?, revoked_by = ?, revoke_reason = 'アカウント削除' WHERE user_id = ? AND revoked_at IS NULL").bind(now, actor.userId, t.id),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(t.id),
    auditStmtIfExists(db, { actor, action: "user.delete", targetType: "user", targetId: t.id, before: { role: t.role } }, doneSelect, [t.id, now]),
  ]);
}

export type BulkAction = "customerOn" | "customerOff" | "delete";
export const BULK_ACTION_MAX = 50;

/** 選んだアカウントへの一括操作。権限のない人・できない人は飛ばして、理由を返す(1人の失敗で止めない) */
export async function bulkUserAction(
  db: D1Database,
  actor: AuthContext,
  ids: string[],
  action: BulkAction,
  opts: { shopId?: string } = {},
): Promise<{ done: number; skipped: { id: string; nickname: string; reason: string }[] }> {
  const uniq = [...new Set(ids)];
  const rows = (
    await db
      .prepare(`SELECT id, role, COALESCE(shop_id, extra_shop_id) AS shop_id, nickname, extra_roles, customer_mode FROM users WHERE id IN (${uniq.map(() => "?").join(",")}) AND status <> 'DELETED'`)
      .bind(...uniq)
      .all<Target & { nickname: string }>()
  ).results;
  const byId = new Map(rows.map((r) => [r.id, r]));
  let done = 0;
  const skipped: { id: string; nickname: string; reason: string }[] = [];
  for (const id of uniq) {
    const t = byId.get(id);
    if (!t) {
      skipped.push({ id, nickname: "(見つかりません)", reason: "すでに削除されています" });
      continue;
    }
    try {
      if (opts.shopId && t.shop_id !== opts.shopId) throw notFound("この店舗のスタッフではありません");
      if (action === "delete") {
        await deleteUserAccount(db, actor, t);
        done++;
      } else {
        if (!CUSTOMER_MODE_ROLES.includes(t.role)) throw badRequest("お客様のアカウントには設定できません");
        if (await setCustomerMode(db, actor, id, action === "customerOn")) done++;
      }
    } catch (e) {
      skipped.push({ id, nickname: t.nickname, reason: e instanceof Error ? e.message : "できませんでした" });
    }
  }
  return { done, skipped };
}
