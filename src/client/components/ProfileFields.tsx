import { Lock, UserRound } from "lucide-react";
import { useState } from "react";
import { SCHOOL_NAME_MAX, type MyProfile, type ProfileChoicePublic, type ProfileSettings } from "@shared/profile";
import type { MeResponse } from "@shared/api";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { useAction } from "@/lib/useAction";

/** 選んでいる属性と学校名の入力状態。登録画面・マイページ・ポップアップで共通 */
export function useProfileForm(settings: ProfileSettings, mine: MyProfile | null) {
  const [choiceId, setChoiceId] = useState<string | null>(mine?.choiceId ?? null);
  const [schoolName, setSchoolName] = useState(mine?.schoolName ?? "");
  // 「一括登録だけ」の選択肢を持っているお客様は、その選択肢も(選び直せないが)一覧に出す
  const choices: (ProfileChoicePublic & { locked?: boolean })[] = [...settings.choices];
  if (mine?.bulkOnly && mine.choiceId && !choices.some((c) => c.id === mine.choiceId)) choices.unshift({ id: mine.choiceId, label: mine.label ?? "", askSchool: mine.askSchool, locked: true });
  const current = choices.find((c) => c.id === choiceId) ?? null;
  return {
    settings,
    choices,
    choiceId,
    schoolName,
    current,
    setChoiceId: (id: string | null) => setChoiceId(id),
    setSchoolName,
    body: () => (settings.enabled ? { profileChoiceId: choiceId, schoolName: current?.askSchool ? schoolName.trim() : null } : {}),
    /** 入力が足りないときの案内(なければ null) */
    problem: (): string | null => {
      if (!settings.enabled || settings.choices.length === 0) return null;
      if (!choiceId) return settings.required ? "あてはまるものを選んでください" : null;
      if (current?.askSchool && !schoolName.trim()) return "学校名を入力してください";
      return null;
    },
  };
}

export function ProfileFields({ form, title = "あなたは?" }: { form: ReturnType<typeof useProfileForm>; title?: string }) {
  const { settings, choices, current } = form;
  if (!settings.enabled || choices.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">
        {title}
        {settings.required ? <span className="ml-1 text-xs text-destructive">必須</span> : <span className="ml-1 text-xs text-muted-foreground">任意</span>}
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {choices.map((c) => (
          <button
            key={c.id}
            type="button"
            disabled={c.locked && form.choiceId !== c.id}
            aria-pressed={form.choiceId === c.id}
            onClick={() => form.setChoiceId(!settings.required && form.choiceId === c.id && !c.locked ? null : c.id)}
            className={cn("rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors", form.choiceId === c.id ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent")}
          >
            {c.label}
          </button>
        ))}
      </div>
      {current?.askSchool && (
        <Field label="学校名" hint="例: ○○中学校">
          <Input value={form.schoolName} onChange={(e) => form.setSchoolName(e.target.value)} maxLength={SCHOOL_NAME_MAX} required />
        </Field>
      )}
    </fieldset>
  );
}

function useSaveProfile(form: ReturnType<typeof useProfileForm>, onDone?: () => void) {
  const { setMe } = useAuth();
  const act = useAction();
  const save = () => {
    void act.run(async () => {
      setMe(await api<MeResponse>("/auth/profile", { method: "PUT", body: { choiceId: form.choiceId, schoolName: form.current?.askSchool ? form.schoolName.trim() : null } }));
      onDone?.();
    });
  };
  return { act, save };
}

/** マイページ: 自分の属性の確認・変更 */
export function ProfileCard() {
  const { me, settings } = useAuth();
  const mine = me?.profile ?? null;
  const form = useProfileForm(settings.profile, mine);
  const [saved, setSaved] = useState(false);
  const { act, save } = useSaveProfile(form, () => setSaved(true));
  if (!settings.profile.enabled || (settings.profile.choices.length === 0 && !mine?.choiceId)) return null;
  if (mine?.locked && mine.label) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserRound className="size-5" /> あなたについて
          </CardTitle>
          <CardDescription>運営が設定しているため、ここからは変更できません</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-1 text-sm">
          <p className="flex items-center gap-2 font-semibold">
            <Lock className="size-4 text-muted-foreground" /> {mine.label}
          </p>
          {mine.schoolName && <p className="text-muted-foreground">{mine.schoolName}</p>}
          <p className="mt-1 text-xs text-muted-foreground">変更したいときは、運営(実行委員会)にお問い合わせください。</p>
        </CardContent>
      </Card>
    );
  }
  const problem = form.problem();
  const dirty = form.choiceId !== (mine?.choiceId ?? null) || (form.current?.askSchool && form.schoolName.trim() !== (mine?.schoolName ?? ""));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserRound className="size-5" /> あなたについて
        </CardTitle>
        <CardDescription>運営がイベントの参考にします。いつでも変えられます</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ProfileFields form={form} title="あてはまるもの" />
        <ErrorText message={act.error ?? problem} />
        {saved && !dirty && <p className="text-sm font-semibold text-primary">保存しました</p>}
        <Button
          disabled={act.pending || !dirty || !!problem}
          onClick={() => {
            setSaved(false);
            save();
          }}
        >
          保存する
        </Button>
      </CardContent>
    </Card>
  );
}

/** 「必須」なのに未入力のお客様に、マイページを開いたとき入力を求めるポップアップ(入力するまで閉じられない) */
export function ProfilePrompt() {
  const { me, settings } = useAuth();
  const mine = me?.profile ?? null;
  const open = !!mine?.needsInput && settings.profile.choices.length > 0;
  const form = useProfileForm(settings.profile, mine);
  const { act, save } = useSaveProfile(form);
  const problem = form.problem() ?? (form.choiceId ? null : "あてはまるものを選んでください");
  return (
    <Dialog open={open}>
      <DialogContent hideClose onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogTitle>あなたについて教えてください</DialogTitle>
        <DialogDescription>イベントの参考のため、あてはまるものを選んでください。あとからマイページで変更できます</DialogDescription>
        <ProfileFields form={form} title="あてはまるもの" />
        <ErrorText message={act.error} />
        <Button disabled={act.pending || !!problem} onClick={save}>
          {act.pending ? "保存中…" : "保存する"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
