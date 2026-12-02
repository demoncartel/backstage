import type {
  ComplexityReport,
  ComplexitySnapshot,
} from '@internal/backstage-plugin-complexity-common';

/** Invented sample data for tests and demos. Not a real project. */
const base: ComplexityReport = {
  schemaVersion: 1,
  generatedAt: '2026-11-04T09:00:00.000Z',
  branch: 'main',
  tool: { name: 'roslyn-ca1502', version: '10.0.100' },
  basis: 'methods-above-1',
  methodCount: 58,
  max: 0,
  median: 0,
  over10: 0,
  over20: 0,
  hotspots: [],
};

const places = [
  ['PaymentProcessor.Authorise', 'src/Payments/PaymentProcessor.cs', 88],
  ['OrderService.Place', 'src/Orders/OrderService.cs', 42],
  ['LedgerPoster.Post', 'src/Ledger/LedgerPoster.cs', 17],
  ['StatementBuilder.Build', 'src/Statements/StatementBuilder.cs', 63],
  ['RefundPolicy.Evaluate', 'src/Payments/RefundPolicy.cs', 9],
  ['CsvImporter.Parse', 'src/Import/CsvImporter.cs', 120],
] as const;

const snap = (
  generatedAt: string,
  top: number[],
  counts: { over10: number; over20: number; median: number },
  commit: string,
): ComplexitySnapshot => ({
  receivedAt: generatedAt,
  report: {
    ...base,
    generatedAt,
    commit,
    ...counts,
    max: top[0],
    hotspots: top.map((complexity, i) => ({
      symbol: places[i][0],
      complexity,
      file: places[i][1],
      line: places[i][2],
    })),
  },
});

/** Five weekly snapshots, oldest first, complexity coming down. */
export const improvingHistory: ComplexitySnapshot[] = [
  snap(
    '2026-11-04T09:00:00.000Z',
    [31, 24, 22, 15, 13, 12],
    { over10: 9, over20: 3, median: 4 },
    '9f3c2a1d7b',
  ),
  snap(
    '2026-11-11T09:00:00.000Z',
    [31, 24, 22, 15, 13, 12],
    { over10: 8, over20: 3, median: 4 },
    '2b7d90e3c1',
  ),
  snap(
    '2026-11-18T09:00:00.000Z',
    [28, 22, 21, 15, 13, 12],
    { over10: 7, over20: 3, median: 4 },
    'e08a41f5d2',
  ),
  snap(
    '2026-11-25T09:00:00.000Z',
    [26, 21, 19, 15, 13, 12],
    { over10: 7, over20: 2, median: 3.5 },
    '71c9ab03e4',
  ),
  snap(
    '2026-12-02T09:00:00.000Z',
    [24, 21, 19, 15, 13, 12],
    { over10: 6, over20: 2, median: 3.5 },
    'c41e8b09aa',
  ),
];

export const oneSnapshot: ComplexitySnapshot[] = [improvingHistory[4]];
