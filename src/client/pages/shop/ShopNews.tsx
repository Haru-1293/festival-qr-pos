import { NewsComposer } from "@/components/NewsComposer";

/** 店舗責任者から、お客様全員へのお知らせ(新商品・営業時間など) */
export function ShopNews({ shopId }: { shopId: string }) {
  return <NewsComposer base={`/notices/shops/${shopId}/news`} heading="店舗からのお知らせ" description="お客様全員の通知一覧に載ります。送りすぎを防ぐため、1時間に5件までです。" />;
}
