import { Hono } from "hono";
import { z } from "zod";
import type { AdminCashSummary, ClosingDto } from "@shared/api";
import type { AppEnv } from "../env";
import { auditStmtIfExists } from "../lib/audit";
import { emptyTotals, finalizeTotals, loadOpenTotals } from "../lib/cash";
import { listPlaces, resolvePlaceId } from "../lib/places";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { newId } from "../lib/ids";
import { getOperations } from "../lib/settings";
import { zv } from "../lib/validate";
import { requireAuth, requireRole } from "../middleware/auth";

interface ClosingRow {
  id: string;
  scope_kind: ClosingDto["scopeKind"];
  scope_nickname: string | null;
  scope_place_name: string | null;
  period_start: number;
  period_end: number;
  expected_amount: number;
  counted_amount: number | null;
  difference: number | null;
  note: string | null;
  closed_by_nickname: string | null;
  closed_at: number;
}

const toClosingDto = (r: ClosingRow): ClosingDto => ({
  id: r.id,
  scopeKind: r.scope_kind,
  scopeUserNickname: r.scope_nickname,
  scopePlaceName: r.scope_place_name,
  periodStart: r.period_start,
  periodEnd: r.period_end,
  expectedAmount: r.expected_amount,
  countedAmount: r.counted_amount,
  difference: r.difference,
  note: r.note,
  closedByNickname: r.closed_by_nickname,
  closedAt: r.closed_at,
});

const CLOSING_SELECT = `SELECT c.id, c.scope_kind, su.nickname AS scope_nickname, sp.name AS scope_place_name, c.period_start, c.period_end,
       c.expected_amount, c.counted_amount, c.difference, c.note, cb.nickname AS closed_by_nickname, c.closed_at
  FROM cash_closings c
  LEFT JOIN users su ON su.id = c.scope_user_id
  LEFT JOIN reception_places sp ON sp.id = c.scope_place_id
  LEFT JOIN users cb ON cb.id = c.closed_by`;

/**
 * 現金の締め。
 *  - 全体管理者: 全受付をまとめて(ALL)、または特定の場所だけ(PLACE)を締められる。
 *  - 受付担当者: 締めの単位が「交代ごと(SHIFT)」のときだけ、いま居る場所の分(SELF)を締められる(アカウントではなく場所の現金を締める)。
 * 締めた現金イベントは以後変更できない(DBトリガ)。誤りは新しい訂正イベントで直す。
 */
export const cashRoutes = new Hono<AppEnv>()
  .use("*", requireRole("RECEPTION", "ADMIN"))

  .get("/admin-summary", requireRole("ADMIN"), async (c) => {
    const [{ total, byPlace }, ops, places] = await Promise.all([loadOpenTotals(c.env.DB), getOperations(c.env.DB), listPlaces(c.env.DB, { includeArchived: true })]);
    return c.json({
      total,
      // 記録のある場所と、有効な場所(記録がなくても出す)
      places: places.filter((p) => p.status === "ACTIVE" || byPlace.has(p.id)).map((p) => ({ placeId: p.id, name: p.name, totals: byPlace.get(p.id) ?? finalizeTotals(emptyTotals()) })),
      closingMode: ops.closingMode,
    } satisfies AdminCashSummary);
  })

  .get("/closings", async (c) => {
    const auth = requireAuth(c);
    // 受付担当者には、自分が締めた記録と、いま居る場所の記録を見せる(担当者が交代しても、その場所の締めが分かる)
    const placeId = auth.role === "ADMIN" ? null : await resolvePlaceId(c).catch(() => null);
    const { results } = await c.env.DB.prepare(
      `${CLOSING_SELECT} ${auth.role === "ADMIN" ? "" : "WHERE c.closed_by = ? OR c.scope_place_id = ?"} ORDER BY c.closed_at DESC LIMIT 100`,
    )
      .bind(...(auth.role === "ADMIN" ? [] : [auth.userId, placeId]))
      .all<ClosingRow>();
    return c.json({ closings: results.map(toClosingDto) });
  })

  .post(
    "/closings",
    zv(
      "json",
      z.object({
        target: z.enum(["SELF", "ALL", "PLACE"]),
        placeId: z.string().length(26).optional(),
        // 実際に数えた金額は任意。入力があれば差異(数えた額 − 期待額)を記録する
        countedAmount: z.number().int().min(0).max(100_000_000).nullable().optional(),
        note: z.string().trim().max(300).optional(),
      }),
    ),
    async (c) => {
      const auth = requireAuth(c);
      const b = c.req.valid("json");
      const db = c.env.DB;
      const ops = await getOperations(db);

      let scopePlaceId: string | null = null;
      if (auth.role === "RECEPTION") {
        if (b.target !== "SELF") throw forbidden("いまの場所の分だけ締められます");
        if (ops.closingMode !== "SHIFT") throw forbidden("現在の設定では、受付担当者は締められません。全体管理者が締めます", "CLOSING_ADMIN_ONLY");
        scopePlaceId = await resolvePlaceId(c);
      } else {
        if (b.target === "SELF") throw badRequest("全体管理者は「全受付」または場所を指定してください");
        if (b.target === "PLACE") {
          if (!b.placeId) throw badRequest("場所を指定してください");
          const p = (await listPlaces(db, { includeArchived: true })).find((x) => x.id === b.placeId);
          if (!p) throw notFound("受付の場所が見つかりません");
          scopePlaceId = p.id;
        }
      }
      const scopeKind: ClosingDto["scopeKind"] = scopePlaceId ? "SHIFT" : ops.closingMode === "MANUAL" ? "MANUAL" : "DAY";

      const closingId = newId();
      const now = Date.now();
      const filter = `closing_id IS NULL AND created_at <= ? ${scopePlaceId ? "AND place_id = ?" : ""}`;
      const filterArgs = scopePlaceId ? [now, scopePlaceId] : [now];
      const counted = b.countedAmount ?? null;

      // 同じ基準時刻(now)以前の未締めイベントだけを、集計と紐付けの両方で使う。1つのトランザクションで実行される
      await db.batch([
        db
          .prepare(
            `INSERT INTO cash_closings (id, scope_kind, scope_place_id, period_start, period_end, expected_amount, counted_amount, difference, note, closed_by, closed_at)
             SELECT ?, ?, ?, t.mn, ?, t.exp, ?, CASE WHEN ? IS NULL THEN NULL ELSE ? - t.exp END, ?, ?, ?
               FROM (SELECT COUNT(*) AS cnt, MIN(created_at) AS mn,
                            COALESCE(SUM(CASE kind WHEN 'CHARGE' THEN amount WHEN 'PAYOUT' THEN -amount WHEN 'DROP' THEN -amount ELSE amount END), 0) AS exp
                       FROM cash_events WHERE ${filter}) t
              WHERE t.cnt > 0`,
          )
          .bind(closingId, scopeKind, scopePlaceId, now, counted, counted, counted, b.note ?? null, auth.userId, now, ...filterArgs),
        db
          .prepare(
            `UPDATE cash_events SET closing_id = ?
              WHERE ${filter} AND EXISTS (SELECT 1 FROM cash_closings WHERE id = ?)`,
          )
          .bind(closingId, ...filterArgs, closingId),
        auditStmtIfExists(
          db,
          {
            actor: auth,
            action: "cash.close",
            targetType: "cash_closing",
            targetId: closingId,
            after: { scopeKind, scopePlaceId, countedAmount: counted },
            reason: b.note,
          },
          "SELECT 1 FROM cash_closings WHERE id = ?",
          [closingId],
        ),
      ]);

      const row = await db.prepare(`${CLOSING_SELECT} WHERE c.id = ?`).bind(closingId).first<ClosingRow>();
      if (!row) throw conflict("締める対象の現金記録がありません", "NOTHING_TO_CLOSE");
      return c.json({ closing: toClosingDto(row) }, 201);
    },
  );
