import {
  ComplexityBands,
  ComplexityFacts,
  ComplexityHotspot,
  ComplexityLanguage,
  complexityBand,
} from '@internal/backstage-plugin-repo-health-common';
import {
  analyzeComplexity,
  complexityLanguageOf,
  isGeneratedSource,
  isTestPath,
} from '../parsers/complexity';
import { RepoCollector, isIgnoredPath } from './types';

export type ComplexityCollectorOptions = {
  /** Include test projects and test files. Default false. */
  includeTests: boolean;
  /** Largest repository archive (compressed) to download, in bytes. */
  maxArchiveBytes: number;
  /** Most source files analysed per component. */
  maxFiles: number;
  /** Larger source files are skipped (almost always generated). */
  maxFileBytes: number;
  /** Hotspots kept in the report. */
  hotspots: number;
};

export const DEFAULT_COMPLEXITY_OPTIONS: ComplexityCollectorOptions = {
  includeTests: false,
  maxArchiveBytes: 50 * 1024 * 1024,
  maxFiles: 5000,
  maxFileBytes: 512 * 1024,
  hotspots: 10,
};

/**
 * McCabe cyclomatic complexity of the C# and TypeScript/JavaScript source.
 * Downloads the repository archive once rather than reading file by file, so
 * it does not use the `maxFilesPerRepo` budget.
 */
export function createComplexityCollector(
  overrides: Partial<ComplexityCollectorOptions> = {},
): RepoCollector {
  const options = { ...DEFAULT_COMPLEXITY_OPTIONS, ...overrides };
  const eligible = (path: string) =>
    Boolean(complexityLanguageOf(path)) &&
    !isIgnoredPath(path) &&
    !isGeneratedSource(path) &&
    (options.includeTests || !isTestPath(path));

  return {
    id: 'complexity',
    async collect(ctx) {
      const { files } = ctx;
      if (!files.truncated && !files.paths.some(eligible)) return;

      let sources: Map<string, string>;
      let partial = false;
      if (files.readAll) {
        try {
          const result = await files.readAll(
            (path, size) => size <= options.maxFileBytes && eligible(path),
            { maxBytes: options.maxArchiveBytes, maxFiles: options.maxFiles },
          );
          sources = result.files;
          partial = result.truncated;
        } catch (e) {
          ctx.warn(
            `Complexity not measured: ${e instanceof Error ? e.message : e}`,
          );
          return;
        }
      } else {
        // Sources without archive download: read individually.
        sources = new Map();
        for (const path of files.paths.filter(eligible)) {
          if (sources.size >= options.maxFiles) {
            partial = true;
            break;
          }
          try {
            const text = await files.read(path);
            if (text !== undefined && text.length <= options.maxFileBytes) {
              sources.set(path, text);
            }
          } catch {
            partial = true;
            break;
          }
        }
      }
      if (!sources.size) return;

      const perLanguage = new Map<
        ComplexityLanguage,
        { files: number; functions: number }
      >();
      const all: ComplexityHotspot[] = [];
      for (const [file, text] of [...sources].sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        const language = complexityLanguageOf(file)!;
        const fns = analyzeComplexity(text, language);
        const stats = perLanguage.get(language) ?? { files: 0, functions: 0 };
        stats.files++;
        stats.functions += fns.length;
        perLanguage.set(language, stats);
        for (const fn of fns) all.push({ file, ...fn });
      }

      const bands: ComplexityBands = {
        simple: 0,
        moderate: 0,
        complex: 0,
        untestable: 0,
      };
      let total = 0;
      let max = 0;
      for (const fn of all) {
        bands[complexityBand(fn.complexity)]++;
        total += fn.complexity;
        max = Math.max(max, fn.complexity);
      }
      const hotspots = [...all]
        .sort(
          (a, b) =>
            b.complexity - a.complexity ||
            a.file.localeCompare(b.file) ||
            a.line - b.line,
        )
        .slice(0, options.hotspots)
        .map(h => ({ ...h, url: files.blobUrl?.(h.file, h.line) }));

      const facts: ComplexityFacts = {
        languages: [...perLanguage]
          .map(([language, s]) => ({ language, ...s }))
          .sort((a, b) => b.files - a.files),
        files: sources.size,
        functions: all.length,
        total,
        average: all.length ? Math.round((total / all.length) * 10) / 10 : 0,
        max,
        bands,
        hotspots,
        testsExcluded: !options.includeTests,
        partial,
      };
      if (partial) {
        ctx.warn(
          `Complexity measured on the first ${sources.size} source files only (limit reached).`,
        );
      }
      ctx.report.complexity = facts;
    },
  };
}
