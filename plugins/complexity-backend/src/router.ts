import type { HttpAuthService } from '@backstage/backend-plugin-api';
import { InputError } from '@backstage/errors';
import express from 'express';
import Router from 'express-promise-router';
import type { ComplexityHistory } from '@internal/backstage-plugin-complexity-common';
import type { Ingestor } from './ingest';
import type { PullResult } from './puller';
import type { SnapshotStore } from './store';

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 90;

export async function createRouter(options: {
  httpAuth: HttpAuthService;
  store: SnapshotStore;
  ingestor: Ingestor;
  pull: () => Promise<PullResult>;
}): Promise<express.Router> {
  const { httpAuth, store, ingestor, pull } = options;
  const router = Router();
  router.use(express.json({ limit: '200kb' }));

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  /** History for the card: GET /snapshots?entityRef=component:default/foo&limit=30 */
  router.get('/snapshots', async (req, res) => {
    await httpAuth.credentials(req, { allow: ['user', 'service'] });
    const entityRef = req.query.entityRef;
    if (typeof entityRef !== 'string' || !entityRef) {
      throw new InputError('entityRef query parameter is required');
    }
    const requested = Number(req.query.limit ?? DEFAULT_LIMIT);
    if (!Number.isInteger(requested) || requested < 1) {
      throw new InputError('limit must be a positive whole number');
    }
    const body: ComplexityHistory = {
      entityRef,
      snapshots: await store.history(entityRef, Math.min(requested, MAX_LIMIT)),
    };
    res.json(body);
  });

  /**
   * A pipeline pushes a report: POST /reports { entityRef, report }.
   * Service tokens only (a static external-access token in app-config).
   */
  router.post('/reports', async (req, res) => {
    await httpAuth.credentials(req, { allow: ['service'] });
    const { entityRef, report } = req.body ?? {};
    if (typeof entityRef !== 'string' || !entityRef) {
      throw new InputError('entityRef is required');
    }
    const { created } = await ingestor.ingest(entityRef, report, 'push');
    res
      .status(created ? 201 : 200)
      .json({ status: created ? 'created' : 'unchanged' });
  });

  /** Read the annotation URLs now instead of waiting for the schedule. */
  router.post('/pull', async (req, res) => {
    await httpAuth.credentials(req, { allow: ['user', 'service'] });
    res.json(await pull());
  });

  return router;
}
