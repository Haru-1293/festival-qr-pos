import { Page } from "@/components/layout/ConsoleLayout";
import { ShopListContent, ShopMenuContent } from "@/pages/public/PublicMenu";

/** マイページの「店舗・メニュー」(/my/shops)。/shop と同じ、店舗の一覧 */
export function CustomerShops() {
  return (
    <Page>
      <ShopListContent base="/my/shops" />
    </Page>
  );
}

/** /my/shops/店舗コード: 1店舗のメニュー(/shop/店舗コード と同じ) */
export function CustomerShopMenu() {
  return (
    <Page>
      <ShopMenuContent base="/my/shops" />
    </Page>
  );
}
