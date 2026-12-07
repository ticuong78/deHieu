import type { OperationStatus } from '../../../shared/domain/domain-repository.js';
import type { TradingVenue } from '../domain/trading-account.js';
import { periodKeys } from './account-report.js';
import {
  legAmounts,
  type TradeSettlementRepository,
} from './trade-settlement.js';
import type {
  TraderProfileRepository,
  TradingAccountChecker,
  TradingAccountRepository,
} from './trading.ports.js';

/**
 * Vốn thật theo ngày (checkpoint). Mỗi ngày (theo múi giờ cấu hình, mặc định Asia/Ho_Chi_Minh) ghi
 * MỘT lần số dư thật của từng tài khoản ngay sau 0h00:
 *   polymarket = Cash USDC + giá trị vị thế đang mở (Portfolio)
 *   csgoempire = Cash + tiền cược BetBy của lệnh thật chưa có kết quả (tiền đang nằm trong cược)
 * Lãi thật của một kỳ = vốn đầu kỳ sau → vốn đầu kỳ này, trừ tiền nạp/rút tay ghi ở nhật ký.
 * Khác lãi "giấy" (dự kiến lúc vào lệnh): con số này là tiền thật trên hai sàn.
 */

export interface EquitySnapshot {
  readonly accountId: string;
  readonly venue: TradingVenue;
  readonly label: string;
  /** Ngày checkpoint (YYYY-MM-DD theo `timeZone`). */
  readonly day: string;
  readonly timeZone: string;
  /** Lúc đọc được số dư thật (thường vài giây sau 0h00; muộn hơn nếu app chưa chạy / đọc lỗi). */
  readonly takenAt: number;
  readonly cash: number;
  /** polymarket: giá trị vị thế đang mở; csgoempire: 0. */
  readonly positions: number;
  /** csgoempire: tiền cược của lệnh thật chưa có kết quả; polymarket: 0 (đã nằm trong positions). */
  readonly openStake: number;
  /** cash + positions + openStake. */
  readonly total: number;
  /** 'auto' = job 0h00; 'manual' = người bấm chụp lại. */
  readonly source: 'auto' | 'manual';
}

export const CASH_FLOW_KINDS = ['deposit', 'withdrawal', 'adjustment'] as const;
export type CashFlowKind = (typeof CASH_FLOW_KINDS)[number];

/** Nhật ký nạp/rút tay: giải thích các lần vốn tăng vọt / tụt mạnh không do giao dịch. */
export interface CashFlow {
  readonly id: string;
  readonly accountId: string;
  readonly kind: CashFlowKind;
  /** Có dấu: nạp > 0, rút < 0, điều chỉnh tùy dấu. */
  readonly amount: number;
  /** Thời điểm tiền vào/ra tài khoản (quyết định kỳ nào chịu khoản này). */
  readonly at: number;
  readonly note: string;
  readonly by: string | null;
  readonly createdAt: number;
}

export interface EquityRepository {
  /** Ghi đè snapshot cùng (tài khoản, ngày). */
  saveSnapshot(s: EquitySnapshot): Promise<void>;
  /** Ngày đã có snapshot của các tài khoản (để job biết còn thiếu ai). */
  snapshotAccounts(day: string): Promise<string[]>;
  listSnapshots(q: {
    since?: number;
    accountIds?: readonly string[];
  }): Promise<EquitySnapshot[]>;
  saveFlow(f: CashFlow): Promise<void>;
  deleteFlow(id: string): Promise<boolean>;
  listFlows(q: {
    since?: number;
    accountIds?: readonly string[];
  }): Promise<CashFlow[]>;
}
export const EQUITY_REPOSITORY = Symbol('EQUITY_REPOSITORY');

export const EQUITY_PERIODS = [
  'day',
  'week',
  'month',
  'quarter',
  'year',
] as const;
export type EquityPeriod = (typeof EQUITY_PERIODS)[number];

export interface EquityPoint {
  readonly day: string;
  /** Lúc đọc sớm nhất trong các tài khoản của ngày đó. */
  readonly takenAt: number;
  readonly total: number;
  readonly byVenue: Readonly<
    Record<
      TradingVenue,
      { cash: number; positions: number; openStake: number; total: number }
    >
  >;
  readonly accounts: readonly {
    readonly accountId: string;
    readonly venue: TradingVenue;
    readonly label: string;
    readonly total: number;
    readonly takenAt: number;
  }[];
}

export interface EquityRow {
  /** Khóa kỳ: 2026-11-19 · 2026-11 · 2026-Q4 · 2026 · thứ Hai đầu tuần. */
  readonly key: string;
  /** Checkpoint mở kỳ (0h00 ngày đầu tiên có số liệu của kỳ). */
  readonly start: EquityPoint;
  /** Checkpoint đóng kỳ = checkpoint mở của kỳ sau; null khi kỳ chưa hết → dùng checkpoint mới nhất. */
  readonly end: EquityPoint;
  /** Kỳ chưa kết thúc (end là checkpoint mới nhất trong kỳ). */
  readonly open: boolean;
  /** Vốn thay đổi thô: end − start (gồm cả nạp/rút). */
  readonly change: number;
  readonly deposits: number;
  readonly withdrawals: number;
  readonly adjustments: number;
  /** Lãi/lỗ thật do giao dịch = change − (nạp + rút + điều chỉnh). */
  readonly pnl: number;
  /** pnl ÷ vốn đầu kỳ (sau khi cộng tiền nạp trong kỳ). */
  readonly pnlPct: number | null;
  /** Các khoản nạp/rút tay trong kỳ — ghi chú cho các lần vốn tăng vọt / tụt mạnh. */
  readonly flows: readonly CashFlow[];
  /** Hai checkpoint không cùng bộ tài khoản (thiếu / thêm tài khoản) → so sánh không chuẩn. */
  readonly incomparable: boolean;
  /**
   * Biến động lớn chưa có ghi chú: |pnl| ≥ max(20$, 10% vốn đầu kỳ). Thường là nạp/rút tay chưa ghi
   * vào nhật ký.
   */
  readonly unexplained: boolean;
}

export interface EquityReport {
  readonly timeZone: string;
  readonly period: EquityPeriod;
  readonly generatedAt: number;
  readonly points: readonly EquityPoint[];
  /** Mới nhất trước. */
  readonly rows: readonly EquityRow[];
  /** Khoản nạp/rút sau checkpoint mới nhất (chưa thuộc kỳ nào). */
  readonly pendingFlows: readonly CashFlow[];
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const emptyVenue = () => ({ cash: 0, positions: 0, openStake: 0, total: 0 });

/** Gộp snapshot từng tài khoản thành checkpoint theo ngày (tăng dần). */
export function equityPoints(snaps: readonly EquitySnapshot[]): EquityPoint[] {
  const byDay = new Map<string, EquitySnapshot[]>();
  for (const s of snaps) {
    const list = byDay.get(s.day) ?? [];
    list.push(s);
    byDay.set(s.day, list);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([day, list]) => {
      const byVenue = { polymarket: emptyVenue(), csgoempire: emptyVenue() };
      for (const s of list) {
        const v = byVenue[s.venue];
        v.cash = r6(v.cash + s.cash);
        v.positions = r6(v.positions + s.positions);
        v.openStake = r6(v.openStake + s.openStake);
        v.total = r6(v.total + s.total);
      }
      return {
        day,
        takenAt: Math.min(...list.map((s) => s.takenAt)),
        total: r6(list.reduce((a, s) => a + s.total, 0)),
        byVenue,
        accounts: list
          .map((s) => ({
            accountId: s.accountId,
            venue: s.venue,
            label: s.label,
            total: s.total,
            takenAt: s.takenAt,
          }))
          .sort((a, b) => a.accountId.localeCompare(b.accountId)),
      };
    });
}

const sameAccounts = (a: EquityPoint, b: EquityPoint) =>
  a.accounts.length === b.accounts.length &&
  a.accounts.every((x, i) => x.accountId === b.accounts[i]?.accountId);

/**
 * Bảng vốn theo kỳ (thuần). Kỳ K: mở = checkpoint đầu tiên trong K, đóng = checkpoint đầu tiên của
 * kỳ sau (kỳ cuối: checkpoint mới nhất, `open`). Tiền nạp/rút có `at` trong [mở, đóng) thuộc kỳ K.
 */
export function buildEquityReport(i: {
  readonly snapshots: readonly EquitySnapshot[];
  readonly flows: readonly CashFlow[];
  readonly period: EquityPeriod;
  readonly timeZone: string;
  readonly now?: number;
}): EquityReport {
  const points = equityPoints(i.snapshots);
  const flows = [...i.flows].sort((a, b) => a.at - b.at);
  // checkpoint lưu theo ngày ở múi giờ lúc chụp: khóa kỳ lấy từ chuỗi ngày (12h trưa UTC để không lệch ngày)
  const keyOf = (p: EquityPoint) =>
    periodKeys(Date.parse(`${p.day}T12:00:00Z`), 'UTC')[i.period];
  const groups: { key: string; points: EquityPoint[] }[] = [];
  for (const p of points) {
    const k = keyOf(p);
    const last = groups.at(-1);
    if (last && last.key === k) last.points.push(p);
    else groups.push({ key: k, points: [p] });
  }
  const rows: EquityRow[] = [];
  groups.forEach((g, idx) => {
    const start = g.points[0];
    const next = groups[idx + 1]?.points[0] ?? null;
    const end = next ?? g.points.at(-1)!;
    const inRow = flows.filter(
      (f) =>
        f.at >= start.takenAt &&
        (next ? f.at < next.takenAt : f.at < end.takenAt),
    );
    rows.push(row(g.key, start, end, !next, inRow));
  });
  const latest = points.at(-1);
  return {
    timeZone: i.timeZone,
    period: i.period,
    generatedAt: i.now ?? Date.now(),
    points,
    rows: rows.reverse(),
    pendingFlows: latest ? flows.filter((f) => f.at >= latest.takenAt) : flows,
  };
}

function row(
  key: string,
  start: EquityPoint,
  end: EquityPoint,
  open: boolean,
  flows: CashFlow[],
): EquityRow {
  const sum = (k: CashFlowKind) =>
    r6(flows.filter((f) => f.kind === k).reduce((a, f) => a + f.amount, 0));
  const deposits = sum('deposit');
  const withdrawals = sum('withdrawal');
  const adjustments = sum('adjustment');
  const change = r6(end.total - start.total);
  const pnl = r6(change - deposits - withdrawals - adjustments);
  const base = start.total + Math.max(0, deposits);
  return {
    key,
    start,
    end,
    open,
    change,
    deposits,
    withdrawals,
    adjustments,
    pnl,
    pnlPct: base > 0 && end !== start ? r6(pnl / base) : null,
    flows,
    incomparable: !sameAccounts(start, end),
    unexplained:
      end !== start && Math.abs(pnl) >= Math.max(20, 0.1 * start.total),
  };
}

/** Cổng đọc số dư thật một tài khoản (đúng luồng nút "Kiểm tra tài khoản"). */
export type EquityChecker = Pick<TradingAccountChecker, 'check'>;

const DAY_MS = 86_400_000;
/** Lệnh thật cũ hơn chừng này coi như đã có kết quả trên sàn (không tính vào tiền đang cược). */
const OPEN_STAKE_LOOKBACK_MS = 30 * DAY_MS;
/** Đọc lỗi → thử lại sau chừng này. */
const RETRY_MS = 5 * 60_000;

export interface EquityStatus {
  readonly timeZone: string;
  readonly today: string;
  readonly running: boolean;
  /** accountId → lỗi đọc gần nhất của ngày hôm nay. */
  readonly errors: Readonly<Record<string, { at: number; error: string }>>;
}

/** Chụp checkpoint vốn mỗi ngày + nhật ký nạp/rút tay + báo cáo theo kỳ. */
export class EquityAdmin {
  private _running: Promise<number> | null = null;
  private readonly _errors = new Map<
    string,
    { at: number; error: string; day: string }
  >();

  constructor(
    private readonly _repo: EquityRepository,
    private readonly _accounts: TradingAccountRepository,
    private readonly _checker: EquityChecker,
    private readonly _trades: Pick<TradeSettlementRepository, 'accountTrades'>,
    private readonly _profiles: Pick<TraderProfileRepository, 'get'>,
    readonly timeZone = 'Asia/Ho_Chi_Minh',
  ) {
    new Intl.DateTimeFormat('en', { timeZone }); // múi giờ sai → lỗi ngay khi khởi động
  }

  today(now = Date.now()): string {
    return periodKeys(now, this.timeZone).day;
  }

  status(now = Date.now()): EquityStatus {
    const today = this.today(now);
    return {
      timeZone: this.timeZone,
      today,
      running: this._running !== null,
      errors: Object.fromEntries(
        [...this._errors.entries()]
          .filter(([, e]) => e.day === today)
          .map(([id, e]) => [id, { at: e.at, error: e.error }]),
      ),
    };
  }

  /**
   * Một nhịp của job (gọi mỗi phút): tài khoản bật chưa có checkpoint hôm nay → đọc số dư thật.
   * Đọc lỗi thì thử lại sau RETRY_MS. `force` = chụp lại mọi tài khoản ngay (ghi đè checkpoint hôm nay).
   */
  tick(now = Date.now(), force = false): Promise<number> {
    this._running ??= this._tick(now, force).finally(() => {
      this._running = null;
    });
    return this._running;
  }

  private async _tick(now: number, force: boolean): Promise<number> {
    const day = this.today(now);
    const done = new Set(force ? [] : await this._repo.snapshotAccounts(day));
    const accounts = (await this._accounts.list()).filter(
      (a) => a.enabled && !done.has(a.id),
    );
    let saved = 0;
    for (const a of accounts) {
      const err = this._errors.get(a.id);
      if (!force && err && err.day === day && now - err.at < RETRY_MS) continue;
      try {
        const c = await this._checker.check(a);
        const positions = c.positions ?? 0;
        const openStake =
          a.config.venue === 'csgoempire'
            ? await this._openStake(a.id, now)
            : 0;
        await this._repo.saveSnapshot({
          accountId: a.id,
          venue: a.config.venue,
          label: a.label,
          day,
          timeZone: this.timeZone,
          takenAt: c.checkedAt,
          cash: r6(c.cash),
          positions: r6(positions),
          openStake,
          total: r6(c.cash + positions + openStake),
          source: force ? 'manual' : 'auto',
        });
        this._errors.delete(a.id);
        saved++;
      } catch (e) {
        this._errors.set(a.id, {
          at: now,
          day,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    return saved;
  }

  /** Tiền cược BetBy của lệnh thật đã khớp mà chưa có kết quả. */
  private async _openStake(accountId: string, now: number): Promise<number> {
    const rows = await this._trades.accountTrades({
      accountId,
      since: now - OPEN_STAKE_LOOKBACK_MS,
      limit: 20_000,
    });
    return r6(
      rows
        .filter(
          (r) =>
            r.trade.mode === 'live' &&
            (r.trade.status === 'filled' || r.trade.status === 'partial') &&
            r.trade.csgoempireAccountId === accountId &&
            !r.settlement,
        )
        .reduce((s, r) => s + legAmounts(r.trade).stake, 0),
    );
  }

  private async _scope(
    profileId?: string,
  ): Promise<OperationStatus<string[] | undefined>> {
    if (!profileId) return { status: 'SUCEED', data: undefined };
    const p = await this._profiles.get(profileId);
    if (!p) return { status: 'NOT_FOUND' };
    return {
      status: 'SUCEED',
      data: [p.csgoempireAccountId, p.polymarketAccountId],
    };
  }

  async report(q: {
    period: EquityPeriod;
    profileId?: string;
    since?: number;
  }): Promise<OperationStatus<EquityReport>> {
    const scope = await this._scope(q.profileId);
    if (scope.status !== 'SUCEED') return scope;
    const f = { since: q.since, accountIds: scope.data };
    const [snapshots, flows] = await Promise.all([
      this._repo.listSnapshots(f),
      this._repo.listFlows(f),
    ]);
    return {
      status: 'SUCEED',
      data: buildEquityReport({
        snapshots,
        flows,
        period: q.period,
        timeZone: this.timeZone,
      }),
    };
  }

  async addFlow(input: {
    accountId: string;
    kind: CashFlowKind;
    /** Dương. Rút → ghi âm; điều chỉnh giữ nguyên dấu người nhập. */
    amount: number;
    at: number;
    note: string;
    by: string | null;
  }): Promise<OperationStatus<CashFlow>> {
    const account = await this._accounts.get(input.accountId);
    if (!account) return { status: 'NOT_FOUND' };
    if (!Number.isFinite(input.amount) || input.amount === 0)
      return { status: 'FAILED', reason: 'AMOUNT_INVALID' };
    const amount =
      input.kind === 'deposit'
        ? Math.abs(input.amount)
        : input.kind === 'withdrawal'
          ? -Math.abs(input.amount)
          : input.amount;
    const f: CashFlow = {
      id: crypto.randomUUID(),
      accountId: input.accountId,
      kind: input.kind,
      amount: r6(amount),
      at: input.at,
      note: input.note.trim(),
      by: input.by,
      createdAt: Date.now(),
    };
    await this._repo.saveFlow(f);
    return { status: 'SUCEED', data: f };
  }

  async deleteFlow(id: string): Promise<OperationStatus<true>> {
    return (await this._repo.deleteFlow(id))
      ? { status: 'SUCEED', data: true }
      : { status: 'NOT_FOUND' };
  }

  async listFlows(q: {
    profileId?: string;
    since?: number;
  }): Promise<OperationStatus<CashFlow[]>> {
    const scope = await this._scope(q.profileId);
    if (scope.status !== 'SUCEED') return scope;
    return {
      status: 'SUCEED',
      data: (
        await this._repo.listFlows({ since: q.since, accountIds: scope.data })
      ).sort((a, b) => b.at - a.at),
    };
  }
}
