/**
 * csgoempire giới hạn tần suất theo IP (HTTP 429, trang "quá nhiều request, thử lại sau 60 giây").
 * Mọi đường gọi sàn của cùng một hồ sơ (làm mới phiên, đăng nhập tay, Chrome nền đọc số dư, mở rương)
 * ghi chung vào đây; trong lúc còn hạn chờ thì KHÔNG mở Chrome / đăng nhập nữa, vì càng gọi càng bị
 * giới hạn lâu hơn.
 */
export class EmpireRateLimits {
  private readonly until = new Map<string, number>();
  /** Số lần MỞ CHROME liên tiếp bị 429 (mỗi lần tải trang ~200 request). */
  private readonly strikes = new Map<string, number>();

  /**
   * Sàn vừa trả 429: chờ ít nhất `waitMs` (giữ hạn dài hơn nếu đã có). Trả về thời gian phải chờ.
   * `escalate` = 429 khi mở Chrome đăng nhập / lấy phiên: lần liên tiếp thứ n chờ ít nhất 1, 2, 4…
   * phút (tối đa 15), vì mở lại mỗi phút (~200 request/lần) chính là thứ giữ IP trong diện bị chặn.
   */
  note(
    profile: string,
    waitMs: number,
    now = Date.now(),
    escalate = false,
  ): number {
    let wait = Math.max(0, waitMs);
    if (escalate) {
      const n = (this.strikes.get(profile) ?? 0) + 1;
      this.strikes.set(profile, n);
      wait = Math.max(
        wait,
        Math.min(
          MAX_ESCALATED_WAIT_MS,
          LOGIN_RATE_LIMIT_WAIT_MS * 2 ** (n - 1),
        ),
      );
    }
    const next = now + wait;
    if (next > (this.until.get(profile) ?? 0)) this.until.set(profile, next);
    return (this.until.get(profile) ?? next) - now;
  }

  /** Lấy được phiên: sàn đã thôi chặn, lần 429 sau lại tính từ đầu. */
  clear(profile: string): void {
    this.strikes.delete(profile);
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
/** Trần thời gian chờ khi mở Chrome bị 429 liên tiếp. */
export const MAX_ESCALATED_WAIT_MS = 15 * 60_000;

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
