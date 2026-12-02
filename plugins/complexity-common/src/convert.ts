/**
 * Pure converters from the output of free, MIT-licensed .NET tools to the
 * complexity report (see `types.ts`).
 *
 * Supported inputs:
 * - SARIF 2.1 from the compiler when the built-in .NET analyzer rule CA1502
 *   (excessive cyclomatic complexity) is enabled with a threshold of 1. Works
 *   on any OS with only the .NET SDK. Methods with complexity 1 are not
 *   reported by the rule, so the report is marked `methods-above-1`.
 * - XML from `Microsoft.CodeAnalysis.Metrics` (`msbuild /t:Metrics`), which
 *   measures every method. That tool is a .NET Framework executable, so it
 *   needs a Windows build agent.
 *
 * Everything here is a function of its arguments: no I/O, no clock, no
 * environment. Callers pass `generatedAt`. This file is also executed
 * directly by Node (type stripping) as a pipeline tool, so it has no runtime
 * imports and uses no enums or parameter properties.
 */
import type {
  ComplexityHotspot,
  ComplexityReport,
  ComplexityToolName,
  MeasuredMethod,
} from './types';

/** How many hotspots a report carries. */
export const MAX_HOTSPOTS = 10;

export interface ConvertOptions {
  /** Absolute path of the repo root; file paths are made relative to it. */
  rootDir?: string;
  /** Timestamp for the report. Required: the converter does not read a clock. */
  generatedAt: string;
  commit?: string;
  branch?: string;
  toolVersion?: string;
}

export interface Extraction {
  methods: MeasuredMethod[];
  /** Things the caller should show a human, for example "no results". */
  warnings: string[];
}

/* ------------------------------------------------------------------ paths */

/** `file:///C:/src/a/B.cs` or `/src/a/B.cs` or `C:\src\a\B.cs` to a clean path. */
export function toRelativePath(
  uriOrPath: string | undefined,
  rootDir?: string,
): string | undefined {
  if (!uriOrPath) return undefined;
  let p = uriOrPath;
  if (/^file:\/\//i.test(p)) {
    p = p.replace(/^file:\/\/(localhost)?/i, '');
    try {
      p = decodeURIComponent(p);
    } catch {
      // keep as is
    }
    // file:///C:/x gives /C:/x
    p = p.replace(/^\/([A-Za-z]:)/, '$1');
  }
  p = p.replace(/\\/g, '/');
  if (rootDir) {
    const root = rootDir.replace(/\\/g, '/').replace(/\/+$/, '');
    const caseInsensitive = /^[A-Za-z]:/.test(root);
    const head = p.slice(0, root.length + 1);
    const wanted = `${root}/`;
    if (
      caseInsensitive
        ? head.toLowerCase() === wanted.toLowerCase()
        : head === wanted
    ) {
      p = p.slice(wanted.length);
    }
  }
  return p;
}

const GENERATED = /(^|\/)(obj|bin)\/|\.(g|g\.i|designer|generated)\.cs$/i;

/** Compiler output folders and generated files say nothing about our code. */
export function isGeneratedPath(path: string | undefined): boolean {
  return !!path && GENERATED.test(path);
}

/* ------------------------------------------------------------------ SARIF */

const COMPLEXITY_MESSAGE = /cyclomatic complexity of '?(\d+)'?/i;

/**
 * Reads CA1502 results out of one parsed SARIF document.
 * The message looks like:
 *   'Branchy' has a cyclomatic complexity of '8'. Rewrite or refactor ...
 */
export function extractFromSarif(sarif: unknown, rootDir?: string): Extraction {
  const methods: MeasuredMethod[] = [];
  const warnings: string[] = [];
  let sawRule = 0;
  let unparsed = 0;

  const runs = (sarif as { runs?: unknown[] } | undefined)?.runs;
  if (!Array.isArray(runs)) {
    return { methods, warnings: ['Input is not a SARIF document (no runs).'] };
  }
  for (const run of runs) {
    const results = (run as { results?: unknown[] }).results;
    if (!Array.isArray(results)) continue;
    for (const r of results) {
      const result = r as {
        ruleId?: string;
        message?: { text?: string };
        locations?: Array<{
          physicalLocation?: {
            artifactLocation?: { uri?: string };
            region?: { startLine?: number };
          };
        }>;
      };
      if (result.ruleId !== 'CA1502') continue;
      sawRule++;
      const text = result.message?.text ?? '';
      const m = COMPLEXITY_MESSAGE.exec(text);
      if (!m) {
        unparsed++;
        continue;
      }
      const loc = result.locations?.[0]?.physicalLocation;
      const file = toRelativePath(loc?.artifactLocation?.uri, rootDir);
      if (isGeneratedPath(file)) continue;
      const quoted = /^'([^']+)'/.exec(text);
      methods.push({
        symbol: quoted?.[1] ?? '(unknown method)',
        complexity: Number(m[1]),
        file,
        line: loc?.region?.startLine,
      });
    }
  }
  if (sawRule === 0) {
    warnings.push(
      'No CA1502 results found. Check that the rule is enabled as a warning ' +
        '(dotnet_diagnostic.CA1502.severity = warning) and that ' +
        'CodeMetricsConfig.txt with "CA1502: 1" is an AdditionalFile. ' +
        'An empty result looks the same as "no method is complex".',
    );
  }
  if (unparsed > 0) {
    warnings.push(
      `${unparsed} CA1502 result(s) skipped: the message did not contain a complexity value (non-English compiler messages are not supported).`,
    );
  }
  return { methods: dedupe(methods), warnings };
}

/* ---------------------------------------------------- Metrics.exe XML */

interface Tag {
  name: string;
  attrs: Record<string, string>;
  kind: 'open' | 'close' | 'self';
}

function unescapeXml(v: string): string {
  return v.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_m, e) => {
    switch (e) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'amp':
        return '&';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        const code =
          e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      }
    }
  });
}

const TAG =
  /<(\/)?([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?>/g;
const ATTR = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Tokenises well-formed XML into tags. Comments, CDATA and `<?...?>` are dropped. */
function* tags(xml: string): Generator<Tag> {
  const clean = xml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '');
  for (const m of clean.matchAll(TAG)) {
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? '').matchAll(ATTR)) {
      attrs[a[1]] = unescapeXml(a[2] ?? a[3] ?? '');
    }
    yield { name: m[2], attrs, kind: tagKind(m[1], m[4]) };
  }
}

function tagKind(closing?: string, selfClosing?: string): Tag['kind'] {
  if (closing) return 'close';
  return selfClosing ? 'self' : 'open';
}

/**
 * Reads method-level CyclomaticComplexity out of a Metrics.exe report:
 * `<Method Name=".." File=".." Line=".."><Metrics><Metric Name="CyclomaticComplexity" Value="3"/>`
 */
export function extractFromMetricsXml(
  xml: string,
  rootDir?: string,
): Extraction {
  const methods: MeasuredMethod[] = [];
  const warnings: string[] = [];
  if (!/<CodeMetricsReport[\s>]/.test(xml)) {
    return {
      methods,
      warnings: ['Input is not a Microsoft.CodeAnalysis.Metrics report.'],
    };
  }
  // Frames for open <Method> elements, so a stray nested element can't leak.
  const stack: Array<{ name: string; method?: MeasuredMethod }> = [];
  let methodsWithoutValue = 0;
  for (const tag of tags(xml)) {
    if (tag.kind === 'close') {
      const top = stack.pop();
      if (top?.method) {
        if (top.method.complexity >= 1) methods.push(top.method);
        else methodsWithoutValue++;
      }
      continue;
    }
    if (tag.name === 'Metric' && tag.attrs.Name === 'CyclomaticComplexity') {
      // Applies to the nearest enclosing <Method>, only when the <Metric> is
      // directly inside that method's <Metrics>.
      const parent = stack[stack.length - 1];
      const grand = stack[stack.length - 2];
      if (parent?.name === 'Metrics' && grand?.method) {
        grand.method.complexity = Number(tag.attrs.Value);
      }
    }
    if (tag.kind === 'open') {
      if (tag.name === 'Method') {
        const file = toRelativePath(tag.attrs.File, rootDir);
        stack.push({
          name: tag.name,
          method: {
            symbol: tag.attrs.Name ?? '(unknown method)',
            complexity: 0,
            file,
            line: tag.attrs.Line ? Number(tag.attrs.Line) : undefined,
          },
        });
      } else {
        stack.push({ name: tag.name });
      }
    } else if (tag.name === 'Method') {
      methodsWithoutValue++;
    }
  }
  const real = methods.filter(m => !isGeneratedPath(m.file));
  if (methodsWithoutValue > 0) {
    warnings.push(
      `${methodsWithoutValue} method(s) had no CyclomaticComplexity value and were skipped.`,
    );
  }
  if (real.length === 0) {
    warnings.push('No methods found in the Metrics report.');
  }
  return { methods: dedupe(real), warnings };
}

/* ------------------------------------------------------------- summarise */

/**
 * The same method can appear twice (multi-targeted projects, or two projects
 * that include the same file). Key on place and name; keep the larger value.
 */
export function dedupe(methods: MeasuredMethod[]): MeasuredMethod[] {
  const byKey = new Map<string, MeasuredMethod>();
  for (const m of methods) {
    const key = `${m.file ?? ''}|${m.line ?? ''}|${m.symbol}`;
    const seen = byKey.get(key);
    if (!seen || m.complexity > seen.complexity) byKey.set(key, m);
  }
  return [...byKey.values()];
}

export function median(sortedAscending: number[]): number {
  const n = sortedAscending.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1
    ? sortedAscending[mid]
    : (sortedAscending[mid - 1] + sortedAscending[mid]) / 2;
}

function hotspotOrder(a: MeasuredMethod, b: MeasuredMethod): number {
  return (
    b.complexity - a.complexity ||
    (a.file ?? '').localeCompare(b.file ?? '') ||
    (a.line ?? 0) - (b.line ?? 0) ||
    a.symbol.localeCompare(b.symbol)
  );
}

/** Turns measured methods into the report. Deterministic. */
export function summarise(
  methods: MeasuredMethod[],
  meta: {
    tool: ComplexityToolName;
    toolVersion?: string;
    basis: ComplexityReport['basis'];
    generatedAt: string;
    commit?: string;
    branch?: string;
  },
): ComplexityReport {
  const values = methods.map(m => m.complexity).sort((a, b) => a - b);
  const hotspots: ComplexityHotspot[] = [...methods]
    .sort(hotspotOrder)
    .slice(0, MAX_HOTSPOTS)
    .map(m => ({
      symbol: m.symbol,
      complexity: m.complexity,
      ...(m.file !== undefined ? { file: m.file } : {}),
      ...(m.line !== undefined ? { line: m.line } : {}),
    }));
  return {
    schemaVersion: 1,
    generatedAt: meta.generatedAt,
    ...(meta.commit ? { commit: meta.commit } : {}),
    ...(meta.branch ? { branch: meta.branch } : {}),
    tool: {
      name: meta.tool,
      ...(meta.toolVersion ? { version: meta.toolVersion } : {}),
    },
    basis: meta.basis,
    methodCount: values.length,
    max: values.length ? values[values.length - 1] : 0,
    median: median(values),
    over10: values.filter(v => v > 10).length,
    over20: values.filter(v => v > 20).length,
    hotspots,
  };
}

export interface Conversion {
  report: ComplexityReport;
  warnings: string[];
}

/** One or more parsed SARIF documents (for example one per project). */
export function convertSarif(
  documents: unknown[],
  options: ConvertOptions,
): Conversion {
  const parts = documents.map(d => extractFromSarif(d, options.rootDir));
  return {
    report: summarise(dedupe(parts.flatMap(p => p.methods)), {
      tool: 'roslyn-ca1502',
      basis: 'methods-above-1',
      ...options,
    }),
    warnings: parts.flatMap(p => p.warnings),
  };
}

/** One or more Metrics.exe XML documents. */
export function convertMetricsXml(
  documents: string[],
  options: ConvertOptions,
): Conversion {
  const parts = documents.map(d => extractFromMetricsXml(d, options.rootDir));
  return {
    report: summarise(dedupe(parts.flatMap(p => p.methods)), {
      tool: 'microsoft-codeanalysis-metrics',
      basis: 'all-methods',
      ...options,
    }),
    warnings: parts.flatMap(p => p.warnings),
  };
}
