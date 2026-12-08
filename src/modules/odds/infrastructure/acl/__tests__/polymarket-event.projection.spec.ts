import type { TaskDataMessage } from '../../../../tasks/application/task-protocol.js';
import { TeamNameResolver } from '../../../application/team-name.resolver.js';
import type { TeamAliasRepository } from '../../../domain/team-alias.repository.js';
import { PolymarketOddsTranslator } from '../polymarket/polymarket-odds.translator.js';
import { slimPolymarketEvent } from '../polymarket/polymarket-event.projection.js';

const repo: TeamAliasRepository = {
  findAll: () => Promise.resolve({ status: 'SUCEED', data: [] }),
  findById: () => Promise.resolve({ status: 'NOT_FOUND' }),
  save: (a) => Promise.resolve({ status: 'SUCEED', data: a }),
  delete: () => Promise.resolve({ status: 'SUCEED', data: true }),
};

const junk = { description: 'x'.repeat(2_000), image: 'https://i', volume: 1 };

const market = (
  conditionId: string,
  type: string,
  yes: string,
  no: string,
  extra: Record<string, unknown> = {},
) => ({
  ...junk,
  conditionId,
  slug: `m-${conditionId}`,
  groupItemTitle: extra.groupItemTitle ?? null,
  question: 'long question text',
  state: { closed: false, acceptingOrders: true, active: true, ...junk },
  outcomes: {
    yes: { label: yes, tokenId: `${conditionId}-y`, price: '0.5' },
    no: { label: no, tokenId: `${conditionId}-n`, price: '0.5' },
  },
  prices: { bestBid: '0.40', bestAsk: '0.55', lastTradePrice: '0.5' },
  sports: {
    sportsMarketType: type,
    line: extra.line ?? null,
    gameStartTime: '2026-12-20T18:00:00Z',
    ...junk,
  },
  ...extra,
});

const soccer = {
  ...junk,
  id: 'ev-soccer',
  slug: 'epl-ars-che',
  title: 'Arsenal vs Chelsea',
  schedule: { startTime: '2026-12-20T18:00:00Z', endDate: 'x' },
  state: { live: false, ended: false, archived: false },
  sports: {
    sport: { sport: 'epl', tags: '1,100350', image: 'x' },
    teams: [
      { name: 'Arsenal', logo: 'x', record: '1-0' },
      { name: 'Chelsea', logo: 'y' },
    ],
    seriesSlug: 'premier-league',
  },
  series: [{ id: 10, slug: 'epl', title: 'Premier League', image: 'x' }],
  tags: [{ id: 1, label: 'Sports' }],
  markets: [
    market('s-ml', 'moneyline', 'Arsenal', 'Chelsea'),
    market('s-ou', 'totals', 'Over', 'Under', { line: 2.5 }),
    market('s-btts', 'both_teams_to_score', 'Yes', 'No'),
    market('s-exact', 'soccer_exact_score', 'Yes', 'No'),
    market('s-shots', 'soccer_player_shots', 'Yes', 'No'),
    {
      ...market('s-ou-closed', 'totals', 'Over', 'Under', { line: 3.5 }),
      state: { closed: true, acceptingOrders: false },
    },
  ],
};

const cs2 = {
  ...junk,
  id: 'ev-cs2',
  slug: 'cs2-sin-all',
  schedule: { startTime: '2026-12-20T15:00:00Z' },
  state: null,
  sports: { sport: { sport: 'cs2', tags: null }, seriesSlug: 'iem' },
  markets: [
    market('c-ml', 'moneyline', 'Sinners', 'Alliance'),
    market('c-map1', 'child_moneyline', 'Sinners', 'Alliance', {
      groupItemTitle: 'Map 1 Winner',
    }),
    market('c-hcp', 'map_handicap', 'Sinners', 'Alliance', { line: -1.5 }),
    market('c-tot', 'totals', 'Over', 'Under', { line: 2.5 }),
    market('c-kills', 'cs2_kills', 'Over', 'Under', { line: 20.5 }),
  ],
};

const msg = (payload: unknown, seq: number): TaskDataMessage => ({
  taskId: 'poly',
  tenant: 'polymarket',
  kind: 'polymarket.descriptor',
  channel: 'events',
  seq,
  sentAt: Date.parse('2026-12-08T00:00:00Z'),
  receivedAt: 1,
  payload,
});

async function translate(events: unknown[]) {
  const syncs: [string, string[]][] = [];
  const t = new PolymarketOddsTranslator(
    new TeamNameResolver(repo),
    (op, tokens) => {
      syncs.push([op, [...tokens]]);
      return Promise.resolve();
    },
  );
  const changes = await t.translate(msg(events, 1));
  return { changes, syncs };
}

describe('slimPolymarketEvent', () => {
  it('translator cho ra đúng kết quả như với event gốc', async () => {
    const full = await translate([soccer, cs2]);
    const slim = await translate(
      JSON.parse(
        JSON.stringify([soccer, cs2].map(slimPolymarketEvent)),
      ) as unknown[],
    );
    expect(full.changes.length).toBeGreaterThan(5);
    expect(slim).toEqual(full);
  });

  it('giữ market đã đóng và moneyline, bỏ loại market không hỗ trợ, bỏ trường thừa', () => {
    const s = slimPolymarketEvent(soccer) as {
      markets: { conditionId: string }[];
    };
    expect(s.markets.map((m) => m.conditionId)).toEqual([
      's-ml',
      's-ou',
      's-btts',
      's-ou-closed',
    ]);
    const c = slimPolymarketEvent(cs2) as {
      markets: { conditionId: string }[];
    };
    expect(c.markets.map((m) => m.conditionId)).toEqual([
      'c-ml',
      'c-map1',
      'c-hcp',
      'c-tot',
    ]);
    const size = (v: unknown) => JSON.stringify(v).length;
    expect(size(s)).toBeLessThan(size(soccer) / 5);
    expect(JSON.stringify(s)).not.toContain('xxxx');
  });

  it('không xác định được môn → giữ mọi market (translator tự bỏ qua)', () => {
    const unknown = {
      ...cs2,
      sports: { sport: { sport: 'curling', tags: '' } },
    };
    const s = slimPolymarketEvent(unknown) as { markets: unknown[] };
    expect(s.markets).toHaveLength(cs2.markets.length);
  });
});
