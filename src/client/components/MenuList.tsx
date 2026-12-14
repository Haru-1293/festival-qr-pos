import { Check } from "lucide-react";
import { useMemo, useState } from "react";
import type { ProductTabDto, PublicMenuItem, PublicMenuSegment } from "@shared/api";
import { ALLERGENS, type AllergenKey } from "@shared/allergens";
import { AddToCartButton, publicSetToDto, type MenuCart } from "@/components/CustomerCart";
import { gaItem, trackEvent } from "@/lib/analytics";
import { SetPicker } from "@/components/SetPicker";
import { AllergenIcon, AllergenIcons, AllergenList } from "@/components/Allergen";
import { PriceDelta } from "@/components/PriceDelta";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Money = (n: number) => string;
type SegItem = PublicMenuSegment["items"][number];

const hits = (a: readonly AllergenKey[], avoid: readonly AllergenKey[]) => a.some((x) => avoid.includes(x));

/**
 * 避けたいアレルゲンを含まないか。商品はそのアレルゲンを含まないとき。
 * セットは、必須の区分すべてで、避けたいアレルゲンを含まない選択肢が1つ以上あるとき。
 */
export function isAllergenSafe(it: PublicMenuItem, avoid: readonly AllergenKey[]): boolean {
  if (avoid.length === 0) return true;
  if (it.kind === "SET") return (it.segments ?? []).filter((g) => g.required).every((g) => g.items.some((i) => !hits(i.allergens, avoid)));
  return !hits(it.allergens, avoid);
}

function Thumb({ url, size, className, soldOut }: { url: string | null; size: number; className?: string; soldOut?: boolean }) {
  const img = url ? (
    <img src={url} alt="" width={size} height={size} loading="lazy" decoding="async" className={cn("shrink-0 rounded-xl bg-muted object-cover", soldOut && "grayscale", className)} style={{ width: size, height: size }} />
  ) : (
    <span className={cn("shrink-0 rounded-xl bg-muted", className)} style={{ width: size, height: size }} aria-hidden />
  );
  if (!soldOut) return img;
  // 売り切れ: 写真を白黒にして暗くし、真ん中に「売り切れ」を重ねる(ぱっと見で分かる。名前と価格はそのまま読める)
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      {img}
      <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/55 text-center font-extrabold leading-tight text-white" style={{ fontSize: Math.max(11, Math.round(size / 5.5)) }}>
        売り切れ
      </span>
    </span>
  );
}

/** アレルゲンの絞り込み(選んだものを含まない商品だけを出す) */
function AllergenFilter({ value, onChange }: { value: AllergenKey[]; onChange: (v: AllergenKey[]) => void }) {
  const others = ALLERGENS.filter((a) => !a.required);
  // 義務の7品目はいつも出し、そのほかは「もっと見る」で開く(選んでいるものがあれば最初から開く)
  const [more, setMore] = useState(false);
  const showMore = more || others.some((a) => value.includes(a.key));
  const btn = (a: (typeof ALLERGENS)[number]) => {
    const on = value.includes(a.key);
    return (
      <button
        key={a.key}
        type="button"
        aria-pressed={on}
        onClick={() => onChange(on ? value.filter((x) => x !== a.key) : [...value, a.key])}
        className={cn("inline-flex h-9 items-center gap-1 rounded-full border-2 pl-0.5 pr-2.5 text-sm font-semibold", on ? "border-primary bg-secondary" : "border-border bg-card")}
      >
        <AllergenIcon k={a.key} size={26} />
        {a.label}
        {on && <Check className="size-4 text-primary" aria-hidden />}
      </button>
    );
  };
  return (
    <div className="rounded-xl bg-muted/60 p-2.5">
      <p className="mb-1.5 text-xs font-bold">アレルギーで絞り込み<span className="ml-1.5 font-medium text-muted-foreground">選んだものを使っていないメニューだけを表示します</span></p>
      <div className="flex flex-wrap gap-1.5">{ALLERGENS.filter((a) => a.required).map(btn)}</div>
      {showMore && <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border pt-2">{others.map(btn)}</div>}
      <div className="mt-1.5 flex gap-3 text-xs text-muted-foreground">
        {!showMore && (
          <button type="button" className="underline" onClick={() => setMore(true)}>
            そのほかの食材も見る
          </button>
        )}
        {value.length > 0 && (
          <button type="button" className="underline" onClick={() => onChange([])}>
            絞り込みを解除
          </button>
        )}
      </div>
    </div>
  );
}

/** メニューの一覧。画像・名前・価格・アレルゲンのロゴだけを出し、名前を押すと詳細のポップアップが開く */
/** 値下げ中は、定価に取り消し線を引いて、値下げ後の価格を赤で出す */
export function PriceTag({ it, money, className, inline }: { it: PublicMenuItem; money: Money; className?: string; inline?: boolean }) {
  if (it.price === null) return null;
  if (it.salePrice === null) return <span className={cn("whitespace-nowrap font-bold", !inline && "block text-right", className)}>{money(it.price)}</span>;
  const pct = it.price > 0 ? Math.round(((it.price - it.salePrice) / it.price) * 100) : 0;
  return (
    <span className={cn(inline ? "inline-flex items-baseline gap-1.5" : "flex flex-col items-end", className)} aria-label={`値下げ中 ${money(it.salePrice)}(定価 ${money(it.price)})`}>
      <span className="text-xs text-muted-foreground line-through">{money(it.price)}</span>
      <span className="whitespace-nowrap font-extrabold text-destructive">{money(it.salePrice)}</span>
      {!inline && pct > 0 && <span className="rounded bg-destructive px-1 text-[10px] font-bold leading-4 text-destructive-foreground">{pct}%OFF</span>}
    </span>
  );
}

export function MenuList({ items, tabs = [], money, cart, shop }: { items: PublicMenuItem[]; tabs?: ProductTabDto[]; money: Money; cart?: MenuCart; shop?: { id: string; name: string } }) {
  // 商品一覧のタブが2つ以上あるときだけ、タブで切り替える(標準の「商品一覧」にはタブのない商品とセット)
  const [tab, setTab] = useState<string | null>(null);
  const usedTabs = tabs.filter((t) => items.some((i) => i.tabId === t.id));
  const curTab = usedTabs.some((t) => t.id === tab) ? tab : null;
  const [picking, setPicking] = useState<PublicMenuItem | null>(null);
  const [avoid, setAvoid] = useState<AllergenKey[]>([]);
  const [open, setOpenRaw] = useState<PublicMenuItem | null>(null);
  // 商品を開いた/セットの選択を始めた(GA4: select_item / view_item)
  const viewItem = (it: PublicMenuItem) => {
    if (!shop) return;
    const item = gaItem(it, shop, { list: true, quantity: 1 });
    trackEvent("select_item", { item_list_id: shop.id, item_list_name: shop.name, items: [item] });
    trackEvent("view_item", { value: it.salePrice ?? it.price ?? 0, items: [item] });
  };
  const setOpen = (it: PublicMenuItem | null) => {
    if (it) viewItem(it);
    setOpenRaw(it);
  };
  const shown = useMemo(() => items.filter((it) => isAllergenSafe(it, avoid) && (usedTabs.length === 0 || (it.tabId ?? null) === curTab)), [items, avoid, usedTabs.length, curTab]);
  return (
    <div className="flex flex-col gap-3">
      {usedTabs.length > 0 && (
        <div role="tablist" aria-label="メニューのタブ" className="flex gap-1.5 overflow-x-auto pb-1">
          {[{ id: null, name: "商品一覧" }, ...usedTabs].map((t) => (
            <button key={t.id ?? "default"} role="tab" aria-selected={curTab === t.id} onClick={() => setTab(t.id)} className={cn("h-9 shrink-0 rounded-full px-4 text-sm font-semibold", curTab === t.id ? "bg-primary text-primary-foreground" : "bg-accent")}>
              {t.name}
            </button>
          ))}
        </div>
      )}
      <AllergenFilter value={avoid} onChange={setAvoid} />
      {items.length > 0 && shown.length === 0 && <p className="text-sm text-muted-foreground">選んだアレルギーを避けられるメニューはありません</p>}
      <ul className="grid gap-2.5 sm:grid-cols-2">
        {shown.map((it, i) => (
          <li key={i} className={cn("flex items-start gap-3 rounded-xl p-2.5 shadow-sm", it.soldOut ? "bg-muted ring-1 ring-border" : "bg-card")}>
            <Thumb url={it.imageUrl} size={64} soldOut={it.soldOut} />
            <div className="min-w-0 flex-1 text-sm">
              <button type="button" className={cn("text-left font-bold underline-offset-2 hover:underline", it.soldOut ? "text-foreground/70" : "text-primary")} onClick={() => setOpen(it)}>
                {it.name}
              </button>
              <span className="ml-1.5 inline-flex gap-1 align-middle">
                {it.kind === "SET" && <Badge variant="muted">セット</Badge>}
                {it.soldOut && <Badge variant="destructive">売り切れ</Badge>}
              </span>
              {it.kind === "SET" ? <SetSummary segments={it.segments ?? []} /> : <AllergenIcons keys={it.allergens} className="mt-1 block" />}
              {cart && <AddToCartButton it={it} mc={cart} onPickSet={(it) => { viewItem(it); setPicking(it); }} />}
            </div>
            <PriceTag it={it} money={money} className={cn("shrink-0", it.soldOut && "text-foreground/70")} />
          </li>
        ))}
      </ul>
      {cart && picking && (
        <SetPicker
          set={publicSetToDto(picking)}
          onClose={() => setPicking(null)}
          onAdd={(picks, qty) => {
            cart.add({ setId: picking.id, picks }, qty);
            setPicking(null);
          }}
          onAddKeep={(picks, qty) => cart.add({ setId: picking.id, picks }, qty)}
        />
      )}
      <ItemDialog item={open} money={money} avoid={avoid} onClose={() => setOpen(null)} />
    </div>
  );
}

/** セットの一覧での表示: 「ドリンク: コーラ・お茶から選択」 */
function SetSummary({ segments }: { segments: PublicMenuSegment[] }) {
  return (
    <ul className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground">
      {segments.map((g, i) => (
        <li key={i} className="break-words">
          <span className="font-semibold text-foreground">{g.name}</span>: {g.items.map((x) => x.name).join("・")}から選択
        </li>
      ))}
    </ul>
  );
}

function ItemDialog({ item, money, avoid, onClose }: { item: PublicMenuItem | null; money: Money; avoid: AllergenKey[]; onClose: () => void }) {
  const [tile, setTile] = useState<SegItem | null>(null);
  return (
    <>
      <Dialog open={item !== null} onOpenChange={(o) => { if (!o) { setTile(null); onClose(); } }}>
        <DialogContent className="max-w-xl">
          {item && (
            <>
              <div className="flex items-start gap-3 pr-8">
                {item.imageUrl && <Thumb url={item.imageUrl} size={112} soldOut={item.soldOut} />}
                <div className="min-w-0">
                  <DialogTitle className="break-words text-lg">{item.name}</DialogTitle>
                  <p className="mt-0.5 text-base font-bold">
                    {item.price !== null && <PriceTag it={item} money={money} inline />}
                    {item.kind === "SET" && <span className="ml-1 text-xs font-medium text-muted-foreground">(標準価格)</span>}
                  </p>
                  {item.soldOut && <Badge variant="destructive">売り切れ</Badge>}
                </div>
              </div>
              <DialogDescription asChild>
                <div className="flex flex-col gap-3 text-foreground">
                  {item.description && <p className="whitespace-pre-wrap break-words text-sm">{item.description}</p>}
                  {item.kind === "PRODUCT" && (
                    <section>
                      <p className="mb-1 text-xs font-bold text-muted-foreground">アレルギー</p>
                      <AllergenList keys={item.allergens} />
                    </section>
                  )}
                  {item.kind === "SET" &&
                    item.segments?.map((g, gi) => (
                      <section key={gi}>
                        <p className="mb-1.5 text-sm font-bold">
                          {g.name}
                          <span className="ml-2 text-xs font-medium text-muted-foreground">
                            {g.required ? "必須" : "任意"}・{g.pickCount}つ選ぶ
                          </span>
                        </p>
                        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                          {g.items.map((x, xi) => {
                            const bad = hits(x.allergens, avoid);
                            return (
                              <li key={xi}>
                                <button
                                  type="button"
                                  onClick={() => setTile(x)}
                                  className={cn("flex h-full w-full flex-col items-start gap-1 rounded-xl border-2 border-border bg-card p-2 text-left text-sm font-semibold hover:bg-accent", x.soldOut && "border-dashed bg-muted", bad && "opacity-60")}
                                >
                                  {x.imageUrl && <Thumb url={x.imageUrl} size={64} soldOut={x.soldOut} className="rounded-lg" />}
                                  <span className="break-words">{x.name}</span>
                                  {x.surcharge > 0 && <span className="text-xs font-bold">+{money(x.surcharge)}</span>}
                                  {x.surcharge < 0 && <PriceDelta amount={x.surcharge} money={money} />}
                                  {x.soldOut && <Badge variant="destructive">売り切れ</Badge>}
                                  {bad && <Badge variant="muted">アレルゲンを含む</Badge>}
                                  <AllergenIcons keys={x.allergens} size={20} />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ))}
                </div>
              </DialogDescription>
      {/* タイルの商品説明(価格は出さない。追加料金があるときだけ +n円)。セットのポップアップの上に重ねる */}
      <Dialog open={tile !== null} onOpenChange={(o) => !o && setTile(null)}>
        <DialogContent className="max-w-md">
          {tile && (
            <>
              <div className="flex items-start gap-3 pr-8">
                {tile.imageUrl && <Thumb url={tile.imageUrl} size={96} soldOut={tile.soldOut} />}
                <div className="min-w-0">
                  <DialogTitle className="break-words text-lg">{tile.name}</DialogTitle>
                  {tile.surcharge > 0 && <p className="mt-0.5 text-sm font-bold">+{money(tile.surcharge)}</p>}
                  {tile.soldOut && <Badge variant="destructive">売り切れ</Badge>}
                </div>
              </div>
              <DialogDescription asChild>
                <div className="flex flex-col gap-3 text-foreground">
                  {tile.description && <p className="whitespace-pre-wrap break-words text-sm">{tile.description}</p>}
                  {!tile.blank && (
                    <section>
                      <p className="mb-1 text-xs font-bold text-muted-foreground">アレルギー</p>
                      <AllergenList keys={tile.allergens} />
                    </section>
                  )}
                </div>
              </DialogDescription>
            </>
          )}
        </DialogContent>
      </Dialog>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
