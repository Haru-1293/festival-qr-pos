import { Download, FileUp, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ShopDto } from "@shared/api";
import type { ProfileChoiceAdmin } from "@shared/profile";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { useConfirm, useNotify } from "@/lib/confirm";

type Kind = "CLERK" | "SHOP_MANAGER" | "RECEPTION" | "CUSTOMER";
const KINDS: { id: Kind; label: string; idLabel: string }[] = [
  { id: "SHOP_MANAGER", label: "店舗責任者", idLabel: "ログインID" },
  { id: "CLERK", label: "店員", idLabel: "ログインID" },
  { id: "RECEPTION", label: "受付", idLabel: "ログインID" },
  { id: "CUSTOMER", label: "顧客", idLabel: "メールアドレス" },
];
interface Row { line: number; loginId: string; password: string; nickname: string; shop: string }
interface Result { line: number; ok: boolean; error: string | null; shopId?: string | null; shopName?: string | null }
type Scope = { kind: "ADMIN"; shops: ShopDto[] } | { kind: "SHOP"; shopId: string };
type Template = { body: string; source: "SHOP" | "GLOBAL" | "DEFAULT" };
const CHUNK = 20;
const CSV_SHOP = "__csv__";
const GLOBAL = "__global__";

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
    out.push({ line: i + 1, loginId: cell(0), password: c[1] ?? "", nickname: cell(2), shop: cell(3) });
  });
  return out;
}

function downloadCsv(name: string, body: string) {
  const text = "﻿" + body.replace(/\r?\n/g, "\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BulkUserImport({ scope, onDone }: { scope: Scope; onDone?: () => void }) {
  const notify = useNotify();
  const confirm = useConfirm();
  const isAdmin = scope.kind === "ADMIN";
  const kinds = isAdmin ? KINDS : KINDS.filter((k) => k.id === "CLERK" || k.id === "SHOP_MANAGER");
  const shops = isAdmin ? scope.shops : [];
  const [kind, setKind] = useState<Kind>("CLERK");
  const [shopId, setShopId] = useState(CSV_SHOP); // 全体管理者: CSVの店舗列で指定(または画面で1店舗にまとめて指定)
  // お客様の一括登録: 全員に付ける属性(生徒など)
  const NO_ATTR = "__none__";
  const [attrs, setAttrs] = useState<ProfileChoiceAdmin[]>([]);
  const [attr, setAttr] = useState(NO_ATTR);
  // 店員・店舗責任者を、お客様(ウォレット・マイページ)としても使うアカウントで登録する / 属性を本人が変えられないよう固定する(全体管理者だけ)
  const [alsoCustomer, setAlsoCustomer] = useState(false);
  const [lock, setLock] = useState(false);
  const staffKind = kind === "CLERK" || kind === "SHOP_MANAGER";
  const takesAttr = isAdmin && (kind === "CUSTOMER" || (staffKind && alsoCustomer));
  useEffect(() => {
    if (!isAdmin) return;
    api<{ choices: ProfileChoiceAdmin[] }>("/admin/settings/profile").then((r) => setAttrs(r.choices)).catch(() => undefined);
  }, [isAdmin]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [onlyErrors, setOnlyErrors] = useState(true);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tplOpen, setTplOpen] = useState(false);
  const needShop = kind === "CLERK" || kind === "SHOP_MANAGER";
  const idLabel = kinds.find((k) => k.id === kind)!.idLabel;
  const defaultShop = isAdmin && shopId !== CSV_SHOP ? shopId : undefined;
  const base = isAdmin ? "/admin/users/bulk" : `/shops/${scope.shopId}/staff/bulk`;
  const body = (r: Row[]) => (isAdmin ? { kind, shopId: defaultShop, ...(staffKind ? { alsoCustomer } : {}), ...(takesAttr && attr !== NO_ATTR ? { profileChoiceId: attr, profileLocked: lock } : {}), rows: r } : { kind, ...(staffKind ? { alsoCustomer } : {}), rows: r });

  const reset = () => { setRows(null); setResults(null); setFileName(""); setError(null); setProgress(null); };

  const check = async (r: Row[]) => {
    setChecking(true);
    try {
      const res = await api<{ results: Result[] }>(`${base}/validate`, { body: body(r) });
      setResults(res.results);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  };

  const onFile = async (file: File | undefined) => {
    reset();
    if (!file) return;
    setBusy(true);
    try {
      const parsed = toRows(parseCsv(await readText(file)));
      if (parsed.length === 0) throw new Error("登録する行がありません");
      setFileName(file.name);
      setRows(parsed);
      setOnlyErrors(true);
      await check(parsed);
    } catch (e) {
      setRows(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // 画面で行を直したら、少し待ってから事前チェックをやり直す
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!rows || rows.length === 0 || busy) return;
    const t = setTimeout(() => void check(rows), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const edit = (i: number, patch: Partial<Row>) => setRows((cur) => cur && cur.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => {
    setRows((cur) => (cur ? cur.filter((_, j) => j !== i) : cur));
    setResults((cur) => (cur ? cur.filter((_, j) => j !== i) : cur));
  };

  const fresh = !!rows && !!results && results.length === rows.length && !checking;
  const okRows = rows && results ? rows.filter((_, i) => results[i]?.ok) : [];
  const ngCount = results ? results.filter((r) => !r.ok).length : 0;

  const execute = async () => {
    setBusy(true);
    setError(null);
    let done = 0;
    const failed: Result[] = [];
    try {
      for (let i = 0; i < okRows.length; i += CHUNK) {
        setProgress(`登録中… ${done} / ${okRows.length}`);
        const r = await api<{ results: Result[] }>(base, { body: body(okRows.slice(i, i + CHUNK)) });
        for (const x of r.results) (x.ok ? (done++, 0) : failed.push(x));
      }
      reset();
      onDone?.();
      await notify(`${done}件を登録しました${failed.length ? `(${failed.length}件は登録できませんでした)` : ""}`);
      if (failed.length) setError(`登録できなかった行: ${failed.map((f) => `${f.line}行目(${f.error})`).join("、")}`);
    } catch (e) {
      setError(`${done}件を登録したところで止まりました: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const downloadTemplate = async () => {
    try {
      const p = new URLSearchParams({ kind });
      if (isAdmin && defaultShop) p.set("shopId", defaultShop);
      const r = await api<{ template: Template }>(isAdmin ? `/admin/bulk-templates?${p}` : `/shops/${scope.shopId}/staff/bulk-template?${p}`);
      downloadCsv(`ユーザー登録テンプレート_${kinds.find((k) => k.id === kind)!.label}.csv`, r.template.body);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const shown = rows ? rows.map((r, i) => ({ r, i, res: results?.[i] })).filter((x) => !onlyErrors || !x.res || !x.res.ok) : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><FileUp className="size-5" /> CSVで一括登録</CardTitle>
        <CardDescription>
          1列目に{idLabel}、2列目にパスワード、3列目にニックネーム{needShop && isAdmin ? "、4列目に店舗(店舗名・表示名・ID)" : ""}を入れたCSVを選びます(1行目が見出しでも構いません)。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="アカウント種別">
            <Select value={kind} onValueChange={(v) => { setKind(v as Kind); reset(); }} disabled={busy}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{kinds.map((k) => <SelectItem key={k.id} value={k.id}>{k.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {staffKind && (
            <label className="flex items-start gap-2 text-sm">
              <Switch checked={alsoCustomer} onCheckedChange={(v) => { setAlsoCustomer(v); reset(); }} disabled={busy} className="mt-0.5" />
              <span>
                お客様のアカウントとしても使う
                <span className="block text-xs text-muted-foreground">全員に、ウォレット・マイページも同じアカウントで使えるようにします(生徒が店員をしながら買い物もする場合)</span>
              </span>
            </label>
          )}
          {takesAttr && attrs.length > 0 && (
            <Field label="属性" hint="登録する全員に付けます(「一括登録だけ」の選択肢もここで選べます)。学校名は、あとから本人がマイページで入力します">
              <Select value={attr} onValueChange={(v) => { setAttr(v); reset(); }} disabled={busy}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_ATTR}>付けない</SelectItem>
                  {attrs.map((a) => <SelectItem key={a.id} value={a.id}>{a.label}{a.bulkOnly ? "(一括登録だけ)" : ""}</SelectItem>)}
                </SelectContent>
              </Select>
              {attr !== NO_ATTR && (
                <label className="mt-2 flex items-start gap-2 text-sm">
                  <Switch checked={lock} onCheckedChange={(v) => { setLock(v); reset(); }} disabled={busy} className="mt-0.5" />
                  <span>
                    属性を固定する(本人は変えられません)
                    <span className="block text-xs text-muted-foreground">変えられるのは全体管理者だけです。「ユーザー一覧」の「属性」から変更できます</span>
                  </span>
                </label>
              )}
            </Field>
          )}
          {needShop && isAdmin && (
            <Field label="店舗" hint="CSVの4列目に店舗を書いた行はそちらが優先、空の行はここで選んだ店舗になります">
              <Select value={shopId} onValueChange={(v) => { setShopId(v); reset(); }} disabled={busy}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={CSV_SHOP}>CSVの店舗列で指定する</SelectItem>
                  {shops.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            key={fileName + (rows ? "1" : "0")}
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(e) => void onFile(e.target.files?.[0])}
            className="text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-2 file:text-primary-foreground"
          />
          <Button size="sm" variant="outline" onClick={() => void downloadTemplate()}><Download /> テンプレートCSV</Button>
          <Button size="sm" variant="outline" onClick={() => setTplOpen(true)}>テンプレートを設定</Button>
        </div>
        <ErrorText message={error} />
        {progress && <p className="text-sm text-muted-foreground">{progress}</p>}
        {rows && results && (
          <div className="flex flex-col gap-3 rounded-lg border p-3 text-sm">
            <p>
              {fileName}:全{rows.length}行のうち、登録できるのは <b>{okRows.length}</b> 行、エラーは <b className={ngCount ? "text-destructive" : ""}>{ngCount}</b> 行です。
              {checking && <span className="ml-2 text-muted-foreground">チェック中…</span>}
            </p>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} /> エラーの行だけ表示する
            </label>
            <div className="max-h-96 overflow-auto rounded-md border">
              <table className="w-full min-w-[40rem] text-xs">
                <thead className="sticky top-0 bg-muted text-left">
                  <tr>
                    <th className="p-1.5">行</th><th className="p-1.5">{idLabel}</th><th className="p-1.5">パスワード</th><th className="p-1.5">ニックネーム</th>
                    {needShop && isAdmin && <th className="p-1.5">店舗</th>}
                    <th className="p-1.5">状態</th><th className="p-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 && <tr><td colSpan={7} className="p-3 text-center text-muted-foreground">表示する行がありません</td></tr>}
                  {shown.map(({ r, i, res }) => (
                    <tr key={r.line + ":" + i} className={`border-t align-top ${res && !res.ok ? "bg-red-50" : ""}`}>
                      <td className="p-1.5 whitespace-nowrap">{r.line}</td>
                      <td className="p-1"><Input className="h-8 text-xs" value={r.loginId} onChange={(e) => edit(i, { loginId: e.target.value })} autoCapitalize="none" /></td>
                      <td className="p-1"><Input className="h-8 text-xs" value={r.password} onChange={(e) => edit(i, { password: e.target.value })} autoComplete="off" /></td>
                      <td className="p-1"><Input className="h-8 text-xs" value={r.nickname} onChange={(e) => edit(i, { nickname: e.target.value })} /></td>
                      {needShop && isAdmin && (
                        <td className="p-1">
                          <Select value={shops.some((s) => s.id === r.shop) ? r.shop : CSV_SHOP} onValueChange={(v) => edit(i, { shop: v === CSV_SHOP ? "" : v })}>
                            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value={CSV_SHOP}>{r.shop && !shops.some((s) => s.id === r.shop) ? `${r.shop}(CSV)` : defaultShop ? "上で選んだ店舗" : "(未指定)"}</SelectItem>
                              {shops.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </td>
                      )}
                      <td className="p-1.5">
                        {res ? (res.ok ? <span className="text-primary">OK{res.shopName ? `(${res.shopName})` : ""}</span> : <span className="text-destructive">{res.error}</span>) : "…"}
                      </td>
                      <td className="p-1">
                        <Button size="icon" variant="ghost" aria-label={`${r.line}行目を削除`} onClick={() => remove(i)} disabled={busy}><Trash2 className="size-4" /></Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">エラーの行は、その場で直すか、削除できます。直すと自動でもう一度チェックします。</p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy || !fresh || okRows.length === 0}
                onClick={async () => {
                  if (ngCount > 0 && !(await confirm(`エラーの${ngCount}行は登録せず、登録できる${okRows.length}件だけを登録します。`, { action: "登録する" }))) return;
                  void execute();
                }}
              >
                {ngCount ? `できるものだけ登録(${okRows.length}件)` : `${okRows.length}件を登録`}
              </Button>
              <Button variant="outline" disabled={busy} onClick={reset}>キャンセル</Button>
            </div>
            {ngCount > 0 && <p className="text-xs text-muted-foreground">「キャンセル」では何も登録されません。</p>}
          </div>
        )}
      </CardContent>
      {tplOpen && <TemplateDialog scope={scope} kind={kind} kinds={kinds} onClose={() => setTplOpen(false)} />}
    </Card>
  );
}

/** CSVテンプレートの設定。全体管理者は全体共通と店舗ごと、店舗責任者は自店舗の分を設定できる */
function TemplateDialog({ scope, kind: initialKind, kinds, onClose }: { scope: Scope; kind: Kind; kinds: { id: Kind; label: string }[]; onClose: () => void }) {
  const isAdmin = scope.kind === "ADMIN";
  const confirm = useConfirm();
  const [kind, setKind] = useState<Kind>(initialKind);
  const [target, setTarget] = useState<string>(isAdmin ? GLOBAL : scope.shopId);
  const [text, setText] = useState("");
  const [source, setSource] = useState<Template["source"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shopQuery = target === GLOBAL ? "" : `&shopId=${target}`;
  const path = isAdmin ? "/admin/bulk-templates" : `/shops/${scope.shopId}/staff/bulk-template`;

  useEffect(() => {
    let alive = true;
    setSource(null);
    api<{ template: Template }>(`${path}?kind=${kind}${isAdmin ? shopQuery : ""}`)
      .then((r) => { if (alive) { setText(r.template.body.replace(/\r\n/g, "\n")); setSource(r.template.source); } })
      .catch((e) => alive && setError(errorMessage(e)));
    return () => { alive = false; };
  }, [path, kind, shopQuery, isAdmin]);

  const save = async () => {
    setBusy(true); setError(null); setMsg(null);
    try {
      await api(path, { method: "PUT", body: isAdmin ? { kind, shopId: target === GLOBAL ? null : target, body: text } : { kind, body: text } });
      setSource(isAdmin && target === GLOBAL ? "GLOBAL" : "SHOP");
      setMsg("保存しました");
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const reset = async () => {
    if (!(await confirm("この設定を消して、ひとつ上の設定(店舗→全体共通→標準)に戻しますか?", { action: "戻す" }))) return;
    setBusy(true); setError(null); setMsg(null);
    try {
      await api(`${path}?kind=${kind}${isAdmin ? shopQuery : ""}`, { method: "DELETE" });
      const r = await api<{ template: Template }>(`${path}?kind=${kind}${isAdmin ? shopQuery : ""}`);
      setText(r.template.body.replace(/\r\n/g, "\n")); setSource(r.template.source);
      setMsg("戻しました");
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const sourceLabel = source === "SHOP" ? "この店舗の設定" : source === "GLOBAL" ? "全体共通の設定" : source === "DEFAULT" ? "標準" : "読み込み中…";

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogTitle>CSVテンプレートの設定</DialogTitle>
        <DialogDescription>
          「テンプレートCSV」ボタンで配られる内容です。1行目は見出し、2行目からは記入例やあらかじめ決めておく値を書けます。店舗ごとの設定がなければ全体共通、それもなければ標準が使われます。
        </DialogDescription>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="アカウント種別">
            <Select value={kind} onValueChange={(v) => setKind(v as Kind)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{kinds.map((k) => <SelectItem key={k.id} value={k.id}>{k.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          {isAdmin && (
            <Field label="設定する範囲">
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={GLOBAL}>全体共通</SelectItem>
                  {scope.shops.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}(店舗ごと)</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          )}
        </div>
        <p className="text-xs text-muted-foreground">いま使われているもと: {sourceLabel}</p>
        <Textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} className="font-mono text-xs" spellCheck={false} />
        <ErrorText message={error} />
        {msg && <p className="text-sm font-semibold text-primary">{msg}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !text.trim() || source === null} onClick={() => void save()}>保存する</Button>
          <Button variant="outline" disabled={busy} onClick={() => void reset()}>設定を消して戻す</Button>
          <Button variant="ghost" onClick={onClose}>閉じる</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
