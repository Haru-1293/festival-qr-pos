import type { Role } from "@shared/roles";
import { ROLES } from "@shared/roles";
import type { AuthContext } from "../env";

export type UserOp = "customerMode" | "delete";
export type Target = { id: string; role: Role; shop_id: string | null; extra_roles?: string | null; customer_mode?: number };

/** 役割の高さ。全体管理者 > 店舗責任者 > 店員・受付 > お客様 */
const LEVEL: Record<Role, number> = { CUSTOMER: 0, CLERK: 1, RECEPTION: 1, SHOP_MANAGER: 2, ADMIN: 3 };
export const roleLevel = (r: Role): number => LEVEL[r];

export function parseExtraRoles(s: string | null | undefined): Role[] {
  if (!s) return [];
  return s.split(",").filter((x): x is Role => (ROLES as readonly string[]).includes(x) && x !== "CUSTOMER");
}
export const joinExtraRoles = (rs: Role[]): string => [...new Set(rs)].sort((a, b) => LEVEL[b] - LEVEL[a]).join(",");

/** 持っている役割すべて(お客様兼用も含む) */
export function heldRoles(t: Pick<Target, "role" | "extra_roles" | "customer_mode">): Role[] {
  return [t.role, ...parseExtraRoles(t.extra_roles), ...(t.customer_mode === 1 && t.role !== "CUSTOMER" ? (["CUSTOMER"] as Role[]) : [])];
}
const topLevel = (t: Target): number => Math.max(...heldRoles(t).map(roleLevel));
/** 本来の役割が全体管理者のアカウント(追加の役割として全体管理者を付けられた人は含まない)。本人だけが設定を変えられる */
const isAdminAccount = (t: Target): boolean => t.role === "ADMIN";

type Actor = Pick<AuthContext, "userId" | "role" | "shopId">;

/**
 * 権限の階層: 全体管理者 > 店舗責任者 > 店員・受付・お客様。
 * - 全体管理者のアカウント(本来の役割が全体管理者の人)は、役割・お客様兼用などの設定は本人だけ。削除はできない
 * - 全体管理者は、それ以外のアカウントを扱える
 * - 店舗責任者が扱えるのは、自店舗の、自分より低い役割だけの人(店員など)
 * - 自分自身は(全体管理者以外)扱えない
 */
export function canManageUser(actor: Actor, t: Target, op: UserOp): boolean {
  if (isAdminAccount(t)) return op === "customerMode" && actor.role === "ADMIN" && actor.userId === t.id;
  if (t.id === actor.userId) return false;
  if (t.role === "CUSTOMER") return op === "delete" && actor.role === "ADMIN";
  if (actor.role === "ADMIN") return true;
  return actor.role === "SHOP_MANAGER" && topLevel(t) < LEVEL.SHOP_MANAGER && !!actor.shopId && t.shop_id === actor.shopId;
}

export const CUSTOMER_MODE_ROLES: Role[] = ["CLERK", "SHOP_MANAGER", "RECEPTION", "ADMIN"];

/**
 * 役割の追加・外しができるか(お客様以外の役割)。
 * - 全体管理者は、自分以外のアカウントにどの役割でも(全体管理者も)付けられる。全体管理者のアカウントは、本人だけが変えられる
 * - それ以外は、「そのアカウントより上のレベルの人」が、そのアカウントと同じレベルの役割まで付けられる。
 *   例: 店舗責任者は、自店舗の店員に店員(同じレベル)まで。全体管理者・受付(店舗に属さない役割)は付けられない
 */
export function canGrantRole(actor: Actor, t: Target, role: Role): boolean {
  if (role === "CUSTOMER") return false; // お客様は setCustomerMode(canManageUser)で扱う
  if (isAdminAccount(t)) return actor.role === "ADMIN" && actor.userId === t.id;
  if (actor.role === "ADMIN") return true;
  if (actor.role !== "SHOP_MANAGER" || t.id === actor.userId) return false;
  if (!actor.shopId || t.shop_id !== actor.shopId) return false;
  if (role === "ADMIN" || role === "RECEPTION") return false;
  const tl = topLevel(t);
  return LEVEL.SHOP_MANAGER > tl && LEVEL[role] <= tl;
}
