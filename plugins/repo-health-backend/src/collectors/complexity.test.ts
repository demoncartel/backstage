import { mockServices } from '@backstage/backend-test-utils';
import { ScmIntegrations } from '@backstage/integration';
import { gzipSync } from 'zlib';
import type { RepoHealthReport } from '@internal/backstage-plugin-repo-health-common';
import { GithubRepoReader } from '../sources/github';
import { extractTarGz } from '../sources/tar';
import { createComplexityCollector } from './complexity';
import type { RepoFiles } from './types';

/** Minimal ustar writer; long paths get a PAX header like GitHub's archives. */
function tar(entries: Record<string, string>): Buffer {
  const blocks: Buffer[] = [];
  const header = (name: string, size: number, type: string) => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0);
    h.write('0000644\0', 100);
    h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
    h.write(type, 156);
    h.write('ustar\u000000', 257);
    h.fill(' ', 148, 156);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    return h;
  };
  const data = (body: Buffer) => {
    blocks.push(body, Buffer.alloc((512 - (body.length % 512)) % 512));
  };
  blocks.push(header('pax_global_header', 52, 'g'));
  data(Buffer.from('52 comment=0123456789abcdef0123456789abcdef01234567\n'));
  for (const [name, text] of Object.entries(entries)) {
    const body = Buffer.from(text);
    if (name.length > 100) {
      const rec = ` path=${name}\n`;
      let len = rec.length;
      len += String(len + String(len).length).length;
      const pax = Buffer.from(`${len}${rec}`);
      blocks.push(header('PaxHeader', pax.length, 'x'));
      data(pax);
    }
    blocks.push(header(name, body.length, '0'));
    data(body);
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

const ROOT = 'o-svc-abc1234';
const longDir = `src/${'Deeply.Nested.Namespace/'.repeat(5)}`;
const repoFiles: Record<string, string> = {
  'src/Api/OrderService.cs': `class OrderService {
  public int Score(int a, int b) {
    if (a > 0 && b > 0) return 1;
    foreach (var x in Items) { if (x.Ok) return 2; }
    return a > b ? 3 : 4;
  }
  public int Simple() => 1;
}`,
  [`${longDir}Deep.cs`]: `class Deep { void Run() { if (a) {} } }`,
  'src/Api/Obj/Generated.g.cs': `class G { void X() { if (a) {} if (b) {} } }`,
  'tests/Api.Tests/OrderServiceTests.cs': `class T { void A() { if (a) {} if (b) {} if (c) {} } }`,
  'web/src/app.ts': `export function main(x?: number) { return x ?? 0; }`,
  'README.md': '# hello',
};

function fakeGithub(archive: Buffer): typeof fetch {
  return async input => {
    const url = String(input);
    if (url.endsWith('/repos/o/svc')) {
      return new Response(JSON.stringify({ default_branch: 'main' }));
    }
    if (url.includes('/git/trees/')) {
      return new Response(
        JSON.stringify({
          tree: Object.keys(repoFiles).map(path => ({ path, type: 'blob' })),
        }),
      );
    }
    if (url.endsWith('/tarball/main')) {
      return new Response(new Uint8Array(archive), {
        headers: { 'content-length': String(archive.length) },
      });
    }
    return new Response('not found', { status: 404 });
  };
}

function emptyReport(): RepoHealthReport {
  return {
    entityRef: 'component:default/svc',
    repo: 'o/svc',
    path: '',
    ref: 'main',
    scannedAt: '',
    durationMs: 0,
    warnings: [],
  };
}

async function collect(files: RepoFiles, options = {}) {
  const report = emptyReport();
  await createComplexityCollector(options).collect({
    entity: { apiVersion: 'v1', kind: 'Component', metadata: { name: 'svc' } },
    files,
    report,
    logger: mockServices.logger.mock(),
    now: new Date(),
    warn: m => report.warnings.push(m),
  });
  return report;
}

const archive = tar(
  Object.fromEntries(
    Object.entries(repoFiles).map(([p, t]) => [`${ROOT}/${p}`, t]),
  ),
);

const reader = new GithubRepoReader(
  ScmIntegrations.fromConfig(
    mockServices.rootConfig({
      data: { integrations: { github: [{ host: 'github.com', token: 't' }] } },
    }),
  ),
  fakeGithub(archive),
);

describe('extractTarGz', () => {
  it('keeps only selected files and resolves PAX long paths', async () => {
    const seen: string[] = [];
    const { files, truncated } = await extractTarGz([archive], {
      select: p => {
        seen.push(p);
        return p.endsWith('.cs');
      },
      maxCompressedBytes: 1e6,
      maxFiles: 100,
    });
    expect(truncated).toBe(false);
    expect(seen).toContain(`${ROOT}/${longDir}Deep.cs`);
    expect(seen).not.toContain('pax_global_header');
    expect([...files.keys()].sort()).toEqual(
      [
        `${ROOT}/${longDir}Deep.cs`,
        `${ROOT}/src/Api/Obj/Generated.g.cs`,
        `${ROOT}/src/Api/OrderService.cs`,
        `${ROOT}/tests/Api.Tests/OrderServiceTests.cs`,
      ].sort(),
    );
    expect(files.get(`${ROOT}/src/Api/OrderService.cs`)).toBe(
      repoFiles['src/Api/OrderService.cs'],
    );
  });

  it('stops at the file limit and rejects oversized archives', async () => {
    const limited = await extractTarGz([archive], {
      select: () => true,
      maxCompressedBytes: 1e6,
      maxFiles: 2,
    });
    expect(limited).toMatchObject({ truncated: true });
    expect(limited.files.size).toBe(2);
    await expect(
      extractTarGz([archive], {
        select: () => true,
        maxCompressedBytes: 10,
        maxFiles: 100,
      }),
    ).rejects.toThrow(/over 0 MB/);
  });
});

describe('complexity collector', () => {
  it('measures source from the repository archive', async () => {
    const files = await reader.open(
      { host: 'github.com', owner: 'o', repo: 'svc', path: '' },
      { maxFiles: 0 }, // archive download does not use the per-file budget
    );
    const report = await collect(files);
    expect(report.warnings).toEqual([]);
    expect(report.complexity).toEqual({
      languages: [
        { language: 'C#', files: 2, functions: 3 },
        { language: 'TypeScript', files: 1, functions: 1 },
      ],
      files: 3,
      functions: 4,
      // Score 6, Simple 1, Deep.Run 2, main 2
      total: 11,
      average: 2.8,
      max: 6,
      bands: { simple: 4, moderate: 0, complex: 0, untestable: 0 },
      hotspots: [
        {
          file: 'src/Api/OrderService.cs',
          name: 'OrderService.Score',
          line: 2,
          complexity: 6,
          url: 'https://github.com/o/svc/blob/main/src/Api/OrderService.cs#L2',
        },
        expect.objectContaining({ name: 'Deep.Run', complexity: 2 }),
        expect.objectContaining({ name: 'main', complexity: 2 }),
        expect.objectContaining({ name: 'OrderService.Simple' }),
      ],
      testsExcluded: true,
      partial: false,
    });
  });

  it('can include tests and limit to a sub-directory', async () => {
    const files = await reader.open(
      { host: 'github.com', owner: 'o', repo: 'svc', path: 'tests' },
      { maxFiles: 0 },
    );
    const report = await collect(files, { includeTests: true });
    expect(report.complexity).toMatchObject({
      files: 1,
      functions: 1,
      max: 4,
      testsExcluded: false,
    });
  });

  it('warns instead of failing when the archive is too large', async () => {
    const files = await reader.open(
      { host: 'github.com', owner: 'o', repo: 'svc', path: '' },
      { maxFiles: 0 },
    );
    const report = await collect(files, { maxArchiveBytes: 10 });
    expect(report.complexity).toBeUndefined();
    expect(report.warnings[0]).toMatch(/^Complexity not measured: .*limit/);
  });

  it('falls back to per-file reads and skips repos without source', async () => {
    const memory = (f: Record<string, string>): RepoFiles => ({
      paths: Object.keys(f),
      truncated: false,
      read: async p => f[p],
    });
    expect(
      (await collect(memory({ 'a.js': 'function f(a) { return a || 1; }' })))
        .complexity,
    ).toMatchObject({ functions: 1, max: 2, average: 2 });
    expect(
      (await collect(memory({ 'README.md': '' }))).complexity,
    ).toBeUndefined();
  });
});
