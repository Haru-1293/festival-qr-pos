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
        <DialogContent className="max-w-lg">
          <DialogTitle>{shopName}のカート</DialogTitle>
          <DialogDescription className="text-xs">
            カートの中身をQRにして、レジで店員に見せてください。ここでは注文の確定やお支払いはされません。お支払いは、レジでお会計のときに行います。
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

  const lineName = (l: CartLine) => mc.byId.get(l.setId ?? l.productId ?? "")?.name ?? "(販売終了)";
  // 「フード: 焼きそば / ドリンク: コーラ」。同じセットの別の構成を見分けられるよう、内訳の名前も付ける
  const detail = (l: CartLine) => {
    const set = mc.byId.get(l.setId ?? "");
    return (set?.segments ?? [])
      .map((g) => {
        const names = (l.picks?.[g.id] ?? []).map((pid) => mc.segItem.get(pid)?.name).filter(Boolean);
        return names.length > 0 ? `${g.name}: ${names.join("・")}` : null;
      })
      .filter(Boolean)
      .join(" / ");
  };

  if (mc.cart.length === 0) return <p className="py-4 text-center text-sm text-muted-foreground">カートは空です。メニューの「カートに入れる」から追加してください。</p>;
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-border">
        {mc.cart.map((l) => (
          <li key={l.key} className="flex items-center gap-2 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold">{lineName(l)}</p>
              {detail(l) && <p className="break-words text-xs text-muted-foreground">{detail(l)}</p>}
              <p className="text-xs text-muted-foreground">{money(mc.unit(l))}</p>
            </div>
            <Button size="icon" variant="outline" aria-label="1つ減らす" onClick={() => mc.change(l.key, -1)}>
              <Minus />
            </Button>
            <span className="w-6 text-center font-bold tabular-nums">{l.quantity}</span>
            <Button size="icon" variant="outline" aria-label="1つ増やす" onClick={() => mc.change(l.key, 1)}>
              <Plus />
            </Button>
            <Button size="icon" variant="ghost" aria-label="カートから外す" onClick={() => mc.remove(l.key)}>
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-right text-sm">
        合計(目安) <span className="text-lg font-extrabold">{money(mc.total)}</span>
        <span className="block text-xs text-muted-foreground">値下げ・クーポンはレジで反映されます</span>
      </p>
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
        <Button disabled={act.pending} onClick={make}>
          {qr ? "QRの有効期限が切れました。作り直す" : "カートのQRを作る"}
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
