import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { NEWS_BODY_MAX, NOTIFY_TITLE_MAX } from "@shared/notifications";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { MarkdownView } from "@/components/MarkdownView";
import { api } from "@/lib/api";
import { useAction } from "@/lib/useAction";
import { formatDateTime } from "@/lib/utils";

const MarkdownEditor = lazy(() => import("@/components/MarkdownEditor").then((m) => ({ default: m.MarkdownEditor })));

interface Row {
  id: string;
  title: string;
  body: string;
  created_at: number;
  push_sent: number;
  push_target: number;
}

/** 全員向けのお知らせを書いて送る画面と、送った履歴(店舗: 店舗からのお知らせ / 運営: 運営からのお知らせ) */
export function NewsComposer({ base, heading, description }: { base: string; heading: string; description: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [push, setPush] = useState(true);
  const [resetKey, setResetKey] = useState(0);
  const [result, setResult] = useState<string | null>(null);
  const act = useAction();
  const load = useCallback(async () => setRows((await api<{ items: Row[] }>(base)).items), [base]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  const send = () =>
    void act.run(async () => {
      const r = await api<{ pushed?: number; target?: number }>(base, { body: { title, body, push } });
      setResult(push ? `送信しました(プッシュ通知は対象${r.target ?? 0}台のうち${r.pushed ?? 0}台へ送信済み。残りは順に自動で送ります。通知一覧には全員に表示されます)` : "送信しました(通知一覧にだけ表示されます)");
      setTitle("");
      setBody("");
      setResetKey((k) => k + 1);
      await load();
    });
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>{heading}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Field label="タイトル">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={NOTIFY_TITLE_MAX} />
          </Field>
          <Field label="本文(Markdownで書けます)" hint={`${body.length}/${NEWS_BODY_MAX}`}>
            <Suspense fallback={<p className="text-sm text-muted-foreground">エディタを読み込み中…</p>}>
              <MarkdownEditor key={resetKey} value={body} onChange={setBody} height="320px" />
            </Suspense>
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={push} onCheckedChange={(c) => setPush(c === true)} />
            <span>
              プッシュ通知も送る
              <span className="block text-xs text-muted-foreground">端末への通知です。お客様がこの種類をオフにしている場合は届きません。</span>
            </span>
          </label>
          <ErrorText message={act.error} />
          {result && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">{result}</p>}
          <Button disabled={act.pending || !title.trim() || !body.trim() || body.length > NEWS_BODY_MAX} onClick={send}>
            {act.pending ? "送信中…" : "送信する"}
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>送った履歴</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {rows.length === 0 && <p className="text-sm text-muted-foreground">まだありません</p>}
          {rows.map((r) => (
            <div key={r.id} className="py-2.5 text-sm first:pt-0 last:pb-0">
              <p className="font-semibold">{r.title}</p>
              <div className="mt-1 text-xs"><MarkdownView source={r.body} /></div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {formatDateTime(r.created_at)} ・ プッシュ {r.push_sent}/{r.push_target}台
              </p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
