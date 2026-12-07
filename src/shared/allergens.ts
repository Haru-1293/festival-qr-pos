/** 食品表示法の特定原材料(7品目・表示の義務)と、特定原材料に準ずるもの(表示を推奨)。保存はビットの和なので、既存の7品目のビットは変えない */
export const ALLERGENS = [
  { key: "egg", label: "卵", bit: 1, required: true },
  { key: "milk", label: "乳", bit: 2, required: true },
  { key: "wheat", label: "小麦", bit: 4, required: true },
  { key: "buckwheat", label: "そば", bit: 8, required: true },
  { key: "peanut", label: "落花生", bit: 16, required: true },
  { key: "shrimp", label: "えび", bit: 32, required: true },
  { key: "crab", label: "かに", bit: 64, required: true },
  { key: "abalone", label: "あわび", bit: 128, required: false },
  { key: "squid", label: "いか", bit: 256, required: false },
  { key: "salmon_roe", label: "いくら", bit: 512, required: false },
  { key: "orange", label: "オレンジ", bit: 1024, required: false },
  { key: "cashew", label: "カシューナッツ", bit: 2048, required: false },
  { key: "kiwi", label: "キウイフルーツ", bit: 4096, required: false },
  { key: "beef", label: "牛肉", bit: 8192, required: false },
  { key: "walnut", label: "くるみ", bit: 16384, required: false },
  { key: "sesame", label: "ごま", bit: 32768, required: false },
  { key: "salmon", label: "さけ", bit: 65536, required: false },
  { key: "mackerel", label: "さば", bit: 131072, required: false },
  { key: "soy", label: "大豆", bit: 262144, required: false },
  { key: "chicken", label: "鶏肉", bit: 524288, required: false },
  { key: "banana", label: "バナナ", bit: 1048576, required: false },
  { key: "pork", label: "豚肉", bit: 2097152, required: false },
  { key: "matsutake", label: "まつたけ", bit: 4194304, required: false },
  { key: "peach", label: "もも", bit: 8388608, required: false },
  { key: "yam", label: "やまいも", bit: 16777216, required: false },
  { key: "apple", label: "りんご", bit: 33554432, required: false },
  { key: "gelatin", label: "ゼラチン", bit: 67108864, required: false },
  { key: "almond", label: "アーモンド", bit: 134217728, required: false },
  { key: "macadamia", label: "マカダミアナッツ", bit: 268435456, required: false },
  { key: "pistachio", label: "ピスタチオ", bit: 536870912, required: false },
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

/** DBの2つの列(allergens=下位7ビット、allergens_ext=それより上)に分けて保存するための変換 */
export const ALLERGEN_BASE_MASK = 127;
export const splitAllergenBits = (bits: number) => ({ base: bits & ALLERGEN_BASE_MASK, ext: bits >>> 7 });
