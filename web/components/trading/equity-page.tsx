'use client';

import { useMemo, useState } from 'react';
import { Camera, Trash2, Wallet } from 'lucide-react';
import { fmtStamp } from '@/lib/format';
import type {
  CashFlow,
  CashFlowKind,
  EquityPeriod,
  EquityReport,
  EquityRow,
  EquityStatus,
  TraderProfile,
  TradingAccountView,
} from '@/lib/trading-types';
import { cn } from '@/lib/utils';
import { useApi } from '@/hooks/use-api';
import { useGuard, useMutate } from '../shell/shell-context';
import { Button } from '../ui/button';
import { Field, Input, Segmented, Select } from '../ui/controls';
import { PageHeader, Section } from '../ui/layout';
import { Empty, ErrorState, SkeletonRows } from '../ui/states';
import { Stat, StatStrip } from '../ui/stats';
import { Pill } from '../ui/status';
import { Table, TD, TH, THead, TR } from '../ui/table';

const usd = (n: number) => `${n < 0 ? '-' : ''}${Math.abs(n).toFixed(2)}$`;
const signed = (n: number) => `${n > 0 ? '+' : ''}${usd(n)}`;
const pct = (n: number | null) =>
  n === null ? '—' : `${n > 0 ? '+' : ''}${(n * 100).toFixed(2)}%`;
const toneOf = (n: number) => (n > 0 ? 'text-ok' : n < 0 ? 'text-critical' : 'text-muted-fg');

const PERIODS: { value: EquityPeriod; label: string }[] = [
  { value: 'day', label: 'Ngày' },
  { value: 'week', label: 'Tuần' },
  { value: 'month', label: 'Tháng' },
  { value: 'quarter', label: 'Quý' },
  { value: 'year', label: 'Năm' },
];

const KIND_LABEL: Record<CashFlowKind, string> = {
  deposit: 'Nạp tay',
  withdrawal: 'Rút tay',
  adjustment: 'Điều chỉnh',
};

/** datetime-local (giờ máy) ↔ Unix ms. */
const toLocalInput = (at: number) => {
  const d = new Date(at - new Date(at).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};

export function EquityPage() {
  const [period, setPeriod] = useState<EquityPeriod>('day');
  const [profileId, setProfileId] = useState('');
  const manage = useGuard('trading:manage');
  const mutate = useMutate();
  const [snapping, setSnapping] = useState(false);

  const qs = `period=${period}${profileId ? `&profileId=${encodeURIComponent(profileId)}` : ''}`;
  const report = useApi<EquityReport>(`trading/equity?${qs}`, 60_000);
  const status = useApi<EquityStatus>('trading/equity/status', 60_000);
  const accounts = useApi<TradingAccountView[]>('trading/accounts');
  const profiles = useApi<TraderProfile[]>('trading/profiles');
  const labelOf = useMemo(() => {
    const m = new Map((accounts.data ?? []).map((a) => [a.id, a.label]));
    return (id: string) => m.get(id) ?? id;
  }, [accounts.data]);

  const latest = report.data?.points.at(-1) ?? null;
  const current = report.data?.rows[0] ?? null;
  const errors = Object.entries(status.data?.errors ?? {});

  const snapshot = async () => {
    setSnapping(true);
    const r = await mutate<{ saved: number }>(
      'trading/equity/snapshot',
      { method: 'POST' },
      'Đã chụp lại checkpoint hôm nay',
    );
    setSnapping(false);
    if (r) await Promise.all([report.reload(), status.reload()]);
  };

  return (
    <>
      <PageHeader
        title="Vốn theo ngày"
        description={`Checkpoint lúc 0h00 mỗi ngày (${status.data?.timeZone ?? 'Asia/Ho_Chi_Minh'}): Polymarket Portfolio (Cash + vị thế) + Cash csgoempire + tiền cược csgoempire chưa có kết quả. Lãi thật = vốn thay đổi trừ nạp/rút tay ghi ở nhật ký — đây là tiền thật trên hai sàn, không phải lãi dự kiến lúc vào lệnh.`}
        actions={
          <Button onClick={() => void snapshot()} loading={snapping} disabledReason={manage}>
            <Camera /> Chụp lại hôm nay
          </Button>
        }
      />

      {errors.length ? (
        <div className="mb-6 rounded-[8px] bg-warn-soft px-4 py-3 text-body text-fg">
          Checkpoint {status.data?.today} chưa đọc được:{' '}
          {errors.map(([id, e]) => `${labelOf(id)} (${e.error})`).join('; ')}. Job tự thử lại mỗi 5 phút.
        </div>
      ) : null}

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Segmented value={period} onChange={setPeriod} options={PERIODS} />
        <Select value={profileId} onChange={(e) => setProfileId(e.target.value)} className="w-56">
          <option value="">Mọi tài khoản</option>
          {(profiles.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              Profile {p.name}
            </option>
          ))}
        </Select>
      </div>

      {report.error ? (
        <ErrorState message={report.error} onRetry={() => void report.reload()} />
      ) : report.loading && !report.data ? (
        <SkeletonRows rows={6} />
      ) : !latest ? (
        <Empty icon={Wallet}>
          Chưa có checkpoint nào. Job chụp số dư thật mỗi ngày ngay sau 0h00; bấm “Chụp lại hôm nay” để có checkpoint đầu tiên.
        </Empty>
      ) : (
        <>
          <StatStrip className="mb-10">
            <Stat
              size="lg"
              label={`Vốn checkpoint ${latest.day}`}
              value={usd(latest.total)}
              spark={report.data!.points.slice(-30).map((p) => p.total)}
            />
            <Stat
              label="Polymarket (Cash + vị thế)"
              value={usd(latest.byVenue.polymarket.total)}
              sub={`${usd(latest.byVenue.polymarket.cash)} + ${usd(latest.byVenue.polymarket.positions)}`}
            />
            <Stat
              label="csgoempire (Cash + đang cược)"
              value={usd(latest.byVenue.csgoempire.total)}
              sub={`${usd(latest.byVenue.csgoempire.cash)} + ${usd(latest.byVenue.csgoempire.openStake)}`}
            />
            {current && current.end !== current.start ? (
              <Stat
                label={`Lãi thật ${current.key}${current.open ? ' (chưa hết kỳ)' : ''}`}
                value={signed(current.pnl)}
                sub={pct(current.pnlPct)}
                tone={current.pnl >= 0 ? 'ok' : 'critical'}
              />
            ) : null}
          </StatStrip>

          <Section
            title="Theo kỳ"
            description="Vốn đầu kỳ = checkpoint 0h00 ngày đầu kỳ; vốn cuối kỳ = checkpoint 0h00 của kỳ sau. Nạp/rút tay trong kỳ được tách khỏi lãi thật và ghi chú ngay trên dòng."
          >
            <EquityTable rows={report.data!.rows} labelOf={labelOf} />
          </Section>
        </>
      )}

      <CashFlowJournal
        accounts={accounts.data ?? []}
        profileId={profileId}
        labelOf={labelOf}
        manage={manage}
        onChange={() => void report.reload()}
      />
    </>
  );
}

function EquityTable({ rows, labelOf }: { rows: EquityRow[]; labelOf: (id: string) => string }) {
  return (
    <Table>
      <THead>
        <TR>
          <TH>Kỳ</TH>
          <TH numeric>Vốn đầu kỳ</TH>
          <TH numeric>Vốn cuối kỳ</TH>
          <TH numeric>Thay đổi</TH>
          <TH numeric>Nạp / rút tay</TH>
          <TH numeric>Lãi thật</TH>
          <TH numeric>%</TH>
          <TH>Nhật ký</TH>
        </TR>
      </THead>
      <tbody>
        {rows.map((r) => {
          const flowsNet = r.deposits + r.withdrawals + r.adjustments;
          const measured = r.end !== r.start;
          return (
            <TR key={r.key}>
              <TD className="whitespace-nowrap">
                {r.key}
                {r.open ? <span className="ml-2 text-caption text-faint">đang chạy</span> : null}
              </TD>
              <TD numeric>{usd(r.start.total)}</TD>
              <TD numeric>{measured ? usd(r.end.total) : '—'}</TD>
              <TD numeric className={toneOf(r.change)}>
                {measured ? signed(r.change) : '—'}
              </TD>
              <TD numeric className={cn(flowsNet ? 'text-fg' : 'text-faint')}>
                {r.flows.length ? signed(flowsNet) : '—'}
              </TD>
              <TD numeric className={cn('font-medium', toneOf(r.pnl))}>
                {measured ? signed(r.pnl) : '—'}
              </TD>
              <TD numeric className={toneOf(r.pnl)}>
                {pct(r.pnlPct)}
              </TD>
              <TD className="min-w-[220px]">
                <div className="flex flex-col gap-1">
                  {r.flows.map((f) => (
                    <span key={f.id} className="text-caption text-muted-fg">
                      <span className={f.amount >= 0 ? 'text-ok' : 'text-critical'}>
                        {f.amount >= 0 ? 'Bump' : 'Plunge'} {signed(f.amount)}
                      </span>{' '}
                      do {KIND_LABEL[f.kind].toLowerCase()} · {labelOf(f.accountId)}
                      {f.note ? ` — ${f.note}` : ''}
                    </span>
                  ))}
                  <div className="flex flex-wrap gap-1">
                    {r.unexplained ? (
                      <Pill tone="warn">
                        Biến động lớn chưa có ghi chú — nạp/rút tay chưa ghi?
                      </Pill>
                    ) : null}
                    {r.incomparable ? <Pill tone="muted">Checkpoint thiếu / thêm tài khoản</Pill> : null}
                  </div>
                </div>
              </TD>
            </TR>
          );
        })}
      </tbody>
    </Table>
  );
}

function CashFlowJournal({
  accounts,
  profileId,
  labelOf,
  manage,
  onChange,
}: {
  accounts: TradingAccountView[];
  profileId: string;
  labelOf: (id: string) => string;
  manage: string | null;
  onChange: () => void;
}) {
  const mutate = useMutate();
  const flows = useApi<CashFlow[]>(
    `trading/equity/flows${profileId ? `?profileId=${encodeURIComponent(profileId)}` : ''}`,
  );
  const [accountId, setAccountId] = useState('');
  const [kind, setKind] = useState<CashFlowKind>('deposit');
  const [amount, setAmount] = useState('');
  const [at, setAt] = useState(() => toLocalInput(Date.now()));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const account = accountId || accounts[0]?.id || '';
  const value = Number(amount);
  const valid = !!account && Number.isFinite(value) && value !== 0 && !!at;

  const add = async () => {
    setSaving(true);
    const r = await mutate<CashFlow>(
      'trading/equity/flows',
      {
        method: 'POST',
        body: { accountId: account, kind, amount: value, at: new Date(at).getTime(), note },
      },
      'Đã ghi vào nhật ký',
    );
    setSaving(false);
    if (r) {
      setAmount('');
      setNote('');
      await flows.reload();
      onChange();
    }
  };

  const remove = async (id: string) => {
    if (await mutate(`trading/equity/flows/${id}`, { method: 'DELETE' }, 'Đã xóa')) {
      await flows.reload();
      onChange();
    }
  };

  return (
    <Section
      title="Nhật ký nạp / rút tay"
      description="Ghi mỗi lần bạn tự nạp hoặc rút tiền trên hai sàn. Vốn vẫn hiện đúng mức tăng vọt / tụt mạnh, còn lãi thật trừ các khoản này và dòng của kỳ đó ghi chú lý do. Chuyển cân bằng tự động giữa hai sàn của app không cần ghi."
    >
      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-6">
        <Field label="Tài khoản" htmlFor="cf-acc" className="md:col-span-1">
          <Select id="cf-acc" value={account} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} ({a.venue})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Loại" htmlFor="cf-kind">
          <Select id="cf-kind" value={kind} onChange={(e) => setKind(e.target.value as CashFlowKind)}>
            {(Object.keys(KIND_LABEL) as CashFlowKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={kind === 'adjustment' ? 'Số tiền (± USD)' : 'Số tiền (USD)'} htmlFor="cf-amount">
          <Input id="cf-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Thời điểm tiền vào / ra" htmlFor="cf-at">
          <Input id="cf-at" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
        </Field>
        <Field label="Ghi chú" htmlFor="cf-note" className="md:col-span-2">
          <div className="flex gap-2">
            <Input id="cf-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="vd rút về ví cá nhân" />
            <Button variant="primary" onClick={() => void add()} loading={saving} disabled={!valid} disabledReason={manage}>
              Ghi
            </Button>
          </div>
        </Field>
      </div>

      {flows.error ? (
        <ErrorState message={flows.error} onRetry={() => void flows.reload()} />
      ) : flows.loading && !flows.data ? (
        <SkeletonRows rows={3} />
      ) : !flows.data?.length ? (
        <Empty icon={Wallet}>Chưa có lần nạp / rút tay nào.</Empty>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Thời điểm</TH>
              <TH>Tài khoản</TH>
              <TH>Loại</TH>
              <TH numeric>Số tiền</TH>
              <TH>Ghi chú</TH>
              <TH />
            </TR>
          </THead>
          <tbody>
            {flows.data.map((f) => (
              <TR key={f.id}>
                <TD className="whitespace-nowrap">{fmtStamp(f.at)}</TD>
                <TD>{labelOf(f.accountId)}</TD>
                <TD>{KIND_LABEL[f.kind]}</TD>
                <TD numeric className={toneOf(f.amount)}>
                  {signed(f.amount)}
                </TD>
                <TD className="text-muted-fg">
                  {f.note || '—'}
                  {f.by ? <span className="ml-2 text-caption text-faint">bởi {f.by}</span> : null}
                </TD>
                <TD className="text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Xóa"
                    onClick={() => void remove(f.id)}
                    disabledReason={manage}
                  >
                    <Trash2 />
                  </Button>
                </TD>
              </TR>
            ))}
          </tbody>
        </Table>
      )}
    </Section>
  );
}
