-- 商品のアレルゲン(特定原材料7品目)。ビットの和(卵1・乳2・小麦4・そば8・落花生16・えび32・かに64)
ALTER TABLE products ADD COLUMN allergens INTEGER NOT NULL DEFAULT 0 CHECK (allergens >= 0 AND allergens < 128);
