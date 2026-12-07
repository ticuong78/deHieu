/**
 * Phân tích hiệu suất / vốn / khớp lệnh: hàm thuần tính từ dữ liệu backend thật
 * (trading/trades, trading/equity, trading/accounts/:id/report, trading/exposure…).
 * Không có số minh hoạ: thiếu dữ liệu → null, giao diện hiện "—" và ghi rõ thiếu gì.
 */
import type { EquityRow, ReportTrade, TradeAttempt, TradeLegRecord } from './trading-types';

export const DAY_MS = 86_400_000;
/** Trận coi như có kết quả sau giờ bắt đầu + 3 giờ (quy ước của lịch giải phóng vốn). */
export const SETTLE_AFTER_MS = 3 * 3_600_000;
export const TZ = 'Asia/Ho_Chi_Minh';

// ------------------------------------------------------------------ định dạng (kiểu Việt Nam)

const nf = (d: number) =>
  new Intl.NumberFormat('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d });
const NF0 = nf(0);
const NF1 = nf(1);
const NF2 = nf(2);
const fmt = (n: number, d: number) => (d === 0 ? NF0 : d === 1 ? NF1 : d === 2 ? NF2 : nf(d)).format(Math.abs(n));
const MINUS = '−';

/** 12480.2 → "12.480,20 $"; âm dùng dấu trừ thật. */
export const usd = (n: number | null | undefined, d = 2): string =>
  n == null || !Number.isFinite(n) ? '—' : `${n < 0 ? MINUS : ''}${fmt(n, d)} $`;
export const usdSigned = (n: number | null | undefined, d = 2): string =>
  n == null || !Number.isFinite(n) ? '—' : `${n > 0 ? '+' : n < 0 ? MINUS : ''}${fmt(n, d)} $`;
/** Tỉ lệ 0.861 → "86,1%". */
export const pct = (r: number | null | undefined, d = 1): string =>
  r == null || !Number.isFinite(r) ? '—' : `${r < 0 ? MINUS : ''}${fmt(r * 100, d)}%`;
export const pctSigned = (r: number | null | undefined, d = 1): string =>
  r == null || !Number.isFinite(r) ? '—' : `${r > 0 ? '+' : r < 0 ? MINUS : ''}${fmt(r * 100, d)}%`;
export const num = (n: number | null | undefined, d = 0): string =>
  n == null || !Number.isFinite(n) ? '—' : `${n < 0 ? MINUS : ''}${fmt(n, d)}`;
/** Điểm phần trăm: 0.042 → "4,2 điểm". */
export const pts = (r: number | null | undefined, d = 1, signed = false): string =>
  r == null || !Number.isFinite(r)
    ? '—'
    : `${signed && r > 0 ? '+' : r < 0 ? MINUS : ''}${fmt(r * 100, d)} điểm`;

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
/** Ngày theo giờ Việt Nam: "2026-12-07". */
export const dayKey = (at: number): string => dayFmt.format(new Date(at));
/** "2026-12-07" → "07/12". */
export const ddmm = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
export const ddmmHM = (at: number): string => {
  const d = new Date(at);
  const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', timeZone: TZ });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
  return `${date} ${time}`;
};

// ------------------------------------------------------------------ khoảng thời gian

export type RangeKey = '7d' | '30d' | '90d' | 'ytd' | 'all';
export const RANGE_LABEL: Record<RangeKey, string> = {
  '7d': '7N',
  '30d': '30N',
  '90d': '90N',
  ytd: 'Từ đầu năm',
  all: 'Tất cả',
};
export const RANGE_DAYS: Partial<Record<RangeKey, number>> = { '7d': 7, '30d': 30, '90d': 90 };

/** Mốc bắt đầu (ms) của khoảng; null = không giới hạn. */
export function rangeSince(range: RangeKey, now = Date.now()): number | null {
  const days = RANGE_DAYS[range];
  if (days) return now - days * DAY_MS;
  if (range === 'ytd') {
    const year = dayKey(now).slice(0, 4);
    return Date.parse(`${year}-01-01T00:00:00+07:00`);
  }
  return null;
}
export const rangeName = (range: RangeKey): string =>
  RANGE_DAYS[range] ? `${RANGE_DAYS[range]} ngày` : range === 'ytd' ? 'từ đầu năm' : 'toàn bộ';

// ------------------------------------------------------------------ lệnh

export const isLive = (t: TradeAttempt) => t.mode === 'live';
/** Lệnh đã vào (ít nhất một chân có tiền). */
export const isEntered = (t: TradeAttempt) => t.status === 'filled' || t.status === 'partial';
export const isManual = (t: TradeAttempt) => !!(t.detail as { manual?: unknown })?.manual;
export const startsAtOf = (t: TradeAttempt): number | null => t.book?.startsAt ?? t.polymarket?.startsAt ?? null;
export const settleAtOf = (t: TradeAttempt): number | null => {
  const s = startsAtOf(t);
  return s == null ? null : s + SETTLE_AFTER_MS;
};
/** Số ngày vốn bị khoá: từ lúc vào lệnh tới giờ bắt đầu + 3 giờ. */
export const lockDaysOf = (t: TradeAttempt): number | null => {
  const s = settleAtOf(t);
  return s == null ? null : Math.max(0, s - t.createdAt) / DAY_MS;
};

export function quantile(values: number[], q: number): number | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const i = (v.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return v[lo]! + (v[hi]! - v[lo]!) * (i - lo);
}
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : null);

/** Lãi/lỗ cả cặp đã có kết quả, theo id lệnh (từ báo cáo tài khoản). */
export type RealizedMap = Map<string, number>;
export function realizedMap(reports: { trades: ReportTrade[] }[]): RealizedMap {
  const m: RealizedMap = new Map();
  for (const r of reports) for (const t of r.trades) if (t.pairPnl != null && !m.has(t.id)) m.set(t.id, t.pairPnl);
  return m;
}

// ------------------------------------------------------------------ vốn

export interface Drawdown {
  amount: number;
  ratio: number;
  from: string;
  to: string;
  recovered: boolean;
}

/**
 * Sụt giảm lớn nhất trên đường lãi thật cộng dồn (đã trừ nạp/rút) — không bị nạp/rút làm méo.
 * Tỉ lệ = mức sụt ÷ vốn tại đỉnh.
 */
export function maxDrawdown(rows: EquityRow[]): Drawdown | null {
  const days = [...rows].filter((r) => r.end !== r.start).sort((a, b) => a.key.localeCompare(b.key));
  if (!days.length) return null;
  let cum = 0;
  let peak = 0;
  let peakDay = days[0]!.key;
  let peakEquity = days[0]!.start.total;
  let best: Drawdown | null = null;
  for (const r of days) {
    cum += r.pnl;
    if (cum >= peak) {
      if (best && !best.recovered && best.to <= r.key) best.recovered = true;
      peak = cum;
      peakDay = r.key;
      peakEquity = r.end.total;
      continue;
    }
    const dd = peak - cum;
    if (!best || dd > best.amount) {
      best = { amount: dd, ratio: peakEquity > 0 ? dd / peakEquity : 0, from: peakDay, to: r.key, recovered: false };
    }
  }
  return best && best.amount > 0 ? best : null;
}

// ------------------------------------------------------------------ hạng kèo

export interface TierAgg {
  tier: string;
  trades: number;
  staked: number;
  expected: number;
  /** Chỉ lệnh đã có kết quả. */
  settled: number;
  settledExpected: number;
  realized: number;
  /** Σ vốn × ngày khoá của lệnh đã có kết quả (mẫu số lãi/ngày khoá). */
  settledCapitalDays: number;
  lockDays: number[];
  signalMargins: number[];
  entryMargins: number[];
  settledCost: number;
}

export function groupTrades(trades: TradeAttempt[], realized: RealizedMap, keyOf: (t: TradeAttempt) => string): TierAgg[] {
  const m = new Map<string, TierAgg>();
  for (const t of trades) {
    const k = keyOf(t);
    let a = m.get(k);
    if (!a) {
      a = {
        tier: k,
        trades: 0,
        staked: 0,
        expected: 0,
        settled: 0,
        settledExpected: 0,
        realized: 0,
        settledCapitalDays: 0,
        lockDays: [],
        signalMargins: [],
        entryMargins: [],
        settledCost: 0,
      };
      m.set(k, a);
    }
    a.trades += 1;
    a.staked += t.totalCost;
    a.expected += t.profit;
    a.signalMargins.push(t.signalMargin);
    a.entryMargins.push(t.netMargin);
    const days = lockDaysOf(t);
    if (days != null) a.lockDays.push(days);
    const pnl = realized.get(t.id);
    if (pnl != null) {
      a.settled += 1;
      a.settledExpected += t.profit;
      a.realized += pnl;
      a.settledCost += t.totalCost;
      if (days != null) a.settledCapitalDays += t.totalCost * Math.max(days, 1 / 24);
    }
  }
  return [...m.values()];
}

// ------------------------------------------------------------------ khớp lệnh

const legOf = (t: TradeAttempt, venue: string): TradeLegRecord | undefined => t.legs.find((l) => l.venue === venue);

/** Trượt giá chân Polymarket (USD, dương = mất): (giá khớp TB − giá lúc phát kèo) × số share. */
export function polymarketSlippageUsd(t: TradeAttempt): number | null {
  const l = legOf(t, 'polymarket');
  if (!l || !(l.filledAmount > 0) || !(l.avgPrice > 0) || !(l.signalPrice > 0)) return null;
  return (l.avgPrice - l.signalPrice) * l.filledAmount;
}

/** Nhận kèo → hai chân xong (ms). */
export function endToEndMs(t: TradeAttempt): number | null {
  if (!t.timing) return null;
  const done = t.legs.map((l) => l.filledAt ?? l.ackedAt).filter((x): x is number => x != null);
  if (!done.length) return null;
  return Math.max(...done) - t.timing.receivedAt;
}

export interface Execution {
  polymarketMs: number | null;
  csgoempireMs: number | null;
}
export const executionOf = (t: TradeAttempt): Execution | null =>
  ((t.detail as { execution?: Execution }).execution ?? null) as Execution | null;
export const submittedOf = (t: TradeAttempt): boolean =>
  !!(t.detail as { submitted?: boolean }).submitted || isEntered(t);

/** Chân đã khớp / chân lỗi của lệnh khớp một chân. */
export function splitLegs(t: TradeAttempt): { filled: TradeLegRecord | null; failed: TradeLegRecord | null } {
  const filled = t.legs.find((l) => l.filledAmount > 0) ?? null;
  const failed = t.legs.find((l) => l !== filled && !(l.filledAmount > 0)) ?? null;
  return { filled, failed };
}

/** CSV đơn giản (dấu phẩy, bọc ngoặc kép khi cần). */
export function toCsv(rows: (string | number | null)[][]): string {
  return rows
    .map((r) =>
      r
        .map((c) => {
          const s = c == null ? '' : String(c);
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    )
    .join('\n');
}

export function downloadText(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const blob = new Blob(['﻿', text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
