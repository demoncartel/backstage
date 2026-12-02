import {
  bandFor,
  formatNumber,
  shortCommit,
  sparklinePoints,
  summariseTrend,
} from './view';

describe('bandFor', () => {
  it.each([
    [1, 'good'],
    [10, 'good'],
    [11, 'moderate'],
    [20, 'moderate'],
    [21, 'high'],
  ])('%i is %s', (n, band) => {
    expect(bandFor(n)).toBe(band);
  });
});

describe('sparklinePoints', () => {
  it('maps the lowest value to the bottom and the highest to the top', () => {
    const pts = sparklinePoints([5, 10, 0], 100, 20, 0);
    expect(pts).toEqual([
      [0, 10],
      [50, 0],
      [100, 20],
    ]);
  });

  it('puts a flat series and a single value in the middle', () => {
    expect(sparklinePoints([4, 4, 4], 100, 20, 0).map(p => p[1])).toEqual([
      10, 10, 10,
    ]);
    expect(sparklinePoints([4], 100, 20)).toEqual([[50, 10]]);
    expect(sparklinePoints([], 100, 20)).toEqual([]);
  });
});

describe('summariseTrend', () => {
  it('needs two points and says which way lower is better', () => {
    expect(summariseTrend([3])).toBeUndefined();
    expect(summariseTrend([9, 5])).toEqual({
      first: 9,
      last: 5,
      change: -4,
      direction: 'better',
    });
    expect(summariseTrend([5, 9])).toMatchObject({ direction: 'worse' });
    expect(summariseTrend([5, 7, 5])).toMatchObject({ direction: 'same' });
  });
});

describe('formatting', () => {
  it('shortens commits and formats halves', () => {
    expect(shortCommit('9f3c2a1d7b')).toBe('9f3c2a1');
    expect(shortCommit(undefined)).toBeUndefined();
    expect(formatNumber(4)).toBe('4');
    expect(formatNumber(3.5)).toBe('3.5');
  });
});
