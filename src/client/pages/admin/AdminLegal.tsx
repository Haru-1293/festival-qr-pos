import { PageSkeleton } from "@/components/ui/skeleton";
import { FileText, Upload } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { LEGAL_LABEL, type LegalDocumentDto, type LegalKind, type LegalNoticeDto, type LegalVersionItem } from "@shared/api";
import { MarkdownView } from "@/components/MarkdownView";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { useConfirm } from "@/lib/confirm";
import { useAction } from "@/lib/useAction";
import { formatDateTime } from "@/lib/utils";

const MarkdownEditor = lazy(() => import("@/components/MarkdownEditor").then((m) => ({ default: m.MarkdownEditor })));

const MAX_CHARS = 100_000;
const JST_MS = 9 * 3_600_000;

/** お知らせメールを送る時刻。日本時間の21時〜翌9時に公開したときは、朝9時まで待つ(サーバーと同じ規則) */
function noticeSendAt(now: number): number {
  const j = new Date(now + JST_MS);
  const h = j.getUTCHours();
  if (h >= 21) return Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate() + 1, 0, 0, 0);
  if (h < 9) return Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate(), 0, 0, 0);
  return now;
}

const NOTICE_STATUS: Record<LegalNoticeDto["status"], string> = { PENDING: "送信待ち", SENDING: "送信中", SENT: "送信済み", CANCELLED: "取りやめ" };

function LegalEditor({ kind }: { kind: LegalKind }) {
  const confirm = useConfirm();
  const [saved, setSaved] = useState<LegalDocumentDto | null>(null);
  const [versions, setVersions] = useState<LegalVersionItem[]>([]);
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [preview, setPreview] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [notices, setNotices] = useState<LegalNoticeDto[]>([]);
  const [askNotify, setAskNotify] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const act = useAction();

  const load = useCallback(async () => {
    const r = await api<{ document: LegalDocumentDto | null; versions: LegalVersionItem[]; notices: LegalNoticeDto[] }>(`/admin/system/legal/${kind}`);
    setSaved(r.document);
    setVersions(r.versions);
    setNotices(r.notices);
    setText(r.document?.bodyMd ?? "");
    setLoaded(true);
  }, [kind]);

  useEffect(() => {
    setLoaded(false);
    setNote(null);
    act.setError(null);
    load().catch((e) => act.setError(e instanceof Error ? e.message : "読み込めませんでした"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const dirty = text !== (saved?.bodyMd ?? "");

  // 公開の確認 → お知らせメールを送るかの確認 → 保存
  const save = () =>
    act.run(async () => {
      if (!(await confirm(`${LEGAL_LABEL[kind]}を新しい版として公開します。これ以降に登録する利用者は、この版に同意することになります。`, { action: "公開する" }))) return;
      setAskNotify(true);
    });

  const publish = (notify: boolean) => {
    setAskNotify(false);
    return act.run(async () => {
      const r = await api<{ document: LegalDocumentDto }>(`/admin/system/legal/${kind}`, { method: "PUT", body: { bodyMd: text, notify } });
      setNote(`第${r.document.version}版として保存しました${notify ? "。お知らせメールを予約しました" : ""}`);
      await load();
    });
  };

  const cancelNotice = (id: string) =>
    act.run(async () => {
      if (!(await confirm("このお知らせメールの送信を取りやめます。よろしいですか?", { action: "取りやめる", destructive: true }))) return;
      await api(`/admin/system/legal-notices/${id}/cancel`, { method: "POST" });
      await load();
    });

  const sendAt = noticeSendAt(Date.now());
  const delayed = sendAt > Date.now() + 60_000;

  const upload = async (f: File | undefined) => {
    if (!f) return;
    act.setError(null);
    if (!/\.(md|markdown|txt)$/i.test(f.name)) return act.setError("Markdown(.md)のファイルを選んでください");
    if (f.size > 400_000) return act.setError("ファイルが大きすぎます(400KBまで)");
    const body = (await f.text()).replace(/^﻿/, "").replace(/\r\n/g, "\n");
    if (body.trim().length === 0) return act.setError("ファイルが空です");
    if (body.length > MAX_CHARS) return act.setError(`本文は${MAX_CHARS.toLocaleString()}文字以内にしてください`);
    // いま編集中の内容(未保存を含む)があるときは、上書きしてよいか確認する
    if (text.trim() !== "" && !(await confirm(`いまの本文(${text.length.toLocaleString()}文字)を「${f.name}」の内容で上書きします。保存するまで公開はされません。よろしいですか?`, { title: "上書きの確認", action: "上書きする", destructive: true }))) return;
    setText(body);
    setNote(`「${f.name}」を読み込みました。内容を確認して「公開する」を押してください`);
  };

  const viewVersion = async (v: number) => {
    await act.run(async () => {
      const r = await api<{ document: LegalDocumentDto }>(`/admin/system/legal/${kind}/${v}`);
      if (dirty && !(await confirm("編集中の内容を、この版の内容で置き換えます。よろしいですか?", { action: "置き換える", destructive: true }))) return;
      setText(r.document.bodyMd);
      setNote(`第${v}版を読み込みました(保存すると新しい版になります)`);
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => file.current?.click()}>
          <Upload className="!size-4" /> mdをアップロード
        </Button>
        <input ref={file} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
        <Button variant="outline" size="sm" onClick={() => setPreview((p) => !p)}>
          <FileText className="!size-4" /> {preview ? "編集に戻る" : "利用者への見え方"}
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">
          {saved ? `公開中: 第${saved.version}版(${formatDateTime(saved.createdAt)})` : "まだ公開していません"}
        </span>
      </div>
      {!loaded ? (
        <PageSkeleton rows={2} />
      ) : preview ? (
        <div className="rounded-xl border border-border bg-card p-4">{text.trim() ? <MarkdownView source={text} /> : <p className="text-sm text-muted-foreground">本文が空です</p>}</div>
      ) : (
        <Suspense fallback={<p className="text-sm text-muted-foreground">エディタを読み込み中…</p>}>
          <MarkdownEditor value={text} onChange={setText} />
        </Suspense>
      )}
      <p className="text-xs text-muted-foreground">
        {text.length.toLocaleString()} / {MAX_CHARS.toLocaleString()}文字 ・ 保存のたびに新しい版になり、古い版も残ります。HTMLタグは表示されません。
      </p>
      {note && <p className="text-sm font-medium text-secondary-foreground">{note}</p>}
      <ErrorText message={act.error} />
      <Button disabled={act.pending || !dirty || text.trim() === ""} onClick={() => void save()}>
        {dirty ? "公開する(新しい版として保存)" : "変更はありません"}
      </Button>
      {notices.length > 0 && (
        <div className="rounded-xl border border-border p-3 text-sm">
          <p className="mb-1 font-semibold">お知らせメール</p>
          <ul className="flex flex-col gap-1">
            {notices.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  第{n.version}版 ・ {NOTICE_STATUS[n.status]}
                  {n.status === "PENDING" && `(${formatDateTime(n.sendAt)}に送信)`}
                  {n.status === "SENDING" && `(${n.recipients}人に送信中)`}
                  {n.status === "SENT" && `(${n.sentCount}人に送信${n.failCount > 0 ? `・${n.failCount}人は失敗` : ""})`}
                </span>
                {n.status === "PENDING" && (
                  <Button variant="outline" size="sm" disabled={act.pending} onClick={() => void cancelNotice(n.id)}>
                    送信を取りやめる
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Dialog open={askNotify} onOpenChange={(o) => !o && setAskNotify(false)}>
        <DialogContent>
          <DialogTitle>利用者にお知らせしますか?</DialogTitle>
          <DialogDescription>
            メールアドレスで登録しているお客様に、{LEGAL_LABEL[kind]}を更新したことをメールでお知らせできます。
            {delayed ? `夜間(21時〜翌9時)のため、${formatDateTime(sendAt)}に送信します。` : "公開後、すぐに送信します。"}
          </DialogDescription>
          <div className="mt-3 flex flex-col gap-2">
            <Button onClick={() => void publish(true)}>お知らせして公開する</Button>
            <Button variant="outline" onClick={() => void publish(false)}>お知らせせずに公開する</Button>
            <Button variant="ghost" onClick={() => setAskNotify(false)}>やめる</Button>
          </div>
        </DialogContent>
      </Dialog>
      {versions.length > 1 && (
        <details className="rounded-xl border border-border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">過去の版</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {versions.map((v) => (
              <li key={v.version} className="flex items-center justify-between gap-2">
                <span>
                  第{v.version}版 ・ {formatDateTime(v.createdAt)} ・ {v.chars.toLocaleString()}文字
                </span>
                <Button variant="ghost" size="sm" onClick={() => void viewVersion(v.version)}>
                  編集欄に読み込む
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** 利用規約・プライバシーポリシーの編集(全体管理者) */
export function AdminLegal() {
  const [kind, setKind] = useState<LegalKind>("TERMS");
  return (
    <Card>
      <CardHeader>
        <CardTitle>利用規約・プライバシーポリシー</CardTitle>
        <CardDescription>
          公開すると、トップの案内(/terms と /privacy)と新規登録の同意に使われます。本文は、この画面のエディタで書くか、Markdownファイルをアップロードして用意します。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Tabs value={kind} onValueChange={(v) => setKind(v as LegalKind)}>
          <TabsList>
            <TabsTrigger value="TERMS">{LEGAL_LABEL.TERMS}</TabsTrigger>
            <TabsTrigger value="PRIVACY">{LEGAL_LABEL.PRIVACY}</TabsTrigger>
          </TabsList>
        </Tabs>
        <LegalEditor key={kind} kind={kind} />
      </CardContent>
    </Card>
  );
}
