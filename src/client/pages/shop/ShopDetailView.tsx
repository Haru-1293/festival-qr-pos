import { ArrowLeft, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { ShopOrderRow, ShopSalesSummary } from "@shared/api";
import { OrderRow } from "@/components/OrderRow";
import { PeriodPicker, periodQuery, type Period } from "@/components/PeriodPicker";
import { ErrorText } from "@/components/Shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { yenText } from "@/lib/utils";
import { ShopSales } from "./ShopSales";

const STATUS_LABEL = { ACTIVE: "営業中", SUSPENDED: "停止中", CLOSED: "終了" } as const;
const KIND = { AUTO: "自動割引", COMMON_COUPON: "共通クーポン", ONE_TIME_COUPON: "1回限りクーポン" } as const;
const SOURCE = { CARD: "カード", PHONE: "スマホQR" } as const;

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-extrabold tracking-tight">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </Card>
  );
}

/** 店舗別の売上・取引履歴。全体管理者は店舗を選んで(backTo=店舗一覧)、店舗責任者は自店舗を見る */
export function ShopDetailView({ shopId, backTo, historyTo }: { shopId: string; backTo?: string; historyTo: string }) {
  const { money } = useAuth();
  const [period, setPeriod] = useState<Period>({});
  const [sum, setSum] = useState<ShopSalesSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [orders, setOrders] = useState<ShopOrderRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [ordersError, setOrdersError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setSum(null);
    api<ShopSalesSummary>(`/reports/shops/${shopId}/summary${periodQuery(period)}`)
      .then(setSum)
      .catch((e) => setError(errorMessage(e)));
  }, [shopId, period]);

  // 店舗ページには新しい順に20件だけ。それ以上は取引履歴のページで探す
  const loadOrders = useCallback(async () => {
    setLoading(true);
    setOrdersError(null);
    try {
      const base = periodQuery(period);
      const r = await api<{ orders: ShopOrderRow[] }>(`/reports/shops/${shopId}/orders${base}${base ? "&" : "?"}limit=20`);
      setOrders(r.orders);
    } catch (e) {
      setOrdersError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [shopId, period]);
  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const s = sum?.shop;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {backTo && (
          <Button asChild variant="ghost" size="sm">
            <Link to={backTo}>
              <ArrowLeft className="size-4" /> 店舗一覧
            </Link>
          </Button>
        )}
        {s && (
          <>
            <h1 className="text-xl font-extrabold">{s.name}</h1>
            <Badge variant={s.status === "ACTIVE" ? "default" : "warning"}>{STATUS_LABEL[s.status]}</Badge>
          </>
        )}
      </div>
      <PeriodPicker onChange={setPeriod} />
      <ErrorText message={error} />
      {s && sum && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="純売上(支払 − 返金)" value={money(s.netSales)} sub={`${s.orders}件`} />
          <Stat label="支払額" value={money(s.paidTotal)} sub={`割引前 ${money(s.subtotal)}`} />
          <Stat label="返金" value={money(s.refundedTotal)} />
          <Stat label="割引" value={money(s.discountTotal)} sub={sum.bySource.map((b) => `${SOURCE[b.source]} ${b.orders}件`).join(" ・ ") || undefined} />
          {s.gross && (
            <Stat
              label="粗利(原価を入力した商品)"
              value={yenText(s.gross.profit)}
              sub={`${s.gross.margin !== null ? `粗利率 ${s.gross.margin}% ・ ` : ""}原価 ${yenText(s.gross.cost)}${s.gross.coverage !== null ? ` ・ 売上の${s.gross.coverage}%が対象` : ""}`}
            />
          )}
        </div>
      )}

      <ShopSales shopId={shopId} period={period} hideSummary />

      {sum && sum.discounts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>割引の内訳</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col divide-y divide-border">
            {sum.discounts.map((d, i) => (
              <div key={i} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{d.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {KIND[d.kind]} ・ {d.count}回
                  </p>
                </div>
                <p className="shrink-0 font-bold">-{money(d.amount)}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>取引履歴(新しい順に20件)</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          <ErrorText message={ordersError} />
          {!loading && orders.length === 0 && !ordersError && <p className="py-2 text-sm text-muted-foreground">この期間の取引はありません</p>}
          {orders.map((o) => (
            <OrderRow key={o.id} o={o} />
          ))}
          <Button asChild variant="outline" className="mt-3">
            <Link to={historyTo}>
              <Search className="size-4" /> 取引履歴をすべて見る・検索する
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
