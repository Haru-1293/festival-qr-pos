import type { Role } from "@shared/roles";
import { ROLES } from "@shared/roles";
import type { AuthContext } from "../env";

export type UserOp = "customerMode" | "delete";
export type Target = {
  id: string;
  role: Role;
  /** 本来の役割が店員・店舗責任者のときの所属店舗 */
  shop_id: string | null;
  extra_roles?: string | null;
  /** 追加の役割ごとの店舗(JSON) */
  extra_shops?: string | null;
  customer_mode?: number;
};

/** 役割の高さ。全体管理者 > 店舗責任者 > 店員・受付 > お客様 */
const LEVEL: Record<Role, number> = { CUSTOMER: 0, CLERK: 1, RECEPTION: 1, SHOP_MANAGER: 2, ADMIN: 3 };
export const roleLevel = (r: Role): number => LEVEL[r];

export function parseExtraRoles(s: string | null | undefined): Role[] {
  if (!s) return [];
  return s.split(",").filter((x): x is Role => (ROLES as readonly string[]).includes(x) && x !== "CUSTOMER");
}
export const joinExtraRoles = (rs: Role[]): string => [...new Set(rs)].sort((a, b) => LEVEL[b] - LEVEL[a]).join(",");

export type RoleShops = Partial<Record<Role, string[]>>;
export function parseExtraShops(s: string | null | undefined): RoleShops {
  if (!s) return {};
  try {
    const o = JSON.parse(s) as Record<string, unknown>;
    const out: RoleShops = {};
    for (const r of ["CLERK", "SHOP_MANAGER"] as const) {
      const v = o[r];
      if (Array.isArray(v)) out[r] = v.filter((x): x is string => typeof x === "string");
    }
    return out;
  } catch {
    return {};
  }
}
export const stringifyExtraShops = (m: RoleShops): string => JSON.stringify(Object.fromEntries(Object.entries(m).filter(([, v]) => v && v.length > 0)));

/** 役割ごとの所属店舗(本来の役割の店舗+追加の役割の店舗)。店舗を持たない役割は含まれない */
export function roleShopsOf(t: Pick<Target, "role" | "shop_id" | "extra_shops">): RoleShops {
  const extra = parseExtraShops(t.extra_shops);
  const out: RoleShops = {};
  for (const r of ["CLERK", "SHOP_MANAGER"] as const) {
    const ids = [...(t.role === r && t.shop_id ? [t.shop_id] : []), ...(extra[r] ?? [])];
    if (ids.length) out[r] = [...new Set(ids)];
  }
  return out;
}
/** 店舗に関係するすべての店舗ID */
export function allShopsOf(t: Pick<Target, "role" | "shop_id" | "extra_shops">): string[] {
  return [...new Set(Object.values(roleShopsOf(t)).flat())];
}

/** 持っている役割すべて(お客様兼用も含む。重複なし) */
export function heldRoles(t: Pick<Target, "role" | "extra_roles" | "customer_mode">): Role[] {
  return [...new Set<Role>([t.role, ...parseExtraRoles(t.extra_roles), ...(t.customer_mode === 1 && t.role !== "CUSTOMER" ? (["CUSTOMER"] as Role[]) : [])])];
}
export const topLevel = (t: Pick<Target, "role" | "extra_roles" | "customer_mode">): number => Math.max(...heldRoles(t).map(roleLevel));

/** 本来の役割が全体管理者のアカウント(追加の役割として全体管理者を付けられた人は含まない)。設定を変えられるのは本人だけ */
const isAdminAccount = (t: Target): boolean => t.role === "ADMIN";

type Actor = Pick<AuthContext, "userId" | "role" | "shopIds">;
const sharesShop = (actor: Actor, t: Target): boolean => allShopsOf(t).some((s) => actor.shopIds.includes(s));

/**
 * 権限の階層: 全体管理者 > 店舗責任者 > 店員・受付・お客様。
 * - 自分と同じレベル以上のアカウントは扱えない(全体管理者のアカウントは本人だけ)
 * - 全体管理者は、それ以外のアカウントを扱える。削除は全体管理者のアカウント以外
 * - 店舗責任者が扱えるのは、自店舗に所属する、自分より低い役割だけの人(店員など)
 * - 自分自身は(全体管理者以外)扱えない
 */
export function canManageUser(actor: Actor, t: Target, op: UserOp): boolean {
  if (isAdminAccount(t)) return op === "customerMode" && actor.role === "ADMIN" && actor.userId === t.id;
  if (t.id === actor.userId) return false;
  if (t.role === "CUSTOMER") return op === "delete" && actor.role === "ADMIN";
  if (actor.role === "ADMIN") return true;
  return actor.role === "SHOP_MANAGER" && topLevel(t) < LEVEL.SHOP_MANAGER && sharesShop(actor, t);
}

export const CUSTOMER_MODE_ROLES: Role[] = ["CLERK", "SHOP_MANAGER", "RECEPTION", "ADMIN"];

/**
 * 役割の追加・外しができるか(お客様以外の役割)。
 * - 全体管理者は、自分以外のアカウントにどの役割でも(全体管理者も)付けられる。全体管理者のアカウントは、本人だけが変えられる(設定タブ)
 * - それ以外は、自分より下位のアカウントに、自分と同じレベルまでの役割を付けられる(全体管理者は付けられない)。
 *   自分と同じレベル以上のアカウントは編集できない。店舗の役割は、自分が所属する店舗にだけ
 */
export function canGrantRole(actor: Actor, t: Target, role: Role): boolean {
  if (role === "CUSTOMER") return false; // お客様は setCustomerMode(canManageUser)で扱う
  if (isAdminAccount(t)) return actor.role === "ADMIN" && actor.userId === t.id;
  if (actor.role === "ADMIN") return true;
  if (actor.role !== "SHOP_MANAGER" || t.id === actor.userId) return false;
  if (role === "ADMIN") return false;
  return topLevel(t) < LEVEL[actor.role] && LEVEL[role] <= LEVEL[actor.role] && sharesShop(actor, t);
}
