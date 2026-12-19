import type { Role } from "@shared/roles";
import { isShopRole } from "@shared/roles";
import type { AuthContext } from "../env";
import { auditStmt } from "./audit";
import { badRequest, forbidden, notFound } from "./errors";
import { canGrantRole, heldRoles, joinExtraRoles, parseExtraRoles, parseExtraShops, roleLevel, roleShopsOf, stringifyExtraShops, type RoleShops } from "./userPermission";
import { setCustomerMode } from "./users";

type Row = { id: string; role: Role; shop_id: string | null; login_id: string | null; extra_roles: string; extra_shops: string; customer_mode: number };

/**
 * 1つのアカウントに、役割を追加する/外す。「お客様」は従来どおりウォレットを作る/残高0で外す(setCustomerMode)。
 * - 本来の役割(users.role)も外せる。ただし役割をなくすことはできず、残った役割のいちばん高いものが本来の役割になる(全体管理者のアカウントの全体管理者、もともとお客様のアカウントのお客様は外せない)
 * - 店員・店舗責任者は、店舗を(複数)選んで付ける。外すときは、店舗を選べばその店舗だけ、選ばなければすべての店舗から外す。
 *   本来の役割が店員・店舗責任者の人にも、ほかの店舗を追加できる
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
    .prepare("SELECT id, role, shop_id, login_id, extra_roles, extra_shops, customer_mode FROM users WHERE id = ? AND status <> 'DELETED'")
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
  const before = heldRoles(u);
  const beforeShops = roleShopsOf(u);
  // 本来の役割と追加の役割をひとまとめにして編集し、最後に「本来の役割」を決め直す(本来の役割を外したときは、残った役割のいちばん高いものが本来の役割になる)
  const roles = new Set<Role>([...(u.role === "CUSTOMER" ? [] : [u.role]), ...extras]);
  const shops: RoleShops = roleShopsOf(u);

  if (!isShopRole(role)) {
    if (role === "ADMIN" && u.role === "ADMIN" && !enabled) throw badRequest("全体管理者のアカウントから、全体管理者の役割は外せません");
    if (enabled) roles.add(role);
    else roles.delete(role);
  } else {
    const key = role as "CLERK" | "SHOP_MANAGER";
    const cur = shops[key] ?? [];
    const wanted = [...new Set(opts.shopIds ?? [])];
    // 店舗責任者は、自分の所属店舗の分しか変えられない
    if (!isAdmin && wanted.some((s) => !actor.shopIds.includes(s))) throw forbidden("自分が所属していない店舗には設定できません");
    let next: string[];
    if (enabled) {
      if (wanted.length === 0) throw badRequest("店員・店舗責任者を付けるには、店舗を選んでください");
      const { results } = await db.prepare(`SELECT id FROM shops WHERE id IN (${wanted.map(() => "?").join(",")}) AND status <> 'CLOSED'`).bind(...wanted).all<{ id: string }>();
      if (results.length !== wanted.length) throw notFound("店舗が見つかりません");
      next = [...new Set([...cur, ...wanted])];
    } else {
      const removable = wanted.length ? wanted : isAdmin ? cur : cur.filter((s) => actor.shopIds.includes(s));
      next = cur.filter((s) => !removable.includes(s));
    }
    if (next.length) {
      shops[key] = next;
      roles.add(role);
    } else {
      delete shops[key];
      roles.delete(role);
    }
  }

  let newPrimary: Role = u.role;
  let newShopId: string | null = u.shop_id;
  if (u.role !== "CUSTOMER") {
    if (roles.size === 0) throw badRequest("役割をなくすことはできません。先にほかの役割を付けてください");
    if (!roles.has(u.role)) newPrimary = [...roles].sort((a, b) => roleLevel(b) - roleLevel(a))[0];
    if (newPrimary !== "RECEPTION" && !u.login_id) throw badRequest("ログインIDがない受付のアカウントは、受付以外を本来の役割にできません。ログインIDを設定してください");
    if (isShopRole(newPrimary)) {
      const list = shops[newPrimary as "CLERK" | "SHOP_MANAGER"] ?? [];
      newShopId = u.role === newPrimary && u.shop_id && list.includes(u.shop_id) ? u.shop_id : list[0];
    } else newShopId = null;
  }
  const extraShops: RoleShops = {};
  for (const [r, list] of Object.entries(shops) as [Role, string[]][]) {
    const rest = r === newPrimary ? list.filter((x) => x !== newShopId) : list;
    if (rest.length) (extraShops as Record<string, string[]>)[r] = rest;
  }
  const nextExtras = [...roles].filter((r) => r !== newPrimary);
  const extraRolesText = joinExtraRoles(nextExtras);
  const extraShopsText = stringifyExtraShops(extraShops);
  if (newPrimary === u.role && newShopId === u.shop_id && extraRolesText === joinExtraRoles(extras) && extraShopsText === stringifyExtraShops(parseExtraShops(u.extra_shops))) return false;
  const nextRow = { ...u, role: newPrimary, shop_id: newShopId, extra_roles: extraRolesText, extra_shops: extraShopsText };
  await db.batch([
    db.prepare("UPDATE users SET role = ?, shop_id = ?, extra_roles = ?, extra_shops = ? WHERE id = ?").bind(newPrimary, newShopId, extraRolesText, extraShopsText, userId),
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
