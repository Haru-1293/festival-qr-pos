import { ScanLine, ShoppingBasket } from "lucide-react";
import { useState } from "react";
import type { CartItemInput } from "@shared/api";
import { QrScanner, scannerSupported } from "@/components/QrScanner";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";

const accept = (v: string) => (v.trim().startsWith("FES1:B:") ? null : "お客様のカートのQRではありません。カートのQRを読み取ってください");

/**
 * お客様がマイページで作った「カート入りQR」を読み取って、カートの中身をレジに入れる。
 * お支払いは別で、そのあとの会計(お客様の支払いQRの読み取り)で行う。クーポンも会計の画面で店員が入力する。
 */
export function CartScan({ shopId, onLoad }: { shopId: string; onLoad: (items: CartItemInput[], nickname: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scan = async (value: string) => {
    setScanning(false);
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ items: CartItemInput[]; customerNickname: string | null }>(`/pos/${shopId}/cart/scan`, { body: { token: value.trim() } });
      onLoad(r.items, r.customerNickname);
      setOpen(false);
      setToken("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" className="h-10" onClick={() => { setError(null); setOpen(true); }}>
        <ShoppingBasket className="!size-4" /> お客様のカート
      </Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setScanning(false); }}>
        <DialogContent className="max-w-md">
          <DialogTitle>お客様のカートを読み込む</DialogTitle>
          <DialogDescription className="text-xs">マイページで作ったカートのQR(FES1:B: で始まるQR)を読み取ると、中身がレジのカートに入ります。お支払いは、このあとのお会計で行います。</DialogDescription>
          <ErrorText message={error} />
          {scanning ? (
            <QrScanner onScan={(v) => void scan(v)} accept={accept} onClose={() => setScanning(false)} />
          ) : (
            <Button size="lg" onClick={() => setScanning(true)} disabled={busy || !scannerSupported()}>
              <ScanLine /> カメラで読み取る
            </Button>
          )}
          <details open={!scannerSupported()}>
            <summary className="cursor-pointer text-xs text-muted-foreground">カメラが使えないとき(文字を入力)</summary>
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void scan(token);
              }}
            >
              <Input value={token} onChange={(e) => setToken(e.target.value)} placeholder="FES1:B:…" autoComplete="off" />
              <Button type="submit" variant="outline" disabled={busy || !token.trim()}>
                読み込む
              </Button>
            </form>
          </details>
        </DialogContent>
      </Dialog>
    </>
  );
}
