/** 画面の主色(ボタン・ヘッダーの緑)を、管理者の設定に合わせて切り替える */
export interface Theme {
  color: string; // #rrggbb
  text: "WHITE" | "BLACK"; // 主色の上の文字色
}
export const DEFAULT_THEME: Theme = { color: "#06c755", text: "WHITE" };
const KEY = "ui.theme";

const lin = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const hex = (c: number[]) => "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
export const luminance = (h: string) => {
  const [r, g, b] = rgb(h);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
/** 2色の明るさの比(WCAG のコントラスト比。1〜21) */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const mix = (a: string, b: string, t: number) => hex(rgb(a).map((v, i) => v * (1 - t) + rgb(b)[i] * t));

export const TEXT_COLORS = { WHITE: "#ffffff", BLACK: "#111827" } as const;

/** 色から、画面全体で使う色の組を作る(淡い背景・その上の濃い文字は、基準を満たすまで暗くする) */
export function themeVars(t: Theme): Record<string, string> {
  const soft = mix(t.color, "#ffffff", 0.86);
  let deep = t.color;
  for (let i = 0; i < 20 && contrast(deep, soft) < 4.5; i++) deep = mix(deep, "#000000", 0.12);
  return {
    "--primary": t.color,
    "--primary-foreground": TEXT_COLORS[t.text],
    "--ring": t.color,
    "--success": t.color,
    "--secondary": soft,
    "--secondary-foreground": deep,
  };
}

export function applyTheme(t: Theme) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(themeVars(t))) root.style.setProperty(k, v);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t.color);
}

/** 起動直後(読み込み前)に、前回の色を当てて、色がちらつかないようにする */
export function applyStoredTheme() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Theme | null;
    if (v && /^#[0-9a-f]{6}$/.test(v.color)) applyTheme({ color: v.color, text: v.text === "BLACK" ? "BLACK" : "WHITE" });
  } catch {
    /* 覚えていなければ既定の色のまま */
  }
}
export function rememberTheme(t: Theme) {
  try {
    localStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    /* 覚えられなくても動く */
  }
}
