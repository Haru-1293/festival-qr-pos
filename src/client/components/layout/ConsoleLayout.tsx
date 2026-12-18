import { MyLoginQr } from "@/components/MyLoginQr";
import { SiteFooter } from "@/components/SiteFooter";
import { ProfilePrompt } from "@/components/ProfileFields";
import { NotificationBell } from "@/components/NotificationBell";
import { ArrowLeftRight, ChevronsLeft, ChevronsRight, LogOut, Menu, QrCode, type LucideIcon } from "lucide-react";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { ROLE_LABELS } from "@shared/roles";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { LOAD_FAILED_EVENT } from "@/lib/api";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useActiveRole } from "@/lib/activeRole";
import { useActiveShop } from "@/lib/activeShop";
import { heldRoles, isCustomerMe, useAuth } from "@/lib/auth";
import { ROLE_HOME } from "@/lib/roleHome";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { cn } from "@/lib/utils";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** 末尾まで一致したときだけ選択中にする */
  end?: boolean;
}

function NavList({ items, collapsed, onNavigate }: { items: NavItem[]; collapsed: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="メニュー" className="flex flex-col gap-1">
      {items.map((it) => (
        <NavLink
          key={it.to}
          to={it.to}
          end={it.end}
          onClick={onNavigate}
          title={collapsed ? it.label : undefined}
          aria-label={it.label}
          className={({ isActive }) =>
            cn(
              "flex h-11 items-center gap-3 rounded-lg px-3 text-sm font-semibold transition-colors",
              collapsed && "justify-center px-0",
              isActive ? "bg-secondary text-secondary-foreground" : "text-foreground/80 hover:bg-accent",
            )
          }
        >
          <it.icon className="size-5 shrink-0" />
          {!collapsed && <span className="truncate">{it.label}</span>}
        </NavLink>
      ))}
    </nav>
  );
}

/**
 * 管理・店舗・店員・受付の共通レイアウト。左側のメニューは格納でき、格納時はアイコンだけになる。
 * 狭い画面(スマホ)ではメニューを隠し、ヘッダーのボタンで開く。
 */
export function ConsoleLayout({ nav, brand }: { nav: NavItem[]; brand: string }) {
  const { me, logout, settings } = useAuth();
  const [collapsed, setCollapsed] = useLocalStorage("fqp.sidebar.collapsed", false);
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  // 読み込みに失敗した画面は、通信が戻ったとき・タブに戻ったときに自動でもう一度読み込む(手動の再読み込みを要らなくする)
  const [loadFailed, setLoadFailed] = useState(false);
  const [viewKey, setViewKey] = useState(0);
  const reloadView = useCallback(() => {
    setLoadFailed(false);
    setViewKey((k) => k + 1);
  }, []);
  useEffect(() => setLoadFailed(false), [loc.pathname]);
  useEffect(() => {
    const failed = () => setLoadFailed(true);
    const back = () => {
      if (document.visibilityState === "visible") setLoadFailed((f) => (f ? (reloadView(), false) : f));
    };
    window.addEventListener(LOAD_FAILED_EVENT, failed);
    window.addEventListener("online", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener(LOAD_FAILED_EVENT, failed);
      window.removeEventListener("online", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [reloadView]);
  const activeRole = useActiveRole();
  const activeShop = useActiveShop();
  const others = heldRoles(me).filter((r) => r !== activeRole);
  const inMyPage = loc.pathname === "/my" || loc.pathname.startsWith("/my/");
  const current = nav.find((n) => (n.end ? loc.pathname === n.to : loc.pathname === n.to || loc.pathname.startsWith(n.to + "/")));

  const user = me && (
    <div className={cn("flex items-center gap-2 text-xs", collapsed && "hidden")}>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{me.user.nickname}</p>
        <p className="truncate text-muted-foreground">
          {ROLE_LABELS[me.user.role]}
          {activeShop.shop ? ` / ${activeShop.shop.name}` : ""}
        </p>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh">
      <aside
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 flex-col gap-3 border-r border-border bg-card p-2 transition-[width] duration-200 md:flex",
          collapsed ? "w-16" : "w-60",
        )}
      >
        <div className={cn("flex h-12 items-center gap-2 px-1", collapsed && "justify-center")}>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <QrCode className="size-5" />
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight">{brand}</p>
              <p className="truncate text-xs text-muted-foreground">{settings.festivalName}</p>
            </div>
          )}
        </div>
        <div className="flex-1 overflow-y-auto">
          <NavList items={nav} collapsed={collapsed} />
        </div>
        <div className="flex flex-col gap-2 border-t border-border pt-2">
          {user}
          <MyLoginQr>
            {(open) => (
              <button
                onClick={open}
                title="自分のログインQR"
                aria-label="自分のログインQR"
                className={cn("flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-semibold text-foreground/80 hover:bg-accent", collapsed && "justify-center px-0")}
              >
                <QrCode className="size-5 shrink-0" />
                {!collapsed && "自分のログインQR"}
              </button>
            )}
          </MyLoginQr>
          <button
            onClick={() => void logout()}
            title="ログアウト"
            aria-label="ログアウト"
            className={cn("flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-semibold text-foreground/80 hover:bg-accent", collapsed && "justify-center px-0")}
          >
            <LogOut className="size-5 shrink-0" />
            {!collapsed && "ログアウト"}
          </button>
          <button
            onClick={() => setCollapsed(!collapsed)}
            title={collapsed ? "メニューを広げる" : "メニューをたたむ"}
            aria-label={collapsed ? "メニューを広げる" : "メニューをたたむ"}
            aria-expanded={!collapsed}
            className={cn("flex h-10 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent", collapsed && "justify-center px-0")}
          >
            {collapsed ? <ChevronsRight className="size-5" /> : <ChevronsLeft className="size-5" />}
            {!collapsed && "たたむ"}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 bg-primary px-3 text-primary-foreground shadow-sm">
          <button className="rounded-lg p-2 hover:bg-white/15 md:hidden" onClick={() => setDrawer(true)} aria-label="メニューを開く">
            <Menu className="size-6" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-bold leading-tight">{current?.label ?? brand}</p>
            <p className="truncate text-xs opacity-90">
              {activeShop.shop ? `${activeShop.shop.name} ・ ` : ""}
              {settings.festivalName}
            </p>
          </div>
          {me && <span className="hidden max-w-[12rem] truncate text-xs opacity-90 sm:inline">{me.user.nickname}</span>}
          {inMyPage && <NotificationBell />}
          {(others.length > 0 || activeShop.shops.length > 1) && (
            <Popover>
              <PopoverTrigger asChild>
                <button className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-bold hover:bg-white/15" aria-label="使う役割(画面)を切り替える">
                  <ArrowLeftRight className="size-4" />
                  <span className="hidden sm:inline">{others.length > 0 ? "役割・店舗を切り替え" : "店舗を切り替え"}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-1.5 text-foreground">
                <p className="px-2 py-1 text-xs text-muted-foreground">いまは {activeRole ? ROLE_LABELS[activeRole] : ""} の画面です</p>
                {activeShop.shops.length > 1 && (
                  <div className="mb-1 border-b pb-1">
                    <p className="px-2 py-1 text-xs text-muted-foreground">使う店舗</p>
                    {activeShop.shops.map((s) => (
                      <button key={s.id} type="button" onClick={() => activeShop.setShop(s.id)} className={cn("block w-full rounded-md px-2 py-2 text-left text-sm font-medium hover:bg-accent", s.id === activeShop.shop?.id && "bg-accent")}>
                        {s.name}
                        {s.id === activeShop.shop?.id && <span className="ml-2 text-xs text-muted-foreground">使用中</span>}
                      </button>
                    ))}
                  </div>
                )}
                {others.map((r) => (
                  <Link key={r} to={ROLE_HOME[r]} className="block rounded-md px-2 py-2 text-sm font-medium hover:bg-accent">
                    {r === "CUSTOMER" ? "お客様(マイページ)" : ROLE_LABELS[r]}の画面へ
                  </Link>
                ))}
              </PopoverContent>
            </Popover>
          )}
          <MyLoginQr>
            {(open) => (
              <button onClick={open} className="rounded-lg p-2 hover:bg-white/15 md:hidden" aria-label="自分のログインQR">
                <QrCode className="size-5" />
              </button>
            )}
          </MyLoginQr>
          <button onClick={() => void logout()} className="rounded-lg p-2 hover:bg-white/15 md:hidden" aria-label="ログアウト">
            <LogOut className="size-5" />
          </button>
        </header>
        {settings.emergency.on && (
          <div role="alert" className="sticky top-14 z-20 bg-destructive px-4 py-2 text-center text-sm font-bold text-destructive-foreground">
            緊急停止中です{settings.emergency.message ? `:${settings.emergency.message}` : ""}(決済・チャージ・払戻しを止めています)
          </div>
        )}
        {loadFailed && (
          <div role="alert" className="flex flex-wrap items-center justify-center gap-2 bg-warning/20 px-4 py-2 text-center text-sm font-medium">
            一部の読み込みに失敗しました(通信が不安定かもしれません)。
            <button className="rounded-lg bg-card px-3 py-1 font-bold shadow-sm" onClick={reloadView}>
              もう一度読み込む
            </button>
          </div>
        )}
        <main className="mx-auto w-full max-w-[1600px] flex-1 p-3 pb-10 sm:p-5">
          <ErrorBoundary key={`${loc.pathname}:${viewKey}`}>
            <Suspense fallback={<div className="p-8 text-center text-sm text-muted-foreground">読み込み中…</div>}>
              <Outlet key={viewKey} />
              {inMyPage && isCustomerMe(me) && <ProfilePrompt />}
            </Suspense>
          </ErrorBoundary>
        </main>
        <SiteFooter />
      </div>

      <Dialog open={drawer} onOpenChange={setDrawer}>
        <DialogContent
          hideClose
          className="left-0 top-0 h-dvh max-h-dvh w-72 max-w-[85vw] translate-x-0 translate-y-0 justify-start gap-3 rounded-none rounded-r-2xl p-3"
        >
          <DialogTitle className="sr-only">メニュー</DialogTitle>
          <DialogDescription className="sr-only">ページを切り替えます</DialogDescription>
          <div className="flex h-12 items-center gap-2 px-1">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <QrCode className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight">{brand}</p>
              <p className="truncate text-xs text-muted-foreground">{me?.user.nickname}</p>
            </div>
          </div>
          <NavList items={nav} collapsed={false} onNavigate={() => setDrawer(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * 管理ページの本文の幅。ページごとに余白がばらつかないよう、通常のページ(md・lg)は同じ幅(max-w-5xl)にそろえる。
 * レジ・グラフなど画面いっぱいに使いたいページだけ full。
 */
export function Page({ width = "md", children }: { width?: "md" | "lg" | "full"; children: React.ReactNode }) {
  return <div className={cn("mx-auto w-full", width !== "full" && "max-w-5xl")}>{children}</div>;
}
