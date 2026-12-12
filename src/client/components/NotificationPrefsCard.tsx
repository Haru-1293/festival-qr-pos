import { useEffect, useState } from "react";
import type { NotificationKind, NotificationPrefDto } from "@shared/notifications";
import { ErrorText } from "@/components/Shell";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useAction } from "@/lib/useAction";

/** 通知の種類ごとのオン・オフ。必須の通知(呼び出し・店舗/運営からのメッセージ)は切り替えられない */
export function NotificationPrefsCard() {
  const [prefs, setPrefs] = useState<NotificationPrefDto[] | null>(null);
  const act = useAction();
  useEffect(() => {
    api<{ prefs: NotificationPrefDto[] }>("/notifications/prefs")
      .then((r) => setPrefs(r.prefs))
      .catch(() => setPrefs([]));
  }, []);
  const toggle = (kind: NotificationKind, enabled: boolean) => {
    const before = prefs;
    setPrefs((p) => p && p.map((x) => (x.kind === kind ? { ...x, enabled } : x)));
    void act.run(async () => {
      try {
        await api("/notifications/prefs", { method: "PUT", body: { kind, enabled } });
        window.dispatchEvent(new Event("notifications-changed"));
      } catch (e) {
        setPrefs(before);
        throw e;
      }
    });
  };
  if (!prefs || prefs.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>通知の設定</CardTitle>
        <CardDescription>種類ごとに、届けてほしいお知らせを選べます。必須のものは切り替えられません。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col divide-y divide-border">
        <ErrorText message={act.error} />
        {prefs.map((p) => (
          <label key={p.kind} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-sm font-semibold">
                {p.label}
                {p.required && <Badge variant="muted">必須</Badge>}
              </span>
              <span className="block text-xs text-muted-foreground">{p.description}</span>
            </span>
            <Switch checked={p.enabled} disabled={p.required} onCheckedChange={(v) => toggle(p.kind, v)} aria-label={p.label} />
          </label>
        ))}
      </CardContent>
    </Card>
  );
}
