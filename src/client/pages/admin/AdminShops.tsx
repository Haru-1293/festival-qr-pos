import { PageSkeleton } from "@/components/ui/skeleton";
import { Store, UserPlus } from "lucide-react";
import { Link } from "react-router-dom";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { ShopDto, ShopGroupDto } from "@shared/api";
import { ErrorText, Field } from "@/components/Shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAction } from "@/lib/useAction";
import { useConfirm } from "@/lib/confirm";

const STATUS_LABEL: Record<ShopDto["status"], string> = {
  ACTIVE: "営業中",
  SUSPENDED: "停止中",
  CLOSED: "終了",
};

/** 既存の店舗に、店舗責任者を追加する(1つの店舗に何人でも置ける) */
function AddManagerDialog({ shop, onClose }: { shop: ShopDto; onClose: () => void }) {
  const [managers, setManagers] = useState<{ id: string; nickname: string; loginId: string | null; status: string }[] | null>(null);
  const [nick, setNick] = useState("");
  const [login, setLogin] = useState("");
  const [pass, setPass] = useState("");
  const [added, setAdded] = useState<string | null>(null);
  const act = useAction();
  const load = useCallback(async () => {
    setManagers((await api<{ managers: { id: string; nickname: string; loginId: string | null; status: string }[] }>(`/admin/shops/${shop.id}/managers`)).managers);
  }, [shop.id]);
  useEffect(() => {
    void load().catch(() => setManagers([]));
  }, [load]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAdded(null);
    void act.run(async () => {
      await api("/admin/users/shop-manager", { body: { shopId: shop.id, loginId: login.trim(), password: pass, nickname: nick.trim() } });
      setAdded(`${nick.trim()} さんを追加しました。ログインIDとパスワードを本人に直接伝えてください`);
      setNick("");
      setLogin("");
      setPass("");
      await load();
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !act.pending && onClose()}>
      <DialogContent onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle>{shop.displayName} に店舗責任者を追加</DialogTitle>
        <DialogDescription>1つの店舗に、店舗責任者を何人でも置けます。</DialogDescription>
        <div className="rounded-lg bg-muted px-3 py-2 text-sm">
          <p className="mb-1 font-semibold">いまの店舗責任者</p>
          {managers === null ? (
            <PageSkeleton rows={2} />
          ) : managers.length === 0 ? (
            <p className="text-muted-foreground">まだいません</p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {managers.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">{m.nickname}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {m.loginId ?? "IDなし"}
                    {m.status !== "ACTIVE" && "(停止中)"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="表示名">
            <Input value={nick} onChange={(e) => setNick(e.target.value)} maxLength={20} required />
          </Field>
          <Field label="ログインID">
            <Input value={login} onChange={(e) => setLogin(e.target.value)} autoCapitalize="none" required />
          </Field>
          <Field label="初期パスワード" hint="8文字以上。本人に直接伝えてください">
            <Input value={pass} onChange={(e) => setPass(e.target.value)} minLength={8} autoComplete="off" required />
          </Field>
          <ErrorText message={act.error} />
          {added && <p className="rounded-lg bg-secondary px-3 py-2 text-sm font-medium">{added}</p>}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={act.pending}>
              閉じる
            </Button>
            <Button type="submit" className="flex-1" disabled={act.pending}>
              {act.pending ? "追加中…" : "責任者を追加"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AdminShops() {
  const confirm = useConfirm();
  const [shops, setShops] = useState<ShopDto[]>([]);
  const [groups, setGroups] = useState<ShopGroupDto[]>([]);
  const [name, setName] = useState("");
  const [newCode, setNewCode] = useState("");
  const [addFor, setAddFor] = useState<ShopDto | null>(null);
  const create = useAction();
  const row = useAction();

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([api<{ shops: ShopDto[] }>("/admin/shops"), api<{ groups: ShopGroupDto[] }>("/admin/shop-groups")]);
    setShops(a.shops);
    setGroups(b.groups);
  }, []);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void create.run(async () => {
      await api("/admin/shops", { body: { name, displayName: name, ...(newCode.trim() ? { code: newCode.trim() } : {}) } });
      setName("");
      setNewCode("");
      await load();
    });
  };

  const setStatus = async (s: ShopDto, status: ShopDto["status"]) => {
    if (status !== "ACTIVE" && !(await confirm(`${s.displayName} を「${STATUS_LABEL[status]}」にしますか?`, { destructive: true }))) return;
    void row.run(async () => {
      await api(`/admin/shops/${s.id}`, { method: "PATCH", body: { status } });
      await load();
    });
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Store className="size-5" /> 店舗(クラス・団体)を追加
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <Field label="店舗名" hint="例: 2年A組 焼きそば">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} required />
            </Field>
            <Field label="呼び出しボードのID(店舗コード)" hint="任意。呼び出しボードやお客様向けページのURLに使われます(例: yakisoba → /board/yakisoba)。空欄なら自動で決まり、あとから変えられます。英数字(小文字)とハイフンで2〜20文字">
              <Input value={newCode} onChange={(e) => setNewCode(e.target.value)} maxLength={20} placeholder="例: 2a-yakisoba" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            </Field>
            <ErrorText message={create.error} />
            <Button type="submit" disabled={create.pending}>
              {create.pending ? "追加中…" : "追加する"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>店舗一覧</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          <ErrorText message={row.error} />
          {shops.length === 0 && <p className="py-2 text-sm text-muted-foreground">まだ店舗がありません</p>}
          {shops.map((s, i) => (
            <div key={s.id}>
              {groups.length > 0 && (i === 0 || shops[i - 1].groupId !== s.groupId) && (
                <p className="pb-1 pt-3 text-xs font-bold text-muted-foreground">{groups.find((g) => g.id === s.groupId)?.name ?? "グループなし"}</p>
              )}
              <div className="flex items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <Link to={`/admin/shops/${s.id}`} className="block truncate font-semibold hover:underline">
                  {s.displayName}
                </Link>
                <Badge variant={s.status === "ACTIVE" ? "default" : "warning"} className="mt-1">
                  {STATUS_LABEL[s.status]}
                </Badge>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="outline" onClick={() => setAddFor(s)}>
                  <UserPlus className="!size-4" /> 責任者を追加
                </Button>
                <Button size="sm" variant="outline" disabled={row.pending} onClick={() => setStatus(s, s.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE")}>
                  {s.status === "ACTIVE" ? "停止" : "再開"}
                </Button>
              </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
      <GroupsCard groups={groups} onChanged={load} />
      {addFor && <AddManagerDialog shop={addFor} onClose={() => setAddFor(null)} />}
    </div>
  );
}

/** 店舗のグループ(学年ごと、など)。作る・名前を変える・消すのは全体管理者。グループなしの店舗もよい */
function GroupsCard({ groups, onChanged }: { groups: ShopGroupDto[]; onChanged: () => Promise<void> }) {
  const confirm = useConfirm();
  const [name, setName] = useState("");
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  const act = useAction();
  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle>店舗のグループ</CardTitle>
        <CardDescription>学年ごと・エリアごとなど、店舗をまとめる区分です(使わなくてもかまいません)。お客様の店舗一覧ではグループごとに並びます。店舗をどのグループに入れるかは、各店舗を開いた画面で選びます。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ul className="flex flex-col divide-y divide-border">
          {groups.length === 0 && <li className="py-2 text-sm text-muted-foreground">グループはまだありません</li>}
          {groups.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              {edit?.id === g.id ? (
                <>
                  <Input aria-label="グループの名前" className="h-10 min-w-0 flex-1" maxLength={30} value={edit.name} onChange={(e) => setEdit({ id: g.id, name: e.target.value })} />
                  <Button
                    size="sm"
                    disabled={act.pending || !edit.name.trim()}
                    onClick={() =>
                      void act.run(async () => {
                        await api(`/admin/shop-groups/${g.id}`, { method: "PATCH", body: { name: edit.name } });
                        setEdit(null);
                        await onChanged();
                      })
                    }
                  >
                    保存
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>
                    やめる
                  </Button>
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate font-semibold">{g.name}</span>
                  <span className="text-xs text-muted-foreground">{g.shopCount}店舗</span>
                  <Button size="sm" variant="outline" onClick={() => setEdit({ id: g.id, name: g.name })}>
                    名前を変更
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={act.pending}
                    onClick={async () => {
                      if (!(await confirm(`グループ「${g.name}」を削除しますか?(所属する${g.shopCount}店舗は「グループなし」になります。店舗は消えません)`, { destructive: true }))) return;
                      void act.run(async () => {
                        await api(`/admin/shop-groups/${g.id}`, { method: "DELETE" });
                        await onChanged();
                      });
                    }}
                  >
                    削除
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void act.run(async () => {
              await api("/admin/shop-groups", { body: { name, sortOrder: groups.length } });
              setName("");
              await onChanged();
            });
          }}
        >
          <Input aria-label="追加するグループの名前" placeholder="グループの名前(例: 1年生)" className="h-11 min-w-0 flex-1" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={act.pending || !name.trim()}>
            追加
          </Button>
        </form>
        <ErrorText message={act.error} />
      </CardContent>
    </Card>
  );
}
