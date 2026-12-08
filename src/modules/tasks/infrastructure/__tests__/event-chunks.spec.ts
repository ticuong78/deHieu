import { chunkEvents } from '../polymarket/event-chunks.js';

const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));

const ev = (id: number, markets: number, pad = 100) => ({
  id: String(id),
  markets: Array.from({ length: markets }, (_, i) => ({
    conditionId: `${id}-${i}`,
    sports: { sportsMarketType: i === 0 ? 'moneyline' : 'totals' },
    pad: 'x'.repeat(pad),
  })),
});

describe('chunkEvents', () => {
  it('mọi lô ≤ ngân sách, giữ nguyên thứ tự và không mất event', () => {
    const events = Array.from({ length: 50 }, (_, i) => ev(i, 5));
    const chunks = chunkEvents(events, 4_000);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(bytes(c)).toBeLessThanOrEqual(4_000);
    expect(chunks.flat()).toEqual(events);
  });

  it('dưới ngân sách → một lô', () => {
    const events = [ev(1, 2), ev(2, 2)];
    expect(chunkEvents(events)).toEqual([events]);
  });

  it('trang rỗng vẫn là một lô (giữ số pages cho đối chiếu)', () => {
    expect(chunkEvents([])).toEqual([[]]);
  });

  it('một event quá lớn → tách market, mỗi mảnh kèm moneyline, không mất market', () => {
    const big = ev(7, 40, 200);
    const chunks = chunkEvents([ev(1, 1), big, ev(2, 1)], 3_000);
    for (const c of chunks) expect(bytes(c)).toBeLessThanOrEqual(3_000);
    const pieces = chunks
      .flat()
      .filter((e) => (e as { id: string }).id === '7') as ReturnType<
      typeof ev
    >[];
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.markets[0]?.conditionId).toBe('7-0');
    const ids = new Set(
      pieces.flatMap((p) => p.markets.map((m) => m.conditionId)),
    );
    expect(ids.size).toBe(40);
    // thứ tự event giữ nguyên
    const order = chunks.flat().map((e) => (e as { id: string }).id);
    expect(order[0]).toBe('1');
    expect(order.at(-1)).toBe('2');
  });
});
