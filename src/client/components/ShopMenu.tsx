import { ChevronDown, MapPin, Monitor, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { PublicMenuItem, PublicMenuSegment, PublicShopDto } from "@shared/api";
import { Badge } from "@/components/ui/badge";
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
  const { money } = useAuth();
  const [open, setOpen] = useState(defaultOpen);
  const [items, setItems] = useState<PublicMenuItem[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open || items) return;
    api<{ items: PublicMenuItem[] }>(`/public/shops/${shop.id}/menu`)
      .then((r) => setItems(r.items))
      .catch(() => setError(true));
  }, [open, items, shop.id]);
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center">
        <button className="flex min-w-[11rem] flex-1 basis-44 items-center gap-3 p-4 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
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
          <Button asChild variant="outline" size="sm" className="my-2 ml-auto mr-3 shrink-0">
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
          {!items && !error && <p className="text-sm text-muted-foreground">読み込み中…</p>}
          {items?.length === 0 && <p className="text-sm text-muted-foreground">メニューは準備中です</p>}
          <ul className="flex flex-col gap-3">
            {items?.map((it, i) =>
              it.kind === "SET" && it.segments && it.segments.length > 0 ? (
                <SetEntry key={i} it={it} money={money} />
              ) : (
                <li key={i} className={cn("flex items-start gap-3 text-sm", it.soldOut && "opacity-50")}>
                  {it.imageUrl && <img src={it.imageUrl} alt="" width={64} height={64} loading="lazy" decoding="async" className="size-16 shrink-0 rounded-lg bg-muted object-cover" />}
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-semibold">
                      {it.name} {it.kind === "SET" && <Badge variant="muted">セット</Badge>} {it.soldOut && <Badge variant="destructive">売り切れ</Badge>}
                    </p>
                    {it.description && <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-muted-foreground">{it.description}</p>}
                  </div>
                  <p className="shrink-0 whitespace-nowrap font-bold">{it.price === null ? "" : money(it.price)}</p>
                </li>
              ),
            )}
          </ul>
        </CardContent>
      )}
    </Card>
  );
}

const signed = (n: number, money: (n: number) => string) => (n > 0 ? `+${money(n)}` : n < 0 ? `−${money(-n)}` : "");

/** セットはタップで内訳が開く(セット名 → 内訳の区分 → 選べるもの) */
function SetEntry({ it, money }: { it: PublicMenuItem; money: (n: number) => string }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={cn("rounded-xl border border-border text-sm", it.soldOut && "opacity-50")}>
      <button className="flex w-full items-start gap-3 p-2.5 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        {it.imageUrl && <img src={it.imageUrl} alt="" width={64} height={64} loading="lazy" decoding="async" className="size-16 shrink-0 rounded-lg bg-muted object-cover" />}
        <div className="min-w-0 flex-1">
          <p className="break-words font-semibold">
            {it.name} <Badge variant="muted">セット</Badge> {it.soldOut && <Badge variant="destructive">売り切れ</Badge>}
          </p>
          {it.description && <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-muted-foreground">{it.description}</p>}
        </div>
        <p className="shrink-0 whitespace-nowrap font-bold">{it.price === null ? "" : money(it.price)}</p>
        <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="flex flex-col gap-1.5 border-t border-border p-2.5">
          {it.segments?.map((g, gi) => (
            <SegmentEntry key={gi} g={g} money={money} />
          ))}
        </div>
      )}
    </li>
  );
}

function SegmentEntry({ g, money }: { g: PublicMenuSegment; money: (n: number) => string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg bg-muted/50">
      <button className="flex w-full items-center gap-2 px-2.5 py-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="min-w-0 flex-1 break-words font-semibold">{g.name}</span>
        <Badge variant={g.required ? "default" : "muted"}>{g.required ? "必須" : "任意"}</Badge>
        <span className="shrink-0 text-xs text-muted-foreground">{g.pickCount}つ選ぶ</span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul className="flex flex-col gap-2 px-2.5 pb-2.5">
          {g.items.map((x, xi) => (
            <li key={xi} className={cn("flex items-center gap-2", x.soldOut && "opacity-50")}>
              {x.imageUrl && <img src={x.imageUrl} alt="" width={40} height={40} loading="lazy" decoding="async" className="size-10 shrink-0 rounded-md bg-background object-cover" />}
              <span className="min-w-0 flex-1 break-words">
                {x.name} {x.soldOut && <Badge variant="destructive">売り切れ</Badge>}
              </span>
              <span className={cn("shrink-0 whitespace-nowrap text-xs font-semibold", x.surcharge < 0 && "text-emerald-700 dark:text-emerald-400")}>{signed(x.surcharge, money)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
