# Cyclomatic complexity (common)

The report schema (`types.ts`), a validator (`parseComplexityReport`) and pure converters from
CA1502 SARIF and `Microsoft.CodeAnalysis.Metrics` XML (`convert.ts`). Also the `complexity-convert`
command that pipelines run (`bin/complexity-convert.mjs`, Node 24, no install).

```sh
node bin/complexity-convert.mjs --out complexity.json --root . --commit "$SHA" a.sarif b.sarif
node bin/complexity-convert.mjs --out push.json --entity-ref component:default/shop a.sarif
```

`convert.ts` has no I/O, no clock and no runtime imports, so it is easy to test and Node can run it
directly. Guide: [docs/cyclomatic-complexity.md](../../docs/cyclomatic-complexity.md).

No dependencies.
