/* eslint-disable @typescript-eslint/require-await -- repo/cổng giả trong bộ nhớ */
import { describe, expect, it } from 'vitest';
import {
  buildEquityReport,
  EquityAdmin,
  type CashFlow,
  type EquityRepository,
  type EquitySnapshot,
} from '../equity.js';
import type { TradingAccount } from '../../domain/trading-account.js';
import type { TradingAccountCheck } from '../trading.ports.js';

const TZ = 'Asia/Ho_Chi_Minh';
/** 0h00 giờ Việt Nam của ngày `day` (= 17h00 UTC hôm trước) + vài giây. */
const midnight = (day: string) => Date.parse(`${day}T00:00:05+07:00`);

const snap = (
  accountId: string,
  day: string,
  total: number,
  venue: EquitySnapshot['venue'] = accountId === 'poly'
    ? 'polymarket'
    : 'csgoempire',
): EquitySnapshot => ({
  accountId,
  venue,
  label: accountId,
  day,
  timeZone: TZ,
  takenAt: midnight(day),
  cash: total,
  positions: 0,
  openStake: 0,
  total,
  source: 'auto',
});

const flow = (
  accountId: string,
  kind: CashFlow['kind'],
  amount: number,
  at: number,
  note = '',
): CashFlow => ({
  id: `${kind}-${at}`,
  accountId,
  kind,
  amount,
  at,
  note,
  by: null,
  createdAt: at,
});

describe('buildEquityReport', () => {
  const snapshots = [
    snap('poly', '2026-11-17', 600),
    snap('emp', '2026-11-17', 400),
    snap('poly', '2026-11-18', 620),
    snap('emp', '2026-11-18', 410),
    // ngày 18 nạp tay 500 vào csgoempire → vốn ngày 19 nhảy vọt
    snap('poly', '2026-11-19', 625),
    snap('emp', '2026-11-19', 915),
  ];
  const deposit = flow(
    'emp',
    'deposit',
    500,
    Date.parse('2026-11-18T15:00:00+07:00'),
    'nạp tay từ ví',
  );

  it('ngày: lãi thật = vốn thay đổi − nạp/rút, kèm ghi chú nạp tay', () => {
    const r = buildEquityReport({
      snapshots,
      flows: [deposit],
      period: 'day',
      timeZone: TZ,
    });
    expect(r.points.map((p) => p.total)).toEqual([1000, 1030, 1540]);
    // mới nhất trước; ngày 19 chưa hết (open)
    expect(r.rows.map((x) => [x.key, x.change, x.pnl, x.open])).toEqual([
      ['2026-11-19', 0, 0, true],
      ['2026-11-18', 510, 10, false],
      ['2026-11-17', 30, 30, false],
    ]);
    const d18 = r.rows[1];
    expect(d18.deposits).toBe(500);
    expect(d18.flows.map((f) => f.note)).toEqual(['nạp tay từ ví']);
    expect(d18.unexplained).toBe(false);
    expect(d18.pnlPct).toBeCloseTo(10 / (1030 + 500));
  });

  it('vốn tăng vọt mà chưa ghi nạp tay → đánh dấu chưa giải thích', () => {
    const r = buildEquityReport({
      snapshots,
      flows: [],
      period: 'day',
      timeZone: TZ,
    });
    expect(r.rows[1]).toMatchObject({
      key: '2026-11-18',
      pnl: 510,
      unexplained: true,
    });
    expect(r.rows[2]).toMatchObject({ key: '2026-11-17', unexplained: false });
  });

  it('tháng / quý: mở = checkpoint đầu kỳ, đóng = checkpoint đầu kỳ sau', () => {
    const s = [
      snap('poly', '2026-09-30', 900),
      snap('poly', '2026-10-01', 1000),
      snap('poly', '2026-10-15', 1100),
      snap('poly', '2026-11-01', 1200),
      snap('poly', '2026-11-19', 1250),
    ];
    const withdraw = flow(
      'poly',
      'withdrawal',
      -50,
      Date.parse('2026-10-20T10:00:00+07:00'),
      'rút tay',
    );
    const m = buildEquityReport({
      snapshots: s,
      flows: [withdraw],
      period: 'month',
      timeZone: TZ,
    });
    expect(
      m.rows.map((x) => [x.key, x.start.total, x.end.total, x.pnl, x.open]),
    ).toEqual([
      ['2026-11', 1200, 1250, 50, true],
      ['2026-10', 1000, 1200, 250, false],
      ['2026-09', 900, 1000, 100, false],
    ]);
    const q = buildEquityReport({
      snapshots: s,
      flows: [withdraw],
      period: 'quarter',
      timeZone: TZ,
    });
    expect(q.rows.map((x) => [x.key, x.change, x.withdrawals, x.pnl])).toEqual([
      ['2026-Q4', 250, -50, 300],
      ['2026-Q3', 100, 0, 100],
    ]);
  });

  it('thiếu tài khoản ở một checkpoint → không so sánh được', () => {
    const r = buildEquityReport({
      snapshots: [
        snap('poly', '2026-11-17', 600),
        snap('emp', '2026-11-17', 400),
        snap('poly', '2026-11-18', 600),
      ],
      flows: [],
      period: 'day',
      timeZone: TZ,
    });
    expect(r.rows[1]).toMatchObject({ key: '2026-11-17', incomparable: true });
  });
});

class MemRepo implements EquityRepository {
  snaps: EquitySnapshot[] = [];
  flows: CashFlow[] = [];
  async saveSnapshot(s: EquitySnapshot) {
    this.snaps = this.snaps.filter(
      (x) => !(x.accountId === s.accountId && x.day === s.day),
    );
    this.snaps.push(s);
  }
  async snapshotAccounts(day: string) {
    return this.snaps.filter((s) => s.day === day).map((s) => s.accountId);
  }
  async listSnapshots() {
    return this.snaps;
  }
  async saveFlow(f: CashFlow) {
    this.flows.push(f);
  }
  async deleteFlow(id: string) {
    const n = this.flows.length;
    this.flows = this.flows.filter((f) => f.id !== id);
    return this.flows.length < n;
  }
  async listFlows() {
    return this.flows;
  }
}

describe('EquityAdmin.tick', () => {
  const accounts = [
    {
      id: 'poly',
      label: 'Poly',
      enabled: true,
      config: { venue: 'polymarket' },
    },
    { id: 'emp', label: 'Emp', enabled: true, config: { venue: 'csgoempire' } },
    {
      id: 'off',
      label: 'Off',
      enabled: false,
      config: { venue: 'csgoempire' },
    },
  ] as unknown as TradingAccount[];
  const accountRepo = {
    list: async () => accounts,
    get: async (id: string) => accounts.find((a) => a.id === id) ?? null,
    save: async () => undefined,
    delete: async () => false,
  };
  const openTrade = {
    trade: {
      mode: 'live',
      status: 'filled',
      csgoempireAccountId: 'emp',
      legs: [{ venue: 'csgoempire', filledAmount: 40, avgPrice: 2 }],
      book: null,
      polymarket: null,
    },
    settlement: null,
  };
  const settled = { ...openTrade, settlement: { pnl: 1 } };
  const trades = {
    accountTrades: async () => [openTrade, settled] as never,
  };
  const profiles = { get: async () => null };

  it('chụp mỗi tài khoản đang bật một lần mỗi ngày; csgoempire cộng tiền đang cược', async () => {
    const repo = new MemRepo();
    let calls = 0;
    let fail = true;
    const checker = {
      check: async (a: TradingAccount): Promise<TradingAccountCheck> => {
        calls++;
        if (a.id === 'emp' && fail)
          throw new Error('CSGOEMPIRE_BALANCE_UNAVAILABLE');
        return {
          accountId: a.id,
          venue: a.config.venue,
          label: a.label,
          remoteId: null,
          remoteName: null,
          wallet: null,
          cash: 100,
          allowance: null,
          positions: a.config.venue === 'polymarket' ? 50 : null,
          halted: null,
          matchesConfig: true,
          checkedAt: midnight('2026-11-19'),
        };
      },
    };
    const admin = new EquityAdmin(
      repo,
      accountRepo,
      checker,
      trades,
      profiles,
      TZ,
    );
    const t0 = midnight('2026-11-19');
    expect(await admin.tick(t0)).toBe(1);
    expect(admin.status(t0).errors.emp?.error).toBe(
      'CSGOEMPIRE_BALANCE_UNAVAILABLE',
    );
    // lỗi: chưa tới lúc thử lại → không đọc lại
    fail = false;
    expect(await admin.tick(t0 + 60_000)).toBe(0);
    expect(calls).toBe(2);
    expect(await admin.tick(t0 + 6 * 60_000)).toBe(1);
    expect(await admin.tick(t0 + 7 * 60_000)).toBe(0);
    expect(calls).toBe(3);
    const byId = Object.fromEntries(repo.snaps.map((s) => [s.accountId, s]));
    expect(byId.poly).toMatchObject({
      day: '2026-11-19',
      cash: 100,
      positions: 50,
      total: 150,
    });
    expect(byId.emp).toMatchObject({ cash: 100, openStake: 40, total: 140 });
    expect(byId.off).toBeUndefined();
  });

  it('rút tay ghi âm, nạp tay ghi dương', async () => {
    const repo = new MemRepo();
    const admin = new EquityAdmin(
      repo,
      accountRepo,
      {
        check: async () => {
          throw new Error('x');
        },
      },
      trades,
      profiles,
      TZ,
    );
    const w = await admin.addFlow({
      accountId: 'poly',
      kind: 'withdrawal',
      amount: 30,
      at: 1,
      note: ' rút ',
      by: 'u',
    });
    const d = await admin.addFlow({
      accountId: 'poly',
      kind: 'deposit',
      amount: -20,
      at: 2,
      note: '',
      by: null,
    });
    expect(w).toMatchObject({
      status: 'SUCEED',
      data: { amount: -30, note: 'rút' },
    });
    expect(d).toMatchObject({ status: 'SUCEED', data: { amount: 20 } });
    expect(
      await admin.addFlow({
        accountId: 'nope',
        kind: 'deposit',
        amount: 1,
        at: 1,
        note: '',
        by: null,
      }),
    ).toEqual({ status: 'NOT_FOUND' });
  });
});
