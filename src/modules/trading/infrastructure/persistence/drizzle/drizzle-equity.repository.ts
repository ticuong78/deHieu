import { and, eq, gte, inArray, type SQL } from 'drizzle-orm';
import type { TransactionContext } from '../../../../../shared/infrastructure/database/transaction-context.js';
import type {
  CashFlow,
  CashFlowKind,
  EquityRepository,
  EquitySnapshot,
} from '../../../application/equity.js';
import type { TradingVenue } from '../../../domain/trading-account.js';
import {
  drizzleCashFlowsTable as flows,
  drizzleEquitySnapshotsTable as snaps,
} from './drizzle-trading.schema.js';

export class DrizzleEquityRepository implements EquityRepository {
  constructor(private readonly _tx: TransactionContext) {}

  async saveSnapshot(s: EquitySnapshot): Promise<void> {
    const row = {
      accountId: s.accountId,
      day: s.day,
      venue: s.venue,
      label: s.label,
      timeZone: s.timeZone,
      takenAt: new Date(s.takenAt),
      cash: s.cash,
      positions: s.positions,
      openStake: s.openStake,
      total: s.total,
      source: s.source,
    };
    await this._tx.executor
      .insert(snaps)
      .values(row)
      .onConflictDoUpdate({ target: [snaps.accountId, snaps.day], set: row });
  }

  async snapshotAccounts(day: string): Promise<string[]> {
    const rows = await this._tx.executor
      .select({ id: snaps.accountId })
      .from(snaps)
      .where(eq(snaps.day, day));
    return rows.map((r) => r.id);
  }

  async listSnapshots(q: {
    since?: number;
    accountIds?: readonly string[];
  }): Promise<EquitySnapshot[]> {
    const where: SQL[] = [];
    if (q.since !== undefined)
      where.push(gte(snaps.takenAt, new Date(q.since)));
    if (q.accountIds) where.push(inArray(snaps.accountId, [...q.accountIds]));
    const rows = await this._tx.executor
      .select()
      .from(snaps)
      .where(where.length ? and(...where) : undefined)
      .orderBy(snaps.takenAt);
    return rows.map((r) => ({
      accountId: r.accountId,
      venue: r.venue as TradingVenue,
      label: r.label,
      day: r.day,
      timeZone: r.timeZone,
      takenAt: r.takenAt.getTime(),
      cash: r.cash,
      positions: r.positions,
      openStake: r.openStake,
      total: r.total,
      source: r.source === 'manual' ? 'manual' : 'auto',
    }));
  }

  async saveFlow(f: CashFlow): Promise<void> {
    await this._tx.executor.insert(flows).values({
      id: f.id,
      accountId: f.accountId,
      kind: f.kind,
      amount: f.amount,
      at: new Date(f.at),
      note: f.note,
      by: f.by,
      createdAt: new Date(f.createdAt),
    });
  }

  async deleteFlow(id: string): Promise<boolean> {
    const rows = await this._tx.executor
      .delete(flows)
      .where(eq(flows.id, id))
      .returning({ id: flows.id });
    return rows.length > 0;
  }

  async listFlows(q: {
    since?: number;
    accountIds?: readonly string[];
  }): Promise<CashFlow[]> {
    const where: SQL[] = [];
    if (q.since !== undefined) where.push(gte(flows.at, new Date(q.since)));
    if (q.accountIds) where.push(inArray(flows.accountId, [...q.accountIds]));
    const rows = await this._tx.executor
      .select()
      .from(flows)
      .where(where.length ? and(...where) : undefined)
      .orderBy(flows.at);
    return rows.map((r) => ({
      id: r.id,
      accountId: r.accountId,
      kind: r.kind as CashFlowKind,
      amount: r.amount,
      at: r.at.getTime(),
      note: r.note,
      by: r.by,
      createdAt: r.createdAt.getTime(),
    }));
  }
}
