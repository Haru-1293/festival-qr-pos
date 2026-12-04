import { cn } from "@/lib/utils";

/**
 * セットの内訳の追加料金・値引き。色だけに頼らず「追加」「値引き」の文字と記号(+/−)でも分かるようにする。
 * 追加料金は琥珀、値引きは青(色覚の違いでも、明るさと文字で区別できる)。
 */
export function PriceDelta({ amount, money, className }: { amount: number; money: (n: number) => string; className?: string }) {
  if (amount === 0) return null;
  const plus = amount > 0;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs font-bold leading-tight",
        plus ? "border-amber-700 bg-amber-100 text-amber-950" : "border-sky-800 bg-sky-100 text-sky-950",
        className,
      )}
    >
      {plus ? "追加" : "値引き"}
      <span>{plus ? `+${money(amount)}` : `−${money(-amount)}`}</span>
    </span>
  );
}
