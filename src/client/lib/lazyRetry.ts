import { lazy, type ComponentType } from "react";

const RELOAD_KEY = "chunk.reloadedAt";

// 画面を切り替える前に、ほかの画面のファイルを先に読んでおく(切り替えが速くなる)ための一覧
const loaders: (() => Promise<unknown>)[] = [];
let prefetched = false;

/** 画面のファイルを、通信と描画の邪魔にならないよう、ひまな時間に少しずつ先読みする(失敗しても何もしない) */
export function prefetchScreens() {
  if (prefetched) return;
  prefetched = true;
  const idle = (fn: () => void) => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(fn, { timeout: 3000 });
    else setTimeout(fn, 1500);
  };
  let i = 0;
  const next = () => {
    const l = loaders[i++];
    if (!l) return;
    void l().catch(() => undefined).finally(() => idle(next));
  };
  idle(next);
}

/**
 * lazy() の読み込み失敗(電波の切れ目、デプロイ直後で古い画面のファイルが消えている、など)に強いもの。
 * ブラウザは一度失敗した読み込みを覚えていて、同じページのまま読み直しても成功しないので、
 * 失敗したら、1回だけ自動でページを再読み込みする(30秒以内に2回目は行わない)。
 * それでも駄目なら ErrorBoundary が「再読み込み」ボタンつきで知らせる。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyRetry<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  loaders.push(load);
  return lazy(async () => {
    try {
      return await load();
    } catch (e) {
      try {
        const at = Number(sessionStorage.getItem(RELOAD_KEY) ?? "0");
        if (Date.now() - at > 30_000) {
          sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return await new Promise<never>(() => undefined); // 再読み込みされるまで待つ
        }
      } catch {
        /* sessionStorage が使えなければ、そのまま失敗として扱う */
      }
      throw e;
    }
  });
}
