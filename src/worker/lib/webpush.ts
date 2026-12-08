import type { Bindings } from "../env";
import { fromBase64Url, toBase64Url } from "./crypto";
import { getSetting } from "./settings";
import { openText, sealText, vaultSecret } from "./vault";
import { callLabelSql } from "./callno";

/**
 * Web Push(RFC 8030 / VAPID RFC 8292 / 暗号化 RFC 8291 aes128gcm)。外部ライブラリなしで WebCrypto だけで実装する。
 * VAPID鍵は初回の送信・購読時に自動で作り、設定テーブルに保存する(秘密鍵は PIN_PEPPER があれば暗号化して保存)。
 */
const enc = new TextEncoder();
const VAPID_KEY = "push.vapid";

interface StoredVapid {
  publicKey: string; // 65バイトの非圧縮点(Base64URL)
  privateKey: string; // JWK(JSON)。sealed=true のときは暗号化済み
  sealed: boolean;
}

export interface Vapid {
  publicKey: string;
  signKey: CryptoKey;
}

async function importPrivate(jwkJson: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", JSON.parse(jwkJson) as JsonWebKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

export async function getVapid(env: Bindings): Promise<Vapid> {
  const db = env.DB;
  const secret = vaultSecret(env);
  const saved = await getSetting<StoredVapid | null>(db, VAPID_KEY, null);
  if (saved) {
    const jwk = saved.sealed ? await openText(secret, saved.privateKey) : saved.privateKey;
    if (jwk) return { publicKey: saved.publicKey, signKey: await importPrivate(jwk) };
    // 秘密値が変わって復号できない → 作り直す(既存の購読は無効になり、端末側で再登録される)
    await db.prepare("DELETE FROM push_subscriptions").run();
  }
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const publicKey = toBase64Url(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  const jwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
  const sealed = await sealText(secret, jwk);
  const value: StoredVapid = { publicKey, privateKey: sealed ?? jwk, sealed: sealed !== null };
  // 同時に作られても、先に保存された鍵を採用する
  await db.prepare("INSERT OR IGNORE INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, NULL)").bind(VAPID_KEY, JSON.stringify(value), Date.now()).run();
  const again = await getSetting<StoredVapid>(db, VAPID_KEY, value);
  if (again.publicKey !== publicKey) return getVapid(env);
  return { publicKey, signKey: await importPrivate(jwk) };
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}

const concat = (...a: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};

/** RFC 8291: 本文を購読者の公開鍵(p256dh)と認証秘密(auth)で暗号化する */
export async function encryptPayload(payload: Uint8Array, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPublic = fromBase64Url(p256dh);
  const authSecret = fromBase64Url(auth);
  const eph = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", eph.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm, eph.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, body);
}

async function vapidJwt(vapid: Vapid, endpoint: string, subject: string): Promise<string> {
  const part = (o: unknown) => toBase64Url(enc.encode(JSON.stringify(o)));
  const input = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, vapid.signKey, enc.encode(input)));
  return `${input}.${toBase64Url(sig)}`;
}

export interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/** 送信先として許す endpoint。https のみ(試験用に PUSH_ALLOW_INSECURE=1 のときだけ http も可) */
export function isAllowedEndpoint(env: Bindings, endpoint: string): boolean {
  if (endpoint.length > 2048) return false;
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (env.PUSH_ALLOW_INSECURE === "1") return u.protocol === "https:" || u.protocol === "http:";
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const h = u.hostname;
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^[\d.]+$/.test(h) || h.includes(":")) return false;
  return true;
}

/** 1端末へ送る。購読が失効(404/410)していたら表から消す。送れたら true */
export async function sendPush(env: Bindings, vapid: Vapid, sub: PushSubscriptionRow, msg: PushMessage, origin: string): Promise<boolean> {
  try {
    const body = await encryptPayload(enc.encode(JSON.stringify(msg)), sub.p256dh, sub.auth);
    const jwt = await vapidJwt(vapid, sub.endpoint, origin);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "1800",
        Urgency: "high",
      },
      body,
    });
    if (res.status === 404 || res.status === 410) {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(sub.id).run();
      return false;
    }
    return res.ok;
  } catch (e) {
    console.error("push send failed", e instanceof Error ? e.message : e);
    return false;
  }
}

/** 注文が「呼び出し(提供可能)」になったとき、その注文のお客様の端末へ通知する。店舗が通知をオフなら何もしない */
export async function notifyOrderReady(env: Bindings, shopId: string, orderId: string, origin: string): Promise<void> {
  try {
    const db = env.DB;
    const row = await db
      .prepare(
        `SELECT w.owner_user_id AS user_id, s.display_name, s.use_push, ${callLabelSql("t")} AS label
           FROM orders o JOIN wallets w ON w.id = o.wallet_id JOIN shops s ON s.id = o.shop_id JOIN order_tracking t ON t.order_id = o.id
          WHERE o.id = ? AND o.shop_id = ?`,
      )
      .bind(orderId, shopId)
      .first<{ user_id: string | null; display_name: string; use_push: number; label: string | null }>();
    if (!row || row.use_push !== 1 || !row.user_id) return;
    const { results } = await db.prepare("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?").bind(row.user_id).all<PushSubscriptionRow>();
    if (results.length === 0) return;
    const vapid = await getVapid(env);
    const msg: PushMessage = {
      title: `${row.display_name}: できあがりました`,
      body: row.label ? `呼び出し番号 ${row.label} の商品をお受け取りください` : "ご注文の商品をお受け取りください",
      url: "/my",
      tag: `order-${orderId}`,
    };
    await Promise.all(results.map((s) => sendPush(env, vapid, s, msg, origin)));
  } catch (e) {
    console.error("notifyOrderReady failed", e instanceof Error ? e.message : e);
  }
}

