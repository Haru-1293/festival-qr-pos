import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../env";
import { tooManyRequests } from "./errors";
import { getLoginLimit } from "./settings";

const COOKIE = "login_rl";

/**
 * 顧客ログインの試行回数の制限(cookie ごと)。
 *  - ブラウザに配った識別子(cookie)ごとに、失敗した回数を数える。回数と時間は全体管理者が設定する(回数0なら制限なし)
 *  - cookie を消すと数え直しになる(IPなどでは縛らない。端末を共有する会場で、無関係な人が巻き込まれないため)
 *  - 店員・受付・店舗責任者・運営のログインには適用しない(当日の運営が締め出されないように)
 */
export interface LimitState {
  key: string;
  max: number;
  windowMs: number;
}

export async function loadLimitState(c: Context<AppEnv>): Promise<LimitState | null> {
  const { maxAttempts, windowSeconds } = await getLoginLimit(c.env.DB);
  if (maxAttempts <= 0) return null;
  let key = getCookie(c, COOKIE);
  if (!key || !/^[a-f0-9]{32}$/.test(key)) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    setCookie(c, COOKIE, key, { httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", path: "/api/auth", maxAge: 86_400 });
  }
  return { key, max: maxAttempts, windowMs: windowSeconds * 1000 };
}

/** 上限に達していたら 429 を投げる(待ち時間つき) */
export async function assertNotLimited(db: D1Database, st: LimitState | null): Promise<void> {
  if (!st) return;
  const row = await db.prepare("SELECT attempts, window_start FROM login_throttle WHERE key = ?").bind(st.key).first<{ attempts: number; window_start: number }>();
  if (!row) return;
  const now = Date.now();
  if (now - row.window_start >= st.windowMs) return;
  if (row.attempts >= st.max) {
    const wait = Math.ceil((row.window_start + st.windowMs - now) / 60_000);
    throw tooManyRequests(`ログインの失敗が続いたため、しばらくお待ちください(あと約${wait}分)`, "LOGIN_RATE_LIMITED");
  }
}

export async function recordFailure(db: D1Database, st: LimitState | null): Promise<void> {
  if (!st) return;
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO login_throttle (key, attempts, window_start) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         attempts = CASE WHEN ? - window_start >= ? THEN 1 ELSE attempts + 1 END,
         window_start = CASE WHEN ? - window_start >= ? THEN ? ELSE window_start END`,
    )
    .bind(st.key, now, now, st.windowMs, now, st.windowMs, now)
    .run();
  // 古い記録を掃除する(ときどき)
  if (Math.random() < 0.05) await db.prepare("DELETE FROM login_throttle WHERE window_start < ?").bind(now - 86_400_000).run();
}

export async function clearFailures(db: D1Database, st: LimitState | null): Promise<void> {
  if (st) await db.prepare("DELETE FROM login_throttle WHERE key = ?").bind(st.key).run();
}
