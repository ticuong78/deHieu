import {
  POLYMARKET_MARKETS,
  polymarketSportOf,
  supportsPolymarketMarket,
} from './polymarket-odds.mapping.js';

/**
 * Rút gọn một Event của @polymarket/client xuống đúng các trường mà PolymarketEventSchema /
 * PolymarketMarketSchema (polymarket.dto.ts) và translator đọc. Chạy ở task runner TRƯỚC khi gửi
 * qua WebSocket: event gốc kèm hàng trăm market (tỉ số chính xác, cầu thủ...) làm một trang 100 event
 * lên tới ~70 MB, vượt giới hạn frame.
 *
 * Không làm mất dữ liệu translator cần:
 * - giữ market đã đóng (translator dùng để gỡ dòng kèo);
 * - giữ mọi market moneyline (cặp đội cho market Over/Under, BTTS);
 * - chỉ bỏ market có sportsMarketType translator không bao giờ nhận cho môn đó.
 * Thêm trường đọc trong DTO/translator → thêm ở đây.
 */
type Raw = Record<string, unknown>;

const obj = (v: unknown): Raw | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null;

/** Giữ nguyên null/undefined (schema phân biệt nullish), chỉ lấy các key đã liệt kê. */
const pick = (v: unknown, keys: readonly string[]): unknown => {
  const o = obj(v);
  if (!o) return v;
  const out: Raw = {};
  for (const k of keys) if (k in o) out[k] = o[k];
  return out;
};

const slimMarket = (m: unknown): unknown => {
  const o = obj(m);
  if (!o) return m;
  const outcomes = obj(o.outcomes);
  return {
    ...(pick(o, ['conditionId', 'slug', 'groupItemTitle']) as Raw),
    state: pick(o.state, ['closed', 'acceptingOrders']),
    outcomes: outcomes
      ? {
          yes: pick(outcomes.yes, ['label', 'tokenId']),
          no: pick(outcomes.no, ['label', 'tokenId']),
        }
      : o.outcomes,
    prices: pick(o.prices, ['bestBid', 'bestAsk']),
    sports: pick(o.sports, ['sportsMarketType', 'line', 'gameStartTime']),
  };
};

/** Market translator có thể dùng cho môn này (null = không xác định được môn → giữ hết). */
const keepMarket = (sport: string | null, m: unknown): boolean => {
  if (!sport) return true;
  const type = obj(obj(m)?.sports)?.sportsMarketType;
  if (typeof type !== 'string') return true; // để translator tự báo parse/unsupported
  if (type === 'moneyline') return true;
  return type in POLYMARKET_MARKETS && supportsPolymarketMarket(sport, type);
};

const sportOf = (sport: unknown): string | null => {
  const s = obj(sport);
  if (!s || typeof s.sport !== 'string') return null;
  const tags = s.tags;
  return polymarketSportOf({
    sport: s.sport,
    tags: typeof tags === 'string' ? tags : null,
  });
};

export const slimPolymarketEvent = (e: unknown): unknown => {
  const o = obj(e);
  if (!o) return e;
  const sports = obj(o.sports);
  const sport = sportOf(sports?.sport);
  const markets = o.markets;
  return {
    ...(pick(o, ['id', 'slug']) as Raw),
    schedule: pick(o.schedule, ['startTime']),
    state: pick(o.state, ['live', 'ended']),
    sports: sports
      ? {
          sport: pick(sports.sport, ['sport', 'tags']),
          teams: Array.isArray(sports.teams)
            ? sports.teams.map((t) => pick(t, ['name']))
            : sports.teams,
          seriesSlug: sports.seriesSlug,
        }
      : o.sports,
    series: Array.isArray(o.series)
      ? o.series.map((s) => pick(s, ['id', 'slug', 'title']))
      : o.series,
    markets: Array.isArray(markets)
      ? markets.filter((m) => keepMarket(sport, m)).map(slimMarket)
      : markets,
  };
};
