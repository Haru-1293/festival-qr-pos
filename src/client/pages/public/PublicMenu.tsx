import { SiteFooter } from "@/components/SiteFooter";
import { ChevronRight, Home, MapPin, UtensilsCrossed } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import type { PublicShopDto } from "@shared/api";
import { SHOP_IMAGE_CLASS, ShopMenu } from "@/components/ShopMenu";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

function usePublicShops() {
  const [shops, setShops] = useState<PublicShopDto[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api<{ shops: PublicShopDto[] }>("/public/shops")
      .then((r) => setShops(r.shops))
      .catch(() => setFailed(true));
  }, []);
  return { shops, failed };
}

/** ログイン不要のページの共通の枠(上にホームへ戻るリンクを付ける) */
function PublicFrame({ title, children }: { title: string; children: ReactNode }) {
  const { settings } = useAuth();
  return (
    <div className="min-h-dvh">
      <header className="bg-primary px-4 py-5 text-primary-foreground">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <Button asChild variant="secondary" size="sm" className="shrink-0">
            <Link to="/" aria-label="ホームへ">
              <Home className="!size-4" /> ホーム
            </Link>
          </Button>
          <div className="min-w-0 flex-1 text-right">
            <p className="truncate text-xs opacity-90">{settings.festivalName}</p>
            <h1 className="flex items-center justify-end gap-2 truncate text-lg font-extrabold">
              <UtensilsCrossed className="size-5 shrink-0" /> {title}
            </h1>
          </div>
        </div>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-5">{children}</main>
      <SiteFooter />
    </div>
  );
}

/** /shop: 店舗の一覧(店舗名・場所・紹介。メニューは載せず、店舗ごとのページへ進む) */
export function ShopListPage() {
  return (
    <PublicFrame title="店舗一覧">
      <ShopListContent base="/shop" />
    </PublicFrame>
  );
}

/** 店舗一覧の中身(/shop と、マイページの /my/shops で共通。base は店舗ごとのページの手前のパス) */
export function ShopListContent({ base }: { base: string }) {
  const { shops, failed } = usePublicShops();
  return (
    <>
      {failed && <p className="text-sm text-muted-foreground">店舗を読み込めませんでした。時間をおいて開き直してください</p>}
      {!shops && !failed && <p className="text-sm text-muted-foreground">読み込み中…</p>}
      {shops?.length === 0 && <p className="text-sm text-muted-foreground">まだ店舗が登録されていません</p>}
      <ul className="grid items-start gap-3 md:grid-cols-2">
        {shops?.map((s, i) => (
          <li key={s.id} className="contents">
            {shops.some((x) => x.group) && (i === 0 || shops[i - 1].group !== s.group) && (
              <h2 className="pt-2 text-sm font-bold text-muted-foreground md:col-span-2">{s.group ?? "その他"}</h2>
            )}
            <div>
            <Link to={`${base}/${s.code}`} className="flex items-start gap-3 rounded-2xl bg-card p-4 shadow-sm transition-colors hover:bg-accent">
              {s.imageUrl && <img src={s.imageUrl} alt="" width={SHOP_IMAGE_CLASS.list[s.imageSize].px} height={SHOP_IMAGE_CLASS.list[s.imageSize].px} loading="lazy" className={`shrink-0 rounded-xl bg-muted object-cover ${SHOP_IMAGE_CLASS.list[s.imageSize].cls}`} />}
              <span className="min-w-0 flex-1">
                <span className="block break-words text-base font-bold">{s.name}</span>
                {s.location && (
                  <span className="mt-1 flex items-center gap-1 break-words text-sm text-muted-foreground">
                    <MapPin className="size-4 shrink-0" /> {s.location}
                  </span>
                )}
                {s.description && <span className="mt-2 block whitespace-pre-wrap break-words text-sm">{s.description}</span>}
                <span className="mt-2 block text-xs font-semibold text-primary">メニューを見る</span>
              </span>
              <ChevronRight className="mt-1 size-5 shrink-0 text-muted-foreground" />
            </Link>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** /shop/店舗コード: 1店舗のメニュー */
export function ShopMenuPage() {
  const { code } = useParams();
  const { shops } = usePublicShops();
  const shop = shops?.find((s) => s.code === code?.toLowerCase());
  return (
    <PublicFrame title={shop?.name ?? "メニュー"}>
      <ShopMenuContent base="/shop" />
    </PublicFrame>
  );
}

/** 1店舗のメニューの中身(/shop/:code と /my/shops/:code で共通) */
export function ShopMenuContent({ base }: { base: string }) {
  const { code } = useParams();
  const { shops, failed } = usePublicShops();
  const shop = shops?.find((s) => s.code === code?.toLowerCase());
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="self-start">
        <Link to={base}>
          <ChevronRight className="!size-4 rotate-180" /> 店舗一覧
        </Link>
      </Button>
      {failed && <p className="text-sm text-muted-foreground">メニューを読み込めませんでした。時間をおいて開き直してください</p>}
      {!shops && !failed && <p className="text-sm text-muted-foreground">読み込み中…</p>}
      {shops && !shop && <p className="text-sm text-muted-foreground">この店舗は見つかりません(営業していない可能性があります)</p>}
      {shop && <ShopMenu shop={shop} defaultOpen />}
    </>
  );
}

/** 旧URL(/menu, /menu/…)から新しいURLへ */
export function LegacyMenuRedirect() {
  const { shopId } = useParams();
  const { shops } = usePublicShops();
  if (!shopId) return <Navigate to="/shop" replace />;
  if (!shops) return null;
  const s = shops.find((x) => x.id === shopId || x.code === shopId);
  return <Navigate to={s ? `/shop/${s.code}` : "/shop"} replace />;
}
