/** 顧客のスマホ支払QR。`FES1:U:` + 192ビット乱数(Base64URL 32文字) */
export const WALLET_QR_PREFIX = "FES1:U:";
export const WALLET_QR_PATTERN = /^FES1:U:[A-Za-z0-9_-]{32}$/;

/** 物理カードの固定QR。`FES1:C:` + 192ビット乱数(Base64URL 32文字) */
export const CARD_QR_PREFIX = "FES1:C:";
export const CARD_QR_PATTERN = /^FES1:C:[A-Za-z0-9_-]{32}$/;

/** クーポンのQR。`FES1:K:` + クーポンコード(英数字とハイフン)。レジで読み取るとコード入力欄に入る */
export const COUPON_QR_PREFIX = "FES1:K:";

/** お客様の「カート入りQR」。`FES1:B:` + 192ビット乱数(Base64URL 32文字)。レジで読み取るとカートの中身が入る(決済ではない) */
export const CART_QR_PREFIX = "FES1:B:";
export const CART_QR_PATTERN = /^FES1:B:[A-Za-z0-9_-]{32}$/;
/** カート入りQRの有効時間(分) */
export const CART_QR_TTL_MINUTES = 30;
