import type { Context } from "hono";
import type { AppEnv, Bindings } from "../env";
import { ApiError, badRequest, forbidden } from "./errors";
import { getSetting, SETTING_KEYS } from "./settings";
import { openText, sealText, vaultSecret } from "./vault";

/**
 * Cloudflare Turnstile(botの排除)。ログイン・QRログイン・新規登録の前に、画面の確認(ウィジェット)の結果を検証する。
 * 全体管理者が、サイトキー(公開)とシークレットキー(非公開)を設定して、オンにする。
 */
export type LoginMode = "always" | "onFailure";
export interface TurnstileConfig {
  enabled: boolean;
  siteKey: string | null;
  /** パスワードのログインでの出し方: 毎回 / 失敗が続いたときだけ(既定)。QRログインと新規登録は常に確認 */
  loginMode: LoginMode;
}
/** 「失敗が続いた」とみなす回数と、数える時間 */
export const FAIL_THRESHOLD = 3;
export const FAIL_WINDOW_MS = 15 * 60_000;
export const SITE_KEY_RE = /^[0-9A-Za-z_-]{8,80}$/;
const DEFAULT_VERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

interface Stored {
  enabled?: boolean;
  siteKey?: string | null;
  loginMode?: LoginMode;
}
interface StoredSecret {
  value: string;
  sealed: boolean;
}

export async function getTurnstileSecret(env: Pick<Bindings, "DB" | "PIN_PEPPER">): Promise<string | null> {
  const saved = await getSetting<StoredSecret | null>(env.DB, SETTING_KEYS.turnstileSecret, null);
  if (!saved?.value) return null;
  return saved.sealed ? openText(vaultSecret(env), saved.value) : saved.value;
}
export async function sealTurnstileSecret(env: Pick<Bindings, "PIN_PEPPER">, secret: string): Promise<StoredSecret> {
  const sealed = await sealText(vaultSecret(env), secret);
  return { value: sealed ?? secret, sealed: sealed !== null };
}

/** 設定(オンで、サイトキーとシークレットがそろっているときだけ有効) */
export async function getTurnstile(env: Pick<Bindings, "DB" | "PIN_PEPPER">): Promise<TurnstileConfig> {
  const v = await getSetting<Stored | null>(env.DB, SETTING_KEYS.turnstile, null);
  const siteKey = typeof v?.siteKey === "string" && SITE_KEY_RE.test(v.siteKey) ? v.siteKey : null;
  const secret = siteKey ? await getTurnstileSecret(env) : null;
  return { enabled: v?.enabled === true && siteKey !== null && secret !== null, siteKey, loginMode: v?.loginMode === "always" ? "always" : "onFailure" };
}

/** 管理画面用: 保存してある値(オンかどうかは、そろっていなくても保存した通り) */
export async function getTurnstileAdmin(env: Pick<Bindings, "DB" | "PIN_PEPPER">) {
  const v = await getSetting<Stored | null>(env.DB, SETTING_KEYS.turnstile, null);
  return { enabled: v?.enabled === true, siteKey: v?.siteKey ?? null, loginMode: (v?.loginMode === "always" ? "always" : "onFailure") as LoginMode, hasSecret: (await getTurnstileSecret(env)) !== null };
}

/** 画面の確認のトークンを検証する。オフなら何もしない。環境変数 TURNSTILE_DISABLE=1 で、設定を無視して止められる(設定を間違えて入れなくなったとき用) */
export async function assertTurnstile(c: Context<AppEnv>): Promise<void> {
  if (c.env.TURNSTILE_DISABLE === "1") return;
  const cfg = await getTurnstile(c.env);
  if (!cfg.enabled) return;
  const token = c.req.header("x-turnstile-token")?.trim();
  if (!token || token.length > 2048) throw badRequest("「私はロボットではありません」の確認が必要です", "TURNSTILE_REQUIRED");
  const secret = await getTurnstileSecret(c.env);
  const form = new URLSearchParams({ secret: secret!, response: token });
  const ip = c.req.header("cf-connecting-ip");
  if (ip) form.set("remoteip", ip);
  let ok = false;
  try {
    const r = await fetch(c.env.TURNSTILE_VERIFY_URL || DEFAULT_VERIFY, { method: "POST", body: form });
    if (r.status >= 500) throw new Error(`siteverify ${r.status}`);
    ok = r.ok && ((await r.json().catch(() => ({}))) as { success?: boolean }).success === true;
  } catch (e) {
    console.error("turnstile verify failed", e instanceof Error ? e.message : e);
    throw new ApiError(503, "BOT_CHECK_UNAVAILABLE", "確認のサービスに接続できませんでした。少し待ってからやり直してください");
  }
  if (!ok) throw forbidden("ロボットでないことを確認できませんでした。確認をやり直してください", "TURNSTILE_FAILED");
}

/** ルートの前に差し込む */
export const turnstileGuard = async (c: Context<AppEnv>, next: () => Promise<void>) => {
  await assertTurnstile(c);
  await next();
};

// ---------- パスワードのログイン: 失敗が続いたときだけ確認を出す ----------
function failKeys(c: Context<AppEnv>, loginId: string): string[] {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  return [`ip:${ip}`, `id:${loginId.trim().toLowerCase().slice(0, 200)}`];
}

async function challengeNeeded(db: D1Database, keys: string[]): Promise<boolean> {
  const now = Date.now();
  const rows = await db
    .prepare(`SELECT attempts, window_start FROM login_failures WHERE key IN (${keys.map(() => "?").join(",")})`)
    .bind(...keys)
    .all<{ attempts: number; window_start: number }>();
  return rows.results.some((r) => now - r.window_start < FAIL_WINDOW_MS && r.attempts >= FAIL_THRESHOLD);
}

/** ログイン失敗を数える(確認が「失敗時のみ」のときだけ呼ぶ) */
export async function recordLoginFailure(c: Context<AppEnv>, loginId: string): Promise<void> {
  if (c.env.TURNSTILE_DISABLE === "1") return;
  const cfg = await getTurnstile(c.env);
  if (!cfg.enabled || cfg.loginMode !== "onFailure") return;
  const now = Date.now();
  const stmts = failKeys(c, loginId).map((k) =>
    c.env.DB.prepare(
      `INSERT INTO login_failures (key, attempts, window_start) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         attempts = CASE WHEN ? - window_start >= ? THEN 1 ELSE attempts + 1 END,
         window_start = CASE WHEN ? - window_start >= ? THEN ? ELSE window_start END`,
    ).bind(k, now, now, FAIL_WINDOW_MS, now, FAIL_WINDOW_MS, now),
  );
  stmts.push(c.env.DB.prepare("DELETE FROM login_failures WHERE window_start < ?").bind(now - 86_400_000));
  await c.env.DB.batch(stmts);
}

/** ログインに成功したら、そのIDの数えを戻す(IPの数えは時間で消える) */
export async function clearLoginFailures(c: Context<AppEnv>, loginId: string): Promise<void> {
  const cfg = await getTurnstile(c.env);
  if (!cfg.enabled || cfg.loginMode !== "onFailure") return;
  await c.env.DB.prepare("DELETE FROM login_failures WHERE key = ?").bind(failKeys(c, loginId)[1]).run();
}

/** パスワードのログイン用: 毎回 or 失敗が続いたときだけ確認する */
export const loginTurnstileGuard = async (c: Context<AppEnv>, next: () => Promise<void>) => {
  if (c.env.TURNSTILE_DISABLE !== "1") {
    const cfg = await getTurnstile(c.env);
    if (cfg.enabled) {
      if (cfg.loginMode === "always") await assertTurnstile(c);
      else {
        const body = (await c.req.json().catch(() => null)) as { loginId?: unknown } | null;
        const loginId = typeof body?.loginId === "string" ? body.loginId : "";
        if (await challengeNeeded(c.env.DB, failKeys(c, loginId))) await assertTurnstile(c);
      }
    }
  }
  await next();
};
