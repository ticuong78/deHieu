'use client';

import type { ReactNode } from 'react';
import { CircleDashed, Info } from 'lucide-react';
import type { TraderProfile } from '@/lib/trading-types';
import { RANGE_LABEL, type RangeKey } from '@/lib/analytics';
import { cn } from '@/lib/utils';
import { Segmented, Select } from '../ui/controls';
import { Pill, toneSoft, toneText, type Tone } from '../ui/status';
import { TD, TH, THead } from '../ui/table';

/**
 * Bộ khối của các trang phân tích (Figma deHieu · trang Screens):
 * thẻ nền raised viền mảnh bo 10px, KPI tile, insight, chú giải biểu đồ.
 */

export function Card({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'flex min-w-0 flex-col gap-4 overflow-hidden rounded-[10px] border border-line bg-raised p-5',
        className,
      )}
    >
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-section font-semibold tracking-[-0.01em] text-fg">{title}</h2>
          {description ? <p className="mt-0.5 text-caption text-muted-fg">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-start gap-4">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Hàng thẻ: thẻ chính co giãn + thẻ phụ 372px (desktop); xếp dọc dưới xl. */
export function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex flex-col gap-4 xl:flex-row xl:items-stretch', className)}>{children}</div>;
}
export const SIDE = 'xl:w-[372px] xl:shrink-0';

export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">{children}</div>;
}

export function KpiTile({
  label,
  value,
  badge,
  meta,
}: {
  label: ReactNode;
  value: ReactNode;
  badge?: { tone: Tone; label: ReactNode } | null;
  meta?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-[10px] border border-line bg-raised p-4">
      <div className="truncate text-caption text-muted-fg">{label}</div>
      <div className="num truncate text-[24px] font-medium leading-8 tracking-[-0.02em] text-fg">{value}</div>
      <div className="flex min-w-0 items-center gap-2">
        {badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
        {meta ? <span className="min-w-0 flex-1 truncate text-caption text-faint">{meta}</span> : null}
      </div>
    </div>
  );
}

/** Badge của Figma = Pill không chấm. Luôn có chữ, không chỉ màu. */
export function Badge({ tone = 'muted', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <Pill tone={tone} dot={false} className={cn('tracking-[0.02em]', className)}>
      {children}
    </Pill>
  );
}

/** Nhận định rút từ số liệu (nền nhạt theo tone, biểu tượng info). */
export function Insight({ tone = 'info', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <div className={cn('flex items-center gap-2 rounded-[6px] px-2.5 py-2', toneSoft(tone))}>
      <Info className={cn('size-4 shrink-0 stroke-2', toneText(tone))} aria-hidden />
      <p className="min-w-0 flex-1 text-caption text-fg">{children}</p>
    </div>
  );
}

/** Phần thiết kế cần dữ liệu backend chưa có — nói rõ thiếu gì thay vì bịa số. */
export function Missing({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-[6px] border border-dashed border-line-strong px-2.5 py-2 text-caption text-muted-fg',
        className,
      )}
    >
      <CircleDashed className="mt-px size-4 shrink-0 stroke-2 text-faint" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-medium text-fg">Chưa có dữ liệu backend: </span>
        {children}
      </p>
    </div>
  );
}

export function LegendLine({ label, color = 'var(--accent)', dashed }: { label: ReactNode; color?: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-caption text-muted-fg">
      {dashed ? (
        <span className="flex gap-0.5" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span key={i} className="h-0.5 w-[3px] rounded-[1px]" style={{ background: color }} />
          ))}
        </span>
      ) : (
        <span className="h-0.5 w-3 rounded-[1px]" style={{ background: color }} aria-hidden />
      )}
      {label}
    </span>
  );
}

export function LegendDot({ label, color, hollow }: { label: ReactNode; color: string; hollow?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-caption text-muted-fg">
      <span
        className="size-2 rounded-full"
        style={hollow ? { boxShadow: `inset 0 0 0 1.5px ${color}` } : { background: color }}
        aria-hidden
      />
      {label}
    </span>
  );
}

/** Bộ chọn khoảng thời gian (Segment của Figma: khung nền base, viền mảnh, bo 7px). */
export function RangePicker({
  value,
  onChange,
  options,
}: {
  value: RangeKey;
  onChange: (v: RangeKey) => void;
  options: RangeKey[];
}) {
  return (
    <Segmented
      value={value}
      onChange={onChange}
      options={options.map((o) => ({ value: o, label: RANGE_LABEL[o] }))}
      className="rounded-[7px] bg-bg p-[3px] shadow-[inset_0_0_0_1px_var(--line)] [&>button]:h-[26px] [&>button]:px-2.5 [&>button[aria-checked=true]]:shadow-[inset_0_0_0_1px_var(--line)]"
    />
  );
}

export function ProfileSelect({
  profiles,
  value,
  onChange,
  allowAll = true,
}: {
  profiles: TraderProfile[];
  value: string;
  onChange: (v: string) => void;
  allowAll?: boolean;
}) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className="w-44" aria-label="Profile">
      {allowAll ? <option value="">Tất cả profile</option> : null}
      {profiles.map((p) => (
        <option key={p.id} value={p.id}>
          Profile: {p.name}
        </option>
      ))}
    </Select>
  );
}

/** Thanh ngang: nhãn · thanh · số (phễu, lý do bỏ qua, nguồn lãi). */
export function Bar({ ratio, color = 'var(--accent)', height = 6, track = true }: { ratio: number; color?: string; height?: number; track?: boolean }) {
  return (
    <div className={cn('w-full overflow-hidden rounded-[3px]', track && 'bg-hover')} style={{ height }}>
      <div
        className="h-full rounded-[3px] transition-[width] duration-300"
        style={{ width: `${Math.max(0, Math.min(1, ratio)) * 100}%`, background: color }}
      />
    </div>
  );
}

/** Bảng trong thẻ: header chữ hoa nhỏ mờ, ô đệm 8px (Figma Table). */
export function CardTHead({ children }: { children: ReactNode }) {
  return <THead className="[&_th]:static [&_th]:bg-transparent">{children}</THead>;
}
export function CTH({ children, numeric, className }: { children?: ReactNode; numeric?: boolean; className?: string }) {
  return (
    <TH
      numeric={numeric}
      className={cn('h-auto px-2 py-2 align-middle text-micro font-medium uppercase tracking-[0.02em] text-faint first:pl-2 last:pr-2', className)}
    >
      {children}
    </TH>
  );
}
export function CTD({
  children,
  numeric,
  className,
  title,
}: {
  children?: ReactNode;
  numeric?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <TD
      numeric={numeric}
      title={title}
      className={cn('h-auto px-2 py-2.5 first:pl-2 last:pr-2', numeric && 'text-caption', className)}
    >
      {children}
    </TD>
  );
}
/** Ô hai dòng: tên + dòng phụ mờ. */
export function Two({ top, sub, mono }: { top: ReactNode; sub?: ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate font-medium text-fg">{top}</span>
      {sub ? <span className={cn('truncate text-caption text-faint', mono && 'num')}>{sub}</span> : null}
    </div>
  );
}

/** Khung trạng thái trong thẻ khi chưa có dữ liệu. */
export function CardEmpty({ children }: { children: ReactNode }) {
  return <div className="flex min-h-24 items-center justify-center py-6 text-center text-body text-muted-fg">{children}</div>;
}
