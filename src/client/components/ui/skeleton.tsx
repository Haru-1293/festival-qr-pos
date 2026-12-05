import { cn } from "@/lib/utils";

/** 読み込み中の、グレーの目印(中身の形に近づけて、画面が飛ばないようにする) */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn("block animate-pulse rounded-lg bg-muted", className)} />;
}

/** 画面ひとつぶんの読み込み中表示(見出し+カード数枚)。画面の切り替え中・データ取得前に出す */
export function PageSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label="読み込み中" className="flex flex-col gap-4 p-1">
      <Skeleton className="h-7 w-40" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-sm">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ))}
    </div>
  );
}
