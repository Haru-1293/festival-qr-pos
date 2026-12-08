import { Bell, BellOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/api";
import { useAction } from "@/lib/useAction";

type State = "loading" | "unsupported" | "denied" | "off" | "on";

const toKey = (b64: string): Uint8Array<ArrayBuffer> => {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** マイページの「呼び出しを通知でお知らせ」。この端末だけのオン・オフ(通知の許可はブラウザが確認する) */
export function PushNotifyCard() {
  const [state, setState] = useState<State>("loading");
  const act = useAction();

  const check = useCallback(async () => {
    if (!supported()) return setState("unsupported");
    if (Notification.permission === "denied") return setState("denied");
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) return setState("off");
      const r = await api<{ subscribed: boolean }>("/push/status", { body: { endpoint: sub.endpoint } });
      setState(r.subscribed ? "on" : "off");
    } catch {
      setState("off");
    }
  }, []);
  useEffect(() => {
    void check();
  }, [check]);

  const enable = () =>
    act.run(async () => {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setState(perm === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await api<{ publicKey: string }>("/push/key");
      let sub = await reg.pushManager.getSubscription();
      if (sub && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey ?? new ArrayBuffer(0)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") !== publicKey) {
        await sub.unsubscribe();
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) });
      const j = sub.toJSON();
      await api("/push/subscribe", { body: { endpoint: sub.endpoint, keys: { p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" } } });
      setState("on");
    });

  const disable = () =>
    act.run(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await api("/push/unsubscribe", { body: { endpoint: sub.endpoint } });
        await sub.unsubscribe();
      }
      setState("off");
    });

  if (state === "loading") return null;
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 py-4">
        <div className="flex items-start gap-3">
          {state === "on" ? <Bell className="mt-0.5 size-5 shrink-0 text-primary" /> : <BellOff className="mt-0.5 size-5 shrink-0 text-muted-foreground" />}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">呼び出しを通知でお知らせ</p>
            <p className="text-xs text-muted-foreground">
              {state === "on" && "オンです。ご注文ができあがると、この端末に通知が届きます"}
              {state === "off" && "ご注文ができあがったとき、画面を閉じていても通知でお知らせします"}
              {state === "denied" && "通知がブロックされています。ブラウザ(端末)の設定でこのサイトの通知を許可してください"}
              {state === "unsupported" && "この端末・ブラウザは通知に対応していません。iPhone は、共有メニューの「ホーム画面に追加」から開くと使えます"}
            </p>
          </div>
        </div>
        {state === "off" && (
          <Button onClick={() => void enable()} disabled={act.pending}>
            通知をオンにする
          </Button>
        )}
        {state === "on" && (
          <Button variant="outline" onClick={() => void disable()} disabled={act.pending}>
            通知をオフにする
          </Button>
        )}
        <ErrorText message={act.error} />
      </CardContent>
    </Card>
  );
}
