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
export function useTurnstile(opts: { onDemand?: boolean } = {}) {
  const { settings } = useAuth();
  const serverOn = settings.turnstile.enabled && !!settings.turnstile.siteKey;
  // パスワードのログインは、管理者が「失敗が続いたときだけ」にしていると、失敗するまで確認を出さない
  const [demanded, setDemanded] = useState(false);
  const enabled = serverOn && (!opts.onDemand || settings.turnstile.loginMode === "always" || demanded);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const reset = useCallback(() => {
    setToken(null);
    setResetKey((k) => k + 1);
  }, []);
  /** 確認を出す(失敗したときなど。出したらすぐ裏で確認が始まるので、次の操作では待たない) */
  const demand = useCallback(() => setDemanded(true), []);
  /** API に付けるヘッダー(オフのときは空) */
  const headers = useCallback((): Record<string, string> => (enabled && token ? { "x-turnstile-token": token } : {}), [enabled, token]);
  // 確認が終わる前に押されたら、終わりしだい自動で実行する(パスワードマネージャーの自動入力で、すぐ送信されても待たせない)
  const queued = useRef<((h: Record<string, string>) => void) | null>(null);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (token && queued.current) {
      const fn = queued.current;
      queued.current = null;
      setWaiting(false);
      fn({ "x-turnstile-token": token });
    }
  }, [token]);
  /** 確認済みならすぐ、まだなら済みしだい fn を実行する。force: 失敗時のみの設定でも確認が必要な操作(QRログイン) */
  const whenReady = useCallback(
    (fn: (h: Record<string, string>) => void, o: { force?: boolean } = {}) => {
      if (!serverOn) return fn({});
      if (!enabled && !o.force) return fn({});
      if (token) return fn({ "x-turnstile-token": token });
      if (!enabled) setDemanded(true);
      queued.current = fn;
      setWaiting(true);
    },
    [serverOn, enabled, token],
  );
  return { enabled, token, setToken, resetKey, reset, headers, whenReady, waiting, demand, ready: !enabled || !!token };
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
