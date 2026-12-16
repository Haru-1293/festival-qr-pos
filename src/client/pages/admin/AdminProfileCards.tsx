import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { CHOICE_LABEL_MAX, type ProfileChoiceAdmin } from "@shared/profile";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useConfirm } from "@/lib/confirm";
import { useAction } from "@/lib/useAction";

interface ProfileAdmin {
  enabled: boolean;
  required: boolean;
  choices: ProfileChoiceAdmin[];
}

/** お客様の属性(生徒・保護者・中学生・小学生未満など)の設定 */
export function ProfileSettingsCard() {
  const { refresh } = useAuth();
  const confirm = useConfirm();
  const [data, setData] = useState<ProfileAdmin | null>(null);
  const [label, setLabel] = useState("");
  const [askSchool, setAskSchool] = useState(false);
  const [bulkOnly, setBulkOnly] = useState(false);
  const act = useAction();

  const apply = (r: { choices: ProfileChoiceAdmin[] } & Partial<ProfileAdmin>) => setData((d) => ({ enabled: r.enabled ?? d?.enabled ?? true, required: r.required ?? d?.required ?? false, choices: r.choices }));
  useEffect(() => {
    api<ProfileAdmin>("/admin/settings/profile").then(setData).catch(() => undefined);
  }, []);
  if (!data) return null;

  const saveFlags = (enabled: boolean, required: boolean) =>
    void act.run(async () => {
      apply(await api<ProfileAdmin>("/admin/settings/profile", { method: "PUT", body: { enabled, required } }));
      await refresh();
    });
  const call = (path: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body?: unknown) =>
    void act.run(async () => {
      apply(await api<{ choices: ProfileChoiceAdmin[] }>(path, { method, body: body ?? (method === "DELETE" ? undefined : {}) }));
      await refresh();
    });
  const move = (i: number, d: -1 | 1) => {
    const ids = data.choices.map((c) => c.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    call("/admin/profile-choices/order", "PUT", { ids });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>お客様の属性(生徒・保護者など)</CardTitle>
        <CardDescription>
          新規登録とマイページで、お客様に「あてはまるもの」を選んでもらいます。「必須」にすると、すでに登録しているお客様にも、次にマイページを開いたときに入力を求めます(入力するまで閉じられません)。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <label className="flex items-center justify-between gap-3 text-sm font-medium">
          この機能を使う
          <Switch checked={data.enabled} disabled={act.pending} onCheckedChange={(v) => saveFlags(v, data.required)} />
        </label>
        <label className={`flex items-center justify-between gap-3 text-sm font-medium ${data.enabled ? "" : "opacity-50"}`}>
          入力を必須にする
          <Switch checked={data.required} disabled={act.pending || !data.enabled} onCheckedChange={(v) => saveFlags(data.enabled, v)} />
        </label>

        <ul className="flex flex-col gap-2">
          {data.choices.map((c, i) => (
            <li key={c.id} className="flex flex-col gap-2 rounded-xl border border-border p-3">
              <div className="flex items-center gap-2">
                <div className="flex flex-col">
                  <Button variant="ghost" size="icon" className="size-6" disabled={act.pending || i === 0} onClick={() => move(i, -1)} aria-label="上へ">
                    <ArrowUp className="size-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-6" disabled={act.pending || i === data.choices.length - 1} onClick={() => move(i, 1)} aria-label="下へ">
                    <ArrowDown className="size-4" />
                  </Button>
                </div>
                <Input
                  key={`${c.id}:${c.label}`}
                  defaultValue={c.label}
                  maxLength={CHOICE_LABEL_MAX}
                  aria-label="名前"
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== c.label) call(`/admin/profile-choices/${c.id}`, "PATCH", { label: v });
                    else e.target.value = c.label;
                  }}
                />
                <span className="shrink-0 text-xs text-muted-foreground">{c.users}人</span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`${c.label}を削除`}
                  disabled={act.pending}
                  onClick={async () => {
                    if (!(await confirm(`「${c.label}」を削除します。${c.users > 0 ? `選んでいた${c.users}人は「未選択」に戻ります${data.required ? "(必須なので、次にマイページを開いたときに選び直してもらいます)" : ""}。` : ""}`, { destructive: true }))) return;
                    call(`/admin/profile-choices/${c.id}`, "DELETE");
                  }}
                >
                  <Trash2 className="size-4 text-destructive" />
                </Button>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <label className="flex items-center gap-2">
                  <Switch checked={c.askSchool} disabled={act.pending} onCheckedChange={(v) => call(`/admin/profile-choices/${c.id}`, "PATCH", { askSchool: v })} />
                  学校名を聞く
                </label>
                <label className="flex items-center gap-2">
                  <Switch checked={c.bulkOnly} disabled={act.pending} onCheckedChange={(v) => call(`/admin/profile-choices/${c.id}`, "PATCH", { bulkOnly: v })} />
                  一括登録だけ(自分では選べない)
                </label>
              </div>
            </li>
          ))}
          {data.choices.length === 0 && <li className="text-sm text-muted-foreground">選択肢がありません。下から追加してください</li>}
        </ul>

        <form
          className="flex flex-col gap-2 rounded-xl bg-muted/50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!label.trim()) return;
            call("/admin/profile-choices", "POST", { label: label.trim(), askSchool, bulkOnly });
            setLabel("");
            setAskSchool(false);
            setBulkOnly(false);
          }}
        >
          <Field label="選択肢を追加">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={CHOICE_LABEL_MAX} placeholder="例: 卒業生" />
          </Field>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <label className="flex items-center gap-2">
              <Switch checked={askSchool} onCheckedChange={setAskSchool} /> 学校名を聞く
            </label>
            <label className="flex items-center gap-2">
              <Switch checked={bulkOnly} onCheckedChange={setBulkOnly} /> 一括登録だけ
            </label>
            <Button type="submit" size="sm" disabled={act.pending || !label.trim()} className="ml-auto">
              <Plus /> 追加
            </Button>
          </div>
        </form>
        <p className="text-xs text-muted-foreground">「一括登録だけ」の選択肢(例: 生徒)は、お客様の一括登録で選んだときだけ付きます。新規登録・マイページの一覧には出ません。</p>
        <ErrorText message={act.error} />
      </CardContent>
    </Card>
  );
}

/** Cloudflare Turnstile(ログイン・登録のbot排除) */
export function TurnstileCard() {
  const { refresh } = useAuth();
  const [enabled, setEnabled] = useState(false);
  const [siteKey, setSiteKey] = useState("");
  const [loginMode, setLoginMode] = useState<"always" | "onFailure">("onFailure");
  const [secret, setSecret] = useState("");
  const [hasSecret, setHasSecret] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    api<{ enabled: boolean; siteKey: string | null; loginMode: "always" | "onFailure"; hasSecret: boolean }>("/admin/settings/turnstile")
      .then((r) => {
        setLoginMode(r.loginMode);
        setEnabled(r.enabled);
        setSiteKey(r.siteKey ?? "");
        setHasSecret(r.hasSecret);
      })
      .catch(() => undefined);
  }, []);
  return (
    <Card>
      <CardHeader>
        <CardTitle>bot対策(Cloudflare Turnstile)</CardTitle>
        <CardDescription>
          オンにすると、ログイン(QRログインを含む)と新規登録で、人間かどうかの確認を行います。Cloudflareのダッシュボードの「Turnstile」でウィジェットを作り、サイトキーとシークレットキーを入れてください(ドメインにはこのサイトのドメインを登録)。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void act.run(async () => {
              const r = await api<{ enabled: boolean; siteKey: string | null; loginMode: "always" | "onFailure"; hasSecret: boolean }>("/admin/settings/turnstile", {
                method: "PUT",
                body: { enabled, loginMode, siteKey: siteKey.trim() || null, ...(secret.trim() ? { secretKey: secret.trim() } : {}) },
              });
              setEnabled(r.enabled);
              setSiteKey(r.siteKey ?? "");
              setHasSecret(r.hasSecret);
              setSecret("");
              await refresh();
              setNote("保存しました");
            });
          }}
        >
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            確認を行う
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="mb-1 font-medium">パスワードでのログイン</legend>
            {(
              [
                ["onFailure", "失敗が続いたときだけ確認する(おすすめ)", "ふだんは待たずに入れます。同じ端末(IP)・同じIDで15分に3回失敗すると、以降は確認が出ます"],
                ["always", "毎回確認する", "確認が終わるまで少し待つことがあります(押した後は自動で進みます)"],
              ] as const
            ).map(([v, t, d]) => (
              <label key={v} className="flex items-start gap-2">
                <input type="radio" name="loginMode" className="mt-1" checked={loginMode === v} onChange={() => setLoginMode(v)} />
                <span>
                  {t}
                  <span className="block text-xs text-muted-foreground">{d}</span>
                </span>
              </label>
            ))}
            <p className="text-xs text-muted-foreground">QRログインと新規登録は、どちらの設定でも毎回確認します。</p>
          </fieldset>
          <Field label="サイトキー" hint="公開してよいキーです(0x4… などで始まります)">
            <Input value={siteKey} onChange={(e) => setSiteKey(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          </Field>
          <Field label={`シークレットキー${hasSecret ? "(設定済み)" : ""}`} hint="画面には表示されません。空欄のまま保存すると、いまの値を変えません">
            <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={hasSecret ? "変更するときだけ入力" : "未設定"} autoComplete="off" spellCheck={false} />
          </Field>
          <p className="text-xs text-muted-foreground">
            設定を間違えて誰もログインできなくなったときは、Workerの環境変数 TURNSTILE_DISABLE に 1 を入れて再デプロイすると、設定にかかわらず確認を止められます。Cloudflareに接続できない間は、安全のためログインを受け付けません。
          </p>
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={act.pending}>
              保存
            </Button>
            {note && <span className="text-sm text-muted-foreground">{note}</span>}
          </div>
          <ErrorText message={act.error} />
        </form>
      </CardContent>
    </Card>
  );
}
