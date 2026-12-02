import type { ComplexitySnapshot } from '@internal/backstage-plugin-complexity-common';

export type Band = 'good' | 'moderate' | 'high';

/** The usual McCabe bands: up to 10, 11 to 20, above 20. */
export function bandFor(complexity: number): Band {
  if (complexity > 20) return 'high';
  if (complexity > 10) return 'moderate';
  return 'good';
}

export const BAND_LABEL: Record<Band, string> = {
  good: 'OK',
  moderate: 'Moderate',
  high: 'High',
};

/** Values of one measure across snapshots, in the order given. */
export function seriesOf(
  snapshots: ComplexitySnapshot[],
  pick: (s: ComplexitySnapshot) => number,
): number[] {
  return snapshots.map(pick);
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Polyline points for a sparkline in a `width` x `height` box with `pad`
 * padding. A flat series is drawn in the middle; one value gives one point.
 */
export function sparklinePoints(
  values: number[],
  width: number,
  height: number,
  pad = 3,
): Array<[number, number]> {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  return values.map((v, i) => {
    const x =
      values.length === 1
        ? width / 2
        : pad + (innerW * i) / (values.length - 1);
    const y = span === 0 ? height / 2 : pad + innerH * (1 - (v - min) / span);
    return [round(x), round(y)];
  });
}

export interface TrendSummary {
  first: number;
  last: number;
  change: number;
  /** Lower complexity is better. */
  direction: 'better' | 'worse' | 'same';
}

function directionOf(change: number): TrendSummary['direction'] {
  if (change < 0) return 'better';
  return change > 0 ? 'worse' : 'same';
}

/** First against last. Undefined with fewer than two points. */
export function summariseTrend(values: number[]): TrendSummary | undefined {
  if (values.length < 2) return undefined;
  const first = values[0];
  const last = values[values.length - 1];
  const change = last - first;
  return {
    first,
    last,
    change,
    direction: directionOf(change),
  };
}

/** `abc1234def` to `abc1234`. */
export function shortCommit(commit?: string): string | undefined {
  return commit ? commit.slice(0, 7) : undefined;
}

/** Whole numbers plain, halves with one decimal. */
export function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
