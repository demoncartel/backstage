import {
  analyzeComplexity,
  complexityLanguageOf,
  isGeneratedSource,
  isTestPath,
} from './complexity';

const byName = (fns: { name: string; complexity: number }[]) =>
  Object.fromEntries(fns.map(f => [f.name, f.complexity]));

describe('analyzeComplexity (C#)', () => {
  const source = `
using System;
#if DEBUG && TRACE
#endif
namespace Acme.Orders;

[ApiController]
public class OrderService : IOrderService, IDisposable
{
    private readonly int _x = 1;
    private string? _name;

    public OrderService(ILogger<OrderService> logger) : base(logger) { }

    public decimal Price(Order order)
    {
        if (order is null) throw new ArgumentNullException(nameof(order));
        var total = 0m;
        foreach (var line in order.Lines)
        {
            if (line.Qty > 0 && !line.Free)
                total += line.Price * line.Qty;
            else if (line.Free || line.Promo)
                continue;
        }
        var discount = order.Vip ? 0.1m : 0m;
        int? maybe = null;
        var name = order.Customer?.Name ?? "if (a && b) n/a";
        var lines = order.Lines.Where(l => l.Qty > 0 && l.Ok).ToList();
        try { Save(order); }
        catch (IOException) when (Retry) { }
        return total * (1 - discount);
    }

    public string Label(int? code) => code switch
    {
        1 => "one",
        2 or 3 => "few",
        _ => "many",
    };

    public bool IsBig => _x > 10 && _x < 100;

    public string Name
    {
        get { return _name ?? "x"; }
        set => _name = value;
    }

    private static int Helper<T>(T value) where T : class
    {
        string s = $"{(value == null ? "a" : "b")} and {{if}}";
        string v = @"C:\\path"" if (x) {";
        string r = """
            { if (a) }
            """;
        return s.Length;
    }

    public static Money operator +(Money a, Money b) { return a.Add(b); }
}
`;

  it('scores each method, accessor and expression-bodied member', () => {
    const fns = analyzeComplexity(source, 'C#');
    expect(byName(fns)).toEqual({
      'OrderService.OrderService': 1,
      // 1 + if + foreach + if + && + else-if + || + ternary + ?? + && (lambda)
      // + catch + when = 12
      'OrderService.Price': 12,
      // 1 + two non-discard switch arms
      'OrderService.Label': 3,
      'OrderService.IsBig': 2,
      'OrderService.Name.get': 2,
      'OrderService.Name.set': 1,
      // ternary inside the interpolated string is not counted
      'OrderService.Helper': 1,
      'OrderService.operator+': 1,
    });
  });

  it('reports line numbers', () => {
    const price = analyzeComplexity(source, 'C#').find(
      f => f.name === 'OrderService.Price',
    );
    expect(price?.line).toBe(15);
  });

  it('collects top-level statements', () => {
    const fns = analyzeComplexity(
      `var app = builder.Build();
if (app.Environment.IsDevelopment()) app.UseSwagger();
app.MapGet("/", (int x) => x > 0 ? "pos" : "neg");
app.Run();`,
      'C#',
    );
    expect(byName(fns)).toEqual({ '(anonymous)': 2, '(top level)': 2 });
  });

  it('handles local functions and nested types', () => {
    const fns = analyzeComplexity(
      `class Outer {
  class Inner {
    void Run() {
      int Local(int a) { return a > 0 ? a : -a; }
      for (var i = 0; i < 3; i++) Local(i);
    }
  }
}`,
      'C#',
    );
    expect(byName(fns)).toEqual({ 'Inner.Run': 2, 'Inner.Local': 2 });
  });
});

describe('analyzeComplexity (TypeScript)', () => {
  const source = `#!/usr/bin/env node
import { x } from 'y';

export function route(req: Request): string {
  if (!req.url) return '/';
  for (const p of req.parts) {
    switch (p.kind) {
      case 'a':
      case 'b':
        break;
      default:
        return p.kind === 'c' ? 'x' : 'y';
    }
  }
  const re = /if \\(x\\) { '/g;
  const s = \`template \${a ? 'b' : 'c'} if\`;
  const ratio = total / count / 2;
  return req.user?.name ?? 'anon';
}

export const handler = async (event: Event) => {
  const items = event.items.filter(i => i.ok || i.force);
  try {
    await run(items);
  } catch {
    return null;
  }
  return items.length > 0 ? items : undefined;
};

@Injectable()
export class Svc implements Thing {
  private x?: number;
  constructor(private readonly dep: Dep) {}
  async get<T>(id: string, opts?: Opts): Promise<T | undefined> {
    while (this.x && this.x > 0) {
      this.x--;
    }
    return undefined;
  }
  isOk = (v: number) => v > 1 && v < 5;
}

const double = (n: number) => n * 2;

const api = {
  list(filter?: string) {
    return filter ? items.filter(i => i.name === filter) : items;
  },
  remove: function (id) { if (id) del(id); },
};
`;

  it('scores functions, methods and named arrow functions', () => {
    const fns = analyzeComplexity(source, 'TypeScript');
    expect(byName(fns)).toEqual({
      // 1 + if + for + case + case + ternary + ??
      route: 7,
      // 1 + || (lambda) + catch + ternary
      handler: 4,
      'Svc.constructor': 1,
      'Svc.get': 3,
      'Svc.isOk': 2,
      double: 1,
      list: 2,
      remove: 2,
    });
  });

  it('is not confused by object types in return types and generics', () => {
    const fns = analyzeComplexity(
      `export function expand(
  value: string,
): { value: string; resolved: boolean } {
  for (let i = 0; i < 5; i++) {
    value = value.replace(/x/g, (w, n: string) => (n in map ? map[n] : w));
  }
  return { value, resolved: !value };
}
async function load(): Promise<{ a: string } | undefined> {
  return cache?.a ? cache : undefined;
}`,
      'TypeScript',
    );
    expect(byName(fns)).toEqual({ expand: 3, load: 2 });
  });

  it('ignores optional properties and parameters', () => {
    const fns = analyzeComplexity(
      `interface A { a?: string; b?(x?: number): void }
function f(a?: string, b?: number) { return a; }`,
      'TypeScript',
    );
    expect(byName(fns)).toEqual({ f: 1 });
  });

  it('counts JSX conditionals in components', () => {
    const fns = analyzeComplexity(
      `export function Card({ items, loading }: Props) {
  if (loading) return <Spinner />;
  return (
    <div className="card">
      {items.length > 0 && <List items={items} />}
      {items.length === 0 ? <Empty /> : null}
    </div>
  );
}`,
      'TypeScript',
    );
    expect(byName(fns)).toEqual({ Card: 4 });
  });
});

describe('file classification', () => {
  it('detects languages', () => {
    expect(complexityLanguageOf('src/A.cs')).toBe('C#');
    expect(complexityLanguageOf('src/a.tsx')).toBe('TypeScript');
    expect(complexityLanguageOf('src/a.mjs')).toBe('JavaScript');
    expect(complexityLanguageOf('src/a.csproj')).toBeUndefined();
  });

  it('detects tests', () => {
    expect(isTestPath('tests/Acme.Orders.Tests/OrderTests.cs')).toBe(true);
    expect(isTestPath('src/Acme.Orders.UnitTests/Foo.cs')).toBe(true);
    expect(isTestPath('src/Acme.IntegrationTests/Foo.cs')).toBe(true);
    expect(isTestPath('src/OrderServiceTests.cs')).toBe(true);
    expect(isTestPath('src/api.test.ts')).toBe(true);
    expect(isTestPath('src/__tests__/api.ts')).toBe(true);
    expect(isTestPath('src/Latest.cs')).toBe(false);
    expect(isTestPath('src/Contests/Contest.cs')).toBe(false);
    expect(isTestPath('src/Acme.Orders/OrderService.cs')).toBe(false);
  });

  it('detects generated code', () => {
    expect(isGeneratedSource('src/Foo.g.cs')).toBe(true);
    expect(isGeneratedSource('src/Form1.Designer.cs')).toBe(true);
    expect(isGeneratedSource('src/Data/Migrations/2024_Init.cs')).toBe(true);
    expect(isGeneratedSource('types/index.d.ts')).toBe(true);
    expect(isGeneratedSource('src/OrderService.cs')).toBe(false);
  });
});
