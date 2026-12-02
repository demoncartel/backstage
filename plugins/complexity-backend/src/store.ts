import type { Knex } from 'knex';
import type {
  ComplexityReport,
  ComplexitySnapshot,
} from '@internal/backstage-plugin-complexity-common';

const TABLE = 'complexity_snapshots';

/** Inline migrations, plain Knex builders so they run on SQLite and Postgres. */
const migrations: Record<string, Knex.Migration> = {
  '20261202_001_init': {
    async up(knex) {
      await knex.schema.createTable(TABLE, t => {
        t.increments('id');
        t.string('entity_ref', 255).notNullable();
        /** Normalised ISO string, so text ordering is time ordering. */
        t.string('generated_at', 40).notNullable();
        t.string('received_at', 40).notNullable();
        t.string('source', 10).notNullable();
        t.text('report').notNullable();
        t.unique(['entity_ref', 'generated_at']);
        t.index(['entity_ref', 'generated_at']);
      });
    },
    async down(knex) {
      await knex.schema.dropTable(TABLE);
    },
  },
};

class InlineMigrationSource implements Knex.MigrationSource<string> {
  async getMigrations() {
    return Object.keys(migrations).sort();
  }
  getMigrationName(name: string) {
    return name;
  }
  async getMigration(name: string) {
    return migrations[name];
  }
}

export type SnapshotSource = 'push' | 'pull';

export class SnapshotStore {
  static async create(
    knex: Knex,
    options: { retention: number; skipMigrations?: boolean },
  ) {
    if (!options.skipMigrations) {
      await knex.migrate.latest({
        migrationSource: new InlineMigrationSource(),
        tableName: 'complexity__knex_migrations',
      });
    }
    return new SnapshotStore(knex, options.retention);
  }

  private constructor(
    private readonly knex: Knex,
    private readonly retention: number,
  ) {}

  /**
   * Stores a snapshot. A second report with the same `generatedAt` for the
   * same entity is ignored, so re-running a pipeline or re-reading an
   * unchanged file never makes duplicates. Returns whether it was new.
   */
  async add(
    entityRef: string,
    report: ComplexityReport,
    source: SnapshotSource,
    receivedAt: string,
  ): Promise<boolean> {
    const ref = entityRef.toLowerCase();
    const existing = await this.knex(TABLE)
      .where({ entity_ref: ref, generated_at: report.generatedAt })
      .first('id');
    if (existing) return false;
    // The unique index still guards against two writers racing.
    await this.knex(TABLE)
      .insert({
        entity_ref: ref,
        generated_at: report.generatedAt,
        received_at: receivedAt,
        source,
        report: JSON.stringify(report),
      })
      .onConflict(['entity_ref', 'generated_at'])
      .ignore();
    await this.prune(ref);
    return true;
  }

  /** The latest `limit` snapshots, oldest first (chart order). */
  async history(
    entityRef: string,
    limit: number,
  ): Promise<ComplexitySnapshot[]> {
    const rows = await this.knex(TABLE)
      .where({ entity_ref: entityRef.toLowerCase() })
      .orderBy('generated_at', 'desc')
      .limit(limit)
      .select('received_at', 'report');
    return rows.reverse().map(r => ({
      receivedAt: r.received_at as string,
      report: JSON.parse(r.report as string) as ComplexityReport,
    }));
  }

  private async prune(ref: string) {
    const keep = await this.knex(TABLE)
      .where({ entity_ref: ref })
      .orderBy('generated_at', 'desc')
      .limit(this.retention)
      .select('id');
    await this.knex(TABLE)
      .where({ entity_ref: ref })
      .whereNotIn(
        'id',
        keep.map(k => k.id as number),
      )
      .delete();
  }
}
