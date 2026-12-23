// Messages for API error codes in the interface language, shared by the
// Teacher App Hub, the share control dialog and the log viewer. Clients show
// these instead of the raw `error` text.
import { defineCopy } from "@/lib/i18n/config";

export const API_ERROR_CODES = [
  "unauthorized",
  "forbidden",
  "not_found",
  "validation",
  "policy_restricted",
  "logging_disabled",
  "rate_limited",
  "internal",
] as const;
export type HubApiErrorCode = (typeof API_ERROR_CODES)[number];

export const API_ERROR_COPY = defineCopy<Record<HubApiErrorCode | "fallback", string>>({
  "zh-Hant": {
    unauthorized: "登入已過期，請重新登入。",
    forbidden: "你沒有權限進行這個操作。",
    not_found: "找不到這個應用，可能已被刪除。",
    validation: "輸入的內容無效，請檢查後再試。",
    policy_restricted: "學校政策不允許這個設定。",
    logging_disabled: "這個應用未開啟記錄功能。",
    rate_limited: "操作太頻密，請稍等一會再試。",
    internal: "伺服器出錯，請稍後再試。",
    fallback: "發生錯誤，請稍後再試。",
  },
  en: {
    unauthorized: "Your session has expired. Please log in again.",
    forbidden: "You don't have permission to do this.",
    not_found: "This app couldn't be found. It may have been deleted.",
    validation: "Some of the input isn't valid. Please check and try again.",
    policy_restricted: "Your school's policy doesn't allow this setting.",
    logging_disabled: "Logging is turned off for this app.",
    rate_limited: "Too many requests. Please wait a moment and try again.",
    internal: "Something went wrong on the server. Please try again later.",
    fallback: "Something went wrong. Please try again later.",
  },
});

/** The message for an error code (unknown codes get the fallback). */
export function apiErrorMessage(copy: Record<HubApiErrorCode | "fallback", string>, code: unknown): string {
  return typeof code === "string" && (API_ERROR_CODES as readonly string[]).includes(code)
    ? copy[code as HubApiErrorCode]
    : copy.fallback;
}

/** The `code` of a failed JSON response, or undefined. */
export async function errorCodeOf(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { code?: unknown };
    return typeof body?.code === "string" ? body.code : undefined;
  } catch {
    return undefined;
  }
}
