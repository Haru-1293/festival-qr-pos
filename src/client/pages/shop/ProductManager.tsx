import { Archive, Pencil, Plus, Warehouse } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { PriceCutDto, ProductDto, ProductTabDto, SaleMode, TagDto } from "@shared/api";
import { PriceView } from "@/components/PriceView";
import { ErrorText, Field } from "@/components/Shell";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { MenuImagePicker, imageFrom, resolveImageKey, type MenuImageState } from "@/components/MenuImagePicker";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction } from "@/lib/useAction";
import { cn, yenText } from "@/lib/utils";
import { useConfirm, useNotify, usePrompt } from "@/lib/confirm";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AllergenPicker } from "@/components/Allergen";
import type { AllergenKey } from "@shared/allergens";
import { Checkbox } from "@/components/ui/checkbox";

const MODE_LABEL: Record<SaleMode, string> = {
  BOTH: "単品・セット両方",
  SINGLE_ONLY: "単品のみ",
  SET_ONLY: "セット限定(非売品)",
};

interface Draft {
  id: string | null;
  name: string;
  price: string;
  description: string;
  saleMode: SaleMode;
  discountable: boolean;
  sortOrder: string;
  tagIds: string[];
  allergens: AllergenKey[];
  tabId: string;
  trackStock: boolean;
  stockQty: string;
  cost: string;
  image: MenuImageState;
}
/** 標準の「商品一覧」タブ(削除できない)を表す値 */
const DEFAULT_TAB = "default";
const EMPTY: Draft = {
  id: null,
  name: "",
  price: "",
  description: "",
  saleMode: "BOTH",
  discountable: true,
  sortOrder: "0",
  tagIds: [],
  allergens: [],
  tabId: DEFAULT_TAB,
  trackStock: false,
  stockQty: "",
  cost: "",
  image: imageFrom(null),
};
/** 在庫の入力を解釈する。+N/-N は増減、数字だけなら設定(N個にする)。結果が負になる入力は不可 */
export function parseStockInput(raw: string, current: number): { delta: number; reason: "RESTOCK" | "DISCARD" | "ADJUST"; target: number } | { error: string } {
  const m = /^([+\-＋－])?(\d{1,7})$/.exec(raw.trim().replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xfee0)).replace(/\s+/g, ""));
  if (!m) return { error: "「+5」「-3」「20」のように入力してください" };
  const n = Number(m[2]);
  if (m[1] === "+" || m[1] === "＋") return { delta: n, reason: "RESTOCK", target: current + n };
  if (m[1] === "-" || m[1] === "－") {
    if (n > current) return { error: `残数(${current}個)より多くは減らせません` };
    return { delta: -n, reason: "DISCARD", target: current - n };
  }
  return { delta: n - current, reason: "ADJUST", target: n };
}
const digits = (s: string) => s.replace(/[^0-9]/g, "");

/** 店舗責任者の商品管理。登録・編集・タグ・在庫・アーカイブ。変更はレジ画面へすぐ反映される */
export function ProductManager({ shopId }: { shopId: string }) {
  const confirm = useConfirm();
  const prompt = usePrompt();
  const notify = useNotify();
  const { money, settings } = useAuth();
  const rate = settings.currency.yenPerUnit;
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [tags, setTags] = useState<TagDto[]>([]);
  const [cut, setCut] = useState<PriceCutDto | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [newTag, setNewTag] = useState("");
  const [tabs, setTabs] = useState<ProductTabDto[]>([]);
  const [tab, setTab] = useState(DEFAULT_TAB);
  const [showArchived, setShowArchived] = useState(false);
  const form = useAction();
  const row = useAction();
  const tagAction = useAction();

  const load = useCallback(async () => {
    const [p, t, tb] = await Promise.all([api<{ products: ProductDto[]; cut: PriceCutDto | null }>(`/catalog/${shopId}/products`), api<{ tags: TagDto[] }>(`/catalog/${shopId}/tags`), api<{ tabs: ProductTabDto[] }>(`/catalog/${shopId}/tabs`)]);
    setTabs(tb.tabs);
    setProducts(p.products);
    setCut(p.cut);
    setTags(t.tags);
  }, [shopId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const edit = (p: ProductDto) =>
    setDraft({
      id: p.id,
      name: p.name,
      price: p.price === null ? "" : String(p.price),
      description: p.description ?? "",
      saleMode: p.saleMode,
      discountable: p.discountable,
      sortOrder: String(p.sortOrder),
      tagIds: p.tags.map((t) => t.id),
      allergens: p.allergens,
      tabId: p.tabId ?? DEFAULT_TAB,
      trackStock: p.trackStock,
      stockQty: p.stockQty === null ? "" : String(p.stockQty),
      cost: p.cost === null || p.cost === undefined ? "" : String(p.cost),
      image: imageFrom(p.imageUrl),
    });

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    void form.run(async () => {
      const imageKey = await resolveImageKey(shopId, draft.image);
      const base = {
        ...(imageKey === undefined ? {} : { imageKey }),
        name: draft.name,
        price: draft.price === "" ? null : Number(draft.price),
        description: draft.description || null,
        saleMode: draft.saleMode,
        discountable: draft.discountable,
        sortOrder: Number(draft.sortOrder || 0),
        tagIds: draft.tagIds,
        allergens: draft.allergens,
        tabId: draft.tabId === DEFAULT_TAB ? null : draft.tabId,
        cost: draft.cost === "" ? null : Number(draft.cost),
      };
      if (draft.id) {
        await api(`/catalog/${shopId}/products/${draft.id}`, {
          method: "PATCH",
          body: base,
        });
      } else {
        await api(`/catalog/${shopId}/products`, {
          body: {
            ...base,
            trackStock: draft.trackStock,
            stockQty: draft.trackStock ? Number(draft.stockQty || 0) : null,
          },
        });
      }
      setDraft(null);
      await load();
    });
  };

  // 数量管理のオン・オフ(あとから切り替えられる)。オンにするときは準備数量を入力する
  const setTrackStock = async (p: ProductDto, on: boolean) => {
    let qty: number | undefined;
    if (on) {
      const v = await prompt(`${p.name} の準備数量(いまある数)を入力してください`, { title: "数量管理をオンにする", inputType: "number", required: true, action: "オンにする" });
      if (v === null) return;
      qty = Number(v);
      if (!Number.isInteger(qty) || qty < 0) return void (await notify("0以上の整数で入力してください", "入力を確認してください"));
    } else if (!(await confirm(`${p.name} の数量管理をやめますか?\n残数の計算をやめ、売り切れは手動で切り替えるようになります。`, { destructive: true, action: "やめる" }))) return;
    void row.run(async () => {
      await api(`/catalog/${shopId}/products/${p.id}/stock-mode`, { body: { trackStock: on, ...(qty !== undefined ? { stockQty: qty } : {}) } });
      await load();
    });
  };

  /** 在庫の入力: 「+5」「-3」は増減、「5」だけならその数に設定する(全角の+−も可) */
  const adjustStock = async (p: ProductDto) => {
    const v = await prompt(`${p.name} の残数は ${p.stockQty} です。\n「+5」で5個追加、「-3」で3個減らす、「20」だけならちょうど20個に設定します`, { title: "在庫を変更する", placeholder: "+5 / -3 / 20", action: "次へ" });
    if (v === null || v.trim() === "") return;
    const parsed = parseStockInput(v, p.stockQty ?? 0);
    if ("error" in parsed) return void (await notify(parsed.error, "入力を確認してください"));
    const { delta, reason, target } = parsed;
    if (delta === 0) return void (await notify(`残数はすでに ${target} 個です`, "変更なし"));
    const note = (await prompt("理由(任意。例: 追加で仕込んだ / 落とした / 数え直した)", { title: "理由", action: "記録する" })) ?? undefined;
    void row.run(async () => {
      await api(`/catalog/${shopId}/products/${p.id}/stock`, {
        body: { delta, reason, expectedQty: p.stockQty, note: note || undefined },
      });
      await load();
    });
  };

  const setStatus = async (p: ProductDto, status: "ACTIVE" | "STOPPED" | "ARCHIVED") => {
    if (status === "ARCHIVED" && !(await confirm(`${p.name} をアーカイブしますか?\n販売の一覧から外れます(過去の売上の記録は残ります)。`, { destructive: true }))) return;
    void row.run(async () => {
      await api(`/catalog/${shopId}/products/${p.id}`, {
        method: "PATCH",
        body: { status },
      });
      await load();
    });
  };

  const addTag = (e: FormEvent) => {
    e.preventDefault();
    void tagAction.run(async () => {
      await api(`/catalog/${shopId}/tags`, { body: { name: newTag } });
      setNewTag("");
      await load();
    });
  };

  // タブが2つ以上あるときだけ、タブで絞る(標準の「商品一覧」は、タブを決めていない商品)
  const curTab = tabs.some((t) => t.id === tab) ? tab : DEFAULT_TAB;
  const shown = products.filter((p) => (showArchived || p.status !== "ARCHIVED") && (tabs.length === 0 || (p.tabId ?? DEFAULT_TAB) === curTab));
  const tabAct = useAction();
  const addTab = () =>
    void tabAct.run(async () => {
      const name = await prompt("新しいタブの名前を入力してください(例: フード / ドリンク)", { title: "タブを追加", required: true, action: "追加する" });
      if (!name?.trim()) return;
      const r = await api<{ id: string }>(`/catalog/${shopId}/tabs`, { body: { name: name.trim() } });
      await load();
      setTab(r.id);
    });
  const renameTab = (t: ProductTabDto) =>
    void tabAct.run(async () => {
      const name = await prompt("タブの新しい名前を入力してください", { title: "タブの名前を変える", defaultValue: t.name, required: true, action: "変更する" });
      if (!name?.trim() || name.trim() === t.name) return;
      await api(`/catalog/${shopId}/tabs/${t.id}`, { method: "PATCH", body: { name: name.trim() } });
      await load();
    });
  const removeTab = (t: ProductTabDto) =>
    void tabAct.run(async () => {
      if (!(await confirm(`タブ「${t.name}」を削除します。中の商品は「商品一覧」に戻ります。よろしいですか?`, { action: "削除する", destructive: true }))) return;
      await api(`/catalog/${shopId}/tabs/${t.id}`, { method: "DELETE" });
      setTab(DEFAULT_TAB);
      await load();
    });

  return (
    <div className="flex flex-col gap-4">
      <Button size="lg" onClick={() => setDraft({ ...EMPTY })}>
        <Plus /> 商品を登録する
      </Button>
      {/* 編集・登録は、いま見ている場所の上に重ねて開く(一覧が長くても見失わない) */}
      <Dialog open={draft !== null} onOpenChange={(o) => !o && !form.pending && setDraft(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogTitle>{draft?.id ? "商品を編集" : "商品を登録"}</DialogTitle>
          <DialogDescription>{cut ? `いま「${cut.name}」の値下げ中です。ここで入力するのは定価です。` : "変更はレジ画面へすぐ反映されます"}</DialogDescription>
          {draft && (
            <form onSubmit={save} className="flex flex-col gap-3">
              <Field label="商品名">
                <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={60} required />
              </Field>
              <Field label="販売形態">
                <Select value={draft.saleMode} onValueChange={(v) => setDraft({ ...draft, saleMode: v as SaleMode })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(MODE_LABEL).map(([k, v]) => (
                      <SelectItem key={k} value={k}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="定価" hint={draft.saleMode === "SET_ONLY" ? "セット限定は空欄でもかまいません" : undefined}>
                <Input
                  inputMode="numeric"
                  value={draft.price}
                  onChange={(e) => setDraft({ ...draft, price: digits(e.target.value) })}
                  required={draft.saleMode !== "SET_ONLY"}
                  className="h-12 text-lg font-bold"
                />
              </Field>
              <Field label="原価(円・任意)" hint="仕入れにかかった現金の額(円)を入力します。入力すると売上の画面に粗利が出ます。空欄の商品は粗利の計算に含めません">
                <div className="flex items-center gap-2">
                  <Input inputMode="numeric" value={draft.cost} onChange={(e) => setDraft({ ...draft, cost: digits(e.target.value) })} aria-label="原価(円)" />
                  <span className="shrink-0 text-sm font-semibold">円</span>
                </div>
              </Field>
              <Field label="画像(任意)" hint="メニューに表示されます。大きい画像は自動で縮小されます">
                <MenuImagePicker value={draft.image} onChange={(image) => setDraft({ ...draft, image })} />
              </Field>
              <Field label="説明(任意)" hint="メニューに表示されます(500文字まで。改行できます)">
                <Textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} maxLength={500} rows={3} className="min-h-20" />
              </Field>
              {tabs.length > 0 && (
                <Field label="タブ" hint="商品一覧のどのタブに表示するか">
                  <Select value={draft.tabId} onValueChange={(tabId) => setDraft({ ...draft, tabId })}>
                    <SelectTrigger className="h-10" aria-label="タブ">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={DEFAULT_TAB}>商品一覧</SelectItem>
                      {tabs.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field label="アレルゲン(特定原材料7品目)" hint="使っているものを選びます。メニューにロゴで表示され、お客様がアレルゲンを避けた絞り込みにも使われます">
                <AllergenPicker value={draft.allergens} onChange={(allergens) => setDraft({ ...draft, allergens })} />
              </Field>
              {tags.filter((t) => t.active).length > 0 && (
                <Field label="タグ">
                  <div className="flex flex-wrap gap-2">
                    {tags
                      .filter((t) => t.active)
                      .map((t) => {
                        const on = draft.tagIds.includes(t.id);
                        return (
                          <button
                            type="button"
                            key={t.id}
                            onClick={() =>
                              setDraft({
                                ...draft,
                                tagIds: on ? draft.tagIds.filter((x) => x !== t.id) : [...draft.tagIds, t.id],
                              })
                            }
                            className={cn("h-9 rounded-full px-4 text-sm font-semibold", on ? "bg-primary text-primary-foreground" : "bg-accent")}
                          >
                            {t.name}
                          </button>
                        );
                      })}
                  </div>
                </Field>
              )}
              {!draft.id && (
                <>
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <Checkbox checked={draft.trackStock} onCheckedChange={(c) => setDraft({ ...draft, trackStock: c === true })} />
                    数量を管理する(売れた数だけ残数が減り、0で自動的に売り切れ。登録のあとからでもオン・オフできます)
                  </label>
                  {draft.trackStock && (
                    <Field label="準備数量">
                      <Input
                        inputMode="numeric"
                        value={draft.stockQty}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            stockQty: digits(e.target.value),
                          })
                        }
                        required
                        className="h-12 text-lg font-bold"
                      />
                    </Field>
                  )}
                </>
              )}
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox checked={draft.discountable} onCheckedChange={(c) => setDraft({ ...draft, discountable: c === true })} />
                割引・値下げの対象にする
              </label>
              <Field label="表示順(小さいほど上)">
                <Input inputMode="numeric" value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: digits(e.target.value) })} />
              </Field>
              <ErrorText message={form.error} />
              <div className="flex gap-2">
                <Button type="button" variant="outline" className="flex-1" onClick={() => setDraft(null)}>
                  やめる
                </Button>
                <Button type="submit" className="flex-1" disabled={form.pending}>
                  {form.pending ? "保存中…" : "保存する"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Card>
        <CardHeader>
          <CardTitle>タグ</CardTitle>
          <CardDescription>商品をレジで絞り込むための分類です(例: 主食、ドリンク)。</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {tags.length === 0 && <p className="text-sm text-muted-foreground">まだタグがありません</p>}
            {tags.map((t) => (
              <Badge key={t.id} variant={t.active ? "default" : "muted"}>
                {t.name}
                {!t.active && "(無効)"}
              </Badge>
            ))}
          </div>
          <form onSubmit={addTag} className="flex gap-2">
            <Input value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="新しいタグ" maxLength={20} required />
            <Button type="submit" variant="outline" disabled={tagAction.pending}>
              追加
            </Button>
          </form>
          <ErrorText message={tagAction.error} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>商品一覧</CardTitle>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Checkbox checked={showArchived} onCheckedChange={(c) => setShowArchived(c === true)} /> アーカイブ済みも表示
          </label>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          <ErrorText message={row.error} />
          <ErrorText message={tabAct.error} />
          <div className="flex flex-wrap items-center gap-2 pb-3">
            {tabs.length > 0 && (
              <div role="tablist" aria-label="商品一覧のタブ" className="flex flex-wrap gap-1.5">
                {[{ id: DEFAULT_TAB, name: "商品一覧" }, ...tabs].map((t) => (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={curTab === t.id}
                    onClick={() => setTab(t.id)}
                    className={cn("h-9 rounded-full px-4 text-sm font-semibold", curTab === t.id ? "bg-primary text-primary-foreground" : "bg-accent")}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            <Button variant="outline" size="sm" onClick={addTab} disabled={tabAct.pending}>
              <Plus className="!size-4" /> タブを追加
            </Button>
            {curTab !== DEFAULT_TAB && (
              <>
                <Button variant="ghost" size="sm" onClick={() => renameTab(tabs.find((t) => t.id === curTab)!)} disabled={tabAct.pending}>
                  名前を変える
                </Button>
                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => removeTab(tabs.find((t) => t.id === curTab)!)} disabled={tabAct.pending}>
                  このタブを削除
                </Button>
              </>
            )}
          </div>
          {shown.length === 0 && <p className="py-2 text-sm text-muted-foreground">まだ商品がありません</p>}
          {shown.map((p) => (
            <div key={p.id} className={cn("flex flex-col gap-2 py-3", p.status === "ARCHIVED" && "opacity-50")}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{p.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {MODE_LABEL[p.saleMode]}
                    {p.tags.length > 0 && ` ・ ${p.tags.map((t) => t.name).join("、")}`}
                  </p>
                </div>
                <PriceView p={p} />
                {p.cost !== null && p.cost !== undefined && (
                  <p className="text-xs text-muted-foreground">
                    原価 {yenText(p.cost)}
                    {p.price !== null && p.price > 0 && ` ・ 粗利 ${yenText(p.price * rate - p.cost)}(${Math.round(((p.price * rate - p.cost) / (p.price * rate)) * 100)}%)`}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {p.status === "STOPPED" && <Badge variant="warning">販売停止</Badge>}
                {p.status === "ARCHIVED" && <Badge variant="muted">アーカイブ</Badge>}
                {p.soldOut && <Badge variant="destructive">{p.soldOutReason === "STOCK" ? "売り切れ(在庫なし)" : "売り切れ(手動)"}</Badge>}
                {p.trackStock && <Badge variant="muted">残り {p.stockQty}</Badge>}
                {!p.discountable && <Badge variant="muted">値下げ対象外</Badge>}
                {p.cutAmount > 0 && <Badge variant="destructive">{money(p.cutAmount)}引き</Badge>}
              </div>
              {p.status !== "ARCHIVED" && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => edit(p)} disabled={row.pending}>
                    <Pencil className="!size-4" /> 編集
                  </Button>
                  <label className="flex h-9 items-center gap-2 rounded-lg border border-input bg-card px-3 text-sm font-semibold">
                    <Switch checked={p.trackStock} onCheckedChange={(c) => void setTrackStock(p, c)} disabled={row.pending} aria-label="数量を管理する" className="h-6 w-10 [&>span]:size-5 [&>span]:data-[state=checked]:translate-x-4" />
                    数量管理
                  </label>
                  {p.trackStock && (
                    <Button size="sm" variant="outline" onClick={() => adjustStock(p)} disabled={row.pending}>
                      <Warehouse className="!size-4" /> 在庫を増減
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setStatus(p, p.status === "ACTIVE" ? "STOPPED" : "ACTIVE")} disabled={row.pending}>
                    {p.status === "ACTIVE" ? "販売停止" : "販売再開"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setStatus(p, "ARCHIVED")} disabled={row.pending}>
                    <Archive className="!size-4" /> アーカイブ
                  </Button>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
