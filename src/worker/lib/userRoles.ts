import type { Role } from "@shared/roles";
import { isShopRole } from "@shared/roles";
import type { AuthContext } from "../env";
import { auditStmt } from "./audit";
import { badRequest, forbidden, notFound } from "./errors";
import { canGrantRole, heldRoles, joinExtraRoles, parseExtraRoles } from "./userPermission";
import { setCustomerMode } from "./users";

/**
 * 1つのアカウントに、役割を追加する/外す。「お客様」は従来どおりウォレットを作る/残高0で外す(setCustomerMode)。
 * 本来の役割(users.role)は外せない。店員・店舗責任者を付けるときは店舗が要る(すでに別の店舗の人には付けられない)。
 * 戻り値: 変わったか
 */
export async function setExtraRole(
  db: D1Database,
  actor: AuthContext,
  userId: string,
  role: Role,
  enabled: boolean,
  opts: { shopId?: string } = {},
): Promise<boolean> {
  const u = await db
    .prepare("SELECT id, role, shop_id, extra_shop_id, extra_roles, customer_mode FROM users WHERE id = ? AND status <> 'DELETED'")
    .bind(userId)
    .first<{ id: string; role: Role; shop_id: string | null; extra_shop_id: string | null; extra_roles: string; customer_mode: number }>();
  if (u) u.shop_id = u.shop_id ?? u.extra_shop_id; // 実際の所属店舗(本来の役割が店舗の役割でなければ extra_shop_id)
  if (!u) throw notFound("アカウントが見つかりません");
  if (role === "CUSTOMER") {
    if (u.role === "CUSTOMER") throw badRequest("このアカウントは、もともとお客様です");
    return setCustomerMode(db, actor, userId, enabled);
  }
  if (role === u.role) throw badRequest("この役割は、このアカウントの本来の役割です(外せません)");
  if (!canGrantRole(actor, u, role)) throw forbidden("この役割は、あなたの権限では設定できません。上の権限の人に依頼してください");
  const extras = parseExtraRoles(u.extra_roles);
  const has = extras.includes(role);
  if (has === enabled) return false;
  let shopId = u.shop_id;
  if (enabled && isShopRole(role)) {
    if (u.shop_id && opts.shopId && opts.shopId !== u.shop_id) throw badRequest("すでに別の店舗に所属しているため、別の店舗の役割は付けられません");
    shopId = u.shop_id ?? opts.shopId ?? null;
    if (!shopId) throw badRequest("店員・店舗責任者を付けるには、店舗を選んでください");
    const shop = await db.prepare("SELECT 1 AS x FROM shops WHERE id = ? AND status <> 'CLOSED'").bind(shopId).first();
    if (!shop) throw notFound("店舗が見つかりません");
  }
  const next = enabled ? [...extras, role] : extras.filter((r) => r !== role);
  const before = heldRoles(u);
  const nextHeld = heldRoles({ ...u, extra_roles: joinExtraRoles(next) });
  const stillShop = next.some(isShopRole);
  await db.batch([
    // 店舗の追加役割は extra_shop_id に持つ(本来の役割が店舗の役割なら shop_id がすでにある)。店舗の追加役割がなくなったら消す
    db.prepare("UPDATE users SET extra_roles = ?, extra_shop_id = ? WHERE id = ?").bind(joinExtraRoles(next), u.role === "CLERK" || u.role === "SHOP_MANAGER" ? null : stillShop ? shopId : null, userId),
    // 外した役割の画面はすぐ使えなくなる(セッションは役割を持たず、リクエストごとに判定する)
    auditStmt(db, { actor, action: enabled ? "user.role_add" : "user.role_remove", targetType: "user", targetId: userId, before: { roles: before }, after: { roles: nextHeld, role } }),
  ]);
  return true;
}
