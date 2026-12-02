import { stringifyEntityRef } from '@backstage/catalog-model';
import { InfoCard, Progress, ErrorPanel } from '@backstage/core-components';
import { useApi } from '@backstage/frontend-plugin-api';
import { useEntity } from '@backstage/plugin-catalog-react';
import Typography from '@material-ui/core/Typography';
import { complexityApiRef } from '../api';
import { ComplexityCardContent } from './ComplexityCardContent';
import { useAsyncValue } from './useAsyncValue';

/** Shown when no report has arrived yet. Says how to get one. */
export function NoComplexityData() {
  return (
    <>
      <Typography variant="body2">No complexity data yet.</Typography>
      <Typography variant="body2" color="textSecondary" component="p">
        Publish a report from the component&apos;s pipeline (POST to{' '}
        <code>/api/complexity/reports</code>), or add the annotation{' '}
        <code>demoncartel.io/complexity-source</code> with the URL of a{' '}
        <code>complexity.json</code> file. See the plugin README.
      </Typography>
    </>
  );
}

/**
 * Entity card: max and median method complexity, methods over 10 and 20,
 * the top hotspots and a trend over recent snapshots.
 *
 * @public
 */
export function EntityCyclomaticComplexityCard() {
  const { entity } = useEntity();
  const api = useApi(complexityApiRef);
  const entityRef = stringifyEntityRef(entity);
  const { loading, value, error } = useAsyncValue(
    () => api.getHistory(entityRef),
    [api, entityRef],
  );

  let body: JSX.Element;
  if (loading) {
    body = <Progress />;
  } else if (error) {
    body = <ErrorPanel error={error} />;
  } else if (!value || value.snapshots.length === 0) {
    body = <NoComplexityData />;
  } else {
    body = <ComplexityCardContent snapshots={value.snapshots} />;
  }
  return <InfoCard title="Cyclomatic complexity">{body}</InfoCard>;
}
