/**
 * Shared schema, validator and converters for the cyclomatic complexity plugin.
 *
 * @packageDocumentation
 */
export * from './types';
export {
  MAX_HOTSPOTS,
  convertMetricsXml,
  convertSarif,
  extractFromMetricsXml,
  extractFromSarif,
  isGeneratedPath,
  median,
  summarise,
  toRelativePath,
  type ConvertOptions,
  type Conversion,
  type Extraction,
} from './convert';
export { parseComplexityReport, type ParseResult } from './validate';
