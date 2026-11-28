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
- **History.** `leyyo_migrations` on each connection (families `step` and `lease`), made when
  missing: one row, `history`, a cell per step (`migration:3`) with its name, checksum, time and
  duration.
- **One pod.** A lease cell (`lease:state`, the holder and its time) taken and renewed with
  `putIf` and given up with `deleteIf` of `@leyyo/widecolumn`, atomic on every database. Another pod
  waits up to 5 minutes (`MigrateLockTimeoutError`); the lease of a pod that died is taken over
  once its time is up. Its time is the clock of the pod that wrote it.
- **No transaction.** A failing step may leave part of its work done (and not recorded): write
  steps that may run again (`createTable`, `IF NOT EXISTS`).

## Running

| How                            | What                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------- |
| `leyyo run widecolumn.migrate` | the migrations of every attached connection that has some (`leyyo migrate widecolumn`) |
| `leyyo run widecolumn.seed`    | the seeds of `DEPLOY_ENV`                                                              |
| `... --cassandra`              | only the Cassandra connection `main`; `--<tech> [name]` may repeat                     |
| `WIDECOLUMN_MIGRATE_ON_START`  | migrations at start (`leyyo start --migrate`), off by default                          |
| `WIDECOLUMN_SEED_ON_START`     | seeds at start (`leyyo start --seed`), off by default                                  |
| `widecolumnMigrate.migrate()`  | the same from code; `.seed(...)`                                                       |

At start the migrations and seeds open only the connections they have steps for: a connection that
is not eager (`@leyyo/widecolumn`, "When a connection opens") and has no migration or seed stays
closed and opens on its first call later.
