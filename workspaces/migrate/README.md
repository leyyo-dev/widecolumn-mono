<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                 ░██       ░██                              ░██
                           ░██                              ░██
░██    ░██    ░██░██ ░████████ ░███████  ░███████  ░███████ ░██░██    ░██░█████████████ ░████████
░██    ░██    ░██░██░██    ░██░██    ░██░██    ░██░██    ░██░██░██    ░██░██   ░██   ░██░██    ░██
 ░██  ░████  ░██ ░██░██    ░██░█████████░██       ░██    ░██░██░██    ░██░██   ░██   ░██░██    ░██
  ░██░██ ░██░██  ░██░██   ░███░██       ░██    ░██░██    ░██░██░██   ░███░██   ░██   ░██░██    ░██
   ░███   ░███   ░██ ░█████░██ ░███████  ░███████  ░███████ ░██ ░█████░██░██   ░██   ░██░██    ░██

               ░██                            ░██
                                              ░██
░█████████████ ░██ ░████████░██░████░██████░████████░███████
░██   ░██   ░██░██░██    ░██░███         ░██  ░██  ░██    ░██
░██   ░██   ░██░██░██    ░██░██     ░███████  ░██  ░█████████
░██   ░██   ░██░██░██   ░███░██    ░██   ░██  ░██  ░██
░██   ░██   ░██░██ ░█████░██░██     ░█████░██  ░████░███████
                         ░██
                   ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 widecolumn
🟩 cassandra
🟩 database
🟩 migration
🟩 seed
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/widecolumn-migrate

Versioned schema changes (migrations) and starting data (seeds) of the wide column connections of
`@leyyo/widecolumn` (Cassandra and ScyllaDB, Bigtable, HBase, Azure Tables), on the shared engine of
`@leyyo/migrate`: forward only, each step once, recorded in a history table of the connection.

## Steps

Every database takes steps in code; Cassandra also takes CQL files.

```text
src/assets/migrations/cassandra/{connection}/V{version}__{name}.cql
src/assets/seeds/cassandra/{connection}/{environment}/S{version}__{name}.cql

src/assets/migrations/cassandra/main/V001__rides.cql
```

```ts
import { widecolumnMigrations, widecolumnSeeds } from '@leyyo/widecolumn-migrate';

widecolumnMigrations.define({
  connection: 'main',
  version: 2,
  name: 'rides-table',
  up: async (db) => {
    await db.createTable('rides', ['ride', 'battery']);
  },
});
```

- **Tables and indexes.** A step makes what the database has: `createTable(table, families)` on
  every database; on Cassandra a CQL file makes tables, secondary indexes and materialized views
  (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`). Bigtable, HBase and Azure Tables
  have no secondary indexes: the row key is the index.
- **CQL files.** Statements are cut at the `;` that ends each, outside quotes, `$$` strings and
  comments; a `BEGIN BATCH ... APPLY BATCH` is one statement. They run through `execute` of
  `@leyyo/widecolumn-cassandra`, one after another, with a SHA-256 checksum: a file changed after it
  ran stops the run. A CQL file of another database is not read.
- **History.** `leyyo_migrations` on each connection (family `step`), made when
  missing: one row, `history`, a cell per step (`migration:3`) with its name, checksum, time and
  duration.
- **One pod.** `migrateLock` of `@leyyo/migrate` holds the run: the lock `migrate:<tech>/<name>`
  in the lock store the application attaches, `LockRecords.create().configure({ store: 'main' }).attach()` of
  `@leyyo/lock-records` or `LockCache.create().configure({ cache: 'main' }).attach()` of `@leyyo/lock-cache` on Redis
  (2026-12-02; a lease cell of the history table before, judged by the clocks of the pods). It is judged by the
  clock of the lock store, renewed every 20 seconds (a lease lasts 60) and freed at the end.
  Another pod waits up to 5 minutes, then fails with `MigrateLockTimeoutError`; the lock of a pod
  that died is taken once its lease ends. A lock lost before a step (`MigrateLeaseLostError`)
  stops the run. A run without a lock store stops with a developer error that names what to attach.
- **No transaction.** A failing step may leave part of its work done (and not recorded): write
  steps that may run again (`createTable`, `IF NOT EXISTS`).

## Running

| How                               | What                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------- |
| `leyyo run widecolumn.migrate`    | the migrations of every attached connection that has some (`leyyo migrate widecolumn`) |
| `leyyo run widecolumn.seed`       | the seeds of `DEPLOY_ENV`                                                              |
| `... --cassandra`                 | only the Cassandra connection `main`; `--<tech> [name]` may repeat                     |
| `WIDECOLUMN_MIGRATE_ON_START`     | migrations at start (`leyyo start --migrate`), off by default                          |
| `WIDECOLUMN_SEED_ON_START`        | seeds at start (`leyyo start --seed`), off by default                                  |
| `WIDECOLUMN_MIGRATE_SHOULD_CHECK` | with `WIDECOLUMN_MIGRATE_ON_START` off, a check of the history at start, on by default |
| `widecolumnMigrate.migrate()`     | the same from code; `.seed(...)`                                                       |

At start the migrations and seeds open only the connections they have steps for: a connection that
is not eager (`@leyyo/widecolumn`, "When a connection opens") and has no migration or seed stays
closed and opens on its first call later.

A connection attached after the migrations of the start ran gets its steps in the same start: one
attached inside a bootstrap hook is migrated (or checked) and seeded at the end of bootstrap, before
the ready stage; one attached inside a ready hook at `verify`, before the application counts as
running; its migrations always before its seeds, and a failing step stops the start
(widecolumn-t199).

An optional connection (`.optional()`) that is down at start stops nothing: the other connections
get their steps, a warning is logged, and its own run when it is back, the migrations before the
seeds, retried until they succeed (widecolumn-t201). A required one that is down stops the start
(widecolumn-t202). A missing lock store stops the start also while
the optional one is down (widecolumn-t203).

A connection attached while the application runs gets nothing by itself, since no start is left to
fail, and a developer warning says so once per connection: `leyyo.widecolumn.migrate.late.source`,
with `skipped` (`migrations`, `seeds`), a `hint` and a `fix`; nothing is opened or run for it. Call
`await widecolumnMigrate.migrate(['--<tech>', name])` (and `widecolumnMigrate.seed(...)`) after the
attach (widecolumn-t200).

Where the migrations do not run at start (`WIDECOLUMN_MIGRATE_ON_START` off, and not a task),
`WidecolumnMigrateHost` checks them instead (`WIDECOLUMN_MIGRATE_SHOULD_CHECK`, on by default;
`widecolumnMigrate.check()` from code): it reads the history of every connection that has migrations without
the lock, its row of `leyyo_migrations`; a missing table, which the database refuses to read (`WidecolumnQueryError`), reads as empty, and logs the warning `The history has steps the code does not` (with `versions`
and the code's `latest`) when the history holds a step the code lacks, so a pod of an older image
says its schema is ahead of it (widecolumn-t170 in memory, widecolumn-t132 on ScyllaDB). It never creates the history: a missing one reads as
empty. A history that cannot be read is logged at `debug`. The check opens such a connection at
start, as the migrations would; turn it off where a connection must stay closed until its first call.

## Testing

In tests the lock takes the memory store of `@leyyo/lock`: `locks.attachMemory()`
before, `locks.$testReset()` after each test.
