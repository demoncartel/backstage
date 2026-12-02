import type { ComplexityReport } from './types';

export type ParseResult =
  | { ok: true; report: ComplexityReport }
  | { ok: false; errors: string[] };

const TOOLS = ['roslyn-ca1502', 'microsoft-codeanalysis-metrics'];
const BASES = ['all-methods', 'methods-above-1'];
/** A guard against absurd payloads, not a product limit. */
const MAX_STRING = 500;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isShortString = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_STRING;

/**
 * Validates untrusted JSON (from a pipeline or a URL) and returns a clean
 * copy holding only the schema's fields.
 */
export function parseComplexityReport(input: unknown): ParseResult {
  const errors: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: ['Report must be a JSON object.'] };
  }
  if (input.schemaVersion !== 1) {
    errors.push('schemaVersion must be 1.');
  }
  if (
    !isShortString(input.generatedAt) ||
    Number.isNaN(Date.parse(input.generatedAt))
  ) {
    errors.push('generatedAt must be an ISO 8601 timestamp.');
  }
  for (const key of ['commit', 'branch'] as const) {
    if (input[key] !== undefined && !isShortString(input[key])) {
      errors.push(`${key} must be a non-empty string when present.`);
    }
  }
  const tool = input.tool;
  if (!isRecord(tool) || !TOOLS.includes(tool.name as string)) {
    errors.push(`tool.name must be one of: ${TOOLS.join(', ')}.`);
  } else if (tool.version !== undefined && !isShortString(tool.version)) {
    errors.push('tool.version must be a non-empty string when present.');
  }
  if (!BASES.includes(input.basis as string)) {
    errors.push(`basis must be one of: ${BASES.join(', ')}.`);
  }
  for (const key of ['methodCount', 'max', 'over10', 'over20'] as const) {
    if (!isCount(input[key]))
      errors.push(`${key} must be a whole number >= 0.`);
  }
  if (typeof input.median !== 'number' || !(input.median >= 0)) {
    errors.push('median must be a number >= 0.');
  }
  if (!Array.isArray(input.hotspots) || input.hotspots.length > 10) {
    errors.push('hotspots must be an array of at most 10 items.');
  } else {
    input.hotspots.forEach((h, i) => {
      if (
        !isRecord(h) ||
        !isShortString(h.symbol) ||
        !isCount(h.complexity) ||
        (h.file !== undefined && !isShortString(h.file)) ||
        (h.line !== undefined && !isCount(h.line))
      ) {
        errors.push(`hotspots[${i}] is not a valid hotspot.`);
      }
    });
  }
  if (
    isCount(input.methodCount) &&
    isCount(input.over10) &&
    isCount(input.over20)
  ) {
    if (input.over20 > input.over10 || input.over10 > input.methodCount) {
      errors.push('Counts must satisfy over20 <= over10 <= methodCount.');
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  const t = tool as Record<string, unknown>;
  const report: ComplexityReport = {
    schemaVersion: 1,
    generatedAt: input.generatedAt as string,
    ...(input.commit ? { commit: input.commit as string } : {}),
    ...(input.branch ? { branch: input.branch as string } : {}),
    tool: {
      name: t.name as ComplexityReport['tool']['name'],
      ...(t.version ? { version: t.version as string } : {}),
    },
    basis: input.basis as ComplexityReport['basis'],
    methodCount: input.methodCount as number,
    max: input.max as number,
    median: input.median as number,
    over10: input.over10 as number,
    over20: input.over20 as number,
    hotspots: (input.hotspots as Array<Record<string, unknown>>).map(h => ({
      symbol: h.symbol as string,
      complexity: h.complexity as number,
      ...(h.file !== undefined ? { file: h.file as string } : {}),
      ...(h.line !== undefined ? { line: h.line as number } : {}),
    })),
  };
  return { ok: true, report };
}
