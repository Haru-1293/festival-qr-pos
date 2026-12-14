import { Bell, Megaphone, MessageSquare, Store, Tag, BellRing } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { KIND_LABEL, type NotificationDto, type NotificationKind } from "@shared/notifications";
import { PushNotifyCard } from "@/components/PushNotifyCard";
import { trackEvent } from "@/lib/analytics";
import { MarkdownView } from "@/components/MarkdownView";
import { NotificationPrefsCard } from "@/components/NotificationPrefsCard";
import { Page } from "@/components/layout/ConsoleLayout";
import { Card, CardContent } from "@/components/ui/card";
import { api } from "@/lib/api";
import { cn, formatDateTime } from "@/lib/utils";

const ICON: Record<NotificationKind, typeof Bell> = { CALL: BellRing, SALE: Tag, SHOP_NEWS: Store, ADMIN_NEWS: Megaphone, SHOP_MESSAGE: MessageSquare, ADMIN_MESSAGE: MessageSquare };

/** お客様の通知一覧。開いた時点で既読にする(今回の未読の強調は残す) */
export function Notifications() {
  const [items, setItems] = useState<NotificationDto[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api<{ items: NotificationDto[] }>("/notifications")
      .then(async (r) => {
        setItems(r.items);
        if (r.items.some((i) => i.unread)) {
          await api("/notifications/read", { body: {} }).catch(() => undefined);
          window.dispatchEvent(new Event("notifications-changed"));
        }
      })
      .catch(() => setError(true));
  }, []);
  return (
    <Page>
      <div className="flex flex-col gap-4">
        <h1 className="text-lg font-bold">通知</h1>
        {error && <p className="text-sm text-muted-foreground">通知を読み込めませんでした</p>}
        {items && items.length === 0 && (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">通知はまだありません</CardContent>
          </Card>
        )}
        {items && items.length > 0 && (
          <ul className="flex flex-col gap-2">
            {items.map((n) => {
              const Icon = ICON[n.kind];
              const inner = (
                <>
                  <span className={cn("mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full", n.unread ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground")}>
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className="font-semibold">{KIND_LABEL[n.kind]}</span>
                      <span>{formatDateTime(n.createdAt)}</span>
                      {n.unread && <span className="rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">NEW</span>}
                    </span>
                    <span className="block break-words text-sm font-bold">{n.title}</span>
                    {n.kind === "SHOP_NEWS" || n.kind === "ADMIN_NEWS" || n.kind === "SHOP_MESSAGE" || n.kind === "ADMIN_MESSAGE" ? (
                      <span className="mt-1 block text-sm [&_.legal-doc]:text-sm [&_.legal-doc]:leading-relaxed [&_.legal-doc_h1]:text-lg [&_.legal-doc_h2]:text-base [&_.legal-doc_h2]:mt-3">
                        <MarkdownView source={n.body} />
                      </span>
                    ) : (
                      <span className="block whitespace-pre-wrap break-words text-sm text-muted-foreground">{n.body}</span>
                    )}
                  </span>
                </>
              );
              const cls = cn("flex items-start gap-3 rounded-xl border border-border bg-card p-3", n.unread && "border-primary/40 bg-primary/5");
              return (
                <li key={`${n.kind}-${n.id}`}>
                  {n.url && n.url !== "/my/notifications" ? (
                    <Link to={n.url} className={cls} onClick={() => n.kind === "SALE" && trackEvent("select_promotion", { creative_name: "セールの通知", promotion_name: n.title, items: [] })}>
                      {inner}
                    </Link>
                  ) : (
                    <div className={cls}>{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <Link to="/my/notification-settings" className="self-center text-sm underline">
          通知の種類ごとの設定へ
        </Link>
      </div>
    </Page>
  );
}

/** 通知設定(独立したタブ)。通知の種類ごとのオン・オフと、この端末のプッシュ通知 */
export function NotificationSettings() {
  return (
    <Page>
      <div className="flex flex-col gap-4">
        <h1 className="text-lg font-bold">通知設定</h1>
        <PushNotifyCard />
        <NotificationPrefsCard />
      </div>
    </Page>
  );
}
