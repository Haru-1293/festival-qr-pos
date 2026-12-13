import { lazy, Suspense, useEffect, useState } from "react";
import { NEWS_BODY_MAX } from "@shared/notifications";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { useAction } from "@/lib/useAction";

const MarkdownEditor = lazy(() => import("@/components/MarkdownEditor").then((m) => ({ default: m.MarkdownEditor })));

export const MESSAGE_TEMPLATES = ["ご注文ができあがりました。受け渡し口までお越しください。", "ご注文の商品をお渡しできます。お近くの店員にお声がけください。", "申し訳ありません、ご注文について確認したいことがあります。店舗までお越しください。"];

/** 店舗から、その注文をしたお客様へ一方向のメッセージを送る(返信はできない)。履歴・注文ステータス・注文取消しから開く */
export function SendMessageDialog({ shopId, orderId, label, onClose }: { shopId: string; orderId: string | null; label?: string; onClose: () => void }) {
  const [body, setBody] = useState("");
  const [done, setDone] = useState(false);
  const act = useAction();
  useEffect(() => {
    setBody("");
    setDone(false);
    act.setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);
  const send = () =>
    void act.run(async () => {
      await api(`/notices/shops/${shopId}/message`, { body: { orderId, body } });
      setDone(true);
    });
  return (
    <Dialog open={orderId !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle>お客様へメッセージ</DialogTitle>
        <DialogDescription>{label ? `${label}の注文をしたお客様` : "この注文をしたお客様"}に通知を送ります(お客様は返信できません)。カード払いなど、アカウントのない注文には送れません。</DialogDescription>
        {done ? (
          <>
            <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">送信しました</p>
            <Button onClick={onClose}>閉じる</Button>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {MESSAGE_TEMPLATES.map((t) => (
                <button key={t} type="button" onClick={() => setBody(t)} className="rounded-full bg-accent px-3 py-1 text-xs font-semibold">
                  {t.length > 14 ? `${t.slice(0, 14)}…` : t}
                </button>
              ))}
            </div>
            <Suspense fallback={<p className="text-sm text-muted-foreground">エディタを読み込み中…</p>}>
              <MarkdownEditor value={body} onChange={setBody} height="240px" />
            </Suspense>
            <p className="text-right text-xs text-muted-foreground">
              {body.length}/{NEWS_BODY_MAX}(Markdownで書けます)
            </p>
            <ErrorText message={act.error} />
            <Button disabled={act.pending || body.trim().length === 0 || body.length > NEWS_BODY_MAX} onClick={send}>
              {act.pending ? "送信中…" : "送信する"}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
