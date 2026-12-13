import { lazy, Suspense, useState } from "react";
import { NEWS_BODY_MAX } from "@shared/notifications";
import { NewsComposer } from "@/components/NewsComposer";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAction } from "@/lib/useAction";

const MarkdownEditor = lazy(() => import("@/components/MarkdownEditor").then((m) => ({ default: m.MarkdownEditor })));

interface Cust {
  id: string;
  nickname: string;
  loginId: string | null;
}

/** 運営(全体管理者)のお知らせ: 全員向けと、特定のお客様宛てのメッセージ */
export function AdminNotices() {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Cust[]>([]);
  const [target, setTarget] = useState<Cust | null>(null);
  const [body, setBody] = useState("");
  const [done, setDone] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const act = useAction();
  // D1 の読み取りを減らすため、検索は「検索ボタン」か Enter を押したときだけ行う
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const search = () => {
    const term = q.trim();
    if (!term || searching) return;
    setSearching(true);
    api<{ users: Cust[] }>(`/admin/users?role=CUSTOMER&limit=8&q=${encodeURIComponent(term)}`)
      .then((r) => setFound(r.users))
      .catch(() => setFound([]))
      .finally(() => {
        setSearching(false);
        setSearched(true);
      });
  };
  const send = () =>
    void act.run(async () => {
      await api("/notices/admin/message", { body: { userId: target!.id, body } });
      setDone(true);
      setBody("");
      setEditorKey((k) => k + 1);
    });
  return (
    <div className="flex flex-col gap-4">
      <NewsComposer base="/notices/admin/news" heading="運営からのお知らせ(全員向け)" description="お客様全員の通知一覧に載ります。お客様は設定でオフにできます。" />
      <Card>
        <CardHeader>
          <CardTitle>お客様へ個別のメッセージ</CardTitle>
          <CardDescription>特定のお客様だけに送ります(必須の通知。返信はできません)。</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {target ? (
            <p className="flex items-center justify-between rounded-lg bg-muted px-3 py-2 text-sm">
              <span className="font-semibold">{target.nickname}</span>
              <button className="text-xs underline" onClick={() => { setTarget(null); setDone(false); }}>変更</button>
            </p>
          ) : (
            <>
              <Field label="お客様を探す(ニックネーム・ID)">
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    search();
                  }}
                >
                  <Input value={q} onChange={(e) => { setQ(e.target.value); setSearched(false); }} enterKeyHint="search" />
                  <Button type="submit" disabled={searching || !q.trim()}>
                    {searching ? "検索中…" : "検索"}
                  </Button>
                </form>
              </Field>
              {searched && found.length === 0 && <p className="text-sm text-muted-foreground">見つかりませんでした</p>}
              {found.map((u) => (
                <button key={u.id} className="rounded-lg border border-border px-3 py-2 text-left text-sm" onClick={() => { setTarget(u); setFound([]); setQ(""); setSearched(false); }}>
                  {u.nickname} <span className="text-xs text-muted-foreground">{u.loginId ?? ""}</span>
                </button>
              ))}
            </>
          )}
          {target && (
            <>
              <Suspense fallback={<p className="text-sm text-muted-foreground">エディタを読み込み中…</p>}>
                <MarkdownEditor key={editorKey} value={body} onChange={setBody} height="240px" />
              </Suspense>
              <p className="text-right text-xs text-muted-foreground">{body.length}/{NEWS_BODY_MAX}(Markdownで書けます)</p>
              <ErrorText message={act.error} />
              {done && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">送信しました</p>}
              <Button disabled={act.pending || !body.trim() || body.length > NEWS_BODY_MAX} onClick={send}>
                {act.pending ? "送信中…" : "送信する"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
