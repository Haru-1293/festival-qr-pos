import type { Role } from "@shared/roles";
import { useLocation } from "react-router-dom";
import { heldRoles, useAuth } from "@/lib/auth";
import { ROLE_HOME } from "@/lib/roleHome";

/** いま開いている画面の役割(複数の役割を持つ人は、URLで決まる)。画面のなかの「全体管理者だけ」などの出し分けに使う */
export function useActiveRole(): Role | null {
  const { me } = useAuth();
  const { pathname } = useLocation();
  if (!me) return null;
  const held = heldRoles(me);
  const hit = held
    .filter((r) => pathname === ROLE_HOME[r] || pathname.startsWith(ROLE_HOME[r] + "/"))
    .sort((a, b) => ROLE_HOME[b].length - ROLE_HOME[a].length)[0];
  return hit ?? me.user.role;
}
