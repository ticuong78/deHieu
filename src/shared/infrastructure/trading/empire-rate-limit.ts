/**
 * csgoempire giới hạn tần suất theo IP (HTTP 429, trang "quá nhiều request, thử lại sau 60 giây").
 * Mọi đường gọi sàn của cùng một hồ sơ (làm mới phiên, đăng nhập tay, Chrome nền đọc số dư, mở rương)
 * ghi chung vào đây; trong lúc còn hạn chờ thì KHÔNG mở Chrome / đăng nhập nữa, vì càng gọi càng bị
 * giới hạn lâu hơn.
 */
export class EmpireRateLimits {
  private readonly until = new Map<string, number>();

  /** Sàn vừa trả 429: chờ ít nhất `waitMs` (giữ hạn dài hơn nếu đã có). */
  note(profile: string, waitMs: number, now = Date.now()): void {
    const next = now + Math.max(0, waitMs);
    if (next > (this.until.get(profile) ?? 0)) this.until.set(profile, next);
  }

  /** Còn phải chờ bao lâu (ms); 0 = gọi được. */
  remainingMs(profile: string, now = Date.now()): number {
    const until = this.until.get(profile) ?? 0;
    if (until <= now) {
      this.until.delete(profile);
      return 0;
    }
    return until - now;
  }
}

/** 429 trong lúc đăng nhập mà không có Retry-After: trang của sàn báo "thử lại sau 60 giây". */
export const LOGIN_RATE_LIMIT_WAIT_MS = 60_000;

export const rateLimitedError = (what: string, waitMs: number) =>
  `CSGOEMPIRE_RATE_LIMITED: ${what}, chờ ${Math.ceil(waitMs / 1000)} giây rồi thử lại`;

/**
 * Lỗi tạm thời khi lấy phiên: không phải lỗi đăng nhập, không tính vào số lần hỏng (không làm app bỏ
 * cuộc) — chỉ chờ rồi thử lại.
 */
export const isTransientSessionError = (message: string): boolean =>
  /^(ACCOUNT_BUSY|CSGOEMPIRE_RATE_LIMITED|CSGOEMPIRE_BROWSER_SLOTS_BUSY)\b/.test(
    message,
  );

/** Retry-After (giây hoặc ngày giờ HTTP) → ms; null nếu không có / không đọc được. */
export function retryAfterMs(
  value: string | null | undefined,
  now = Date.now(),
): number | null {
  if (!value) return null;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}
