import {
  ApiBlueprint,
  createFrontendPlugin,
  discoveryApiRef,
  fetchApiRef,
} from '@backstage/frontend-plugin-api';
import { EntityCardBlueprint } from '@backstage/plugin-catalog-react/alpha';
import { ComplexityClient, complexityApiRef } from './api';

const complexityApi = ApiBlueprint.make({
  params: defineParams =>
    defineParams({
      api: complexityApiRef,
      deps: { discoveryApi: discoveryApiRef, fetchApi: fetchApiRef },
      factory: deps => new ComplexityClient(deps),
    }),
});

/**
 * Card on the overview tab of every Component. To limit it, set a filter in
 * app-config.yaml under `app.extensions` (see the plugin README).
 */
const complexityEntityCard = EntityCardBlueprint.make({
  name: 'cyclomatic-complexity',
  params: {
    filter: 'kind:component',
    loader: () =>
      import('./components/EntityCyclomaticComplexityCard').then(m => (
        <m.EntityCyclomaticComplexityCard />
      )),
  },
});

export const complexityPlugin = createFrontendPlugin({
  pluginId: 'complexity',
  title: 'Cyclomatic complexity',
  info: { packageJson: () => import('../package.json') },
  extensions: [complexityApi, complexityEntityCard],
});
