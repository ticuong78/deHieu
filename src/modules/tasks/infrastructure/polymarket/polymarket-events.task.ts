import { createPublicClient } from '@polymarket/client';
import {
  polymarketEnvironment,
  type PolymarketEndpoints,
} from './polymarket-environment.js';
import type { Task, TaskContext } from '../../application/task.js';
import { sleep } from '../shared/abortable.js';
import { slimPolymarketEvent } from '../../../odds/infrastructure/acl/polymarket/polymarket-event.projection.js';
import { chunkEvents } from './event-chunks.js';

export interface PolymarketEventsParams {
  /** Tag của gamma, vd [100639] (esports). */
  readonly tagIds: readonly number[];
  readonly intervalMs: number; // vd 30_000
  /**
   * true = chỉ trận đang live. false / bỏ trống = mọi trận (đang live + sắp diễn ra).
   * KHÔNG gửi live=false lên gamma: gamma hiểu là "chỉ event có cờ live = false",
   * loại mất các trận chưa có cờ live (thường là trận còn vài ngày nữa mới đánh).
   */
  readonly live?: boolean;
  readonly pageSize?: number; // mặc định 100
  /** Ghi đè endpoint (staging, bản giả để test). Bỏ trống = production. */
  readonly endpoints?: PolymarketEndpoints;
}

/**
 * Lấy danh sách trận + market (outcomes, tokenId, giá...) bằng @polymarket/client.
 * Mỗi vòng quét:
 *   emit({ cycle }, 'cycle-start') → mỗi lô emit(Event[], 'events') → emit({ cycle, pages }, 'cycle-complete')
 * 'cycle-complete' chỉ phát khi quét HẾT danh sách không lỗi, để ACL biết market nào đã biến mất
 * (`pages` = số lô đã emit).
 * Event được rút gọn còn các trường ACL đọc (slimPolymarketEvent) và cắt lô theo dung lượng
 * (chunkEvents) để không frame nào vượt giới hạn WebSocket. Không ánh xạ.
 */
export class PolymarketEventsTask implements Task<PolymarketEventsParams> {
  async run(ctx: TaskContext<PolymarketEventsParams>): Promise<void> {
    const p = ctx.params;
    const client = createPublicClient({
      environment: polymarketEnvironment(p.endpoints),
    });

    let cycle = 0;
    while (!ctx.signal.aborted) {
      cycle++;
      let pageCount = 0;
      try {
        ctx.emit({ cycle }, 'cycle-start');
        const pages = client.listEvents({
          tagIds: [...p.tagIds],
          closed: false,
          ...(p.live === true ? { live: true } : {}),
          pageSize: p.pageSize ?? 100,
        });
        for await (const page of pages) {
          if (ctx.signal.aborted) return;
          // trang gốc có thể ~70 MB (hàng trăm market/event) → rút gọn rồi cắt theo dung lượng
          const slim = page.items.map(slimPolymarketEvent);
          for (const chunk of chunkEvents(slim)) {
            ctx.emit(chunk, 'events');
            pageCount++;
          }
        }
        ctx.emit({ cycle, pages: pageCount }, 'cycle-complete');
      } catch (e: unknown) {
        if (ctx.signal.aborted) return; // lỗi tạm thời: vòng sau thử lại
        ctx.warn(e);
      }
      await sleep(p.intervalMs, ctx.signal);
    }
  }
}
