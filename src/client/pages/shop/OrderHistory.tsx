import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { ShopOrderRow } from "@shared/api";
import { OrderRow } from "@/components/OrderRow";
import { SendMessageDialog } from "@/components/SendMessageDialog";
import { PeriodPicker, periodQuery, type Period } from "@/components/PeriodPicker";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, errorMessage } from "@/lib/api";

interface Cursor {
  before: number;
  beforeId: string;
}
const ANY = "any";

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-[9rem] flex-col gap-1 text-xs text-muted-foreground">
      {label}
      {children}
    </div>
  );
}

/** 取引履歴の検索ページ(店舗ごと。店員・店舗責任者・全体管理者)。商品・クーポンの使用・日時などで絞り込む */
export function OrderHistory({ shopId }: { shopId: string }) {
  const [period, setPeriod] = useState<Period>({});
  const [item, setItem] = useState(ANY);
  const [coupon, setCoupon] = useState(ANY);
  const [source, setSource] = useState(ANY);
  const [refund, setRefund] = useState(ANY);
  const [orderNo, setOrderNo] = useState("");
  const [options, setOptions] = useState<{ products: { id: string; name: string }[]; sets: { id: string; name: string }[] }>({ products: [], sets: [] });
  const [orders, setOrders] = useState<ShopOrderRow[]>([]);
  const [next, setNext] = useState<Cursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<ShopOrderRow | null>(null);

  useEffect(() => {
    api<typeof options>(`/reports/shops/${shopId}/order-history/options`).then(setOptions).catch(() => undefined);
  }, [shopId]);

  const query = useCallback(
    (cur?: Cursor) => {
      const q = new URLSearchParams(periodQuery(period).replace(/^\?/, ""));
      q.set("limit", "30");
      if (item.startsWith("p:")) q.set("productId", item.slice(2));
      if (item.startsWith("s:")) q.set("setId", item.slice(2));
      if (coupon !== ANY) q.set("coupon", coupon);
      if (source !== ANY) q.set("source", source);
      if (refund !== ANY) q.set("refund", refund);
      if (orderNo.trim()) q.set("orderNo", orderNo.trim());
      if (cur) {
        q.set("before", String(cur.before));
        q.set("beforeId", cur.beforeId);
      }
      return q.toString();
    },
    [period, item, coupon, source, refund, orderNo],
  );

  const load = useCallback(
    async (cur?: Cursor) => {
      setLoading(true);
      setError(null);
      try {
        const r = await api<{ orders: ShopOrderRow[]; next: Cursor | null }>(`/reports/shops/${shopId}/order-history?${query(cur)}`);
        setOrders((o) => (cur ? [...o, ...r.orders] : r.orders));
        setNext(r.next);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [shopId, query],
  );
  // 条件を変えたら、先頭から検索し直す(文字入力は少し待ってから)
  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  const reset = () => {
    setItem(ANY);
    setCoupon(ANY);
    setSource(ANY);
    setRefund(ANY);
    setOrderNo("");
  };

  return (
    <div className="flex flex-col gap-4">
      <SendMessageDialog shopId={shopId} orderId={msg?.id ?? null} label={msg ? `#${msg.orderNo}` : undefined} onClose={() => setMsg(null)} />
      <Card>
        <CardHeader>
          <CardTitle>取引履歴</CardTitle>
          <CardDescription>条件を組み合わせて絞り込めます。新しい順に表示します。</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <PeriodPicker onChange={setPeriod} withTime />
          <div className="flex flex-wrap items-end gap-3">
            <Filter label="商品・セット">
              <Select value={item} onValueChange={setItem}>
                <SelectTrigger className="h-10 w-56" aria-label="商品・セット">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={ANY}>すべて</SelectItem>
                  {options.products.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>商品(セットの内訳に含まれる分も)</SelectLabel>
                      {options.products.map((p) => (
                        <SelectItem key={p.id} value={`p:${p.id}`}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                  {options.sets.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>セット</SelectLabel>
                      {options.sets.map((p) => (
                        <SelectItem key={p.id} value={`s:${p.id}`}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
            </Filter>
            <Filter label="クーポンの使用">
              <Select value={coupon} onValueChange={setCoupon}>
                <SelectTrigger className="h-10 w-36" aria-label="クーポンの使用">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>指定なし</SelectItem>
                  <SelectItem value="with">使用あり</SelectItem>
                  <SelectItem value="without">使用なし</SelectItem>
                </SelectContent>
              </Select>
            </Filter>
            <Filter label="支払い">
              <Select value={source} onValueChange={setSource}>
                <SelectTrigger className="h-10 w-36" aria-label="支払い">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>指定なし</SelectItem>
                  <SelectItem value="PHONE">スマホQR</SelectItem>
                  <SelectItem value="CARD">カード</SelectItem>
                </SelectContent>
              </Select>
            </Filter>
            <Filter label="返金">
              <Select value={refund} onValueChange={setRefund}>
                <SelectTrigger className="h-10 w-36" aria-label="返金">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>指定なし</SelectItem>
                  <SelectItem value="with">返金あり</SelectItem>
                  <SelectItem value="without">返金なし</SelectItem>
                </SelectContent>
              </Select>
            </Filter>
            <Filter label="注文番号">
              <Input className="h-10 w-32" value={orderNo} onChange={(e) => setOrderNo(e.target.value)} placeholder="例: 12" aria-label="注文番号" />
            </Filter>
            <Button variant="ghost" size="sm" onClick={reset}>
              条件をクリア
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col divide-y divide-border pt-4">
          <ErrorText message={error} />
          {loading && orders.length === 0 && (
            <div className="flex animate-pulse flex-col gap-3 py-2" aria-busy="true" aria-label="読み込み中">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className="h-10 rounded bg-muted" />
              ))}
            </div>
          )}
          {!loading && orders.length === 0 && !error && <p className="py-2 text-sm text-muted-foreground">条件に合う取引はありません</p>}
          {orders.map((o) => (
            <OrderRow key={o.id} o={o} onMessage={setMsg} />
          ))}
          {next && (
            <Button variant="outline" className="mt-3" disabled={loading} onClick={() => void load(next)}>
              {loading ? "読み込み中…" : "さらに表示"}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** 全体管理者: 店舗を指定して取引履歴を見る(/admin/shops/:shopId/history) */
export function AdminOrderHistory() {
  const { shopId = "" } = useParams();
  return (
    <div className="flex flex-col gap-3">
      <Button asChild variant="ghost" size="sm" className="self-start">
        <Link to={`/admin/shops/${shopId}`}>
          <ArrowLeft className="size-4" /> 店舗ページ
        </Link>
      </Button>
      <OrderHistory shopId={shopId} />
    </div>
  );
}
