import type { Bindings } from "../env";
import { sendMail } from "./mail";
import { getFestivalName } from "./settings";
import { newId } from "./ids";
import { LEGAL_KINDS, type LegalKind } from "./legal";

const JST_MS = 9 * 3_600_000;
const BATCH = 40; // 1回の実行で送る件数(Workers の外部通信の上限に収める)
const LABEL: Record<LegalKind, string> = { TERMS: "利用規約", PRIVACY: "プライバシーポリシー" };
const PATH: Record<LegalKind, string> = { TERMS: "/terms", PRIVACY: "/privacy" };

/**
 * 通知メールを送ってよくなる時刻。夜間(日本時間の21時〜翌9時)は、迷惑にならないよう朝9時まで待つ。
 * それ以外の時間帯は、すぐに送る。
 */
export function legalNoticeSendAt(now: number): number {
  const j = new Date(now + JST_MS);
  const hour = j.getUTCHours();
  if (hour >= 21) return Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate() + 1, 0, 0, 0); // 翌日9:00(JST) = 翌日0:00(UTC)
  if (hour < 9) return Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate(), 0, 0, 0);
  return now;
}

export interface LegalNoticeDto {
  id: string;
  kind: LegalKind;
  version: number;
  sendAt: number;
  status: "PENDING" | "SENDING" | "SENT" | "CANCELLED";
  sentCount: number;
  failCount: number;
  recipients: number;
  createdAt: number;
}

export async function listLegalNotices(db: D1Database, kind: LegalKind): Promise<LegalNoticeDto[]> {
  const { results } = await db
    .prepare(
      `SELECT n.id, n.kind, n.version, n.send_at, n.status, n.sent_count, n.fail_count, n.created_at,
              (SELECT COUNT(*) FROM legal_notice_recipients r WHERE r.notice_id = n.id) AS recipients
         FROM legal_notices n WHERE n.kind = ? ORDER BY n.created_at DESC LIMIT 5`,
    )
    .bind(kind)
    .all<{ id: string; kind: LegalKind; version: number; send_at: number; status: LegalNoticeDto["status"]; sent_count: number; fail_count: number; created_at: number; recipients: number }>();
  return results.map((r) => ({ id: r.id, kind: r.kind, version: r.version, sendAt: r.send_at, status: r.status, sentCount: r.sent_count, failCount: r.fail_count, recipients: r.recipients, createdAt: r.created_at }));
}

/** 通知を予約する(送る相手は、送る時点の有効なお客様。メールアドレスをIDにしている人) */
export function scheduleLegalNoticeStmt(db: D1Database, kind: LegalKind, version: number, sendAt: number, now: number, createdBy: string, baseUrl: string) {
  return db.prepare("INSERT INTO legal_notices (id, kind, version, send_at, created_at, created_by, base_url) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(newId(), kind, version, sendAt, now, createdBy, baseUrl);
}

/**
 * 送る時刻になった通知を、1回の実行ぶん(BATCH件)ずつ送る。定期実行(cron)から呼ばれる。
 * 続きがあれば次の実行で送る。全員に送り終わったら完了にする。
 */
export async function processLegalNotices(env: Pick<Bindings, "DB" | "PIN_PEPPER">, now = Date.now()): Promise<{ processed: number }> {
  const db = env.DB;
  const notice = await db
    .prepare("SELECT id, kind, version, status, base_url FROM legal_notices WHERE status IN ('PENDING','SENDING') AND send_at <= ? ORDER BY send_at, created_at LIMIT 1")
    .bind(now)
    .first<{ id: string; kind: LegalKind; version: number; status: "PENDING" | "SENDING"; base_url: string }>();
  if (!notice || !LEGAL_KINDS.includes(notice.kind)) return { processed: 0 };

  if (notice.status === "PENDING") {
    await db.batch([
      db
        .prepare(
          `INSERT OR IGNORE INTO legal_notice_recipients (notice_id, user_id, email)
           SELECT ?1, id, login_id FROM users
            WHERE role = 'CUSTOMER' AND status = 'ACTIVE' AND login_id LIKE '%@%'
              AND EXISTS (SELECT 1 FROM legal_notices WHERE id = ?1 AND status = 'PENDING')`,
        )
        .bind(notice.id),
      db.prepare("UPDATE legal_notices SET status = 'SENDING', started_at = ? WHERE id = ? AND status = 'PENDING'").bind(now, notice.id),
    ]);
  }

  // 送る相手を取り分けてから送る(同時に2回動いても、同じ人に2通送らない)
  const { results: batch } = await db
    .prepare(
      `UPDATE legal_notice_recipients SET status = 'SENDING'
        WHERE rowid IN (SELECT rowid FROM legal_notice_recipients WHERE notice_id = ? AND status = 'PENDING' LIMIT ?)
        RETURNING user_id, email`,
    )
    .bind(notice.id, BATCH)
    .all<{ user_id: string; email: string }>();

  if (batch.length > 0) {
    const name = await getFestivalName(db);
    const url = notice.base_url ? `${notice.base_url}${PATH[notice.kind]}` : "";
    const label = LABEL[notice.kind];
    const subject = `【${name}】${label}を更新しました`;
    const text = `${name}をご利用いただきありがとうございます。\n\n${label}を更新しました(第${notice.version}版)。\n更新後の内容は、${url ? `次のページでご確認いただけます。\n\n${url}` : "ログイン後の画面からご確認いただけます。"}\n\nこのメールに心当たりがない場合は、破棄してください。`;
    for (const r of batch) {
      const res = await sendMail(env, "CUSTOMER", { to: r.email, subject, text });
      await db
        .prepare("UPDATE legal_notice_recipients SET status = ?, error = ? WHERE notice_id = ? AND user_id = ?")
        .bind(res.ok ? "SENT" : "FAILED", res.ok ? null : (res.error ?? "送信に失敗しました").slice(0, 300), notice.id, r.user_id)
        .run();
    }
  }

  // 送り残しがなければ完了
  const left = await db.prepare("SELECT COUNT(*) AS n FROM legal_notice_recipients WHERE notice_id = ? AND status IN ('PENDING','SENDING')").bind(notice.id).first<{ n: number }>();
  if ((left?.n ?? 0) === 0) {
    await db
      .prepare(
        `UPDATE legal_notices SET status = 'SENT', finished_at = ?2,
                sent_count = (SELECT COUNT(*) FROM legal_notice_recipients WHERE notice_id = ?1 AND status = 'SENT'),
                fail_count = (SELECT COUNT(*) FROM legal_notice_recipients WHERE notice_id = ?1 AND status = 'FAILED')
          WHERE id = ?1 AND status = 'SENDING'`,
      )
      .bind(notice.id, now)
      .run();
  }
  return { processed: batch.length };
}

/** まだ送っていない通知を取りやめる(送信中・送信済みは取り消せない) */
export async function cancelLegalNotice(db: D1Database, id: string): Promise<boolean> {
  const r = await db.prepare("UPDATE legal_notices SET status = 'CANCELLED' WHERE id = ? AND status = 'PENDING'").bind(id).run();
  return (r.meta.changes ?? 0) > 0;
}
