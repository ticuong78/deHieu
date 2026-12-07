import 'server-only';
import type { BackendResponse } from './backend';
import type {
  CashFlow,
  EquityPoint,
  EquityReport,
  EquityRow,
  ExposureView,
  RebalanceView,
  TradeAttempt,
  TradeLegRecord,
} from './trading-types';

/**
 * Dữ liệu mẫu cho các trang Phân tích (chế độ mẫu ARB_MOCK, không có backend):
 * lệnh thật, vốn theo ngày, sổ phơi nhiễm, cân bằng hai sàn. Sinh tất định theo chỉ số.
 */

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const dayOf = (at: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));

const MATCHES: [string, [string, string], string][] = [
  ['cs2', ['vitality', 'spirit'], 'match-winner'],
  ['lol', ['t1', 'gen.g'], 'handicap'],
  ['dota2', ['team liquid', 'falcons'], 'match-winner'],
  ['cs2', ['faze', 'mouz'], 'total-maps'],
  ['valorant', ['prx', 'sentinels'], 'match-winner'],
  ['cs2', ['navi', 'g2'], 'map-1-winner'],
];
const TIERS: [string, number][] = [
  ['Phổ thông', 0.015],
  ['VIP', 0.03],
  ['sVIP', 0.05],
  ['Nghi ngờ', 0.08],
];
const SKIP_CODES = ['NO_EDGE', 'NO_EDGE', 'NO_EDGE', 'INSUFFICIENT_DEPTH', 'INSUFFICIENT_DEPTH', 'LOW_PROFIT', 'ALREADY_ENTERED', 'LOW_DAILY_RETURN', 'CAP_REACHED', 'STALE_SIGNAL'];

const leg = (venue: string, at: number, price: number, signal: number, amount: number, ok: boolean, latency: number): TradeLegRecord => ({
  venue,
  accountId: venue === 'polymarket' ? 'acc-poly-1' : 'acc-empire-1',
  side: venue === 'polymarket' ? 1 : 0,
  pick: '',
  signalPrice: signal,
  requestedPrice: signal,
  requestedAmount: amount,
  filledAmount: ok ? amount : 0,
  avgPrice: ok ? price : 0,
  fee: 0,
  cost: ok ? r2(amount * (venue === 'polymarket' ? price : 1)) : 0,
  status: ok ? 'filled' : 'rejected',
  marketRef: null,
  orderRef: null,
  sentAt: at,
  ackedAt: at + latency,
  filledAt: ok ? at + latency : null,
  error: ok ? null : 'odds changed',
});

function buildLiveTrades(now: number): TradeAttempt[] {
  const out: TradeAttempt[] = [];
  for (let i = 0; i < 140; i++) {
    const createdAt = now - (i * 30 * DAY) / 140 - ((i * 7919) % 3_600_000);
    const [sport, teams, market] = MATCHES[i % MATCHES.length]!;
    const tierIdx = i % 9 === 0 ? 3 : i % 5 === 0 ? 2 : i % 2 ? 1 : 0;
    const [tierName, base] = TIERS[tierIdx]!;
    const signalMargin = base + ((i * 13) % 20) / 1000;
    const skip = i % 4 === 3;
    const partial = !skip && i % 47 === 5;
    const status = skip ? 'skipped' : partial ? 'partial' : 'filled';
    const stake = skip ? 0 : [50, 100, 200, 250][tierIdx]! * (0.6 + ((i * 3) % 5) / 10);
    const slip = tierIdx === 3 ? 0.05 : 0.002 + ((i * 11) % 7) / 1000;
    const netMargin = skip ? 0 : signalMargin - slip;
    const odds = 1.95 + ((i * 7) % 9) / 40;
    const polyPrice = r2(1 / odds - 0.02);
    const shares = Math.round((stake * odds) / 1);
    const totalCost = skip ? 0 : r2(stake + shares * polyPrice);
    const profit = skip ? 0 : r2(totalCost * netMargin);
    const startsAt = createdAt + (2 + ((i * 17) % 110)) * 3_600_000;
    const recv = createdAt - 400;
    const pmMs = 160 + ((i * 37) % 260);
    const ceMs = 220 + ((i * 53) % 480);
    out.push({
      id: `live:${i}`,
      profileId: 'prof-a',
      mode: 'live',
      signalId: `live-sig-${i}`,
      room: `room:${sport}:${teams.join('~')}:${market}`,
      sport,
      market,
      teams,
      phase: 'prematch',
      comboId: 'sptpub>0|polymarket>1',
      status,
      reason: skip ? SKIP_CODES[i % SKIP_CODES.length]! : null,
      signalMargin,
      tierName,
      book: { tenant: 'sptpub', side: 0, pick: teams[0], odds, stake: r2(stake), startsAt },
      polymarket: skip
        ? null
        : { tenant: 'polymarket', side: 1, pick: teams[1], odds: r2(1 / polyPrice), tokenId: `t${i}`, shares, avgPrice: polyPrice, fee: 0, cost: r2(shares * polyPrice), startsAt },
      totalCost,
      payout: skip ? 0 : shares,
      profit,
      netMargin,
      latencyMs: 90 + ((i * 29) % 160),
      detail: skip ? {} : { submitted: true, execution: { prepareMs: 40, fireAgeMs: 300, polymarketMs: pmMs, csgoempireMs: ceMs, gapMs: 20 }, ...(i % 6 === 1 ? { manual: { by: 'admin' } } : {}) },
      createdAt,
      csgoempireAccountId: 'acc-empire-1',
      polymarketAccountId: 'acc-poly-1',
      timing: { signalIssuedAt: recv - 200, receivedAt: recv, marketDataAt: recv + 100 + ((i * 19) % 220), decidedAt: recv + 340 + ((i * 5) % 30) },
      legs: skip
        ? []
        : [
            leg('polymarket', createdAt, polyPrice, polyPrice - 0.004, shares, true, pmMs),
            leg('csgoempire', createdAt + pmMs, odds, odds, r2(stake), !partial, ceMs),
          ],
    });
  }
  return out;
}

let cache: { at: number; trades: TradeAttempt[] } | null = null;
/** Lệnh thật mẫu (30 ngày gần nhất), dựng lại mỗi giờ để mốc thời gian luôn mới. */
export function mockLiveTrades(): TradeAttempt[] {
  const now = Date.now();
  if (!cache || now - cache.at > 3_600_000) cache = { at: now, trades: buildLiveTrades(now) };
  return cache.trades;
}

/** pairPnl mẫu cho lệnh thật đã qua giờ có kết quả (dùng trong báo cáo tài khoản). */
export function mockRealized(t: TradeAttempt): number | null {
  const start = t.book?.startsAt;
  if (!start || start + 3 * 3_600_000 > Date.now() || !(t.totalCost > 0)) return null;
  const i = Number(t.id.split(':')[1]);
  if (t.status === 'partial') return r2(-t.totalCost * 0.08);
  const keep = t.tierName === 'Nghi ngờ' ? -0.6 : t.tierName === 'Phổ thông' ? 0.7 : 0.92;
  return r2(t.profit * keep + ((i % 5) - 2) * 0.3);
}

function equityReport(search: URLSearchParams): EquityReport {
  const now = Date.now();
  const since = Number(search.get('since') ?? 0) || now - 90 * DAY;
  const days = Math.min(120, Math.max(2, Math.ceil((now - since) / DAY)));
  const flowDay = Math.floor(days * 0.6);
  const points: EquityPoint[] = [];
  const flows: CashFlow[] = [];
  let total = 11_196;
  for (let k = days; k >= 0; k--) {
    const at = now - k * DAY;
    const idx = days - k;
    const pnl = idx === 0 ? 0 : r2(Math.sin(idx * 1.7) * 18 + 26 - (idx % 13 === 6 ? 90 : 0));
    let flow = 0;
    if (idx === flowDay) {
      flow = 500;
      flows.push({ id: `flow-${idx}`, accountId: 'acc-poly-1', kind: 'deposit', amount: 500, at, note: 'nạp thêm', by: 'admin', createdAt: at });
    }
    total = r2(total + pnl + flow);
    const pmCash = r2(total * 0.65 * 0.34);
    const pmPos = r2(total * 0.65 - pmCash);
    const ceCash = r2(total * 0.35 * 0.41);
    const ceOpen = r2(total * 0.35 - ceCash);
    points.push({
      day: dayOf(at),
      takenAt: at,
      total,
      byVenue: {
        polymarket: { cash: pmCash, positions: pmPos, openStake: 0, total: r2(pmCash + pmPos) },
        csgoempire: { cash: ceCash, positions: 0, openStake: ceOpen, total: r2(ceCash + ceOpen) },
      },
      accounts: [],
    });
  }
  const rows: EquityRow[] = points.map((p, i) => {
    const next = points[i + 1];
    const end = next ?? p;
    const fl = flows.filter((f) => dayOf(f.at) === (next?.day ?? ''));
    const dep = fl.reduce((a, f) => a + f.amount, 0);
    const change = r2(end.total - p.total);
    const pnl = r2(change - dep);
    return {
      key: p.day,
      start: p,
      end,
      open: !next,
      change,
      deposits: dep,
      withdrawals: 0,
      adjustments: 0,
      pnl,
      pnlPct: p.total ? pnl / p.total : null,
      flows: fl,
      incomparable: false,
      unexplained: false,
    };
  });
  return { timeZone: 'Asia/Ho_Chi_Minh', period: 'day', generatedAt: now, points, rows: rows.reverse(), pendingFlows: [] };
}

function exposure(): ExposureView {
  const used = [640, 520, 480, 410, 300, 180];
  return {
    available: true,
    error: null,
    matches: MATCHES.map(([sport, teams], i) => ({ match: `${sport}:${teams.join('~')}`, usedUsd: used[i]!, capUsd: 1000, ttlMs: 3_600_000, profiles: [] })),
    entries: MATCHES.map(([sport, teams, market], i) => ({
      profileId: 'prof-a',
      profileName: 'Trader A',
      room: `room:${sport}:${teams.join('~')}:${market}`,
      comboId: 'sptpub>0|polymarket>1',
      tierId: 't',
      tierName: 'VIP',
      count: 1 + (i % 3),
      max: 3,
      ttlMs: 3_600_000,
    })),
  };
}

/** GET trading/equity · equity/status · exposure · rebalance ở chế độ mẫu. */
export function mockAnalytics(method: string, path: string, search: URLSearchParams): BackendResponse | null {
  if (method !== 'GET') return null;
  const ok = (body: unknown): BackendResponse => ({ status: 200, body });
  if (path === 'trading/equity') return ok(equityReport(search));
  if (path === 'trading/equity/status')
    return ok({ timeZone: 'Asia/Ho_Chi_Minh', today: dayOf(Date.now()), running: false, errors: {} });
  if (path === 'trading/equity/flows') return ok([]);
  if (path === 'trading/exposure') return ok(exposure());
  if (path === 'trading/rebalance') return ok({ empireShare: 0.35, suggestions: [] } satisfies RebalanceView);
  return null;
}
