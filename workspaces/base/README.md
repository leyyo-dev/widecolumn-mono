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
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/widecolumn

The wide-column base of the Leyyo platform for Node.js. A driver (`@leyyo/widecolumn-cassandra`,
`@leyyo/widecolumn-bigtable`, ...) creates a named connection; this package gives every connection
the same setup, the same row methods and the same errors, and puts them into the lifecycle and DI.

```ts
import { Injectable } from '@leyyo/core';
import { InjectWidecolumn, type WidecolumnBase } from '@leyyo/widecolumn';
import { WIDECOLUMN_BIGTABLE_CONFIG, WidecolumnBigtable } from '@leyyo/widecolumn-bigtable';

WidecolumnBigtable.create('profiles') // `main` without a name
  .configure(WIDECOLUMN_BIGTABLE_CONFIG) // WIDECOLUMN_BIGTABLE_PROFILES_*, or the options themselves
  .attach(); // opens on its first call (at bootstrap when eager), closes at shutdown

@Injectable()
class ProfileService {
  @InjectWidecolumn('profiles')
  accessor db!: WidecolumnBase;

  async rename(userId: string, name: string): Promise<void> {
    await this.db.put('users', userId, { profile: { name } });
  }

  async nameOf(userId: string): Promise<string | undefined> {
    const row = await this.db.find('users', userId, { columns: ['profile:name'] });
    return row?.cells['profile']?.['name'];
  }
}
```

Every driver follows the leyyo `dsr` rule: `.configure(...)` takes the options (`timeoutMs` and
the driver's own) or the driver's config, read and checked at bootstrap; `.native(...)` takes the library's own
options. A config is on demand: importing a driver makes no key required. The shared limits have
defaults (`WIDECOLUMN_LIMIT_DEFAULTS`, `0` turns each off): `timeoutMs` 5 minutes per operation
(Cassandra and HBase keep their library's own bound when it is missing) and `maxScanRows` 100 000,
the most rows one scan reads: a larger `limit` is lowered to it (`g:pag.2.7`), with a warning
logged once per connection (widecolumn-t84, widecolumn-t85). A connection that fails to close at
shutdown is logged as a warning.

| Member                                                             | What it does                                                                                                                                                                                                                |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createTable(table, families)`, `dropTable(table)`                 | creates a table when it is missing, drops one when it exists; a family is a name, or `{ name, maxVersions?, ttlSeconds? }` (see "Timestamps, versions and time to live")                                                    |
| `put(table, key, cells, { timestampMs?, ttlSeconds? }?)`           | writes cells (`{ family: { qualifier: value } }`), atomic per row                                                                                                                                                           |
| `findVersions(table, key, { columns?, as?, maxVersions? })`        | the versions of each cell with their timestamps, the newest first, or `undefined`; refused where `hasTimestamps` is false                                                                                                   |
| `find(table, key, { columns?, as? })`                              | the row, or `undefined`; values as text, or bytes with `as: 'bytes'`                                                                                                                                                        |
| `findMany(table, keys, { columns?, as? })`                         | the rows by key in a `Map`, missing ones left out; one call on Bigtable and Cassandra (`IN`), one read per key at once elsewhere; at most `MAX_FIND_MANY_KEYS` (1000)                                                       |
| `putMany(table, [{ key, cells }], { timestampMs?, ttlSeconds? }?)` | many rows in one call on Bigtable (`MutateRows`) and HBase (a cell set of many rows), one `put` per row at once elsewhere; each row atomic, the rows not one transaction; at most `MAX_PUT_MANY_ROWS` (1000), each key once |
| `delete(table, key, columns?)`                                     | the row, or its families (`profile`) and columns (`profile:name`)                                                                                                                                                           |
| `putIf(table, key, check, cells)`                                  | writes the cells only while one cell holds a value (or is missing), atomically; `true` when written                                                                                                                         |
| `deleteIf(table, key, check, columns?)`                            | deletes only while one cell holds a value, atomically; `true` when deleted                                                                                                                                                  |
| `increment(table, key, column, by?)`                               | adds `by` (1 by default) to a counter cell atomically, from 0 when missing; the new value as a `bigint`                                                                                                                     |
| `scan(table, { prefix?, start?, end?, after?, limit?, columns? })` | rows in key order, `limit` 100 by default, at most `maxScanRows`; `after` (the last key of the page before, excluded) reads the next page, with `prefix` or `end`; refused where `hasScan` is false                         |
| `stream(table, { ...scan options })`                               | every row of the range as an async iterable, `limit` rows a page, one `scan` per page after the last key; leaving the loop reads no further page; not a snapshot                                                            |
| `ping()`                                                           | the health check                                                                                                                                                                                                            |
| `native`, `mapError(e, op?)`                                       | the library's client, and its errors mapped to the classes below                                                                                                                                                            |
| `widecolumns.get(name?)`, `widecolumns.get(Class, name?)`          | the connection of a name, typed by its class                                                                                                                                                                                |

Errors: `WidecolumnUnavailableError` (503: the server cannot be reached, the connection broke),
`WidecolumnTimeoutError` (504: one operation timed out or was given up), `WidecolumnQuotaError`
(429: the server throttled it), `WidecolumnAuthenticationError` (500: refused credentials or a
missing right, a setup problem), `WidecolumnQueryError` and `WidecolumnDatabaseError` for
anything else. The original error is the cause.

## Hooks

The application attaches hooks that are told when a connection opens and closes (`docs/hooks.md`
of leyyo/common-mono):

```ts
widecolumns.hook({ opened: (e) => registry.add(e), closed: (e) => registry.remove(e) }); // a WidecolumnHook
widecolumns.hook(httpHookTransport(client), { digestKey: { id: 'k1', secret } }); // or a transport
```

- `opened` (channel `widecolumn.opened`), after a connection opened: `area` (`widecolumn`), `tech`, `name`,
  the driver class, how `.configure(...)` was given (and the config's FQN, prefix and key sources),
  the resolved options in `fields`, `omitted`, `hasNative` and `openedAt`. A `@Secret()` field of
  the driver's config goes out as an HMAC-SHA256 digest with the `digestKey`, never in clear;
  without a key it is left out and named in `omitted`, as objects only code gives are
  (widecolumn-t109, widecolumn-t110).
- `closed` (channel `widecolumn.closed`), after it closed: `area`, `tech`, `name`, `closedAt` and
  `openMs`.
- Hooks run after the work, never awaited by it; a failing hook is logged and dropped
  (widecolumn-t156, test-t32). Nothing is built while no hook is attached. Only the application
  attaches (`attachGuard`). Memory connections report too.

A hook is attached at three levels (section 1.1 of `docs/hooks.md` in leyyo/common-mono):

| Level             | Call                                                            | Reaches               |
| ----------------- | --------------------------------------------------------------- | --------------------- |
| every data source | `sourceHooks.hook(h, { override? })` of `@leyyo/core`           | every connection      |
| the area          | `widecolumns.hook(h, { override? })`                            | every wide-column one |
| one connection    | `WidecolumnCassandra.create('profiles').configure(...).hook(h)` | that connection only  |

A connection without hooks of its own sends to every default (every data source, then the area).
One with hooks of its own sends only to them; a default attached with `override: true` takes its
events anyway, and its own hooks are skipped then. `.hook(...)` is the one setup method that may be
called several times; each call adds a hook.

## When a connection opens

A wide-column database only answers the calls of the driver (its `direction` is `outbound`), so a
connection opens on its first call (`find`, `put`, `scan`, `createTable`, `execute` of Cassandra,
...), not at bootstrap. Until then its driver has loaded no library and made no connection;
concurrent first calls share one open.

- `WidecolumnHost` reads and checks the config of every attached connection at bootstrap, opened
  or not: a missing or wrong key stops the start.
- A connection may be attached later than that: inside a bootstrap or a ready hook of the
  application (a driver chosen by the config, loaded with `await import(...)`), or while the
  application runs. `WidecolumnHost` takes it in as it is attached, nothing to declare: its first
  call opens it, it has its health check and closes at shutdown. During the start its config is
  checked and an eager one opened before the application runs, so a wrong key or an unreachable
  server still stops the start (the `ready` or `verify` hook `WidecolumnHost.connectLate`); while
  the application runs such a failure is logged as an error and the call fails (widecolumn-t195 …
  widecolumn-t197). `@OnBootstrap({ before: [WidecolumnHost] })` is not needed for it (it works
  too). The module of `@leyyo/widecolumn` (or a driver) must be imported before `lifecycle.start()`,
  as for every class with hooks: a host first loaded by an `import()` inside a hook never joins the
  start.
- A config reference the driver cannot read is a developer error with core's keys, the same in every
  area: `leyyo.core.config.no-config` when the setup is built (`.attach()`, or the start for a setup
  that is not attached) and the driver has no config, so it takes options only, or its config is not
  a `@Config` class (for a name other than `main`); `leyyo.core.config.wrong-config` when the
  options are read at start and the reference names another driver's config. Both carry `area`
  (`widecolumn`) and `name` (the connection) in their params; `wrong-config` adds `expected` and
  `actual`, the two config classes.
- A wrong secret or a server that is down shows on the first call, which fails with the mapped
  error of the open; a required connection tries to open again on its next call.
- The health check of an optional connection that has not opened yet is `UP` with
  `connection: idle`, so readiness does not wait for it. A required one (the default) is opened by
  its check, so a server that is down reads `DOWN` before the first call.
- `.native` before the open throws the developer error `leyyo.widecolumn.not-open`: await
  `connection.connect()` first, read it after a call, or make the connection eager.
- The memory database (`WidecolumnMemory`) opens nothing real and loads no library, so it opens at
  bootstrap by default; `eager: false` leaves it for its first call too.
- The migrations and seeds of `@leyyo/widecolumn-migrate` that run at start open only the
  connections they have steps for.

An eager connection opens at bootstrap; a required one that cannot open stops the start. Whether
a connection is eager, the first that is set wins:

| Where                                                                                                    | Reaches                                     |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `WIDECOLUMN_EAGER` (`WidecolumnConfig`, `WIDECOLUMN_CONFIG`)                                             | every wide-column connection of the process |
| `eager` of its options: `.configure({ eager })`, or `WIDECOLUMN_{DRIVER}_EAGER` when it reads its config | that connection                             |
| the driver's default (`static defaultEager`)                                                             | off; on for the memory database             |

`WIDECOLUMN_EAGER=true` makes operations open every connection at start without a code change;
`WIDECOLUMN_EAGER=false` leaves every one, the memory database too, for its first call. A
connection named other than `main` reads its own key, `WIDECOLUMN_{DRIVER}_{NAME}_EAGER`
(`WIDECOLUMN_CASSANDRA_PROFILES_EAGER`). `connection.$leyyo.isEager()` tells what was decided.

### Connection scope

`connectionScope` of the options (`WidecolumnOptions`, a `WidecolumnConnectionScope`) says how long
the client lives: `process` (the default) opens it once (at bootstrap when a connection is eager,
else on its first call) and shares it with every call until shutdown, so `native` is one object for
the process. `request` is for runtimes that forbid reusing a socket across requests (Cloudflare
Workers): one client per request, so `native` belongs to the request that reads it and is never
kept in a field or across requests. `connection.connectionScope` tells the scope, once the config
is loaded for a connection that reads its config.

- It is given in code only (`.configure({ connectionScope })`): no driver config reads it, since it
  follows the runtime, not the deployment.
- Every driver runs `process` only today, `WidecolumnMemory` included. `request` on one is the
  developer error `leyyo.widecolumn.unsupported-scope`, never ignored: at `.attach()` for options in
  code, or at start when a driver turns the values of its config into options that ask for it
  (widecolumn-t139). A driver that runs per request adds `request` to its `connectionScopes`.
- A request connection never opens at start: `eager: true` with it is the developer error
  `leyyo.widecolumn.eager-request` at `.attach()`, and so is `WIDECOLUMN_EAGER=true` at start; the
  default eagerness of a driver (the memory database's) is ignored under `request`
  (widecolumn-t140).

## Optional connections

Every connection is required: an eager one that cannot open at bootstrap stops the start, and one
that opens on its first call fails that call. A connection the application can run without says
so where it is defined:

```ts
WidecolumnBigtable.named('events').configure(EVENTS_CONFIG).optional();
```

When it cannot open, it is logged once as down (`connections` of `@leyyo/core`) and tried again
in the background; its operations fail at once with `WidecolumnUnavailableError` until it is
back, logged once too. An operation that fails with `WidecolumnUnavailableError` marks it down
the same way; the other classes fail that call only. Its health check shows
`required: false`, and `usedBy` lists the classes that inject it (`@InjectWidecolumn`).

## Health and metrics

`WidecolumnHost` registers a non-critical health check per connection, `widecolumn-<name>`
(`ping()`), in `healthChecks` of `@leyyo/core`, and `widecolumnMetrics` measures the operations
through `metricFactory` of `@leyyo/core`, creating its metrics at their first use:

| Metric                                  | Labels                       |
| --------------------------------------- | ---------------------------- |
| `widecolumn_operations_total`           | `connection`, `op`, `result` |
| `widecolumn_operation_duration_seconds` | `connection`, `op`           |

`op` is `connect`, `create-table`, `drop-table`, `find`, `put`, `delete`, `scan` or `ping` (the
health check); `result` is `ok`, `not-found` (a `find` without a row) or `error`. They are measured
in the base, so every driver has them. The labels never hold a table, a key or a value
(widecolumn-t94).

The package never depends on `@leyyo/app-infra`: when the application imports it, it plugs
itself into these contracts, runs the checks and serves the metrics; without it nothing is checked
or measured (widecolumn-t157, test-t41). A test plugs the recorder of `testTool.infra()`
(`@leyyo/core/testing`) instead.

## Testing without a server

The memory database of the base (the leyyo rule `prv.6.8`) keeps tables in memory, sorts rows by
the UTF-8 bytes of their keys like Bigtable and HBase, and refuses an unknown table or family. It
has timestamps, versions and both kinds of time to live, so code written for any driver runs on it:

```ts
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';

WidecolumnMemory.named('profiles').configure({});
```

`@leyyo/widecolumn-testing` also has `widecolumnSuite`, the tests every driver passes; it runs
against the memory database on every test run.

<!-- lists:start -->

## Environment variables

| Key                | Type                 | Default    | Secret | Aliases |
| ------------------ | -------------------- | ---------- | ------ | ------- |
| `WIDECOLUMN_EAGER` | boolean \| undefined | (optional) |        |         |

`WidecolumnConfig` (`WIDECOLUMN_CONFIG`): `true` opens every wide-column connection at start, `false` leaves every one for its first call; it wins over the `eager` of each connection.

## Errors

The error classes the package defines.

| Error                           | Status | Extends                   | Message                                                                                 |
| ------------------------------- | ------ | ------------------------- | --------------------------------------------------------------------------------------- |
| `WidecolumnAuthenticationError` | 500    | `BaseError`               | Wide-column database {{connection}} refused the credentials or a right ({{op}})         |
| `WidecolumnDatabaseError`       | 500    | `BaseError`               | Wide-column database {{connection}} failed ({{op}})                                     |
| `WidecolumnQueryError`          | 500    | `BaseError`               | Wide-column database {{connection}} could not run the operation ({{op}})                |
| `WidecolumnQuotaError`          | 429    | `TooManyRequestsError`    | Wide-column database {{connection}} refused the operation: a limit was reached ({{op}}) |
| `WidecolumnTimeoutError`        | 504    | `GatewayTimeoutError`     | Wide-column database {{connection}} did not finish the operation in time ({{op}})       |
| `WidecolumnUnavailableError`    | 503    | `ServiceUnavailableError` | Wide-column database {{connection}} is unavailable ({{op}})                             |

## Counters

`increment(table, key, column, by = 1)` adds `by` (a safe integer, negative to count down) to one
cell, `family:qualifier`, atomically, and gives the new value as a `bigint`; a missing cell counts
from 0 (widecolumn-t165). Increments at once all count (widecolumn-t166). The cell holds a signed
64-bit big-endian integer, the form of Bigtable's `ReadModifyWriteRow` and HBase's longs; read it
with `as: 'bytes'` and `widecolumnCounter.decode(...)`.

```ts
import { widecolumnCounter } from '@leyyo/widecolumn';

const visits = await db.increment('pages', 'home', 'stats:visits');
const row = await db.find('pages', 'home', { columns: ['stats:visits'], as: 'bytes' });
widecolumnCounter.decode(row!.cells.stats!.visits!); // the same as visits
```

| Database                               | How                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Bigtable                               | `ReadModifyWriteRow` in the database                                                             |
| Cassandra, HBase, Azure Tables, memory | the cell is read and written back with `putIf` on the value read, again while another writer won |

- A cell that holds something else than 8 bytes, or a sum out of the 64-bit range, is
  `WidecolumnQueryError` (widecolumn-t167); a column without a qualifier is
  `leyyo.widecolumn.invalid-check`, a `by` that is no safe integer
  `leyyo.widecolumn.invalid-increment` (widecolumn-t168).
- Where the cell is read and written back, a writer that loses `MAX_INCREMENT_ATTEMPTS` (50) times
  in a row gets `WidecolumnTimeoutError`; a counter written by very many processes at once belongs
  on Bigtable, or in a counter table of Cassandra through `execute`.
- The metrics count it as the operation `increment`.

## Timestamps, versions and time to live

A cell has a timestamp; a family may keep several versions of a cell and may expire its cells, and
one write may expire its own. The databases differ, so a connection says what it has, and the rest
is refused with a `DeveloperError` that names the fix, never left out silently (widecolumn-t178):

| Flag            | Allows                                           | memory | Cassandra | Bigtable | HBase | Azure Tables |
| --------------- | ------------------------------------------------ | ------ | --------- | -------- | ----- | ------------ |
| `hasTimestamps` | `timestampMs` of `put`/`putMany`, `findVersions` | yes    | yes       | yes      | yes   | no           |
| `hasVersions`   | `maxVersions` above 1 of a family                | yes    | no        | yes      | yes   | no           |
| `hasCellTtl`    | `ttlSeconds` of `put`/`putMany`                  | yes    | yes       | no       | no    | no           |
| `hasFamilyTtl`  | `ttlSeconds` of a family                         | yes    | no        | yes      | yes   | no           |

```ts
await db.createTable('bikes', [
  'profile',
  { name: 'position', maxVersions: 3, ttlSeconds: 2_592_000 },
]);
await db.put('bikes', 'bike-7', { position: { at: '41.01,28.97' } }, { timestampMs: measuredAt });

const row = await db.findVersions('bikes', 'bike-7', { columns: ['position'] });
row?.cells['position']?.['at']; // [{ value: '41.01,28.97', timestampMs: measuredAt }, ...] the newest first

if (db.hasCellTtl) {
  await db.put('codes', rideId, { unlock: { code } }, { ttlSeconds: 3600 });
}
```

- `timestampMs` is milliseconds since the epoch, a whole number from 1; without it the write gets
  the time of the write. The newest timestamp is the value `find` gives: a write with an older one
  never replaces it (widecolumn-t173), and a timestamp in the future hides later writes without one
  until then. Take the timestamps of a table from one source: all from the callers, or none.
- `findVersions` gives at most `maxVersions` of a cell, every version the family keeps without it
  (widecolumn-t174); a database of one version (Cassandra) gives that one with its timestamp
  (widecolumn-t172). It reads one row.
- `ttlSeconds` is whole seconds from 1 to `MAX_TTL_SECONDS` (20 years); `0` is refused, since the
  databases read it in opposite ways: leave it out for no limit (widecolumn-t177). A family's time
  counts from the timestamp of each cell (widecolumn-t176), a write's from the moment of the write
  (widecolumn-t175). A cell past its time is never read, also while the database still holds it
  (Bigtable collects its garbage later; widecolumn-t180).
- A table that exists keeps the versions and the time to live it has; `createTable` changes none.
- Never give a `timestampMs` in the future to a cell that `putIf` or a plain `put` writes later: a
  read takes the newest cell, so on HBase and Cassandra the later write stays unseen until that time
  has come, although it was applied. On Bigtable `putIf` removes such versions of the cells it writes
  (widecolumn-t207).
- `putIf`, `deleteIf` and `increment` take no timestamp and no time to live. A delete removes every
  version (on Cassandra a cell with a later timestamp than the delete stays).
- The metrics count `findVersions` as the operation `find-versions`.

## Conditional writes

`putIf` and `deleteIf` take a check of one cell, `{ column: 'family:qualifier', value }`, its value
now or `undefined` when it must be missing, and write or delete only while it holds, atomically on
every database: two processes that read the same value never both write (widecolumn-t56,
widecolumn-t59). They are for locks, leases and first values across processes (the lease of
`@leyyo/widecolumn-migrate`).

```ts
const isMine = await db.putIf(
  'locks',
  'nightly-report',
  { column: 'lock:holder', value: undefined },
  {
    lock: { holder: 'pod-7', until: String(Date.now() + 60_000) },
  },
);
```

| Database     | How                                                                                |
| ------------ | ---------------------------------------------------------------------------------- |
| Cassandra    | a lightweight transaction (`IF value = ?`, `IF value = null`) in one batch per row |
| Bigtable     | `checkAndMutateRow`: a filter on the latest cell, mutations on match or no match   |
| HBase        | the REST server's check-and-put and check-and-delete (a `304` when it differs)     |
| Azure Tables | the ETag of the checked cell's entity: `If-Match`, or a create for a missing cell  |
| memory       | in the process                                                                     |

- A check of a missing cell writes that cell (it is among the cells); HBase and Azure Tables can
  check a missing cell only so (`leyyo.widecolumn.invalid-check` otherwise).
- On HBase an empty value counts as missing. On Azure Tables a write of more cells than one
  transaction holds (100) is decided once, but a reader may see it half done.

## Developer error codes

The codes of the `DeveloperError`s the package throws: a mistake in the code or its setup, never a runtime failure.

| Code                                 | Message                                                                                                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `leyyo.widecolumn.duplicate-key`     | putMany got the key \<row.key> twice                                                                                                                           |
| `leyyo.widecolumn.duplicate-name`    | A wide-column connection of this name is already attached                                                                                                      |
| `leyyo.widecolumn.eager-request`     | \<driver> (\<name>) opens a client per request and cannot open at start (\<given>)                                                                             |
| `leyyo.widecolumn.invalid-check`     | A conditional write names one cell (`family:qualifier`); a check of a missing cell writes that cell                                                            |
| `leyyo.widecolumn.invalid-column`    | A column is a family (`profile`) or a family and a qualifier (`profile:name`)                                                                                  |
| `leyyo.widecolumn.invalid-family`    | A wide-column table needs at least one column family / The family \<next.name> is given twice with different settings / A column family has a name without `:` |
| `leyyo.widecolumn.invalid-increment` | by is not an integer                                                                                                                                           |
| `leyyo.widecolumn.invalid-key`       | A row key is not empty                                                                                                                                         |
| `leyyo.widecolumn.invalid-limit`     | The limit of a scan is a positive integer                                                                                                                      |
| `leyyo.widecolumn.invalid-name`      | A wide-column connection name is kebab-case                                                                                                                    |
| `leyyo.widecolumn.invalid-option`    | A limit of a wide-column connection is a whole number from 0 to its maximum                                                                                    |
| `leyyo.widecolumn.invalid-qualifier` | A qualifier is not empty                                                                                                                                       |
| `leyyo.widecolumn.invalid-range`     | A scan takes after or start, not both / A scan takes a prefix or a range of keys, not both / The start of a scan comes before its end                          |
| `leyyo.widecolumn.invalid-table`     | A table needs a name                                                                                                                                           |
| `leyyo.widecolumn.invalid-timestamp` | The timestamp of a write is a whole number of milliseconds since the epoch, from 1                                                                             |
| `leyyo.widecolumn.invalid-ttl`       | A time to live is a whole number of seconds from 1                                                                                                             |
| `leyyo.widecolumn.invalid-versions`  | A number of versions is a whole number from 1                                                                                                                  |
| `leyyo.widecolumn.missing-options`   | A wide-column setup needs .configure(...) before .attach()                                                                                                     |
| `leyyo.widecolumn.no-cell-ttl`       | \<driver> (\<name>) has no time to live per write                                                                                                              |
| `leyyo.widecolumn.no-family-ttl`     | \<driver> (\<name>) has no time to live per family                                                                                                             |
| `leyyo.widecolumn.no-scan`           | This wide-column database keeps no key order; read rows by key or through native                                                                               |
| `leyyo.widecolumn.no-timestamps`     | \<driver> (\<name>) sets the time of a write itself and keeps no timestamp a caller can give or read                                                           |
| `leyyo.widecolumn.no-versions`       | \<driver> (\<name>) keeps one version of a cell                                                                                                                |
| `leyyo.widecolumn.not-found`         | No wide-column connection of this name                                                                                                                         |
| `leyyo.widecolumn.not-open`          | The native client exists once the connection is open                                                                                                           |
| `leyyo.widecolumn.too-many-keys`     | findMany reads at most 1000 keys, not \<unique.length> / putMany writes at most 1000 rows, not \<rows.length>                                                  |
| `leyyo.widecolumn.unsupported-scope` | \<driver> (\<name>) does not run with the connection scope \<scope>                                                                                            |
| `leyyo.widecolumn.wrong-class`       | The wide-column connection of this name is of another class                                                                                                    |

## Literals

| Type                        | List                             | Values               |
| --------------------------- | -------------------------------- | -------------------- |
| `WidecolumnConnectionScope` | `WidecolumnConnectionScopeItems` | `process`, `request` |

<!-- lists:end -->
