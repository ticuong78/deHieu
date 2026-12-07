'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  ddmmHM,
  endToEndMs,
  executionOf,
  groupTrades,
  isEntered,
  isLive,
  mean,
  num,
  pct,
  pts,
  quantile,
  rangeName,
  rangeSince,
  splitLegs,
  submittedOf,
  sum,
  usd,
  type RangeKey,
} from '@/lib/analytics';
import type { TraderProfile } from '@/lib/trading-types';
import { useApi } from '@/hooks/use-api';
import { buttonVariants } from '../ui/button';
import { PageHeader } from '../ui/layout';
import { ErrorState } from '../ui/states';
import { Table, TR } from '../ui/table';
import { REASON_LABEL } from '../trading/trade-detail';
import { useRealized, useSince, useTradesSince } from './data';
import {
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
  Missing,
  ProfileSelect,
  RangePicker,
  Row,
  SIDE,
  Two,
} from './kit';

const RANGES: RangeKey[] = ['7d', '30d', '90d'];
const ms = (v: number | null) => (v == null ? '—' : num(v, 0));

export function ExecutionPage() {
  const [range, setRange] = useState<RangeKey>('30d');
  const [profileId, setProfileId] = useState('');
  const since = useSince(() => rangeSince(range), [range]);
  const profiles = useApi<TraderProfile[]>('trading/profiles');
  const trades = useTradesSince(since, profileId);
  const realized = useRealized(since);

  const live = useMemo(() => (trades.data ?? []).filter(isLive), [trades.data]);
  const entered = live.filter(isEntered);
  const filled = live.filter((t) => t.status === 'filled');
  const partial = live.filter((t) => t.status === 'partial');
  const skipped = live.filter((t) => t.status === 'skipped');
  const notSkipped = live.filter((t) => t.status !== 'skipped' && t.status !== 'cancelled');
  const submitted = live.filter(submittedOf);

  const fullRatio = entered.length ? filled.length / entered.length : null;
  const partialLoss = sum(partial.map((t) => realized.map.get(t.id)).filter((x): x is number => x != null));
  const partialVenue = (() => {
    const v = partial.map((t) => splitLegs(t).failed?.venue).filter(Boolean);
    return v.length && v.every((x) => x === v[0]) ? v[0] : null;
  })();
  const sigM = mean(filled.map((t) => t.signalMargin));
  const netM = mean(filled.map((t) => t.netMargin));
  const slip = sigM != null && netM != null ? netM - sigM : null;
  const e2e = live.map(endToEndMs).filter((x): x is number => x != null);
  const ceLegs = submitted.flatMap((t) => t.legs.filter((l) => l.venue === 'csgoempire' && l.sentAt != null));
  const ceRejected = ceLegs.filter((l) => !!l.error && !(l.filledAmount > 0));

  const funnel = [
    { label: 'Kèo trader xét (lệnh thật)', value: live.length },
    { label: 'Qua bộ lọc (không bỏ qua / hủy)', value: notSkipped.length },
    { label: 'Đã gửi lệnh', value: submitted.length },
    { label: 'Khớp ít nhất một chân', value: entered.length },
    { label: 'Khớp đủ hai chân', value: filled.length },
  ];
  const funnelMax = Math.max(1, funnel[0]!.value);
  const worstStep = funnel
    .slice(1)
    .map((s, i) => ({ ...s, from: funnel[i]!, ratio: funnel[i]!.value ? s.value / funnel[i]!.value : 1 }))
    .reduce<{ label: string; ratio: number; from: { label: string } } | null>((a, b) => (!a || b.ratio < a.ratio ? b : a), null);

  const reasons = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of skipped) {
      const k = (t.reason ?? 'UNKNOWN').trim();
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [skipped]);
  const reasonMax = Math.max(1, reasons[0]?.[1] ?? 1);

  const tiers = useMemo(
    () =>
      groupTrades(filled, realized.map, (t) => t.tierName ?? 'Không hạng')
        .map((t) => ({
          tier: t.tier,
          signal: mean(t.signalMargins)!,
          entry: mean(t.entryMargins)!,
          real: t.settledCost > 0 ? t.realized / t.settledCost : null,
        }))
        .sort((a, b) => a.signal - b.signal),
    [filled, realized.map],
  );
  const allM = tiers.flatMap((t) => [t.signal, t.entry, t.real ?? t.entry]);
  const lo = Math.min(0, ...allM);
  const hi = Math.max(0.01, ...allM);
  const span = hi - lo || 1;
  const xOf = (v: number) => `${((v - lo) / span) * 100}%`;
  const worstTier = tiers.filter((t) => t.real != null).sort((a, b) => a.real! - a.signal - (b.real! - b.signal))[0];

  const latency = [
    {
      label: 'Nhận kèo → đọc sổ',
      values: live.map((t) => (t.timing?.marketDataAt != null ? t.timing.marketDataAt - t.timing.receivedAt : null)),
    },
    {
      label: 'Quyết định',
      values: live.map((t) => (t.timing?.marketDataAt != null ? t.timing.decidedAt - t.timing.marketDataAt : null)),
    },
    { label: 'Polymarket FOK', values: submitted.map((t) => executionOf(t)?.polymarketMs ?? null) },
    { label: 'csgoempire', values: submitted.map((t) => executionOf(t)?.csgoempireMs ?? null) },
  ].map((r) => {
    const v = r.values.filter((x): x is number => x != null && x >= 0);
    return { label: r.label, p50: quantile(v, 0.5), p95: quantile(v, 0.95) };
  });
  const slowest = latency.slice(2).reduce((a, b) => ((b.p95 ?? -1) > (a.p95 ?? -1) ? b : a));

  const loading = trades.loading && !trades.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        className="mb-0 md:mb-0 md:items-center"
        title="Chất lượng khớp lệnh"
        description="Lợi thế trên giấy mất bao nhiêu trên đường tới sàn: bộ lọc, sổ lệnh, độ trễ và khớp một chân."
        actions={
          <>
            <RangePicker value={range} onChange={setRange} options={RANGES} />
            <ProfileSelect profiles={profiles.data ?? []} value={profileId} onChange={setProfileId} />
          </>
        }
      />

      {trades.error ? <ErrorState message={trades.error} onRetry={() => void trades.reload()} /> : null}

      <KpiRow>
        <KpiTile
          label="Khớp đủ hai chân"
          value={pct(fullRatio)}
          badge={entered.length ? { tone: fullRatio! >= 0.98 ? 'ok' : 'warn', label: `${filled.length}/${entered.length}` } : null}
          meta={`lệnh thật ${rangeName(range)}`}
        />
        <KpiTile
          label="Khớp một chân"
          value={`${partial.length} lệnh`}
          badge={partial.length ? { tone: 'critical', label: partialLoss ? usd(partialLoss) : 'chưa có KQ' } : { tone: 'ok', label: 'Không có' }}
          meta={partialVenue ? `đều ở chân ${partialVenue}` : partial.length ? 'chân lỗi ở cả hai sàn' : `trong ${rangeName(range)}`}
        />
        <KpiTile
          label="Trượt giá TB"
          value={slip == null ? '—' : pts(slip, 2)}
          badge={slip != null ? { tone: slip < -0.002 ? 'warn' : 'ok', label: 'margin' } : null}
          meta={sigM != null && netM != null ? `kèo ${pct(sigM)} → vào ${pct(netM)}` : 'chưa có lệnh khớp đủ'}
        />
        <KpiTile
          label="Độ trễ p95"
          value={e2e.length ? `${ms(quantile(e2e, 0.95))} ms` : '—'}
          badge={e2e.length ? { tone: 'muted', label: `p50 ${ms(quantile(e2e, 0.5))}` } : null}
          meta="nhận kèo → hai chân xong"
        />
        <KpiTile
          label="csgoempire từ chối"
          value={ceLegs.length ? pct(ceRejected.length / ceLegs.length) : '—'}
          badge={ceLegs.length ? { tone: ceRejected.length ? 'warn' : 'ok', label: `${ceRejected.length} lần` } : null}
          meta={`trên ${ceLegs.length} chân đã gửi`}
        />
      </KpiRow>

      <Row>
        <Card className="flex-1" title="Từ kèo tới lệnh" description="Mỗi bước giữ lại bao nhiêu kèo · % so với bước trước">
          {live.length ? (
            <div className="flex flex-col gap-2.5">
              {funnel.map((s, i) => (
                <div key={s.label} className="flex items-center gap-3">
                  <span className="w-40 shrink-0 text-caption text-muted-fg md:w-[220px]">{s.label}</span>
                  <div className="min-w-0 flex-1">
                    <Bar ratio={s.value / funnelMax} height={14} track={false} />
                  </div>
                  <span className="num w-14 text-right text-body font-medium text-fg">{num(s.value)}</span>
                  <span className="num w-10 text-right text-caption text-faint">
                    {i === 0 ? '—' : funnel[i - 1]!.value ? pct(s.value / funnel[i - 1]!.value, 0) : '—'}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <CardEmpty>{loading ? 'Đang tải…' : 'Chưa có lệnh thật trong khoảng này.'}</CardEmpty>
          )}
          {worstStep && live.length ? (
            <Insight tone="warn">
              Nút thắt lớn nhất: chỉ {pct(worstStep.ratio, 0)} đi từ “{worstStep.from.label}” sang “{worstStep.label}”.
            </Insight>
          ) : null}
          <Missing>
            tổng số kèo publisher phát cho mọi profile — trader chỉ ghi lệnh cho kèo đã qua bộ lọc market/hạng của profile, nên phễu
            bắt đầu từ &ldquo;kèo trader xét&rdquo;.
          </Missing>
        </Card>

        <Card className={SIDE} title="Vì sao bỏ qua" description={`Lệnh thật bị bỏ qua · ${num(skipped.length)} lần`}>
          {reasons.length ? (
            reasons.slice(0, 8).map(([code, n]) => (
              <div key={code} className="flex flex-col gap-1">
                <div className="flex items-start gap-2 text-caption">
                  <span className="min-w-0 flex-1 text-fg" title={code}>
                    {REASON_LABEL[code] ?? code}
                  </span>
                  <span className="num text-muted-fg">{num(n)}</span>
                </div>
                <Bar ratio={n / reasonMax} height={4} color="var(--fg-muted)" />
              </div>
            ))
          ) : (
            <CardEmpty>{loading ? 'Đang tải…' : 'Không có lệnh bị bỏ qua.'}</CardEmpty>
          )}
        </Card>
      </Row>

      <Row>
        <Card
          className="flex-1"
          title="Margin qua từng bước"
          description="Trung bình theo hạng · khoảng cách = lợi thế bị mất"
          actions={
            <>
              <LegendDot label="Lúc phát kèo" color="var(--fg-muted)" hollow />
              <LegendDot label="Lúc vào lệnh" color="var(--accent)" />
              <LegendDot label="Thực nhận" color="var(--fg)" />
            </>
          }
        >
          {tiers.length ? (
            <div className="flex flex-col">
              {tiers.map((t) => {
                const pts3 = [t.signal, t.entry, ...(t.real != null ? [t.real] : [])];
                const a = Math.min(...pts3);
                const b = Math.max(...pts3);
                const lowest = t.real ?? t.entry;
                return (
                  <div key={t.tier} className="flex h-10 items-center gap-3">
                    <span className="w-24 shrink-0 truncate text-body font-medium text-fg">{t.tier}</span>
                    <div className="relative ml-12 h-full min-w-0 flex-1">
                      <div className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-line-strong" style={{ left: xOf(a), width: `${((b - a) / span) * 100}%` }} />
                      <Dot x={xOf(t.signal)} className="bg-raised shadow-[inset_0_0_0_1.5px_var(--fg-muted)]" />
                      <Dot x={xOf(t.entry)} className="bg-accent" />
                      {t.real != null ? <Dot x={xOf(t.real)} className="bg-fg" /> : null}
                      <span
                        className={`num absolute top-1/2 -translate-x-[calc(100%+10px)] -translate-y-1/2 text-caption ${lowest < 0 ? 'text-critical' : 'text-fg'}`}
                        style={{ left: xOf(a) }}
                      >
                        {pct(lowest)}
                      </span>
                    </div>
                  </div>
                );
              })}
              <div className="num ml-[156px] flex justify-between pt-2 text-caption text-faint">
                <span>{pct(lo, 0)}</span>
                <span>{pct((lo + hi) / 2, 0)}</span>
                <span>{pct(hi, 0)}</span>
              </div>
            </div>
          ) : (
            <CardEmpty>{loading ? 'Đang tải…' : 'Chưa có lệnh thật khớp đủ.'}</CardEmpty>
          )}
          {worstTier ? (
            <Insight tone={worstTier.real! < 0 ? 'critical' : 'warn'}>
              Hạng “{worstTier.tier}” phát {pct(worstTier.signal)} nhưng thực nhận {pct(worstTier.real)} trên vốn đã vào.
            </Insight>
          ) : tiers.length ? (
            <Missing>chưa có lệnh nào có kết quả nên chưa có điểm &ldquo;thực nhận&rdquo;.</Missing>
          ) : null}
        </Card>

        <Card className={SIDE} title="Độ trễ thực thi" description={`Mili giây · lệnh thật ${rangeName(range)}`}>
          <Table>
            <CardTHead>
              <TR>
                <CTH>Bước</CTH>
                <CTH numeric>P50</CTH>
                <CTH numeric>P95</CTH>
              </TR>
            </CardTHead>
            <tbody>
              {latency.map((r) => (
                <TR key={r.label}>
                  <CTD className="font-medium text-fg">{r.label}</CTD>
                  <CTD numeric>{ms(r.p50)}</CTD>
                  <CTD numeric>{ms(r.p95)}</CTD>
                </TR>
              ))}
              <TR>
                <CTD>
                  <Two top="Tổng" sub="hai chân xong" />
                </CTD>
                <CTD numeric>{ms(quantile(e2e, 0.5))}</CTD>
                <CTD numeric>{ms(quantile(e2e, 0.95))}</CTD>
              </TR>
            </tbody>
          </Table>
          {slowest.p95 != null ? (
            <Insight tone="warn">
              Bước gửi lệnh chậm nhất: {slowest.label} (p95 {ms(slowest.p95)} ms). Odds đổi trong khoảng này là nguyên nhân thường gặp của khớp
              một chân.
            </Insight>
          ) : null}
        </Card>
      </Row>

      <Card
        title="Lệnh khớp một chân"
        description="Đã gửi hai chân nhưng chỉ một chân khớp → khoá tài khoản để đối soát"
        actions={
          <Link href="/su-co" className={buttonVariants({ variant: 'ghost' })}>
              <AlertTriangle /> Mở Sự cố
            </Link>
        }
      >
        {partial.length ? (
          <Table>
            <CardTHead>
              <TR>
                <CTH>Thời gian</CTH>
                <CTH>Trận · cửa</CTH>
                <CTH>Chân đã khớp</CTH>
                <CTH>Chân lỗi</CTH>
                <CTH numeric>Lãi/lỗ cặp</CTH>
              </TR>
            </CardTHead>
            <tbody>
              {partial.map((t) => {
                const { filled: ok, failed } = splitLegs(t);
                const pnl = realized.map.get(t.id) ?? null;
                return (
                  <TR key={t.id}>
                    <CTD className="font-medium text-fg">{ddmmHM(t.createdAt)}</CTD>
                    <CTD>
                      <Two top={`${t.teams[0]} vs ${t.teams[1]}`} sub={`${t.market} · ${t.book?.pick ?? t.polymarket?.pick ?? ''}`} />
                    </CTD>
                    <CTD>{ok ? `${ok.venue} ${num(ok.filledAmount, ok.venue === 'polymarket' ? 0 : 2)}${ok.venue === 'polymarket' ? ' share' : ' $'}` : '—'}</CTD>
                    <CTD className="max-w-[260px] truncate" title={failed?.error ?? undefined}>
                      {failed ? `${failed.venue}: ${failed.error ?? failed.status}` : '—'}
                    </CTD>
                    <CTD numeric className={pnl != null && pnl < 0 ? 'text-critical' : undefined}>
                      {pnl == null ? 'chưa có KQ' : usd(pnl)}
                    </CTD>
                  </TR>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <CardEmpty>{loading ? 'Đang tải…' : `Không có lệnh khớp một chân trong ${rangeName(range)}.`}</CardEmpty>
        )}
        <Missing>cách đã xử lý chân lẻ (bán lại share / giữ một chân) — backend chưa ghi, nên cột &ldquo;Xử lý&rdquo; của thiết kế bị bỏ.</Missing>
      </Card>
    </div>
  );
}

function Dot({ x, className }: { x: string; className: string }) {
  return <span className={`absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${className}`} style={{ left: x }} />;
}
