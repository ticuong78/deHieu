'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import {
  dayKey,
  ddmm,
  downloadText,
  groupTrades,
  isEntered,
  isLive,
  isManual,
  lockDaysOf,
  maxDrawdown,
  mean,
  num,
  pct,
  pctSigned,
  polymarketSlippageUsd,
  rangeName,
  rangeSince,
  sum,
  toCsv,
  usd,
  usdSigned,
  type RangeKey,
} from '@/lib/analytics';
import type { EquityReport, TraderProfile, TraderRuntimeConfig } from '@/lib/trading-types';
import { useApi } from '@/hooks/use-api';
import { Button } from '../ui/button';
import { PageHeader } from '../ui/layout';
import { ErrorState } from '../ui/states';
import { Table, TR } from '../ui/table';
import type { Tone } from '../ui/status';
import { DailyPnlChart, EquityChart, RealizationChart } from './charts';
import { useRealized, useSince, useTradesSince } from './data';
import {
  Badge,
  Bar,
  Card,
  CardEmpty,
  CardTHead,
  CTD,
  CTH,
  Insight,
  KpiRow,
  KpiTile,
  LegendDot,
  LegendLine,
  Missing,
  ProfileSelect,
  RangePicker,
  Row,
  SIDE,
  Two,
} from './kit';

const RANGES: RangeKey[] = ['7d', '30d', '90d', 'ytd', 'all'];

const realizationTone = (r: number | null): Tone =>
  r == null ? 'muted' : r >= 0.9 ? 'ok' : r >= 0.7 ? 'warn' : 'critical';

export function PerformancePage() {
  const [range, setRange] = useState<RangeKey>('30d');
  const [profileId, setProfileId] = useState('');
  const [byMarket, setByMarket] = useState(false);
  const since = useSince(() => rangeSince(range), [range]);

  const profiles = useApi<TraderProfile[]>('trading/profiles');
  const qs = `period=day${since ? `&since=${since}` : ''}${profileId ? `&profileId=${encodeURIComponent(profileId)}` : ''}`;
  const equity = useApi<EquityReport>(`trading/equity?${qs}`, 120_000);
  const trades = useTradesSince(since, profileId);
  const realized = useRealized(since);
  const tierProfile = profileId || profiles.data?.[0]?.id || null;
  const runtime = useApi<TraderRuntimeConfig>(tierProfile ? `trading/profiles/${encodeURIComponent(tierProfile)}/runtime-config` : null);

  const points = useMemo(() => [...(equity.data?.points ?? [])].sort((a, b) => a.day.localeCompare(b.day)), [equity.data]);
  const rows = useMemo(() => [...(equity.data?.rows ?? [])].sort((a, b) => a.key.localeCompare(b.key)), [equity.data]);
  const measured = rows.filter((r) => r.end !== r.start);
  const first = points[0] ?? null;
  const last = points.at(-1) ?? null;
  const pnl = sum(measured.map((r) => r.pnl));
  const flowsNet = sum(rows.map((r) => r.deposits + r.withdrawals + r.adjustments));
  const dd = maxDrawdown(rows);

  const entered = useMemo(() => (trades.data ?? []).filter((t) => isLive(t) && isEntered(t)), [trades.data]);
  const settled = entered.filter((t) => realized.map.has(t.id));
  const settledExpected = sum(settled.map((t) => t.profit));
  const settledRealized = sum(settled.map((t) => realized.map.get(t.id)!));
  const realization = settled.length && settledExpected > 0 ? settledRealized / settledExpected : null;
  const capitalDays = sum(entered.map((t) => t.totalCost * Math.max(lockDaysOf(t) ?? 0, 1 / 24)));
  const perLockedDay = capitalDays > 0 ? sum(entered.map((t) => t.profit)) / capitalDays : null;
  const avgLock = mean(entered.map(lockDaysOf).filter((d): d is number => d != null));

  const equityData = useMemo(() => {
    const flowByDay = new Map<string, number>();
    for (const r of rows) for (const f of r.flows) flowByDay.set(dayKey(f.at), (flowByDay.get(dayKey(f.at)) ?? 0) + f.amount);
    return points.map((p) => ({ day: p.day, label: ddmm(p.day), total: p.total, flow: flowByDay.get(p.day) ?? 0 }));
  }, [points, rows]);

  const realizationData = useMemo(() => {
    const expByDay = new Map<string, number>();
    for (const t of entered) expByDay.set(dayKey(t.createdAt), (expByDay.get(dayKey(t.createdAt)) ?? 0) + t.profit);
    const pnlByDay = new Map(measured.map((r) => [r.key, r.pnl]));
    const days = [...new Set([...expByDay.keys(), ...pnlByDay.keys()])].sort();
    let e = 0;
    let r = 0;
    return days.map((d) => {
      e += expByDay.get(d) ?? 0;
      const has = pnlByDay.has(d);
      r += pnlByDay.get(d) ?? 0;
      return { label: ddmm(d), expected: e, realized: has || r ? r : null };
    });
  }, [entered, measured]);
  const expectedTotal = sum(entered.map((t) => t.profit));

  const slippage = sum(entered.map(polymarketSlippageUsd).filter((x): x is number => x != null));
  const oneLeg = entered.filter((t) => t.status === 'partial');
  const oneLegSettled = oneLeg.filter((t) => realized.map.has(t.id));
  const oneLegLoss = sum(oneLegSettled.map((t) => realized.map.get(t.id)!));
  const leaks = [
    { label: 'Trượt giá Polymarket khi vào lệnh', value: -slippage, ok: entered.length > 0 },
    { label: `Khớp một chân (${oneLeg.length} lệnh)`, value: oneLegLoss, ok: oneLegSettled.length > 0 || oneLeg.length === 0 },
  ];
  const leakMax = Math.max(1, ...leaks.map((l) => Math.abs(l.value)));

  const daily = measured.map((r) => ({ label: ddmm(r.key), pnl: r.pnl }));
  const upDays = daily.filter((d) => d.pnl > 0).length;
  const downDays = daily.filter((d) => d.pnl < 0).length;

  const sources = (['bot', 'manual'] as const).map((s) => {
    const ts = entered.filter((t) => (s === 'manual') === isManual(t));
    const exp = sum(ts.map((t) => t.profit));
    return { key: s, label: s === 'bot' ? 'Auto trade' : 'On click', trades: ts.length, expected: exp, per: ts.length ? exp / ts.length : null };
  });
  const sourceTotal = sum(sources.map((s) => Math.max(0, s.expected)));

  const tierRange = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of runtime.data?.stakeTable ?? [])
      m.set(
        r.tierName,
        r.maxMargin == null ? `≥ ${pct(r.minMargin)}` : `${num(r.minMargin * 100, 1)}–${pct(r.maxMargin)}`,
      );
    return m;
  }, [runtime.data]);
  const tiers = useMemo(
    () =>
      groupTrades(entered, realized.map, (t) => (byMarket ? t.market : (t.tierName ?? 'Không hạng'))).sort(
        (a, b) => b.staked - a.staked,
      ),
    [entered, realized.map, byMarket],
  );
  const stakedTotal = sum(tiers.map((t) => t.staked));
  const tierInsight = (() => {
    const scored = tiers
      .filter((t) => t.settledCapitalDays > 0)
      .map((t) => ({ ...t, perDay: t.realized / t.settledCapitalDays }));
    if (scored.length < 2) return null;
    const top = scored.reduce((a, b) => (b.staked > a.staked ? b : a));
    const best = scored.reduce((a, b) => (b.perDay > a.perDay ? b : a));
    if (top.tier === best.tier) return `${top.tier} vừa chiếm nhiều vốn nhất (${pct(top.staked / stakedTotal, 0)}) vừa cho lãi/ngày khoá cao nhất (${pct(best.perDay, 2)}).`;
    return `${top.tier} chiếm ${pct(top.staked / stakedTotal, 0)} vốn đã vào nhưng chỉ cho ${pct(top.perDay, 2)}/ngày khoá vốn; ${best.tier} cho ${pct(best.perDay, 2)}/ngày.`;
  })();

  const exportCsv = () => {
    const head = ['Ngày', 'Vốn đầu ngày', 'Vốn cuối ngày', 'Nạp/rút tay', 'Lãi thật', 'Lãi thật %'];
    const body = rows.map((r) => [
      r.key,
      r.start.total.toFixed(2),
      r.end !== r.start ? r.end.total.toFixed(2) : null,
      (r.deposits + r.withdrawals + r.adjustments).toFixed(2),
      r.end !== r.start ? r.pnl.toFixed(2) : null,
      r.pnlPct == null ? null : (r.pnlPct * 100).toFixed(3),
    ]);
    downloadText(`hieu-suat-${range}${profileId ? `-${profileId}` : ''}.csv`, toCsv([head, ...body]));
  };

  const loadingEq = equity.loading && !equity.data;
  const loadingTr = trades.loading && !trades.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        className="mb-0 md:mb-0 md:items-center"
        title="Hiệu suất"
        description="Lãi thật = vốn cuối kỳ − vốn đầu kỳ − nạp/rút. Chốt số dư hai sàn lúc 00:00 (GMT+7)."
        actions={
          <>
            <RangePicker value={range} onChange={setRange} options={RANGES} />
            <ProfileSelect profiles={profiles.data ?? []} value={profileId} onChange={setProfileId} />
            <Button variant="outline" onClick={exportCsv} disabled={!rows.length}>
              <Download /> Xuất CSV
            </Button>
          </>
        }
      />

      {equity.error ? <ErrorState message={equity.error} onRetry={() => void equity.reload()} /> : null}
      {trades.error ? <ErrorState message={trades.error} onRetry={() => void trades.reload()} /> : null}

      <KpiRow>
        <KpiTile
          label="Vốn hiện tại"
          value={usd(last?.total)}
          badge={first && last && first.total > 0 ? { tone: last.total >= first.total ? 'ok' : 'critical', label: pctSigned(last.total / first.total - 1) } : null}
          meta={first ? `đầu kỳ ${usd(first.total, 0)}` : loadingEq ? 'đang tải…' : 'chưa có checkpoint'}
        />
        <KpiTile
          label={`Lãi thật ${rangeName(range)}`}
          value={measured.length ? usdSigned(pnl) : '—'}
          badge={measured.length && first && first.total > 0 ? { tone: pnl >= 0 ? 'ok' : 'critical', label: pctSigned(pnl / first.total) } : null}
          meta={flowsNet ? `đã trừ ${usdSigned(flowsNet, 0)} nạp/rút` : 'không có nạp/rút'}
        />
        <KpiTile
          label="Hiện thực hoá"
          value={pct(realization)}
          badge={realization != null ? { tone: realizationTone(realization), label: `${usdSigned(settledRealized - settledExpected, 0)}` } : null}
          meta={settled.length ? `${settled.length} lệnh có KQ · lãi thật ÷ dự kiến` : 'chưa có lệnh thật có kết quả'}
        />
        <KpiTile
          label="Lãi trên vốn khoá"
          value={perLockedDay == null ? '—' : `${pct(perLockedDay, 2)}/ngày`}
          badge={avgLock != null ? { tone: 'accent', label: `TB ${num(avgLock, 1)} ngày` } : null}
          meta="lãi dự kiến ÷ (vốn × ngày khoá)"
        />
        <KpiTile
          label="Sụt giảm lớn nhất"
          value={dd ? pct(-dd.ratio) : measured.length ? '0%' : '—'}
          badge={dd ? { tone: 'muted', label: usd(-dd.amount, 0) } : null}
          meta={dd ? `${ddmm(dd.from)}–${ddmm(dd.to)}, ${dd.recovered ? 'đã hồi' : 'chưa hồi'}` : 'trên lãi thật cộng dồn'}
        />
      </KpiRow>

      <Row>
        <Card
          className="flex-1"
          title="Vốn theo ngày"
          description="Tổng số dư thật hai sàn (tiền mặt + vị thế + tiền đang cược)"
          actions={
            <>
              <LegendLine label="Tổng vốn" />
              <LegendDot label="Nạp / rút" color="var(--info)" hollow />
            </>
          }
        >
          {equityData.length ? (
            <EquityChart data={equityData} />
          ) : (
            <CardEmpty>{loadingEq ? 'Đang tải…' : 'Chưa có checkpoint vốn trong khoảng này.'}</CardEmpty>
          )}
          {first && last && measured.length ? (
            <Insight tone="info">
              Vốn {last.total >= first.total ? 'tăng' : 'giảm'} {usd(Math.abs(last.total - first.total))}
              {flowsNet ? `, trong đó nạp/rút ròng ${usdSigned(flowsNet)}` : ''} → lãi thật {usdSigned(pnl)}.
              {dd ? ` Đợt sụt lớn nhất ${ddmm(dd.from)}–${ddmm(dd.to)}: ${usd(-dd.amount)} (${pct(-dd.ratio)}).` : ''}
            </Insight>
          ) : null}
        </Card>

        <Card className={SIDE} title="Dự kiến vs thực nhận" description={`Lãi cộng dồn ${rangeName(range)}`}>
          <div className="flex flex-wrap items-center gap-3">
            <LegendLine label="Thực nhận" />
            <LegendLine label="Dự kiến" color="var(--fg-muted)" dashed />
            <span className="num ml-auto text-caption text-muted-fg">
              {usd(expectedTotal, 0)} → <span className="text-fg">{measured.length ? usd(pnl) : '—'}</span>
            </span>
          </div>
          {realizationData.length ? (
            <RealizationChart data={realizationData} />
          ) : (
            <CardEmpty>{loadingTr ? 'Đang tải…' : 'Chưa có lệnh thật trong khoảng này.'}</CardEmpty>
          )}
          <div className="flex flex-col gap-2">
            {leaks.map((l) => (
              <div key={l.label} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-caption text-muted-fg">{l.label}</span>
                <span className="w-12">
                  {l.ok && l.value < 0 ? <Bar ratio={Math.abs(l.value) / leakMax} color="var(--critical)" track={false} /> : null}
                </span>
                <span className="num w-16 text-right text-caption text-fg">{l.ok ? usd(l.value) : '—'}</span>
              </div>
            ))}
            <Missing>phí thực tế từng lệnh (backend chỉ có cờ feeEstimated) nên chưa tách được “phí cao hơn ước tính”.</Missing>
          </div>
        </Card>
      </Row>

      <Row>
        <Card
          className="flex-1"
          title="Lãi/lỗ thật mỗi ngày"
          description={`Đã trừ nạp/rút · ${upDays} ngày lãi, ${downDays} ngày lỗ`}
        >
          {daily.length ? <DailyPnlChart data={daily} /> : <CardEmpty>{loadingEq ? 'Đang tải…' : 'Chưa có ngày nào đo được lãi thật.'}</CardEmpty>}
        </Card>

        <Card className={SIDE} title="Nguồn lãi" description="Lãi dự kiến lúc vào lệnh · bot tự vào vs người vào On click">
          {sources.map((s) => (
            <div key={s.key} className="flex flex-col gap-1.5">
              <div className="flex items-start gap-2 text-body font-medium text-fg">
                <span className="min-w-0 flex-1">{s.label}</span>
                <span className="num">{s.trades ? usdSigned(s.expected) : '—'}</span>
              </div>
              <Bar ratio={sourceTotal > 0 ? Math.max(0, s.expected) / sourceTotal : 0} />
              <span className="text-caption text-muted-fg">
                {sourceTotal > 0 ? `${pct(Math.max(0, s.expected) / sourceTotal, 0)} lãi · ` : ''}
                {s.trades} lệnh · {s.per == null ? '—' : `${num(s.per, 2)} $/lệnh`}
              </span>
            </div>
          ))}
          {sources[0]!.per && sources[1]!.per && sources[0]!.per > 0 ? (
            <Insight tone="accent">
              On click lãi dự kiến/lệnh {sources[1]!.per >= sources[0]!.per ? 'gấp' : 'bằng'} {num(sources[1]!.per / sources[0]!.per, 1)} lần bot.
            </Insight>
          ) : null}
        </Card>
      </Row>

      <Card
        title={byMarket ? 'Lãi theo market' : 'Lãi theo hạng kèo'}
        description={`${byMarket ? 'Market' : 'Hạng'} nào thật sự kiếm tiền sau trượt giá, phí và thời gian khoá vốn`}
        actions={
          <Button variant="ghost" onClick={() => setByMarket((v) => !v)}>
            <ChevronDown /> {byMarket ? 'Xem theo hạng' : 'Xem theo market'}
          </Button>
        }
      >
        {tiers.length ? (
          <Table>
            <CardTHead>
              <TR>
                <CTH>{byMarket ? 'Market' : 'Hạng'}</CTH>
                <CTH numeric>Lệnh</CTH>
                <CTH numeric>Vốn đã vào</CTH>
                <CTH numeric>Lãi dự kiến</CTH>
                <CTH numeric>Lãi thật</CTH>
                <CTH numeric>Hiện thực hoá</CTH>
                <CTH numeric>Khoá vốn TB</CTH>
                <CTH numeric>Lãi / ngày khoá</CTH>
              </TR>
            </CardTHead>
            <tbody>
              {tiers.map((t) => {
                const real = t.settled ? t.realized : null;
                const ratio = t.settled && t.settledExpected > 0 ? t.realized / t.settledExpected : null;
                const perDay = t.settledCapitalDays > 0 ? t.realized / t.settledCapitalDays : null;
                const lock = mean(t.lockDays);
                return (
                  <TR key={t.tier}>
                    <CTD>
                      <Two top={t.tier} sub={byMarket ? undefined : tierRange.get(t.tier)} mono />
                    </CTD>
                    <CTD numeric>{t.trades}</CTD>
                    <CTD numeric>{usd(t.staked, 0)}</CTD>
                    <CTD numeric>{usd(t.expected)}</CTD>
                    <CTD numeric className={real != null && real < 0 ? 'text-critical' : undefined} title={t.settled ? `${t.settled}/${t.trades} lệnh có kết quả` : undefined}>
                      {usd(real)}
                    </CTD>
                    <CTD numeric>{ratio == null ? '—' : <Badge tone={realizationTone(ratio)}>{pct(ratio)}</Badge>}</CTD>
                    <CTD numeric>{lock == null ? '—' : `${num(lock, 1)} ngày`}</CTD>
                    <CTD numeric className={perDay != null && perDay < 0 ? 'text-critical' : undefined}>
                      {pct(perDay, 2)}
                    </CTD>
                  </TR>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <CardEmpty>{loadingTr ? 'Đang tải…' : 'Chưa có lệnh thật trong khoảng này.'}</CardEmpty>
        )}
        {tierInsight ? <Insight tone="warn">{tierInsight}</Insight> : null}
        {trades.truncated ? <Missing>lệnh quá nhiều (&gt; 10.000) — chỉ tính 10.000 lệnh gần nhất. Cần bộ lọc thời gian cho trading/trades.</Missing> : null}
      </Card>
    </div>
  );
}
