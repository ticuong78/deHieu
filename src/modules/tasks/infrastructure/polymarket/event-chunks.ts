/** Mặc định ~8 MB / lần emit: dư xa giới hạn frame WebSocket (TASK_WS_MAX_PAYLOAD_MB = 64). */
export const DEFAULT_MAX_CHUNK_BYTES = 8 * 1024 * 1024;

type Raw = Record<string, unknown>;

const size = (v: unknown): number => Buffer.byteLength(JSON.stringify(v));

const isMoneyline = (m: unknown): boolean =>
  (m as { sports?: { sportsMarketType?: unknown } } | null)?.sports
    ?.sportsMarketType === 'moneyline';

/**
 * Một event một mình đã vượt ngân sách → tách market thành nhiều bản event, mỗi bản đều kèm các
 * market moneyline (translator lấy cặp đội từ đó cho market Over/Under). Không bỏ market nào.
 */
const splitEvent = (e: unknown, maxBytes: number): unknown[] => {
  const o = e as Raw | null;
  const markets = o?.markets;
  if (!o || !Array.isArray(markets) || markets.length < 2) return [e];
  const moneylines: unknown[] = markets.filter(isMoneyline);
  const rest: unknown[] = markets.filter((m) => !isMoneyline(m));
  const base = size({ ...o, markets: moneylines });
  const pieces: unknown[] = [];
  let group: unknown[] = [];
  let bytes = base;
  for (const m of rest) {
    const s = size(m) + 1;
    if (group.length && bytes + s > maxBytes) {
      pieces.push({ ...o, markets: [...moneylines, ...group] });
      group = [];
      bytes = base;
    }
    group.push(m);
    bytes += s;
  }
  if (group.length || !pieces.length)
    pieces.push({ ...o, markets: [...moneylines, ...group] });
  return pieces;
};

/**
 * Gom event thành các lô mà JSON mỗi lô ≤ maxBytes (trừ một event lẻ không tách nhỏ hơn được).
 * Thứ tự event giữ nguyên; không bỏ event nào. Luôn có ít nhất một lô (có thể rỗng).
 */
export function chunkEvents(
  events: readonly unknown[],
  maxBytes = DEFAULT_MAX_CHUNK_BYTES,
): unknown[][] {
  const chunks: unknown[][] = [];
  let cur: unknown[] = [];
  let bytes = 2; // "[]"
  const push = (e: unknown, s: number) => {
    if (cur.length && bytes + s > maxBytes) {
      chunks.push(cur);
      cur = [];
      bytes = 2;
    }
    cur.push(e);
    bytes += s;
  };
  for (const e of events) {
    const s = size(e) + 1; // + dấu phẩy
    if (s + 2 <= maxBytes) push(e, s);
    else
      for (const piece of splitEvent(e, maxBytes - 2))
        push(piece, size(piece) + 1);
  }
  // trang rỗng vẫn là một lần emit: giữ nguyên số `pages` mà translator dùng để đối chiếu
  if (cur.length || !chunks.length) chunks.push(cur);
  return chunks;
}
