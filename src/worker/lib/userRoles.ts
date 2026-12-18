import type { Role } from "@shared/roles";
import { isShopRole } from "@shared/roles";
import type { AuthContext } from "../env";
import { auditStmt } from "./audit";
import { badRequest, forbidden, notFound } from "./errors";
import { canGrantRole, heldRoles, joinExtraRoles, parseExtraRoles, parseExtraShops, roleShopsOf, stringifyExtraShops } from "./userPermission";
import { setCustomerMode } from "./users";

type Row = { id: string; role: Role; shop_id: string | null; extra_roles: string; extra_shops: string; customer_mode: number };

/**
 * 1つのアカウントに、役割を追加する/外す。「お客様」は従来どおりウォレットを作る/残高0で外す(setCustomerMode)。
 * - 本来の役割(users.role)は外せない
 * - 店員・店舗責任者は、店舗を(複数)選んで付ける。外すときは、店舗を選べばその店舗だけ、選ばなければすべての店舗から外す。
 *   本来の役割が店員・店舗責任者の人にも、ほかの店舗を追加できる(本来の店舗は外せない)
 * - 店舗責任者が付けられる・外せるのは、自分が所属する店舗の分だけ
 * 戻り値: 変わったか
 */
export async function setExtraRole(
  db: D1Database,
  actor: AuthContext,
  userId: string,
  role: Role,
  enabled: boolean,
  opts: { shopIds?: string[] } = {},
): Promise<boolean> {
  const u = await db
    .prepare("SELECT id, role, shop_id, extra_roles, extra_shops, customer_mode FROM users WHERE id = ? AND status <> 'DELETED'")
    .bind(userId)
    .first<Row>();
  if (!u) throw notFound("アカウントが見つかりません");
  if (role === "CUSTOMER") {
    if (u.role === "CUSTOMER") throw badRequest("このアカウントは、もともとお客様です");
    return setCustomerMode(db, actor, userId, enabled);
  }
  if (!canGrantRole(actor, u, role)) throw forbidden("この役割は、あなたの権限では設定できません。自分と同じレベル以上の人や、自分より上のレベルの役割は、上の権限の人に依頼してください");
  const isAdmin = actor.role === "ADMIN";
  const extras = parseExtraRoles(u.extra_roles);
  const shopMap = parseExtraShops(u.extra_shops);
  const before = heldRoles(u);
  const beforeShops = roleShopsOf(u);
  let nextExtras = extras;
  let nextShops = { ...shopMap };

  if (!isShopRole(role)) {
    if (role === u.role) throw badRequest("この役割は、このアカウントの本来の役割です(外せません)");
    if (extras.includes(role) === enabled) return false;
    nextExtras = enabled ? [...extras, role] : extras.filter((r) => r !== role);
  } else {
    const key = role as "CLERK" | "SHOP_MANAGER";
    const cur = shopMap[key] ?? [];
    const wanted = [...new Set(opts.shopIds ?? [])];
    // 店舗責任者は、自分の所属店舗の分しか変えられない
    if (!isAdmin && wanted.some((s) => !actor.shopIds.includes(s))) throw forbidden("自分が所属していない店舗には設定できません");
    let next: string[];
    if (enabled) {
      if (wanted.length === 0) throw badRequest("店員・店舗責任者を付けるには、店舗を選んでください");
      const { results } = await db.prepare(`SELECT id FROM shops WHERE id IN (${wanted.map(() => "?").join(",")}) AND status <> 'CLOSED'`).bind(...wanted).all<{ id: string }>();
      if (results.length !== wanted.length) throw notFound("店舗が見つかりません");
      next = [...new Set([...cur, ...wanted.filter((s) => !(u.role === role && s === u.shop_id))])];
    } else {
      const removable = wanted.length ? wanted : isAdmin ? cur : cur.filter((s) => actor.shopIds.includes(s));
      next = cur.filter((s) => !removable.includes(s));
    }
    nextShops = { ...shopMap, [key]: next };
    if (next.length === 0) delete nextShops[key];
    nextExtras = next.length > 0 ? [...new Set([...extras, role])] : extras.filter((r) => r !== role);
  }

  const extraRolesText = joinExtraRoles(nextExtras);
  const extraShopsText = stringifyExtraShops(nextShops);
  if (extraRolesText === joinExtraRoles(extras) && extraShopsText === stringifyExtraShops(shopMap)) return false;
  const nextRow = { ...u, extra_roles: extraRolesText, extra_shops: extraShopsText };
  await db.batch([
    db.prepare("UPDATE users SET extra_roles = ?, extra_shops = ? WHERE id = ?").bind(extraRolesText, extraShopsText, userId),
    // 外した役割・店舗はすぐ使えなくなる(セッションは役割を持たず、リクエストごとに判定する)
    auditStmt(db, {
      actor,
      action: enabled ? "user.role_add" : "user.role_remove",
      targetType: "user",
      targetId: userId,
      before: { roles: before, shops: beforeShops },
      after: { roles: heldRoles(nextRow), shops: roleShopsOf(nextRow), role },
    }),
  ]);
  return true;
}
