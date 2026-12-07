'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { realizedMap, type RealizedMap } from '@/lib/analytics';
import type { AccountReport, TradeAttempt, TradingAccountView } from '@/lib/trading-types';
import { useApi } from '@/hooks/use-api';

const PAGE = 500;
/** Trần an toàn: 20 trang × 500 lệnh. Quá trần → `truncated`. */
const MAX_PAGES = 20;

export interface TradesState {
  data: TradeAttempt[] | null;
  error: string | null;
  loading: boolean;
  truncated: boolean;
  reload: () => Promise<void>;
}

/**
 * Mọi lệnh (giấy + thật, mọi trạng thái) từ `since` tới nay, lùi trang theo `before`.
 * Backend chưa có bộ lọc thời gian cho trading/trades nên lấy từng trang tới khi qua mốc.
 */
export function useTradesSince(since: number | null, profileId: string, refreshMs = 120_000): TradesState {
  const [data, setData] = useState<TradeAttempt[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [truncated, setTruncated] = useState(false);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const out: TradeAttempt[] = [];
      let before: number | undefined;
      let cut = false;
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES) {
          cut = true;
          break;
        }
        const qs = new URLSearchParams({ limit: String(PAGE) });
        if (profileId) qs.set('profileId', profileId);
        if (before) qs.set('before', String(before));
        const rows = await api<TradeAttempt[]>(`trading/trades?${qs}`);
        if (mine !== seq.current) return;
        let done = rows.length < PAGE;
        for (const r of rows) {
          if (since != null && r.createdAt < since) {
            done = true;
            break;
          }
          out.push(r);
        }
        if (done || !rows.length) break;
        before = rows.at(-1)!.createdAt;
      }
      setData(out);
      setTruncated(cut);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [since, profileId]);

  useEffect(() => {
    setLoading(true);
    void reload();
    if (!refreshMs) return;
    const t = setInterval(() => void reload(), refreshMs);
    return () => clearInterval(t);
  }, [reload, refreshMs]);

  return { data, error, loading, truncated, reload };
}

/**
 * Lãi/lỗ thật cả cặp theo id lệnh — từ báo cáo các tài khoản Polymarket (mỗi lệnh có đúng một chân Polymarket).
 * Chỉ lệnh đã có kết quả (đối soát Polymarket / sửa tay) mới có số. Báo cáo backend giới hạn 300 lệnh gần nhất / tài khoản.
 */
export function useRealized(since: number | null): { map: RealizedMap; loading: boolean; error: string | null } {
  const accounts = useApi<TradingAccountView[]>('trading/accounts');
  const ids = useMemo(
    () => (accounts.data ?? []).filter((a) => a.venue === 'polymarket').map((a) => a.id),
    [accounts.data],
  );
  const [reports, setReports] = useState<AccountReport[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const key = ids.join(',');

  useEffect(() => {
    if (!accounts.data) return;
    let alive = true;
    setLoading(true);
    const qs = `modes=live${since ? `&since=${Math.floor(since)}` : ''}`;
    Promise.all(ids.map((id) => api<AccountReport>(`trading/accounts/${encodeURIComponent(id)}/report?${qs}`)))
      .then((r) => {
        if (!alive) return;
        setReports(r);
        setError(null);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, since, accounts.data]);

  const map = useMemo(() => realizedMap(reports), [reports]);
  return { map, loading: loading || accounts.loading, error: error ?? accounts.error };
}

/** Mốc thời gian làm tròn theo phút — tránh tạo khoá mới mỗi lần render. */
export function useSince(compute: () => number | null, deps: unknown[]): number | null {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => {
    const s = compute();
    return s == null ? null : Math.floor(s / 60_000) * 60_000;
  }, deps);
}
