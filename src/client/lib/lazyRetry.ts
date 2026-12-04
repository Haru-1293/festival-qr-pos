import { lazy, type ComponentType } from "react";

const RELOAD_KEY = "chunk.reloadedAt";

/**
 * lazy() の読み込み失敗(電波の切れ目、デプロイ直後で古い画面のファイルが消えている、など)に強いもの。
 * ブラウザは一度失敗した読み込みを覚えていて、同じページのまま読み直しても成功しないので、
 * 失敗したら、1回だけ自動でページを再読み込みする(30秒以内に2回目は行わない)。
 * それでも駄目なら ErrorBoundary が「再読み込み」ボタンつきで知らせる。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyRetry<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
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
