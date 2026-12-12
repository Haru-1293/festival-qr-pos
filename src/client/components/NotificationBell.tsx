import { Bell } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";

/** マイページの上のバーの通知ボタン。未読があれば数字つきの赤いバッジを出す */
export function NotificationBell() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      api<{ count: number }>("/notifications/unread")
        .then((r) => alive && setCount(r.count))
        .catch(() => undefined);
    };
    load();
    const t = setInterval(load, 60_000);
    const onMsg = (e: MessageEvent) => {
      if (e.data && e.data.type === "push-received") load();
    };
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);
    window.addEventListener("notifications-changed", load);
    navigator.serviceWorker?.addEventListener("message", onMsg);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("notifications-changed", load);
      navigator.serviceWorker?.removeEventListener("message", onMsg);
    };
  }, []);
  return (
    <Link to="/my/notifications" className="relative rounded-lg p-2 hover:bg-white/15" aria-label={count > 0 ? `通知(未読${count}件)` : "通知"}>
      <Bell className="size-5" />
      {count > 0 && (
        <span className="absolute right-0.5 top-0.5 flex min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-4 text-white ring-2 ring-primary" data-testid="bell-badge">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}
