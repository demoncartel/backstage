import { createBackend } from '@backstage/backend-defaults';
import { mockServices } from '@backstage/backend-test-utils';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';

// Standalone dev backend: `yarn start` in this package. Push a report with
//   curl -X POST localhost:7007/api/complexity/reports -H 'Content-Type: application/json' \
//     -H 'Authorization: Bearer mock-service-token' -d @report.json
// where report.json is { "entityRef": "component:default/orders-api", "report": {...} }.
const backend = createBackend();
backend.add(mockServices.auth.factory());
backend.add(mockServices.httpAuth.factory());
backend.add(
  catalogServiceMock.factory({
    entities: [
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: { name: 'orders-api', namespace: 'default' },
        spec: { type: 'service', owner: 'platform' },
      },
    ],
  }),
);
backend.add(import('../src'));
backend.start();
