# ADR 0001: Cyclomatic complexity card for Backstage

- **Status:** Proposed (in a draft pull request)
- **Date:** 2026-12-02
- **Deciders:** Tony, Rob
- **Related:** estate-radar ADR 0002, "Code quality measures and trends, with and without AI"

## Context

demoncartel sells Backstage-based developer portals. Teams adopting AI coding tools want to see code
quality trending the right way. Cyclomatic complexity is one of the measures in estate-radar's
proposal (measure 6, "complexity hotspots") and the easiest to explain. We want it on the component
page in Backstage, as a card.

Constraints from demoncartel: only free, permissively licensed software (Apache-2.0, MIT, BSD), no paid
services, no copyleft, no commercial plugins, because Tony and Rob may resell the result. Original
code only. Backstage must not execute customer code.

## Options for getting the data in

| Option                                              | How it works                                                                                       | For                                                                          | Against                                                                                                |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **A. Annotation and a JSON file only**              | Pipeline commits or uploads `complexity.json`; the annotation points at it; the card fetches it    | Simplest. Nothing to store.                                                  | No trend, because the file holds one snapshot. A CI job that commits to the repo for history is noisy. |
| **B. Backend with storage, push from the pipeline** | Pipeline POSTs a report with a service token; the backend stores snapshots; the card reads history | Trend for free. Small payload. Works with any CI. Nothing runs in Backstage. | Needs a token and a Backstage that CI can reach.                                                       |
| **C. Read from the estate-radar API**               | estate-radar's planned probe publishes `quality-report.json`; the card asks estate-radar           | One source of truth if a customer runs both products.                        | Needs estate-radar, which is Azure DevOps-first and not built yet. Couples two separate products.      |
| **D. Run the metrics tool inside Backstage**        | Backend clones and builds                                                                          | No pipeline change                                                           | Executes customer code in the portal. Rejected, the same reason as in estate-radar ADR 0001.           |

## Decision

**B, with A as a zero-token fallback.** One backend plugin stores snapshots in the Backstage database.
Two things feed it through the same validation: a pipeline push (recommended, gives full history) and a
scheduled read of the `demoncartel.io/complexity-source` annotation URL (A). The card only ever reads
the stored history. C stays a documented later option: the report is a small summary that estate-radar's
probe could produce or ingest, but we have not checked that against a built probe.

### The report is a summary, computed in the pipeline

The converter reduces the tool output to max, median, counts over 10 and 20, and the 10 worst methods.
That keeps the payload under a kilobyte, makes history cheap, and means Backstage never receives source
code. The cost is that thresholds are fixed at 10 and 20 in schema version 1. A change needs a new
schema version.

### Data source: CA1502 first

| Tool                                       | Licence (checked from the package) | Runs on                                     | Gives                                                 |
| ------------------------------------------ | ---------------------------------- | ------------------------------------------- | ----------------------------------------------------- |
| Built-in analyzer CA1502 (in the .NET SDK) | MIT                                | Linux, macOS, Windows                       | Methods with complexity above the threshold, as SARIF |
| `Microsoft.CodeAnalysis.Metrics` 5.6.0     | MIT (NuGet `license` expression)   | Windows only (.NET Framework `Metrics.exe`) | Every method, as XML                                  |

CA1502 is the primary source because it needs nothing beyond the SDK and works on any build agent.
With its threshold set to 1 it reports every method above 1, which is all the card needs for max,
counts and hotspots. It cannot report methods of complexity 1, so the median covers complex methods
only. The report records this as `basis: methods-above-1` and the card says so. `Metrics.exe` is
supported for teams on Windows agents that want the true median.

We checked on the box that CA1502 with a threshold of 1 reports complexity 2 and above and omits 1,
and that the SARIF location and message hold what the converter reads.

### Converter language: TypeScript

The converter is TypeScript, in the same package as the schema and validator. The backend validates
with the same code that the converter's tests use, so the two cannot drift. It runs in a pipeline with
Node 24 alone: Node strips the types, so there is no build and no `npm install`, and the file has no
runtime imports. A C# tool would fit .NET shops better but would add a project to ship and version,
and the validator would need a second implementation. The cost of TypeScript is that a pipeline needs
Node. Hosted GitHub and Azure DevOps agents have it.

## Consequences

- Backstage gets a small backend plugin, one table (`complexity_snapshots`) and a service token for
  pipelines.
- Customers add three small files and two pipeline steps per repository.
- Cognitive complexity is out of scope, for the licence reason in estate-radar ADR 0002.
- C# only for now. The report schema is language-neutral, so another converter (for example Lizard,
  MIT, for JavaScript and Python) can feed the same card.
- Complexity can be gamed by splitting methods. The card shows max and count over 10 together, and a
  trend, not a score or a target.

## Open questions

1. Should thresholds (10 and 20) be configurable per customer? That means a schema change.
2. Should the push endpoint accept a repository slug and look up the component, so a pipeline does not
   hard-code the entity ref?
3. Do we want the estate-wide "worst components" page next, or leave estate-level views to estate-radar?
4. Should the card be hidden for components without the annotation or any snapshot, rather than showing
   the no-data message?
