import { Lock, ShieldCheck, ShoppingBag, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import type { UserDto } from "@shared/api";
import { ROLE_LABELS } from "@shared/roles";
import { SCHOOL_NAME_MAX, type ProfileChoiceAdmin } from "@shared/profile";
import { ErrorText, Field } from "@/components/Shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RolesDialog } from "@/components/RolesDialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useConfirm } from "@/lib/confirm";
import { useAction } from "@/lib/useAction";

const NONE = "__none__";

/** ユーザー一覧の行に付ける、「お客様としても使う」「属性」の表示と操作(全体管理者用) */
export function UserAccountBadges({ u }: { u: UserDto }) {
  return (
    <>
      {u.customerMode && <Badge variant="muted">お客様兼用</Badge>}
      {u.extraRoles.map((r) => (
        <Badge key={r} variant="muted">
          +{ROLE_LABELS[r]}
        </Badge>
      ))}
      {u.profileLabel && (
        <Badge variant="muted">
          {u.profileLocked && <Lock className="mr-1 inline size-3" />}
          {u.profileLabel}
        </Badge>
      )}
    </>
  );
}

export function UserAccountButtons({ u, onChanged }: { u: UserDto; onChanged: () => void | Promise<void> }) {
  const confirm = useConfirm();
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [rolesOpen, setRolesOpen] = useState(false);
  const { me } = useAuth();
  // 兼用にできるのは、店員・店舗責任者・受付(全体管理者が設定)と、全体管理者本人(自分の行だけ)
  const isStaff = u.role === "CLERK" || u.role === "SHOP_MANAGER" || u.role === "RECEPTION" || (u.role === "ADMIN" && u.id === me?.user.id);
  const hasCustomer = u.role === "CUSTOMER" || u.customerMode;
  return (
    <>
      {isStaff && (
        <Button
          size="sm"
          variant="outline"
          disabled={act.pending}
          onClick={async () => {
            const to = !u.customerMode;
            if (!(await confirm(to ? `${u.nickname}さんを、お客様(ウォレット・マイページ)としても使えるようにします。` : `${u.nickname}さんのお客様としての利用をやめます(残高があるときはできません)。`))) return;
            void act.run(async () => {
              await api(`/admin/users/${u.id}/customer-mode`, { method: "PATCH", body: { enabled: to } });
              await onChanged();
            });
          }}
        >
          <ShoppingBag className="!size-4" /> {u.customerMode ? "お客様兼用をやめる" : "お客様としても使う"}
        </Button>
      )}
      {hasCustomer && (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)} disabled={act.pending}>
          <UserRound className="!size-4" /> 属性
        </Button>
      )}
      {u.role !== "CUSTOMER" && (
        <Button size="sm" variant="outline" onClick={() => setRolesOpen(true)} disabled={act.pending}>
          <ShieldCheck className="!size-4" /> 役割
        </Button>
      )}
      {rolesOpen && <RolesDialog u={u} viewer="ADMIN" onClose={() => setRolesOpen(false)} onChanged={onChanged} />}
      {act.error && <span className="w-full text-xs text-destructive">{act.error}</span>}
      {open && <ProfileDialog u={u} onClose={() => setOpen(false)} onSaved={onChanged} />}
    </>
  );
}

function ProfileDialog({ u, onClose, onSaved }: { u: UserDto; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [choices, setChoices] = useState<ProfileChoiceAdmin[]>([]);
  const [choice, setChoice] = useState(u.profileChoiceId ?? NONE);
  const [school, setSchool] = useState(u.schoolName ?? "");
  const [locked, setLocked] = useState(u.profileLocked);
  const act = useAction();
  useEffect(() => {
    api<{ choices: ProfileChoiceAdmin[] }>("/admin/settings/profile").then((r) => setChoices(r.choices)).catch(() => undefined);
  }, []);
  const cur = choices.find((c) => c.id === choice);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{u.nickname}さんの属性</DialogTitle>
        <DialogDescription>全体管理者だけが設定できます。「固定」にすると、本人はマイページで変えられません。</DialogDescription>
        <Field label="属性">
          <Select value={choice} onValueChange={(v) => setChoice(v)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>未設定</SelectItem>
              {choices.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.label}
                  {c.bulkOnly ? "(一括登録だけ)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {cur?.askSchool && (
          <Field label="学校名">
            <Input value={school} onChange={(e) => setSchool(e.target.value)} maxLength={SCHOOL_NAME_MAX} />
          </Field>
        )}
        <label className="flex items-center justify-between gap-3 text-sm font-medium">
          本人が変えられないように固定する
          <Switch checked={locked && choice !== NONE} disabled={choice === NONE} onCheckedChange={setLocked} />
        </label>
        <ErrorText message={act.error} />
        <Button
          disabled={act.pending}
          onClick={() =>
            void act.run(async () => {
              await api(`/admin/users/${u.id}/profile`, { method: "PUT", body: { choiceId: choice === NONE ? null : choice, schoolName: cur?.askSchool ? school.trim() || null : null, locked: locked && choice !== NONE } });
              await onSaved();
              onClose();
            })
          }
        >
          保存する
        </Button>
      </DialogContent>
    </Dialog>
  );
}
