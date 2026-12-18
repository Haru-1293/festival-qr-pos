import { ShoppingBag } from "lucide-react";
import { useEffect, useState } from "react";
import type { ShopDto } from "@shared/api";
import type { ProfileChoiceAdmin } from "@shared/profile";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useConfirm } from "@/lib/confirm";
import { useAction } from "@/lib/useAction";

const NONE = "__none__";
const BY_LIST = "__list__";

/** すでに登録してある店員・店舗責任者を、あとからまとめて「お客様としても使う」にする(全体管理者) */
export function BulkCustomerMode({ shops, onDone }: { shops: ShopDto[]; onDone?: () => void }) {
  const confirm = useConfirm();
  const [shop, setShop] = useState(BY_LIST);
  const [ids, setIds] = useState("");
  const [roles, setRoles] = useState<("CLERK" | "SHOP_MANAGER" | "RECEPTION")[]>(["CLERK"]);
  const [attrs, setAttrs] = useState<ProfileChoiceAdmin[]>([]);
  const [attr, setAttr] = useState(NONE);
  const [lock, setLock] = useState(false);
  const [preview, setPreview] = useState<{ remaining: number; sample: string[] } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    api<{ choices: ProfileChoiceAdmin[] }>("/admin/settings/profile").then((r) => setAttrs(r.choices)).catch(() => undefined);
  }, []);

  const idList = ids.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  const scopeOk = shop !== BY_LIST || idList.length > 0;
  const base = (extra: object) => ({
    ...(shop === BY_LIST ? {} : { shopId: shop }),
    roles,
    ...(attr !== NONE ? { profileChoiceId: attr, profileLocked: lock } : {}),
    ...extra,
  });
  const reset = () => {
    setPreview(null);
    setResult(null);
  };

  // ログインIDの一覧は、80件ずつ送る
  const chunks = (): (string[] | undefined)[] => {
    if (shop !== BY_LIST) return [undefined];
    const out: string[][] = [];
    for (let i = 0; i < idList.length; i += 80) out.push(idList.slice(i, i + 80));
    return out;
  };

  const check = () =>
    void act.run(async () => {
      reset();
      let remaining = 0;
      const sample: string[] = [];
      for (const part of chunks()) {
        const r = await api<{ remaining: number; sample: string[] }>("/admin/users/customer-mode/bulk", { body: base({ ...(part ? { loginIds: part } : {}), dryRun: true }) });
        remaining += r.remaining;
        sample.push(...r.sample);
      }
      setPreview({ remaining, sample: sample.slice(0, 8) });
    });

  const apply = async () => {
    if (!preview || preview.remaining === 0) return;
    if (!(await confirm(`${preview.remaining}人を、お客様(ウォレット・マイページ)としても使えるようにします。${attr !== NONE ? "選んだ属性も付けます。" : ""}`))) return;
    void act.run(async () => {
      let changed = 0;
      for (const part of chunks()) {
        for (let guard = 0; guard < 400; guard++) {
          const r = await api<{ changed: number; more: boolean }>("/admin/users/customer-mode/bulk", { body: base(part ? { loginIds: part } : {}) });
          changed += r.changed;
          if (!r.more || r.changed === 0) break;
        }
      }
      setResult(`${changed}人を、お客様としても使えるようにしました`);
      setPreview(null);
      onDone?.();
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShoppingBag className="size-5" /> 既存のスタッフをお客様兼用にする
        </CardTitle>
        <CardDescription>すでに登録してある店員・店舗責任者を、あとからまとめて「お客様のアカウントとしても使う」にします(ウォレットを作ります。属性・固定も同時に付けられます)。1人ずつは、ユーザー一覧の各行のボタンからもできます。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Field label="対象の絞り込み">
          <Select value={shop} onValueChange={(v) => { setShop(v); reset(); }}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={BY_LIST}>ログインIDの一覧で指定する</SelectItem>
              {shops.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.displayName}のスタッフ全員
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {shop === BY_LIST && (
          <Field label="ログインID" hint="改行・カンマ・空白で区切って貼り付けます。すでに兼用の人は対象になりません">
            <Textarea value={ids} onChange={(e) => { setIds(e.target.value); reset(); }} rows={4} className="font-mono text-sm" placeholder={"clerk01\nclerk02"} />
          </Field>
        )}
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {(
            [
              ["CLERK", "店員"],
              ["SHOP_MANAGER", "店舗責任者"],
              ["RECEPTION", "受付"],
            ] as const
          ).map(([r, t]) => (
            <label key={r} className="flex items-center gap-2">
              <Switch
                checked={roles.includes(r)}
                onCheckedChange={(v) => {
                  const next = v ? [...roles, r] : roles.filter((x) => x !== r);
                  if (next.length > 0) setRoles(next);
                  reset();
                }}
              />
              {t}
            </label>
          ))}
        </div>
        {attrs.length > 0 && (
          <Field label="属性(任意)" hint="対象の全員に付けます。「固定」にすると、本人は変えられません">
            <Select value={attr} onValueChange={(v) => { setAttr(v); reset(); }}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>付けない(いまのまま)</SelectItem>
                {attrs.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.label}
                    {a.bulkOnly ? "(一括登録だけ)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {attr !== NONE && (
              <label className="mt-2 flex items-center gap-2 text-sm">
                <Switch checked={lock} onCheckedChange={(v) => { setLock(v); reset(); }} /> 属性を固定する
              </label>
            )}
          </Field>
        )}
        <Button variant="outline" onClick={check} disabled={act.pending || !scopeOk}>
          対象を確認する
        </Button>
        {preview && (
          <div className="flex flex-col gap-2 rounded-xl border border-border p-3 text-sm">
            <p className="font-semibold">対象 {preview.remaining}人{preview.remaining > 0 && <span className="ml-2 text-xs font-normal text-muted-foreground">{preview.sample.join("、")}{preview.remaining > preview.sample.length ? " ほか" : ""}</span>}</p>
            {preview.remaining === 0 ? <p className="text-xs text-muted-foreground">対象がありません(見つからない、またはすでに兼用です)</p> : (
              <Button onClick={() => void apply()} disabled={act.pending}>
                {preview.remaining}人をお客様兼用にする
              </Button>
            )}
          </div>
        )}
        {result && <p className="text-sm font-semibold text-primary">{result}</p>}
        <ErrorText message={act.error} />
      </CardContent>
    </Card>
  );
}
