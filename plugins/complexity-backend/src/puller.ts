import type { LoggerService } from '@backstage/backend-plugin-api';
import type { Entity } from '@backstage/catalog-model';
import { stringifyEntityRef } from '@backstage/catalog-model';
import type { Ingestor } from './ingest';

export const SOURCE_ANNOTATION = 'demoncartel.io/complexity-source';

/** Reports are small summaries. Anything bigger is not one of ours. */
const MAX_BYTES = 200_000;

/**
 * `https://host/path` or `url:https://host/path`. Anything else gives
 * undefined: the puller reads URLs only, never local paths.
 */
export function sourceUrl(entity: Entity): string | undefined {
  const raw = entity.metadata.annotations?.[SOURCE_ANNOTATION]?.trim();
  if (!raw) return undefined;
  const url = raw.replace(/^url:/, '');
  return /^https?:\/\//i.test(url) ? url : undefined;
}

export interface PullResult {
  checked: number;
  created: number;
  unchanged: number;
  failed: number;
}

/**
 * Reads the report behind each `demoncartel.io/complexity-source` annotation
 * and stores it. Backstage only reads a file here; it never runs customer
 * code. `readUrl` is Backstage's UrlReader, so GitHub and Azure DevOps URLs
 * use the integrations already configured, and other hosts must be allowed
 * under `backend.reading.allow`.
 */
export async function pullSources(options: {
  entities: Entity[];
  readUrl: (url: string) => Promise<Buffer>;
  ingestor: Ingestor;
  logger: LoggerService;
}): Promise<PullResult> {
  const result: PullResult = {
    checked: 0,
    created: 0,
    unchanged: 0,
    failed: 0,
  };
  for (const entity of options.entities) {
    const ref = stringifyEntityRef(entity);
    const url = sourceUrl(entity);
    if (!url) {
      if (entity.metadata.annotations?.[SOURCE_ANNOTATION]) {
        result.failed++;
        options.logger.warn(
          `${ref}: ${SOURCE_ANNOTATION} must be an http(s) URL, ignoring it`,
        );
      }
      continue;
    }
    result.checked++;
    try {
      const body = await options.readUrl(url);
      if (body.length > MAX_BYTES) {
        throw new Error(`file is larger than ${MAX_BYTES} bytes`);
      }
      const { created } = await options.ingestor.ingest(
        ref,
        JSON.parse(body.toString('utf8')),
        'pull',
      );
      if (created) result.created++;
      else result.unchanged++;
    } catch (e) {
      result.failed++;
      options.logger.warn(
        `${ref}: could not read complexity report from ${url}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }
  return result;
}
