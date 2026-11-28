import { ArrowLeft, UtensilsCrossed } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { PublicShopDto } from "@shared/api";
import { ShopMenu } from "@/components/ShopMenu";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

/**
 * ログイン不要のメニューページ(`/menu` は全店舗、`/menu/:shopId` は1店舗)。
 * URLやQRコードで配って使える。登録・ログインへの案内は出さない。
 */
export function PublicMenuPage() {
  const { shopId } = useParams();
  const { settings } = useAuth();
  const [shops, setShops] = useState<PublicShopDto[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api<{ shops: PublicShopDto[] }>("/public/shops")
      .then((r) => setShops(r.shops))
      .catch(() => setFailed(true));
  }, []);
  const list = shops && (shopId ? shops.filter((s) => s.id === shopId) : shops);
  return (
    <div className="min-h-dvh">
      <header className="bg-primary px-4 py-6 text-center text-primary-foreground">
        <h1 className="flex items-center justify-center gap-2 text-xl font-extrabold">
          <UtensilsCrossed className="size-5" /> {settings.festivalName} メニュー
        </h1>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-5">
        {shopId && (
          <Button asChild variant="ghost" size="sm" className="self-start">
            <Link to="/menu">
              <ArrowLeft className="!size-4" /> すべての店舗
            </Link>
          </Button>
        )}
        {failed && <p className="text-sm text-muted-foreground">メニューを読み込めませんでした。時間をおいて開き直してください</p>}
        {!list && !failed && <p className="text-sm text-muted-foreground">読み込み中…</p>}
        {list?.length === 0 && <p className="text-sm text-muted-foreground">{shopId ? "この店舗は見つかりません(営業していない可能性があります)" : "まだ店舗が登録されていません"}</p>}
        <div className="grid items-start gap-3 md:grid-cols-2">
          {list?.map((s) => (
            <div key={s.id} className="flex flex-col gap-1">
              <ShopMenu shop={s} defaultOpen={!!shopId} />
              {!shopId && (
                <Link to={`/menu/${s.id}`} className="self-end text-xs text-muted-foreground underline">
                  この店舗だけのページ
                </Link>
              )}
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
