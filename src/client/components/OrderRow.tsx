import { MessageSquare } from "lucide-react";
import type { ShopOrderRow } from "@shared/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/utils";

const SOURCE = { CARD: "カード", PHONE: "スマホQR" } as const;

/** 取引履歴の1行(店舗ページと取引履歴ページで共通) */
export function OrderRow({ o, onMessage }: { o: ShopOrderRow; onMessage?: (o: ShopOrderRow) => void }) {
  const { money } = useAuth();
  return (
    <div className="flex items-start justify-between gap-3 py-2.5 text-sm">
      <div className="min-w-0">
        <p className="font-semibold">
          #{o.orderNo} <span className="text-xs font-normal text-muted-foreground">{formatDateTime(o.paidAt)}</span>
        </p>
        <p className="break-words text-xs text-muted-foreground">{o.items ?? ""}</p>
        <p className="text-xs text-muted-foreground">
          {SOURCE[o.source]}
          {o.clerkNickname ? ` ・ ${o.clerkNickname}` : ""}
          {o.discountTotal > 0 ? ` ・ 割引 ${money(o.discountTotal)}` : ""}
          {o.coupons ? ` ・ クーポン: ${o.coupons}` : ""}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-bold">{money(o.totalPaid)}</p>
        {o.refundedTotal > 0 && <p className="text-xs text-destructive">返金 {money(o.refundedTotal)}</p>}
        {onMessage && (
          <button type="button" onClick={() => onMessage(o)} className="mt-1 inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-xs font-semibold">
            <MessageSquare className="size-3.5" /> メッセージ
          </button>
        )}
      </div>
    </div>
  );
}
