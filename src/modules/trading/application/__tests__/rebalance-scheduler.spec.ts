import { describe, expect, it, vi } from 'vitest';
import { RebalanceScheduler } from '../rebalance-scheduler.js';
import {
  DEFAULT_TRADING_SETTINGS,
  type RebalanceSettings,
} from '../../domain/trading-settings.js';

const MIN = 60_000;
const profile = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  enabled: true,
  mode: 'live',
  csgoempireAccountId: `e-${id}`,
  polymarketAccountId: `m-${id}`,
  ...extra,
});

function setup(
  rebalance: Partial<RebalanceSettings>,
  profiles: ReturnType<typeof profile>[],
  lastTrade: Record<string, number> = {},
) {
  let now = 100 * MIN;
  const run = vi.fn(() => Promise.resolve({ status: 'SUCEED' as const }));
  const s = new RebalanceScheduler(
    {
      get: () =>
        Promise.resolve({
          ...DEFAULT_TRADING_SETTINGS,
          rebalance: {
            ...DEFAULT_TRADING_SETTINGS.rebalance,
            mode: 'dry_run',
            proactive: true,
            ...rebalance,
          },
        }),
      save: () => Promise.resolve(),
    },
    { list: () => Promise.resolve(profiles) } as never,
    { run } as never,
    { lastTradeAt: (id: string) => lastTrade[id] ?? null },
    undefined,
    () => now,
  );
  return { s, run, advance: (ms: number) => (now += ms), now: () => now };
}

describe('lịch cân bằng chủ động', () => {
  it('tắt (mode off hoặc proactive false) → không chạy', async () => {
    expect(await setup({ mode: 'off' }, [profile('a')]).s.tick()).toBe(0);
    expect(await setup({ proactive: false }, [profile('a')]).s.tick()).toBe(0);
  });

  it('chạy profile thật đang bật, bỏ paper / tắt, mỗi cặp tài khoản một lần', async () => {
    const { s, run } = setup({}, [
      profile('a'),
      profile('b', { csgoempireAccountId: 'e-a', polymarketAccountId: 'm-a' }),
      profile('c', { mode: 'paper' }),
      profile('d', { enabled: false }),
      profile('e'),
    ]);
    expect(await s.tick()).toBe(2);
    expect(run.mock.calls).toEqual([
      ['a', 'scheduled'],
      ['e', 'scheduled'],
    ]);
  });

  it('đang vào lệnh (chưa rảnh tay) → bỏ qua profile đó', async () => {
    const { s, run, now } = setup(
      { quietMin: 3 },
      [profile('a'), profile('b')],
      {
        a: 100 * MIN - 1 * MIN,
        b: 100 * MIN - 10 * MIN,
      },
    );
    void now;
    expect(await s.tick()).toBe(1);
    expect(run).toHaveBeenCalledWith('b', 'scheduled');
  });

  it('chỉ chạy mỗi checkEveryMin phút', async () => {
    const { s, advance } = setup({ checkEveryMin: 15 }, [profile('a')]);
    expect(await s.tick()).toBe(1);
    advance(5 * MIN);
    expect(await s.tick()).toBe(0);
    advance(10 * MIN);
    expect(await s.tick()).toBe(1);
  });
});
