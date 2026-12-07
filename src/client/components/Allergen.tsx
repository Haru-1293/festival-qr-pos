import type { ReactNode } from "react";
import { ALLERGENS, ALLERGEN_LABEL, type AllergenKey } from "@shared/allergens";
import { cn } from "@/lib/utils";

// src/client/assets/allergens/<key>.(png|webp|svg|jpg) があれば、組み込みのピクトグラムの代わりに使う
const CUSTOM = import.meta.glob("../assets/allergens/*.{png,webp,svg,jpg,jpeg}", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const customUrl = (key: AllergenKey): string | undefined => Object.entries(CUSTOM).find(([path]) => new RegExp(`/${key}\\.[a-z]+$`).test(path))?.[1];

const SHAPES: Partial<Record<AllergenKey, ReactNode>> = {
  egg: <path d="M12 3c-3.6 0-6.5 5.2-6.5 9.6A6.5 6.5 0 0 0 12 21a6.5 6.5 0 0 0 6.5-8.4C18.5 8.2 15.6 3 12 3z" />,
  milk: (
    <>
      <path d="M8 3h8l1.5 4v13a1 1 0 0 1-1 1H7.5a1 1 0 0 1-1-1V7z" />
      <path d="M6.5 7h11M8.5 13h7M8.5 16.5h7" />
    </>
  ),
  wheat: (
    <>
      <path d="M12 21V6" />
      <path d="M12 6c-2-1-3-3-3-5 2 1 3 3 3 5zm0 0c2-1 3-3 3-5-2 1-3 3-3 5z" />
      <path d="M12 12c-2.5-.5-4-2.5-4-4.5 2.5.5 4 2.5 4 4.5zm0 0c2.5-.5 4-2.5 4-4.5-2.5.5-4 2.5-4 4.5z" />
      <path d="M12 18c-2.5-.5-4-2.5-4-4.5 2.5.5 4 2.5 4 4.5zm0 0c2.5-.5 4-2.5 4-4.5-2.5.5-4 2.5-4 4.5z" />
    </>
  ),
  buckwheat: (
    <>
      <path d="M3.5 12h17a8.5 8.5 0 0 1-17 0z" />
      <path d="M8 9c1-1.5 1-3 0-4.5M12 9c1-1.5 1-3 0-4.5M16 9c1-1.5 1-3 0-4.5" />
      <path d="M15 2.5l5 7" />
    </>
  ),
  peanut: (
    <>
      <ellipse cx="12" cy="7.5" rx="4.5" ry="5" />
      <ellipse cx="12" cy="16.5" rx="5" ry="5" />
      <path d="M10 6.5h.01M14 8.5h.01M10 15.5h.01M14 17.5h.01M12 19h.01" />
    </>
  ),
  shrimp: (
    <>
      <path d="M5 19c-2-6 1-13 9-13 3.5 0 6 2 6 4.5 0 2-1.5 3-3.5 3-2 0-3 1-3 3 0 2-2 4-5 4-1.5 0-2.5-.5-3.5-1.5z" />
      <path d="M17 7.5l1.5-3M9 9l1 2M9 13l1.5 1.5M5 19l-2 2" />
    </>
  ),
  crab: (
    <>
      <ellipse cx="12" cy="14" rx="6.5" ry="4.5" />
      <path d="M6.5 11L4.5 6m13 5l2-5M5.5 15.5L2.5 18m16-2.5l3 2.5M8 18l-1 3m9-3l1 3" />
      <path d="M10 14h.01M14 14h.01" />
    </>
  ),
};

/** アレルゲンのロゴ。画像がなくても分かるよう、名前を読み上げ用・マウスを載せたとき用に付ける */
export function AllergenIcon({ k, size = 24, className }: { k: AllergenKey; size?: number; className?: string }) {
  const url = customUrl(k);
  const label = ALLERGEN_LABEL[k];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden text-foreground", url ? "rounded-full" : "rounded-md border border-border bg-card", className)}
      style={{ width: size, height: size }}
    >
      {url ? (
        <img src={url} alt="" width={size} height={size} className="size-full object-cover" />
      ) : (
        <svg viewBox="0 0 24 24" width={size - 6} height={size - 6} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {SHAPES[k] ?? <circle cx="12" cy="12" r="7" />}
        </svg>
      )}
    </span>
  );
}

/** 一覧用: ロゴだけを並べる(含まなければ何も出さない) */
export function AllergenIcons({ keys, size = 22, className }: { keys: readonly AllergenKey[]; size?: number; className?: string }) {
  if (keys.length === 0) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {keys.map((k) => (
        <AllergenIcon key={k} k={k} size={size} />
      ))}
    </span>
  );
}

/** 詳細用: ロゴと名前 */
export function AllergenList({ keys }: { keys: readonly AllergenKey[] }) {
  if (keys.length === 0) return <p className="text-sm text-muted-foreground">表示すべきアレルゲンは使っていません</p>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {keys.map((k) => (
        <li key={k} className="inline-flex items-center gap-1.5 rounded-full bg-muted py-0.5 pl-0.5 pr-2.5 text-sm font-semibold">
          <AllergenIcon k={k} size={26} />
          {ALLERGEN_LABEL[k]}
        </li>
      ))}
    </ul>
  );
}

/** 1つのアレルゲンのボタン(商品編集用) */
function PickButton({ k, label, on, toggle }: { k: AllergenKey; label: string; on: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={toggle}
      className={cn("inline-flex h-10 items-center gap-1.5 rounded-full border-2 py-0.5 pl-1 pr-3 text-sm font-semibold", on ? "border-primary bg-secondary" : "border-border bg-card")}
    >
      <AllergenIcon k={k} size={28} />
      {label}
    </button>
  );
}

/** 商品編集用の選択(チェックでオン・オフ)。表示の義務がある7品目と、表示を推奨するものに分ける */
export function AllergenPicker({ value, onChange }: { value: AllergenKey[]; onChange: (v: AllergenKey[]) => void }) {
  const group = (title: string, list: typeof ALLERGENS[number][]) => (
    <div>
      <p className="mb-1.5 text-xs font-bold text-muted-foreground">{title}</p>
      <div className="flex flex-wrap gap-2">
        {list.map((a) => {
          const on = value.includes(a.key);
          return <PickButton key={a.key} k={a.key} label={a.label} on={on} toggle={() => onChange(on ? value.filter((x) => x !== a.key) : [...value, a.key])} />;
        })}
      </div>
    </div>
  );
  return (
    <div className="flex flex-col gap-3" role="group" aria-label="アレルゲン">
      {group("表示が義務の7品目(特定原材料)", ALLERGENS.filter((a) => a.required))}
      {group("表示を推奨するもの(特定原材料に準ずるもの)", ALLERGENS.filter((a) => !a.required))}
    </div>
  );
}
