import { parseComplexityReport } from './validate';
import { summarise } from './convert';

const good = summarise(
  [
    { symbol: 'A', complexity: 12, file: 'a.cs', line: 1 },
    { symbol: 'B', complexity: 3 },
  ],
  {
    tool: 'roslyn-ca1502',
    basis: 'methods-above-1',
    generatedAt: '2026-12-02T09:00:00Z',
    commit: 'abc',
  },
);

describe('parseComplexityReport', () => {
  it('accepts what the converter produces and drops unknown fields', () => {
    const r = parseComplexityReport({ ...good, surprise: 'x' });
    expect(r).toEqual({ ok: true, report: good });
  });

  it.each([
    ['not an object', 'nope', /JSON object/],
    ['wrong version', { ...good, schemaVersion: 2 }, /schemaVersion/],
    ['bad date', { ...good, generatedAt: 'yesterday' }, /generatedAt/],
    ['unknown tool', { ...good, tool: { name: 'sonar' } }, /tool\.name/],
    ['unknown basis', { ...good, basis: 'x' }, /basis/],
    ['negative count', { ...good, max: -1 }, /max/],
    ['fractional count', { ...good, over10: 1.5 }, /over10/],
    ['counts out of order', { ...good, over20: 5 }, /over20 <= over10/],
    [
      'too many hotspots',
      { ...good, hotspots: Array(11).fill(good.hotspots[0]) },
      /hotspots/,
    ],
    ['bad hotspot', { ...good, hotspots: [{ symbol: '' }] }, /hotspots\[0\]/],
    ['huge string', { ...good, commit: 'x'.repeat(501) }, /commit/],
  ])('rejects %s', (_name, input, message) => {
    const r = parseComplexityReport(input);
    expect(r.ok ? [] : r.errors.join(' ')).toMatch(message);
  });
});
