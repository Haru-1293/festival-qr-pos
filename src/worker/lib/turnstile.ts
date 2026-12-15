import type { Context } from "hono";
import type { AppEnv, Bindings } from "../env";
import { ApiError, badRequest, forbidden } from "./errors";
import { getSetting, SETTING_KEYS } from "./settings";
import { openText, sealText, vaultSecret } from "./vault";

/**
 * Cloudflare Turnstile(botの排除)。ログイン・QRログイン・新規登録の前に、画面の確認(ウィジェット)の結果を検証する。
 * 全体管理者が、サイトキー(公開)とシークレットキー(非公開)を設定して、オンにする。
 */
export interface TurnstileConfig {
  enabled: boolean;
  siteKey: string | null;
}
export const SITE_KEY_RE = /^[0-9A-Za-z_-]{8,80}$/;
const DEFAULT_VERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

interface Stored {
  enabled?: boolean;
  siteKey?: string | null;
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
  return { enabled: v?.enabled === true && siteKey !== null && secret !== null, siteKey };
}

/** 管理画面用: 保存してある値(オンかどうかは、そろっていなくても保存した通り) */
export async function getTurnstileAdmin(env: Pick<Bindings, "DB" | "PIN_PEPPER">) {
  const v = await getSetting<Stored | null>(env.DB, SETTING_KEYS.turnstile, null);
  return { enabled: v?.enabled === true, siteKey: v?.siteKey ?? null, hasSecret: (await getTurnstileSecret(env)) !== null };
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
