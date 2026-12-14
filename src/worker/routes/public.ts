import { ALLERGENS, bitsToAllergens } from "@shared/allergens";
import { Hono } from "hono";
import { z } from "zod";
import { menuImageCacheKey } from "../lib/menuImages";
import { loadSets } from "../lib/sets";
import { loadRunningCut } from "../lib/catalog";
import { cutAmount } from "@shared/pricing";
import type { CallBoardDto, PublicMenuItem, PublicShopDto } from "@shared/api";
import type { AppEnv } from "../env";
import { notFound } from "../lib/errors";
import { getAllergenImageCacheSeconds, getImageCacheSeconds, getShopImageSize, imageCacheControl } from "../lib/settings";
import { MENU_IMAGE_KEY, menuImageUrl, readMenuImage } from "../lib/menuImages";
import { zv as zValidator } from "../lib/validate";

const shopParam = zValidator("param", z.object({ shopId: z.string().length(26) }));

/**
 * ログイン不要の公開API。個人情報・残高・取引は一切返さない。
 * 訪問者向けの店舗・メニュー一覧と、呼び出しボード(番号だけ)。
 */
export const publicRoutes = new Hono<AppEnv>()
  .get("/shops", async (c) => {
    const { results } = await c.env.DB
      .prepare("SELECT s.id, s.code, s.display_name, s.description, s.location, s.use_call_board, s.image_key, g.name AS group_name FROM shops s LEFT JOIN shop_groups g ON g.id = s.group_id WHERE s.status = 'ACTIVE' ORDER BY g.id IS NULL, g.sort_order, g.name, s.sort_order, s.display_name")
      .all<{ id: string; code: string; display_name: string; description: string | null; location: string | null; use_call_board: number; image_key: string | null; group_name: string | null }>();
    c.header("Cache-Control", "public, max-age=30");
    const imageSize = await getShopImageSize(c.env.DB);
    return c.json({ shops: results.map((s) => ({ id: s.id, code: s.code, group: s.group_name, name: s.display_name, description: s.description, location: s.location, callBoard: s.use_call_board === 1, imageUrl: menuImageUrl(s.image_key), imageSize }) satisfies PublicShopDto) });
  })
  .get("/shops/:shopId/menu", shopParam, async (c) => {
    const { shopId } = c.req.valid("param");
    const db = c.env.DB;
    const shop = await db.prepare("SELECT display_name FROM shops WHERE id = ? AND status = 'ACTIVE'").bind(shopId).first<{ display_name: string }>();
    if (!shop) throw notFound("店舗が見つかりません");
    const now = Date.now();
    const cut = await loadRunningCut(db, shopId, now);
    const [products, sets] = await Promise.all([
      db
        .prepare(
          `SELECT id, name, price, description, image_key, manual_sold_out, track_stock, stock_qty, discountable, (allergens | (allergens_ext << 7)) AS allergens, sale_mode, tab_id FROM products
            WHERE shop_id = ? AND status = 'ACTIVE' ORDER BY sort_order, created_at`,
        )
        .bind(shopId)
        .all<{ id: string; name: string; price: number | null; description: string | null; image_key: string | null; manual_sold_out: number; track_stock: number; stock_qty: number | null; allergens: number; sale_mode: string; tab_id: string | null; discountable: number }>(),
      loadSets(db, shopId, { cut, posOnly: true }),
    ]);
    // セットの選択肢の説明・画像・アレルゲンは、元の商品から引く(セット限定の商品も含む)
    const byId = new Map(products.results.map((p) => [p.id, p]));
    const items: PublicMenuItem[] = [
      ...products.results
        .filter((p) => p.sale_mode !== "SET_ONLY" && p.price !== null)
        .map((p) => ({
          kind: "PRODUCT" as const,
          tabId: p.tab_id,
          id: p.id,
          name: p.name,
          price: p.price,
          salePrice: cut && p.discountable === 1 && cutAmount(p.price!, cut) > 0 ? p.price! - cutAmount(p.price!, cut) : null,
          description: p.description,
          imageUrl: menuImageUrl(p.image_key),
          soldOut: p.manual_sold_out === 1 || (p.track_stock === 1 && (p.stock_qty ?? 0) <= 0),
          allergens: bitsToAllergens(p.allergens),
        })),
      ...sets.map((s) => ({
        kind: "SET" as const,
        tabId: null,
        id: s.id,
        name: s.name,
        price: s.price,
        salePrice: s.cutAmount > 0 ? s.price - s.cutAmount : null,
        description: s.description,
        imageUrl: s.imageUrl,
        soldOut: s.manualSoldOut,
        allergens: [],
        segments: s.segments.map((g) => ({
          id: g.id,
          name: g.name,
          required: g.required,
          pickCount: g.pickCount,
          allowDuplicate: g.allowDuplicate,
          items: g.items.map((i) => {
            const p = i.blank ? undefined : byId.get(i.productId);
            return {
              productId: i.productId,
              name: i.name,
              description: p?.description ?? null,
              imageUrl: i.blank ? i.imageUrl : menuImageUrl(p?.image_key ?? null),
              allergens: p ? bitsToAllergens(p.allergens) : [],
              surcharge: i.surcharge,
              blank: i.blank,
              soldOut: i.disabled,
            };
          }),
        })),
      })),
    ];
    c.header("Cache-Control", "public, max-age=15");
    const { results: tabs } = await db.prepare("SELECT id, name FROM product_tabs WHERE shop_id = ? ORDER BY sort_order, created_at").bind(shopId).all<{ id: string; name: string }>();
    // 次に始まる予約済みの値下げ(お客さん側の自動切り替え用に、時刻だけ返す)
    const next = await db
      .prepare("SELECT MIN(starts_at) AS t FROM shop_price_cuts WHERE shop_id = ? AND status = 'ACTIVE' AND starts_at > ?")
      .bind(shopId, now)
      .first<{ t: number | null }>();
    return c.json({
      shopName: shop.display_name,
      items,
      tabs,
      serverTime: now,
      sale: cut ? { id: cut.id, name: cut.name, method: cut.method, value: cut.value, endsAt: cut.endsAt } : null,
      nextSaleAt: next?.t ?? null,
    });
  })
  // アレルゲンの画像(公開。静的ファイルをキャッシュ時間つきで配る。時間は全体管理者の設定で、既定は48時間)
  .get("/allergen-images/:key", zValidator("param", z.object({ key: z.string().regex(/^[a-z_]+\.png$/) })), async (c) => {
    const { key } = c.req.valid("param");
    if (!ALLERGENS.some((a) => `${a.key}.png` === key)) throw notFound("画像が見つかりません");
    const asset = await c.env.ASSETS.fetch(new Request(new URL(`/allergens/${key}`, c.req.url)));
    if (!asset.ok || !(asset.headers.get("content-type") ?? "").startsWith("image/")) throw notFound("画像が見つかりません");
    const seconds = await getAllergenImageCacheSeconds(c.env.DB);
    const etag = asset.headers.get("etag");
    const headers = new Headers({
      "cache-control": seconds > 0 ? `public, max-age=${seconds}` : "public, no-cache",
      "content-type": asset.headers.get("content-type") ?? "image/png",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    });
    if (etag) headers.set("etag", etag);
    if (etag && c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(asset.body, { status: 200, headers });
  })
  // メニュー画像(公開。キーは画像ごとに別で変わらないので、長くキャッシュする)
  .get("/menu-images/:key", zValidator("param", z.object({ key: z.string().regex(MENU_IMAGE_KEY) })), async (c) => {
    const { key } = c.req.valid("param");
    const seconds = await getImageCacheSeconds(c.env.DB);
    const etag = `"${key}"`; // キーは画像ごとに別(差し替えると別のキー)なので、キーがそのまま中身の識別になる
    const headers = {
      "cache-control": imageCacheControl(seconds),
      etag,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers });
    // 覚えさせる設定のときは、エッジのキャッシュからも返す(D1/R2を読まない)
    const cache = seconds > 0 ? (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default : undefined;
    const cacheKey = new Request(menuImageCacheKey(key));
    const hit = await cache?.match(cacheKey);
    // 保存時の Cache-Control は設定を変える前のものかもしれないので、いまの設定で付け直す
    if (hit) return new Response(hit.body, { headers: { ...headers, "content-type": hit.headers.get("content-type") ?? "application/octet-stream" } });
    const img = await readMenuImage(c.env, key);
    if (!img) throw notFound("画像が見つかりません");
    const res = new Response(img.body, { headers: { ...headers, "content-type": img.type } });
    if (cache) c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  })
  // 呼び出しボード。店舗がオンにしているときだけ。番号だけを返す(最近の受け渡し済みは出さない)
  // 店舗は店舗コード(URLに使う)でも店舗IDでも指定できる
  .get("/shops/:shopKey/board", zValidator("param", z.object({ shopKey: z.string().trim().toLowerCase().min(2).max(26) })), async (c) => {
    const { shopKey } = c.req.valid("param");
    const db = c.env.DB;
    const shop = await db
      .prepare("SELECT id, display_name, use_call_board FROM shops WHERE (code = ? OR id = ?) AND status = 'ACTIVE'")
      .bind(shopKey, shopKey.toUpperCase())
      .first<{ id: string; display_name: string; use_call_board: number }>();
    const shopId = shop?.id ?? "";
    if (!shop || shop.use_call_board !== 1) throw notFound("この店舗では呼び出しボードを使っていません");
    const { results } = await db
      .prepare(
        `SELECT COALESCE(t.call_label, CAST(t.call_no AS TEXT)) AS call_no, t.status FROM order_tracking t JOIN orders o ON o.id = t.order_id
          WHERE t.shop_id = ? AND t.status IN ('PREPARING','READY') AND (o.refunded_total < o.total_paid OR o.total_paid = 0) ORDER BY t.created_at, t.rowid LIMIT 200`,
      )
      .bind(shopId)
      .all<{ call_no: string; status: "PREPARING" | "READY" }>();
    c.header("Cache-Control", "no-store");
    return c.json({
      shopName: shop.display_name,
      preparing: results.filter((r) => r.status === "PREPARING").map((r) => r.call_no),
      ready: results.filter((r) => r.status === "READY").map((r) => r.call_no),
      serverTime: Date.now(),
    } satisfies CallBoardDto);
  });
