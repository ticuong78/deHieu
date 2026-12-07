import { describe, expect, it } from 'vitest';
import { planProactive, type TradeUnit } from '../balance-rebalance.js';

const o = { reserveTrades: 3, driftPct: 10 };
const unit: TradeUnit = { csgoempire: 10, polymarket: 18, minFraction: 1 };

describe('cân bằng chủ động (planProactive)', () => {
  it('mỗi bên còn đủ dự trữ lệnh → giữ nguyên', () => {
    const d = planProactive({ csgoempire: 50, polymarket: 100 }, unit, 0.35, o);
    expect(d.kind).toBe('hold');
    expect(d.kind === 'hold' && d.reason).toMatch(/^RESERVE_OK/);
  });

  it('csgoempire chỉ còn 1 lệnh → chuyển từ Polymarket (theo lệnh)', () => {
    const d = planProactive({ csgoempire: 12, polymarket: 200 }, unit, 0.35, o);
    expect(d).toMatchObject({
      kind: 'transfer',
      basis: 'trades',
      plan: { from: 'polymarket', to: 'csgoempire' },
    });
  });

  it('tổng hai bên không đủ một lệnh → báo nạp thêm, không chuyển', () => {
    const d = planProactive({ csgoempire: 5, polymarket: 10 }, unit, 0.35, o);
    expect(d.kind === 'hold' && d.reason).toMatch(/^INSUFFICIENT_TOTAL/);
  });

  it('chưa biết tiền một lệnh: lệch ít thì giữ, lệch nhiều thì chuyển theo tỉ lệ', () => {
    const near = planProactive(
      { csgoempire: 30, polymarket: 70 },
      null,
      0.35,
      o,
    );
    expect(near.kind === 'hold' && near.reason).toMatch(
      /^(WITHIN_BAND|BALANCED)/,
    );
    const far = planProactive(
      { csgoempire: 10, polymarket: 90 },
      null,
      0.35,
      o,
    );
    expect(far).toMatchObject({
      kind: 'transfer',
      basis: 'ratio',
      plan: { from: 'polymarket', to: 'csgoempire' },
    });
  });
});
