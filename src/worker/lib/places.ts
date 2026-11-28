import type { Context } from "hono";
import type { ReceptionPlaceDto } from "@shared/api";
import type { AppEnv } from "../env";
import { badRequest } from "./errors";

/** 受付端末が、いま居る場所を知らせるヘッダ(場所が1か所だけなら不要) */
export const PLACE_HEADER = "x-reception-place";

interface PlaceRow {
  id: string;
  name: string;
  sort_order: number;
  status: "ACTIVE" | "ARCHIVED";
}

export async function listPlaces(db: D1Database, opts: { includeArchived?: boolean } = {}): Promise<ReceptionPlaceDto[]> {
  const { results } = await db
    .prepare(`SELECT id, name, sort_order, status FROM reception_places ${opts.includeArchived ? "" : "WHERE status = 'ACTIVE'"} ORDER BY sort_order, created_at, id`)
    .all<PlaceRow>();
  return results.map((r) => ({ id: r.id, name: r.name, sortOrder: r.sort_order, status: r.status }));
}

/**
 * 現金の操作をする場所を決める。
 *  - 場所が1か所だけなら、ヘッダがなくてもその場所
 *  - 複数あるときはヘッダで指定された有効な場所(なければ PLACE_REQUIRED)
 */
export async function resolvePlaceId(c: Context<AppEnv>): Promise<string> {
  const places = await listPlaces(c.env.DB);
  const asked = c.req.header(PLACE_HEADER)?.trim();
  if (asked) {
    const p = places.find((x) => x.id === asked);
    if (!p) throw badRequest("選んだ受付の場所は使えません。場所を選び直してください", "PLACE_INVALID");
    return p.id;
  }
  if (places.length === 1) return places[0].id;
  if (places.length === 0) throw badRequest("受付の場所が登録されていません。全体管理者に連絡してください", "PLACE_REQUIRED");
  throw badRequest("受付の場所を選んでください", "PLACE_REQUIRED");
}
