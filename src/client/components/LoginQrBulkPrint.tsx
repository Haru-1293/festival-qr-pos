import { ChevronDown, ChevronRight, Printer } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { UserDto } from "@shared/api";
import { ROLE_LABELS, type Role } from "@shared/roles";
import { PrintSheet } from "@/components/print/PrintSheet";
import { ErrorText } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { api, errorMessage } from "@/lib/api";
import { useActiveRole } from "@/lib/activeRole";
import { useAuth } from "@/lib/auth";
import { useConfirm } from "@/lib/confirm";

interface QrItem {
  userId: string;
  token: string;
  nickname: string;
  loginId: string | null;
  role: Role;
  shopName: string | null;
}

interface Node {
  key: string;
  label: string;
  children?: Node[];
  /** 葉(個人)のときだけ */
  user?: UserDto;
}

const NO_SHOP = "(店舗なし)";
type Grouping = "ROLE" | "SHOP";

/** 種別→店舗→人、または店舗→種別→人 の木を作る */
function buildTree(users: UserDto[], grouping: Grouping): Node[] {
  const leaf = (u: UserDto): Node => ({ key: u.id, label: u.nickname, user: u });
  const byRole = (list: UserDto[], prefix: string): Node[] => {
    const roles = [...new Set(list.map((u) => u.role))];
    return roles.map((r) => ({ key: `${prefix}r:${r}`, label: ROLE_LABELS[r], children: list.filter((u) => u.role === r).map(leaf) }));
  };
  const byShop = (list: UserDto[], prefix: string): Node[] => {
    const shops = [...new Set(list.map((u) => u.shopName ?? NO_SHOP))];
    return shops.map((s) => ({ key: `${prefix}s:${s}`, label: s, children: list.filter((u) => (u.shopName ?? NO_SHOP) === s).map(leaf) }));
  };
  if (grouping === "SHOP") {
    return byShop(users, "").map((n) => ({ ...n, children: byRole(n.children!.map((c) => c.user!), `${n.key}/`).map((rn) => ({ ...rn, children: rn.children })) }));
  }
  return byRole(users, "").map((n) => ({ ...n, children: n.children!.some((c) => c.user!.shopName) ? byShop(n.children!.map((c) => c.user!), `${n.key}/`) : n.children }));
}

function leavesOf(n: Node): string[] {
  return n.children ? n.children.flatMap(leavesOf) : [n.key];
}

/**
 * ログインQRのまとめて印刷。人をチェックボックスで選ぶ。
 * 「店舗ごと」「種別ごと」にまとめて、まとまりのチェックで全員をまとめて選び、開いて個別に外す・足すこともできる。
 */
export function LoginQrBulkPrint({ scope }: { scope: { kind: "ADMIN" } | { kind: "SHOP"; shopId: string } }) {
  const { settings } = useAuth();
  const activeRole = useActiveRole();
  const confirm = useConfirm();
  const [users, setUsers] = useState<UserDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [grouping, setGrouping] = useState<Grouping>("ROLE");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<{ items: QrItem[]; issued: number; skipped: number } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      if (scope.kind === "SHOP") {
        const r = await api<{ staff: UserDto[] }>(`/shops/${scope.shopId}/staff`);
        setUsers(r.staff.filter((u) => u.role !== "ADMIN" && u.role !== "CUSTOMER" && u.status === "ACTIVE" && !(u.role === "SHOP_MANAGER" && activeRole !== "ADMIN")));
        return;
      }
      const all: UserDto[] = [];
      for (const role of ["SHOP_MANAGER", "CLERK", "RECEPTION"] as const) {
        let cursor: string | null = null;
        for (let i = 0; i < 20; i++) {
          const p = new URLSearchParams({ role, limit: "100" });
          if (cursor) p.set("cursor", cursor);
          const r: { users: UserDto[]; next: string | null } = await api(`/admin/users?${p}`);
          all.push(...r.users.filter((u) => u.status === "ACTIVE"));
          cursor = r.next;
          if (!cursor) break;
        }
      }
      setUsers(all);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [scope]);

  const tree = useMemo(() => (users ? buildTree(users, grouping) : []), [users, grouping]);

  const toggle = (n: Node, on: boolean) =>
    setChecked((cur) => {
      const next = new Set(cur);
      for (const k of leavesOf(n)) (on ? next.add(k) : next.delete(k));
      return next;
    });
  const state = (n: Node): boolean | "indeterminate" => {
    const ids = leavesOf(n);
    const c = ids.filter((k) => checked.has(k)).length;
    return c === 0 ? false : c === ids.length ? true : "indeterminate";
  };
  const toggleOpen = (key: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const print = async () => {
    const ids = [...checked];
    if (ids.length === 0) return;
    if (!(await confirm(`${ids.length}人のログインQRを印刷します。\nQRがまだない人には、新しく発行します(その人のログイン中の端末はログアウトされます)。`, { action: "印刷の準備をする" }))) return;
    setBusy(true);
    setError(null);
    try {
      const items: QrItem[] = [];
      let issued = 0;
      let skipped = 0;
      for (let i = 0; i < ids.length; i += 100) {
        const path = scope.kind === "ADMIN" ? "/admin/users/login-qrs" : `/shops/${scope.shopId}/staff/login-qrs`;
        const r = await api<{ items: QrItem[]; issued: number; skipped: number }>(path, { body: { ids: ids.slice(i, i + 100) } });
        items.push(...r.items);
        issued += r.issued;
        skipped += r.skipped;
      }
      setSheet({ items, issued, skipped });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const row = (n: Node, depth: number) => {
    const isLeaf = !n.children;
    const expanded = open.has(n.key);
    return (
      <div key={n.key}>
        <div className="flex items-center gap-2 py-1.5" style={{ paddingLeft: depth * 20 }}>
          {isLeaf ? (
            <span className="size-6 shrink-0" />
          ) : (
            <button type="button" onClick={() => toggleOpen(n.key)} className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-accent" aria-label={expanded ? "たたむ" : "開く"} aria-expanded={expanded}>
              {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            </button>
          )}
          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm">
            <Checkbox checked={state(n)} onCheckedChange={(v) => toggle(n, v === true)} aria-label={n.label} />
            <span className={`truncate ${isLeaf ? "" : "font-semibold"}`}>{n.label}</span>
            {isLeaf && n.user?.loginId && <span className="truncate text-xs text-muted-foreground">{n.user.loginId}</span>}
            {!isLeaf && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {leavesOf(n).filter((k) => checked.has(k)).length} / {leavesOf(n).length}人
              </span>
            )}
          </label>
        </div>
        {!isLeaf && expanded && n.children!.map((c) => row(c, depth + 1))}
      </div>
    );
  };

  const total = users?.length ?? 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Printer className="size-5" /> ログインQRをまとめて印刷
        </CardTitle>
        <CardDescription>
          {scope.kind === "ADMIN" ? "店舗責任者・店員・受付" : "自店舗の店員"}のログインカードを、切り取り線つきで一度に印刷します。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {sheet && (
          <PrintSheet
            kind="LOGIN"
            title="ログインQRのまとめて印刷"
            canEdit={activeRole === "ADMIN"}
            cutLines
            onClose={() => setSheet(null)}
            items={sheet.items.map((i) => ({
              qr: i.token,
              name: i.nickname,
              loginId: i.loginId,
              role: `${ROLE_LABELS[i.role]}用 ログインカード`,
              festival: settings.festivalName,
              shop: i.shopName ?? "",
            }))}
            notice={
              <p className="rounded-xl bg-card p-3 text-sm text-muted-foreground">
                このQRはパスワードと同じです。点線に沿って切り取って、本人に渡してください。
                {sheet.issued > 0 && `${sheet.issued}人は新しく発行しました。`}
                {sheet.skipped > 0 && `${sheet.skipped}人は対象外のため含めていません。`}
              </p>
            }
          />
        )}
        {users === null ? (
          <div>
            <Button variant="outline" onClick={() => void load()}>
              対象の一覧を読み込む
            </Button>
          </div>
        ) : (
          <>
            {scope.kind === "ADMIN" && (
              <div className="flex gap-2 text-sm" role="group" aria-label="まとめ方">
                <Button size="sm" variant={grouping === "ROLE" ? "default" : "outline"} onClick={() => setGrouping("ROLE")}>
                  種別ごと
                </Button>
                <Button size="sm" variant={grouping === "SHOP" ? "default" : "outline"} onClick={() => setGrouping("SHOP")}>
                  店舗ごと
                </Button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Button size="sm" variant="outline" onClick={() => setChecked(new Set(users.map((u) => u.id)))}>
                全員を選ぶ
              </Button>
              <Button size="sm" variant="outline" onClick={() => setChecked(new Set())}>
                選択をすべて外す
              </Button>
              <Button size="sm" variant="outline" onClick={() => setOpen(new Set(tree.flatMap(function all(n): string[] { return n.children ? [n.key, ...n.children.flatMap(all)] : []; })))}>
                すべて開く
              </Button>
              <Button size="sm" variant="outline" onClick={() => setOpen(new Set())}>
                すべてたたむ
              </Button>
            </div>
            <div className="max-h-96 overflow-y-auto rounded-lg border p-2">
              {total === 0 ? <p className="p-2 text-sm text-muted-foreground">対象の人がいません</p> : tree.map((n) => row(n, 0))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={busy || checked.size === 0} onClick={() => void print()}>
                <Printer /> {busy ? "準備中…" : `選んだ${checked.size}人を印刷`}
              </Button>
              <span className="text-xs text-muted-foreground">全{total}人</span>
            </div>
          </>
        )}
        <ErrorText message={error} />
      </CardContent>
    </Card>
  );
}
