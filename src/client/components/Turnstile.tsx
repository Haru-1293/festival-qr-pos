import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id?: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error("load"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Cloudflare Turnstile(botの排除)。管理者がオンにしているときだけ表示される。
 * token は成功すると親に渡される。失敗・期限切れ・やり直し(resetKey が変わる)で null に戻る。
 */
export function useTurnstile() {
  const { settings } = useAuth();
  const enabled = settings.turnstile.enabled && !!settings.turnstile.siteKey;
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const reset = useCallback(() => {
    setToken(null);
    setResetKey((k) => k + 1);
  }, []);
  /** API に付けるヘッダー(オフのときは空) */
  const headers = useCallback((): Record<string, string> => (enabled && token ? { "x-turnstile-token": token } : {}), [enabled, token]);
  return { enabled, token, setToken, resetKey, reset, headers, ready: !enabled || !!token };
}

export function TurnstileWidget({ ts }: { ts: ReturnType<typeof useTurnstile> }) {
  const { settings } = useAuth();
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const { setToken, resetKey, enabled } = ts;
  const siteKey = settings.turnstile.siteKey;

  useEffect(() => {
    if (!enabled || !siteKey) return;
    let id: string | undefined;
    let dead = false;
    setFailed(false);
    loadScript()
      .then(() => {
        if (dead || !ref.current || !window.turnstile) return;
        id = window.turnstile.render(ref.current, {
          sitekey: siteKey,
          language: "ja",
          callback: (t: string) => setToken(t),
          "expired-callback": () => setToken(null),
          "error-callback": () => {
            setToken(null);
            setFailed(true);
          },
        });
      })
      .catch(() => setFailed(true));
    return () => {
      dead = true;
      if (id && window.turnstile) window.turnstile.remove(id);
    };
  }, [enabled, siteKey, resetKey, setToken]);

  if (!enabled) return null;
  return (
    <div className="flex flex-col items-center gap-1">
      <div ref={ref} />
      {failed && <p className="text-xs text-destructive">確認の表示に失敗しました。広告ブロッカーなどを止めて、ページを読み込み直してください</p>}
    </div>
  );
}
