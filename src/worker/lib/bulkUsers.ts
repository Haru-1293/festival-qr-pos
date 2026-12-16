import { z } from "zod";
import type { AuthContext } from "../env";
import { auditStmt } from "./audit";
import { hashPassword } from "./crypto";
import { newId } from "./ids";
import { newWalletStmt } from "./users";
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
  /** 店舗(店舗名・表示名・IDのどれか)。空なら画面で選んだ店舗を使う。店員・店舗責任者だけが使う */
  shop: z.string().max(300).default(""),
});
export type BulkRow = z.infer<typeof bulkRowSchema>;

export interface BulkResult {
  line: number;
  ok: boolean;
  error: string | null;
  /** 登録先になる店舗(店員・店舗責任者のとき) */
  shopId?: string | null;
  shopName?: string | null;
}

export interface BulkShop {
  id: string;
  name: string;
  displayName: string;
}
export interface BulkScope {
  /** 画面で選んだ店舗(CSVの店舗列が空の行に使う) */
  defaultShopId?: string | null;
  /** 店舗責任者の登録: 自分の店舗に固定し、CSVの店舗列は無視する */
  forcedShopId?: string | null;
  /** お客様の一括登録: 全員に付ける属性(生徒など。「一括登録だけ」の選択肢もここでだけ付けられる) */
  profileChoiceId?: string | null;
  /** 属性を本人が変えられないようにする(全体管理者だけが指定できる) */
  profileLocked?: boolean;
  /** 店員・店舗責任者の登録: お客様(ウォレット・マイページ)としても使うアカウントにする */
  alsoCustomer?: boolean;
}

export async function loadShops(db: D1Database): Promise<BulkShop[]> {
  const { results } = await db.prepare("SELECT id, name, display_name FROM shops WHERE status <> 'DELETED'").all<{ id: string; name: string; display_name: string }>();
  return results.map((r) => ({ id: r.id, name: r.name, displayName: r.display_name }));
}

/** 店舗の文字(ID・店舗名・表示名)から店舗を1つに決める。見つからない・複数あるときは理由を返す */
export function resolveShop(shops: BulkShop[], row: BulkRow, scope: BulkScope): BulkShop | string {
  const text = scope.forcedShopId ? scope.forcedShopId : row.shop.trim() || scope.defaultShopId || "";
  if (!text) return "店舗が指定されていません(CSVの4列目か、画面の店舗で指定してください)";
  const byId = shops.find((s) => s.id === text);
  if (byId) return byId;
  const t = text.normalize("NFKC").toLowerCase();
  const hits = shops.filter((s) => s.name.normalize("NFKC").toLowerCase() === t || s.displayName.normalize("NFKC").toLowerCase() === t);
  if (hits.length === 1) return hits[0];
  return hits.length > 1 ? `店舗「${text}」が複数あります。店舗IDで指定してください` : `店舗「${text}」が見つかりません`;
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
export async function validateBulk(db: D1Database, kind: BulkKind, rows: BulkRow[], scope: BulkScope = {}): Promise<BulkResult[]> {
  const needShop = kind === "CLERK" || kind === "SHOP_MANAGER";
  const shops = needShop ? await loadShops(db) : [];
  const norm = rows.map((r) => normalizeRow(kind, r));
  const ids = norm.filter((n): n is Normalized => typeof n !== "string").map((n) => n.loginId);
  const existing = await existingLoginIds(db, [...new Set(ids)]);
  const seen = new Map<string, number>();
  return rows.map((r, i) => {
    const n = norm[i];
    if (typeof n === "string") return { line: r.line, ok: false, error: n };
    let shop: BulkShop | null = null;
    if (needShop) {
      const sh = resolveShop(shops, r, scope);
      if (typeof sh === "string") return { line: r.line, ok: false, error: sh };
      shop = sh;
    }
    if (existing.has(n.loginId)) return { line: r.line, ok: false, error: `${kind === "CUSTOMER" ? "このメールアドレス" : "このログインID"}はすでに登録されています` };
    const first = seen.get(n.loginId);
    if (first !== undefined) return { line: r.line, ok: false, error: `${first}行目と重複しています` };
    seen.set(n.loginId, r.line);
    return { line: r.line, ok: true, error: null, shopId: shop?.id ?? null, shopName: shop?.displayName ?? null };
  });
}

/** 1人を登録する(行ごとに独立。失敗しても、ほかの行には影響しない) */
export async function createBulkUser(db: D1Database, actor: AuthContext, kind: BulkKind, shops: BulkShop[], scope: BulkScope, row: BulkRow): Promise<BulkResult> {
  const n = normalizeRow(kind, row);
  if (typeof n === "string") return { line: row.line, ok: false, error: n };
  let shopId: string | null = null;
  if (kind === "CLERK" || kind === "SHOP_MANAGER") {
    const sh = resolveShop(shops, row, scope);
    if (typeof sh === "string") return { line: row.line, ok: false, error: sh };
    shopId = sh.id;
  }
  const id = newId();
  const now = Date.now();
  const passwordHash = await hashPassword(n.password);
  try {
    const audit = auditStmt(db, { actor, action: "user.create", targetType: "user", targetId: id, after: { role: kind, loginId: n.loginId, nickname: n.nickname, shopId, bulk: true, ...(scope.alsoCustomer && kind !== "CUSTOMER" && kind !== "RECEPTION" ? { alsoCustomer: true } : {}), ...(scope.profileLocked && scope.profileChoiceId ? { profileLocked: true } : {}) } });
    if (kind === "CUSTOMER") {
      await db.batch([
        db.prepare("INSERT INTO users (id, role, login_id, password_hash, nickname, status, created_at, created_by, profile_choice_id, profile_set_at, profile_locked) VALUES (?, 'CUSTOMER', ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)").bind(id, n.loginId, passwordHash, n.nickname, now, actor.userId, scope.profileChoiceId ?? null, scope.profileChoiceId ? now : null, scope.profileChoiceId && scope.profileLocked ? 1 : 0),
        await newWalletStmt(db, id, now),
        audit,
      ]);
    } else {
      // 店員・店舗責任者を「お客様としても使う」アカウントで登録する(生徒が店員をしながら買い物もする場合)
      const alsoCustomer = !!scope.alsoCustomer && (kind === "CLERK" || kind === "SHOP_MANAGER");
      const choice = alsoCustomer ? (scope.profileChoiceId ?? null) : null;
      await db.batch([
        db.prepare("INSERT INTO users (id, role, login_id, password_hash, nickname, shop_id, status, created_at, created_by, customer_mode, profile_choice_id, profile_set_at, profile_locked) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)").bind(id, kind, n.loginId, passwordHash, n.nickname, kind === "RECEPTION" ? null : shopId, now, actor.userId, alsoCustomer ? 1 : 0, choice, choice ? now : null, choice && scope.profileLocked ? 1 : 0),
        ...(alsoCustomer ? [await newWalletStmt(db, id, now)] : []),
        audit,
      ]);
    }
    return { line: row.line, ok: true, error: null };
  } catch (e) {
    if (String(e).includes("users.login_id")) return { line: row.line, ok: false, error: "すでに登録されています" };
    return { line: row.line, ok: false, error: "登録に失敗しました" };
  }
}

// ---------- CSVテンプレート ----------
export const TEMPLATE_MAX_CHARS = 4000;

/** 標準のテンプレート(見出し+記入例)。設定がなければこれを配る */
export function defaultTemplate(kind: BulkKind): string {
  if (kind === "CUSTOMER") return "メールアドレス,パスワード,ニックネーム\r\nsample@example.com,password1,サンプル太郎\r\n";
  if (kind === "RECEPTION") return "ログインID,パスワード,ニックネーム\r\nreception01,password1,受付 太郎\r\n";
  return "ログインID,パスワード,ニックネーム,店舗\r\nclerk01,password1,店員 太郎,1年A組\r\n";
}

export interface BulkTemplate {
  body: string;
  /** SHOP=その店舗の設定、GLOBAL=全体共通の設定、DEFAULT=標準 */
  source: "SHOP" | "GLOBAL" | "DEFAULT";
}

/** 使うテンプレートを決める: 店舗の設定 → 全体共通の設定 → 標準 */
export async function resolveTemplate(db: D1Database, kind: BulkKind, shopId: string | null): Promise<BulkTemplate> {
  if (shopId) {
    const r = await db.prepare("SELECT body FROM bulk_csv_templates WHERE shop_id = ? AND kind = ?").bind(shopId, kind).first<{ body: string }>();
    if (r) return { body: r.body, source: "SHOP" };
  }
  const g = await db.prepare("SELECT body FROM bulk_csv_templates WHERE shop_id = '' AND kind = ?").bind(kind).first<{ body: string }>();
  if (g) return { body: g.body, source: "GLOBAL" };
  return { body: defaultTemplate(kind), source: "DEFAULT" };
}

export async function saveTemplate(db: D1Database, actor: AuthContext, kind: BulkKind, shopId: string | null, body: string | null) {
  const sid = shopId ?? "";
  const now = Date.now();
  const audit = auditStmt(db, { actor, action: body === null ? "bulk_template.reset" : "bulk_template.save", targetType: "bulk_template", targetId: `${sid || "global"}:${kind}`, after: body === null ? undefined : { length: body.length } });
  if (body === null) {
    await db.batch([db.prepare("DELETE FROM bulk_csv_templates WHERE shop_id = ? AND kind = ?").bind(sid, kind), audit]);
  } else {
    await db.batch([
      db.prepare("INSERT INTO bulk_csv_templates (shop_id, kind, body, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (shop_id, kind) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by").bind(sid, kind, body, now, actor.userId),
      audit,
    ]);
  }
}
