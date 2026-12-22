import type { CategoryInfo, Movement, WalletBase } from '../../src/server/formulas';

export const MIRROR_WALLETS: WalletBase[] = [
  { id: 1, initial_balance: 10_000_000 },
  { id: 2, initial_balance: 2_000_000 },
  { id: 3, initial_balance: 1_000_000 },
];

export const MIRROR_CATEGORIES: CategoryInfo[] = [
  { id: 1, name: 'Gaji', type: 'income' },
  { id: 2, name: 'Makan', type: 'expense' },
  { id: 3, name: 'Belanja', type: 'expense' },
];

function buildUncategorized42(): Movement[] {
  const rows: Movement[] = [];
  let id = 1;

  // 1. Own-wallet transfers: 30 movements, total Rp36.470.000
  // 2 of them in December 2026, total Rp2.800.000
  rows.push({
    id: id++,
    date: '2026-12-05',
    amount: 1_500_000,
    category_id: null,
    src_kind: 'wallet',
    src_id: 1,
    dst_kind: 'wallet',
    dst_id: 2,
    status: 'posted',
  });
  rows.push({
    id: id++,
    date: '2026-12-18',
    amount: 1_300_000,
    category_id: null,
    src_kind: 'wallet',
    src_id: 1,
    dst_kind: 'wallet',
    dst_id: 3,
    status: 'posted',
  });
  // Remaining 28 transfers in prior months: 27 * 1.200.000 + 1 * 1.270.000 = 33.670.000
  for (let i = 0; i < 27; i++) {
    const month = String((i % 10) + 1).padStart(2, '0');
    rows.push({
      id: id++,
      date: `2026-${month}-10`,
      amount: 1_200_000,
      category_id: null,
      src_kind: 'wallet',
      src_id: 1,
      dst_kind: 'wallet',
      dst_id: 2,
      status: 'posted',
    });
  }
  rows.push({
    id: id++,
    date: '2026-11-12',
    amount: 1_270_000,
    category_id: null,
    src_kind: 'wallet',
    src_id: 2,
    dst_kind: 'wallet',
    dst_id: 1,
    status: 'posted',
  });

  // 2. Opening adjustments: 4 movements, total Rp1.295.441 (one is Rp109.500)
  const adjAmounts = [109_500, 400_000, 400_000, 385_941];
  for (let i = 0; i < adjAmounts.length; i++) {
    rows.push({
      id: id++,
      date: `2026-01-0${i + 1}`,
      amount: adjAmounts[i],
      category_id: null,
      src_kind: null,
      src_id: null,
      dst_kind: 'wallet',
      dst_id: 1,
      status: 'posted',
    });
  }

  // 3. Unclear outside transfers: 4 movements, total Rp850.000
  const outsideAmounts = [250_000, 200_000, 200_000, 200_000];
  for (let i = 0; i < outsideAmounts.length; i++) {
    rows.push({
      id: id++,
      date: `2026-0${i + 2}-15`,
      amount: outsideAmounts[i],
      category_id: null,
      src_kind: 'wallet',
      src_id: 1,
      dst_kind: null,
      dst_id: null,
      status: 'posted',
    });
  }

  // 4. Bank interest: 4 movements, total Rp70.137
  const interestAmounts = [20_000, 20_000, 20_000, 10_137];
  for (let i = 0; i < interestAmounts.length; i++) {
    rows.push({
      id: id++,
      date: `2026-0${i + 3}-28`,
      amount: interestAmounts[i],
      category_id: null,
      src_kind: null,
      src_id: null,
      dst_kind: 'wallet',
      dst_id: 1,
      status: 'posted',
    });
  }

  return rows;
}

export const MIRROR_UNCATEGORIZED_42: Movement[] = buildUncategorized42();

export const MIRROR_CATEGORIZED: Movement[] = [
  // December 2026 categorized income & expense
  {
    id: 101,
    date: '2026-12-01',
    amount: 10_000_000,
    category_id: 1,
    src_kind: null,
    src_id: null,
    dst_kind: 'wallet',
    dst_id: 1,
    status: 'posted',
  },
  {
    id: 102,
    date: '2026-12-07',
    amount: 450_000,
    category_id: 2,
    src_kind: 'wallet',
    src_id: 1,
    dst_kind: null,
    dst_id: null,
    status: 'posted',
  },
  // Card spend 300.000 + card payment 300.000 (in November 2026)
  {
    id: 103,
    date: '2026-11-20',
    amount: 300_000,
    category_id: 3,
    src_kind: 'credit_card',
    src_id: 1,
    dst_kind: null,
    dst_id: null,
    status: 'posted',
  },
  {
    id: 104,
    date: '2026-11-25',
    amount: 300_000,
    category_id: null,
    src_kind: 'wallet',
    src_id: 1,
    dst_kind: 'credit_card',
    dst_id: 1,
    status: 'posted',
  },
];

export const MIRROR_ALL_MOVEMENTS: Movement[] = [
  ...MIRROR_UNCATEGORIZED_42,
  ...MIRROR_CATEGORIZED,
];
