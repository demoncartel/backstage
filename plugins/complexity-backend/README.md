# Cyclomatic complexity (backend)

Stores cyclomatic complexity reports and serves their history to the entity card.
Guide: [docs/cyclomatic-complexity.md](../../docs/cyclomatic-complexity.md).

| Route                                         | Who                          | What                                                                                              |
| --------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------- |
| `POST /api/complexity/reports`                | service token (pipelines)    | `{ entityRef, report }`. Validates, checks the entity exists, stores. 201 new, 200 already had it |
| `GET /api/complexity/snapshots?entityRef=...` | signed-in users and services | Latest snapshots (default 30, max 90), oldest first                                               |
| `POST /api/complexity/pull`                   | users and services           | Read the `demoncartel.io/complexity-source` URLs now                                              |

A scheduled task does the same pull every 6 hours. The backend never runs or builds customer code; it
reads a small JSON file or accepts a POST.

Config: see `config.d.ts` (`complexity.schedule`, `complexity.retention`). Storage is a
`complexity_snapshots` table through the Backstage database (SQLite or Postgres).

Dev: `yarn start` in this folder runs a standalone backend with a mock catalog.

Dependencies: all already in this repo, `@backstage/*` (Apache-2.0), `express` (MIT),
`express-promise-router` (MIT), `knex` (MIT).
