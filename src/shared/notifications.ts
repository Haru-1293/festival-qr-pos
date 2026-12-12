/** お客様への通知の種類。required は、お客様が切り替えられない(必ず届く)もの */
export type NotificationKind = "CALL" | "SALE" | "SHOP_NEWS" | "ADMIN_NEWS" | "SHOP_MESSAGE" | "ADMIN_MESSAGE";

export interface NotificationKindInfo {
  kind: NotificationKind;
  label: string;
  description: string;
  required: boolean;
  /** 1人宛て(true)か、全員向け(false)か */
  personal: boolean;
}

export const NOTIFICATION_KINDS: NotificationKindInfo[] = [
  { kind: "CALL", label: "呼び出し", description: "ご注文ができあがったときのお知らせ", required: true, personal: true },
  { kind: "SHOP_MESSAGE", label: "店舗からのメッセージ", description: "ご注文について店舗から届く連絡(取り消し・お声がけなど)", required: true, personal: true },
  { kind: "ADMIN_MESSAGE", label: "運営からのメッセージ", description: "実行委員会など運営から、あなた宛てに届く連絡", required: true, personal: true },
  { kind: "SALE", label: "セール・値下げ", description: "タイムセールなど、店舗の値下げのお知らせ", required: false, personal: false },
  { kind: "SHOP_NEWS", label: "店舗からのお知らせ", description: "新商品・営業時間など、店舗からの全員向けのお知らせ", required: false, personal: false },
  { kind: "ADMIN_NEWS", label: "運営からのお知らせ", description: "実行委員会など運営からの全員向けのお知らせ", required: false, personal: false },
];

export const KIND_LABEL: Record<NotificationKind, string> = Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k.kind, k.label])) as Record<NotificationKind, string>;
export const REQUIRED_KINDS = new Set<NotificationKind>(NOTIFICATION_KINDS.filter((k) => k.required).map((k) => k.kind));

export interface NotificationDto {
  id: string;
  kind: NotificationKind;
  shopName: string | null;
  title: string;
  body: string;
  url: string | null;
  createdAt: number;
  unread: boolean;
}

export interface NotificationPrefDto extends NotificationKindInfo {
  enabled: boolean;
}

export const NOTIFY_TITLE_MAX = 60;
export const NOTIFY_BODY_MAX = 300;

/** 全員向けのお知らせの本文(Markdown)の上限。個別メッセージは NOTIFY_BODY_MAX */
export const NEWS_BODY_MAX = 2000;

/** Markdown をプッシュ通知用の素のテキストにする(記号を外し、リンクは文字だけ、改行は空白に) */
export function markdownToPlain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/^\s*\|?[-:| ]{3,}\|?\s*$/gm, "")
    .replace(/[*_~`|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
