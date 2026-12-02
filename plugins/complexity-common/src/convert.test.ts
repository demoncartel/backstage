import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  convertMetricsXml,
  convertSarif,
  extractFromMetricsXml,
  extractFromSarif,
  isGeneratedPath,
  median,
  summarise,
  toRelativePath,
} from './convert';
import { parseComplexityReport } from './validate';

const fixture = (name: string) =>
  readFileSync(join(__dirname, '__fixtures__', name), 'utf8');

const at = '2026-12-02T09:00:00.000Z';

describe('toRelativePath', () => {
  it('handles file URIs, Windows paths and a root', () => {
    expect(
      toRelativePath(
        'file:///home/runner/w/shop/src/A.cs',
        '/home/runner/w/shop',
      ),
    ).toBe('src/A.cs');
    expect(
      toRelativePath('file:///C:/agent/s/src/A%20b.cs', 'C:\\agent\\s'),
    ).toBe('src/A b.cs');
    expect(toRelativePath('C:\\agent\\s\\src\\A.cs', 'c:/agent/s')).toBe(
      'src/A.cs',
    );
    expect(toRelativePath('/other/A.cs', '/home/x')).toBe('/other/A.cs');
    expect(toRelativePath(undefined)).toBeUndefined();
  });

  it('does not strip a root that is only a name prefix', () => {
    expect(toRelativePath('/srv/shop-old/A.cs', '/srv/shop')).toBe(
      '/srv/shop-old/A.cs',
    );
  });
});

describe('isGeneratedPath', () => {
  it.each([
    ['src/obj/Debug/net10.0/X.cs', true],
    ['src/Foo.g.cs', true],
    ['src/Foo.designer.cs', true],
    ['src/Orders/Foo.cs', false],
    ['src/objective/Foo.cs', false],
    [undefined, false],
  ])('%s -> %s', (path, expected) => {
    expect(isGeneratedPath(path as string | undefined)).toBe(expected);
  });
});

describe('median', () => {
  it('works for empty, odd and even lists', () => {
    expect(median([])).toBe(0);
    expect(median([1, 2, 9])).toBe(2);
    expect(median([1, 2, 3, 10])).toBe(2.5);
  });
});

describe('summarise', () => {
  const meta = {
    tool: 'roslyn-ca1502' as const,
    basis: 'methods-above-1' as const,
    generatedAt: at,
  };

  it('computes max, median, thresholds and ordered hotspots', () => {
    const methods = [3, 11, 20, 21, 5, 40].map((c, i) => ({
      symbol: `M${i}`,
      complexity: c,
      file: 'a.cs',
      line: i + 1,
    }));
    const r = summarise(methods, meta);
    expect(r.methodCount).toBe(6);
    expect(r.max).toBe(40);
    expect(r.median).toBe(15.5);
    expect(r.over10).toBe(4); // 11, 20, 21, 40
    expect(r.over20).toBe(2); // 21, 40
    expect(r.hotspots.map(h => h.complexity)).toEqual([40, 21, 20, 11, 5, 3]);
  });

  it('keeps at most 10 hotspots and breaks ties by file then line', () => {
    const methods = Array.from({ length: 15 }, (_, i) => ({
      symbol: `M${i}`,
      complexity: 7,
      file: i % 2 ? 'b.cs' : 'a.cs',
      line: 100 - i,
    }));
    const r = summarise(methods, meta);
    expect(r.hotspots).toHaveLength(10);
    expect(r.hotspots[0].file).toBe('a.cs');
    expect(r.hotspots[0].line).toBeLessThan(r.hotspots[1].line!);
  });

  it('is deterministic and does not mutate its input', () => {
    const methods = [
      { symbol: 'B', complexity: 2 },
      { symbol: 'A', complexity: 9 },
    ];
    const copy = JSON.stringify(methods);
    expect(summarise(methods, meta)).toEqual(
      summarise([...methods].reverse(), meta),
    );
    expect(JSON.stringify(methods)).toBe(copy);
  });

  it('gives a valid zero report for no methods', () => {
    const r = summarise([], meta);
    expect(r).toMatchObject({ methodCount: 0, max: 0, median: 0, over10: 0 });
    expect(parseComplexityReport(r).ok).toBe(true);
  });
});

describe('SARIF (CA1502)', () => {
  const sarif = JSON.parse(fixture('real-ca1502.sarif'));

  it('reads real compiler output', () => {
    const { methods, warnings } = extractFromSarif(
      sarif,
      '/home/runner/work/shop/shop',
    );
    expect(warnings).toEqual([]);
    expect(methods.map(m => [m.symbol, m.complexity, m.file])).toEqual([
      ['Two', 2, 'src/Shop.Orders/Class1.cs'],
      ['Branchy', 8, 'src/Shop.Orders/Class1.cs'],
    ]);
    expect(methods[1].line).toBe(5);
  });

  it('converts to a valid report marked methods-above-1', () => {
    const { report } = convertSarif([sarif, sarif], {
      generatedAt: at,
      commit: 'abc123',
      rootDir: '/home/runner/work/shop/shop',
    });
    // The same SARIF twice (multi-target build) must not double count.
    expect(report).toMatchObject({
      schemaVersion: 1,
      basis: 'methods-above-1',
      tool: { name: 'roslyn-ca1502' },
      commit: 'abc123',
      methodCount: 2,
      max: 8,
      median: 5,
      over10: 0,
    });
    expect(parseComplexityReport(report).ok).toBe(true);
  });

  it('warns when there are no CA1502 results at all', () => {
    const { warnings } = extractFromSarif({ runs: [{ results: [] }] });
    expect(warnings[0]).toMatch(/No CA1502 results/);
  });

  it('warns on messages it cannot read and rejects non-SARIF', () => {
    const odd = {
      runs: [
        { results: [{ ruleId: 'CA1502', message: { text: 'zu komplex' } }] },
      ],
    };
    expect(extractFromSarif(odd).warnings.join()).toMatch(
      /1 CA1502 result\(s\) skipped/,
    );
    expect(extractFromSarif({}).warnings[0]).toMatch(/not a SARIF/);
  });

  it('ignores other rules and generated files', () => {
    const doc = {
      runs: [
        {
          results: [
            {
              ruleId: 'CA1822',
              message: { text: "'X' has a cyclomatic complexity of '99'" },
            },
            {
              ruleId: 'CA1502',
              message: { text: "'G' has a cyclomatic complexity of '30'." },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: 'file:///r/obj/G.cs' },
                  },
                },
              ],
            },
            {
              ruleId: 'CA1502',
              message: { text: "'Real' has a cyclomatic complexity of '12'." },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: 'file:///r/src/Real.cs' },
                    region: { startLine: 3 },
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    const { methods } = extractFromSarif(doc, '/r');
    expect(methods).toEqual([
      { symbol: 'Real', complexity: 12, file: 'src/Real.cs', line: 3 },
    ]);
  });
});

describe('Metrics.exe XML', () => {
  const xml = fixture('metrics.xml');

  it('reads method-level complexity only, with unescaped names', () => {
    const { methods } = extractFromMetricsXml(xml, 'C:\\agent\\_work\\1\\s');
    const place = methods.find(m => m.symbol.includes('Place'))!;
    expect(place).toEqual({
      symbol: 'Result<Order> OrderService.Place(int id)',
      complexity: 24,
      file: 'src/Shop.Orders/OrderService.cs',
      line: 12,
    });
    // assembly/namespace/type totals (61) are not methods; obj/ is skipped
    expect(methods.map(m => m.complexity).sort((a, b) => a - b)).toEqual([
      1, 1, 2, 12, 24,
    ]);
  });

  it('converts to a valid all-methods report', () => {
    const { report, warnings } = convertMetricsXml([xml], {
      generatedAt: at,
      rootDir: 'C:\\agent\\_work\\1\\s',
      toolVersion: '5.6.0',
    });
    expect(warnings).toEqual([]);
    expect(report).toMatchObject({
      basis: 'all-methods',
      tool: { name: 'microsoft-codeanalysis-metrics', version: '5.6.0' },
      methodCount: 5,
      max: 24,
      median: 2,
      over10: 2,
      over20: 1,
    });
    expect(report.hotspots[0]).toMatchObject({ complexity: 24, line: 12 });
    expect(parseComplexityReport(report).ok).toBe(true);
  });

  it('rejects other XML and tolerates comments', () => {
    expect(extractFromMetricsXml('<x/>').warnings[0]).toMatch(
      /not a Microsoft/,
    );
    const withComment = xml.replace(
      '<Targets>',
      '<!-- <Method Name="x"> --><Targets>',
    );
    expect(extractFromMetricsXml(withComment).methods).toHaveLength(5);
  });

  it('skips a method that has no complexity value', () => {
    const doc =
      '<CodeMetricsReport><Method Name="a" File="a.cs" Line="1"><Metrics></Metrics></Method></CodeMetricsReport>';
    const { methods, warnings } = extractFromMetricsXml(doc);
    expect(methods).toEqual([]);
    expect(warnings.join()).toMatch(/no CyclomaticComplexity value/);
  });
});
