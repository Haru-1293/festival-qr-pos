import { ShoppingBag, Trash2, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { api, errorMessage } from "@/lib/api";
import { useConfirm, useNotify } from "@/lib/confirm";

export const BULK_ACTION_CHUNK = 50;

/** 一覧の「選択」モード: ボタンでチェックボックスを出し、選んだ人にまとめて操作する */
export function useSelection(allIds: string[]) {
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = useCallback((id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const start = useCallback(() => setSelecting(true), []);
  const stop = useCallback(() => { setSelecting(false); setPicked(new Set()); }, []);
  const ids = useMemo(() => allIds.filter((id) => picked.has(id)), [allIds, picked]);
  const setAll = useCallback((on: boolean) => setPicked(on ? new Set(allIds) : new Set()), [allIds]);
  return { selecting, start, stop, picked, toggle, ids, setAll, allSelected: allIds.length > 0 && ids.length === allIds.length };
}

export function RowCheck({ sel, id, label, disabled }: { sel: ReturnType<typeof useSelection>; id: string; label: string; disabled?: boolean }) {
  if (!sel.selecting) return null;
  return <Checkbox checked={sel.picked.has(id)} disabled={disabled} onCheckedChange={() => sel.toggle(id)} aria-label={`${label}を選ぶ`} className="mr-3 mt-0.5" />;
}

type Result = { done: number; skipped: { id: string; nickname: string; reason: string }[] };

/** 選択中に出る操作バー。endpoint は { ids, action } を受け取る一括操作API */
export function SelectionBar({ sel, endpoint, allowDelete = true, onDone, itemLabel = "人" }: { sel: ReturnType<typeof useSelection>; endpoint: string; allowDelete?: boolean; onDone: () => void | Promise<void>; itemLabel?: string }) {
  const confirm = useConfirm();
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  const run = async (action: "customerOn" | "customerOff" | "delete") => {
    const n = sel.ids.length;
    if (n === 0) return;
    const msg =
      action === "delete"
        ? `選んだ${n}${itemLabel}のアカウントを削除します。ログインできなくなり、元には戻せません(ウォレットに残高がある人は削除されません)。`
        : action === "customerOn"
          ? `選んだ${n}${itemLabel}を、お客様(ウォレット・マイページ)としても使えるようにします。`
          : `選んだ${n}${itemLabel}のお客様としての利用をやめます(残高がある人は変わりません)。`;
    if (!(await confirm(msg, { destructive: action === "delete" }))) return;
    setBusy(true);
    let done = 0;
    const skipped: Result["skipped"] = [];
    try {
      for (let i = 0; i < sel.ids.length; i += BULK_ACTION_CHUNK) {
        const r = await api<Result>(endpoint, { body: { ids: sel.ids.slice(i, i + BULK_ACTION_CHUNK), action } });
        done += r.done;
        skipped.push(...r.skipped);
      }
    } catch (e) {
      skipped.push({ id: "", nickname: "", reason: errorMessage(e) });
    }
    setBusy(false);
    await onDone();
    sel.stop();
    const lines = skipped.slice(0, 8).map((s) => `・${s.nickname ? s.nickname + ": " : ""}${s.reason}`);
    await notify(`${done}${itemLabel}に実行しました。${skipped.length ? `\n\n実行できなかった人(${skipped.length}${itemLabel}):\n${lines.join("\n")}${skipped.length > 8 ? "\n…ほか" : ""}` : ""}`, "一括操作の結果");
  };
  return (
    <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-2 rounded-xl border bg-card p-2 shadow-sm">
      <label className="flex items-center gap-2 text-sm font-medium">
        <Checkbox checked={sel.allSelected ? true : sel.ids.length ? "indeterminate" : false} onCheckedChange={(v) => sel.setAll(v === true)} aria-label="表示中の人を全員選ぶ" />
        すべて選ぶ
      </label>
      <span className="text-sm text-muted-foreground">{sel.ids.length}{itemLabel}を選択中</span>
      <div className="ml-auto flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy || !sel.ids.length} onClick={() => void run("customerOn")}>
          <ShoppingBag className="!size-4" /> お客様兼用にする
        </Button>
        <Button size="sm" variant="outline" disabled={busy || !sel.ids.length} onClick={() => void run("customerOff")}>
          兼用をやめる
        </Button>
        {allowDelete && (
          <Button size="sm" variant="destructive" disabled={busy || !sel.ids.length} onClick={() => void run("delete")}>
            <Trash2 className="!size-4" /> 削除
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={sel.stop}>
          <X className="!size-4" /> やめる
        </Button>
      </div>
    </div>
  );
}
