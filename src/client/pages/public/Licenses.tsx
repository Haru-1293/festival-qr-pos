import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Input } from "@/components/ui/input";

interface Pkg {
  name: string;
  version: string;
  license: string;
  url: string;
  text: string;
}

/** /licenses: このサービスが使っているオープンソースのライセンス表記(ビルド時に scripts/gen-licenses.mjs が集めたもの) */
export function LicensesPage() {
  const [pkgs, setPkgs] = useState<Pkg[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    import("@/generated/licenses.json").then((m) => setPkgs(m.default as Pkg[])).catch(() => setPkgs([]));
  }, []);
  const shown = useMemo(() => (pkgs ?? []).filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())), [pkgs, q]);
  const kinds = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of pkgs ?? []) m.set(p.license, (m.get(p.license) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [pkgs]);
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-4 px-4 py-6">
      <Link to="/" className="text-sm underline">
        ホームへ
      </Link>
      <h1 className="text-xl font-extrabold">サードパーティライセンス</h1>
      <p className="text-sm text-muted-foreground">このサービスは、次のオープンソースのソフトウェアを利用しています。各ソフトウェアの作者・提供者に感謝します。</p>
      <p className="text-sm text-muted-foreground">
        文字には Noto Sans JP(SIL Open Font License 1.1。Google Fonts から配信)を使っています。
      </p>
      {pkgs && (
        <p className="text-xs text-muted-foreground">
          {pkgs.length}件({kinds.map(([k, n]) => `${k}: ${n}`).join(" / ")})
        </p>
      )}
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で絞り込む" aria-label="名前で絞り込む" />
      {!pkgs && <p className="text-sm text-muted-foreground">読み込み中…</p>}
      <ul className="flex flex-col gap-2">
        {shown.map((p) => (
          <li key={`${p.name}@${p.version}`}>
            <details className="rounded-xl border border-border bg-card p-3 text-sm">
              <summary className="cursor-pointer break-words font-semibold">
                {p.name} <span className="font-normal text-muted-foreground">{p.version} ・ {p.license}</span>
              </summary>
              {p.url && /^https?:\/\//.test(p.url) && (
                <a href={p.url} target="_blank" rel="noreferrer noopener" className="mt-2 block break-all text-xs underline">
                  {p.url}
                </a>
              )}
              <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-2 text-xs">{p.text || `${p.license} License`}</pre>
            </details>
          </li>
        ))}
      </ul>
      <p className="text-center text-xs text-muted-foreground">
        <Link to="/" className="underline">
          ホームへ戻る
        </Link>
      </p>
    </div>
  );
}
