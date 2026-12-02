import { EntityProvider } from '@backstage/plugin-catalog-react';
import {
  renderInTestApp,
  TestApiProvider,
} from '@backstage/frontend-test-utils';
import { screen, within } from '@testing-library/react';
import { complexityApiRef, ComplexityApi } from '../api';
import { improvingHistory, oneSnapshot } from '../__fixtures__/snapshots';
import { EntityCyclomaticComplexityCard } from './EntityCyclomaticComplexityCard';

const entity = {
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: { name: 'ledger-service', namespace: 'default' },
  spec: { type: 'service', owner: 'guests' },
};

async function renderCard(api: Partial<ComplexityApi>) {
  return renderInTestApp(
    <TestApiProvider apis={[[complexityApiRef, api as ComplexityApi]]}>
      <EntityProvider entity={entity}>
        <EntityCyclomaticComplexityCard />
      </EntityProvider>
    </TestApiProvider>,
  );
}

const history = (snapshots: typeof improvingHistory) => ({
  getHistory: jest.fn(async (entityRef: string) => ({ entityRef, snapshots })),
});

describe('EntityCyclomaticComplexityCard', () => {
  it('asks for the entity it is shown on', async () => {
    const api = history(improvingHistory);
    await renderCard(api);
    await screen.findByText('Top hotspots');
    expect(api.getHistory).toHaveBeenCalledWith(
      'component:default/ledger-service',
    );
  });

  it('shows max, median and the over-threshold counts of the latest snapshot', async () => {
    await renderCard(history(improvingHistory));

    expect(await screen.findByTestId('max-value')).toHaveTextContent('24');
    // 24 is above 20, so the max is flagged High
    expect(screen.getByText('High')).toBeInTheDocument();
    expect(screen.getByText('3.5')).toBeInTheDocument(); // median
    expect(screen.getByText('Over 10').previousSibling).toHaveTextContent('6');
    expect(screen.getByText('Over 20').previousSibling).toHaveTextContent('2');
    expect(screen.getByText(/commit c41e8b0/)).toBeInTheDocument();
  });

  it('lists only the top 5 hotspots, highest first, with file and line', async () => {
    await renderCard(history(improvingHistory));

    const table = await screen.findByRole('table', { name: 'Top hotspots' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(5); // the report holds 6
    expect(rows[0]).toHaveTextContent('24');
    expect(rows[0]).toHaveTextContent('PaymentProcessor.Authorise');
    expect(rows[0]).toHaveTextContent('src/Payments/PaymentProcessor.cs:88');
    expect(within(table).queryByText('CsvImporter.Parse')).toBeNull();
  });

  it('draws the trend and says complexity went down', async () => {
    await renderCard(history(improvingHistory));

    expect(
      await screen.findByRole('img', { name: 'Max trend' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Methods over 10 trend' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/down 7 over 5 snapshots \(31 to 24\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/down 3 over 5 snapshots \(9 to 6\)/),
    ).toBeInTheDocument();
  });

  it('explains the median when the source only reports complex methods', async () => {
    await renderCard(history(oneSnapshot));
    expect(
      await screen.findByText(/only cover methods with complexity above 1/),
    ).toBeInTheDocument();
  });

  it('with one snapshot shows the numbers but no trend yet', async () => {
    await renderCard(history(oneSnapshot));
    expect(
      await screen.findByText(/trend appears after the second snapshot/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Max trend' })).toBeNull();
  });

  it('has a clear no-data state that says how to publish', async () => {
    await renderCard(history([]));
    expect(
      await screen.findByText('No complexity data yet.'),
    ).toBeInTheDocument();
    expect(screen.getByText('/api/complexity/reports')).toBeInTheDocument();
    expect(
      screen.getByText('demoncartel.io/complexity-source'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('max-value')).toBeNull();
  });

  it('shows an error panel when the backend fails', async () => {
    await renderCard({
      getHistory: async () => {
        throw new Error('Complexity request failed: 500 Internal Server Error');
      },
    });
    // The panel shows the message as its title and again in its details.
    expect(
      (await screen.findAllByText(/Complexity request failed: 500/)).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText('No complexity data yet.')).toBeNull();
  });
});
