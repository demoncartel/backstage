import {
  createApiRef,
  DiscoveryApi,
  FetchApi,
} from '@backstage/frontend-plugin-api';
import type { ComplexityHistory } from '@internal/backstage-plugin-complexity-common';

/** Read-only client for the complexity backend. @public */
export interface ComplexityApi {
  /** Latest snapshots for an entity, oldest first. Empty when there is no data. */
  getHistory(entityRef: string, limit?: number): Promise<ComplexityHistory>;
}

/** @public */
export const complexityApiRef = createApiRef<ComplexityApi>().with({
  id: 'plugin.complexity.api',
  pluginId: 'complexity',
});

export class ComplexityClient implements ComplexityApi {
  constructor(
    private readonly deps: { discoveryApi: DiscoveryApi; fetchApi: FetchApi },
  ) {}

  async getHistory(entityRef: string, limit = 30) {
    const base = await this.deps.discoveryApi.getBaseUrl('complexity');
    const res = await this.deps.fetchApi.fetch(
      `${base}/snapshots?entityRef=${encodeURIComponent(
        entityRef,
      )}&limit=${limit}`,
    );
    if (!res.ok) {
      throw new Error(
        `Complexity request failed: ${res.status} ${res.statusText}`,
      );
    }
    return (await res.json()) as ComplexityHistory;
  }
}
