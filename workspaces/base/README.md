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
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 widecolumn
🟩 database
🟩 nosql

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/widecolumn

The wide-column base of the Leyyo platform for Node.js. A driver (`@leyyo/widecolumn-cassandra`,
`@leyyo/widecolumn-bigtable`, ...) creates a named connection; this package gives every connection
the same setup, the same row methods and the same errors, and puts them into the lifecycle and DI.

```ts
import { Injectable } from '@leyyo/core';
import { InjectWidecolumn, type WidecolumnDatabase } from '@leyyo/widecolumn';
import { BigtableDatabase } from '@leyyo/widecolumn-bigtable';

BigtableDatabase.create('profiles')
  .widecolumn({ timeoutMs: 5_000 }) // the same for every driver; optional
  .bigtable({ projectId, instanceId }) // the driver's own options; required
  .attach(); // opens at bootstrap, closes at shutdown

@Injectable()
class ProfileService {
  @InjectWidecolumn('profiles') accessor db!: WidecolumnDatabase;

  async rename(userId: string, name: string): Promise<void> {
    await this.db.put('users', userId, { profile: { name } });
  }

  async nameOf(userId: string): Promise<string | undefined> {
    const row = await this.db.find('users', userId, { columns: ['profile:name'] });
    return row?.cells['profile']?.['name'];
  }
}
```

| Member                                                     | What it does                                                                |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| `createTable(table, families)`, `dropTable(table)`         | creates a table when it is missing, drops one when it exists                |
| `put(table, key, cells)`                                   | writes cells (`{ family: { qualifier: value } }`), atomic per row           |
| `find(table, key, { columns?, as? })`                      | the row, or `undefined`; values as text, or bytes with `as: 'bytes'`        |
| `delete(table, key, columns?)`                             | the row, or its families (`profile`) and columns (`profile:name`)           |
| `scan(table, { prefix?, start?, end?, limit?, columns? })` | rows in key order, `limit` 100 by default; refused where `hasScan` is false |
| `ping()`                                                   | the health check                                                            |
| `native`, `mapError(e, op?)`                               | the library's client, and its errors mapped to the classes below            |
| `widecolumns.get(name?)`, `widecolumns.get(Class, name?)`  | the connection of a name, typed by its class                                |

Errors: `WidecolumnUnavailableError` and `WidecolumnAuthenticationError` (503),
`WidecolumnQuotaError` (429), `WidecolumnQueryError` and `WidecolumnDatabaseError` for anything
else. The original error is the cause.

## Health and metrics

When the application has imported `@leyyo/app-infra`, `WidecolumnHost` gives every connection a
non-critical health check, `widecolumn-<name>` (`ping()`), and `widecolumnMetrics` measures the
operations on the metrics endpoint:

| Metric                                  | Labels                       |
| --------------------------------------- | ---------------------------- |
| `widecolumn_operations_total`           | `connection`, `op`, `result` |
| `widecolumn_operation_duration_seconds` | `connection`, `op`           |

`op` is `connect`, `create-table`, `drop-table`, `find`, `put`, `delete`, `scan` or `ping` (the
health check); `result` is `ok`, `not-found` (a `find` without a row) or `error`. They are measured
in the base, so every driver has them. The labels never hold a table, a key or a value. Without
`@leyyo/app-infra` nothing is measured.

## Testing without a server

The memory database of the base (the leyyo rule `prv.6.8`) keeps tables in memory, sorts rows by
the UTF-8 bytes of their keys like Bigtable and HBase, and refuses an unknown table or family:

```ts
import { MemoryWidecolumnDatabase } from '@leyyo/widecolumn/testing';

MemoryWidecolumnDatabase.create('profiles').memory({}).attach();
```

`@leyyo/widecolumn/testing` also has `widecolumnSuite`, the tests every driver passes; it runs
against the memory database on every test run.
