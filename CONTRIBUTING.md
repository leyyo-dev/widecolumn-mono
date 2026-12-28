# Contributing

Leyyo monorepo of wide-column databases (the leyyo `mon` rules). The base package
`@leyyo/widecolumn` lives in `workspaces/base`; every driver is `@leyyo/widecolumn-{role}` in
`workspaces/{role}`. The root `workspaces` field lists them in build order. The design and its
decisions are in `docs/design.md`, the later phases in `docs/todo.md` of leyyo/common-mono; `workspaces.md` lists the
drivers. The developer tools (version, commit, publish, banner) come from the global leyyo CLI
(`npm i -g @leyyo/cli-runner`); nothing a CI runs needs it.

## Dependencies

- `@leyyo/core` comes from the registry (leyyo/common-mono publishes it). It is a peer dependency
  of every package, and a dev dependency for its own tests.
- `@leyyo/widecolumn` is a peer dependency of every driver, linked with `"*"` as a dev dependency.
- The library of a driver is installed by that driver only, loaded when its connection opens
  (`await import(...)` in `open`, types with `import type`) and re-exported only from its `/sdk`
  entry (`cassandra`, `bigtable`, `azureTables` from `@leyyo/widecolumn-{driver}/sdk`), so
  importing the driver loads no library (`dsr.3.8`). An error of the library is therefore mapped
  without its classes: by its `name` (Cassandra's `DriverError` subclasses, Azure's `RestError`),
  never with `instanceof`.
- HBase sends HTTP through `@leyyo/http` (a peer dependency); the application attaches an
  http-client provider (`@leyyo/http-axios`). Its tests attach a fake REST server.
- Every driver has a config class (`Widecolumn{Driver}Config`, `WIDECOLUMN_{DRIVER}_*`), an
  on-demand section read only when a connection is configured with it (`dsr.3.6`); options given
  in code read none. The base package reads one key, `WIDECOLUMN_EAGER` (`WidecolumnConfig`), which
  wins over the `eager` of every connection.
- There is no `widecolumn-contracts` and no `widecolumn-types`.
- Inside this repository packages resolve to their source through the `@leyyo/widecolumn-mono`
  condition (tsconfig `customConditions`, Vitest `resolve.conditions`), in builds to `dist/`.

## Code

The code rules of leyyo/common-mono's `CONTRIBUTING.md` apply here as they are: English, JSDoc on
every export, `.ts` extensions in relative imports, `import type`, full strictness, no `any`,
standard TC39 decorators, `@leyyo/core` imported first.

- Wide-column databases are data sources (the leyyo `dsr` rule), not providers (`prv.6.1`): a
  driver `Widecolumn{Driver}` extends `WidecolumnBase`, its setup `WidecolumnSetup`
  (`.configure(...)`, `.native(...)`, `.attach()`); its config `Widecolumn{Driver}Config`
  (`WIDECOLUMN_{DRIVER}_*`) is on demand. `.attach()` adds the connection to the pool
  (`widecolumns.get(name)`, `main` by default, `@InjectWidecolumn`). `WidecolumnHost` checks the
  config of every connection at bootstrap and registers it with `connections` of `@leyyo/core`
  (its `direction`, `outbound`, and `$leyyo.isEager()`): an eager one opens at bootstrap, any
  other on its first call (`measure` of the base calls `connection.ensureOpen()`); all close at
  shutdown. A driver's `static defaultEager` is `false`; the memory database sets `true`.
- A driver reads its options (`this.resolved()`, `this.timeoutMs`) when it opens, never in its
  constructor: a config is read and checked at bootstrap, after the load, and the connection
  opens then (eager) or on its first call.
- The fields of a config class that say where and as whom a driver connects (URLs, contact
  points, projects, instances, keyspaces, namespaces, credentials) are `@Sealed()` (`dsr.9.1`):
  they never change while running; only the timeout stays open. Each driver's test lists its
  sealed fields.
- A driver that sets fields of its library's options warns about the same fields of
  `.native(...)` with `warnOverridden(library, keys)` of the base (`dsr.4.3`: the options win).
- A driver implements the row methods (`readRow`, `writeRow`, `removeRow`, `scanRows`), the table
  methods (`makeTable`, `removeTable`) and `check` for `ping`; the base checks the arguments,
  encodes and decodes the values and filters the cells. It maps the errors of its library to the
  error classes of `@leyyo/widecolumn` in `errorClassOf`, by code where the library gives one.
- A driver whose database keeps no key order (Cassandra) sets `hasScan` to `false`; the base
  refuses `scan`.
- Timestamps, versions and time to live (decision 16 of the design): a driver sets `hasTimestamps`,
  `hasVersions`, `hasCellTtl` and `hasFamilyTtl` for what its database has (all `false` in the
  base) and honours them in `makeTable` (`WidecolumnRawFamily`), `writeRow` / `writeRows`
  (`WidecolumnRawWrite`) and `readVersions`; the base checks the values and refuses a feature the
  driver lacks before calling it. A driver never gives a cell past its time to live or a version
  past the number its family keeps, also while its database still holds it (Bigtable).
- `WidecolumnHost` registers a non-critical health check per connection (`widecolumn-<name>`,
  running `ping()`) in `healthChecks` of `@leyyo/core`, and `widecolumnMetrics`
  (`widecolumn_operations_total{connection, op, result}`,
  `widecolumn_operation_duration_seconds{connection, op}`) creates its metrics through
  `metricFactory` of `@leyyo/core` at their first use, measured in the base for every driver;
  labels never hold a table, a key or a value (`inf.4.3`). The package never depends on
  `@leyyo/app-infra` (`inf.8.1`); it plugs into those contracts when the application imports it.
  Tests read them from the recorder of `testTool.infra()` (`infra: true` in the contract suite).
- Hooks (`docs/hooks.md` of leyyo/common-mono): `widecolumns.hook(...)` attaches a `WidecolumnHook`
  (`SourceHook` of `@leyyo/core`) or a transport to `widecolumnHooks` (`src/hooks.ts`, not exported).
  `WidecolumnBase.connect()` calls `sourceHookTool.opened(...)` after a successful open and `close()`
  calls `sourceHookTool.closed(...)`, so every driver and the memory implementation report;
  `widecolumns.$testReset()` forgets the hooks too.
- A connection's own hooks (`.hook(...)` of `WidecolumnSetup`, section 1.1 of `docs/hooks.md`)
  collect in a `HookSet` of that setup and travel like the library of `.native(...)`: the factory
  gets them as its last argument, every driver's constructor passes them to `WidecolumnBase`, and
  the base gives them as `own` to `sourceHookTool.opened(...)` / `closed(...)`. A new driver does
  the same. `widecolumns.hook(...)` takes `HookAddOptions` (`override`).
- Every package registers itself with `packageGuard` in `src/leyyo/guard.ts`, the first import of its
  `index.ts`.
- Error texts live in `src/assets/i18n/en.json` (the leyyo `txt` rule); a test checks them.

## Tests

- Vitest; tests live in each package's `test/` folder as `*.test.ts`, named by their id
  (`[widecolumn-t12] ...`, numbers from `commands/next-id.cjs` of leyyo/common-mono).
- `describe`/`test` are imported from `vitest` (never `it`); assertions use `node:assert`
  (`import { strict as assert } from 'node:assert'`), and `testMatch` of `@leyyo/core/testing`
  where it has no form (`same`, `like`, `error`, `anyOf`, `text`, `someOf`). Never Vitest's
  `expect`; ESLint asks for `test` and for an assertion in every test.
- Test runs are quiet: console output shows only for failing tests.
- The shared helpers come from `@leyyo/core/testing` (`testTool`: config sources, `codeOf`,
  `rejectionOf`, `flush`, a recording transport, `envOf` for the keys of a server suite) and
  `@leyyo/test/vitest` (`guardSuite` for every `guard.test.ts`, `dataSourceContractSuite` for the
  contract of the area in `workspaces/base/test/contract.test.ts`); they are dev dependencies of
  the root. The contract runs through the fake driver of the base (`test/fake.ts`); the pool's
  `$testReset` also forgets the health checks the host registered.
- Every driver runs the shared suite of `@leyyo/widecolumn-testing` (`widecolumnSuite`). The
  memory database (`WidecolumnMemory`) and HBase (on a fake REST server) run it always; the others
  when their own keys are set (`dsr.7.1`), and are skipped otherwise. Their values are in the
  "Env" blocks of the leyyo catalog (`test-containers/README.md` of leyyo/docker-compose; Azurite with
  its full connection string, `TableEndpoint=http://127.0.0.1:40002/devstoreaccount1`):
  | Keys                                                                                                     | Local container        |
  | -------------------------------------------------------------------------------------------------------- | ---------------------- |
  | `WIDECOLUMN_CASSANDRA_CONTACT_POINTS`, `_LOCAL_DATA_CENTER`, `_KEYSPACE` (created), `_USER`, `_PASSWORD` | `ly-scylla`            |
  | `WIDECOLUMN_BIGTABLE_API_ENDPOINT`, `_PROJECT_ID`, `_INSTANCE_ID`                                        | `ly-bigtable-emulator` |
  | `WIDECOLUMN_BIGTABLE_PROJECT_ID`, `_INSTANCE_ID` without an endpoint: Bigtable itself, with ADC          | none                   |
  | `WIDECOLUMN_HBASE_URL`, `_NAMESPACE`, `_USER`, `_PASSWORD`                                               | `ly-hbase` (amd64)     |
  | `WIDECOLUMN_AZURE_CONNECTION_STRING`                                                                     | `ly-azurite`           |
- A run against the real servers is recorded in `docs/real-runs.json`: every suite gated on a
  server's keys says what it runs against (`vitestKit.useRealRun(...)` of `@leyyo/test/vitest`,
  first in its `describe`). Record with a full run, the server keys set and `LEYYO_REAL_RUNS=1`
  (`LEYYO_REAL_RUNS=1 npm test`), never with a filter (`-t`, one file): the line counts the tests
  that ran. Without the switch nothing is written.

## Before committing

`npm run check` must pass. Packages version on their own: every commit raises the version of each
package it changes and leaves the others as they are. Stage the files (`git add`), then
`leyyo commit "<message>"` raises the build number of the changed packages when needed
(`leyyo bump minor -w <workspace>` and the like for a bigger step). The pre-commit hook
(`leyyo guard`) refuses a commit that leaves a changed package at its version in `HEAD` or moves the
version of a package that did not change.
