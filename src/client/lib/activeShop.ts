import { useCallback, useSyncExternalStore } from "react";
import type { SessionShop } from "@shared/api";
import { useActiveRole } from "@/lib/activeRole";
import { useAuth } from "@/lib/auth";

const KEY = "festival.activeShop";
const EVENT = "festival:active-shop";
function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/**
 * いま使っている店舗。複数の店舗に所属する人(店員・店舗責任者の役割を複数の店舗で持つ人)は、画面の「店舗を切り替え」で選ぶ。
 * 選べるのは、いま開いている役割(店員/店舗責任者)で所属している店舗だけ。
 */
export function useActiveShop(): { shop: SessionShop | null; shops: SessionShop[]; setShop: (id: string) => void } {
  const { me } = useAuth();
  const role = useActiveRole();
  const saved = useSyncExternalStore(subscribe, read, () => null);
  const shops = (me?.user.shops ?? []).filter((s) => !!role && s.roles.includes(role));
  const shop = shops.find((s) => s.id === saved) ?? shops[0] ?? null;
  const setShop = useCallback((id: string) => {
    try {
      localStorage.setItem(KEY, id);
    } catch {
      // 保存できなくても、画面を開いている間は切り替わらないだけ
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return { shop, shops, setShop };
}
