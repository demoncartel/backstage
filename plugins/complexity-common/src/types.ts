/**
 * The complexity report: the one small JSON document that a pipeline
 * publishes for a component, and that the backend stores one of per snapshot.
 *
 * It is a summary on purpose (a few hundred bytes, not one row per method), so
 * a customer's security team can read it in a minute and it is cheap to keep
 * a long history.
 *
 * This file holds types only. `convert.ts` is run directly by Node as a
 * pipeline tool and must not import anything at runtime.
 */

/** Where the numbers came from. */
export type ComplexityToolName =
  | 'roslyn-ca1502'
  | 'microsoft-codeanalysis-metrics';

/**
 * - `all-methods`: every method was measured (Metrics.exe). Median is the
 *   true median.
 * - `methods-above-1`: the source only reports methods with complexity above
 *   1 (CA1502 with a threshold of 1), so trivial methods are missing and the
 *   median is the median of those methods only.
 */
export type ComplexityBasis = 'all-methods' | 'methods-above-1';

export interface ComplexityHotspot {
  /** Method name as the tool reports it, e.g. `void Orders.Place(int id)`. */
  symbol: string;
  complexity: number;
  /** Path relative to the repo root, forward slashes. */
  file?: string;
  line?: number;
}

export interface ComplexityReport {
  schemaVersion: 1;
  /** ISO 8601 timestamp. Identifies the snapshot: one per entity per value. */
  generatedAt: string;
  commit?: string;
  branch?: string;
  tool: { name: ComplexityToolName; version?: string };
  basis: ComplexityBasis;
  /** Methods counted. Under `methods-above-1` this is only the complex ones. */
  methodCount: number;
  max: number;
  median: number;
  /** Methods with complexity strictly above 10. */
  over10: number;
  /** Methods with complexity strictly above 20. */
  over20: number;
  /** Highest first, at most 10 (see `MAX_HOTSPOTS`). */
  hotspots: ComplexityHotspot[];
}

/** One stored snapshot, as the API returns it. */
export interface ComplexitySnapshot {
  receivedAt: string;
  report: ComplexityReport;
}

/** Response of `GET /snapshots?entityRef=...`, oldest first. */
export interface ComplexityHistory {
  entityRef: string;
  snapshots: ComplexitySnapshot[];
}

/** A method measured by a tool, before summarising. */
export interface MeasuredMethod {
  symbol: string;
  complexity: number;
  file?: string;
  line?: number;
}
