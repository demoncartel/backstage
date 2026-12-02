# Cyclomatic complexity (frontend)

An entity card, `EntityCyclomaticComplexityCard`, for the new Backstage frontend system. It shows max
and median method complexity, methods over 10 and 20, the top 5 hotspots and a trend over recent
snapshots, or a "No complexity data yet" message with instructions.

It reads from the `complexity` backend plugin (`@internal/backstage-plugin-complexity-backend`).
Full guide: [docs/cyclomatic-complexity.md](../../docs/cyclomatic-complexity.md).

## Install

1. Add the plugins (already done in this repo):

   ```sh
   yarn --cwd packages/app add @internal/backstage-plugin-complexity
   yarn --cwd packages/backend add @internal/backstage-plugin-complexity-backend
   ```

2. Backend, in `packages/backend/src/index.ts`:

   ```ts
   backend.add(import('@internal/backstage-plugin-complexity-backend'));
   ```

3. Frontend: with `app.packages: all` in `app-config.yaml` the card is discovered and appears on every
   Component overview. Otherwise add the plugin to `createApp({ features: [...] })`:

   ```ts
   import complexityPlugin from '@internal/backstage-plugin-complexity';
   ```

   To show it only on some components, filter it in `app-config.yaml`:

   ```yaml
   app:
     extensions:
       - entity-card:complexity/cyclomatic-complexity:
           config:
             filter: kind:component,type:service
   ```

4. Get data in: see [the guide](../../docs/cyclomatic-complexity.md) and `examples/`.

## Develop

```sh
yarn workspace @internal/backstage-plugin-complexity test
```

Sample data for tests and screenshots is in `src/__fixtures__/snapshots.ts`. It is invented.

## Dependencies

No third-party dependencies beyond those already in this repo: `@backstage/*` (Apache-2.0) and
`@material-ui/core` (MIT). Test only: `@testing-library/react` and `@testing-library/jest-dom` (MIT).
