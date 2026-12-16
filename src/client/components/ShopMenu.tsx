import { ChevronDown, MapPin, Monitor, Store, Tag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { ProductTabDto, PublicMenuItem, PublicSaleInfo, PublicShopDto } from "@shared/api";
import { gaItem, setPromotion, trackEvent } from "@/lib/analytics";
import { CartLauncher, useMenuCart } from "@/components/CustomerCart";
import { MenuList } from "@/components/MenuList";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/api";
import { isCustomerMe, useAuth } from "@/lib/auth";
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
  const [sale, setSale] = useState<PublicSaleInfo | null>(null);
  const mc = useMenuCart(shop.id, items, shop.name);
  // お客様がログインしていて、全体管理者がカート入りQRをオンにしているときだけ、カートを使える
  const cartOn = settings.cartOrder && isCustomerMe(me);
  // GA4: メニューの表示(view_item_list)と、セールの表示(view_promotion)。同じ内容は1回だけ送る
  const sentList = useRef<string | null>(null);
  const sentPromo = useRef<string | null>(null);
  useEffect(() => {
    setPromotion(shop.id, sale ? { id: sale.id, name: sale.name } : null);
    if (!items || items.length === 0) return;
    const shopRef = { id: shop.id, name: shop.name };
    if (sentList.current !== shop.id) {
      sentList.current = shop.id;
      trackEvent("view_item_list", { item_list_id: shop.id, item_list_name: shop.name, items: items.slice(0, 50).map((it, i) => gaItem(it, shopRef, { index: i + 1, list: true })) });
    }
    if (sale && sentPromo.current !== sale.id) {
      sentPromo.current = sale.id;
      trackEvent("view_promotion", {
        creative_name: "メニューのセール表示",
        promotion_id: sale.id,
        promotion_name: sale.name,
        items: items.filter((it) => it.salePrice !== null).slice(0, 50).map((it, i) => gaItem(it, shopRef, { index: i + 1, list: true })),
      });
    }
  }, [items, sale, shop.id, shop.name]);
  // 開いている間は、値下げの開始・終了に追いつけるよう、ときどき取り直す(開始・終了の時刻ちょうどにも取り直す)
  useEffect(() => {
    if (!open) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      api<{ items: PublicMenuItem[]; tabs: ProductTabDto[]; serverTime?: number; sale?: PublicSaleInfo | null; nextSaleAt?: number | null }>(`/public/shops/${shop.id}/menu`)
        .then((r) => {
          if (!alive) return;
          setTabs(r.tabs ?? []);
          setItems(r.items);
          setSale(r.sale ?? null);
          setError(false);
          const skew = r.serverTime ? r.serverTime - Date.now() : 0;
          const edges = [r.sale?.endsAt, r.nextSaleAt].filter((t): t is number => typeof t === "number").map((t) => t - skew - Date.now());
          const wait = Math.min(60_000, Math.max(2_000, edges.length ? Math.min(...edges) + 500 : 60_000));
          timer = setTimeout(load, wait);
        })
        .catch(() => {
          if (!alive) return;
          setError((e) => e || true);
          timer = setTimeout(load, 60_000);
        });
    };
    load();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [open, shop.id]);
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
          {sale && (
            <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm" role="status">
              <Tag className="mt-0.5 size-4 shrink-0 text-destructive" />
              <p className="min-w-0 break-words">
                <span className="font-bold text-destructive">{sale.name}</span>
                <span className="ml-1.5">{sale.method === "PERCENT" ? `対象の商品が${sale.value}%引き` : `対象の商品が${money(sale.value)}引き`}</span>
                {sale.endsAt && <span className="ml-1.5 text-muted-foreground">{new Date(sale.endsAt).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}まで</span>}
              </p>
            </div>
          )}
          {error && !items && <p className="text-sm text-muted-foreground">メニューを読み込めませんでした</p>}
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
          {items && items.length > 0 && <MenuList items={items} tabs={tabs} money={money} cart={cartOn ? mc : undefined} shop={{ id: shop.id, name: shop.name }} />}
          {cartOn && items && items.length > 0 && <CartLauncher shopId={shop.id} shopName={shop.name} mc={mc} />}
        </CardContent>
      )}
    </Card>
  );
}


