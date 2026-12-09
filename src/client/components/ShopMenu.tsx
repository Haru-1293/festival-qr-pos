import { ChevronDown, MapPin, Monitor, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { ProductTabDto, PublicMenuItem, PublicShopDto } from "@shared/api";
import { CartLauncher, useMenuCart } from "@/components/CustomerCart";
import { MenuList } from "@/components/MenuList";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

/** 店舗画像の大きさ(小・中・大)。一覧用は大きめ、メニューの見出し用はやや小さめ */
export const SHOP_IMAGE_CLASS: Record<"list" | "head", Record<PublicShopDto["imageSize"], { cls: string; px: number }>> = {
  list: { SMALL: { cls: "size-12", px: 48 }, MEDIUM: { cls: "size-16", px: 64 }, LARGE: { cls: "size-28", px: 112 } },
  head: { SMALL: { cls: "size-10", px: 40 }, MEDIUM: { cls: "size-14", px: 56 }, LARGE: { cls: "size-24", px: 96 } },
};

/** 店舗名をタップするとメニュー(画像つき)が開く。トップページとマイページで共用 */
export function ShopMenu({ shop, defaultOpen = false }: { shop: PublicShopDto; defaultOpen?: boolean }) {
  const { money, me, settings } = useAuth();
  const [open, setOpen] = useState(defaultOpen);
  const [items, setItems] = useState<PublicMenuItem[] | null>(null);
  const [tabs, setTabs] = useState<ProductTabDto[]>([]);
  const [error, setError] = useState(false);
  const mc = useMenuCart(shop.id, items);
  // お客様がログインしていて、全体管理者がカート入りQRをオンにしているときだけ、カートを使える
  const cartOn = settings.cartOrder && me?.user.role === "CUSTOMER";
  useEffect(() => {
    if (!open || items) return;
    api<{ items: PublicMenuItem[]; tabs: ProductTabDto[] }>(`/public/shops/${shop.id}/menu`)
      .then((r) => {
        setTabs(r.tabs ?? []);
        setItems(r.items);
      })
      .catch(() => setError(true));
  }, [open, items, shop.id]);
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center">
        <button className="flex min-w-[15rem] flex-1 basis-60 items-center gap-3 p-4 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          {shop.imageUrl ? (
            <img src={shop.imageUrl} alt="" width={SHOP_IMAGE_CLASS.head[shop.imageSize].px} height={SHOP_IMAGE_CLASS.head[shop.imageSize].px} loading="lazy" className={cn("shrink-0 rounded-xl bg-muted object-cover", SHOP_IMAGE_CLASS.head[shop.imageSize].cls)} />
          ) : (
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
              <Store className="size-5" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block break-words text-base font-bold">{shop.name}</span>
            {shop.location && (
              <span className="mt-0.5 flex items-center gap-1 break-words text-xs text-muted-foreground">
                <MapPin className="size-3.5 shrink-0" /> {shop.location}
              </span>
            )}
          </span>
          <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        {shop.callBoard && (
          <Button asChild variant="outline" size="sm" className="mb-3 ml-4 mr-3 shrink-0 sm:my-2 sm:ml-auto">
            <Link to={`/board/${shop.code}`}>
              <Monitor className="!size-4" /> 呼び出し状況を見る
            </Link>
          </Button>
        )}
      </div>
      {open && (
        <CardContent className="flex flex-col gap-3 border-t border-border pt-3">
          {shop.description && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{shop.description}</p>}
          {error && <p className="text-sm text-muted-foreground">メニューを読み込めませんでした</p>}
          {!items && !error && (
            <ul className="grid gap-2.5 sm:grid-cols-2" aria-busy="true" aria-label="読み込み中">
              {[0, 1, 2, 3].map((i) => (
                <li key={i} className="flex animate-pulse items-start gap-3 rounded-xl bg-card p-2.5">
                  <span className="size-16 shrink-0 rounded-xl bg-muted" />
                  <span className="flex-1 space-y-2 pt-1">
                    <span className="block h-4 w-2/3 rounded bg-muted" />
                    <span className="block h-3 w-1/3 rounded bg-muted" />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {items?.length === 0 && <p className="text-sm text-muted-foreground">メニューは準備中です</p>}
          {items && items.length > 0 && <MenuList items={items} tabs={tabs} money={money} cart={cartOn ? mc : undefined} />}
          {cartOn && items && items.length > 0 && <CartLauncher shopId={shop.id} shopName={shop.name} mc={mc} />}
        </CardContent>
      )}
    </Card>
  );
}


