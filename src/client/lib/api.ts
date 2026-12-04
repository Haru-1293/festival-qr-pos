import type { ApiErrorBody } from "@shared/api";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const PLACE_KEY = "reception.placeId";
/** 受付端末が選んだ場所(この端末のブラウザにだけ覚える。アカウントには紐づけない) */
export const getReceptionPlace = (): string | null => {
  try {
    return localStorage.getItem(PLACE_KEY);
  } catch {
    return null;
  }
};
export const setReceptionPlace = (id: string | null) => {
  try {
    if (id) localStorage.setItem(PLACE_KEY, id);
    else localStorage.removeItem(PLACE_KEY);
  } catch {
    /* 覚えられなくても動く */
  }
};

interface Options {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
}

function placeHeader(): Record<string, string> {
  const id = getReceptionPlace();
  return id ? { "x-reception-place": id } : {};
}

/** 読み込み(GET)が通信エラー・サーバーエラーで最終的に失敗したときに飛ばすイベント(画面側が「読み込めませんでした」を出す) */
export const LOAD_FAILED_EVENT = "api-load-failed";
const RETRYABLE = new Set([0, 502, 503, 504]);

/**
 * /api への薄いラッパー。エラーはサーバーの統一形式を ApiRequestError にして投げる。
 * 読み込み(GET)は、通信エラーやサーバーの一時的な不調なら、少し待って2回まで自動で読み直す
 * (電波の切れ目や、タブを切り替えた直後の不調で、画面が空のままになるのを防ぐ)。
 */
export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  const isGet = (opts.method ?? (opts.body === undefined ? "GET" : "POST")) === "GET";
  if (!isGet) return apiOnce<T>(path, opts);
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      return await apiOnce<T>(path, opts);
    } catch (e) {
      last = e;
      if (!(e instanceof ApiRequestError) || !RETRYABLE.has(e.status) || i === 2) break;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  if (last instanceof ApiRequestError && (last.status === 0 || last.status >= 500)) window.dispatchEvent(new Event(LOAD_FAILED_EVENT));
  throw last;
}

async function apiOnce<T>(path: string, opts: Options): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
      credentials: "same-origin",
      headers: {
        ...(opts.body === undefined ? {} : { "content-type": opts.body instanceof Blob ? opts.body.type : "application/json" }),
        ...(path.startsWith("/reception") || path.startsWith("/cash") ? placeHeader() : {}),
        ...opts.headers,
      },
      body: opts.body === undefined ? undefined : opts.body instanceof Blob ? opts.body : JSON.stringify(opts.body),
    });
  } catch {
    throw new ApiRequestError(0, "NETWORK", "通信できませんでした。電波の状態を確認してください");
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const e = (json as ApiErrorBody | null)?.error;
    throw new ApiRequestError(res.status, e?.code ?? "HTTP_ERROR", e?.message ?? `エラーが発生しました (${res.status})`, e?.details);
  }
  return json as T;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiRequestError) {
    // 同じリクエストIDが別の金額で使われた = 直前の送信が実は処理済みの可能性がある
    if (e.code === "REQUEST_ID_REUSED") {
      return "直前の送信はすでに処理されている可能性があります。「現金」タブの履歴で確認してください";
    }
    if (e.status >= 500 && e.code !== "EMERGENCY_STOP") return "サーバーでエラーが発生しました。結果が不明なときは履歴を確認してから、もう一度お試しください";
  }
  return e instanceof Error ? e.message : "エラーが発生しました";
}
