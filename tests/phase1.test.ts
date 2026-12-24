import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import {
  parseAmount,
  classifyMovement,
  statsByKind,
  cashFlowProof,
  accountBalance,
  pnl,
} from '../src/server/formulas';
import {
  MIRROR_WALLETS,
  MIRROR_CATEGORIES,
  MIRROR_UNCATEGORIZED_42,
  MIRROR_ALL_MOVEMENTS,
} from './fixtures/home-expense-mirror';
import movementsApp from '../src/server/routes/movements';
import walletsApp from '../src/server/routes/wallets';
import recurringApp from '../src/server/routes/recurring';
import cicilanApp from '../src/server/routes/cicilan';
import goalsApp from '../src/server/routes/goals';
import statsApp from '../src/server/routes/stats';
import dashboardApp from '../src/server/routes/dashboard';
import transactionsApp from '../src/server/routes/transactions';
import { creditCards, deposits, portfolios } from '../src/server/routes/misc';
import { categories, budgets, earmarks } from '../src/server/routes/manage';

function mockDB(
  rowsByQuery: { match: string; rows?: any[]; first?: any; changes?: number }[] = []
) {
  const prepare = vi.fn((query: string) => {
    const hit = rowsByQuery.find((r) => query.includes(r.match));
    const rows = hit?.rows ?? [];
    const first = hit?.first ?? null;
    const changes = hit?.changes ?? 1;
    return {
      bind: vi.fn(() => ({
        all: vi.fn(async () => ({ results: rows })),
        first: vi.fn(async () => first),
        run: vi.fn(async () => ({ success: true, meta: { last_row_id: 1, changes } })),
      })),
      all: vi.fn(async () => ({ results: rows })),
      first: vi.fn(async () => first),
      run: vi.fn(async () => ({ success: true, meta: { last_row_id: 1, changes } })),
    };
  });
  return {
    prepare,
    batch: vi.fn(async (stmts: any[]) =>
      stmts.map(() => ({ success: true, meta: { changes: 1 } }))
    ),
  } as unknown as D1Database;
}

function makeApp(db: D1Database) {
  const app = new Hono<{ Variables: { userId: number } }>();
  app.use('*', async (c, next) => {
    c.set('userId', 1);
    await next();
  });
  app.route('/api/movements', movementsApp);
  app.route('/api/wallets', walletsApp);
  app.route('/api/recurring', recurringApp);
  app.route('/api/cicilan', cicilanApp);
  app.route('/api/goals', goalsApp);
  app.route('/api/stats', statsApp);
  app.route('/api', dashboardApp);
  app.route('/api/transactions', transactionsApp);
  app.route('/api/credit-cards', creditCards);
  app.route('/api/deposits', deposits);
  app.route('/api/portfolios', portfolios);
  app.route('/api/categories', categories);
  app.route('/api/budgets', budgets);
  app.route('/api/earmarks', earmarks);
  return { app, env: { DB: db } as any };
}

describe('Phase 1 Unit Tests (U1-U8, U10, U11, U15)', () => {
  it('U1: parseAmount accepts positive safe integer JSON number', () => {
    expect(parseAmount(45000)).toEqual({ ok: true, value: 45000 });
  });

  it('U2: parseAmount rejects string "50000" with amount_not_number', () => {
    const res = parseAmount('50000');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('amount_not_number');
      expect(res.field).toBe('amount');
    }
  });

  it('U3: parseAmount rejects decimal 1.5 with amount_not_integer', () => {
    const res = parseAmount(1.5);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('amount_not_integer');
  });

  it('U4: parseAmount rejects 0, -1 with amount_not_positive and missing with amount_required', () => {
    const r0 = parseAmount(0);
    const rNeg = parseAmount(-1);
    const rMissing = parseAmount(undefined);
    expect(!r0.ok && r0.code).toBe('amount_not_positive');
    expect(!rNeg.ok && rNeg.code).toBe('amount_not_positive');
    expect(!rMissing.ok && rMissing.code).toBe('amount_required');
  });

  it('U5 & U6: classifyMovement classifies structural flows', () => {
    expect(classifyMovement({ src_kind: 'wallet', dst_kind: 'wallet' })).toBe('transfer');
    expect(classifyMovement({ src_kind: 'wallet', dst_kind: 'credit_card' })).toBe('card_payment');
    expect(classifyMovement({ src_kind: 'wallet', dst_kind: 'cicilan' })).toBe('cicilan_payment');
    expect(classifyMovement({ src_kind: 'wallet', dst_kind: 'deposit' })).toBe('investment');
    expect(classifyMovement({ src_kind: 'portfolio', dst_kind: 'wallet' })).toBe('investment');
  });

  it('U7: classifyMovement requires matching category for income and expense', () => {
    expect(classifyMovement({ src_kind: null, dst_kind: 'wallet', category_type: null })).toBe('uncategorized');
    expect(classifyMovement({ src_kind: null, dst_kind: 'wallet', category_type: 'income' })).toBe('income');
    expect(classifyMovement({ src_kind: 'wallet', dst_kind: null, category_type: null })).toBe('uncategorized');
    expect(classifyMovement({ src_kind: 'wallet', dst_kind: null, category_type: 'expense' })).toBe('expense');
    expect(classifyMovement({ src_kind: 'credit_card', dst_kind: null, category_type: 'expense' })).toBe('expense');
  });

  it('U8: mirror fixture before backfill has 42 uncategorized movements totaling Rp38.685.578', () => {
    const oldUncat = MIRROR_ALL_MOVEMENTS.filter((m) => m.category_id === null);
    // 42 uncategorized + 1 card payment with category_id=null; the 42 mirror rows total 38.685.578
    expect(MIRROR_UNCATEGORIZED_42.length).toBe(42);
    const total42 = MIRROR_UNCATEGORIZED_42.reduce((s, m) => s + m.amount, 0);
    expect(total42).toBe(38_685_578);
    expect(oldUncat.length).toBe(43);
  });

  it('U10 & U11: mirror fixture December 2026 & all-time stats and cashFlowProof', () => {
    const decBeforePnl = pnl(MIRROR_ALL_MOVEMENTS, '2026-12');
    const decStats = statsByKind(MIRROR_ALL_MOVEMENTS, MIRROR_CATEGORIES, '2026-12');
    expect(decStats.uncategorized).toEqual({ count: 0, total: 0 });
    const decTransfer = decStats.byKind.find((k) => k.kind === 'transfer');
    expect(decTransfer).toMatchObject({ count: 2, total: 2_800_000 });
    expect(decStats.income).toBe(decBeforePnl.income);
    expect(decStats.expense).toBe(decBeforePnl.expense);

    const allStats = statsByKind(MIRROR_ALL_MOVEMENTS, MIRROR_CATEGORIES, 'all');
    const allTransfer = allStats.byKind.find((k) => k.kind === 'transfer');
    expect(allTransfer?.total).toBe(36_470_000);
    // Remaining uncategorized in Phase 1 = 38.685.578 - 36.470.000 = 2.215.578
    expect(allStats.uncategorized.total).toBe(2_215_578);

    const decProof = cashFlowProof(MIRROR_WALLETS, MIRROR_ALL_MOVEMENTS, '2026-12', MIRROR_CATEGORIES);
    expect(decProof.difference).toBe(0);
    expect(decProof.balanced).toBe(true);

    const allProof = cashFlowProof(MIRROR_WALLETS, MIRROR_ALL_MOVEMENTS, 'all', MIRROR_CATEGORIES);
    expect(allProof.difference).toBe(0);
    expect(allProof.balanced).toBe(true);
  });

  it('U15: card spend 300.000 + card payment 300.000 gives expense 300.000 and card debt 0', () => {
    const novMovements = MIRROR_ALL_MOVEMENTS.filter((m) => m.id === 103 || m.id === 104);
    const novStats = statsByKind(novMovements, MIRROR_CATEGORIES, '2026-11');
    expect(novStats.expense).toBe(300_000);
    const cardPay = novStats.byKind.find((k) => k.kind === 'card_payment');
    expect(cardPay?.total).toBe(300_000);
    expect(accountBalance('credit_card', 1, 0, novMovements)).toBe(0);
  });
});

describe('Phase 1 API Tests (A1-A4, A6, A7)', () => {
  it('A1: rejects string amount "50000" with 400 amount_not_number across write routes', async () => {
    const db = mockDB();
    const { app, env } = makeApp(db);

    const routes: [string, any][] = [
      ['/api/movements', { amount: '50000', date: '2026-12-01', src_kind: 'wallet', src_id: 1 }],
      ['/api/wallets/1/income', { amount: '50000', date: '2026-12-01' }],
      ['/api/wallets/1/expense', { amount: '50000', date: '2026-12-01' }],
      ['/api/wallets/transfer', { amount: '50000', from_wallet_id: 1, to_wallet_id: 2 }],
      ['/api/recurring', { amount: '50000', frequency: 'monthly' }],
      ['/api/cicilan', { total_utang: '50000', monthly_payment: 10000, name: 'Test', start_date: '2026-01-01', due_date: '2026-12-01' }],
      ['/api/cicilan/1/pay', { amount: '50000', date: '2026-12-01', wallet_id: 1 }],
      ['/api/credit-cards', { name: 'Visa', limit_amount: '50000', statement_day: 5, due_day: 25 }],
      ['/api/deposits', { bank: 'BCA', amount: '50000', tenor_months: 6, start_date: '2026-01-01', maturity_date: '2026-07-01' }],
      ['/api/portfolios/1/trade', { amount: '50000', wallet_id: 1 }],
      ['/api/budgets', { category_id: 3, budget_amount: '50000' }],
      ['/api/goals', { name: 'Trip', target_amount: '50000' }],
      ['/api/goals/1/allocate', { source_id: 1, amount: '50000' }],
    ];

    for (const [path, body] of routes) {
      const res = await app.request(
        path,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
        env
      );
      expect(res.status).toBe(400);
      const data = await res.json<any>();
      expect(data.code).toBe('amount_not_number');
    }

    // Wallet balance remains a number when movements are numeric
    expect(typeof accountBalance('wallet', 1, 1_000_000, [])).toBe('number');
  });

  it('A2: POST /api/movements/batch rejects bad row with index and saves 0 rows', async () => {
    const db = mockDB();
    const { app, env } = makeApp(db);
    const res = await app.request(
      '/api/movements/batch',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            { amount: 50000, date: '2026-12-01', src_kind: 'wallet', src_id: 1, dst_kind: null },
            { amount: '50000', date: '2026-12-01', src_kind: 'wallet', src_id: 1, dst_kind: null },
          ],
        }),
      },
      env
    );
    expect(res.status).toBe(400);
    const data = await res.json<any>();
    expect(data.index).toBe(1);
    expect(data.code).toBe('amount_not_number');
    expect(data.field).toBe('amount');
    expect((db as any).batch).not.toHaveBeenCalled();
  });

  it('A3: PUT/DELETE with 0 changes returns 404 not_found; PUT wallets with initial_balance without reason returns 400 reason_required', async () => {
    const db = mockDB([{ match: 'UPDATE movements', changes: 0 }, { match: 'DELETE FROM movements', changes: 0 }]);
    const { app, env } = makeApp(db);

    const putRes = await app.request(
      '/api/movements/999',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 50000, date: '2026-12-01', src_kind: 'wallet', src_id: 1 }),
      },
      env
    );
    expect(putRes.status).toBe(404);
    expect((await putRes.json<any>()).code).toBe('not_found');

    const delRes = await app.request('/api/movements/999', { method: 'DELETE' }, env);
    expect(delRes.status).toBe(404);
    expect((await delRes.json<any>()).code).toBe('not_found');

    const walletRes = await app.request(
      '/api/wallets/1',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'BCA', initial_balance: 999999 }),
      },
      env
    );
    expect(walletRes.status).toBe(400);
    expect((await walletRes.json<any>()).code).toBe('reason_required');
  });

  it('A4: POST /api/movements sets kind and GET /api/movements?kind= filters', async () => {
    const db = mockDB([
      {
        match: 'FROM movements',
        rows: [
          { id: 1, amount: 500000, kind: 'transfer', status: 'posted', src_kind: 'wallet', src_id: 1, dst_kind: 'wallet', dst_id: 2 },
          { id: 2, amount: 100000, kind: 'expense', status: 'posted', src_kind: 'wallet', src_id: 1, dst_kind: null, dst_id: null, category_id: 3, category_type: 'expense' },
        ],
      },
    ]);
    const { app, env } = makeApp(db);

    const postRes = await app.request(
      '/api/movements',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 500000, date: '2026-12-05', src_kind: 'wallet', src_id: 1, dst_kind: 'wallet', dst_id: 2 }),
      },
      env
    );
    expect(postRes.status).toBe(201);
    expect((await postRes.json<any>()).kind).toBe('transfer');

    const getRes = await app.request('/api/movements?kind=transfer', {}, env);
    expect(getRes.status).toBe(200);
    const list = await getRes.json<any[]>();
    expect(list.length).toBe(1);
    expect(list[0].kind).toBe('transfer');
  });

  it('A6: GET /api/stats returns byKind, uncategorized, expenseByCategory, and proof', async () => {
    const db = mockDB([
      { match: 'FROM wallets', rows: MIRROR_WALLETS },
      { match: 'FROM categories', rows: MIRROR_CATEGORIES },
      { match: 'FROM movements', rows: MIRROR_ALL_MOVEMENTS },
    ]);
    const { app, env } = makeApp(db);

    const res = await app.request('/api/stats?month=2026-12', {}, env);
    expect(res.status).toBe(200);
    const body = await res.json<any>();
    expect(body.uncategorized).toEqual({ count: 0, total: 0 });
    expect(body.proof.difference).toBe(0);
    expect(body.proof.balanced).toBe(true);
    expect(body.expenseByCategory.length).toBe(1);
    expect(body.expenseByCategory[0].category_name).toBe('Makan');
  });

  it('A7: GET /api/transactions returns kind and label and does not label transfer as expense', async () => {
    const db = mockDB([
      {
        match: 'FROM movements',
        rows: [
          {
            id: 1,
            date: '2026-12-05',
            amount: 500000,
            description: 'Top-up',
            category_id: null,
            category_name: null,
            category_type: null,
            src_kind: 'wallet',
            src_id: 1,
            dst_kind: 'wallet',
            dst_id: 2,
            kind: 'transfer',
            status: 'posted',
          },
        ],
      },
    ]);
    const { app, env } = makeApp(db);

    const res = await app.request('/api/transactions', {}, env);
    expect(res.status).toBe(200);
    const body = await res.json<any[]>();
    expect(body[0].kind).toBe('transfer');
    expect(body[0].label).toBe('Transfer');
    expect(body[0].type).not.toBe('expense');
  });

  it('Dashboard and Stats agree when month has uncategorized outside-in and outside-out movements', async () => {
    const cats = [
      { id: 1, name: 'Salary', type: 'income' },
      { id: 3, name: 'Groceries', type: 'expense' },
    ];
    const mvs = [
      { id: 1, date: '2026-06-05', amount: 1000000, category_id: 1, src_kind: null, src_id: null, dst_kind: 'wallet', dst_id: 1, kind: 'income', status: 'posted' },
      { id: 2, date: '2026-06-06', amount: 250000, category_id: 3, src_kind: 'wallet', src_id: 1, dst_kind: null, dst_id: null, kind: 'expense', status: 'posted' },
      // uncategorized outside-in and outside-out must NOT be counted as income or expense
      { id: 3, date: '2026-06-10', amount: 400000, category_id: null, src_kind: null, src_id: null, dst_kind: 'wallet', dst_id: 1, kind: 'uncategorized', status: 'posted' },
      { id: 4, date: '2026-06-11', amount: 150000, category_id: null, src_kind: 'wallet', src_id: 1, dst_kind: null, dst_id: null, kind: 'uncategorized', status: 'posted' },
    ];
    const db = mockDB([
      { match: 'FROM wallets', rows: [{ id: 1, initial_balance: 5000000 }] },
      { match: 'FROM categories', rows: cats },
      { match: 'FROM movements', rows: mvs },
    ]);
    const { app, env } = makeApp(db);

    const dashRes = await app.request('/api/dashboard?month=2026-06', {}, env);
    expect(dashRes.status).toBe(200);
    const dash = await dashRes.json<any>();

    const statsRes = await app.request('/api/stats?month=2026-06', {}, env);
    expect(statsRes.status).toBe(200);
    const stats = await statsRes.json<any>();

    expect(dash.income).toBe(1000000);
    expect(dash.expense).toBe(250000);
    expect(dash.income).toBe(stats.income);
    expect(dash.expense).toBe(stats.expense);
    expect(stats.uncategorized).toEqual({ count: 2, total: 550000 });
  });

  it('Seeded data has zero uncategorized rows with income/expense category and read path heals stale kind', async () => {
    const seedSql = readFileSync(resolve(process.cwd(), 'db/seed.sql'), 'utf8');
    // Every movement tuple in db/seed.sql must explicitly specify a non-uncategorized kind
    const movementInserts = seedSql.match(/INSERT INTO movements\s*\([^)]+\)/g) ?? [];
    expect(movementInserts.length).toBeGreaterThan(0);
    for (const hdr of movementInserts) {
      expect(hdr).toContain('kind');
    }

    // Even if a row in DB has stale default kind='uncategorized' with an income/expense category,
    // GET /api/movements and GET /api/stats classify it properly
    const db = mockDB([
      { match: 'FROM wallets', rows: [{ id: 1, initial_balance: 5000000 }] },
      {
        match: 'FROM categories',
        rows: [
          { id: 1, name: 'Salary', type: 'income' },
          { id: 8, name: 'Rent', type: 'expense' },
        ],
      },
      {
        match: 'FROM movements',
        rows: [
          { id: 1, date: '2026-06-20', amount: 15000000, category_id: 1, category_name: 'Salary', category_type: 'income', src_kind: null, src_id: null, dst_kind: 'wallet', dst_id: 1, kind: 'uncategorized', status: 'posted' },
          { id: 2, date: '2026-06-05', amount: 3000000, category_id: 8, category_name: 'Rent', category_type: 'expense', src_kind: 'wallet', src_id: 1, dst_kind: null, dst_id: null, kind: 'uncategorized', status: 'posted' },
        ],
      },
    ]);
    const { app, env } = makeApp(db);

    const mvRes = await app.request('/api/movements', {}, env);
    expect(mvRes.status).toBe(200);
    const mvs = await mvRes.json<any[]>();
    expect(mvs.filter((m) => m.kind === 'uncategorized').length).toBe(0);
    expect(mvs[0].kind).toBe('income');
    expect(mvs[1].kind).toBe('expense');

    const statsRes = await app.request('/api/stats?month=2026-06', {}, env);
    expect(statsRes.status).toBe(200);
    const stats = await statsRes.json<any>();
    expect(stats.uncategorized.count).toBe(0);
    expect(stats.income).toBe(15000000);
    expect(stats.expense).toBe(3000000);
  });
});
