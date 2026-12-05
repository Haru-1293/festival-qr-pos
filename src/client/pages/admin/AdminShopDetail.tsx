import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import type { ShopDto, ShopGroupDto } from "@shared/api";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAction } from "@/lib/useAction";
import { api } from "@/lib/api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ShopDescriptionCard } from "@/pages/shop/ShopSettings";
import { ShopDetailView } from "@/pages/shop/ShopDetailView";

/** 全体管理者が店舗を選んで見る、店舗別の売上・取引履歴(店舗ID・店舗コードもここで見る) */
export function AdminShopDetail() {
  const { shopId = "" } = useParams();
  return (
    <div className="flex flex-col gap-4">
      <ShopIdentityCard shopId={shopId} />
      <ShopDescriptionCard shopId={shopId} />
      <ShopDetailView shopId={shopId} backTo="/admin/shops" historyTo={`/admin/shops/${shopId}/history`} />
    </div>
  );
}

/** 店舗ID(変更できない内部のID)と、お客様向けURLに使う店舗コード(変更できる) */
function ShopIdentityCard({ shopId }: { shopId: string }) {
  const [shop, setShop] = useState<ShopDto | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [groups, setGroups] = useState<ShopGroupDto[]>([]);
  const act = useAction();
  const load = useCallback(async () => {
    const [r, g] = await Promise.all([api<{ shops: ShopDto[] }>("/admin/shops"), api<{ groups: ShopGroupDto[] }>("/admin/shop-groups")]);
    setShop(r.shops.find((s) => s.id === shopId) ?? null);
    setGroups(g.groups);
  }, [shopId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  if (!shop) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>店舗ID・店舗コード・グループ</CardTitle>
        <CardDescription>店舗IDは内部で使う変更できないIDです。店舗コードは、お客様向けのメニューページのURL(/shop/店舗コード)に使われ、あとから変えられます。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className="w-20 shrink-0 text-muted-foreground">店舗ID</span>
          <code className="break-all rounded bg-muted px-2 py-1 text-xs">{shop.id}</code>
        </p>
        {code === null ? (
          <p className="flex flex-wrap items-center gap-2">
            <span className="w-20 shrink-0 text-muted-foreground">店舗コード</span>
            <code className="rounded bg-muted px-2 py-1 text-xs">{shop.code}</code>
            <a className="text-xs underline" href={`/shop/${shop.code}`} target="_blank" rel="noreferrer">
              メニューのページを開く
            </a>
            <Button size="sm" variant="outline" onClick={() => setCode(shop.code)}>
              コードを変更
            </Button>
          </p>
        ) : (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act.run(async () => {
                await api(`/admin/shops/${shopId}`, { method: "PATCH", body: { code } });
                setCode(null);
                await load();
              });
            }}
          >
            <span className="w-20 shrink-0 text-muted-foreground">店舗コード</span>
            <span className="text-xs text-muted-foreground">/shop/</span>
            <Input className="h-10 w-44" aria-label="店舗コード" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
            <Button size="sm" type="submit" disabled={act.pending}>
              保存
            </Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setCode(null)}>
              やめる
            </Button>
          </form>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-20 shrink-0 text-muted-foreground">グループ</span>
          <Select
            value={shop.groupId ?? "NONE"}
            disabled={act.pending}
            onValueChange={(v) =>
              void act.run(async () => {
                await api(`/admin/shops/${shopId}`, { method: "PATCH", body: { groupId: v === "NONE" ? null : v } });
                await load();
              })
            }
          >
            <SelectTrigger className="h-10 w-56" aria-label="グループ">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="NONE">グループなし</SelectItem>
              {groups.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {groups.length === 0 && <span className="text-xs text-muted-foreground">(グループは「店舗」画面で作ります)</span>}
        </div>
        <ErrorText message={act.error} />
      </CardContent>
    </Card>
  );
}
