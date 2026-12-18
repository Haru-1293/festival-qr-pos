import type { Role } from "@shared/roles";
import { DEFAULT_ANALYTICS, type AnalyticsSettings } from "@shared/analytics";
import { DEFAULT_PROFILE_SETTINGS, type ProfileSettings } from "@shared/profile";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { EmergencyState, MeResponse } from "@shared/api";
import { DEFAULT_CURRENCY, formatMoney, type CurrencySettings } from "@shared/currency";
import { ApiRequestError, api } from "./api";
import { DEFAULT_THEME, applyTheme, rememberTheme, type Theme } from "./theme";

interface PublicSettings {
  /** アクセス解析のID(GA4 / GTM)。お客様向けの画面だけで読み込む */
  analytics: AnalyticsSettings;
  profile: ProfileSettings;
  turnstile: { enabled: boolean; siteKey: string | null; loginMode: "always" | "onFailure" };
  currency: CurrencySettings;
  festivalName: string;
  /** 緊急停止中か(お金が動く操作が止まる) */
  emergency: EmergencyState;
  /** 全体の有効期限(YYYY-MM-DD)。未設定は null */
  globalExpiry: string | null;
  /** 公開中の利用規約・プライバシーポリシーの版(未公開は null) */
  legal: { TERMS: number | null; PRIVACY: number | null };
  /** お客様のパスワード再設定メールを使えるか(オン + メール送信の設定済み) */
  passwordReset: boolean;
  /** 全体管理者のパスワード再設定メールを使えるか(メール送信の設定済み) */
  adminPasswordReset: boolean;
  /** お客様のカート入りQR(店員がレジに読み込む)を使えるか */
  cartOrder: boolean;
  /** 画面の色(主色)。全体管理者が設定 */
  theme: Theme;
}

interface AuthState {
  me: MeResponse | null;
  loading: boolean;
  settings: PublicSettings;
  money: (amount: number) => string;
  setMe: (me: MeResponse | null) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

const FALLBACK: PublicSettings = { currency: DEFAULT_CURRENCY, festivalName: "学園祭", emergency: { on: false, message: "" }, globalExpiry: null, legal: { TERMS: null, PRIVACY: null }, passwordReset: false, adminPasswordReset: false, theme: DEFAULT_THEME, cartOrder: false, analytics: DEFAULT_ANALYTICS, profile: DEFAULT_PROFILE_SETTINGS, turnstile: { enabled: false, siteKey: null, loginMode: "onFailure" } };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<PublicSettings>(FALLBACK);

  // 管理者が決めた画面の色を当てる(設定を取れなかったときは、前回の色のまま)
  useEffect(() => {
    if (settings === FALLBACK) return;
    applyTheme(settings.theme ?? DEFAULT_THEME);
    rememberTheme(settings.theme ?? DEFAULT_THEME);
  }, [settings]);

  const refresh = useCallback(async () => {
    try {
      const [m, s] = await Promise.all([
        api<MeResponse>("/auth/me").catch((e: unknown) => {
          if (e instanceof ApiRequestError && e.status === 401) return null;
          throw e;
        }),
        api<PublicSettings>("/settings/public").catch(() => FALLBACK),
      ]);
      setMe(m);
      setSettings(s);
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 緊急停止の開始・解除を、開いたままの画面にも約15秒以内に反映する(失敗したときは今の表示を変えない)
  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      api<PublicSettings>("/settings/public")
        .then((s) => setSettings((cur) => (cur.emergency.on === s.emergency.on && cur.emergency.message === s.emergency.message ? cur : { ...cur, emergency: s.emergency })))
        .catch(() => undefined);
    }, 15_000);
    return () => window.clearInterval(t);
  }, []);

  const logout = useCallback(async () => {
    await api("/auth/logout", { method: "POST", body: {} }).catch(() => undefined);
    setMe(null);
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      me,
      loading,
      settings,
      money: (n: number) => formatMoney(n, settings.currency),
      setMe,
      refresh,
      logout,
    }),
    [me, loading, settings, refresh, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("AuthProvider が必要です");
  return ctx;
}

/** お客様の機能(ウォレット・マイページ)を使えるアカウント: お客様、またはお客様としても使う店員・店舗責任者 */
export const isCustomerMe = (me: MeResponse | null | undefined): boolean => !!me && (me.user.role === "CUSTOMER" || me.user.customerMode === true);

/** 持っている役割すべて(本来の役割+追加の役割+お客様兼用) */
export function heldRoles(me: MeResponse | null | undefined): Role[] {
  if (!me) return [];
  const rs: Role[] = me.user.roles?.length ? [...me.user.roles] : [me.user.role];
  if (me.user.customerMode && !rs.includes("CUSTOMER")) rs.push("CUSTOMER");
  return rs;
}
