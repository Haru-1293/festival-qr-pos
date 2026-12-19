import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { ExpiryPolicy, OperationSettings } from "@shared/api";
import type { CurrencySettings } from "@shared/currency";
import { formatMoney } from "@shared/currency";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { ColorPicker, ColorPickerPanel } from "@/components/reui/color-picker";
import { DEFAULT_THEME, TEXT_COLORS, applyTheme, contrast, type Theme } from "@/lib/theme";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction } from "@/lib/useAction";
import { useConfirm } from "@/lib/confirm";
import { RolesEditor } from "@/components/RolesDialog";
import type { UserDto } from "@shared/api";
import { ProfileSettingsCard, TurnstileCard } from "./AdminProfileCards";
import { GlobalExpiryCards } from "./GlobalExpiryCards";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** 索引が画面に見えていないとき、右下に「索引へ戻る」ボタンを出す */
function BackToIndex() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = document.getElementById("settings-index");
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setShow(!e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  if (!show) return null;
  return (
    <Button
      type="button"
      size="sm"
      className="fixed bottom-20 right-4 z-40 rounded-full shadow-lg md:bottom-6"
      onClick={() => document.getElementById("settings-index")?.scrollIntoView({ behavior: "smooth", block: "start" })}
    >
      ↑ 索引へ戻る
    </Button>
  );
}

/** 設定の索引。グループごとに項目へジャンプでき、どこにあるか探しやすくする */
function SettingsIndex({ groups }: { groups: { id: string; title: string; hint: string; items: { id: string; label: string }[] }[] }) {
  const go = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <Card id="settings-index" className="scroll-mt-20">
      <CardHeader>
        <CardTitle>設定の索引</CardTitle>
        <CardDescription>見たい項目を押すと、その設定へ移動します。</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {groups.map((g) => (
          <nav key={g.id} aria-label={g.title} className="min-w-0">
            <a href={`#${g.id}`} onClick={go(g.id)} className="block text-sm font-bold hover:underline">
              {g.title}
            </a>
            <p className="text-xs text-muted-foreground">{g.hint}</p>
            <ul className="mt-1.5 flex flex-col gap-0.5">
              {g.items.map((i) => (
                <li key={i.id}>
                  <a href={`#${i.id}`} onClick={go(i.id)} className="block rounded-md px-2 py-1 text-sm text-primary hover:bg-accent">
                    {i.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
        <nav className="min-w-0 sm:col-span-2">
          <a href="#g-danger" onClick={go("g-danger")} className="text-sm font-bold text-destructive hover:underline">
            危険な操作(全データの削除など)
          </a>
        </nav>
      </CardContent>
    </Card>
  );
}

/** 全体管理者が、自分自身の役割(追加の役割・お客様兼用・店舗)を変える。ほかの人の役割は、ユーザー画面から上位の人が設定する */
function MyRolesCard() {
  const { me, refresh } = useAuth();
  if (!me || me.user.role !== "ADMIN") return null;
  const roleShops: UserDto["roleShops"] = {};
  for (const r of ["SHOP_MANAGER", "CLERK"] as const) {
    const list = me.user.shops.filter((s) => s.roles.includes(r)).map((s) => ({ id: s.id, name: s.name }));
    if (list.length) roleShops[r] = list;
  }
  const u: UserDto = {
    id: me.user.id,
    role: "ADMIN",
    loginId: me.user.loginId,
    nickname: me.user.nickname,
    shopId: null,
    shopName: null,
    status: "ACTIVE",
    createdAt: 0,
    loginQrIssuedAt: null,
    customerMode: me.user.customerMode === true,
    extraRoles: me.user.roles.filter((r) => r !== "ADMIN"),
    roleShops,
    profileLabel: null,
    profileChoiceId: null,
    schoolName: null,
    profileLocked: false,
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>自分の役割</CardTitle>
        <CardDescription>
          自分のアカウントに、店舗責任者・店員・受付・お客様の役割を足せます(店舗は複数選べます)。足すと、画面右上の「役割を切り替え」から、その役割の画面へ移れます。全体管理者の役割は、ほかの全体管理者には変更できません。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <RolesEditor u={u} self onChanged={refresh} />
      </CardContent>
    </Card>
  );
}

/** 緊急停止: お金が動く入口(レジの読み取り・確定、受付のチャージ・払戻し、顧客のQR発行)を止める */
function EmergencyCard() {
  const confirm = useConfirm();
  const { settings, refresh } = useAuth();
  const [message, setMessage] = useState(settings.emergency.message);
  const action = useAction();
  const on = settings.emergency.on;
  const set = async (next: boolean) => {
    if (next && !(await confirm("緊急停止すると、すべてのレジの決済と受付のチャージ・払戻しが止まります。よろしいですか?", { destructive: true }))) return;
    void action.run(async () => {
      await api("/admin/settings/emergency", {
        method: "PUT",
        body: { on: next, message },
      });
      await refresh();
    });
  };
  return (
    <Card className={on ? "border-destructive" : undefined}>
      <CardHeader>
        <CardTitle>緊急停止</CardTitle>
        <CardDescription>
          障害や不正の疑いがあるときに、お金が動く操作だけを止めます。返金・訂正・途中回収・現金の締めと、この管理画面は使えます。いまは
          {on ? "停止中です" : "通常どおり動いています"}。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Field label="お知らせ(画面とエラーに表示します。任意)">
          <Input value={message} onChange={(e) => setMessage(e.target.value)} maxLength={100} placeholder="システム点検のため" />
        </Field>
        <ErrorText message={action.error} />
        {on ? (
          <div className="flex gap-2">
            <Button className="flex-1" disabled={action.pending} onClick={() => set(false)}>
              停止を解除する
            </Button>
            <Button variant="outline" disabled={action.pending} onClick={() => set(true)}>
              お知らせを更新
            </Button>
          </div>
        ) : (
          <Button variant="destructive" disabled={action.pending} onClick={() => set(true)}>
            緊急停止する
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/** アクセス解析(GA4 / Google タグ マネージャー)のID。空欄で無効 */
function AnalyticsCard() {
  const { refresh } = useAuth();
  const [ga4, setGa4] = useState("");
  const [gtm, setGtm] = useState("");
  const [currency, setCurrency] = useState("JPY");
  const [secret, setSecret] = useState("");
  const [hasSecret, setHasSecret] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const act = useAction();
  const test = useAction();
  useEffect(() => {
    api<{ ga4Id: string | null; gtmId: string | null; currency: string; hasApiSecret: boolean }>("/admin/settings/analytics")
      .then((r) => {
        setGa4(r.ga4Id ?? "");
        setGtm(r.gtmId ?? "");
        setCurrency(r.currency);
        setHasSecret(r.hasApiSecret);
      })
      .catch(() => undefined);
  }, []);
  return (
    <Card>
      <CardHeader>
        <CardTitle>アクセス解析(GA4・タグ マネージャー)</CardTitle>
        <CardDescription>
          IDを入れると、お客様向けの画面(トップ・店舗とメニュー・ログイン・マイページ・呼び出し状況)の閲覧と、メニューの表示・カート・チェックアウト・セールなどの操作を計測します。運営・店舗・店員・受付の画面と、パスワード再設定の画面は計測しません。送るのは画面のパスと、商品名・価格・数量などだけで、URLの「?」以降や、氏名・残高は送りません。空欄にすると使いません。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void act.run(async () => {
              const r = await api<{ ga4Id: string | null; gtmId: string | null; currency: string; hasApiSecret: boolean }>("/admin/settings/analytics", {
                method: "PUT",
                body: { ga4Id: ga4.trim(), gtmId: gtm.trim(), currency: currency.trim(), ...(secret.trim() !== "" ? { apiSecret: secret.trim() } : {}) },
              });
              setGa4(r.ga4Id ?? "");
              setGtm(r.gtmId ?? "");
              setCurrency(r.currency);
              setHasSecret(r.hasApiSecret);
              setSecret("");
              await refresh();
              setNote("保存しました。開いている画面は、読み込み直すと反映されます");
            });
          }}
        >
          <Field label="GA4の測定ID" hint="G- で始まります(例: G-ABC123DEF4)。Google アナリティクスの「データストリーム」にあります">
            <Input value={ga4} onChange={(e) => setGa4(e.target.value)} placeholder="G-XXXXXXXXXX" autoCapitalize="characters" autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="Google タグ マネージャーのコンテナID" hint="GTM- で始まります(例: GTM-ABC1234)。GA4のタグをGTMの中で管理するときはこちらだけにして、GA4の測定IDは空欄にしてください(二重に計測されます)">
            <Input value={gtm} onChange={(e) => setGtm(e.target.value)} placeholder="GTM-XXXXXXX" autoCapitalize="characters" autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="通貨コード" hint="GA4の売上の集計に使う、国際的な通貨コード(例: JPY)。ポイントなどの表示名とは別です">
            <Input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} className="w-24" autoComplete="off" spellCheck={false} />
          </Field>
          <Field
            label={`Measurement Protocol の APIシークレット${hasSecret ? "(設定済み)" : ""}`}
            hint="店のレジで確定した購入・返金(購入・払い戻し・収益・購入者など)を、サーバーからGA4へ送るために必要です。GA4の「データストリーム」→「Measurement Protocol API シークレット」で作成します。空欄のまま保存すると、いまの値を変えません"
          >
            <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={hasSecret ? "変更するときだけ入力" : "未設定(購入・返金はGA4に送られません)"} autoComplete="off" spellCheck={false} />
          </Field>
          <p className="text-xs text-muted-foreground">
            GTMの中に、Google以外のサービスのタグ(広告・チャットなど)を入れる場合は、セキュリティ設定(CSP)でその送信先を許可する必要があります。外部へ利用状況を送るので、プライバシーポリシーにも書いてください(「利用規約・プライバシー」の画面で編集できます)。ログイン中のお客様については、GA4のクライアントIDを控え、店頭での購入と同じ利用者として数えます(退会すると消します)。
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={act.pending}>
              保存
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={test.pending || !hasSecret || !ga4}
              onClick={() =>
                void test.run(async () => {
                  const r = await api<{ ok: boolean; messages: { description?: string }[] }>("/admin/settings/analytics/test", { body: {} });
                  setTestResult(r.ok ? "GA4への送信の形式に問題はありません(テストの購入を検証用の宛先に送りました。集計には入りません)" : `指摘があります: ${r.messages.map((m) => m.description ?? JSON.stringify(m)).join(" / ") || "送信できませんでした"}`);
                })
              }
            >
              送信を確かめる
            </Button>
            {note && <span className="text-sm text-muted-foreground">{note}</span>}
          </div>
          {testResult && <p className="text-sm">{testResult}</p>}
          <ErrorText message={act.error ?? test.error} />
        </form>
      </CardContent>
    </Card>
  );
}

/** 画像のキャッシュ時間(秒)の入力カード。0で覚えさせない */
type CacheUnit = "60" | "3600" | "86400";
const CACHE_UNITS: { v: CacheUnit; label: string }[] = [
  { v: "60", label: "分" },
  { v: "3600", label: "時間" },
  { v: "86400", label: "日" },
];
/** 秒を、割り切れる大きい単位で表す(3日以上は日、1時間以上は時間、それ以外は分。48時間は「48時間」のまま)。0 は「分」 */
function splitCache(seconds: number): { value: string; unit: CacheUnit } {
  const unit: CacheUnit = seconds >= 3 * 86400 && seconds % 86400 === 0 ? "86400" : seconds > 0 && seconds % 3600 === 0 ? "3600" : "60";
  return { value: String(Math.round(seconds / Number(unit))), unit };
}
const cacheLabel = (seconds: number): string => {
  if (seconds === 0) return "覚えさせない";
  const { value, unit } = splitCache(seconds);
  return `${value}${CACHE_UNITS.find((u) => u.v === unit)!.label}`;
};

/** 画像のキャッシュ時間の入力カード。単位は分・時間・日から選ぶ。0で覚えさせない */
function CacheSecondsCard({ path, title, description, fallbackSeconds }: { path: string; title: string; description: string; fallbackSeconds: number }) {
  const init = splitCache(fallbackSeconds);
  const [value, setValue] = useState(init.value);
  const [unit, setUnit] = useState<CacheUnit>(init.unit);
  const [note, setNote] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    api<{ seconds: number }>(path)
      .then((r) => {
        const x = splitCache(r.seconds);
        setUnit(x.unit);
        setValue(x.value);
      })
      .catch(() => undefined);
  }, [path]);
  const seconds = Number(value || "0") * Number(unit);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act.run(async () => {
              await api(path, { method: "PUT", body: { seconds } });
              setNote(`保存しました: ${cacheLabel(seconds)}(反映まで最大30秒ほどかかります)`);
            });
          }}
        >
          <Input className="w-28" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))} aria-label="キャッシュ時間" />
          <Select value={unit} onValueChange={(v) => setUnit(v as CacheUnit)}>
            <SelectTrigger className="h-10 w-24" aria-label="単位">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CACHE_UNITS.map((u) => (
                <SelectItem key={u.v} value={u.v}>
                  {u.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" disabled={act.pending}>
            保存
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              const x = splitCache(fallbackSeconds);
              setUnit(x.unit);
              setValue(x.value);
            }}
          >
            既定({cacheLabel(fallbackSeconds)})に戻す
          </Button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">
          現在の入力: {cacheLabel(seconds)}(上限は1年=365日)
        </p>
        <ErrorText message={act.error} />
        {note && <p className="mt-2 text-sm font-medium text-secondary-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}

/** メニュー画像などのキャッシュ時間。既定1時間、0で覚えさせない */
function ImageCacheCard() {
  return (
    <CacheSecondsCard
      path="/admin/settings/image-cache"
      title="画像のキャッシュ時間"
      description="メニュー画像などを、お客様の端末とCloudflareに覚えさせておく時間です。長いほど読み込みが速く、通信も少なくなります。0にすると覚えさせません(毎回確認し、変わっていなければ送り直しません)。画像を差し替えるとファイル名が変わるので、長くしても古い画像は表示されません。既定は1時間です。"
      fallbackSeconds={3600}
    />
  );
}

/** アレルゲン画像のキャッシュ時間。既定48時間 */
function AllergenImageCacheCard() {
  return (
    <CacheSecondsCard
      path="/admin/settings/allergen-image-cache"
      title="アレルゲン画像のキャッシュ時間"
      description="アレルゲンのロゴ画像を、お客様の端末とCloudflareに覚えさせておく時間です。既定は48時間です。画像のファイル名は変わらないため、画像を差し替えたあとは、この時間のあいだ古い画像が見えることがあります(急ぐときは短くするか、0にしてください)。0にすると毎回確認します(変わっていなければ送り直しません)。"
      fallbackSeconds={172800}
    />
  );
}

/** 顧客ログインの試行回数の制限(cookie ごと)。回数を0にすると制限しない */
function LoginLimitCard() {
  const [max, setMax] = useState("10");
  const [minutes, setMinutes] = useState("10");
  const [note, setNote] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    api<{ maxAttempts: number; windowSeconds: number }>("/admin/settings/login-limit")
      .then((r) => {
        setMax(String(r.maxAttempts));
        setMinutes(String(Math.max(1, Math.round(r.windowSeconds / 60))));
      })
      .catch(() => undefined);
  }, []);
  const off = Number(max || "0") === 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>顧客ログインの回数制限</CardTitle>
        <CardDescription>
          お客様のログインに失敗できる回数を、ブラウザ(cookie)ごとに制限します。上限に達すると、設定した時間のあいだログインできません。cookie を消すと数え直しになります。回数を0にすると制限しません。店員・受付・店舗責任者・運営のログインには適用されません。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act.run(async () => {
              await api("/admin/settings/login-limit", { method: "PUT", body: { maxAttempts: Number(max || "0"), windowSeconds: Math.max(1, Number(minutes || "1")) * 60 } });
              setNote("保存しました");
            });
          }}
        >
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            失敗できる回数
            <Input className="w-24" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ""))} aria-label="失敗できる回数(0で制限なし)" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            ログインできない時間(分)
            <Input className="w-24" inputMode="numeric" value={minutes} disabled={off} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ""))} aria-label="制限の時間(分)" />
          </label>
          <Button type="submit" disabled={act.pending}>
            保存
          </Button>
          <Button type="button" variant="ghost" onClick={() => { setMax("10"); setMinutes("10"); }}>
            既定(10分に10回)に戻す
          </Button>
        </form>
        {off && <p className="mt-2 text-sm text-muted-foreground">制限なし(何回でもログインを試せます)</p>}
        <ErrorText message={act.error} />
        {note && <p className="mt-2 text-sm font-medium text-secondary-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}

/** パスワード再設定URLの有効時間(分)。既定60分 */
function ResetTtlCard() {
  const [minutes, setMinutes] = useState("60");
  const [note, setNote] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    api<{ minutes: number }>("/admin/settings/reset-ttl")
      .then((r) => setMinutes(String(r.minutes)))
      .catch(() => undefined);
  }, []);
  return (
    <Card>
      <CardHeader>
        <CardTitle>パスワード再設定URLの有効時間</CardTitle>
        <CardDescription>再設定メールのURLが使える時間です(既定1時間)。過ぎると「有効期限が切れています」と表示されます。すでに送ったメールのURLの期限は変わりません。</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act.run(async () => {
              await api("/admin/settings/reset-ttl", { method: "PUT", body: { minutes: Number(minutes || "0") } });
              setNote("保存しました");
            });
          }}
        >
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            有効時間(分)
            <Input className="w-28" inputMode="numeric" value={minutes} onChange={(e) => { setMinutes(e.target.value.replace(/\D/g, "")); setNote(null); }} aria-label="再設定URLの有効時間(分)" />
          </label>
          <Button type="submit" disabled={act.pending || !minutes || Number(minutes) < 1}>
            保存
          </Button>
          <Button type="button" variant="ghost" onClick={() => { setMinutes("60"); setNote(null); }}>
            既定(1時間)に戻す
          </Button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">1〜10080分(最長7日)</p>
        <ErrorText message={act.error} />
        {note && <p className="mt-2 text-sm font-medium text-secondary-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}

/** 店舗画像の表示サイズ(小・中・大)。お客様の店舗一覧とメニューの見出しに効く */
/** お客様のカート入りQR(マイページでカートを作り、QRを店員に読み取ってもらう)のオン・オフ */
function CartOrderCard() {
  const [on, setOn] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const act = useAction();
  const { refresh } = useAuth();
  useEffect(() => {
    api<{ enabled: boolean }>("/admin/settings/cart-order")
      .then((r) => setOn(r.enabled))
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);
  return (
    <Card>
      <CardHeader>
        <CardTitle>カート入りQR</CardTitle>
        <CardDescription>
          お客様がマイページのメニューでカートを作り、そのQRをレジで店員に見せると、カートの中身がレジに入ります。クーポンは店員が入力し、お支払いは通常どおりレジで行います(お客様が事前に注文・決済することはできません)。既定はオフです。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex items-center gap-3 text-sm font-semibold">
          <Switch
            checked={on}
            disabled={!loaded || act.pending}
            onCheckedChange={(v) =>
              void act.run(async () => {
                await api("/admin/settings/cart-order", { method: "PUT", body: { enabled: v } });
                setOn(v);
                await refresh();
              })
            }
          />
          {on ? "オン(お客様がカートQRを作れます)" : "オフ"}
        </label>
        <ErrorText message={act.error} />
      </CardContent>
    </Card>
  );
}

function ShopImageSizeCard() {
  const [size, setSize] = useState<"SMALL" | "MEDIUM" | "LARGE">("MEDIUM");
  const [note, setNote] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    api<{ size: "SMALL" | "MEDIUM" | "LARGE" }>("/admin/settings/shop-image-size")
      .then((r) => setSize(r.size))
      .catch(() => undefined);
  }, []);
  const opts: { v: "SMALL" | "MEDIUM" | "LARGE"; label: string; px: number }[] = [
    { v: "SMALL", label: "小", px: 32 },
    { v: "MEDIUM", label: "中", px: 48 },
    { v: "LARGE", label: "大", px: 72 },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>店舗画像の表示サイズ</CardTitle>
        <CardDescription>お客様の店舗一覧とメニューに出る店舗画像の大きさです(全店舗で共通)。既定は「中」。</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="店舗画像の表示サイズ">
          {opts.map((o) => (
            <button
              key={o.v}
              type="button"
              role="radio"
              aria-checked={size === o.v}
              disabled={act.pending}
              onClick={() =>
                void act.run(async () => {
                  await api("/admin/settings/shop-image-size", { method: "PUT", body: { size: o.v } });
                  setSize(o.v);
                  setNote("保存しました");
                })
              }
              className={`flex min-w-20 flex-col items-center gap-2 rounded-2xl border-2 px-4 py-3 text-sm font-bold transition-colors ${size === o.v ? "border-primary bg-secondary" : "border-border bg-card hover:bg-accent"}`}
            >
              <span className="rounded-lg bg-muted" style={{ width: o.px, height: o.px }} aria-hidden />
              {o.label}
            </button>
          ))}
        </div>
        <ErrorText message={act.error} />
        {note && <p className="mt-2 text-sm font-medium text-secondary-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}

const THEME_PRESETS: { color: string; name: string }[] = [
  { color: "#06c755", name: "ライムグリーン(標準)" },
  { color: "#067f38", name: "濃い緑" },
  { color: "#2563eb", name: "青" },
  { color: "#1e3a8a", name: "紺" },
  { color: "#0891b2", name: "水色" },
  { color: "#7c3aed", name: "紫" },
  { color: "#db2777", name: "ピンク" },
  { color: "#dc2626", name: "赤" },
  { color: "#ea580c", name: "オレンジ" },
  { color: "#ca8a04", name: "黄土色" },
  { color: "#374151", name: "グレー" },
];

/** 画面の色(ボタン・ヘッダーなどの主色)。候補から選ぶか、カラーピッカーで自由に決める */
function ThemeCard() {
  const { settings, refresh } = useAuth();
  const [theme, setTheme] = useState<Theme>(settings.theme ?? DEFAULT_THEME);
  const [saved, setSaved] = useState<Theme>(settings.theme ?? DEFAULT_THEME);
  const [note, setNote] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    api<Theme>("/admin/settings/theme")
      .then((t) => {
        setTheme(t);
        setSaved(t);
      })
      .catch(() => undefined);
  }, []);
  // 選んでいる間は、この画面全体にその色を当てて見せる(保存するまで他の人には変わらない)
  useEffect(() => {
    applyTheme(theme);
    return () => applyTheme(saved);
  }, [theme, saved]);
  const fg = TEXT_COLORS[theme.text];
  const onPrimary = contrast(theme.color, fg);
  const asText = contrast(theme.color, "#ffffff");
  const changed = theme.color !== saved.color || theme.text !== saved.text;
  return (
    <Card>
      <CardHeader>
        <CardTitle>画面の色</CardTitle>
        <CardDescription>ボタン・ヘッダー・選択中の表示などに使う色です。候補から選ぶか、カラーピッカーで自由に決められます。保存すると全員の画面に反映されます。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ColorPicker value={theme.color} onValueChange={(v) => v && /^#[0-9a-fA-F]{6}$/.test(v) && (setTheme({ ...theme, color: v.toLowerCase() }), setNote(null))} swatches={THEME_PRESETS.map((p) => p.color)} aria-label="画面の色">
          <ColorPickerPanel />
        </ColorPicker>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">色の上の文字(ボタンの文字など)</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="色の上の文字の色">
            {(["WHITE", "BLACK"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={theme.text === t}
                onClick={() => {
                  setTheme({ ...theme, text: t });
                  setNote(null);
                }}
                className={`flex min-w-32 items-center gap-2 rounded-xl border-2 px-3 py-2 text-sm font-bold ${theme.text === t ? "border-primary bg-secondary" : "border-input bg-card hover:bg-accent"}`}
              >
                <span className="rounded-md px-2 py-1" style={{ background: theme.color, color: TEXT_COLORS[t] }}>
                  文字
                </span>
                {t === "WHITE" ? "白" : "黒"}
              </button>
            ))}
          </div>
          <p className={`text-xs ${onPrimary >= 4.5 ? "text-muted-foreground" : onPrimary >= 3 ? "font-semibold text-amber-900" : "font-semibold text-destructive"}`} role="status">
            この色と文字の明るさの差は {onPrimary.toFixed(1)}:1 です(読みやすさの目安は 4.5 以上)。
            {onPrimary < 4.5 && (contrast(theme.color, TEXT_COLORS[theme.text === "WHITE" ? "BLACK" : "WHITE"]) > onPrimary ? `${theme.text === "WHITE" ? "黒" : "白"}い文字のほうが読みやすい色です(${contrast(theme.color, TEXT_COLORS[theme.text === "WHITE" ? "BLACK" : "WHITE"]).toFixed(1)}:1)。` : "")}
            {asText < 3 && " 白い背景の上で、この色の文字やアイコンは薄く見えます。"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={act.pending || !changed}
            onClick={() =>
              void act.run(async () => {
                const t = await api<Theme>("/admin/settings/theme", { method: "PUT", body: theme });
                setSaved(t);
                await refresh();
                setNote("保存しました");
              })
            }
          >
            保存
          </Button>
          <Button variant="ghost" onClick={() => { setTheme(DEFAULT_THEME); setNote(null); }} disabled={theme.color === DEFAULT_THEME.color && theme.text === DEFAULT_THEME.text}>
            標準の色に戻す
          </Button>
          {changed && <span className="text-xs text-muted-foreground">まだ保存していません(この画面だけ試しに表示しています)</span>}
        </div>
        <ErrorText message={act.error} />
        {note && <p className="text-sm font-medium text-secondary-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}

export function AdminSettings() {
  const { refresh, settings } = useAuth();
  const [c, setC] = useState<CurrencySettings>(settings.currency);
  const [festivalName, setFestivalName] = useState(settings.festivalName);
  const [saved, setSaved] = useState<string | null>(null);
  const currency = useAction();
  const festival = useAction();
  const [ops, setOps] = useState<OperationSettings>({
    closingMode: "DAY",
    qrTtlSeconds: 300,
    paymentSessionSeconds: 300,
  });
  const opsAction = useAction();
  const [expiry, setExpiry] = useState<ExpiryPolicy>({ mode: "DAYS", days: 180, date: null });
  const expiryAction = useAction();

  useEffect(() => {
    api<{ currency: CurrencySettings }>("/admin/settings/currency")
      .then((r) => setC(r.currency))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    api<{ operations: OperationSettings }>("/admin/settings/operations")
      .then((r) => setOps(r.operations))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    api<{ expiry: ExpiryPolicy }>("/admin/settings/expiry")
      .then((r) => setExpiry(r.expiry))
      .catch(() => undefined);
  }, []);

  const saveExpiry = (e: FormEvent) => {
    e.preventDefault();
    void expiryAction.run(async () => {
      await api("/admin/settings/expiry", { method: "PUT", body: expiry });
      setSaved("有効期限の設定を保存しました");
    });
  };

  const saveOps = (e: FormEvent) => {
    e.preventDefault();
    void opsAction.run(async () => {
      await api("/admin/settings/operations", { method: "PUT", body: ops });
      setSaved("運用設定を保存しました");
    });
  };

  const saveCurrency = (e: FormEvent) => {
    e.preventDefault();
    void currency.run(async () => {
      await api("/admin/settings/currency", { method: "PUT", body: c });
      await refresh();
      setSaved("通貨の表示を保存しました");
    });
  };
  const saveFestival = (e: FormEvent) => {
    e.preventDefault();
    void festival.run(async () => {
      await api("/admin/settings/festival-name", {
        method: "PUT",
        body: { name: festivalName },
      });
      await refresh();
      setSaved("学園祭名を保存しました");
    });
  };

  const currencyCard = (
      <Card>
        <CardHeader>
          <CardTitle>通貨の表示</CardTitle>
          <CardDescription>名称を変えても、残高や過去の金額の数値は変わりません。</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveCurrency} className="flex flex-col gap-3">
            <Field label="正式名称">
              <Input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} maxLength={20} required />
            </Field>
            <Field label="短縮名称" hint="金額の横に表示します(例: pt)">
              <Input value={c.shortName} onChange={(e) => setC({ ...c, shortName: e.target.value })} maxLength={8} required />
            </Field>
            <Field label="表示位置">
              <Select
                value={c.symbolPosition}
                onValueChange={(v) =>
                  setC({
                    ...c,
                    symbolPosition: v as CurrencySettings["symbolPosition"],
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="after">数値の後(500pt)</SelectItem>
                  <SelectItem value="before">数値の前(pt500)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="1単位あたりの円" hint="受付・利用者への案内用。既存の残高は自動で換算されません">
              <Input type="number" min={0.01} step="any" value={c.yenPerUnit} onChange={(e) => setC({ ...c, yenPerUnit: Number(e.target.value) })} required />
            </Field>
            <Field label="説明文">
              <Input value={c.description} onChange={(e) => setC({ ...c, description: e.target.value })} maxLength={200} />
            </Field>
            <p className="rounded-lg bg-muted px-3 py-2 text-sm">表示例: {formatMoney(500, c)}</p>
            <ErrorText message={currency.error} />
            <Button type="submit" disabled={currency.pending}>
              保存
            </Button>
          </form>
        </CardContent>
      </Card>
  );
  const opsCard = (
      <Card>
        <CardHeader>
          <CardTitle>運用設定</CardTitle>
          <CardDescription>現金の締め方と、QR・決済の有効時間です。</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveOps} className="flex flex-col gap-3">
            <Field label="現金の締めの単位">
              <Select
                value={ops.closingMode}
                onValueChange={(v) =>
                  setOps({
                    ...ops,
                    closingMode: v as OperationSettings["closingMode"],
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DAY">日次(全受付をまとめて管理者が締める)</SelectItem>
                  <SelectItem value="SHIFT">担当者交代ごと(受付が自分で締める)</SelectItem>
                  <SelectItem value="MANUAL">手動(管理者が必要なときに締める)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="提示用QRの有効時間(秒)" hint="60〜1800秒。既定は300秒(5分)">
              <Input type="number" min={60} max={1800} value={ops.qrTtlSeconds} onChange={(e) => setOps({ ...ops, qrTtlSeconds: Number(e.target.value) })} required />
            </Field>
            <Field label="決済セッションの有効時間(秒)" hint="お客様のQRを読み取ってから支払いを確定するまでの猶予。60〜1800秒。既定は300秒(5分)">
              <Input
                type="number"
                min={60}
                max={1800}
                value={ops.paymentSessionSeconds}
                onChange={(e) =>
                  setOps({
                    ...ops,
                    paymentSessionSeconds: Number(e.target.value),
                  })
                }
                required
              />
            </Field>
            <ErrorText message={opsAction.error} />
            <Button type="submit" disabled={opsAction.pending}>
              保存
            </Button>
          </form>
        </CardContent>
      </Card>
  );
  const expiryCard = (
      <Card>
        <CardHeader>
          <CardTitle>有効期限</CardTitle>
          <CardDescription>
            新しく発行するカードと、新規登録するお客様のウォレットの有効期限です。発行済みのものは変わりません。前払式支払手段の特例により、今日から184日(6か月)以内に限ります。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveExpiry} className="flex flex-col gap-3">
            <Field label="決め方">
              <Select value={expiry.mode} onValueChange={(v) => setExpiry({ ...expiry, mode: v as ExpiryPolicy["mode"] })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DAYS">発行・登録から一定の日数</SelectItem>
                  <SelectItem value="DATE">全員同じ日付(固定日)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {expiry.mode === "DAYS" ? (
              <Field label="日数" hint="1〜184日。既定は180日">
                <Input type="number" min={1} max={184} value={expiry.days} onChange={(e) => setExpiry({ ...expiry, days: Number(e.target.value) })} required />
              </Field>
            ) : (
              <Field label="有効期限の日付" hint="その日の23:59まで使えます(日本時間)">
                <DatePicker
                  value={expiry.date ?? ""}
                  onChange={(v) => setExpiry({ ...expiry, date: v || null })}
                  min={new Date().toISOString().slice(0, 10)}
                  max={new Date(Date.now() + 184 * 86400000).toISOString().slice(0, 10)}
                />
              </Field>
            )}
            <p className="text-xs text-muted-foreground">期限が切れたウォレットは、支払い・チャージ・QR表示ができなくなります。残りの残高は受付で払戻しできます。</p>
            <ErrorText message={expiryAction.error} />
            <Button type="submit" disabled={expiryAction.pending}>
              保存
            </Button>
          </form>
        </CardContent>
      </Card>
  );
  const festivalCard = (
      <Card>
        <CardHeader>
          <CardTitle>学園祭名</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveFestival} className="flex flex-col gap-3">
            <Field label="名称">
              <Input value={festivalName} onChange={(e) => setFestivalName(e.target.value)} maxLength={50} required />
            </Field>
            <ErrorText message={festival.error} />
            <Button type="submit" disabled={festival.pending}>
              保存
            </Button>
          </form>
          {saved && <p className="mt-3 text-sm font-medium text-secondary-foreground">{saved}</p>}
        </CardContent>
      </Card>
  );
  const groups: { id: string; title: string; hint: string; items: { id: string; label: string; node: ReactNode }[] }[] = [
    {
      id: "g-basic",
      title: "基本",
      hint: "学園祭の名前・通貨・画面の色",
      items: [
        { id: "s-festival-name", label: "学園祭名", node: festivalCard },
        { id: "s-currency", label: "通貨の表示", node: currencyCard },
        { id: "s-theme", label: "画面の色", node: <ThemeCard /> },
      ],
    },
    {
      id: "g-ops",
      title: "運用・お金",
      hint: "緊急停止、締め・QRの有効時間、有効期限",
      items: [
        { id: "s-emergency", label: "緊急停止", node: <EmergencyCard /> },
        { id: "s-operations", label: "運用設定(締め・QR・決済の有効時間)", node: opsCard },
        { id: "s-expiry", label: "有効期限(ウォレットの期限)", node: expiryCard },
        { id: "s-global-expiry", label: "全体の有効期限(一括変更)", node: <GlobalExpiryCards part="expiry" /> },
      ],
    },
    {
      id: "g-members",
      title: "会員・ログイン",
      hint: "属性、bot対策、ログインの制限、パスワード再設定",
      items: [
        { id: "s-profile", label: "お客様の属性(生徒・保護者など)", node: <ProfileSettingsCard /> },
        { id: "s-turnstile", label: "bot対策(Turnstile)", node: <TurnstileCard /> },
        { id: "s-login-limit", label: "顧客ログインの回数制限", node: <LoginLimitCard /> },
        { id: "s-reset-ttl", label: "パスワード再設定URLの有効時間", node: <ResetTtlCard /> },
      ],
    },
    {
      id: "g-display",
      title: "表示・キャッシュ",
      hint: "店舗画像、カート入りQR、画像の読み込み",
      items: [
        { id: "s-shop-image", label: "店舗画像の表示サイズ", node: <ShopImageSizeCard /> },
        { id: "s-cart", label: "カート入りQR", node: <CartOrderCard /> },
        { id: "s-image-cache", label: "画像のキャッシュ", node: <ImageCacheCard /> },
        { id: "s-allergen-cache", label: "アレルゲン画像のキャッシュ", node: <AllergenImageCacheCard /> },
      ],
    },
    {
      id: "g-analytics",
      title: "アクセス解析",
      hint: "GA4・タグ マネージャー",
      items: [{ id: "s-analytics", label: "アクセス解析(GA4・タグ マネージャー)", node: <AnalyticsCard /> }],
    },
    {
      id: "g-me",
      title: "自分のアカウント",
      hint: "自分の役割(複数の役割・お客様兼用)",
      items: [{ id: "s-my-roles", label: "自分の役割", node: <MyRolesCard /> }],
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <SettingsIndex groups={groups} />
      <BackToIndex />
      {groups.map((g) => (
        <section key={g.id} id={g.id} className="flex scroll-mt-20 flex-col gap-4">
          <div className="flex items-baseline justify-between gap-2 border-b pb-1.5">
            <h2 className="text-base font-bold">{g.title}</h2>
            <a href="#settings-index" className="shrink-0 text-xs text-muted-foreground hover:underline">
              ↑ 索引へ
            </a>
          </div>
          {g.items.map((i) => (
            <div key={i.id} id={i.id} className="scroll-mt-20">
              {i.node}
            </div>
          ))}
        </section>
      ))}
      <section id="g-danger" className="scroll-mt-20">
      <Accordion type="single" collapsible className="mt-2">
        <AccordionItem value="danger" className="border-destructive/60">
          <AccordionTrigger className="text-destructive">危険な操作</AccordionTrigger>
          <AccordionContent>
            <GlobalExpiryCards part="danger" />
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      </section>
    </div>
  );
}
