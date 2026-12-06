import { QrCode } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { ReceptionQrIssued } from "@shared/api";
import { LoginQrDialog } from "@/components/LoginQrDialog";
import { ErrorText, Field } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, ApiRequestError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useConfirm } from "@/lib/confirm";
import { useAction } from "@/lib/useAction";

/** 自分のログインQRを使える種類のアカウント(顧客は、メールアドレスとパスワードでログインする) */
export function canHaveLoginQr(role: string | undefined): boolean {
  return role === "ADMIN" || role === "SHOP_MANAGER" || role === "CLERK" || role === "RECEPTION";
}

/**
 * 自分のログインQRの表示・発行。パスワードで本人確認する。
 * 発行(再発行)すると古いQRは使えなくなり、ほかの端末のログインは外れる(いまの端末は残る)。
 */
export function MyLoginQr({ children }: { children: (open: () => void) => React.ReactNode }) {
  const { me, settings } = useAuth();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [issued, setIssued] = useState<ReceptionQrIssued | null>(null);
  const act = useAction();
  if (!me || !canHaveLoginQr(me.user.role)) return null;

  const close = () => {
    setOpen(false);
    setPassword("");
    act.setError(null);
  };
  const view = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      try {
        setIssued(await api<ReceptionQrIssued>("/auth/my-login-qr/view", { body: { password } }));
        close();
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 404) throw new Error("ログインQRがまだありません。「発行する」で作ってください");
        throw err;
      }
    });
  };
  const issue = async () => {
    if (!password) return act.setError("パスワードを入力してください");
    if (!(await confirm("ログインQRを発行しますか?\nいまのQRは使えなくなり、ほかの端末のログインは外れます。", { action: "発行する" }))) return;
    void act.run(async () => {
      setIssued(await api<ReceptionQrIssued>("/auth/my-login-qr", { body: { password } }));
      close();
    });
  };

  return (
    <>
      {children(() => setOpen(true))}
      {issued && (
        <LoginQrDialog
          issued={issued}
          nickname={me.user.nickname}
          loginId={me.user.loginId}
          role={me.user.role}
          shopName={me.user.shopName}
          onClose={() => setIssued(null)}
        />
      )}
      <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : close())}>
        <DialogContent>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="size-5" /> 自分のログインQR
          </DialogTitle>
          <DialogDescription>
            QRを読み取るだけで、{settings.festivalName}の{me.user.nickname} さんとしてログインできます。パスワードと同じ大切なものなので、人に見せないでください。
          </DialogDescription>
          <form onSubmit={view} className="flex flex-col gap-3">
            <Field label="いまのパスワード(本人確認)">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            </Field>
            <ErrorText message={act.error} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={act.pending || !password}>
                いまのQRを表示
              </Button>
              <Button type="button" variant="outline" disabled={act.pending || !password} onClick={() => void issue()}>
                発行する(作り直す)
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
