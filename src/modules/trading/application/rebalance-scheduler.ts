import type { RebalanceAdvisor } from './rebalance-advisor.js';
import type { RebalanceExecutor } from './rebalance-executor.js';
import type {
  TraderProfileRepository,
  TradingSettingsStore,
} from './trading.ports.js';

const MIN = 60_000;

/**
 * Cân bằng CHỦ ĐỘNG: gọi `tick()` mỗi phút; cứ `checkEveryMin` phút một lần, với mỗi profile đang chạy
 * thật (mỗi cặp tài khoản một lần) mà đang RẢNH TAY (không vào lệnh thật trong `quietMin` phút) → chạy
 * một lượt chuyển `scheduled`. Executor tự quyết có cần chuyển không (dự trữ `reserveTrades` lệnh mỗi bên),
 * vẫn theo chế độ chạy thử / thật, hạn mức, hạ nhiệt, khóa và chặn sau lỗi như khi tự chuyển sau lệnh hủy.
 */
export class RebalanceScheduler {
  private _lastRunAt = 0;
  private _busy = false;

  constructor(
    private readonly _settings: TradingSettingsStore,
    private readonly _profiles: TraderProfileRepository,
    private readonly _executor: Pick<RebalanceExecutor, 'run'>,
    private readonly _advisor: Pick<RebalanceAdvisor, 'lastTradeAt'>,
    private readonly _onError: (e: unknown) => void = () => undefined,
    private readonly _now: () => number = Date.now,
  ) {}

  /** Một nhịp hẹn giờ. Trả số profile đã chạy lượt (để test / log). Không ném lỗi. */
  async tick(): Promise<number> {
    if (this._busy) return 0;
    this._busy = true;
    try {
      const r = (await this._settings.get()).rebalance;
      if (r.mode === 'off' || !r.proactive) return 0;
      const now = this._now();
      if (now - this._lastRunAt < r.checkEveryMin * MIN) return 0;
      this._lastRunAt = now;

      const seen = new Set<string>();
      let ran = 0;
      for (const p of await this._profiles.list()) {
        if (!p.enabled || p.mode !== 'live') continue;
        // hai profile dùng chung cặp tài khoản: một lượt là đủ
        const pair = `${p.csgoempireAccountId}|${p.polymarketAccountId}`;
        if (seen.has(pair)) continue;
        seen.add(pair);
        const last = this._advisor.lastTradeAt(p.id);
        if (last !== null && now - last < r.quietMin * MIN) continue; // đang bận vào lệnh
        try {
          await this._executor.run(p.id, 'scheduled');
          ran++;
        } catch (e) {
          this._onError(e);
        }
      }
      return ran;
    } catch (e) {
      this._onError(e);
      return 0;
    } finally {
      this._busy = false;
    }
  }
}
