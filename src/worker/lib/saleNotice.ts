import { formatMoney } from "@shared/currency";
import type { Bindings } from "../env";
import { broadcast } from "./notify";
import { getCurrency } from "./settings";

const jst = (ms: number) => new Date(ms).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * 「お客様に通知する」にした値下げ(セール)が始まったら、全員向けのお知らせ(+プッシュ)を1回だけ送る。
 * 作った直後と、定期実行(cron。開始が先の予約のとき)から呼ばれる。送る前に印をつけるので、重ねて送らない。
 */
export async function processSaleNotices(env: Bindings, now = Date.now(), origin?: string): Promise<number> {
  const db = env.DB;
  const { results } = await db
    .prepare(
      `SELECT c.id, c.name, c.method, c.value, c.ends_at, c.shop_id, c.created_by, s.display_name
         FROM shop_price_cuts c JOIN shops s ON s.id = c.shop_id
        WHERE c.notify = 1 AND c.notified_at IS NULL AND c.status = 'ACTIVE' AND s.status = 'ACTIVE'
          AND (c.starts_at IS NULL OR c.starts_at <= ?) AND (c.ends_at IS NULL OR c.ends_at > ?) LIMIT 5`,
    )
    .bind(now, now)
    .all<{ id: string; name: string; method: "PERCENT" | "FIXED"; value: number; ends_at: number | null; shop_id: string; created_by: string; display_name: string }>();
  if (results.length === 0) return 0;
  const currency = await getCurrency(db);
  let sent = 0;
  for (const c of results) {
    const claimed = await db.prepare("UPDATE shop_price_cuts SET notified_at = ? WHERE id = ? AND notified_at IS NULL").bind(now, c.id).run();
    if ((claimed.meta.changes ?? 0) === 0) continue;
    const off = c.method === "PERCENT" ? `${c.value}%引き` : `${formatMoney(c.value, currency)}引き`;
    await broadcast(env, {
      kind: "SALE",
      shopId: c.shop_id,
      createdBy: c.created_by,
      title: `${c.display_name}: ${c.name}`,
      body: `対象の商品が${off}です。${c.ends_at ? `${jst(c.ends_at)}まで。` : ""}メニューで価格をご確認ください。`,
      url: "/my/shops",
      origin,
      push: true,
    }).catch((e) => console.error("sale notice failed", e instanceof Error ? e.message : e));
    sent++;
  }
  return sent;
}
