'use client';

import type { ReactElement, ReactNode } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { num } from '@/lib/analytics';

/** Trục/lưới chung: chữ số mono 12px mờ, lưới ngang mảnh, không đường trục (Figma Chart · *). */
const tick = { fill: 'var(--fg-faint)', fontSize: 12, fontFamily: 'var(--font-mono)' };
const tooltipStyle = {
  contentStyle: {
    background: 'var(--raised)',
    border: 0,
    borderRadius: 8,
    boxShadow: 'var(--shadow-pop)',
    fontSize: 12,
  },
  labelStyle: { color: 'var(--fg-muted)' },
  itemStyle: { color: 'var(--fg)', fontFamily: 'var(--font-mono)' },
};
const axisNum = (v: number) => num(v, 0);

function Frame({ height, children }: { height: number; children: ReactNode }) {
  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer>{children as ReactElement}</ResponsiveContainer>
    </div>
  );
}

export interface EquityDatum {
  day: string;
  label: string;
  total: number;
  /** Nạp/rút tay trong ngày (có dấu); 0 = không có. */
  flow: number;
}

/** Vốn theo ngày: vùng + đường tổng vốn, chấm rỗng tại ngày có nạp/rút. */
export function EquityChart({ data, height = 240 }: { data: EquityDatum[]; height?: number }) {
  const flows = data.filter((d) => d.flow !== 0);
  return (
    <Frame height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="eq-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.22} />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis dataKey="label" tick={tick} axisLine={false} tickLine={false} minTickGap={40} />
        <YAxis tick={tick} axisLine={false} tickLine={false} width={56} domain={['auto', 'auto']} tickFormatter={axisNum} />
        <Tooltip {...tooltipStyle} formatter={(v) => [`${num(Number(v), 2)} $`, 'Tổng vốn']} />
        <Area type="linear" dataKey="total" stroke="none" fill="url(#eq-fill)" isAnimationActive={false} />
        <Line type="linear" dataKey="total" stroke="var(--accent)" strokeWidth={2} dot={false} isAnimationActive={false} />
        {flows.map((f) => (
          <ReferenceDot
            key={f.day}
            x={f.label}
            y={f.total}
            r={5}
            fill="var(--raised)"
            stroke="var(--info)"
            strokeWidth={2}
            label={{
              value: `${f.flow > 0 ? '+' : '−'}${num(Math.abs(f.flow), 0)} $ ${f.flow > 0 ? 'nạp' : 'rút'}`,
              position: 'top',
              fill: 'var(--info)',
              fontSize: 12,
            }}
          />
        ))}
      </ComposedChart>
    </Frame>
  );
}

export interface RealizationDatum {
  label: string;
  expected: number;
  realized: number | null;
}

/** Lãi cộng dồn: thực nhận (đường liền accent) vs dự kiến (nét đứt). */
export function RealizationChart({ data, height = 200 }: { data: RealizationDatum[]; height?: number }) {
  return (
    <Frame height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis dataKey="label" tick={tick} axisLine={false} tickLine={false} minTickGap={60} />
        <YAxis tick={tick} axisLine={false} tickLine={false} width={48} tickFormatter={axisNum} />
        <Tooltip
          {...tooltipStyle}
          formatter={(v, name) => [`${num(Number(v), 2)} $`, name === 'expected' ? 'Dự kiến' : 'Thực nhận']}
        />
        <Line type="linear" dataKey="expected" stroke="var(--fg-muted)" strokeWidth={1.5} strokeDasharray="3 2" dot={false} isAnimationActive={false} />
        <Line type="linear" dataKey="realized" stroke="var(--accent)" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
      </ComposedChart>
    </Frame>
  );
}

/** Lãi/lỗ thật mỗi ngày: cột xanh (lãi) / đỏ (lỗ) quanh vạch 0. */
export function DailyPnlChart({ data, height = 180 }: { data: { label: string; pnl: number }[]; height?: number }) {
  return (
    <Frame height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis dataKey="label" tick={tick} axisLine={false} tickLine={false} minTickGap={40} />
        <YAxis tick={tick} axisLine={false} tickLine={false} width={56} tickFormatter={axisNum} />
        <Tooltip {...tooltipStyle} cursor={{ fill: 'var(--hover)' }} formatter={(v) => [`${num(Number(v), 2)} $`, 'Lãi thật']} />
        <ReferenceLine y={0} stroke="var(--line-strong)" />
        <Bar dataKey="pnl" radius={4} maxBarSize={18} isAnimationActive={false}>
          {data.map((d) => (
            <Cell key={d.label} fill={d.pnl >= 0 ? 'var(--ok)' : 'var(--critical)'} />
          ))}
        </Bar>
      </BarChart>
    </Frame>
  );
}

export interface CurveDatum {
  margin: number;
  curve: number | null;
  steps: number | null;
}

/**
 * Đường cong vốn mục tiêu: trục X = lãi của cửa (%), trục Y = tiền muốn có ($).
 * Đường liền = nội suy giữa điểm neo; nét đứt = bảng hạng đang chạy (bậc thang).
 */
export function TargetCurveChart({
  data,
  anchors,
  suspectFrom,
  maxX,
  height = 260,
}: {
  data: CurveDatum[];
  anchors: { margin: number; stake: number }[];
  suspectFrom: number | null;
  maxX: number;
  height?: number;
}) {
  return (
    <Frame height={height}>
      <ComposedChart data={data} margin={{ top: 24, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis
          type="number"
          dataKey="margin"
          domain={[0.01, maxX]}
          tick={tick}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v: number) => `${num(v * 100, 0)}%`}
          ticks={Array.from({ length: Math.round(maxX * 100) }, (_, i) => (i + 1) / 100)}
        />
        <YAxis tick={tick} axisLine={false} tickLine={false} width={52} tickFormatter={(v: number) => `${num(v, 0)} $`} />
        {suspectFrom != null && suspectFrom < maxX ? (
          <ReferenceArea
            x1={suspectFrom}
            x2={maxX}
            fill="var(--critical-soft)"
            fillOpacity={1}
            stroke="none"
            label={{ value: 'Nghi ngờ · không vào', position: 'insideBottomRight', fill: 'var(--critical)', fontSize: 12 }}
          />
        ) : null}
        <Tooltip
          {...tooltipStyle}
          labelFormatter={(v) => `Lãi ${num(Number(v) * 100, 2)}%`}
          formatter={(v, name) => [`${num(Number(v), 0)} $`, name === 'curve' ? 'Đường cong' : 'Bảng hạng']}
        />
        <Line type="stepAfter" dataKey="steps" stroke="var(--fg-muted)" strokeWidth={1.5} strokeDasharray="3 2" dot={false} connectNulls isAnimationActive={false} />
        <Line type="linear" dataKey="curve" stroke="var(--accent)" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
        {anchors.map((a) => (
          <ReferenceDot
            key={a.margin}
            x={a.margin}
            y={a.stake}
            r={5}
            fill="var(--raised)"
            stroke="var(--accent)"
            strokeWidth={2}
            label={{
              value: `${num(a.margin * 100, a.margin * 100 % 1 ? 1 : 0)}% → ${num(a.stake, 0)} $`,
              position: 'top',
              fill: 'var(--fg)',
              fontSize: 12,
              fontFamily: 'var(--font-mono)',
            }}
          />
        ))}
      </ComposedChart>
    </Frame>
  );
}
