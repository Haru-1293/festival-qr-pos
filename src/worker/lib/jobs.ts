import type { Bindings } from "../env";
import { processLegalNotices } from "./legalNotice";
import { processPushQueue } from "./notify";
import { enqueue, MAX_DELAY_MS, type JobMsg, type JobType } from "./queue";
import { processSaleNotices } from "./saleNotice";

/** 続けて処理する回数の上限(異常時に延々とまわらないように) */
const MAX_HOPS = 2000;
const PUSH_RETRY_MS = 5_000;

/** その種類の処理を1回まわし、まだ仕事が残っていれば次の合図を(必要なら遅延つきで)出す */
export async function runJob(env: Bindings, type: JobType, origin?: string, hop = 0, now = Date.now()): Promise<void> {
  const db = env.DB;
  const next = (delayMs: number) => (hop + 1 <= MAX_HOPS ? enqueue(env, { type, origin, hop: hop + 1 }, Math.min(delayMs, MAX_DELAY_MS)) : Promise.resolve(false));

  if (type === "push") {
    await processPushQueue(env, now);
    // 送りきれていないお知らせがあれば続きを(外部通信の上限のため、1回につき1まとまり)
    const left = await db.prepare("SELECT 1 AS x FROM announcements WHERE push_done = 0 AND created_at > ? LIMIT 1").bind(now - 2 * 86_400_000).first();
    if (left) await next(PUSH_RETRY_MS);
    return;
  }

  if (type === "sale") {
    await processSaleNotices(env, now, origin);
    // まだ始まっていない予約があれば、いちばん近い開始時刻に起きる
    const nx = await db
      .prepare("SELECT MIN(starts_at) AS t FROM shop_price_cuts WHERE notify = 1 AND notified_at IS NULL AND status = 'ACTIVE' AND starts_at > ?")
      .bind(now)
      .first<{ t: number | null }>();
    if (nx?.t) await next(nx.t - now + 500);
    else {
      // 開始済みなのに送れていないもの(障害からの復帰)があれば、すぐもう一度
      const due = await db
        .prepare("SELECT 1 AS x FROM shop_price_cuts WHERE notify = 1 AND notified_at IS NULL AND status = 'ACTIVE' AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?) LIMIT 1")
        .bind(now, now)
        .first();
      if (due) await next(30_000);
    }
    return;
  }

  // legal
  const r = await processLegalNotices(env, now);
  const busy = await db.prepare("SELECT 1 AS x FROM legal_notices WHERE status = 'SENDING' AND send_at <= ? LIMIT 1").bind(now).first();
  if (busy || r.processed > 0) return void (await next(1_000));
  const nx = await db.prepare("SELECT MIN(send_at) AS t FROM legal_notices WHERE status = 'PENDING'").first<{ t: number | null }>();
  if (nx?.t) await next(Math.max(1_000, nx.t - now + 500));
}

/** Queues のコンシューマ。失敗したら少し待って再試行(上限を超えたら捨てる。保険のcronが拾う) */
export async function handleQueue(batch: MessageBatch<JobMsg>, env: Bindings): Promise<void> {
  for (const m of batch.messages) {
    try {
      await runJob(env, m.body.type, m.body.origin, m.body.hop ?? 0);
      m.ack();
    } catch (e) {
      console.error("job failed", m.body.type, e instanceof Error ? e.message : e);
      m.retry({ delaySeconds: Math.min(300, 10 * 2 ** Math.min(m.attempts, 5)) });
    }
  }
}

/** 保険のcron(1時間ごと): 3つの処理を呼び、合図が失われていても続きを出し直す */
export async function safetyNet(env: Bindings): Promise<void> {
  for (const t of ["legal", "push", "sale"] as const) {
    await runJob(env, t).catch((e) => console.error(`safety ${t} failed`, e instanceof Error ? e.message : e));
  }
}
