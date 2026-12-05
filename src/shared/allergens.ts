/** 食品表示法で表示が義務づけられている特定原材料(7品目) */
export const ALLERGENS = [
  { key: "egg", label: "卵", bit: 1 },
  { key: "milk", label: "乳", bit: 2 },
  { key: "wheat", label: "小麦", bit: 4 },
  { key: "buckwheat", label: "そば", bit: 8 },
  { key: "peanut", label: "落花生", bit: 16 },
  { key: "shrimp", label: "えび", bit: 32 },
  { key: "crab", label: "かに", bit: 64 },
] as const;

export type AllergenKey = (typeof ALLERGENS)[number]["key"];
export const ALLERGEN_KEYS = ALLERGENS.map((a) => a.key) as [AllergenKey, ...AllergenKey[]];
export const ALLERGEN_LABEL: Record<AllergenKey, string> = Object.fromEntries(ALLERGENS.map((a) => [a.key, a.label])) as Record<AllergenKey, string>;

/** 保存用の数(ビットの和)と、キーの一覧の変換 */
export function allergensToBits(keys: readonly AllergenKey[]): number {
  return ALLERGENS.reduce((n, a) => (keys.includes(a.key) ? n | a.bit : n), 0);
}
export function bitsToAllergens(bits: number): AllergenKey[] {
  return ALLERGENS.filter((a) => (bits & a.bit) !== 0).map((a) => a.key);
}
