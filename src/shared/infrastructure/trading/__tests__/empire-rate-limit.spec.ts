import { describe, expect, it, vi } from 'vitest';
import {
  EmpireRateLimits,
  isTransientSessionError,
  MAX_ESCALATED_WAIT_MS,
} from '../empire-rate-limit.js';

describe('EmpireRateLimits', () => {
  it('429 khi đọc số dư: chờ đúng Retry-After, không giãn dần', () => {
    const r = new EmpireRateLimits();
    expect(r.note('p', 30_000, 0)).toBe(30_000);
    expect(r.note('p', 30_000, 40_000)).toBe(30_000);
    expect(r.remainingMs('p', 69_000)).toBe(1_000);
    expect(r.remainingMs('p', 70_000)).toBe(0);
  });

  it('mở Chrome bị 429 liên tiếp: chờ 1, 2, 4… phút, tối đa 15; lấy được phiên thì tính lại', () => {
    const r = new EmpireRateLimits();
    let now = 0;
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      const w = r.note('p', 8_000, now, true);
      waits.push(w);
      now += w;
    }
    expect(waits).toEqual([
      60_000,
      120_000,
      240_000,
      480_000,
      MAX_ESCALATED_WAIT_MS,
      MAX_ESCALATED_WAIT_MS,
      MAX_ESCALATED_WAIT_MS,
    ]);
    r.clear('p');
    expect(r.note('p', 8_000, now, true)).toBe(60_000);
    // hồ sơ khác không bị ảnh hưởng
    expect(r.remainingMs('q', now)).toBe(0);
  });

  it('Retry-After dài hơn mức giãn thì theo Retry-After; không rút ngắn hạn đang có', () => {
    const r = new EmpireRateLimits();
    expect(r.note('p', 300_000, 0, true)).toBe(300_000);
    expect(r.note('p', 1_000, 10_000)).toBe(290_000);
  });

  it('phân loại lỗi tạm thời', () => {
    expect(isTransientSessionError('ACCOUNT_BUSY: bận')).toBe(true);
    expect(isTransientSessionError('CSGOEMPIRE_RATE_LIMITED: x')).toBe(true);
    expect(isTransientSessionError('CSGOEMPIRE_BROWSER_SLOTS_BUSY')).toBe(true);
    expect(isTransientSessionError('CSGOEMPIRE_LOGIN_FLOW_FAILED')).toBe(false);
    expect(isTransientSessionError('CSGOEMPIRE_RATE_LIMITEDX')).toBe(false);
  });
});

describe('EmpireRateLimits lưu Redis', () => {
  const memoryStore = () => {
    const data: Record<string, { until: number; strikes: number; at: number }> =
      {};
    return {
      data,
      saveEmpireRateLimit: vi.fn(
        (
          profile: string,
          state: { until: number; strikes: number; at: number } | null,
        ) => {
          if (state) data[profile] = state;
          else delete data[profile];
          return Promise.resolve();
        },
      ),
      loadEmpireRateLimits: vi.fn(() => Promise.resolve({ ...data })),
    };
  };

  it('khởi động lại backend: giữ hạn chờ và mức tăng dần đã lưu', async () => {
    const store = memoryStore();
    const before = new EmpireRateLimits(store);
    const t0 = 1_000_000;
    expect(before.note('p', 0, t0, true)).toBe(60_000);
    expect(before.note('p', 0, t0 + 60_000, true)).toBe(120_000);
    expect(before.note('p', 0, t0 + 180_000, true)).toBe(240_000);
    const after = new EmpireRateLimits(store);
    await after.restore(t0 + 200_000);
    expect(after.remainingMs('p', t0 + 200_000)).toBe(220_000);
    // lần 429 kế tiếp tiếp tục tăng (8 phút), không quay về 1 phút
    expect(after.note('p', 0, t0 + 420_000, true)).toBe(480_000);
  });

  it('lấy được phiên thì xóa mức tăng dần trong Redis; 429 cũ hơn 1 giờ thì tính lại từ đầu', async () => {
    const store = memoryStore();
    const r = new EmpireRateLimits(store);
    r.note('p', 0, 0, true);
    r.note('p', 0, 60_000, true);
    r.clear('p', 200_000);
    expect(store.data.p).toBeUndefined();
    r.note('q', 0, 0, true);
    r.note('q', 0, 60_000, true);
    const later = new EmpireRateLimits(store);
    await later.restore(60_000 + 2 * 60 * 60_000);
    expect(later.note('q', 0, 60_000 + 2 * 60 * 60_000, true)).toBe(60_000);
  });

  it('Redis lỗi: báo lỗi, vẫn chạy bằng bộ nhớ', async () => {
    const onError = vi.fn();
    const r = new EmpireRateLimits(
      {
        saveEmpireRateLimit: () => Promise.reject(new Error('down')),
        loadEmpireRateLimits: () => Promise.reject(new Error('down')),
      },
      onError,
    );
    await r.restore();
    expect(r.note('p', 0, 0, true)).toBe(60_000);
    await Promise.resolve();
    expect(onError).toHaveBeenCalled();
  });
});
