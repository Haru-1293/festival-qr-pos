import { auditStmt } from "./audit";
import type { AuthContext } from "../env";
import { forbidden, tooManyRequests } from "./errors";

/** PINを連続で間違えたら、カードを一定時間ロックする(画面側の回数制限だけに頼らず、サーバーで数える) */
export const PIN_MAX_FAILURES = 5;
export const PIN_LOCK_MS = 15 * 60_000;

export interface PinState {
  pin_failures: number;
  pin_locked_until: number | null;
}

/** ロック中なら 429(あと何分か付き) */
export function assertPinNotLocked(card: PinState, now: number): void {
  if (card.pin_locked_until !== null && card.pin_locked_until > now) {
    const wait = Math.ceil((card.pin_locked_until - now) / 60_000);
    throw tooManyRequests(`PINを間違えすぎたため、このカードはしばらく使えません(あと約${wait}分)。受付にご相談ください`, "PIN_LOCKED");
  }
}

/** PINが違ったとき: 回数を増やし(ロックが切れていれば数え直し)、上限でロックして、403/429 を投げる */
export async function failPin(db: D1Database, auth: AuthContext, cardId: string, card: PinState, now: number, audit: { action: string; targetType: string; targetId: string }): Promise<never> {
  const base = card.pin_locked_until !== null && card.pin_locked_until <= now ? 0 : card.pin_failures;
  const next = base + 1;
  const lock = next >= PIN_MAX_FAILURES;
  await db.batch([
    db.prepare("UPDATE cards SET pin_failures = ?, pin_locked_until = ? WHERE id = ?").bind(lock ? 0 : next, lock ? now + PIN_LOCK_MS : null, cardId),
    auditStmt(db, { actor: auth, ...audit, after: { failures: next, locked: lock } }),
  ]);
  if (lock) throw tooManyRequests(`PINを${PIN_MAX_FAILURES}回間違えたため、このカードを${PIN_LOCK_MS / 60_000}分間ロックしました。受付にご相談ください`, "PIN_LOCKED");
  throw forbidden(`PINが違います(あと${PIN_MAX_FAILURES - next}回でロックされます)`, "PIN_INVALID");
}

export async function clearPinFailures(db: D1Database, cardId: string, card: PinState): Promise<void> {
  if (card.pin_failures > 0 || card.pin_locked_until !== null) await db.prepare("UPDATE cards SET pin_failures = 0, pin_locked_until = NULL WHERE id = ?").bind(cardId).run();
}
