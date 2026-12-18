import {
  Ban,
  BarChart3,
  Banknote,
  Boxes,
  History,
  Home,
  UserCog,
  Calculator,
  ChefHat,
  CreditCard,
  HandCoins,
  Layers,
  Package,
  ScanSearch,
  Percent,
  FileText,
  ScrollText,
  Mail,
  Settings,
  Store,
  Tag,
  Ticket,
  Undo2,
  Users,
  UsersRound,
  Wallet,
  Megaphone,
  BellRing,
} from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { lazyRetry } from "@/lib/lazyRetry";
import { useActiveShop } from "@/lib/activeShop";
import { Fragment, Suspense, useEffect, useState, type ReactNode } from "react";
import { isTrackablePath } from "@shared/analytics";
import { loadAnalytics, syncGaIdentity, trackPageView } from "@/lib/analytics";
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { PageSkeleton } from "@/components/ui/skeleton";
import { prefetchScreens } from "@/lib/lazyRetry";
import { ConsoleLayout, Page, type NavItem } from "@/components/layout/ConsoleLayout";
import { RoleGate } from "@/components/layout/RoleGate";
import { AuthProvider, isCustomerMe, useAuth } from "@/lib/auth";
import { ConfirmProvider } from "@/lib/confirm";
import { useOnline } from "@/lib/useOnline";
import { ForgotPasswordPage, PortalLoginPage, RegisterPage, ResetPasswordPage, SetupPage } from "@/pages/AuthPages";

import { LandingPage } from "@/pages/public/Landing";
import { LegacyMenuRedirect, ShopListPage, ShopMenuPage } from "@/pages/public/PublicMenu";

const AdminCash = lazyRetry(() => import("@/pages/admin/AdminCash").then((m) => ({ default: m.AdminCash })));
const AdminRefunds = lazyRetry(() => import("@/pages/admin/AdminRefunds").then((m) => ({ default: m.AdminRefunds })));
const AdminLegal = lazyRetry(() => import("@/pages/admin/AdminLegal").then((m) => ({ default: m.AdminLegal })));
const LicensesPage = lazyRetry(() => import("@/pages/public/Licenses").then((m) => ({ default: m.LicensesPage })));
const LegalPage = lazyRetry(() => import("@/pages/public/LegalPage").then((m) => ({ default: m.LegalPage })));
const AdminSales = lazyRetry(() => import("@/pages/admin/AdminSales").then((m) => ({ default: m.AdminSales })));
const AdminNotices = lazyRetry(() => import("@/pages/admin/AdminNotices").then((m) => ({ default: m.AdminNotices })));
const ShopNews = lazyRetry(() => import("@/pages/shop/ShopNews").then((m) => ({ default: m.ShopNews })));
const AdminMail = lazyRetry(() => import("@/pages/admin/AdminMail").then((m) => ({ default: m.AdminMail })));
const AdminSettings = lazyRetry(() => import("@/pages/admin/AdminSettings").then((m) => ({ default: m.AdminSettings })));
const AdminShopDetail = lazyRetry(() => import("@/pages/admin/AdminShopDetail").then((m) => ({ default: m.AdminShopDetail })));
const AdminShops = lazyRetry(() => import("@/pages/admin/AdminShops").then((m) => ({ default: m.AdminShops })));
const AdminUsers = lazyRetry(() => import("@/pages/admin/AdminUsers").then((m) => ({ default: m.AdminUsers })));
const AuditLog = lazyRetry(() => import("@/pages/admin/AuditLog").then((m) => ({ default: m.AuditLog })));
const CardManager = lazyRetry(() => import("@/pages/admin/CardManager").then((m) => ({ default: m.CardManager })));
const DiscountManager = lazyRetry(() => import("@/pages/admin/DiscountManager").then((m) => ({ default: m.DiscountManager })));
const CallBoardPage = lazyRetry(() => import("@/pages/display/CallBoard").then((m) => ({ default: m.CallBoardPage })));
const CustomerHistory = lazyRetry(() => import("@/pages/my/CustomerHome").then((m) => ({ default: m.CustomerHistory })));
const CustomerShops = lazyRetry(() => import("@/pages/my/CustomerShops").then((m) => ({ default: m.CustomerShops })));
const CustomerShopMenu = lazyRetry(() => import("@/pages/my/CustomerShops").then((m) => ({ default: m.CustomerShopMenu })));
const CustomerAccount = lazyRetry(() => import("@/pages/my/CustomerHome").then((m) => ({ default: m.CustomerAccount })));
const Notifications = lazyRetry(() => import("@/pages/my/Notifications").then((m) => ({ default: m.Notifications })));
const NotificationSettings = lazyRetry(() => import("@/pages/my/Notifications").then((m) => ({ default: m.NotificationSettings })));
const CustomerHome = lazyRetry(() => import("@/pages/my/CustomerHome").then((m) => ({ default: m.CustomerHome })));
const BalanceInquiry = lazyRetry(() => import("@/pages/balance/BalanceInquiry").then((m) => ({ default: m.BalanceInquiry })));
const PosCatalog = lazyRetry(() => import("@/pages/pos/PosCatalog").then((m) => ({ default: m.PosCatalog })));
import { PlaceGate } from "@/pages/reception/PlaceGate";
const CashPanel = lazyRetry(() => import("@/pages/reception/CashPanel").then((m) => ({ default: m.CashPanel })));
const ChargePanel = lazyRetry(() => import("@/pages/reception/ChargePanel").then((m) => ({ default: m.ChargePanel })));
const OrderCancel = lazyRetry(() => import("@/pages/shop/OrderCancel").then((m) => ({ default: m.OrderCancel })));
const OrdersBoard = lazyRetry(() => import("@/pages/shop/OrdersBoard").then((m) => ({ default: m.OrdersBoard })));
const PriceCutManager = lazyRetry(() => import("@/pages/shop/PriceCutManager").then((m) => ({ default: m.PriceCutManager })));
const ProductManager = lazyRetry(() => import("@/pages/shop/ProductManager").then((m) => ({ default: m.ProductManager })));
const RefundManager = lazyRetry(() => import("@/pages/shop/RefundManager").then((m) => ({ default: m.RefundManager })));
const SetManager = lazyRetry(() => import("@/pages/shop/SetManager").then((m) => ({ default: m.SetManager })));
const ShopCoupons = lazyRetry(() => import("@/pages/shop/ShopCoupons").then((m) => ({ default: m.ShopCoupons })));
const AdminOrderHistory = lazyRetry(() => import("@/pages/shop/OrderHistory").then((m) => ({ default: m.AdminOrderHistory })));
const OrderHistory = lazyRetry(() => import("@/pages/shop/OrderHistory").then((m) => ({ default: m.OrderHistory })));
const ShopDetailView = lazyRetry(() => import("@/pages/shop/ShopDetailView").then((m) => ({ default: m.ShopDetailView })));
const ShopSettings = lazyRetry(() => import("@/pages/shop/ShopSettings").then((m) => ({ default: m.ShopSettings })));
const StaffManager = lazyRetry(() => import("@/pages/shop/StaffManager").then((m) => ({ default: m.StaffManager })));
const StockView = lazyRetry(() => import("@/pages/shop/StockView").then((m) => ({ default: m.StockView })));

/** 端末が回線に届いていないときの表示(ログイン画面を含むすべての画面の上に出る) */
function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="sticky top-0 z-30 bg-amber-400 px-4 py-2 text-center text-sm font-bold text-black">
      通信できません。画面とカートはそのまま使えますが、決済・チャージは電波が戻るまでできません
    </div>
  );
}

const CUSTOMER_NAV: NavItem[] = [
  { to: "/my", label: "ホーム", icon: Home, end: true },
  { to: "/my/shops", label: "店舗・メニュー", icon: Store },
  { to: "/my/history", label: "利用履歴", icon: History },
  { to: "/my/notification-settings", label: "通知設定", icon: BellRing },
  { to: "/my/account", label: "アカウント", icon: UserCog },
];
const ADMIN_NAV: NavItem[] = [
  { to: "/admin", label: "売上", icon: BarChart3, end: true },
  { to: "/admin/shops", label: "店舗", icon: Store },
  { to: "/admin/users", label: "スタッフ・利用者", icon: Users },
  { to: "/admin/cards", label: "カード", icon: CreditCard },
  { to: "/admin/refunds", label: "返金", icon: Undo2 },
  { to: "/admin/discounts", label: "割引", icon: Percent },
  { to: "/admin/balance", label: "残高照会", icon: ScanSearch },
  { to: "/admin/cash", label: "現金", icon: Banknote },
  { to: "/admin/audit", label: "監査ログ", icon: ScrollText },
  { to: "/admin/legal", label: "規約", icon: FileText },
  { to: "/admin/notices", label: "お知らせ", icon: Megaphone },
  { to: "/admin/mail", label: "メール", icon: Mail },
  { to: "/admin/settings", label: "設定", icon: Settings },
];
const SHOP_NAV: NavItem[] = [
  { to: "/manager", label: "売上", icon: BarChart3, end: true },
  { to: "/manager/history", label: "取引履歴", icon: History },
  { to: "/manager/register", label: "レジ", icon: Calculator },
  { to: "/manager/orders", label: "注文ステータス", icon: ChefHat },
  { to: "/manager/cancel", label: "注文取消し", icon: Ban },
  { to: "/manager/products", label: "商品", icon: Package },
  { to: "/manager/sets", label: "セット", icon: Layers },
  { to: "/manager/price-cuts", label: "値下げ", icon: Tag },
  { to: "/manager/news", label: "お知らせ", icon: Megaphone },
  { to: "/manager/coupons", label: "クーポン", icon: Ticket },
  { to: "/manager/refunds", label: "返金", icon: Undo2 },
  { to: "/manager/balance", label: "残高照会", icon: ScanSearch },
  { to: "/manager/staff", label: "スタッフ", icon: UsersRound },
  { to: "/manager/settings", label: "店舗設定", icon: Settings },
];
const CLERK_NAV: NavItem[] = [
  { to: "/clerk", label: "レジ", icon: Calculator, end: true },
  { to: "/clerk/orders", label: "注文ステータス", icon: ChefHat },
  { to: "/clerk/history", label: "取引履歴", icon: History },
  { to: "/clerk/cancel", label: "注文取消し", icon: Ban },
  { to: "/clerk/stock", label: "在庫", icon: Boxes },
  { to: "/clerk/balance", label: "残高照会", icon: ScanSearch },
];
const RECEPTION_NAV: NavItem[] = [
  { to: "/reception", label: "チャージ・払い戻し", icon: HandCoins, end: true },
  { to: "/reception/balance", label: "残高照会", icon: ScanSearch },
  { to: "/reception/cash", label: "現金", icon: Wallet },
];

/** 自店舗のIDを渡して中身を出す(店舗責任者・店員のページ用) */
function WithShop({ children }: { children: (shopId: string) => ReactNode }) {
  const { shop } = useActiveShop();
  if (!shop) return <p className="p-6 text-center text-sm text-muted-foreground">店舗が割り当てられていません。運営にお問い合わせください</p>;
  // 店舗を切り替えたら、画面の状態を作り直す
  return <Fragment key={shop.id}>{children(shop.id)}</Fragment>;
}

/** 受付の画面。お客様の対応中の状態を失わないよう、チャージ・払い戻しの画面は切り替えても保持する */
function ReceptionPages() {
  const { pathname } = useLocation();
  const [refreshKey, setRefreshKey] = useState(0);
  const onCash = pathname.startsWith("/reception/cash");
  const onBalance = pathname.startsWith("/reception/balance");
  return (
    <Page width="md">
      {/* メニューを開かなくても切り替えられるタブ(スマホ・タブレットの受付用) */}
      <nav className="mb-3 grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" aria-label="受付の画面">
        {RECEPTION_NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) => cn("flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm font-bold", isActive ? "bg-card text-primary shadow-sm" : "text-muted-foreground")}
          >
            <n.icon className="size-4 shrink-0" />
            <span className="truncate">{n.label.split("・")[0]}</span>
          </NavLink>
        ))}
      </nav>
      <PlaceGate>
      <div className={onCash || onBalance ? "hidden" : ""}>
        <ChargePanel onChanged={() => setRefreshKey((k) => k + 1)} />
      </div>
      {onBalance && <BalanceInquiry />}
      {onCash && <CashPanel refreshKey={refreshKey} onChanged={() => setRefreshKey((k) => k + 1)} />}
      </PlaceGate>
    </Page>
  );
}

/** 画面(タブ)を切り替えたら、先頭へ移る */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  return null;
}

/** ログインできたら、ほかの画面のファイルを、ひまな時間に先読みする(タブを切り替えたときの待ち時間を減らす) */
function PrefetchScreens() {
  const { me } = useAuth();
  useEffect(() => {
    if (me) prefetchScreens();
  }, [me]);
  return null;
}

/** GA4 / GTM(管理者が設定したときだけ)。お客様向けの画面の移動を計測する */
function Analytics() {
  const { pathname } = useLocation();
  const { settings } = useAuth();
  const { me } = useAuth();
  const { ga4Id, gtmId, currency } = settings.analytics;
  const customerId = me && isCustomerMe(me) ? me.user.id : null;
  useEffect(() => {
    const ids = { ga4Id, gtmId, currency };
    loadAnalytics(ids, pathname);
    // タイトルが画面に合うのを待ってから送る
    const t = window.setTimeout(() => trackPageView(ids, pathname), 300);
    // ログイン中のお客様は、GA の cookie ができたあとに、クライアントIDを控える(店頭の購入と結びつけるため)
    const timers = customerId && isTrackablePath(pathname) ? [1500, 6000].map((ms) => window.setTimeout(syncGaIdentity, ms)) : [];
    return () => {
      window.clearTimeout(t);
      timers.forEach((x) => window.clearTimeout(x));
    };
  }, [pathname, ga4Id, gtmId, currency, customerId]);
  return null;
}

export default function App() {
  return (
    <AuthProvider>
      <ConfirmProvider>
        <BrowserRouter>
          <ScrollToTop />
          <Analytics />
          <PrefetchScreens />
          <OfflineBanner />
          <ErrorBoundary>
          <Suspense fallback={<PageSkeleton />}>
            <Routes>
              {/* 訪問者・お客様 */}
              <Route path="/" element={<LandingPage />} />
              <Route path="/shop" element={<ShopListPage />} />
              <Route path="/shop/login" element={<Navigate to="/manager/login" replace />} />
              <Route path="/shop/:code" element={<ShopMenuPage />} />
              <Route path="/menu" element={<LegacyMenuRedirect />} />
              <Route path="/menu/:shopId" element={<LegacyMenuRedirect />} />
              <Route path="/login" element={<PortalLoginPage portal="customer" />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/admin/forgot-password" element={<ForgotPasswordPage admin />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/licenses" element={<LicensesPage />} />
              <Route path="/terms" element={<LegalPage kind="TERMS" />} />
              <Route path="/privacy" element={<LegalPage kind="PRIVACY" />} />
              <Route path="/setup" element={<SetupPage />} />
              <Route path="/board/:shopId" element={<CallBoardPage />} />
              <Route
                path="/my"
                element={
                  <RoleGate roles={["CUSTOMER"]} loginPath="/login" customerAlso>
                    <ConsoleLayout nav={CUSTOMER_NAV} brand="マイページ" />
                  </RoleGate>
                }
              >
                <Route index element={<CustomerHome />} />
                <Route path="shops" element={<CustomerShops />} />
                <Route path="shops/:code" element={<CustomerShopMenu />} />
                <Route path="history" element={<CustomerHistory />} />
                <Route path="notifications" element={<Notifications />} />
                <Route path="notification-settings" element={<NotificationSettings />} />
                <Route path="account" element={<CustomerAccount />} />
              </Route>

              {/* 全体管理者 */}
              <Route path="/admin/login" element={<PortalLoginPage portal="admin" />} />
              <Route
                path="/admin"
                element={
                  <RoleGate roles={["ADMIN"]} loginPath="/admin/login">
                    <ConsoleLayout nav={ADMIN_NAV} brand="全体管理" />
                  </RoleGate>
                }
              >
                <Route index element={<AdminSales />} />
                <Route
                  path="shops/:shopId/history"
                  element={
                    <Page width="lg">
                      <AdminOrderHistory />
                    </Page>
                  }
                />
                <Route
                  path="shops/:shopId"
                  element={
                    <Page width="lg">
                      <AdminShopDetail />
                    </Page>
                  }
                />
                <Route
                  path="shops"
                  element={
                    <Page>
                      <AdminShops />
                    </Page>
                  }
                />
                <Route
                  path="users"
                  element={
                    <Page width="lg">
                      <AdminUsers />
                    </Page>
                  }
                />
                <Route
                  path="cards"
                  element={
                    <Page>
                      <CardManager />
                    </Page>
                  }
                />
                <Route
                  path="refunds"
                  element={
                    <Page>
                      <AdminRefunds />
                    </Page>
                  }
                />
                <Route
                  path="discounts"
                  element={
                    <Page>
                      <DiscountManager />
                    </Page>
                  }
                />
                <Route
                  path="balance"
                  element={
                    <Page>
                      <BalanceInquiry />
                    </Page>
                  }
                />
                <Route
                  path="cash"
                  element={
                    <Page>
                      <AdminCash />
                    </Page>
                  }
                />
                <Route
                  path="audit"
                  element={
                    <Page width="lg">
                      <AuditLog />
                    </Page>
                  }
                />
                <Route
                  path="legal"
                  element={
                    <Page>
                      <AdminLegal />
                    </Page>
                  }
                />
                <Route path="notices" element={<Page><AdminNotices /></Page>} />
                <Route
                  path="mail"
                  element={
                    <Page>
                      <AdminMail />
                    </Page>
                  }
                />
                <Route
                  path="settings"
                  element={
                    <Page>
                      <AdminSettings />
                    </Page>
                  }
                />
              </Route>

              {/* 店舗責任者(レジも使える) */}
              <Route path="/manager/login" element={<PortalLoginPage portal="shop" />} />
              <Route
                path="/manager"
                element={
                  <RoleGate roles={["SHOP_MANAGER"]} loginPath="/manager/login">
                    <ConsoleLayout nav={SHOP_NAV} brand="店舗管理" />
                  </RoleGate>
                }
              >
                <Route
                  index
                  element={
                    <WithShop>
                      {(id) => (
                        <Page width="lg">
                          <ShopDetailView shopId={id} historyTo="/manager/history" />
                        </Page>
                      )}
                    </WithShop>
                  }
                />
                <Route
                  path="coupons"
                  element={
                    <WithShop>
                      {(id) => (
                        <Page width="lg">
                          <ShopCoupons shopId={id} />
                        </Page>
                      )}
                    </WithShop>
                  }
                />
                <Route path="history" element={<WithShop>{(id) => <Page width="lg"><OrderHistory shopId={id} /></Page>}</WithShop>} />
                <Route path="register" element={<WithShop>{(id) => <PosCatalog shopId={id} />}</WithShop>} />
                <Route path="orders" element={<WithShop>{(id) => <OrdersBoard shopId={id} />}</WithShop>} />
                <Route path="cancel" element={<WithShop>{(id) => <OrderCancel shopId={id} />}</WithShop>} />
                <Route
                  path="balance"
                  element={
                    <Page>
                      <BalanceInquiry />
                    </Page>
                  }
                />
                <Route
                  path="products"
                  element={
                    <WithShop>
                      {(id) => (
                        <Page>
                          <ProductManager shopId={id} />
                        </Page>
                      )}
                    </WithShop>
                  }
                />
                <Route
                  path="sets"
                  element={
                    <WithShop>
                      {(id) => (
                        <Page>
                          <SetManager shopId={id} />
                        </Page>
                      )}
                    </WithShop>
                  }
                />
                <Route path="news" element={<WithShop>{(id) => <Page><ShopNews shopId={id} /></Page>}</WithShop>} />
                <Route
                  path="price-cuts"
                  element={
                    <WithShop>
                      {(id) => (
                        <Page>
                          <PriceCutManager shopId={id} />
                        </Page>
                      )}
                    </WithShop>
                  }
                />
                <Route
                  path="refunds"
                  element={
                    <WithShop>
                      {(id) => (
                        <Page>
                          <RefundManager shopId={id} />
                        </Page>
                      )}
                    </WithShop>
                  }
                />
                <Route
                  path="staff"
                  element={
                    <WithShop>
                      {(id) => (
                        <Page>
                          <StaffManager shopId={id} />
                        </Page>
                      )}
                    </WithShop>
                  }
                />
                <Route
                  path="settings"
                  element={
                    <WithShop>
                      {(id) => (
                        <Page>
                          <ShopSettings shopId={id} />
                        </Page>
                      )}
                    </WithShop>
                  }
                />
              </Route>

              {/* 店員 */}
              <Route path="/clerk/login" element={<PortalLoginPage portal="clerk" />} />
              <Route
                path="/clerk"
                element={
                  <RoleGate roles={["CLERK"]} loginPath="/clerk/login">
                    <ConsoleLayout nav={CLERK_NAV} brand="レジ" />
                  </RoleGate>
                }
              >
                <Route index element={<WithShop>{(id) => <PosCatalog shopId={id} />}</WithShop>} />
                <Route path="history" element={<WithShop>{(id) => <Page width="lg"><OrderHistory shopId={id} /></Page>}</WithShop>} />
                <Route path="orders" element={<WithShop>{(id) => <OrdersBoard shopId={id} />}</WithShop>} />
                <Route path="cancel" element={<WithShop>{(id) => <OrderCancel shopId={id} />}</WithShop>} />
                <Route
                  path="balance"
                  element={
                    <Page>
                      <BalanceInquiry />
                    </Page>
                  }
                />
                <Route
                  path="stock"
                  element={
                    <WithShop>
                      {(id) => (
                        <Page>
                          <StockView shopId={id} />
                        </Page>
                      )}
                    </WithShop>
                  }
                />
              </Route>

              {/* 受付 */}
              <Route path="/reception/login" element={<PortalLoginPage portal="reception" />} />
              <Route
                path="/reception"
                element={
                  <RoleGate roles={["RECEPTION"]} loginPath="/reception/login">
                    <ConsoleLayout nav={RECEPTION_NAV} brand="受付" />
                  </RoleGate>
                }
              >
                <Route index element={<ReceptionPages />} />
                <Route path="*" element={<ReceptionPages />} />
              </Route>

              {/* 旧アドレス */}
              <Route path="/qr-login" element={<Navigate to="/clerk/login" replace />} />
              <Route path="/reception-login" element={<Navigate to="/reception/login" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
          </ErrorBoundary>
        </BrowserRouter>
      </ConfirmProvider>
    </AuthProvider>
  );
}
