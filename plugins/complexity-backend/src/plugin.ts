import {
  coreServices,
  createBackendPlugin,
  readSchedulerServiceTaskScheduleDefinitionFromConfig,
  SchedulerServiceTaskScheduleDefinition,
} from '@backstage/backend-plugin-api';
import { CATALOG_FILTER_EXISTS } from '@backstage/catalog-client';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { Ingestor } from './ingest';
import { pullSources, SOURCE_ANNOTATION } from './puller';
import { createRouter } from './router';
import { SnapshotStore } from './store';

const DEFAULT_SCHEDULE: SchedulerServiceTaskScheduleDefinition = {
  frequency: { hours: 6 },
  timeout: { minutes: 10 },
  initialDelay: { minutes: 2 },
};

/**
 * Cyclomatic complexity backend. Stores complexity reports (pushed by a
 * pipeline, or read from the URL in a catalog annotation) and serves the
 * history. It never runs customer code or builds anything.
 *
 * @public
 */
export const complexityPlugin = createBackendPlugin({
  pluginId: 'complexity',
  register(env) {
    env.registerInit({
      deps: {
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        database: coreServices.database,
        scheduler: coreServices.scheduler,
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        auth: coreServices.auth,
        urlReader: coreServices.urlReader,
        catalog: catalogServiceRef,
      },
      async init({
        config,
        logger,
        database,
        scheduler,
        httpRouter,
        httpAuth,
        auth,
        urlReader,
        catalog,
      }) {
        const cfg = config.getOptionalConfig('complexity');
        const retention = cfg?.getOptionalNumber('retention') ?? 90;
        const schedule = cfg?.has('schedule')
          ? readSchedulerServiceTaskScheduleDefinitionFromConfig(
              cfg.getConfig('schedule'),
            )
          : DEFAULT_SCHEDULE;

        const store = await SnapshotStore.create(await database.getClient(), {
          retention,
          skipMigrations: database.migrations?.skip,
        });

        const ingestor = new Ingestor({
          store,
          now: () => new Date(),
          entities: {
            async exists(entityRef) {
              const credentials = await auth.getOwnServiceCredentials();
              return !!(await catalog.getEntityByRef(entityRef, {
                credentials,
              }));
            },
          },
        });

        const pull = async () => {
          const credentials = await auth.getOwnServiceCredentials();
          const { items } = await catalog.getEntities(
            {
              filter: {
                [`metadata.annotations.${SOURCE_ANNOTATION}`]:
                  CATALOG_FILTER_EXISTS,
              },
              fields: [
                'kind',
                'metadata.name',
                'metadata.namespace',
                'metadata.annotations',
              ],
            },
            { credentials },
          );
          const result = await pullSources({
            entities: items,
            readUrl: async url => (await urlReader.readUrl(url)).buffer(),
            ingestor,
            logger,
          });
          logger.info(
            `Complexity pull: ${result.checked} sources, ${result.created} new, ${result.unchanged} unchanged, ${result.failed} failed`,
          );
          return result;
        };

        await scheduler.scheduleTask({
          id: 'complexity-pull',
          ...schedule,
          fn: async () => {
            await pull();
          },
        });

        httpRouter.use(await createRouter({ httpAuth, store, ingestor, pull }));
        httpRouter.addAuthPolicy({ path: '/health', allow: 'unauthenticated' });
      },
    });
  },
});
