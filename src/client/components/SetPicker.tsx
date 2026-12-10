import { Minus, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { SetDto } from "@shared/api";
import { PriceDelta } from "@/components/PriceDelta";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

interface Props {
  set: SetDto;
  onAdd: (picks: Record<string, string[]>, quantity: number) => void;
  /** 渡すと「追加して、別の構成も選ぶ」ボタンが出る。押すと閉じずに、選び直しの状態(数量1)へ戻る */
  onAddKeep?: (picks: Record<string, string[]>, quantity: number) => void;
  onClose: () => void;
  /** すでにカートにある分の商品ごとの個数(残数からその分を引いて見せる) */
  reserved?: Record<string, number>;
}

/** セットの内訳を選ぶ画面(下から出るシート)。必須の内訳がすべて選ばれるまで追加できない */
export function SetPicker({ set, onAdd, onAddKeep, onClose, reserved = {} }: Props) {
  const { money } = useAuth();
  // 必須で、選べるものが1つだけの内訳は、押さなくても選ばれた状態にする(外せない)
  const locked = useMemo(() => {
    const m: Record<string, string[]> = {};
    for (const g of set.segments) {
      const ok = g.items.filter((i) => !i.disabled);
      if (g.required && ok.length === 1 && (g.pickCount === 1 || g.allowDuplicate)) m[g.id] = Array(g.pickCount).fill(ok[0].productId);
    }
    return m;
  }, [set]);
  const [picks, setPicks] = useState<Record<string, string[]>>(locked);
  const [qty, setQty] = useState(1);
  /** 「追加して続ける」で、この画面から入れたセットの数 */
  const [added, setAdded] = useState(0);

  const toggle = (segId: string, pid: string, count: number, dup: boolean) =>
    setPicks((cur) => {
      if (locked[segId]) return cur;
      const arr = cur[segId] ?? [];
      if (count === 1) return { ...cur, [segId]: arr[0] === pid ? [] : [pid] }; // 1つ選ぶ内訳は、押し直すと選び直し/解除
      if (dup) return { ...cur, [segId]: arr.length < count ? [...arr, pid] : arr }; // 重複可は押すたびに追加
      if (arr.includes(pid)) return { ...cur, [segId]: arr.filter((x) => x !== pid) };
      return { ...cur, [segId]: arr.length < count ? [...arr, pid] : arr };
    });

  const state = useMemo(() => {
    let surcharge = 0;
    const missing: string[] = [];
    for (const g of set.segments) {
      const arr = picks[g.id] ?? [];
      for (const pid of arr) surcharge += g.items.find((i) => i.productId === pid)?.surcharge ?? 0;
      if (g.required ? arr.length !== g.pickCount : arr.length !== 0 && arr.length !== g.pickCount) missing.push(g.name);
    }
    return { surcharge, missing };
  }, [picks, set]);

  const unit = set.salePrice + state.surcharge;
  const ok = state.missing.length === 0 && Object.values(picks).some((a) => a.length > 0);
  // 枠の外を押したときも、×ボタンと同じ(閉じる)。Escキーも同様
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  const touched = Object.entries(picks).some(([id, a]) => a.length > 0 && !locked[id]);

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:items-center" onClick={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label={`${set.name}の内訳を選ぶ`}>
      <div className="mx-auto flex max-h-[92vh] w-full max-w-md flex-col rounded-t-3xl bg-background sm:max-w-xl md:rounded-3xl lg:max-w-3xl xl:max-w-5xl">
        <div className="flex items-start justify-between gap-2 px-4 pt-4">
          <div className="min-w-0">
            <p className="text-lg font-extrabold leading-tight">{set.name}</p>
            <p className="text-sm text-muted-foreground">
              {set.cutAmount > 0 && <span className="mr-1.5 line-through">{money(set.price)}</span>}
              <span className="font-bold text-foreground">{money(set.salePrice)}</span>
              {set.description ? ` ・ ${set.description}` : ""}
            </p>
          </div>
          <Button size="icon" variant="ghost" aria-label="閉じる" onClick={onClose}>
            <X />
          </Button>
        </div>
        <div className="flex flex-col overflow-y-auto px-4 py-3">
          {set.segments.map((g, gi) => {
            const arr = picks[g.id] ?? [];
            return (
              <section key={g.id} aria-label={g.name} className={cn(gi > 0 && "mt-3 border-t border-border pt-3")}>
                <p className="mb-1.5 text-sm font-bold">
                  {g.name}
                  <span className="ml-2 text-xs font-medium text-muted-foreground">
                    {g.required ? "必須" : "任意"}・{g.pickCount}つ選ぶ{g.pickCount > 1 ? `(${arr.length}/${g.pickCount})` : ""}
                  </span>
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {g.items.map((i) => {
                    const n = arr.filter((x) => x === i.productId).length;
                    // 残数 = 在庫 − カートにある分 − いま選んでいる分(個数ぶん)
                    const chosen = Object.values(picks).reduce((a, l) => a + l.filter((x) => x === i.productId).length, 0);
                    const left = i.stockQty === null ? null : Math.max(0, i.stockQty - (reserved[i.productId] ?? 0) - chosen * qty);
                    const out = i.disabled || (left !== null && left <= 0 && n === 0);
                    return (
                      <button
                        key={i.productId}
                        type="button"
                        disabled={out}
                        aria-pressed={n > 0}
                        onClick={() => toggle(g.id, i.productId, g.pickCount, g.allowDuplicate)}
                        className={cn(
                          "flex min-h-14 flex-col items-start justify-center rounded-xl border-2 px-3 py-2 text-left text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50",
                          n > 0 ? "border-primary bg-secondary" : "border-border bg-card",
                        )}
                      >
                        {i.imageUrl && <img src={i.imageUrl} alt="" width={40} height={40} loading="lazy" className="mb-1 size-10 rounded-md bg-muted object-cover" />}
                        <span className="flex w-full items-center justify-between gap-1">
                          <span className="line-clamp-2">{i.name}</span>
                          {n > 0 && g.pickCount > 1 && <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">×{n}</span>}
                        </span>
                        {out ? <span className="text-xs font-semibold text-muted-foreground">売り切れ</span> : i.surcharge !== 0 ? <PriceDelta amount={i.surcharge} money={money} className="mt-0.5" /> : i.blank ? null : <span className="text-xs font-medium text-muted-foreground">追加料金なし</span>}
                        {!out && left !== null && (
                          <span className={cn("text-xs font-semibold", left <= 5 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>残り{left}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {g.pickCount > 1 && arr.length > 0 && !locked[g.id] && (
                  <button className="mt-1 text-xs text-muted-foreground underline" onClick={() => setPicks((c) => ({ ...c, [g.id]: [] }))}>
                    選び直す
                  </button>
                )}
              </section>
            );
          })}
        </div>
        <div className="flex flex-col gap-2 border-t border-border px-4 py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Button size="icon" variant="outline" aria-label="セット数を減らす" onClick={() => setQty((q) => Math.max(1, q - 1))}>
                <Minus />
              </Button>
              <span className="w-8 text-center text-lg font-bold">{qty}</span>
              <Button size="icon" variant="outline" aria-label="セット数を増やす" onClick={() => setQty((q) => Math.min(99, q + 1))}>
                <Plus />
              </Button>
            </div>
            <p className="text-2xl font-extrabold tracking-tight">{money(unit * qty)}</p>
          </div>
          {state.missing.length > 0 && touched && (
            <p className="text-xs font-semibold text-destructive">「{state.missing.join("」「")}」を選んでください</p>
          )}
          {added > 0 && (
            <p role="status" className="text-center text-xs font-semibold text-secondary-foreground">
              この画面から{added}点を入れました。続けて別の構成を選べます
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <Button size="lg" className="sm:flex-1" disabled={!ok} onClick={() => onAdd(picks, qty)}>
              {added > 0 ? "カートに入れて閉じる" : "カートに入れる"}
            </Button>
            {onAddKeep && (
              <Button
                size="lg"
                variant="outline"
                className="sm:flex-1"
                disabled={!ok}
                onClick={() => {
                  onAddKeep(picks, qty);
                  setAdded((n) => n + qty);
                  setPicks(locked);
                  setQty(1);
                }}
              >
                追加して、別の構成も選ぶ
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
