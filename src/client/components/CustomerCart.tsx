import { Minus, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { PublicMenuItem, SetDto } from "@shared/api";
import { QrCodeView } from "@/components/QrCodeView";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction } from "@/lib/useAction";
import { toCartItems, useCart, type CartLine } from "@/lib/useCart";

/** 公開メニューのセットを、内訳を選ぶ画面(SetPicker)が読める形にする */
export function publicSetToDto(it: PublicMenuItem): SetDto {
  return {
    id: it.id,
    name: it.name,
    price: it.price ?? 0,
    salePrice: it.price ?? 0,
    cutAmount: 0,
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
export function useMenuCart(shopId: string, items: PublicMenuItem[] | null) {
  const { me } = useAuth();
  const cart = useCart(shopId, `festival-my-cart:${me?.user.id ?? "anon"}`);
  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  const segItem = useMemo(() => {
    const m = new Map<string, { name: string; surcharge: number }>();
    for (const it of items ?? []) for (const g of it.segments ?? []) for (const x of g.items) m.set(x.productId, { name: x.name, surcharge: x.surcharge });
    return m;
  }, [items]);
  /** 1点あたりの目安の金額(セットは追加料金を含む。値下げ・割引は反映しない) */
  const unit = (l: CartLine): number => {
    const it = byId.get(l.setId ?? l.productId ?? "");
    if (!it) return 0;
    const sur = Object.values(l.picks ?? {}).flat().reduce((a, pid) => a + (segItem.get(pid)?.surcharge ?? 0), 0);
    return (it.price ?? 0) + sur;
  };
  const count = cart.cart.reduce((a, l) => a + l.quantity, 0);
  const total = cart.cart.reduce((a, l) => a + unit(l) * l.quantity, 0);
  return { ...cart, byId, unit, count, total, segItem };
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
        <DialogContent className="flex max-h-[92dvh] max-w-lg flex-col">
          <DialogTitle>ご注文内容 <span className="ml-1 text-sm font-medium text-muted-foreground">{shopName}</span></DialogTitle>
          <DialogDescription className="text-xs">
            内容を確かめて「注文内容をQRにする」を押し、レジで店員にQRを見せてください。ここでは注文の確定やお支払いはされません。お支払いは、レジでお会計のときに行います。
          </DialogDescription>
          {open && <CartBody shopId={shopId} mc={mc} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function CartBody({ shopId, mc }: { shopId: string; mc: MenuCart }) {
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

  const make = () =>
    void act.run(async () => {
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
      <div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
        <ShoppingCart className="size-10" />
        <p className="text-sm">カートは空です。メニューの「カートに入れる」から追加してください。</p>
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pb-1">
        {mc.cart.map((l) => {
          const opts = options(l);
          return (
            <li key={l.key} className="flex gap-3 rounded-2xl border border-border bg-card p-3">
              {photo(l) ? (
                <img src={photo(l)!} alt="" width={64} height={64} loading="lazy" className="size-16 shrink-0 rounded-xl bg-muted object-cover" />
              ) : (
                <span className="flex size-16 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground" aria-hidden>
                  <ShoppingCart className="size-6" />
                </span>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 break-words font-bold leading-snug">{lineName(l)}</p>
                  <button type="button" className="-mr-1 -mt-1 shrink-0 rounded-full p-2 text-muted-foreground hover:bg-accent" aria-label={`${lineName(l)}をカートから外す`} onClick={() => mc.remove(l.key)}>
                    <Trash2 className="size-4" />
                  </button>
                </div>
                {opts.length > 0 && (
                  <ul className="text-xs leading-relaxed text-muted-foreground">
                    {opts.map((o) => (
                      <li key={o} className="break-words">
                        {o}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-xs text-muted-foreground">単価 {money(mc.unit(l))}</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Button size="icon" variant="outline" className="size-9 rounded-full" aria-label="1つ減らす" onClick={() => mc.change(l.key, -1)}>
                      <Minus />
                    </Button>
                    <span className="w-8 text-center text-lg font-bold tabular-nums">{l.quantity}</span>
                    <Button size="icon" variant="outline" className="size-9 rounded-full" aria-label="1つ増やす" onClick={() => mc.change(l.key, 1)}>
                      <Plus />
                    </Button>
                  </div>
                  <p className="text-right">
                    <span className="mr-1 text-xs text-muted-foreground">小計</span>
                    <span className="text-base font-extrabold tabular-nums">{money(mc.unit(l) * l.quantity)}</span>
                  </p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-col gap-2 rounded-2xl bg-secondary p-3">
        <div className="flex items-baseline justify-between text-sm text-secondary-foreground">
          <span>{mc.cart.length}品目 ・ {mc.count}点</span>
          <span>
            合計(目安) <span className="ml-1 text-2xl font-extrabold tabular-nums text-foreground">{money(mc.total)}</span>
          </span>
        </div>
        <p className="text-right text-xs text-secondary-foreground">値下げ・クーポンはレジで反映されます</p>
      </div>
      <ErrorText message={act.error} />
      {qr && left > 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl bg-secondary p-3">
          <QrCodeView value={qr.token} size={220} />
          <p className="text-sm">
            有効時間 <span className="font-bold tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
          </p>
          <p className="text-center text-xs text-secondary-foreground">レジで店員にこのQRを見せてください。お支払い用のQRは、会計のときに別に表示します。</p>
        </div>
      ) : (
        <Button size="lg" className="h-14 text-base" disabled={act.pending} onClick={make}>
          {qr ? "QRの有効期限が切れました。作り直す" : "注文内容をQRにする"}
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={() => mc.clear()}>
        カートを空にする
      </Button>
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
