import { ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import type { ShopDto, UserDto } from "@shared/api";
import { ROLE_LABELS, isShopRole, type Role } from "@shared/roles";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useConfirm } from "@/lib/confirm";
import { useAction } from "@/lib/useAction";

const ORDER: Role[] = ["ADMIN", "SHOP_MANAGER", "CLERK", "RECEPTION", "CUSTOMER"];
const LEVEL: Record<Role, number> = { CUSTOMER: 0, CLERK: 1, RECEPTION: 1, SHOP_MANAGER: 2, ADMIN: 3 };

export const heldOf = (u: UserDto): Role[] => [u.role, ...u.extraRoles, ...(u.customerMode && u.role !== "CUSTOMER" ? (["CUSTOMER"] as Role[]) : [])];

/** 1つのアカウントに複数の役割を当てる。変えられる範囲の最終判断はサーバー側(画面は案内のため) */
export function RolesDialog({ u, viewer, shopId, onClose, onChanged }: { u: UserDto; viewer: "ADMIN" | "SHOP_MANAGER"; shopId?: string; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const confirm = useConfirm();
  const act = useAction();
  const selfId = useAuth().me?.user.id;
  const [held, setHeld] = useState<Role[]>(heldOf(u));
  const [shops, setShops] = useState<ShopDto[]>([]);
  const [shop, setShop] = useState(u.shopId ?? shopId ?? "");
  useEffect(() => {
    if (viewer === "ADMIN") api<{ shops: ShopDto[] }>("/admin/shops").then((r) => setShops(r.shops)).catch(() => undefined);
  }, [viewer]);
  const targetTop = Math.max(...held.map((r) => LEVEL[r]));
  const targetIsAdmin = held.includes("ADMIN");
  /** 画面での目安。 */
  const editable = (r: Role): boolean => {
    if (r === u.role) return false;
    if (viewer === "ADMIN") return !targetIsAdmin || u.id === selfId;
    return r !== "ADMIN" && r !== "RECEPTION" && !targetIsAdmin && LEVEL[r] <= targetTop;
  };
  const set = (r: Role, enabled: boolean) =>
    void act.run(async () => {
      if (!(await confirm(`${u.nickname}さんに「${ROLE_LABELS[r]}」の役割を${enabled ? "追加" : "外"}します。`))) return;
      if (enabled && isShopRole(r) && !u.shopId && !shop) throw new Error("店舗を選んでください");
      await api(viewer === "ADMIN" ? `/admin/users/${u.id}/roles` : `/shops/${shopId}/staff/${u.id}/roles`, { body: { role: r, enabled, ...(enabled && isShopRole(r) && !u.shopId && shop ? { shopId: shop } : {}) } });
      setHeld((cur) => (enabled ? [...cur, r] : cur.filter((x) => x !== r)));
      await onChanged();
    });
  const needsShop = !u.shopId && viewer === "ADMIN";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle className="flex items-center gap-2">
          <ShieldCheck className="size-5" /> {u.nickname}さんの役割
        </DialogTitle>
        <DialogDescription>
          1つのアカウントに、複数の役割を当てられます。役割を追加できるのは、そのアカウントより上のレベルの人で、そのアカウントと同じレベルの役割までです(全体管理者はすべての役割を当てられます)。
        </DialogDescription>
        {needsShop && (
          <Field label="店員・店舗責任者を付けるときの店舗" hint="店舗に所属していないアカウントに、店舗の役割を付けるときだけ選びます">
            <Select value={shop} onValueChange={setShop}>
              <SelectTrigger>
                <SelectValue placeholder="店舗を選んでください" />
              </SelectTrigger>
              <SelectContent>
                {shops.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <div className="flex flex-col divide-y divide-border">
          {ORDER.map((r) => (
            <label key={r} className="flex items-center justify-between gap-3 py-2.5 text-sm font-medium">
              <span>
                {ROLE_LABELS[r]}
                {r === u.role && <span className="ml-2 text-xs font-normal text-muted-foreground">本来の役割</span>}
                {r === "CUSTOMER" && r !== u.role && <span className="ml-2 text-xs font-normal text-muted-foreground">ウォレットを使えます(残高があるうちは外せません)</span>}
              </span>
              <Switch checked={held.includes(r)} disabled={act.pending || !editable(r)} onCheckedChange={(v) => set(r, v)} />
            </label>
          ))}
        </div>
        <ErrorText message={act.error} />
        <Button variant="outline" onClick={onClose}>
          閉じる
        </Button>
      </DialogContent>
    </Dialog>
  );
}

