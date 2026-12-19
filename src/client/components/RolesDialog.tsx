import { ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ShopDto, UserDto } from "@shared/api";
import { ROLE_LABELS, type Role } from "@shared/roles";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useActiveRole } from "@/lib/activeRole";
import { useAuth } from "@/lib/auth";
import { useConfirm } from "@/lib/confirm";
import { useAction } from "@/lib/useAction";

export const ROLE_LEVEL: Record<Role, number> = { CUSTOMER: 0, CLERK: 1, RECEPTION: 1, SHOP_MANAGER: 2, ADMIN: 3 };
const SHOP_ROLES = ["SHOP_MANAGER", "CLERK"] as const;
const FLAG_ROLES: Role[] = ["ADMIN", "RECEPTION", "CUSTOMER"];

export const heldOf = (u: UserDto): Role[] => [...new Set<Role>([u.role, ...u.extraRoles, ...(u.customerMode && u.role !== "CUSTOMER" ? (["CUSTOMER"] as Role[]) : [])])];
export const topLevelOf = (u: UserDto): number => Math.max(...heldOf(u).map((r) => ROLE_LEVEL[r]));

/** 閲覧者(いまの画面の役割)がこのアカウントの役割を変えられるか。画面の案内用で、最終判断はサーバー側 */
export function canEditRoles(viewer: Role | null, me: string | undefined, u: UserDto): boolean {
  if (u.role === "ADMIN") return viewer === "ADMIN" && me === u.id; // 全体管理者のアカウントは、本人が設定タブで
  if (viewer === "ADMIN") return u.id !== me;
  return viewer === "SHOP_MANAGER" && u.id !== me && topLevelOf(u) < ROLE_LEVEL.SHOP_MANAGER; // 自分と同じレベル以上は編集できない
}

/** 店舗のチェックボックス(複数選択)。disabledIds は外せない(本来の店舗など) */
export function ShopChecks({ shops, value, onChange, disabledIds = [], className }: { shops: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void; disabledIds?: string[]; className?: string }) {
  if (shops.length === 0) return <p className="text-xs text-muted-foreground">選べる店舗がありません</p>;
  return (
    <div className={className ?? "grid gap-1.5 sm:grid-cols-2"}>
      {shops.map((s) => (
        <label key={s.id} className="flex items-center gap-2 rounded-lg border px-2.5 py-2 text-sm">
          <Checkbox
            checked={value.includes(s.id)}
            disabled={disabledIds.includes(s.id)}
            onCheckedChange={(v) => onChange(v === true ? [...value, s.id] : value.filter((x) => x !== s.id))}
          />
          <span className="min-w-0 flex-1 truncate">{s.name}</span>
        </label>
      ))}
    </div>
  );
}

/** 選べる店舗の一覧: 全体管理者は全店舗、店舗責任者は自分が所属する店舗 */
export function useGrantableShops(viewer: Role | null): { id: string; name: string }[] {
  const { me } = useAuth();
  const [all, setAll] = useState<ShopDto[]>([]);
  useEffect(() => {
    if (viewer === "ADMIN") api<{ shops: ShopDto[] }>("/admin/shops").then((r) => setAll(r.shops.filter((s) => s.status !== "CLOSED"))).catch(() => undefined);
  }, [viewer]);
  return useMemo(() => (viewer === "ADMIN" ? all.map((s) => ({ id: s.id, name: s.displayName })) : (me?.user.shops ?? []).filter((s) => s.roles.includes("SHOP_MANAGER")).map((s) => ({ id: s.id, name: s.name }))), [viewer, all, me]);
}

/**
 * 1つのアカウントの役割を変える画面(複数の役割・複数の店舗)。
 * 店員・店舗責任者は、店舗をチェックボックスで複数選ぶ。「保存」でまとめて反映する
 */
export function RolesEditor({ u, onChanged, onDone, shopId, self }: { u: UserDto; onChanged: () => void | Promise<void>; onDone?: () => void; shopId?: string; self?: boolean }) {
  const confirm = useConfirm();
  const act = useAction();
  const { me } = useAuth();
  const viewer = useActiveRole();
  const grantable = useGrantableShops(viewer);
  const editable = canEditRoles(viewer, me?.user.id, u);
  const initial = useMemo(() => {
    const flags = new Set(heldOf(u).filter((r) => FLAG_ROLES.includes(r)));
    const shops: Record<string, string[]> = {};
    for (const r of SHOP_ROLES) shops[r] = (u.roleShops[r] ?? []).map((s) => s.id);
    return { flags, shops };
  }, [u]);
  const [flags, setFlags] = useState<Set<Role>>(new Set(initial.flags));
  const [shops, setShops] = useState<Record<string, string[]>>(initial.shops);
  useEffect(() => {
    setFlags(new Set(initial.flags));
    setShops(initial.shops);
  }, [initial]);
  // 選べる店舗+すでに付いている店舗(自分が所属しない店舗は外せない)
  const known = new Map<string, string>(grantable.map((s) => [s.id, s.name]));
  for (const r of SHOP_ROLES) for (const s of u.roleShops[r] ?? []) if (!known.has(s.id)) known.set(s.id, s.name);
  const lockedFor = (r: string) => [...(viewer === "ADMIN" ? [] : (shops[r] ?? []).filter((id) => !grantable.some((g) => g.id === id)))];

  const changes = () => {
    const list: { role: Role; enabled: boolean; shopIds?: string[] }[] = [];
    for (const r of FLAG_ROLES) if (flags.has(r) !== initial.flags.has(r)) list.push({ role: r, enabled: flags.has(r) });
    for (const r of SHOP_ROLES) {
      const add = (shops[r] ?? []).filter((s) => !initial.shops[r].includes(s));
      const del = initial.shops[r].filter((s) => !(shops[r] ?? []).includes(s));
      if (add.length) list.push({ role: r, enabled: true, shopIds: add });
      if (del.length) list.push({ role: r, enabled: false, shopIds: del });
    }
    // 付ける→外す の順に反映する(本来の役割を外して別の役割に替えるとき、先に付けておく)
    return [...list.filter((c) => c.enabled), ...list.filter((c) => !c.enabled)];
  };
  const diff = changes();
  // 役割をなくすことはできない(お客様だけのアカウントを除く)
  const staffLeft = SHOP_ROLES.some((r) => (shops[r] ?? []).length > 0) || (["ADMIN", "RECEPTION"] as Role[]).some((r) => flags.has(r));
  const noRoleLeft = u.role !== "CUSTOMER" && !staffLeft;
  const save = () =>
    void act.run(async () => {
      if (!(await confirm(`${u.nickname}さんの役割を変更します(${diff.length}件)。`))) return;
      for (const c of diff) {
        await api(viewer === "ADMIN" ? `/admin/users/${u.id}/roles` : `/shops/${shopId}/staff/${u.id}/roles`, { body: c });
      }
      await onChanged();
      onDone?.();
    });
  const roleHint = (r: Role) => (r === u.role ? (r === "ADMIN" || r === "CUSTOMER" ? "本来の役割(外せません)" : "本来の役割(外して別の役割に替えられます)") : r === "CUSTOMER" ? "ウォレットを使えます(残高があるうちは外せません)" : "");
  return (
    <div className="flex flex-col gap-3">
      {!editable && (
        <p className="rounded-lg bg-muted p-2.5 text-sm text-muted-foreground">
          {self || u.role === "ADMIN"
            ? "全体管理者のアカウントの役割は、本人が「設定」タブで変更します。"
            : "自分と同じレベル以上のアカウントの役割は変更できません。上の権限の人に依頼してください。"}
        </p>
      )}
      <div className="flex flex-col divide-y divide-border">
        {SHOP_ROLES.map((r) => (
          <div key={r} className="py-2.5">
            <p className="text-sm font-medium">
              {ROLE_LABELS[r]}
              <span className="ml-2 text-xs font-normal text-muted-foreground">{r === u.role ? "本来の役割。店舗は複数選べます。外して別の役割に替えることもできます" : "付ける店舗を選びます(複数可)"}</span>
            </p>
            <div className="pt-2">
              <ShopChecks
                shops={[...known].map(([id, name]) => ({ id, name })).filter((s) => grantable.some((g) => g.id === s.id) || (shops[r] ?? []).includes(s.id))}
                value={shops[r] ?? []}
                onChange={(v) => setShops((cur) => ({ ...cur, [r]: v }))}
                disabledIds={editable ? lockedFor(r) : [...known.keys()]}
              />
            </div>
          </div>
        ))}
        {(["ADMIN", "RECEPTION", "CUSTOMER"] as Role[]).map((r) => (
          <label key={r} className="flex items-center justify-between gap-3 py-2.5 text-sm font-medium">
            <span>
              {ROLE_LABELS[r]}
              {roleHint(r) && <span className="ml-2 text-xs font-normal text-muted-foreground">{roleHint(r)}</span>}
            </span>
            <Switch
              checked={flags.has(r)}
              disabled={act.pending || !editable || (r === u.role && (r === "ADMIN" || r === "CUSTOMER")) || (r === "ADMIN" && viewer !== "ADMIN")}
              onCheckedChange={(v) => setFlags((cur) => { const n = new Set(cur); if (v) n.add(r); else n.delete(r); return n; })}
            />
          </label>
        ))}
      </div>
      {noRoleLeft && <p className="text-sm text-destructive">役割をなくすことはできません。別の役割を付けてから、本来の役割を外してください。</p>}
      <ErrorText message={act.error} />
      <Button onClick={save} disabled={act.pending || !editable || diff.length === 0 || noRoleLeft}>
        {act.pending ? "保存中…" : diff.length ? `変更を保存(${diff.length}件)` : "変更はありません"}
      </Button>
    </div>
  );
}

export function RolesDialog({ u, shopId, onClose, onChanged }: { u: UserDto; shopId?: string; onClose: () => void; onChanged: () => void | Promise<void> }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle className="flex items-center gap-2">
          <ShieldCheck className="size-5" /> {u.nickname}さんの役割
        </DialogTitle>
        <DialogDescription>
          1つのアカウントに、複数の役割・複数の店舗を当てられます。当てられるのは、自分より下位のアカウントに、自分と同じレベルまでの役割です(全体管理者はすべて)。自分と同じレベル以上のアカウントは編集できません。
        </DialogDescription>
        <RolesEditor u={u} shopId={shopId} onChanged={onChanged} onDone={onClose} />
        <Button variant="outline" onClick={onClose}>
          閉じる
        </Button>
      </DialogContent>
    </Dialog>
  );
}
