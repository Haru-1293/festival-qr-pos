import type { Bindings } from "../env";

/**
 * 裏方の仕事(プッシュの続き・セール開始のお知らせ・規約更新メール)を、Cloudflare Queues で動かす。
 * 「毎分cronで空振りする」代わりに、やることがあるときだけメッセージを1通出して起こす(遅延つき)。
 * 各メッセージは「その種類の処理を、いま1回まわす」だけの合図で、処理そのものは冪等(印をつけてから送る)。
 * メッセージが失われても、1時間ごとの保険のcronが同じ処理を呼び、次の合図も出し直す。
 */
export type JobType = "push" | "sale" | "legal";
export interface JobMsg {
  type: JobType;
  /** プッシュのリンク元(続きの送信でも使う) */
  origin?: string;
  /** 連続で続けた回数(暴走防止) */
  hop?: number;
}

/** Queues の遅延の上限(12時間)。それより先は、起きたときにもう一度遅らせる */
export const MAX_DELAY_MS = 12 * 3600_000;

/**
 * 合図を1通出す。delayMs 後に処理される。出せなくても(無料枠の上限・障害・キュー未設定)例外にしない。
 * そのときは、1時間ごとの保険のcronが拾う。戻り値: 出せたか。
 */
export async function enqueue(env: Pick<Bindings, "JOBS">, msg: JobMsg, delayMs = 0): Promise<boolean> {
  if (!env.JOBS) return false;
  try {
    const delaySeconds = Math.min(Math.max(0, Math.ceil(delayMs / 1000)), MAX_DELAY_MS / 1000);
    await env.JOBS.send(msg, delaySeconds > 0 ? { delaySeconds } : undefined);
    return true;
  } catch (e) {
    console.error("queue send failed (保険のcronが代わりに動きます)", e instanceof Error ? e.message : e);
    return false;
  }
}
