# Cyclomatic complexity card

The **Cyclomatic complexity** card on a component's overview page shows how complex its methods are
and whether that is improving. It answers one question for teams adopting AI coding tools: _is our
code getting simpler or harder to follow?_

| Part                                                           | Package                                                                          |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Entity card (`EntityCyclomaticComplexityCard`)                 | `plugins/complexity`                                                             |
| Backend (storage, push endpoint, annotation puller, history)   | `plugins/complexity-backend`                                                     |
| Report schema, validator, converters, `complexity-convert` CLI | `plugins/complexity-common`                                                      |
| Pipeline examples (GitHub Actions, Azure DevOps, MSBuild)      | `plugins/complexity/examples`                                                    |
| Design decision                                                | [adr/0001-cyclomatic-complexity-card.md](adr/0001-cyclomatic-complexity-card.md) |

## What the card shows

- **Max** method complexity, coloured by band (up to 10 OK, 11 to 20 moderate, above 20 high).
- **Median**, and the number of methods **over 10** and **over 20**.
- The **top 5 hotspots**: complexity, method, file and line.
- A **trend** over the latest snapshots (max, and methods over 10), with the change from the first
  to the last. Lower is better.
- A **no data** state that says how to publish a report.

## How the data gets in

Backstage never builds or runs a customer's code. The customer's own pipeline measures complexity
with a free tool, converts the result to a small JSON report, and either pushes it to Backstage or
leaves it at a URL that Backstage reads.

```text
 customer pipeline                                   Backstage
 ─────────────────                                   ─────────
 dotnet build -p:ComplexityReport=true  (CA1502)
   └─ *.sarif ──► complexity-convert ──► report ──┬─ POST /api/complexity/reports   (push, recommended)
                                                  └─ file at a URL ◄── annotation, read every 6 h  (pull)
                                                                         │
                                                      complexity_snapshots table ──► card
```

### 1. Measure (in the pipeline)

Copy the files from `plugins/complexity/examples/dotnet` into the repo:

| File                      | Goes to                                   |
| ------------------------- | ----------------------------------------- |
| `Directory.Build.props`   | repo root (merge if you already have one) |
| `CodeMetricsConfig.txt`   | `tools/complexity/`                       |
| `complexity.globalconfig` | `tools/complexity/`                       |

Then build with `-p:ComplexityReport=true`. Normal builds are untouched. The built-in .NET analyzer
**CA1502** (MIT, part of the SDK) writes every method with complexity above 1 to a SARIF file in each
project's `obj` folder. Use `--no-incremental`: an up-to-date project is not recompiled, so it writes
no SARIF.

Also copy the converter into `tools/complexity/`, keeping this layout:

```text
tools/complexity/bin/complexity-convert.mjs      from plugins/complexity-common/bin/
tools/complexity/src/convert.ts                  from plugins/complexity-common/src/
tools/complexity/src/types.ts                    from plugins/complexity-common/src/
```

It needs Node 24 and nothing else (no `npm install`). Set `NODE_NO_WARNINGS=1` to silence a module
type notice.

**Windows agents that want every method measured** can use `Microsoft.CodeAnalysis.Metrics`
instead (`dotnet add package Microsoft.CodeAnalysis.Metrics`, then `msbuild /t:Metrics`). It is MIT,
but `Metrics.exe` is a .NET Framework program, so it does not run on Linux agents. Give the
`*.Metrics.xml` files to `complexity-convert` in place of the SARIF files. That is the only case where
the median is the true median over all methods.

### 2. Publish (push, recommended)

1. In Backstage's `app-config.yaml` (or `app-config.production.yaml`), add a static token for
   pipelines. Keep the value in an environment variable, never in the file:

   ```yaml
   backend:
     auth:
       externalAccess:
         - type: static
           options:
             token: ${COMPLEXITY_PUSH_TOKEN}
             subject: complexity-pipelines
           accessRestrictions:
             - plugin: complexity
   ```

   Generate the token with `node -p 'require("crypto").randomBytes(24).toString("base64")'`.

2. Store the same value as a secret in the pipeline, and add the publish step from
   `examples/pipelines/github-actions.yml` or `examples/pipelines/azure-pipelines.yml`.

The token can only call the complexity plugin. Pushing the same snapshot twice is harmless: a report
with the same `generatedAt` for the same component is ignored.

### 2b. Publish (pull, no token)

If a pipeline can leave `complexity.json` somewhere Backstage can read, add an annotation to the
component's `catalog-info.yaml`:

```yaml
metadata:
  annotations:
    demoncartel.io/complexity-source: https://github.com/acme/shop/blob/main/.quality/complexity.json
```

Backstage reads the URL every 6 hours (`complexity.schedule`) using its URL reader, so GitHub and
Azure DevOps URLs use the integrations you already configured, and other hosts must be listed in
`backend.reading.allow`. Only `http(s)` URLs are read. A new snapshot is stored only when the file's
`generatedAt` changes, so history builds up one snapshot per change that Backstage sees. For a full
history, push.

Run `complexity-convert` without `--entity-ref` to write the plain report for this route.

## The report

One small JSON document per snapshot (`plugins/complexity-common/src/types.ts`):

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-12-02T09:00:00.000Z",
  "commit": "c41e8b09aa",
  "branch": "main",
  "tool": { "name": "roslyn-ca1502", "version": "10.0.100" },
  "basis": "methods-above-1",
  "methodCount": 58,
  "max": 24,
  "median": 3.5,
  "over10": 6,
  "over20": 2,
  "hotspots": [
    {
      "symbol": "Authorise",
      "complexity": 24,
      "file": "src/Payments/PaymentProcessor.cs",
      "line": 88
    }
  ]
}
```

`basis` is `methods-above-1` for CA1502 (it does not report methods with complexity 1, so the median and
method count cover complex methods only) or `all-methods` for Metrics.exe. The card says so when it
applies. `hotspots` holds at most 10 methods. CA1502 reports a method's bare name (no type), so the
file and line identify it.

Reports are validated on arrival (`parseComplexityReport`): wrong shape, unknown fields' values,
oversized strings and impossible counts are rejected with a 400.

## Settings

```yaml
complexity:
  schedule:
    {
      frequency: { hours: 6 },
      timeout: { minutes: 10 },
      initialDelay: { minutes: 2 },
    }
  retention: 90 # snapshots kept per component
```

Limit which components show the card with a filter, for example only services:

```yaml
app:
  extensions:
    - entity-card:complexity/cyclomatic-complexity:
        config:
          filter: kind:component,type:service
```

## Limits

- C# only today (CA1502 and Metrics.exe). Other languages need another converter that produces the
  same report; Lizard (MIT) is a candidate for JavaScript, TypeScript and Python.
- Cyclomatic complexity counts decision paths. Splitting one method into many keeps the total the same
  and lowers the max, so read the max and the count over 10 together, and the trend over a few weeks.
- CA1502 messages are parsed in English. A non-English SDK is not supported (the converter warns).
- The card shows history from the first snapshot Backstage receives. It cannot back-fill.
