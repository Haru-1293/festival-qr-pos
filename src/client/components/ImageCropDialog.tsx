import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

type Fit = "cover" | "contain";
const FRAME = 288; // 画面上の枠(px)
const OUT = 800; // 保存する画像の一辺(px)

/** 画像の位置・拡大を、枠(F×F)の中の見え方として表す */
function layout(w: number, h: number, fit: Fit, zoom: number, ox: number, oy: number) {
  const base = fit === "cover" ? FRAME / Math.min(w, h) : FRAME / Math.max(w, h);
  const s = base * zoom;
  const dw = w * s;
  const dh = h * s;
  // 枠からはみ出している分だけ動かせる(はみ出していない向きは中央に固定)
  const mx = dw > FRAME ? (dw - FRAME) / 2 : 0;
  const my = dh > FRAME ? (dh - FRAME) / 2 : 0;
  const x = Math.max(-mx, Math.min(mx, ox));
  const y = Math.max(-my, Math.min(my, oy));
  return { dw, dh, x, y, left: FRAME / 2 + x - dw / 2, top: FRAME / 2 + y - dh / 2 };
}

/**
 * 画像を選んだあとの確認画面。お店・商品の画像は正方形で表示されるので、
 * 「枠の中がそのまま表示される部分」だと分かるようにして、位置と拡大を決められる。
 * 確定すると、枠の中を正方形に切り出した画像(data URL)を返す。
 */
export function ImageCropDialog({ file, limit, onConfirm, onCancel }: { file: File; limit: number; onConfirm: (dataUrl: string) => void; onCancel: () => void }) {
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fit, setFit] = useState<Fit>("cover");
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return setError("PNG・JPEG・WebPの画像を選んでください");
    if (file.size > 25 * 1024 * 1024) return setError("画像が大きすぎます(25MBまで)");
    let alive = true;
    let url: string | null = null;
    createImageBitmap(file)
      .then((b) => {
        if (!alive) return b.close();
        url = URL.createObjectURL(file);
        setBmp(b);
        setSrc(url);
      })
      .catch(() => alive && setError("画像を読み込めませんでした"));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);
  useEffect(() => () => bmp?.close(), [bmp]);

  const L = useMemo(() => (bmp ? layout(bmp.width, bmp.height, fit, zoom, off.x, off.y) : null), [bmp, fit, zoom, off]);
  const cut = bmp ? Math.abs(bmp.width - bmp.height) / Math.max(bmp.width, bmp.height) > 0.01 : false;

  const confirm = () => {
    if (!bmp) return;
    setBusy(true);
    try {
      const l = layout(bmp.width, bmp.height, fit, zoom, off.x, off.y);
      let out = OUT;
      while (out >= 300) {
        const k = out / FRAME;
        const canvas = document.createElement("canvas");
        canvas.width = out;
        canvas.height = out;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("画像を処理できませんでした");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, out, out);
        ctx.drawImage(bmp, l.left * k, l.top * k, l.dw * k, l.dh * k);
        for (const q of [0.9, 0.8, 0.7, 0.6, 0.5]) {
          const url = canvas.toDataURL("image/jpeg", q);
          if (url.length <= limit) return onConfirm(url);
        }
        out = Math.round(out * 0.75);
      }
      throw new Error("画像を十分に小さくできませんでした。別の画像を選んでください");
    } catch (e) {
      setError(e instanceof Error ? e.message : "画像を処理できませんでした");
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onCancel()}>
      <DialogContent onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle>画像の表示範囲を確認</DialogTitle>
        <DialogDescription>
          店舗・商品の画像は正方形で表示されます。枠の中がそのまま表示される部分です。{cut && "縦横の比率が違うため、そのままだと端が切れます。ドラッグで位置、バーで拡大を調整してください。"}
        </DialogDescription>
        {error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div
              className="relative touch-none select-none overflow-hidden rounded-xl border-2 border-primary bg-[repeating-conic-gradient(#e5e7eb_0_25%,#fff_0_50%)] [background-size:16px_16px]"
              style={{ width: FRAME, height: FRAME, cursor: "grab" }}
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                drag.current = { px: e.clientX, py: e.clientY, ox: L?.x ?? 0, oy: L?.y ?? 0 };
              }}
              onPointerMove={(e) => {
                if (!drag.current) return;
                setOff({ x: drag.current.ox + e.clientX - drag.current.px, y: drag.current.oy + e.clientY - drag.current.py });
              }}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              aria-label="画像の位置(ドラッグで動かせます)"
            >
              {src && L && <img src={src} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={{ width: L.dw, height: L.dh, left: L.left, top: L.top }} />}
            </div>
            <div className="flex w-full max-w-72 items-center gap-3 text-xs text-muted-foreground">
              <span>拡大</span>
              <input type="range" min={1} max={4} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="flex-1 accent-[hsl(var(--primary))]" aria-label="拡大" />
              <span className="w-10 text-right tabular-nums">{Math.round(zoom * 100)}%</span>
            </div>
            <div className="grid w-full max-w-72 grid-cols-2 gap-2" role="radiogroup" aria-label="収め方">
              {(
                [
                  ["cover", "枠いっぱいに表示", "はみ出す部分は切れる"],
                  ["contain", "全体を表示", "余白は白になる"],
                ] as const
              ).map(([v, label, sub]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={fit === v}
                  onClick={() => {
                    setFit(v);
                    setZoom(1);
                    setOff({ x: 0, y: 0 });
                  }}
                  className={`rounded-xl border-2 px-2 py-2 text-left text-xs transition-colors ${fit === v ? "border-primary bg-secondary" : "border-border bg-card hover:bg-accent"}`}
                >
                  <span className="block text-sm font-bold">{label}</span>
                  {sub}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            やめる
          </Button>
          {!error && (
            <Button type="button" className="flex-1" onClick={confirm} disabled={!bmp || busy}>
              {busy ? "処理中…" : "この範囲で決定"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
