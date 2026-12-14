import { Minus, Plus, ShoppingCart } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PublicMenuItem, SetDto } from "@shared/api";
import { QrCodeView } from "@/components/QrCodeView";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { gaItem, trackEvent } from "@/lib/analytics";
import { useAction } from "@/lib/useAction";
import { toCartItems, useCart, type CartLine } from "@/lib/useCart";
import { cn } from "@/lib/utils";

/** 公開メニューのセットを、内訳を選ぶ画面(SetPicker)が読める形にする */
export function publicSetToDto(it: PublicMenuItem): SetDto {
  return {
    id: it.id,
    name: it.name,
    price: it.price ?? 0,
    salePrice: it.salePrice ?? it.price ?? 0,
    cutAmount: it.salePrice !== null && it.price !== null ? it.price - it.salePrice : 0,
    description: it.description,
    imageUrl: it.imageUrl,
    status: "ACTIVE",
    manualSoldOut: it.soldOut,
    discountable: true,
    sortOrder: 0,
    available: !it.soldOut,
    unavailableReason: it.soldOut ? "MANUAL" : null,
    segments: (it.segments ?? []).map((g, i) => ({
      id: g.id,
      name: g.name,
      required: g.required,
      pickCount: g.pickCount,
      allowDuplicate: g.allowDuplicate,
      sortOrder: i,
      items: g.items.map((x) => ({ productId: x.productId, blank: x.blank, imageUrl: x.imageUrl, name: x.name, surcharge: x.surcharge, disabled: x.soldOut, disabledReason: x.soldOut ? ("SOLD_OUT" as const) : null, stockQty: null })),
    })),
  };
}

/** お客様のカート(端末に保存)。お客様のカート入りQRに使う。メニューの商品ごとの「カートに入れる」を支える */
export function useMenuCart(shopId: string, items: PublicMenuItem[] | null, shopName = "") {
  const { me } = useAuth();
  const cart = useCart(shopId, `festival-my-cart:${me?.user.id ?? "anon"}`);
  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  const segItem = useMemo(() => {
    const m = new Map<string, { name: string; surcharge: number }>();
    for (const it of items ?? []) for (const g of it.segments ?? []) for (const x of g.items) m.set(x.productId, { name: x.name, surcharge: x.surcharge });
    return m;
  }, [items]);
  /** 1点あたりの目安の金額(セットは追加料金を含む。値下げは反映・割引は反映しない) */
  const unit = (l: CartLine): number => {
    const it = byId.get(l.setId ?? l.productId ?? "");
    if (!it) return 0;
    const sur = Object.values(l.picks ?? {}).flat().reduce((a, pid) => a + (segItem.get(pid)?.surcharge ?? 0), 0);
    return (it.salePrice ?? it.price ?? 0) + sur;
  };
  const count = cart.cart.reduce((a, l) => a + l.quantity, 0);
  const total = cart.cart.reduce((a, l) => a + unit(l) * l.quantity, 0);

  // GA4 のカートのイベント(カートに追加・削除)。送るのは商品名・価格・数量だけ
  const shop = { id: shopId, name: shopName };
  const track = (name: "add_to_cart" | "remove_from_cart", l: { productId?: string; setId?: string; picks?: Record<string, string[]> }, quantity: number) => {
    const it = byId.get(l.setId ?? l.productId ?? "");
    if (!it || quantity <= 0) return;
    const extra = Object.values(l.picks ?? {}).flat().reduce((a, pid) => a + (segItem.get(pid)?.surcharge ?? 0), 0);
    trackEvent(name, { value: (it.salePrice ?? it.price ?? 0) * quantity + extra * quantity, items: [gaItem(it, shop, { quantity, extra })] });
  };
  const add: typeof cart.add = (item, by = 1) => {
    if (by > 0) track("add_to_cart", item, by);
    else track("remove_from_cart", item, -by);
    cart.add(item, by);
  };
  const change: typeof cart.change = (key, by) => {
    const l = cart.cart.find((x) => x.key === key);
    if (l) track(by > 0 ? "add_to_cart" : "remove_from_cart", l, by > 0 ? by : Math.min(-by, l.quantity));
    cart.change(key, by);
  };
  const remove: typeof cart.remove = (key) => {
    const l = cart.cart.find((x) => x.key === key);
    if (l) track("remove_from_cart", l, l.quantity);
    cart.remove(key);
  };
  const clear: typeof cart.clear = () => {
    for (const l of cart.cart) track("remove_from_cart", l, l.quantity);
    cart.clear();
  };
  return { ...cart, add, change, remove, clear, byId, unit, count, total, segItem, shop };
}
function gaCartItems(mc: MenuCart) {
  return mc.cart.flatMap((l, i) => {
    const it = mc.byId.get(l.setId ?? l.productId ?? "");
    if (!it) return [];
    const extra = Object.values(l.picks ?? {}).flat().reduce((a, pid) => a + (mc.segItem.get(pid)?.surcharge ?? 0), 0);
    return [gaItem(it, mc.shop, { quantity: l.quantity, extra, index: i + 1 })];
  });
}
export type MenuCart = ReturnType<typeof useMenuCart>;

/** 画面下の「カート」ボタンと、カートの中身・QRのポップアップ */
export function CartLauncher({ shopId, shopName, mc }: { shopId: string; shopName: string; mc: MenuCart }) {
  const [open, setOpen] = useState(false);
  const { money } = useAuth();
  return (
    <>
      <div className="sticky bottom-3 z-10 flex justify-center">
        <Button size="lg" className="rounded-full shadow-lg" onClick={() => setOpen(true)}>
          <ShoppingCart className="!size-5" /> カート({mc.count}点){mc.count > 0 && ` ・ ${money(mc.total)}`}
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[92dvh] max-w-lg flex-col gap-3 md:max-w-4xl">
          <DialogTitle className="text-2xl font-extrabold">
            カート({mc.count}点) <span className="ml-1 text-sm font-medium text-muted-foreground">{shopName}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            内容を確かめて「注文内容をQRにする」を押し、レジで店員にQRを見せてください。ここでは注文の確定やお支払いはされません。お支払いは、レジでお会計のときに行います。
          </DialogDescription>
          {open && <CartBody shopId={shopId} mc={mc} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function CartBody({ shopId, mc, onClose }: { shopId: string; mc: MenuCart; onClose: () => void }) {
  const { money } = useAuth();
  const act = useAction();
  const [qr, setQr] = useState<{ token: string; shownAt: number; ttl: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!qr) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [qr]);
  const left = qr ? Math.max(0, qr.ttl - Math.floor((now - qr.shownAt) / 1000)) : 0;
  // カートを変えたら、作ったQRは古くなるので消す
  const key = JSON.stringify(toCartItems(mc.cart));
  useEffect(() => setQr(null), [key]);

  // カートを開いた(view_cart)。中身があるときだけ
  const viewed = useRef(false);
  useEffect(() => {
    if (viewed.current || mc.cart.length === 0 || mc.byId.size === 0) return;
    viewed.current = true;
    trackEvent("view_cart", { value: mc.total, items: gaCartItems(mc) });
  }, [mc]);

  const make = () =>
    void act.run(async () => {
      // 「注文内容をQRにする」= 会計(チェックアウト)に進んだ(begin_checkout)
      trackEvent("begin_checkout", { value: mc.total, items: gaCartItems(mc) });
      const r = await api<{ token: string; ttlSeconds: number }>("/wallet/cart-qr", { body: { shopId, items: toCartItems(mc.cart) } });
      setQr({ token: r.token, shownAt: Date.now(), ttl: r.ttlSeconds });
      setNow(Date.now());
    });

  const lineItem = (l: CartLine) => mc.byId.get(l.setId ?? l.productId ?? "");
  const lineName = (l: CartLine) => lineItem(l)?.name ?? "(販売終了)";
  // セットの内訳。1つの内訳ごとに1行(「フード: 焼きそば」「ドリンク: コーラ(+50pt)」)。同じセットの別構成を見分けられる
  // 写真: セット自身の写真 → なければ、選んだ内訳の商品の最初の写真(セットに写真がなくても、中身の写真が出る)
  const photo = (l: CartLine): string | null => {
    const it = lineItem(l);
    if (it?.imageUrl) return it.imageUrl;
    for (const g of it?.segments ?? []) for (const pid of l.picks?.[g.id] ?? []) {
      const x = g.items.find((i) => i.productId === pid);
      if (x?.imageUrl) return x.imageUrl;
    }
    return null;
  };
  const options = (l: CartLine): string[] =>
    (lineItem(l)?.segments ?? []).flatMap((g) => {
      const names = (l.picks?.[g.id] ?? []).map((pid) => {
        const x = mc.segItem.get(pid);
        return x ? `${x.name}${x.surcharge !== 0 ? `(${x.surcharge > 0 ? "+" : "−"}${money(Math.abs(x.surcharge))})` : ""}` : null;
      });
      const ok = names.filter(Boolean);
      return ok.length > 0 ? [`${g.name}: ${ok.join("・")}`] : [];
    });

  if (mc.cart.length === 0)
    return (
      <div className="flex flex-col items-center gap-3 py-10 text-center text-muted-foreground">
        <ShoppingCart className="size-10" />
        <p className="text-sm">カートは空です。メニューの「カートに入れる」から追加してください。</p>
        <Button variant="outline" onClick={onClose}>
          メニューに戻る
        </Button>
      </div>
    );

  const qrActive = qr !== null && left > 0;
  const makeLabel = qr ? (qrActive ? "QRを作り直す" : "QRの有効期限が切れました。作り直す") : "注文内容をQRにする";
  const makeButton = (cls: string) => (
    <Button size="lg" variant={qrActive ? "outline" : "default"} className={cn("h-12 text-base font-bold", cls)} disabled={act.pending} onClick={make}>
      {makeLabel}
    </Button>
  );
  const qrPanel = qrActive && qr && (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-border p-4">
      <QrCodeView value={qr.token} size={220} />
      <p className="text-sm">
        有効時間 <span className="font-bold tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
      </p>
      <p className="text-center text-xs text-muted-foreground">レジで店員にこのQRを見せてください。お支払い用のQRは、会計のときに別に表示します。</p>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="-mx-1 grid min-h-0 flex-1 gap-5 overflow-y-auto px-1 md:grid-cols-[minmax(0,1fr)_20rem] md:items-start md:gap-8">
        <ul className="divide-y divide-border">
          {mc.cart.map((l) => {
            const opts = options(l);
            const img = photo(l);
            return (
              <li key={l.key} className="flex gap-3 py-4 first:pt-1 sm:gap-4">
                {img ? (
                  <img src={img} alt="" width={96} height={96} loading="lazy" className="size-[72px] shrink-0 rounded-lg bg-muted object-cover sm:size-24" />
                ) : (
                  <span className="flex size-[72px] shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground sm:size-24" aria-hidden>
                    <ShoppingCart className="size-6" />
                  </span>
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 break-words text-base font-bold leading-snug">{lineName(l)}</p>
                    <p className="hidden shrink-0 text-lg font-extrabold tabular-nums sm:block">{money(mc.unit(l) * l.quantity)}</p>
                  </div>
                  {opts.length > 0 && (
                    <ul className="text-sm leading-relaxed text-muted-foreground">
                      {opts.map((o) => (
                        <li key={o} className="break-words">
                          {o}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-sm text-muted-foreground">単価 {money(mc.unit(l))}</p>
                  <div className="mt-1 flex items-center gap-3">
                    <div className="flex h-10 items-center rounded-lg border border-border">
                      <button type="button" className="flex size-10 items-center justify-center rounded-l-lg hover:bg-accent" aria-label={`${lineName(l)}を1つ減らす`} onClick={() => mc.change(l.key, -1)}>
                        <Minus className="size-4" />
                      </button>
                      <span className="w-9 text-center font-bold tabular-nums" aria-live="polite">
                        {l.quantity}
                      </span>
                      <button type="button" className="flex size-10 items-center justify-center rounded-r-lg hover:bg-accent" aria-label={`${lineName(l)}を1つ増やす`} onClick={() => mc.change(l.key, 1)}>
                        <Plus className="size-4" />
                      </button>
                    </div>
                    <button type="button" className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => mc.remove(l.key)} aria-label={`${lineName(l)}をカートから削除`}>
                      削除
                    </button>
                    <p className="ml-auto text-lg font-extrabold tabular-nums sm:hidden">{money(mc.unit(l) * l.quantity)}</p>
                  </div>
                </div>
              </li>
            );
          })}
          <li className="py-3">
            <button type="button" className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => mc.clear()}>
              カートを空にする
            </button>
          </li>
        </ul>
        <aside className="flex flex-col gap-4 rounded-2xl border border-border p-4 md:sticky md:top-0 md:p-5">
          <h3 className="text-lg font-bold">ご注文金額</h3>
          <dl className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <dt>小計({mc.count}点)</dt>
              <dd className="tabular-nums">{money(mc.total)}</dd>
            </div>
          </dl>
          <div className="flex items-baseline justify-between border-t border-border pt-3">
            <span className="font-bold">合計(目安)</span>
            <span className="text-2xl font-extrabold tabular-nums">{money(mc.total)}</span>
          </div>
          <p className="text-xs text-muted-foreground">値下げ・クーポンはレジで反映されます。</p>
          <ErrorText message={act.error} />
          {qrPanel}
          <div className="hidden flex-col items-stretch gap-3 md:flex">
            {makeButton("w-full")}
            <button type="button" className="text-center text-sm underline underline-offset-2" onClick={onClose}>
              買い物を続ける
            </button>
          </div>
        </aside>
      </div>
      {/* スマホ: 合計と進むボタンを画面の下に固定 */}
      <div className="-mx-1 mt-3 flex items-center justify-between gap-3 border-t border-border bg-card px-1 pt-3 md:hidden">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">合計(目安)</p>
          <p className="text-xl font-extrabold tabular-nums">{money(mc.total)}</p>
        </div>
        {makeButton("shrink-0 px-5")}
      </div>
    </div>
  );
}

export function AddToCartButton({ it, mc, onPickSet }: { it: PublicMenuItem; mc: MenuCart; onPickSet: (it: PublicMenuItem) => void }) {
  const n = mc.cart.filter((l) => l.productId === it.id || l.setId === it.id).reduce((a, l) => a + l.quantity, 0);
  if (it.soldOut) return null;
  return (
    <Button
      size="sm"
      variant={n > 0 ? "secondary" : "outline"}
      className="mt-1.5 h-8"
      onClick={() => (it.kind === "SET" ? onPickSet(it) : mc.add({ productId: it.id }))}
      aria-label={`${it.name}をカートに入れる`}
    >
      <Plus className="!size-4" /> カートに入れる{n > 0 && `(${n})`}
    </Button>
  );
}
