'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Shield, Wallet } from 'lucide-react';
import {
  DAY_MS,
  dayKey,
  ddmm,
  ddmmHM,
  isEntered,
  isLive,
  lockDaysOf,
  mean,
  num,
  pct,
  pts,
  settleAtOf,
  startsAtOf,
  sum,
  usd,
} from '@/lib/analytics';
import { matchOfRoom, fmtHM } from '@/lib/format';
import type {
  EquityReport,
  ExposureView,
  RebalanceView,
  TradeAttempt,
  TraderProfile,
  TraderRuntimeConfig,
  TradingSettings,
} from '@/lib/trading-types';
import { cn } from '@/lib/utils';
import { useApi } from '@/hooks/use-api';
import { buttonVariants } from '../ui/button';
import { PageHeader } from '../ui/layout';
import { ErrorState } from '../ui/states';
import { Table, TR } from '../ui/table';
import { useRealized, useSince, useTradesSince } from './data';
import {
  Badge,
  Card,
  CardEmpty,
  CardTHead,
  CTD,
  CTH,
  Insight,
  KpiRow,
  KpiTile,
  LegendLine,
  Missing,
  ProfileSelect,
  Row,
  SIDE,
  Two,
} from './kit';

const BUCKETS = ['Đang đá', 'Hôm nay', 'Ngày mai', '2–3 ngày', '4–7 ngày', '> 7 ngày'] as const;

function bucketOf(t: TradeAttempt, now: number): number | null {
  const start = startsAtOf(t);
  const settle = settleAtOf(t);
  if (start == null || settle == null || settle <= now) return null;
  if (start <= now) return 0;
  const days = Math.round((Date.parse(`${dayKey(settle)}T00:00:00+07:00`) - Date.parse(`${dayKey(now)}T00:00:00+07:00`)) / DAY_MS);
  return days <= 0 ? 1 : days === 1 ? 2 : days <= 3 ? 3 : days <= 7 ? 4 : 5;
}

/** "đang đá" / "14:00" / "mai 01:00" / "09/12 18:00". */
function startLabel(at: number | null, now: number): string {
  if (at == null) return '—';
  if (at <= now) return 'đang đá';
  const d = dayKey(at);
  if (d === dayKey(now)) return fmtHM(at);
  if (d === dayKey(now + DAY_MS)) return `mai ${fmtHM(at)}`;
  return ddmmHM(at);
}

export function CapitalPage() {
  const [profileId, setProfileId] = useState('');
  const now = useSince(() => Date.now(), []) ?? Date.now();
  const since60 = useSince(() => Date.now() - 60 * DAY_MS, []);
  const since30 = (since60 ?? 0) + 30 * DAY_MS;

  const profiles = useApi<TraderProfile[]>('trading/profiles');
  const pq = profileId ? `&profileId=${encodeURIComponent(profileId)}` : '';
  const equity = useApi<EquityReport>(`trading/equity?period=day&since=${now - 4 * DAY_MS}${pq}`, 120_000);
  const trades = useTradesSince(since60, profileId);
  const realized = useRealized(since60);
  const exposure = useApi<ExposureView>('trading/exposure?mode=live', 60_000);
  const rebalance = useApi<RebalanceView>('trading/rebalance', 120_000);
  const settings = useApi<TradingSettings>('trading/settings');
  const tierProfileId = profileId || profiles.data?.[0]?.id || null;
  const tierProfile = profiles.data?.find((p) => p.id === tierProfileId) ?? null;
  const runtime = useApi<TraderRuntimeConfig>(
    tierProfileId ? `trading/profiles/${encodeURIComponent(tierProfileId)}/runtime-config` : null,
  );

  const last = useMemo(
    () => [...(equity.data?.points ?? [])].sort((a, b) => a.day.localeCompare(b.day)).at(-1) ?? null,
    [equity.data],
  );
  const pm = last?.byVenue.polymarket;
  const ce = last?.byVenue.csgoempire;
  const free = pm && ce ? pm.cash + ce.cash : null;
  const locked = pm && ce ? pm.positions + ce.openStake : null;
  const total = last?.total ?? null;

  const live = useMemo(() => (trades.data ?? []).filter((t) => isLive(t) && isEntered(t)), [trades.data]);
  const open = live.filter((t) => (settleAtOf(t) ?? 0) > now && !realized.map.has(t.id));
  const recent = live.filter((t) => t.createdAt >= since30);
  const prior = live.filter((t) => t.createdAt < since30);
  const lockNow = mean(recent.map(lockDaysOf).filter((d): d is number => d != null));
  const lockPrev = mean(prior.map(lockDaysOf).filter((d): d is number => d != null));
  const unresolved = recent.filter((t) => t.status === 'partial' && !realized.map.has(t.id));
  const lastPartial = recent.filter((t) => t.status === 'partial').at(0) ?? null;

  const matches = useMemo(() => [...(exposure.data?.matches ?? [])].sort((a, b) => b.usedUsd - a.usedUsd), [exposure.data]);
  const biggest = matches[0] ?? null;
  const capUsd = biggest?.capUsd || settings.data?.matchExposureCapUsd || 0;

  const ladder = useMemo(() => {
    const v = BUCKETS.map(() => 0);
    for (const t of open) {
      const b = bucketOf(t, now);
      if (b != null) v[b]! += t.totalCost;
    }
    return v;
  }, [open, now]);
  const ladderMax = Math.max(1, ...ladder);
  const ladderTotal = sum(ladder);
  const far = ladder[4]! + ladder[5]!;
  const minDaily = tierProfile?.risk.minDailyMargin ?? null;

  const empireShare = rebalance.data?.empireShare ?? null;
  const venueTotal = (pm?.total ?? 0) + (ce?.total ?? 0);
  const currentShare = venueTotal > 0 ? (ce?.total ?? 0) / venueTotal : null;
  const drift = empireShare != null && currentShare != null ? (currentShare - empireShare) * venueTotal : null;
  const venueMax = Math.max(pm?.total ?? 0, ce?.total ?? 0, 1);

  const roomInfo = useMemo(() => {
    const m = new Map<string, TradeAttempt>();
    for (const t of trades.data ?? []) if (!m.has(matchOfRoom(t.room))) m.set(matchOfRoom(t.room), t);
    return m;
  }, [trades.data]);
  const entriesByMatch = useMemo(() => {
    const m = new Map<string, { count: number; markets: Set<string> }>();
    for (const e of exposure.data?.entries ?? []) {
      const k = matchOfRoom(e.room);
      const v = m.get(k) ?? { count: 0, markets: new Set<string>() };
      v.count += e.count;
      v.markets.add(e.room.replace(/^.*:/, ''));
      m.set(k, v);
    }
    return m;
  }, [exposure.data]);
  const top = matches.slice(0, 5);
  const topShare = total ? sum(top.map((m) => m.usedUsd)) / total : null;
  const overCap = top.filter((m) => m.capUsd > 0 && m.usedUsd >= m.capUsd);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        className="mb-0 md:mb-0 md:items-center"
        title="Vốn & rủi ro"
        description="Vốn đang nằm ở đâu, bị khoá tới khi nào và rủi ro đang tập trung vào trận nào."
        actions={
          <>
            <ProfileSelect profiles={profiles.data ?? []} value={profileId} onChange={setProfileId} />
            <Link href="/giao-dich" className={buttonVariants({ variant: 'primary' })}>
                <Wallet /> Cân bằng hai sàn
              </Link>
          </>
        }
      />

      {equity.error ? <ErrorState message={equity.error} onRetry={() => void equity.reload()} /> : null}
      {exposure.data && !exposure.data.available ? (
        <Missing>sổ phơi nhiễm Redis không đọc được ({exposure.data.error ?? 'sharedExposure tắt'}).</Missing>
      ) : null}

      <KpiRow>
        <KpiTile
          label="Vốn rảnh"
          value={usd(free)}
          badge={free != null && total ? { tone: free / total < 0.3 ? 'warn' : 'muted', label: pct(free / total, 0) } : null}
          meta={last ? `checkpoint 00:00 ${ddmm(last.day)}` : 'chưa có checkpoint'}
        />
        <KpiTile
          label="Vốn đang khoá"
          value={usd(locked)}
          badge={locked != null && total ? { tone: 'muted', label: pct(locked / total, 0) } : null}
          meta={`${open.length} lệnh chưa có kết quả`}
        />
        <KpiTile
          label="Thời gian khoá TB"
          value={lockNow == null ? '—' : `${num(lockNow, 1)} ngày`}
          badge={
            lockNow != null && lockPrev != null
              ? { tone: lockNow <= lockPrev ? 'ok' : 'warn', label: `${lockNow - lockPrev > 0 ? '+' : '−'}${num(Math.abs(lockNow - lockPrev), 1)} ngày` }
              : null
          }
          meta={lockPrev != null ? 'so với 30N trước' : 'lệnh thật 30N'}
        />
        <KpiTile
          label="Trận lớn nhất"
          value={biggest ? usd(biggest.usedUsd) : '—'}
          badge={biggest && total ? { tone: capUsd && biggest.usedUsd >= capUsd ? 'critical' : 'ok', label: `${pct(biggest.usedUsd / total)} vốn` } : null}
          meta={capUsd ? `giới hạn ${usd(capUsd, 0)}/trận` : 'không đặt giới hạn trận'}
        />
        <KpiTile
          label="Cần đối soát"
          value={`${unresolved.length} lệnh`}
          badge={{ tone: unresolved.length ? 'critical' : 'ok', label: unresolved.length ? 'Khớp một chân' : 'Sạch' }}
          meta={lastPartial ? `lần cuối ${ddmm(dayKey(lastPartial.createdAt))}` : 'không có lệnh một chân 30N'}
        />
      </KpiRow>

      <Row>
        <Card
          className="flex-1"
          title="Lịch giải phóng vốn"
          description="Vốn đang khoá sẽ quay về khi trận có kết quả (theo giờ bắt đầu + 3 giờ)"
        >
          {ladderTotal > 0 ? (
            <div className="flex h-[220px] items-stretch gap-3 border-b border-line-strong pb-0 sm:gap-6 md:gap-10">
              {BUCKETS.map((b, i) => (
                <div key={b} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
                  <span className="num text-caption text-fg">{ladder[i] ? usd(ladder[i], 0) : ''}</span>
                  <div
                    className={cn('w-full max-w-10 rounded-t-[4px]', i >= 4 ? 'bg-warn' : 'bg-accent')}
                    style={{ height: `${(ladder[i]! / ladderMax) * 158}px` }}
                  />
                </div>
              ))}
            </div>
          ) : (
            <CardEmpty>{trades.loading && !trades.data ? 'Đang tải…' : 'Không có lệnh thật nào đang khoá vốn.'}</CardEmpty>
          )}
          {ladderTotal > 0 ? (
            <div className="-mt-2 flex gap-3 sm:gap-6 md:gap-10">
              {BUCKETS.map((b) => (
                <span key={b} className="min-w-0 flex-1 truncate text-center text-caption text-muted-fg">
                  {b}
                </span>
              ))}
            </div>
          ) : null}
          {far > 0 ? (
            <Insight tone="warn">
              {usd(far, 0)} ({pct(far / ladderTotal, 0)} vốn khoá) nằm ở trận cách hơn 4 ngày: lãi/ngày thấp và chặn vốn của kèo trận gần.
              {minDaily ? ` "Lãi tối thiểu mỗi ngày" đang ${pct(minDaily)}.` : ' "Lãi tối thiểu mỗi ngày" của profile đang tắt.'}
            </Insight>
          ) : null}
        </Card>

        <Card
          className={SIDE}
          title="Phân bổ hai sàn"
          description={empireShare != null ? `Mục tiêu csgoempire ${pct(empireShare, 0)} · Polymarket ${pct(1 - empireShare, 0)}` : 'Mục tiêu tỉ lệ'}
        >
          <div className="flex flex-wrap gap-3">
            <LegendLine label="Polymarket" color="var(--tenant-1)" />
            <LegendLine label="csgoempire" color="var(--tenant-2)" />
          </div>
          {pm && ce ? (
            <>
              {(
                [
                  ['Polymarket', pm.total, pm.cash, pm.positions, 'var(--tenant-1)'],
                  ['csgoempire', ce.total, ce.cash, ce.openStake, 'var(--tenant-2)'],
                ] as const
              ).map(([name, tot, cash, lock, color]) => (
                <div key={name} className="flex flex-col gap-1.5">
                  <div className="flex items-start gap-2 text-body font-medium text-fg">
                    <span className="min-w-0 flex-1">{name}</span>
                    <span className="num">{usd(tot, 0)}</span>
                  </div>
                  <div className="flex h-2 gap-0.5" style={{ width: `${(tot / venueMax) * 100}%` }}>
                    <div className="h-full rounded-l-[4px]" style={{ width: `${tot ? (cash / tot) * 100 : 0}%`, background: color }} />
                    <div className="h-full flex-1 rounded-r-[4px] opacity-35" style={{ background: color }} />
                  </div>
                  <span className="text-caption text-muted-fg">
                    Rảnh {usd(cash, 0)} · khoá {usd(lock, 0)}
                  </span>
                </div>
              ))}
              {currentShare != null ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-caption text-muted-fg">Tỉ lệ hiện tại so với mục tiêu</span>
                  <div className="relative h-[22px]">
                    <div className="absolute inset-x-0 top-1.5 flex h-2 gap-0.5">
                      <div className="h-full rounded-l-[4px] bg-tenant-2" style={{ width: `${currentShare * 100}%` }} />
                      <div className="h-full flex-1 rounded-r-[4px] bg-tenant-1" />
                    </div>
                    {empireShare != null ? (
                      <div className="absolute top-0 h-5 w-0.5 bg-fg" style={{ left: `${empireShare * 100}%` }} aria-hidden />
                    ) : null}
                  </div>
                  <span className="text-caption text-faint">
                    csgoempire {pct(currentShare)} · Polymarket {pct(1 - currentShare)}
                    {empireShare != null ? ` · vạch trắng = mục tiêu ${pct(empireShare, 0)}` : ''}
                  </span>
                </div>
              ) : null}
              {drift != null ? (
                <Insight tone={Math.abs(drift) < venueTotal * 0.01 ? 'ok' : 'warn'}>
                  {Math.abs(drift) < venueTotal * 0.01
                    ? `Đã cân bằng (lệch ${usd(Math.abs(drift))}).`
                    : `csgoempire ${drift > 0 ? 'thừa' : 'thiếu'} ${usd(Math.abs(drift), 0)} so với mục tiêu — lệch ${pts(Math.abs(currentShare! - empireShare!))}.`}
                </Insight>
              ) : null}
            </>
          ) : (
            <CardEmpty>{equity.loading && !equity.data ? 'Đang tải…' : 'Chưa có checkpoint vốn.'}</CardEmpty>
          )}
        </Card>
      </Row>

      <Row>
        <Card
          className="xl:w-[552px] xl:shrink-0"
          title="Giữ lại vốn rảnh theo hạng"
          description="Hạng thấp dừng sớm khi vốn rảnh giảm để dành tiền cho kèo lãi cao"
        >
          {free != null && total ? (
            <div className="relative h-16">
              <div className="absolute inset-x-0 top-[18px] h-7 rounded-[4px] bg-hover" />
              <div
                className="absolute top-3.5 h-9 w-[3px] -translate-x-1/2 rounded-[1.5px] bg-fg"
                style={{ left: `${(free / total) * 100}%` }}
                aria-hidden
              />
              <span
                className="absolute -top-0.5 -translate-x-1/2 whitespace-nowrap text-caption text-fg"
                style={{ left: `${Math.min(85, Math.max(15, (free / total) * 100))}%` }}
              >
                Vốn rảnh hiện tại {pct(free / total, 0)}
              </span>
              <div className="num absolute inset-x-0 top-[50px] flex justify-between text-caption text-faint">
                <span>0%</span>
                <span>50%</span>
                <span>100%</span>
              </div>
            </div>
          ) : null}
          {runtime.data?.stakeTable.length ? (
            <Table>
              <CardTHead>
                <TR>
                  <CTH>Hạng</CTH>
                  <CTH numeric>Muốn vào</CTH>
                  <CTH numeric>Dùng khi rảnh ≥</CTH>
                  <CTH numeric>Hiện tại</CTH>
                </TR>
              </CardTHead>
              <tbody>
                {runtime.data.stakeTable.map((r) => (
                  <TR key={r.tierId}>
                    <CTD>
                      <Two
                        top={r.tierName}
                        sub={r.maxMargin == null ? `≥ ${pct(r.minMargin)}` : `${num(r.minMargin * 100, 1)}–${pct(r.maxMargin)}`}
                      />
                    </CTD>
                    <CTD numeric>{usd(r.stake, 0)}</CTD>
                    <CTD numeric className="text-faint">—</CTD>
                    <CTD numeric>
                      {r.enabled === false ? <Badge tone="muted">Không vào</Badge> : <Badge tone="ok">Đang vào</Badge>}
                    </CTD>
                  </TR>
                ))}
              </tbody>
            </Table>
          ) : (
            <CardEmpty>{runtime.loading ? 'Đang tải…' : 'Profile chưa có bảng vốn theo hạng.'}</CardEmpty>
          )}
          <Missing>
            ngưỡng &ldquo;giữ lại vốn rảnh&rdquo; theo hạng (vd Phổ thông chỉ vào khi rảnh ≥ 60%). Stake plan hiện chỉ có tiền,
            số lệnh và lãi/ngày tối thiểu mỗi hạng.
          </Missing>
        </Card>

        <Card
          className="flex-1"
          title="Rủi ro tập trung"
          description={`5 trận chiếm nhiều vốn nhất${capUsd ? ` · giới hạn chung ${usd(capUsd, 0)} / trận` : ''}`}
          actions={
            <Link href="/giao-dich" className={buttonVariants({ variant: 'ghost' })}>
                <Shield /> Sổ phơi nhiễm
              </Link>
          }
        >
          {top.length ? (
            <Table>
              <CardTHead>
                <TR>
                  <CTH>Trận · market</CTH>
                  <CTH numeric>Vốn</CTH>
                  <CTH numeric>% vốn</CTH>
                  <CTH numeric>Bắt đầu</CTH>
                </TR>
              </CardTHead>
              <tbody>
                {top.map((m) => {
                  const t = roomInfo.get(m.match);
                  const e = entriesByMatch.get(m.match);
                  const teams = t ? `${t.teams[0]} vs ${t.teams[1]}` : m.match.replace(/^[^:]+:/, '').replace('~', ' vs ');
                  const sport = m.match.split(':')[0]!.toUpperCase();
                  return (
                    <TR key={m.match}>
                      <CTD>
                        <Two
                          top={teams}
                          sub={`${sport}${e ? ` · ${[...e.markets].join(', ')} · ${e.count} lệnh` : ''}`}
                        />
                      </CTD>
                      <CTD numeric className={m.capUsd > 0 && m.usedUsd >= m.capUsd ? 'text-critical' : undefined}>
                        {usd(m.usedUsd, 0)}
                      </CTD>
                      <CTD numeric>{total ? pct(m.usedUsd / total) : '—'}</CTD>
                      <CTD numeric>{startLabel(t ? startsAtOf(t) : null, now)}</CTD>
                    </TR>
                  );
                })}
              </tbody>
            </Table>
          ) : (
            <CardEmpty>{exposure.loading && !exposure.data ? 'Đang tải…' : 'Không có trận nào đang giữ vốn trong sổ phơi nhiễm.'}</CardEmpty>
          )}
          {top.length && topShare != null ? (
            <Insight tone={overCap.length ? 'critical' : 'info'}>
              Top {top.length} trận = {pct(topShare)} vốn
              {capUsd ? (overCap.length ? `, ${overCap.length} trận đã chạm giới hạn.` : ', chưa trận nào chạm giới hạn.') : '.'}
            </Insight>
          ) : null}
        </Card>
      </Row>
    </div>
  );
}
