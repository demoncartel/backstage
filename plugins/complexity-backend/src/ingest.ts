import { InputError, NotFoundError } from '@backstage/errors';
import {
  parseComplexityReport,
  type ComplexityReport,
} from '@internal/backstage-plugin-complexity-common';
import type { SnapshotSource, SnapshotStore } from './store';

export interface EntityLookup {
  /** True when the catalog knows this entity ref. */
  exists(entityRef: string): Promise<boolean>;
}

/**
 * Validates a report and stores it. The one place a report enters the system,
 * whether a pipeline pushed it or the puller read it.
 */
export class Ingestor {
  constructor(
    private readonly options: {
      store: SnapshotStore;
      entities: EntityLookup;
      now: () => Date;
    },
  ) {}

  async ingest(
    entityRef: string,
    raw: unknown,
    source: SnapshotSource,
  ): Promise<{ report: ComplexityReport; created: boolean }> {
    const parsed = parseComplexityReport(raw);
    if (!parsed.ok) {
      throw new InputError(`Invalid report: ${parsed.errors.join(' ')}`);
    }
    if (!(await this.options.entities.exists(entityRef))) {
      throw new NotFoundError(`Entity ${entityRef} is not in the catalog`);
    }
    // One format in the database, so text order is time order.
    const report: ComplexityReport = {
      ...parsed.report,
      generatedAt: new Date(parsed.report.generatedAt).toISOString(),
    };
    const created = await this.options.store.add(
      entityRef,
      report,
      source,
      this.options.now().toISOString(),
    );
    return { report, created };
  }
}
