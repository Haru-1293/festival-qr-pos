import { tooManyRequests } from "./errors";

/**
 * アカウントごとのパスワード総当たり対策。bot対策(Turnstile)の設定にかかわらず常に効く。
 * - 実在するアカウントの失敗だけを数える(でたらめなIDで表を膨らませない)
 * - 15分に30回失敗したら、そのアカウントのログインを15分止める(本人でも。正しいパスワードでも通さない)
 * - 当日の運営が締め出されないよう、上限は高めにしてある(普通に間違える回数では届かない)。IPでは縛らない(会場の回線は共有のため)
 */
export const ACCOUNT_MAX_FAILURES = 30;
export const ACCOUNT_WINDOW_MS = 15 * 60_000;
const key = (userId: string) => `acct:${userId}`;

export async function assertAccountNotBlocked(db: D1Database, userId: string): Promise<void> {
  const r = await db.prepare("SELECT attempts, window_start FROM login_failures WHERE key = ?").bind(key(userId)).first<{ attempts: number; window_start: number }>();
  if (!r) return;
  const now = Date.now();
  if (now - r.window_start < ACCOUNT_WINDOW_MS && r.attempts >= ACCOUNT_MAX_FAILURES) {
    const wait = Math.ceil((r.window_start + ACCOUNT_WINDOW_MS - now) / 60_000);
    throw tooManyRequests(`このアカウントはログインの失敗が続いたため、しばらく使えません(あと約${wait}分)`, "ACCOUNT_LOCKED");
  }
}

export async function recordAccountFailure(db: D1Database, userId: string): Promise<void> {
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO login_failures (key, attempts, window_start) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         attempts = CASE WHEN ? - window_start >= ? THEN 1 ELSE attempts + 1 END,
         window_start = CASE WHEN ? - window_start >= ? THEN ? ELSE window_start END`,
    )
    .bind(key(userId), now, now, ACCOUNT_WINDOW_MS, now, ACCOUNT_WINDOW_MS, now)
    .run();
}

export async function clearAccountFailures(db: D1Database, userId: string): Promise<void> {
  await db.prepare("DELETE FROM login_failures WHERE key = ?").bind(key(userId)).run();
}
