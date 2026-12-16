import { Wallet } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ProfileChoiceAdmin } from "@shared/profile";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { useConfirm } from "@/lib/confirm";
import { useAction } from "@/lib/useAction";
import { formatDateTime } from "@/lib/utils";

interface Row {
  line: number;
  loginId: string;
  amount: number;
}
interface Result {
  line: number;
  ok: boolean;
  error: string | null;
  nickname?: string;
  units?: number;
  balanceBefore?: number;
  balanceAfter?: number;
  replayed?: boolean;
}
interface Batch {
  id: string;
  label: string;
  createdAt: number;
  by: string;
  count: number;
  units: number;
}
interface Target {
  loginId: string;
  nickname: string;
  balance: number;
}

const ALL = "__all__";
const NONE = "__none__";
const CHUNK = 20;
const newBatchId = () => `b${Date.now().toString(36)}${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/** 「メールアドレス,金額」を1行ずつ読む(1行目が見出しでも、カンマ・タブ区切りでもよい) */
function parseCsv(text: string): { rows: Row[]; bad: string[] } {
  const rows: Row[] = [];
  const bad: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const cells = line.split(/[,\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    const amount = Number((cells[1] ?? "").replace(/[,円¥\s]/g, ""));
    if (!cells[0] || !Number.isInteger(amount) || amount <= 0) {
      if (i > 0) bad.push(`${i + 1}行目: 「${line.slice(0, 40)}」は読めません(メールアドレス,金額 の形式)`);
      return;
    }
    rows.push({ line: i + 1, loginId: cells[0], amount });
  });
  return { rows, bad };
}

/** 全体管理者: 学校が事前に集めた分などを、アカウントのウォレットにまとめて入れる */
export function BulkCharge() {
  const confirm = useConfirm();
  const [label, setLabel] = useState("");
  const [mode, setMode] = useState<"attr" | "csv">("attr");
  const [attrs, setAttrs] = useState<ProfileChoiceAdmin[]>([]);
  const [attr, setAttr] = useState(ALL);
  const [amount, setAmount] = useState("");
  const [csv, setCsv] = useState("");
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [more, setMore] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [parseNotes, setParseNotes] = useState<string[]>([]);
  const [checked, setChecked] = useState<Result[] | null>(null);
  const [done, setDone] = useState<Result[] | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [batchId, setBatchId] = useState(newBatchId);
  const [batches, setBatches] = useState<Batch[]>([]);
  const act = useAction();

  const loadBatches = useCallback(() => {
    api<{ batches: Batch[] }>("/admin/wallets/bulk-charge/batches").then((r) => setBatches(r.batches)).catch(() => undefined);
  }, []);
  useEffect(() => {
    loadBatches();
    api<{ choices: ProfileChoiceAdmin[] }>("/admin/settings/profile").then((r) => setAttrs(r.choices)).catch(() => undefined);
  }, [loadBatches]);

  const reset = () => {
    setRows(null);
    setChecked(null);
    setDone(null);
    setTargets(null);
    setBatchId(newBatchId());
  };

  const prepare = () =>
    void act.run(async () => {
      setDone(null);
      setChecked(null);
      let rs: Row[];
      if (mode === "attr") {
        const yen = Number(amount.replace(/[,円¥\s]/g, ""));
        if (!Number.isInteger(yen) || yen <= 0) throw new Error("金額(円)を入力してください");
        const q = attr === ALL ? "" : `?attributeId=${encodeURIComponent(attr)}`;
        const t = await api<{ users: Target[]; more: boolean }>(`/admin/wallets/bulk-charge/targets${q}`);
        setTargets(t.users);
        setMore(t.more);
        if (t.users.length === 0) throw new Error("対象のアカウントがありません");
        rs = t.users.map((u, i) => ({ line: i + 1, loginId: u.loginId, amount: yen }));
        setParseNotes([]);
      } else {
        const p = parseCsv(csv);
        setParseNotes(p.bad);
        if (p.rows.length === 0) throw new Error("読み込める行がありません(メールアドレス,金額 の形式で1行ずつ)");
        rs = p.rows;
      }
      setRows(rs);
      const results: Result[] = [];
      for (let i = 0; i < rs.length; i += 500) {
        const r = await api<{ results: Result[] }>("/admin/wallets/bulk-charge/validate", { body: { rows: rs.slice(i, i + 500) } });
        results.push(...r.results);
      }
      setChecked(results);
    });

  const okRows = useMemo(() => (rows && checked ? rows.filter((r) => checked.find((c) => c.line === r.line)?.ok) : []), [rows, checked]);
  const totalYen = okRows.reduce((s, r) => s + r.amount, 0);
  const ng = checked ? checked.filter((c) => !c.ok) : [];

  const execute = async () => {
    if (!label.trim()) return void act.run(async () => { throw new Error("名前(メモ)を入力してください(例: 3年 学校集金)"); });
    if (!(await confirm(`${okRows.length}人に、合計 ${totalYen.toLocaleString()}円 分をチャージします。取り消せません(間違えたときは、個別に訂正が必要です)。`))) return;
    void act.run(async () => {
      const out: Result[] = [];
      setProgress(0);
      try {
        for (let i = 0; i < okRows.length; i += CHUNK) {
          const r = await api<{ results: Result[] }>("/admin/wallets/bulk-charge", { body: { batchId, label: label.trim(), rows: okRows.slice(i, i + CHUNK) } });
          out.push(...r.results);
          setProgress(Math.min(okRows.length, i + CHUNK));
        }
      } catch (e) {
        // 途中で止まっても、同じまとまりで「もう一度実行」すれば、入っていない人にだけ入る
        setDone(out);
        throw new Error(`途中で止まりました(${out.length}/${okRows.length}人まで処理済み)。もう一度「実行」を押すと、入っていない人にだけ入ります。${errorMessage(e)}`);
      } finally {
        setProgress(null);
      }
      setDone(out);
      loadBatches();
    });
  };

  const doneOk = done?.filter((d) => d.ok).length ?? 0;
  const doneNg = done?.filter((d) => !d.ok) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Wallet className="size-5" /> 一括チャージ
        </CardTitle>
        <CardDescription>学校が事前に集金した分などを、アカウントのウォレットにまとめて入れます(お客様と、お客様としても使う店員・店舗責任者が対象)。受付の現金の締めには含まれません。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Field label="名前(メモ)" hint="履歴に残ります。例: 3年 学校集金">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={100} disabled={progress !== null} />
        </Field>
        <div className="flex gap-1.5">
          {(
            [
              ["attr", "属性でまとめて"],
              ["csv", "一覧(CSV)を貼る"],
            ] as const
          ).map(([id, t]) => (
            <button key={id} onClick={() => { setMode(id); reset(); }} className={`rounded-full px-3 py-1.5 text-sm font-medium ${mode === id ? "bg-primary text-primary-foreground" : "bg-accent text-muted-foreground"}`}>
              {t}
            </button>
          ))}
        </div>
        {mode === "attr" ? (
          <>
            <Field label="対象の属性">
              <Select value={attr} onValueChange={(v) => { setAttr(v); reset(); }}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>全員(属性は問わない)</SelectItem>
                  <SelectItem value={NONE}>属性が未設定の人</SelectItem>
                  {attrs.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.label}({a.users}人)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="1人あたりの金額(円)">
              <Input inputMode="numeric" value={amount} onChange={(e) => { setAmount(e.target.value); reset(); }} placeholder="例: 1000" />
            </Field>
          </>
        ) : (
          <Field label="メールアドレス(またはログインID)と金額(円)" hint="1行に1人。カンマかタブで区切ります。1行目が見出しでも構いません">
            <Textarea value={csv} onChange={(e) => { setCsv(e.target.value); reset(); }} rows={6} placeholder={"s1@example.com,1000\ns2@example.com,1500"} className="font-mono text-sm" />
          </Field>
        )}
        <Button onClick={prepare} disabled={act.pending || progress !== null} variant="outline">
          対象を確認する
        </Button>
        {parseNotes.length > 0 && <p className="whitespace-pre-line text-xs text-amber-700">{parseNotes.slice(0, 5).join("\n")}{parseNotes.length > 5 ? `\n…ほか${parseNotes.length - 5}件` : ""}</p>}
        {more && <p className="text-xs text-amber-700">対象が多いため、先頭の分だけ表示しています。残りは、もう一度この操作をしてください(すでに入れた人も含まれるので、属性などで分けるのがおすすめです)。</p>}

        {checked && rows && (
          <div className="flex flex-col gap-2 rounded-xl border border-border p-3 text-sm">
            <p className="font-semibold">
              チャージできる {okRows.length}人 ・ 合計 {totalYen.toLocaleString()}円
              {ng.length > 0 && <span className="ml-2 text-destructive">入れられない {ng.length}件</span>}
            </p>
            {ng.length > 0 && (
              <ul className="max-h-40 overflow-auto text-xs text-destructive">
                {ng.slice(0, 50).map((n) => (
                  <li key={n.line}>
                    {rows.find((r) => r.line === n.line)?.loginId}: {n.error}
                  </li>
                ))}
                {ng.length > 50 && <li>…ほか{ng.length - 50}件</li>}
              </ul>
            )}
            {targets && okRows.length > 0 && (
              <ul className="max-h-40 overflow-auto text-xs text-muted-foreground">
                {targets.slice(0, 8).map((t) => (
                  <li key={t.loginId}>
                    {t.nickname}({t.loginId}) 残高 {t.balance.toLocaleString()}
                  </li>
                ))}
                {targets.length > 8 && <li>…ほか{targets.length - 8}人</li>}
              </ul>
            )}
            <Button onClick={() => void execute()} disabled={act.pending || progress !== null || okRows.length === 0 || (done !== null && done.length >= okRows.length)}>
              {progress !== null ? `処理中… ${progress}/${okRows.length}` : `${okRows.length}人にチャージする`}
            </Button>
          </div>
        )}
        {done && (
          <div className="rounded-xl bg-muted/50 p-3 text-sm">
            <p className="font-semibold">
              {doneOk}人に入れました{doneNg.length > 0 && <span className="text-destructive">(入れられなかった {doneNg.length}件)</span>}
            </p>
            {done.some((d) => d.replayed) && <p className="text-xs text-muted-foreground">うち {done.filter((d) => d.replayed).length}人は、すでに入っていたので二重には入れていません。</p>}
            {doneNg.length > 0 && (
              <ul className="mt-1 max-h-40 overflow-auto text-xs text-destructive">
                {doneNg.map((n) => (
                  <li key={n.line}>
                    {rows?.find((r) => r.line === n.line)?.loginId}: {n.error}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <ErrorText message={act.error} />

        {batches.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-border pt-3">
            <p className="text-sm font-semibold">これまでの一括チャージ</p>
            <ul className="divide-y divide-border text-sm">
              {batches.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0 truncate">
                    {b.label}
                    <span className="ml-2 text-xs text-muted-foreground">
                      {formatDateTime(b.createdAt)} ・ {b.by}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {b.count}人 ・ 計 {b.units.toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
