// 試験用の疑似プッシュサービス。受け取った通知を、購読者の秘密鍵で復号し、VAPID署名も検証して out.jsonl に書く。
// 使い方: node scripts/fake-push-service.mjs <port> <outdir>   (<outdir>/keys.json に購読者の鍵を書く)
import { webcrypto as crypto } from "node:crypto";
import { createServer } from "node:http";
import { appendFileSync, writeFileSync } from "node:fs";

const [port, dir] = [Number(process.argv[2]), process.argv[3]];
const b64u = (u) => Buffer.from(u).toString("base64url");
const fromB64u = (s) => new Uint8Array(Buffer.from(s, "base64url"));
const cat = (...a) => Buffer.concat(a.map((x) => Buffer.from(x)));
const enc = new TextEncoder();

const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const uaPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
const authSecret = crypto.getRandomValues(new Uint8Array(16));
writeFileSync(`${dir}/keys.json`, JSON.stringify({ p256dh: b64u(uaPub), auth: b64u(authSecret) }));

async function hkdf(salt, ikm, info, n) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, n * 8));
}

async function decrypt(buf) {
  const salt = buf.subarray(0, 16);
  const idlen = buf[20];
  const asPub = buf.subarray(21, 21 + idlen);
  const ct = buf.subarray(21 + idlen);
  const asKey = await crypto.subtle.importKey("raw", asPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, pair.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, cat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const pt = Buffer.from(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ct));
  if (pt[pt.length - 1] !== 2) throw new Error("padding delimiter");
  return pt.subarray(0, pt.length - 1).toString("utf8");
}

async function verifyVapid(h, origin) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(h ?? "");
  if (!m) return false;
  const [head, claims, sig] = m[1].split(".");
  const c = JSON.parse(Buffer.from(claims, "base64url").toString());
  if (c.aud !== origin || c.exp < Date.now() / 1000 || !c.sub) return false;
  const key = await crypto.subtle.importKey("raw", fromB64u(m[2]), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromB64u(sig), enc.encode(`${head}.${claims}`));
}

createServer((req, res) => {
  const chunks = [];
  req.on("data", (d) => chunks.push(d));
  req.on("end", async () => {
    if (req.url.startsWith("/gone")) {
      appendFileSync(`${dir}/out.jsonl`, JSON.stringify({ path: req.url, gone: true }) + "\n");
      res.writeHead(410).end();
      return;
    }
    try {
      const body = JSON.parse(await decrypt(Buffer.concat(chunks)));
      const vapid = await verifyVapid(req.headers.authorization, `http://127.0.0.1:${port}`);
      appendFileSync(`${dir}/out.jsonl`, JSON.stringify({ path: req.url, body, vapid, k: /k=(.+)$/.exec(req.headers.authorization)?.[1], enc: req.headers["content-encoding"] }) + "\n");
      res.writeHead(201).end();
    } catch (e) {
      appendFileSync(`${dir}/out.jsonl`, JSON.stringify({ path: req.url, error: String(e) }) + "\n");
      res.writeHead(400).end();
    }
  });
}).listen(port, "127.0.0.1");
