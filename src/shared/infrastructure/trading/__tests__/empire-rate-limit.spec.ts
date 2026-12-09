import { describe, expect, it } from 'vitest';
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
