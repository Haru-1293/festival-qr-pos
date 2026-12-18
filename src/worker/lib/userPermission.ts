import type { Role } from "@shared/roles";
import type { AuthContext } from "../env";

export type UserOp = "customerMode" | "delete";
export type Target = { id: string; role: Role; shop_id: string | null };

/**
 * 権限の階層: 全体管理者 > 店舗責任者 > 店員。受付・顧客は全体管理者が扱う。
 * - お客様兼用の設定: 全体管理者は自分だけ(ほかの全体管理者は触れない)。受付・店舗責任者は全体管理者が、店員は全体管理者か同じ店舗の店舗責任者が設定する。自分より上の人が決める
 * - 削除: 全体管理者は全体管理者以外を、店舗責任者は自店舗の店員を。自分自身は消せない
 */
export function canManageUser(actor: Pick<AuthContext, "userId" | "role" | "shopId">, t: Target, op: UserOp): boolean {
  if (t.role === "ADMIN") return op === "customerMode" && actor.role === "ADMIN" && actor.userId === t.id;
  if (t.id === actor.userId) return false;
  if (t.role === "CUSTOMER") return op === "delete" && actor.role === "ADMIN";
  if (actor.role === "ADMIN") return true;
  return actor.role === "SHOP_MANAGER" && t.role === "CLERK" && !!actor.shopId && t.shop_id === actor.shopId;
}

export const CUSTOMER_MODE_ROLES: Role[] = ["CLERK", "SHOP_MANAGER", "RECEPTION", "ADMIN"];

