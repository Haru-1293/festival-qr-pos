import { PageSkeleton } from "@/components/ui/skeleton";
import { Ban, Check, CloudOff, Minus, Plus, Search, Settings2, Tag, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ProductDto, SetDto } from "@shared/api";
import { CartScan } from "./CartScan";
import { SetPicker } from "@/components/SetPicker";
import { PriceView } from "@/components/PriceView";
import { ErrorText } from "@/components/Shell";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction } from "@/lib/useAction";
import { useCart } from "@/lib/useCart";
import { useCatalog } from "@/lib/useCatalog";
import { cn } from "@/lib/utils";
import { Checkout } from "./Checkout";
import { CartBar, CartPanel, cartTotals } from "./CartPanel";

const CART_MIN = 280;
const CART_MAX = 720;
const CART_DEFAULT = 384;

function hm(ms: number) {
  return new Date(ms).toLocaleTimeString("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * レジ画面(店員・店舗責任者)。商品をタップしてカートに入れ、会計へ進む。
 * カートの点数・金額は画面上部に常に出る(広い画面では右にカート欄)。値下げ・売り切れはリアルタイムに反映される
 */
export function PosCatalog({ shopId }: { shopId: string }) {
  const { money, settings } = useAuth();
  const { catalog, offline, refresh } = useCatalog(shopId);
  const [tag, setTag] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const first = useRef(true);
  const toggle = useAction();
  const { cart, add, change, remove, clear } = useCart(shopId);
  const [picking, setPicking] = useState<SetDto | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [query, setQuery] = useState("");
  const [manage, setManage] = useState(false);

  // 価格・売り切れが変わったら、画面上部に知らせる(最初の読み込みでは出さない)
  const prev = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (!catalog) return;
    const now = new Map(catalog.products.map((p) => [p.id, `${p.salePrice}|${p.soldOut}`]));
    if (!first.current) {
      const changed = catalog.products.filter((p) => prev.current.get(p.id) !== now.get(p.id));
      if (changed.length > 0) {
        setNotice(
          `${changed
            .slice(0, 3)
            .map((p) => p.name)
            .join("、")}${changed.length > 3 ? ` ほか${changed.length - 3}件` : ""} が更新されました`,
        );
        const t = window.setTimeout(() => setNotice(null), 6000);
        prev.current = now;
        return () => window.clearTimeout(t);
      }
    }
    first.current = false;
    prev.current = now;
  }, [catalog]);

  const tags = useMemo(() => {
    const m = new Map<string, string>();
    catalog?.products.forEach((p) => p.tags.forEach((t) => m.set(t.id, t.name)));
    return [...m.entries()];
  }, [catalog]);
  const items = useMemo(
    () => (catalog?.products ?? []).filter((p) => (!tag || p.tags.some((t) => t.id === tag)) && (!query || p.name.includes(query))),
    [catalog, tag, query],
  );

  const setSoldOut = (p: ProductDto, soldOut: boolean) => {
    void toggle.run(async () => {
      await api(`/pos/${shopId}/products/${p.id}/sold-out`, {
        body: { soldOut },
      });
      await refresh();
    });
  };

  const setSetSoldOut = (s: SetDto, soldOut: boolean) => {
    void toggle.run(async () => {
      await api(`/pos/${shopId}/sets/${s.id}/sold-out`, { body: { soldOut } });
      await refresh();
    });
  };

  // 広い画面のカート欄の幅(ドラッグで変えられる。この端末に覚える)
  const [cartWidth, setCartWidth] = useState(() => {
    try {
      const v = Number(window.localStorage.getItem("pos.cartWidth"));
      return v >= CART_MIN && v <= CART_MAX ? v : CART_DEFAULT;
    } catch {
      return CART_DEFAULT;
    }
  });
  const resizeTo = (w: number) => {
    const next = Math.round(Math.min(CART_MAX, Math.max(CART_MIN, w)));
    setCartWidth(next);
    try {
      window.localStorage.setItem("pos.cartWidth", String(next));
    } catch {
      /* 覚えられなくても動く */
    }
  };
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = cartWidth;
    const move = (ev: PointerEvent) => resizeTo(startW + (startX - ev.clientX));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const { count, total } = cartTotals(cart, catalog?.products ?? [], catalog?.sets ?? []);
  // カートの中で、商品ごとに使われている個数(単品+セットの内訳)。セット選択の残数表示に使う
  const reserved = useMemo(() => {
    const m: Record<string, number> = {};
    for (const l of cart) {
      if (l.productId) m[l.productId] = (m[l.productId] ?? 0) + l.quantity;
      for (const ids of Object.values(l.picks ?? {})) for (const id of ids) m[id] = (m[id] ?? 0) + l.quantity;
    }
    return m;
  }, [cart]);
  const inCart = (id: string) => cart.filter((l) => l.productId === id || l.setId === id).reduce((a, l) => a + l.quantity, 0);

  const body = checkout ? (
    <div className="mx-auto w-full max-w-xl">
    <Checkout
      shopId={shopId}
      products={catalog?.products ?? []}
      sets={catalog?.sets ?? []}
      cart={cart}
      tagMode={catalog?.fulfillment.tagMode}
      onChange={change}
      onRemove={remove}
      onClose={() => setCheckout(false)}
      onFinished={() => {
        clear();
        setCheckout(false);
        void refresh();
      }}
    />
    </div>
  ) : (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      {offline && (
        <div role="status" className="flex items-center gap-2 rounded-xl bg-amber-100 px-3 py-2 text-sm font-medium text-amber-900">
          <CloudOff className="size-4 shrink-0" /> 通信できません。表示中の価格は最新でない可能性があります
        </div>
      )}
      {catalog?.cut && (
        <div className="flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
          <Tag className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {catalog.cut.name}:{catalog.cut.method === "PERCENT" ? `${catalog.cut.value}%引き` : `${money(catalog.cut.value)}引き`}
            {catalog.cut.endsAt ? `(${hm(catalog.cut.endsAt)}まで)` : ""}
          </span>
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-xl bg-secondary px-3 py-2 text-sm font-semibold text-secondary-foreground">
          {notice}
        </p>
      )}
      <ErrorText message={toggle.error} />

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="商品名で探す" className="h-10 pl-9 text-sm" aria-label="商品名で探す" />
        </div>
        {settings.cartOrder && (
          <CartScan
            shopId={shopId}
            onLoad={(loaded, nickname) => {
              for (const it of loaded) add(it.setId ? { setId: it.setId, picks: it.picks } : { productId: it.productId }, it.quantity);
              setNotice(`${nickname ? `${nickname}さんの` : "お客様の"}カート(${loaded.length}種類)をレジに入れました。クーポンは会計の画面で入力してください`);
            }}
          />
        )}
        <Button variant={manage ? "default" : "outline"} size="sm" className="h-10" onClick={() => setManage(!manage)} aria-pressed={manage}>
          <Settings2 className="!size-4" /> 売り切れ操作
        </Button>
      </div>

      {tags.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {[[null, "すべて"] as const, ...tags].map(([id, name]) => (
            <button
              key={id ?? "all"}
              onClick={() => setTag(id)}
              className={cn("h-9 shrink-0 rounded-full px-4 text-sm font-semibold", tag === id ? "bg-primary text-primary-foreground" : "bg-accent")}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {!catalog && <PageSkeleton />}
      {catalog && items.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">販売中の商品がありません</p>}
      {(catalog?.sets.length ?? 0) > 0 && (
        <section aria-label="セット" className="flex flex-col gap-2">
          <p className="text-sm font-bold text-muted-foreground">セット</p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
            {catalog!.sets.map((st) => (
              <Card key={st.id} className={cn("flex flex-col gap-2 p-3", !st.available && "opacity-60")}>
                <button
                  type="button"
                  className="flex flex-col gap-2 text-left disabled:cursor-not-allowed"
                  disabled={!st.available}
                  onClick={() => setPicking(st)}
                  aria-label={`${st.name}の内訳を選ぶ`}
                >
                  <p className="line-clamp-2 min-h-[2.5rem] text-sm font-bold leading-tight">{st.name}</p>
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-lg font-extrabold">
                      {st.cutAmount > 0 && <span className="mr-1 text-xs font-medium text-muted-foreground line-through">{money(st.price)}</span>}
                      {money(st.salePrice)}
                      {st.segments.some((g) => g.items.some((i) => i.surcharge > 0)) && <span className="text-sm">~</span>}
                    </span>
                    {inCart(st.id) > 0 ? <Badge>{inCart(st.id)}</Badge> : null}
                  </span>
                </button>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!st.available && <Badge variant="destructive">{st.unavailableReason === "NO_OPTIONS" ? "売り切れ(内訳なし)" : "売り切れ"}</Badge>}
                </div>
                {manage && (st.manualSoldOut ? (
                  <Button size="sm" variant="outline" onClick={() => setSetSoldOut(st, false)} disabled={toggle.pending}>
                    <Check className="!size-4" /> 販売再開
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => setSetSoldOut(st, true)} disabled={toggle.pending || !st.available}>
                    <Ban className="!size-4" /> 売り切れにする
                  </Button>
                ))}
              </Card>
            ))}
          </div>
          <p className="text-sm font-bold text-muted-foreground">単品</p>
        </section>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
        {items.map((p) => (
          <Card key={p.id} className={cn("flex flex-col gap-2 p-3", p.soldOut && "opacity-60")}>
            <button
              type="button"
              className="flex flex-col gap-2 text-left disabled:cursor-not-allowed"
              disabled={p.soldOut || p.salePrice === null}
              onClick={() => add({ productId: p.id }, 1)}
              aria-label={`${p.name}をカートに入れる`}
            >
              <p className="line-clamp-2 min-h-[2.5rem] text-sm font-bold leading-tight">{p.name}</p>
              <span className="flex items-center justify-between gap-2">
                <PriceView p={p} className="text-lg" />
                {inCart(p.id) > 0 ? <Badge>{inCart(p.id)}</Badge> : null}
              </span>
            </button>
            {inCart(p.id) > 0 && (
              <div className="flex items-center justify-between gap-1" role="group" aria-label={`${p.name}の個数`}>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="outline" className="size-8 px-0" aria-label={`${p.name}を1つ減らす`} onClick={() => change(`p:${p.id}`, -1)}>
                    <Minus className="!size-4" />
                  </Button>
                  <span className="w-6 text-center text-base font-bold">{inCart(p.id)}</span>
                  <Button size="sm" variant="outline" className="size-8 px-0" aria-label={`${p.name}を1つ増やす`} disabled={p.soldOut || p.salePrice === null} onClick={() => change(`p:${p.id}`, 1)}>
                    <Plus className="!size-4" />
                  </Button>
                </div>
                <button type="button" className="rounded p-2 text-muted-foreground hover:bg-accent" aria-label={`${p.name}をカートから削除`} onClick={() => remove(`p:${p.id}`)}>
                  <Trash2 className="size-4" />
                </button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              {p.soldOut && <Badge variant="destructive">{p.soldOutReason === "STOCK" ? "売り切れ(在庫なし)" : "売り切れ"}</Badge>}
              {!p.soldOut && p.trackStock && p.stockQty !== null && <Badge variant={p.stockQty <= 5 ? "warning" : "muted"}>残り{p.stockQty}</Badge>}
            </div>
            {manage && (p.manualSoldOut ? (
              <Button size="sm" variant="outline" onClick={() => setSoldOut(p, false)} disabled={toggle.pending}>
                <Check className="!size-4" /> 販売再開
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setSoldOut(p, true)} disabled={toggle.pending || p.soldOut}>
                <Ban className="!size-4" /> 売り切れにする
              </Button>
            ))}
          </Card>
        ))}
      </div>
      {picking && (
        <SetPicker
          set={picking}
          reserved={reserved}
          onClose={() => setPicking(null)}
          onAdd={(picks, q) => {
            add({ setId: picking.id, picks }, q);
            setPicking(null);
          }}
          onAddKeep={(picks, q) => add({ setId: picking.id, picks }, q)}
        />
      )}
    </div>
    <aside className="relative hidden shrink-0 lg:sticky lg:top-20 lg:block" style={{ width: cartWidth }}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="カート欄の幅を変える(ドラッグまたは左右キー)"
        tabIndex={0}
        className="absolute -left-2 top-0 z-10 flex h-full w-3 cursor-col-resize touch-none items-center justify-center rounded hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
        onPointerDown={startResize}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") resizeTo(cartWidth + 24);
          if (e.key === "ArrowRight") resizeTo(cartWidth - 24);
        }}
      >
        <span className="h-10 w-1 rounded-full bg-border" />
      </div>
      <CartPanel cart={cart} products={catalog?.products ?? []} sets={catalog?.sets ?? []} onChange={change} onRemove={remove} onClear={clear} onCheckout={() => setCheckout(true)} />
    </aside>
    </div>
  );
  return (
    <>
      {!checkout && <CartBar count={count} total={total} onCheckout={() => setCheckout(true)} className="lg:hidden" />}
      <div className="pt-3">{body}</div>
    </>
  );
}
