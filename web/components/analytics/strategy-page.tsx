'use client';

import { useEffect, useMemo, useState } from 'react';
import { Activity, SlidersHorizontal } from 'lucide-react';
import { num, pct, usd } from '@/lib/analytics';
import type { StakeRow, TraderProfile, TraderRuntimeConfig } from '@/lib/trading-types';
import { useApi } from '@/hooks/use-api';
import { Button } from '../ui/button';
import { PageHeader } from '../ui/layout';
import { ErrorState } from '../ui/states';
import { Table, TR } from '../ui/table';
import type { Tone } from '../ui/status';
import { TargetCurveChart, type CurveDatum } from './charts';
import {
  Badge,
  Card,
  CardEmpty,
  CardTHead,
  CTD,
  CTH,
  Insight,
  LegendLine,
  Missing,
  ProfileSelect,
  Row,
  Two,
} from './kit';

const NO_BACKEND = 'Backend chưa có mô hình đường cong / mô phỏng — xem ghi chú trên trang';

/** Tiền mục tiêu theo bảng hạng đang chạy (bậc thang). */
function stepAt(rows: StakeRow[], m: number): number | null {
  // rows đã sắp tăng dần theo minMargin; hạng cao nhất khớp thắng (giống trader chọn hạng cao nhất)
  const r = rows.filter((x) => m >= x.minMargin && (x.maxMargin == null || m < x.maxMargin)).at(-1);
  return r ? r.stake : null;
}

/** Nội suy tuyến tính giữa các điểm neo (đề xuất của thiết kế); sau điểm cuối giữ nguyên. */
function curveAt(anchors: { margin: number; stake: number }[], m: number): number | null {
  if (!anchors.length || m < anchors[0]!.margin) return null;
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i]!;
    const b = anchors[i + 1]!;
    if (m <= b.margin) return a.stake + ((b.stake - a.stake) * (m - a.margin)) / (b.margin - a.margin);
  }
  return anchors.at(-1)!.stake;
}

export function StrategyPage() {
  const profiles = useApi<TraderProfile[]>('trading/profiles');
  const [profileId, setProfileId] = useState('');
  useEffect(() => {
    if (!profileId && profiles.data?.length) setProfileId(profiles.data[0]!.id);
  }, [profiles.data, profileId]);
  const profile = profiles.data?.find((p) => p.id === profileId) ?? null;
  const runtime = useApi<TraderRuntimeConfig>(profileId ? `trading/profiles/${encodeURIComponent(profileId)}/runtime-config` : null);

  const rows = useMemo(
    () => [...(runtime.data?.stakeTable ?? [])].filter((r) => r.enabled !== false).sort((a, b) => a.minMargin - b.minMargin),
    [runtime.data],
  );
  const anchors = useMemo(() => rows.map((r) => ({ margin: r.minMargin, stake: r.stake })), [rows]);
  const suspect = profile && profile.risk.maxNetMargin > 0 ? profile.risk.maxNetMargin : null;
  const maxX = Math.min(0.2, Math.max(0.1, (suspect ?? 0) + 0.02, (anchors.at(-1)?.margin ?? 0) + 0.02));

  const data = useMemo<CurveDatum[]>(() => {
    const out: CurveDatum[] = [];
    for (let i = 10; i <= Math.round(maxX * 1000); i++) {
      const m = i / 1000;
      const inZone = suspect != null && m > suspect;
      out.push({ margin: m, curve: inZone ? null : curveAt(anchors, m), steps: inZone ? null : stepAt(rows, m) });
    }
    return out;
  }, [anchors, rows, maxX, suspect]);

  const jump = (() => {
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1]!;
      const b = rows[i]!;
      if (b.stake !== a.stake) return { at: b.minMargin, from: a.stake, to: b.stake };
    }
    return null;
  })();

  const risk = profile?.risk;
  const rules: { label: string; value: string; tone: Tone }[] = risk
    ? [
        { label: 'Lãi ròng tối thiểu (sổ lệnh thật, sau phí)', value: pct(risk.minNetMargin), tone: 'muted' },
        { label: 'Lãi USD tối thiểu mỗi lần vào', value: risk.minProfitUsd ? usd(risk.minProfitUsd) : 'Tắt', tone: risk.minProfitUsd ? 'accent' : 'muted' },
        {
          label: 'Số lệnh tối đa mỗi cửa mỗi hạng',
          value: risk.maxEntriesPerTier ? String(risk.maxEntriesPerTier) : 'Không giới hạn',
          tone: 'accent',
        },
        { label: 'Lãi tối thiểu mỗi ngày khoá vốn', value: risk.minDailyMargin ? pct(risk.minDailyMargin) : 'Tắt', tone: risk.minDailyMargin ? 'accent' : 'muted' },
        {
          label: suspect != null ? `Lãi > ${pct(suspect, 0)} (nghi giá cũ)` : 'Lãi cao bất thường (nghi giá cũ)',
          value: suspect != null ? 'Bỏ qua' : 'Tắt',
          tone: suspect != null ? 'critical' : 'muted',
        },
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        className="mb-0 md:mb-0 md:items-center"
        title="Chiến lược vốn"
        description="Mỗi cửa giữ một vị thế mục tiêu: lãi càng cao vào càng nhiều; vốn rảnh càng ít càng giữ tiền cho kèo tốt."
        actions={
          <>
            <ProfileSelect profiles={profiles.data ?? []} value={profileId} onChange={setProfileId} allowAll={false} />
            <Button variant="outline" disabledReason={NO_BACKEND}>
              <Activity /> Chạy mô phỏng
            </Button>
            <Button variant="primary" disabledReason={NO_BACKEND}>
              <SlidersHorizontal /> Lưu &amp; áp dụng (giấy)
            </Button>
          </>
        }
      />

      {runtime.error ? <ErrorState message={runtime.error} onRetry={() => void runtime.reload()} /> : null}

      <Row>
        <Card
          className="flex-1"
          title="Đường cong vốn mục tiêu"
          description="Lãi hiện tại của cửa → tổng tiền muốn có trong cửa (USD cược csgoempire)"
          actions={
            <>
              <LegendLine label="Đường cong (đề xuất)" />
              <LegendLine label="Bảng hạng đang chạy" color="var(--fg-muted)" dashed />
            </>
          }
        >
          {anchors.length ? (
            <TargetCurveChart data={data} anchors={anchors} suspectFrom={suspect} maxX={maxX} />
          ) : (
            <CardEmpty>{runtime.loading || profiles.loading ? 'Đang tải…' : 'Profile chưa chọn hạng nào để vào.'}</CardEmpty>
          )}
          {jump ? (
            <Insight tone="accent">
              Bảng hạng đang chạy nhảy bậc tại {pct(jump.at, 1)}: kèo ngay dưới mốc vào {usd(jump.from, 0)}, ngay trên mốc vào {usd(jump.to, 0)}.
              Đường cong tăng liền: lên giá ít thì vào thêm ít, dao động quanh biên hạng không sinh lệnh mới.
            </Insight>
          ) : null}
        </Card>

        <Card className="xl:w-[372px] xl:shrink-0" title="Quy tắc vào lệnh" description="Áp cho mỗi cửa (room + tổ hợp sàn/phía) mỗi khi giá hoặc sổ lệnh đổi">
          <div className="num flex flex-col gap-1.5 rounded-[8px] border border-line bg-bg p-3">
            <span className="text-caption text-muted-fg">Vào thêm = min(</span>
            <span className="whitespace-pre text-body font-medium text-fg">{'  Muốn có(E) − Đã vào,'}</span>
            <span className="whitespace-pre text-body font-medium text-fg">{'  Vốn rảnh − Mức giữ của hạng'}</span>
            <span className="text-caption text-muted-fg">)</span>
          </div>
          <div className="flex flex-col">
            {rules.map((r) => (
              <div key={r.label} className="flex items-center gap-2 border-b border-line py-2">
                <span className="min-w-0 flex-1 text-caption text-muted-fg">{r.label}</span>
                <Badge tone={r.tone}>{r.value}</Badge>
              </div>
            ))}
          </div>
          <Missing>
            công thức trên là mô hình đề xuất — trader hiện vào theo bảng hạng (tiền cố định mỗi hạng); chưa có &ldquo;lần vào thêm tối
            thiểu&rdquo; và &ldquo;mức giữ của hạng&rdquo;.
          </Missing>
        </Card>
      </Row>

      <Row>
        <Card
          className="flex-1"
          title="Điểm neo đường cong"
          description="Lấy từ bảng hạng đang chạy · giữa hai điểm neo, tiền mục tiêu nội suy tuyến tính"
          actions={
            <Button variant="ghost" disabledReason={NO_BACKEND}>
              Thêm điểm neo
            </Button>
          }
        >
          {rows.length ? (
            <Table>
              <CardTHead>
                <TR>
                  <CTH>Hạng</CTH>
                  <CTH numeric>Từ margin</CTH>
                  <CTH numeric>Muốn có</CTH>
                  <CTH numeric>Dùng khi rảnh ≥</CTH>
                  <CTH numeric>Lãi TT/ngày</CTH>
                  <CTH numeric>Lãi USD TT</CTH>
                </TR>
              </CardTHead>
              <tbody>
                {rows.map((r, i) => (
                  <TR key={r.tierId}>
                    <CTD>
                      <Two top={r.tierName} sub={`điểm neo ${i + 1}`} />
                    </CTD>
                    <CTD numeric>{pct(r.minMargin)}</CTD>
                    <CTD numeric>{usd(r.stake, 0)}</CTD>
                    <CTD numeric className="text-faint">—</CTD>
                    <CTD numeric>{pct(r.minDailyMargin ?? risk?.minDailyMargin ?? null)}</CTD>
                    <CTD numeric>{risk ? usd(risk.minProfitUsd) : '—'}</CTD>
                  </TR>
                ))}
              </tbody>
            </Table>
          ) : (
            <CardEmpty>{runtime.loading ? 'Đang tải…' : 'Chưa có điểm neo.'}</CardEmpty>
          )}
          {rows.some((r) => r.scaleWithinTier) ? (
            <p className="text-caption text-faint">
              Profile bật &ldquo;tăng tiền trong hạng&rdquo;: bảng đang chạy dao động {num(rows[0]!.minStake, 0)}–{num(rows[0]!.maxStake, 0)} $ trong mỗi
              hạng; biểu đồ vẽ mức tiền chính của hạng.
            </p>
          ) : null}
        </Card>

        <Card className="xl:w-[452px] xl:shrink-0" title="Mô phỏng 30 ngày qua" description="Chạy lại kèo và sổ lệnh đã ghi với cấu hình mới">
          <Table>
            <CardTHead>
              <TR>
                <CTH>Chỉ số</CTH>
                <CTH numeric>Hiện tại</CTH>
                <CTH numeric>Mô hình mới</CTH>
                <CTH numeric>Chênh</CTH>
              </TR>
            </CardTHead>
            <tbody>
              {['Số lệnh', 'Lệnh lặp do nhấp nháy', 'Tiền mỗi lệnh TB', 'Lãi thật', 'Hiện thực hoá', 'Lãi / ngày khoá'].map((k) => (
                <TR key={k}>
                  <CTD className="font-medium text-fg">{k}</CTD>
                  <CTD numeric className="text-faint">—</CTD>
                  <CTD numeric className="text-faint">—</CTD>
                  <CTD numeric className="text-faint">—</CTD>
                </TR>
              ))}
            </tbody>
          </Table>
          <Missing>
            API chạy lại (replay) kèo + sổ lệnh đã ghi với cấu hình đường cong. Cột &ldquo;Hiện tại&rdquo; lấy được ở trang Hiệu suất; cột
            &ldquo;Mô hình mới&rdquo; cần backend mô phỏng nên để trống thay vì đoán số.
          </Missing>
        </Card>
      </Row>
    </div>
  );
}
