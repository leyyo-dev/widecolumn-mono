# Contributing

Leyyo monorepo of wide-column databases (the leyyo `mon` rules). The base package
`@leyyo/widecolumn` lives in `workspaces/base`; every driver is `@leyyo/widecolumn-{role}` in
`workspaces/{role}`. The root `workspaces` field lists them in build order. The design and its
decisions are in `docs/design.md`, the later phases in `docs/todo.md`; `workspaces.md` lists the
drivers. The developer tools (version, commit, publish, banner) come from the global leyyo CLI
(`npm i -g @leyyo/cli-runner`); nothing a CI runs needs it.

## Dependencies

- `@leyyo/core` comes from the registry (leyyo/common-mono publishes it). It is a peer dependency
  of every package, and a dev dependency for its own tests.
- `@leyyo/widecolumn` is a peer dependency of every driver, linked with `"*"` as a dev dependency.
- The library of a driver is installed by that driver only and re-exported from it (`cassandra`,
  `bigtable`, `azureTables`).
- HBase sends HTTP through `@leyyo/http` (a peer dependency); the application attaches an
  http-client provider (`@leyyo/http-axios`). Its tests attach a fake REST server.
- No package reads environment variables; the application passes the options.
- There is no `widecolumn-contracts` and no `widecolumn-types`.
- Inside this repository packages resolve to their source through the `@leyyo/widecolumn-mono`
  condition (tsconfig `customConditions`, Vitest `resolve.conditions`), in builds to `dist/`.

## Code

The code rules of leyyo/common-mono's `CONTRIBUTING.md` apply here as they are: English, JSDoc on
every export, `.ts` extensions in relative imports, `import type`, full strictness, no `any`,
standard TC39 decorators, `@leyyo/core` imported first.

- Wide-column databases are not providers (`prv.6.1`): a driver extends `WidecolumnDatabase`, its
  setup `WidecolumnSetup`; `.attach()` adds the connection to the pool (`widecolumns.get(name)`,
  `@InjectWidecolumn`), and `WidecolumnHost` opens and closes them with the lifecycle.
- A driver's own setup method (`.cassandra(...)`, `.bigtable(...)`) is required.
- A driver implements the row methods (`readRow`, `writeRow`, `removeRow`, `scanRows`), the table
  methods (`makeTable`, `removeTable`) and `check` for `ping`; the base checks the arguments,
  encodes and decodes the values and filters the cells. It maps the errors of its library to the
  error classes of `@leyyo/widecolumn` in `errorClassOf`, by code where the library gives one.
- A driver whose database keeps no key order (Cassandra) sets `hasScan` to `false`; the base
  refuses `scan`.
- When the application has imported `@leyyo/app-infra`, `WidecolumnHost` registers a non-critical
  health check per connection (`widecolumn-<name>`, running `ping()`); the package never loads it
  itself. `@leyyo/app-infra` is an optional peer dependency of the base. The host also attaches
  `widecolumnMetrics` (`widecolumn_operations_total{connection, op, result}`,
  `widecolumn_operation_duration_seconds{connection, op}`), measured in the base for every driver;
  labels never hold a table, a key or a value (`inf.4.3`).
- Every package registers itself with `packageGuard` in `src/guard.ts`, the first import of its
  `index.ts`.
- Error texts live in `src/assets/i18n/en.json` (the leyyo `txt` rule); a test checks them.

## Tests

- Vitest; tests live in each package's `test/` folder as `*.test.ts`, with hierarchical ids.
- Test runs are quiet: console output shows only for failing tests.
- Every driver runs the shared suite of `@leyyo/widecolumn/testing` (`widecolumnSuite`). The
  memory database and HBase (on a fake REST server) run it always; the others when their address
  is set, and are skipped otherwise:
  | Variable                                | Value                                                                                             |
  | --------------------------------------- | ------------------------------------------------------------------------------------------------- |
  | `CASSANDRA_URL`                         | `cassandra://user:password@host:9042/keyspace?dc=datacenter1`; the keyspace is created            |
  | `BIGTABLE_EMULATOR_URL`                 | `localhost:8086`, the emulator; any project and instance                                          |
  | `BIGTABLE_PROJECT`, `BIGTABLE_INSTANCE` | Bigtable itself, with Application Default Credentials                                             |
  | `HBASE_URL`                             | the REST server, `http://host:8080`                                                               |
  | `AZURE_TABLES_URL`                      | a connection string; for Azurite one with `TableEndpoint=http://localhost:10002/devstoreaccount1` |
- A local run, in throwaway containers (ScyllaDB needs far less memory than Cassandra):
  `docker run -d --rm -p 19042:9042 scylladb/scylla:6.2 --smp 1 --memory 400M --overprovisioned 1 --developer-mode 1`,
  `docker run -d --rm -p 18086:8086 gcr.io/google.com/cloudsdktool/google-cloud-cli:emulators gcloud beta emulators bigtable start --host-port=0.0.0.0:8086`,
  `docker run -d --rm -p 10002:10002 mcr.microsoft.com/azure-storage/azurite azurite-table --tableHost 0.0.0.0 --loose`
  and `docker run -d --rm --platform linux/amd64 -p 18095:8080 dajobe/hbase`, then
  `CASSANDRA_URL=cassandra://localhost:19042/leyyo BIGTABLE_EMULATOR_URL=localhost:18086 HBASE_URL=http://localhost:18095 AZURE_TABLES_URL='<Azurite connection string>' npm test`.

## Before committing

`npm run check` must pass. Every commit raises the version, the same in every workspace:
`leyyo commit "<message>"` raises the build number when needed. The pre-commit hook
(`leyyo guard`) refuses a commit whose version is not greater than the one in `HEAD`.
