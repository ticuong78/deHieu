'use client';

import type { ComponentType, SVGProps } from 'react';
import { Castle, Crosshair, Swords, Target, Trophy } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fmtStamp, fmtStarts } from '@/lib/format';
import { ESPORTS, SPORT_LABEL, TRADITIONAL_SPORTS } from '@/lib/markets';
import type { Phase } from '@/lib/types';
import { useNow } from '@/hooks/use-now';
import { Hint } from './ui/tooltip';
import { Pill } from './ui/status';
import { AmericanFootball, Baseball, Basketball, BoxingGlove, Cricket, IceHockey, SoccerBall, TableTennis, TennisBall } from './sport-icons';

const SPORT_ICON: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  cs2: Crosshair,
  lol: Swords,
  dota2: Castle,
  valorant: Target,
  soccer: SoccerBall,
  basketball: Basketball,
  tennis: TennisBall,
  'ice-hockey': IceHockey,
  'american-football': AmericanFootball,
  baseball: Baseball,
  mma: BoxingGlove,
  'table-tennis': TableTennis,
  cricket: Cricket,
};

export function SportIcon({ sport, className }: { sport: string; className?: string }) {
  const Icon = SPORT_ICON[sport] ?? Trophy;
  return (
    <Hint content={SPORT_LABEL[sport] ?? sport}>
      <Icon className={cn('size-4 shrink-0 stroke-[1.5] text-muted-fg', className)} aria-label={SPORT_LABEL[sport] ?? sport} />
    </Hint>
  );
}

/**
 * Các <option> cho bộ lọc môn: nhóm Esports / Thể thao, kèm số trận nếu có `counts`.
 * Môn lạ backend trả về (chưa có nhãn) vẫn được liệt kê trong nhóm "Khác".
 */
export function SportOptions({ counts }: { counts?: Record<string, number> }) {
  const known = new Set<string>([...ESPORTS, ...TRADITIONAL_SPORTS]);
  const other = Object.keys(counts ?? {}).filter((s) => !known.has(s)).sort();
  const option = (s: string) => (
    <option key={s} value={s}>
      {SPORT_LABEL[s] ?? s}
      {counts ? ` (${counts[s] ?? 0})` : ''}
    </option>
  );
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : undefined;
  return (
    <>
      <option value="">Mọi môn{total !== undefined ? ` (${total})` : ''}</option>
      <optgroup label="Esports">{ESPORTS.map(option)}</optgroup>
      <optgroup label="Thể thao">{TRADITIONAL_SPORTS.map(option)}</optgroup>
      {other.length ? <optgroup label="Khác">{other.map(option)}</optgroup> : null}
    </>
  );
}

/** "alliance vs sinners" — cắt ngắn tên dài, đủ tên khi hover/chạm. */
export function Teams({ teams, className, strong = true }: { teams: [string, string]; className?: string; strong?: boolean }) {
  const full = `${teams[0]} vs ${teams[1]}`;
  return (
    <Hint content={full.length > 34 ? full : null}>
      <span className={cn('flex min-w-0 items-baseline gap-1.5', className)}>
        <span className={cn('min-w-0 max-w-[48%] truncate', strong && 'font-medium text-fg')}>{teams[0]}</span>
        <span className="shrink-0 text-caption text-faint">vs</span>
        <span className={cn('min-w-0 truncate', strong && 'font-medium text-fg')}>{teams[1]}</span>
      </span>
    </Hint>
  );
}

export function PhasePill({ phase }: { phase: Phase }) {
  return phase === 'live' ? (
    <Pill tone="ok">Live</Pill>
  ) : (
    <span className="whitespace-nowrap text-caption text-muted-fg">Trước trận</span>
  );
}

/** Giờ bắt đầu tương đối; tuyệt đối khi hover. */
export function StartsAt({ at, className }: { at: number; className?: string }) {
  const now = useNow(15_000);
  return (
    <Hint content={fmtStamp(at)}>
      <span className={cn('cursor-default whitespace-nowrap text-caption text-muted-fg', className)}>{fmtStarts(at, now)}</span>
    </Hint>
  );
}
