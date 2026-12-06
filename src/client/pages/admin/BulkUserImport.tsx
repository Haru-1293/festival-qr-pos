import { FileUp } from "lucide-react";
import { useState } from "react";
import type { ShopDto } from "@shared/api";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, errorMessage } from "@/lib/api";
import { useNotify } from "@/lib/confirm";

type Kind = "CLERK" | "SHOP_MANAGER" | "RECEPTION" | "CUSTOMER";
const KINDS: { id: Kind; label: string; idLabel: string }[] = [
  { id: "SHOP_MANAGER", label: "店舗責任者", idLabel: "ログインID" },
  { id: "CLERK", label: "店員", idLabel: "ログインID" },
  { id: "RECEPTION", label: "受付", idLabel: "ログインID" },
  { id: "CUSTOMER", label: "顧客", idLabel: "メールアドレス" },
];
interface Row { line: number; loginId: string; password: string; nickname: string }
interface Result { line: number; ok: boolean; error: string | null }
const CHUNK = 20;

/** CSVの1行を分解する(引用符・改行入りの項目・BOM・CRLFに対応) */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      rows.push(row); row = [];
    } else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

/** UTF-8として読み、文字化けしたらExcel由来のShift_JISとして読み直す */
async function readText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("shift_jis").decode(buf);
  }
}

function toRows(table: string[][]): Row[] {
  const out: Row[] = [];
  table.forEach((c, i) => {
    if (c.every((x) => x.trim() === "")) return;
    const cell = (n: number) => (c[n] ?? "").trim();
    // 1行目が見出し(ログインID・メール・パスワードなど)なら読み飛ばす
    if (i === 0 && /ログイン|ID|id|メール|mail|パスワード|password/i.test(c.join(","))) return;
    out.push({ line: i + 1, loginId: cell(0), password: c[1] ?? "", nickname: cell(2) });
  });
  return out;
}

export function BulkUserImport({ shops }: { shops: ShopDto[] }) {
  const notify = useNotify();
  const [kind, setKind] = useState<Kind>("CLERK");
  const [shopId, setShopId] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const needShop = kind === "CLERK" || kind === "SHOP_MANAGER";
  const idLabel = KINDS.find((k) => k.id === kind)!.idLabel;
  const body = (r: Row[]) => ({ kind, shopId: needShop ? shopId : undefined, rows: r });

  const reset = () => { setRows(null); setResults(null); setFileName(""); setError(null); setProgress(null); };

  const onFile = async (file: File | undefined) => {
    reset();
    if (!file) return;
    setBusy(true);
    try {
      if (needShop && !shopId) throw new Error("先に店舗を選んでください");
      const parsed = toRows(parseCsv(await readText(file)));
      if (parsed.length === 0) throw new Error("登録する行がありません");
      setFileName(file.name);
      setRows(parsed);
      const r = await api<{ results: Result[] }>("/admin/users/bulk/validate", { body: body(parsed) });
      setResults(r.results);
    } catch (e) {
      setRows(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const okRows = rows && results ? rows.filter((_, i) => results[i]?.ok) : [];
  const ngResults = results?.filter((r) => !r.ok) ?? [];

  const execute = async () => {
    setBusy(true);
    setError(null);
    let done = 0;
    const failed: Result[] = [];
    try {
      for (let i = 0; i < okRows.length; i += CHUNK) {
        setProgress(`登録中… ${done} / ${okRows.length}`);
        const r = await api<{ results: Result[] }>("/admin/users/bulk", { body: body(okRows.slice(i, i + CHUNK)) });
        for (const x of r.results) (x.ok ? (done++, 0) : failed.push(x));
      }
      notify(`${done}件を登録しました${failed.length ? `(${failed.length}件は登録できませんでした)` : ""}`);
      reset();
      if (failed.length) setError(`登録できなかった行: ${failed.map((f) => `${f.line}行目(${f.error})`).join("、")}`);
    } catch (e) {
      setError(`${done}件を登録したところで止まりました: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><FileUp className="size-5" /> CSVで一括登録</CardTitle>
        <CardDescription>
          1列目に{idLabel}、2列目にパスワード、3列目にニックネームを入れたCSVを選びます(1行目が見出しでも構いません)。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="アカウント種別">
            <Select value={kind} onValueChange={(v) => { setKind(v as Kind); reset(); }} disabled={busy}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{KINDS.map((k) => <SelectItem key={k.id} value={k.id}>{k.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {needShop && (
            <Field label="店舗">
              <Select value={shopId} onValueChange={(v) => { setShopId(v); reset(); }} disabled={busy}>
                <SelectTrigger><SelectValue placeholder="店舗を選ぶ" /></SelectTrigger>
                <SelectContent>{shops.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
        </div>
        <input
          key={fileName + (rows ? "1" : "0")}
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(e) => void onFile(e.target.files?.[0])}
          className="text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-2 file:text-primary-foreground"
        />
        <ErrorText message={error} />
        {progress && <p className="text-sm text-muted-foreground">{progress}</p>}
        {rows && results && (
          <div className="flex flex-col gap-3 rounded-lg border p-3 text-sm">
            <p>
              {fileName}:全{rows.length}行のうち、登録できるのは <b>{okRows.length}</b> 行、エラーは <b className={ngResults.length ? "text-destructive" : ""}>{ngResults.length}</b> 行です。
            </p>
            {ngResults.length > 0 && (
              <ul className="max-h-56 overflow-y-auto rounded-md bg-muted p-2">
                {ngResults.map((r) => (
                  <li key={r.line}><span className="font-medium">{r.line}行目</span>:{r.error}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || okRows.length === 0} onClick={() => void execute()}>
                {ngResults.length ? `できるものだけ登録(${okRows.length}件)` : `${okRows.length}件を登録`}
              </Button>
              <Button variant="outline" disabled={busy} onClick={reset}>キャンセル</Button>
            </div>
            {ngResults.length > 0 && <p className="text-xs text-muted-foreground">「キャンセル」では何も登録されません。直したCSVを選び直してください。</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
