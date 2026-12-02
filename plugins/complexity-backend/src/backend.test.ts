import {
  mockCredentials,
  mockServices,
  startTestBackend,
  TestDatabases,
} from '@backstage/backend-test-utils';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import {
  summarise,
  type ComplexityReport,
} from '@internal/backstage-plugin-complexity-common';
import { Ingestor } from './ingest';
import complexityPlugin from './index';
import { pullSources, sourceUrl } from './puller';
import { SnapshotStore } from './store';

const report = (generatedAt: string, complexity = 12): ComplexityReport =>
  summarise(
    [{ symbol: 'Orders.Place', complexity, file: 'src/Orders.cs', line: 7 }],
    {
      tool: 'roslyn-ca1502',
      basis: 'methods-above-1',
      generatedAt,
    },
  );

const component = (name: string, annotations: Record<string, string> = {}) => ({
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: { name, namespace: 'default', annotations },
  spec: { type: 'service', owner: 'guests' },
});

describe('SnapshotStore', () => {
  const databases = TestDatabases.create({ ids: ['SQLITE_3'] });

  it('stores, orders, de-duplicates and prunes', async () => {
    const knex = await databases.init('SQLITE_3');
    const store = await SnapshotStore.create(knex, { retention: 3 });
    const ref = 'Component:default/Shop';
    const day = (d: number) => `2026-12-0${d}T09:00:00.000Z`;

    expect(await store.add(ref, report(day(2)), 'push', day(2))).toBe(true);
    expect(await store.add(ref, report(day(1)), 'push', day(2))).toBe(true);
    expect(await store.add(ref, report(day(2)), 'pull', day(3))).toBe(false);

    const hist = await store.history('component:default/shop', 10);
    expect(hist.map(h => h.report.generatedAt)).toEqual([day(1), day(2)]);

    await store.add(ref, report(day(3)), 'push', day(3));
    await store.add(ref, report(day(4)), 'push', day(4));
    const pruned = await store.history(ref, 10);
    expect(pruned.map(h => h.report.generatedAt)).toEqual([
      day(2),
      day(3),
      day(4),
    ]);
    expect(
      (await store.history(ref, 2)).map(h => h.report.generatedAt),
    ).toEqual([day(3), day(4)]);
    expect(await store.history('component:default/other', 5)).toEqual([]);
  });
});

describe('Ingestor', () => {
  const databases = TestDatabases.create({ ids: ['SQLITE_3'] });

  it('rejects bad reports and unknown entities, normalises timestamps', async () => {
    const store = await SnapshotStore.create(await databases.init('SQLITE_3'), {
      retention: 10,
    });
    const ingestor = new Ingestor({
      store,
      now: () => new Date('2026-12-02T10:00:00Z'),
      entities: { exists: async ref => ref === 'component:default/shop' },
    });
    await expect(
      ingestor.ingest('component:default/shop', { nope: 1 }, 'push'),
    ).rejects.toThrow(/Invalid report/);
    await expect(
      ingestor.ingest(
        'component:default/ghost',
        report('2026-12-02T09:00:00Z'),
        'push',
      ),
    ).rejects.toThrow(/not in the catalog/);
    const { report: saved } = await ingestor.ingest(
      'component:default/shop',
      report('2026-12-02T09:00:00+01:00'),
      'push',
    );
    expect(saved.generatedAt).toBe('2026-12-02T08:00:00.000Z');
  });
});

describe('puller', () => {
  it('only accepts http(s) URLs, with or without the url: prefix', () => {
    const url = (v: string) =>
      sourceUrl(component('a', { 'demoncartel.io/complexity-source': v }));
    expect(url('https://x.test/c.json')).toBe('https://x.test/c.json');
    expect(url('url:https://x.test/c.json')).toBe('https://x.test/c.json');
    expect(url('file:/etc/passwd')).toBeUndefined();
    expect(url('/etc/passwd')).toBeUndefined();
    expect(sourceUrl(component('b'))).toBeUndefined();
  });

  it('ingests good files and counts failures without throwing', async () => {
    const created: string[] = [];
    const ingestor = {
      ingest: async (ref: string, raw: unknown) => {
        if ((raw as { bad?: boolean }).bad)
          throw new Error('Invalid report: nope');
        created.push(ref);
        return {
          report: raw as ComplexityReport,
          created: ref !== 'component:default/same',
        };
      },
    } as unknown as Ingestor;
    const files: Record<string, string> = {
      'https://x.test/good.json': JSON.stringify({}),
      'https://x.test/same.json': JSON.stringify({}),
      'https://x.test/bad.json': JSON.stringify({ bad: true }),
      'https://x.test/huge.json': 'x'.repeat(200_001),
      'https://x.test/notjson.json': '<html>',
    };
    const warn = jest.fn();
    const result = await pullSources({
      entities: [
        component('good', {
          'demoncartel.io/complexity-source': 'https://x.test/good.json',
        }),
        component('same', {
          'demoncartel.io/complexity-source': 'https://x.test/same.json',
        }),
        component('bad', {
          'demoncartel.io/complexity-source': 'https://x.test/bad.json',
        }),
        component('huge', {
          'demoncartel.io/complexity-source': 'https://x.test/huge.json',
        }),
        component('notjson', {
          'demoncartel.io/complexity-source': 'https://x.test/notjson.json',
        }),
        component('missing', {
          'demoncartel.io/complexity-source': 'https://x.test/404.json',
        }),
        component('local', {
          'demoncartel.io/complexity-source': 'file:/etc/passwd',
        }),
        component('plain'),
      ] as never,
      readUrl: async url => {
        if (!(url in files)) throw new Error('404');
        return Buffer.from(files[url]);
      },
      ingestor,
      logger: { warn } as never,
    });
    expect(result).toEqual({ checked: 6, created: 1, unchanged: 1, failed: 5 });
    expect(created).toEqual([
      'component:default/good',
      'component:default/same',
    ]);
    expect(warn).toHaveBeenCalledTimes(5);
  });
});

describe('complexity backend plugin', () => {
  async function start() {
    const readUrl = jest.fn(async (_url: string) => ({
      buffer: async () =>
        Buffer.from(JSON.stringify(report('2026-12-01T09:00:00Z', 30))),
    }));
    const { server } = await startTestBackend({
      features: [
        complexityPlugin,
        catalogServiceMock.factory({
          entities: [
            component('shop'),
            component('annotated', {
              'demoncartel.io/complexity-source': 'https://x.test/c.json',
            }),
          ] as never,
        }),
        mockServices.urlReader.mock({ readUrl: readUrl as never }).factory,
      ],
    });
    const base = `http://localhost:${server.port()}/api/complexity`;
    const call = (
      path: string,
      init: RequestInit = {},
      auth = mockCredentials.service.header(),
    ) =>
      fetch(`${base}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(auth ? { Authorization: auth } : {}),
          ...init.headers,
        },
      });
    return { call, readUrl };
  }

  it('accepts a pushed report and serves the history', async () => {
    const { call } = await start();
    const empty = await call('/snapshots?entityRef=component:default/shop');
    expect(await empty.json()).toEqual({
      entityRef: 'component:default/shop',
      snapshots: [],
    });

    const body = JSON.stringify({
      entityRef: 'component:default/shop',
      report: report('2026-12-02T09:00:00Z'),
    });
    expect((await call('/reports', { method: 'POST', body })).status).toBe(201);
    expect((await call('/reports', { method: 'POST', body })).status).toBe(200);

    const hist = await (
      await call(
        '/snapshots?entityRef=component:default/shop',
        {},
        mockCredentials.user.header(),
      )
    ).json();
    expect(hist.snapshots).toHaveLength(1);
    expect(hist.snapshots[0].report.max).toBe(12);
  });

  it('refuses users and anonymous callers on push, and bad input', async () => {
    const { call } = await start();
    const body = JSON.stringify({
      entityRef: 'component:default/shop',
      report: report('2026-12-02T09:00:00Z'),
    });
    expect(
      (
        await call(
          '/reports',
          { method: 'POST', body },
          mockCredentials.user.header(),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          '/reports',
          { method: 'POST', body },
          mockCredentials.none.header(),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await call('/reports', {
          method: 'POST',
          body: JSON.stringify({
            entityRef: 'component:default/shop',
            report: {},
          }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('/reports', {
          method: 'POST',
          body: JSON.stringify({
            entityRef: 'component:default/ghost',
            report: report('2026-12-02T09:00:00Z'),
          }),
        })
      ).status,
    ).toBe(404);
    expect((await call('/snapshots')).status).toBe(400);
  });

  it('pulls from annotated components on demand', async () => {
    const { call, readUrl } = await start();
    const result = await (await call('/pull', { method: 'POST' })).json();
    expect(result).toMatchObject({ checked: 1, created: 1 });
    expect(readUrl).toHaveBeenCalledWith('https://x.test/c.json');
    const hist = await (
      await call('/snapshots?entityRef=component:default/annotated')
    ).json();
    expect(hist.snapshots[0].report.max).toBe(30);
    const again = await (await call('/pull', { method: 'POST' })).json();
    expect(again).toMatchObject({ created: 0, unchanged: 1 });
  });
});
