# leyyo/widecolumn-mono design

Status: agreed and written, 2026-11-07. The decisions are in section 11.

## 1. Goal and scope

Named connections to wide-column databases, set up the same way for every database and handed to
the application through DI. It is the sibling of leyyo/sql-mono and leyyo/columnar-mono and
follows their shape:

- one setup chain per database, with the same Leyyo options for all of them,
- named connections, opened on their first call (at bootstrap when eager) and closed at shutdown,
- one row model for every database: tables of rows sorted by key, each row with cells in column
  families; `find`, `put`, `delete`, `scan`, `createTable`, `dropTable`,
- the driver's own client (`native`) for everything else, and CQL through `execute` on Cassandra,
- one set of error classes, mapped from every driver's errors,
- a memory database (`prv.6.8`) and the shared driver tests.

Out of scope, for good or for now:

- **Environment variables.** The application reads its config and passes the values.
- **Mappers and schemas of values.** A cell holds a text or bytes; the application encodes
  numbers, JSON and the like.

Document stores (DynamoDB, Firestore, ...) are in leyyo/document-mono, analytical databases in
leyyo/columnar-mono.

## 2. Not providers

Databases are not providers (`prv.6.1`):

| sql-mono     | widecolumn-mono     | Role                                                                       |
| ------------ | ------------------- | -------------------------------------------------------------------------- |
| `SqlBase`    | `WidecolumnBase`    | abstract base of a connection; drivers extend it                           |
| `SqlSetup`   | `WidecolumnSetup`   | the setup chain, ending with `.attach()`                                   |
| `sqls`       | `widecolumns`       | the pool of attached connections, by name (`prv.6.4`)                      |
| `SqlHost`    | `WidecolumnHost`    | joins the lifecycle: opens the eager ones at bootstrap, closes at shutdown |
| `@InjectSql` | `@InjectWidecolumn` | lazy accessor over the pool                                                |

## 3. Packages

| Folder                 | Package                       | Library                                   | Runs          |
| ---------------------- | ----------------------------- | ----------------------------------------- | ------------- |
| `workspaces/base`      | `@leyyo/widecolumn`           | none; the memory database                 | in process    |
| `workspaces/cassandra` | `@leyyo/widecolumn-cassandra` | `cassandra-driver`                        | cluster, CQL  |
| `workspaces/bigtable`  | `@leyyo/widecolumn-bigtable`  | `@google-cloud/bigtable`                  | cloud, gRPC   |
| `workspaces/hbase`     | `@leyyo/widecolumn-hbase`     | none: the REST server through @leyyo/http | cluster, HTTP |
| `workspaces/azure`     | `@leyyo/widecolumn-azure`     | `@azure/data-tables`                      | cloud, HTTP   |

- All `x-be-component`, `x-mr-child`. No `widecolumn-types` and no `widecolumn-contracts`.
- `@leyyo/core` and `@leyyo/widecolumn` are peer dependencies of every driver.
- A driver is the only package that installs its library (`prv.3.2`); it loads it when a
  connection opens and re-exports it only from its `/sdk` entry (decision 14).
- `@leyyo/widecolumn-cassandra` covers every database of the Cassandra protocol: ScyllaDB, Amazon
  Keyspaces, Azure Cosmos DB for Apache Cassandra, DataStax Astra. `@leyyo/widecolumn-azure`
  covers Azure Cosmos DB for Table too.

## 4. Setup

Every driver follows the leyyo `dsr` rule: `Widecolumn{Driver}.create(name?)`, one
`.configure(...)` with the options or the config, an optional `.native(...)` with the library's
own options, `.attach()`.

```ts
WidecolumnCassandra.create().configure(WIDECOLUMN_CASSANDRA_CONFIG).attach(); // WIDECOLUMN_CASSANDRA_*
WidecolumnCassandra.create('profiles')
  .configure({ contactPoints: ['cassandra:9042'], localDataCenter: 'dc1', keyspace: 'app' })
  .native({ sslOptions })
  .attach();

WidecolumnBigtable.create('events').configure({ projectId, instanceId }).attach();
WidecolumnHbase.create('logs').configure({ url: 'http://hbase-rest:8080' }).attach();
WidecolumnAzure.create('carts').configure({ connectionString }).attach();
```

- `create(name?)`: kebab-case, unique among all wide-column connections; `main` without one. A
  connection of another name reads `WIDECOLUMN_{DRIVER}_{NAME}_*` from the config.
- `.configure(...)` is required: the options, or the config's token, class or an arrow returning
  it, read and checked at bootstrap after the config is loaded.
- `.native(...)`: what no environment variable carries (TLS objects, credential objects, client
  settings); the options win over it, with a warning. HBase has none.
- Options that hold objects or functions (HBase's `tokenProvider`, `basicAuth`, `headers`;
  Azure's `credential`) only code gives; their configs are `WidecolumnHbaseConf` and
  `WidecolumnAzureConf`.
- `.attach()`: creates the connection, adds it to the pool and returns it. Nothing connects, and
  no config is read, before bootstrap; then `WidecolumnHost` checks the config and opens the eager
  connections, and any other opens on its first call (decision 14).

## 5. Common options

```ts
interface WidecolumnOptions {
  timeoutMs?: number; // per operation: Cassandra readTimeout, Bigtable gax timeout, HTTP timeout, Azure abort signal
  maxScanRows?: number; // the highest `limit` of a scan
}
```

Every driver's options extend it, and every config has `WIDECOLUMN_{DRIVER}_TIMEOUT_MS` (and
`_MAX_SCAN_ROWS` where the driver scans). The defaults are `WIDECOLUMN_LIMIT_DEFAULTS` (`dsr.10.3`):
ceilings that only stop waiting or reading without end, `0` turns each off.

- `timeoutMs`: 5 minutes for Bigtable and Azure. Cassandra keeps the driver's own `readTimeout`
  (12 s) and HBase the limit of the http-client provider when it is missing, since both already
  bound every request; `0` turns Cassandra's off, while HBase's provider always keeps one.
- `maxScanRows`: 100 000; a scan with a larger `limit` is lowered to it (`g:pag.2.7`: a value
  out of range is corrected, never refused) and a warning is logged once per connection; a larger
  range is read in parts (`start` after the last key).
- Cassandra's `execute` reads every page of its result, up to `executeMaxRows` (100 000); a larger
  result fails with `WidecolumnQueryError` instead of coming back cut off.

`WidecolumnHost` closes every connection at shutdown; one that fails to close is logged as a
warning with its name, and the others still close.

## 6. DI and the pool

```ts
widecolumns.get('profiles');
widecolumns.get(WidecolumnCassandra, 'profiles'); // typed `native` and `execute`

@Injectable()
class ProfileService {
  @InjectWidecolumn('profiles')
  accessor db!: WidecolumnBase;
}
```

`WidecolumnHost` checks the config of every connection at bootstrap, opens the eager ones then
(a required one that fails stops the start), leaves the others for their first call (decision 14)
and closes them at shutdown. Every connection gets a non-critical health check in `healthChecks` of
`@leyyo/core`, `widecolumn-<name>`, which runs `ping()`, and `widecolumnMetrics` measures the
operations through `metricFactory` of `@leyyo/core`
(`widecolumn_operations_total{connection, op, result}`,
`widecolumn_operation_duration_seconds{connection, op}`); `@leyyo/app-infra` plugs into both when
the application imports it.

## 7. The row model

```ts
await db.createTable('users', ['profile', 'stats']);
await db.put('users', 'user-1', { profile: { name: 'Ada' }, stats: { visits: '3' } });
await db.find('users', 'user-1'); // { key, cells: { profile: { name: 'Ada' }, stats: { visits: '3' } } }
await db.find('users', 'user-1', { columns: ['profile:name'], as: 'bytes' });
await db.delete('users', 'user-1', ['stats']); // the family; ['profile:name'] a column; none: the row
await db.scan('users', { prefix: 'user-', limit: 50, columns: ['profile'] });
await db.scan('users', { start: 'user-1', end: 'user-5' }); // start inclusive, end exclusive
```

- A value is a text (UTF-8) or bytes; reads give text, or bytes with `as: 'bytes'`.
- A column is `family` or `family:qualifier`; a family name has no `:`.
- `put` adds cells and overwrites only its own; one `put` is one atomic write of the row where
  the database writes a row so (all four do, Azure up to 100 cells and 4 MiB of payload).
- Reads give the latest value of a cell. A family keeps one version unless `createTable` says
  more, and a write may carry a timestamp and a time to live, where the database has them
  (decision 16).
- `scan` reads rows in the order of the UTF-8 bytes of their keys, at most `limit` (100 by
  default, at most `maxScanRows`); rows without cells of the columns asked for are left out.
- The base checks the arguments (`DeveloperError`s with `leyyo.widecolumn.*` keys), encodes and
  decodes the values, and filters the cells again after the driver.

How each database holds the model:

| Database  | Row                                   | Cell                                            | `scan`  |
| --------- | ------------------------------------- | ----------------------------------------------- | ------- |
| memory    | a map entry                           | a list of versions                              | yes     |
| Cassandra | a partition of a table of fixed shape | a clustering row `(family, qualifier)`          | refused |
| Bigtable  | a row                                 | a cell, its versions by the family's GC rule    | yes     |
| HBase     | a row                                 | a cell, its versions by the family's `VERSIONS` | yes     |
| Azure     | a partition (`PartitionKey`)          | an entity, `RowKey` `family:qualifier`          | yes     |

## 8. Errors

One class per kind (`err.1.2`), in `@leyyo/widecolumn`; no class carries a code (`err.1.1`).

| Class                           | Extends                   | When                                                           |
| ------------------------------- | ------------------------- | -------------------------------------------------------------- |
| `WidecolumnUnavailableError`    | `ServiceUnavailableError` | the server cannot be reached, the connection broke             |
| `WidecolumnAuthenticationError` | `BaseError` (500)         | the credentials were refused or have no right: a setup problem |
| `WidecolumnTimeoutError`        | `GatewayTimeoutError`     | one operation timed out, too few replicas, aborted             |
| `WidecolumnQuotaError`          | `TooManyRequestsError`    | a rate limit, a quota, throttling of the server (429)          |
| `WidecolumnQueryError`          | `BaseError`               | an unknown table or family, a wrong key, value or CQL          |
| `WidecolumnDatabaseError`       | `BaseError`               | any other failure of the database or its library               |

Params: `connection` (the connection name), `driver` (its `tech`) and `op` (`find`, `put`, `delete`, `scan`,
`createTable`, `dropTable`, `ping`, `connect`, `close`, `execute`). Never the values of the cells.

Only `WidecolumnUnavailableError` marks an optional connection down (2026-11-14); the other
classes fail that call only. Throttling is a 429 (`WidecolumnQuotaError` extends
`TooManyRequestsError`), never a 504 or a 503: the user's decision of 2026-11-15 for every leyyo
package; before, it was a 504 like a timeout. A timeout stays a 504; neither marks a connection
down. Cassandra's `execute` is measured and reported like the
row methods (the operation `execute`).

## 9. Tests

- `@leyyo/widecolumn/testing` ships the memory database (`WidecolumnMemory`), `@leyyo/widecolumn-testing`
  the shared suite (`widecolumnSuite`, a dev dependency next to Vitest); the suite runs against the memory database always.
- HBase runs it always against a fake REST server in memory, and against a server with
  `WIDECOLUMN_HBASE_URL`.
- Cassandra (`WIDECOLUMN_CASSANDRA_CONTACT_POINTS`), the Bigtable emulator
  (`WIDECOLUMN_BIGTABLE_API_ENDPOINT` with `_INSTANCE_ID`), Bigtable (`_INSTANCE_ID` without an
  endpoint) and Azure (`WIDECOLUMN_AZURE_CONNECTION_STRING`) run it when set (`dsr.7.1`).
- The suite takes `gaps`, tests a target skips with a reason: Cassandra and Azure do not check
  families, the Bigtable emulator answers an unknown family with `INTERNAL`.
- First run, 2026-11-07: memory, the Bigtable emulator, Azurite and ScyllaDB 6.2 (for
  `-cassandra`; Cassandra 5 did not fit the memory of the local Docker) pass; HBase on its fake
  REST server.

## 10. Phases

One phase: the base with the memory database and the four drivers together, so the base is shaped
by databases that differ (`prv.4.1`): a query language with no key order (Cassandra), gRPC
(Bigtable), REST (HBase) and an entity store (Azure).

## 11. Decisions

Taken on 2026-11-07:

1. **The row model, with `native`.** The common API is the model Bigtable, HBase and Azure Tables
   share (rows by key, cells by family and qualifier), not CQL; Cassandra holds it in tables of a
   fixed shape and keeps CQL in its own `execute`.
2. **Drivers.** Cassandra, Bigtable, HBase and Azure Table Storage; Alibaba Tablestore later.
3. **HBase over REST.** Node.js has no maintained Thrift or native HBase client, so the driver
   calls the REST server through `@leyyo/http` (`prv.6.2`), a third party of `HttpClient`: no
   correlation id, credentials only from `tokenProvider` or `basicAuth`.
4. **No scan on Cassandra.** Its partitioner orders rows by a hash of the key; `hasScan` is
   `false` and the base refuses `scan` (`leyyo.widecolumn.no-scan`), as columnar-mono refuses
   `insert` with `hasInsert`.
5. **Cassandra's table shape.** `(key text, family text, qualifier text, value blob, PRIMARY KEY
((key), family, qualifier))`: a row is a partition, so a `put` (an unlogged batch of one
   partition) is atomic and isolated. The keyspace is required and never created by the driver.
   A read of a row follows the driver's `pageState` through every page of the partition (5000
   cells a page): one `execute` gives only the first page, and a wider row was cut off silently
   before (2026-11-15).
6. **Azure's entities.** One entity per cell: `PartitionKey` the row key, `RowKey`
   `family:qualifier`, the bytes in `value` (64 KiB at most). `/ \ # ?`, the control characters
   and `%` are escaped as `%XX` in keys, which the service does not take.
7. **One version per cell.** `createTable` sets one version per family on Bigtable and HBase;
   reads take the latest cell everywhere. Since 2026-12-23 a family may keep more (decision 16);
   one version stays the default.
8. **Families checked where the database knows them.** Bigtable, HBase and the memory database
   refuse an unknown family with `WidecolumnQueryError`; Cassandra and Azure keep any family.
9. **Memory implementation in the base** (`prv.6.8`): `WidecolumnMemory` in
   `@leyyo/widecolumn/testing`; there is no embedded wide-column engine to stand in for it.
10. **Names.** The Azure driver is `@leyyo/widecolumn-azure`, its class `WidecolumnAzure` (the
    cloud's name, `prv.2.9`; `dsr.2.2` since 2026-11-08); Bigtable keeps its product name, `@leyyo/widecolumn-bigtable`,
    as in `workspaces.md`.
11. **Metrics** (2026-11-07; through `metricFactory` of `@leyyo/core` since 2026-11-16, no longer
    through `@leyyo/app-infra`). `widecolumn_operations_total{connection,
op, result}` and `widecolumn_operation_duration_seconds{connection, op}`, measured in the base
    around `connect`, `create-table`, `drop-table`, `find`, `put`, `delete`, `scan`, `put-if`,
    `delete-if` and `ping`, so every driver has them; `ping` is its own `op`, as in columnar-mono.
    `result` is `ok`, `not-found` (a `find` without a row) or `error`; a check-and-set
    (`putIf`, `deleteIf`) whose cell held something else answers `false` and counts as `ok`, so
    there is no `conflict`. The labels never hold a table, a key or a value (`inf.4.3`).
12. **Hooks** (2026-11-08, `docs/hooks.md` of leyyo/common-mono). `widecolumns.hook(hookOrTransport,
options?)` attaches a `WidecolumnHook` (`= SourceHook`) or a transport; the base tells them `opened`
    after a connection opened and `closed` after it closed (channels `widecolumn.opened`,
    `widecolumn.closed`), with the secrets of the driver's config as digests.
13. **Throttling is a 429** (the user, 2026-11-15). A rate limit, a quota or throttling of the
    database (Cassandra's overloaded, Bigtable's `RESOURCE_EXHAUSTED`, HBase's quota exceptions,
    Azure's 429 and `ServerBusy` 503) is `WidecolumnQuotaError`, a `TooManyRequestsError` (429),
    in every leyyo package; never a 504 and never a 503. A timeout stays `WidecolumnTimeoutError`
    (504). Neither marks a connection down; only `WidecolumnUnavailableError` does.
14. **Open on the first call** (2026-11-27, broker-308, `dsr.3.8`). A connection opens on its first
    call, not at bootstrap: `WidecolumnHost` reads and checks the config of every connection at
    bootstrap and registers it with `connections` of `@leyyo/core` (`direction` `outbound`,
    `isEager`); an eager one opens then, any other is idle until `measure` of the base opens it
    (`connection.ensureOpen()`, concurrent first calls share one open). The health check of an idle
    connection is `UP` with `connection: idle`. Which connection is eager: `WIDECOLUMN_EAGER`
    (`WidecolumnConfig`, `WIDECOLUMN_CONFIG`) wins; else its own `eager` (option, or
    `WIDECOLUMN_{DRIVER}_EAGER`, `WIDECOLUMN_{DRIVER}_{NAME}_EAGER`); else `static defaultEager`,
    `false`, `true` for the memory database, which opens nothing real. The drivers load their
    library in `open` with `await import(...)` and re-export it only from
    `@leyyo/widecolumn-{cassandra,bigtable,azure}/sdk`; the main entries no longer export
    `cassandra`, `bigtable` or `azureTables` (breaking). Errors of the library are mapped by their
    `name`, so mapping needs no loaded library. `.native` before the open throws
    `leyyo.widecolumn.not-open`. The migrations and seeds that run at start open only the
    connections they have steps for.
15. **Counters** (2026-12-18, todo widecolumn-3). `increment(table, key, column, by)` keeps a
    counter as a signed 64-bit big-endian integer (`widecolumnCounter`), the form of Bigtable's
    `ReadModifyWriteRow` and of HBase's longs, and gives the new value as a `bigint`. Bigtable adds
    in the database (`incrementCell` of the driver); the base's `incrementCell` reads the cell and
    writes the sum with `writeRowIf` on the value read, at most `MAX_INCREMENT_ATTEMPTS` (50) times,
    then `WidecolumnTimeoutError`. Cassandra keeps the cell in its table of fixed shape (a counter
    table of its own would need a second table per table) and HBase's REST server has no
    increment. Bigtable's library turns every 8-byte cell into a number even with `decode: false`;
    the driver writes those 8 bytes back as they were.
16. **Timestamps, versions and time to live** (2026-12-23, todo widecolumn-1 and widecolumn-2). One
    contract in the base; a driver says what its database has with four flags, as `hasScan` does
    (`prd.5.5`), and the base refuses the rest with a `DeveloperError` before the driver is called.
    Nothing is ever left out silently.

    ```ts
    await db.createTable('rides', ['profile', { name: 'log', maxVersions: 3, ttlSeconds: 86_400 }]);
    await db.put('rides', key, cells, { timestampMs: startedAt, ttlSeconds: 3600 });
    await db.putMany('rides', rows, { timestampMs: startedAt });
    await db.findVersions('rides', key, { columns: ['log'], maxVersions: 2 });
    // { key, cells: { log: { line: [{ value, timestampMs }, ...] } } }, the newest first
    ```

    | Flag            | What it allows                                   | Refused with                     | memory | Cassandra | Bigtable | HBase | Azure |
    | --------------- | ------------------------------------------------ | -------------------------------- | ------ | --------- | -------- | ----- | ----- |
    | `hasTimestamps` | `timestampMs` of `put`/`putMany`, `findVersions` | `leyyo.widecolumn.no-timestamps` | yes    | yes       | yes      | yes   | no    |
    | `hasVersions`   | `maxVersions` above 1 of a family                | `leyyo.widecolumn.no-versions`   | yes    | no        | yes      | yes   | no    |
    | `hasCellTtl`    | `ttlSeconds` of `put`/`putMany`                  | `leyyo.widecolumn.no-cell-ttl`   | yes    | yes       | no       | no    | no    |
    | `hasFamilyTtl`  | `ttlSeconds` of a family                         | `leyyo.widecolumn.no-family-ttl` | yes    | no        | yes      | yes   | no    |
    - **Units.** `timestampMs` is milliseconds since the epoch, a whole number from 1 to
      `MAX_TIMESTAMP_MS` (its microseconds stay a safe integer); the drivers send microseconds to
      Cassandra and Bigtable, milliseconds to HBase. `0` is refused: the Bigtable library reads it
      as "now". `ttlSeconds` is whole seconds from 1 to `MAX_TTL_SECONDS` (20 years, the most
      Cassandra takes): seconds, not milliseconds, since no database counts a time to live finer.
    - **A time to live of 0 is refused** (`leyyo.widecolumn.invalid-ttl`), unlike the limits of the
      options where `0` turns a limit off: Cassandra reads `USING TTL 0` as "no limit", an age of 0
      elsewhere means "gone at once". No limit is said by leaving it out.
    - **Two kinds of time to live, two clocks.** A family's counts from the timestamp of each cell
      (Bigtable's `age`, HBase's `TTL`), so a cell written with an old timestamp may be past its
      time at once; a write's counts from the moment of the write (Cassandra's `USING TTL`),
      whatever timestamp it carries. The memory database does both the same way.
    - **Cassandra** keeps one version of a cell: `findVersions` gives that one with its
      `WRITETIME`. Its table of fixed shape holds every family, so there is no place for a rule per
      family: `maxVersions` above 1 and a family's `ttlSeconds` are refused (a table default TTL
      would be the same for all families; writing a family's TTL into every `put` would need the
      rule stored somewhere and read on each write). `putIf` and `increment` take no options:
      Cassandra refuses a timestamp on a conditional statement.
    - **Bigtable** has no time to live per write. A family's rule is `versions`, or the union of
      `versions` and `age`. Its garbage collection is eventual (up to a week), so the driver reads
      the rules of a table once per connection (`GetTable` of the admin API; forgotten when the
      connection creates or drops the table, or closes) and leaves out of `find`, `findMany`, `scan`
      and `findVersions` every version past the number and every cell past the age, by the clock of
      the process; the check of `putIf` and `deleteIf` gets a time range filter, so a cell past its
      age counts as missing. Not filtered: `increment` (it adds in the database), a rule the driver
      did not write (an intersection, a nested rule), and a table whose rules cannot be read
      (`PERMISSION_DENIED`: a warning once, the database's answer as it is). The emulator of the
      catalog collects no garbage on a write, so its suite exercises this filter.
    - **HBase** leaves versions past `VERSIONS` and cells past `TTL` out of every read itself, so
      the driver filters nothing; `findVersions` asks with `?v=`. Its REST server has no time to
      live per write.
    - **Azure Table Storage** has none of the four: an entity has only the service's own
      `Timestamp`, which a caller cannot set, one version and no expiry.
    - **Clock skew.** A caller's timestamp competes with the clocks of the servers and of other
      writers: the newest timestamp is the value, so a write with an older one than the cell holds
      is kept as an older version, or dropped where one version is kept, and never becomes the
      value; a timestamp in the future hides every later write without one until that time. A
      delete removes every version on Bigtable, HBase and the memory database; on Cassandra a
      delete is a tombstone at the time of the delete and leaves a cell with a later timestamp
      alive. Two writes with one timestamp: the later replaces the earlier on Bigtable, HBase and
      memory; on Cassandra the greater value wins. Writes without a timestamp inside one
      millisecond are one version. A table should take its timestamps from one source: all from
      the callers, or all from the database.
    - **A table that exists stays as it is**, also its versions and time to live: `createTable`
      changes no family. Changing them is the work of a migration through `native`.
    - **Only one row.** `findVersions` reads one key; versions of many keys or of a scan are not
      offered (no caller yet).
    - The driver methods: `makeTable` gets `WidecolumnRawFamily[]`, `writeRow` and `writeRows` a
      `WidecolumnRawWrite`, and every driver implements `readVersions` (a stub where `hasTimestamps` is `false`, as `scanRows` where `hasScan` is). The metrics
      count `find-versions` as its own operation.

## A prefix scan of HBase is a key range (2026-12-23, widecolumn-188)

- The first run of the contract suite on a real HBase (2.1.2, `ly-hbase`, the REST server) failed
  widecolumn-t46: `scan(table, { prefix: 'b-' })` gave `b-1`, `b-2` and `c-1`. The driver was
  wrong, and its fake REST server with it: the driver sent the scanner's own prefix
  (`GET /<table>/b-*`), which the fake read as a filter. The real server takes that prefix only as
  the first row (when no `startrow` is given) and reads on to the end of the table; it adds a
  prefix filter only when the request has a `filter` parameter too. Checked on the server:
  `b-*` gives `b-1, b-2, c-1`; `b-*` with `endrow=b.` or `*` with `startrow=b-&endrow=b.` gives
  `b-1, b-2`; a range without rows answers 200 with an empty cell set, not 404.
- The driver now always scans `/<table>/*` and sends a prefix as `startrow` = the prefix and
  `endrow` = the first key after its keys, as it already did for a prefix with `after`. A key
  range does not depend on the server's version; a `filter=PrefixFilter(...)` would (decision of
  the agent). A 404 for an empty range is still read as no rows.
- The fake REST server answers as HBase 2.1.2 does: the path prefix is the first row only, an
  empty range is `200 {"Row":[]}`, keys compare by their UTF-8 bytes. With the old driver the fake
  suite now fails widecolumn-t46 as the real server did. widecolumn-t189 checks the request.
- Siblings: Azure Table Storage already sends a key range; Bigtable passes the prefix to its
  library, which reads it as a range (passed on the emulator in the same run); Cassandra has no
  scan.
- Not changed: the first key after a prefix is its last UTF-16 unit plus one (`_after`, the same in
  the Azure and Bigtable drivers), which is not the next key in UTF-8 byte order for a prefix that
  ends at U+D7FF or U+FFFF.

## A connection attached after `WidecolumnHost.connect` ran (2026-12-23, record-39)

- A connection attached after `WidecolumnHost.connect` ran (decided by proposal 2026-12-23, by the
  session that works the todo, not by the user yet; record-39 of leyyo/common-mono; the same design
  as `CacheHost` of cache-mono and `SearchHost` of search-mono): the host opens what is attached
  late, instead of the application declaring `before: [WidecolumnHost]` on its hook (which works,
  and stays allowed). Before, such a connection was never registered with `connections`, had no
  health check, was never opened when eager, and its first call failed as unavailable. The pool
  tells the host of every attach through the pool's own watch, `widecolumns.$leyyo.watch`
  (`createAttachWatch` of `@leyyo/core` 2.0.269, the floor of `@leyyo/widecolumn` since; the host
  watches from the moment it took its list until its shutdown hook). The host registers it with
  `connections` in the attach itself, so its first call opens it (one shared open) whichever hook
  uses it first, and gives it its health check, `widecolumn-<name>`; reading its config and
  `connections.start` (the open of an eager one) run in the background.
  `WidecolumnHost.connectLate`, a hook of `ready` and of `verify` (after every ready hook), waits
  for them and throws the first failure, so a wrong config or an eager required one that cannot open
  fails the start with its own error, never silently. After `verify` nothing waits: the failure is
  logged as an error (`A wide-column connection attached after the start failed`) and the call fails
  with it; the next one tries again. The shutdown hook closes everything attached, late ones
  included, and ends the watch: one attached after it is not opened. Not covered: a host that is
  itself first loaded inside a hook (a plain `import()` with no static import of `@leyyo/widecolumn`
  anywhere) has no bootstrap hook in that start, so nothing watches. Known limit, kept on purpose
  (record-39): a connection attached while the application runs gets no decorated classes; what the
  start binds to the connections it finds is not bound again. Tests: widecolumn-t195 …
  widecolumn-t197 (`workspaces/base/test/late-attach.test.ts`, on the fake driver).
- A connection attached after a pass of the migrate hosts ran is warned of (decided by proposal
  2026-12-23, by the session that works the todo, not by the user yet; record-39, its first
  sub-item; the key shape of `leyyo.sql.migrate.late.source` of sql-mono).
  `WidecolumnMigrateHost.migrate` and `WidecolumnSeedHost.seed` are one bootstrap pass each, with no
  late pass: a connection attached after `migrate` ran gets no migrations in that start, one
  attached after `seed` ran no seeds either. That is still so; what changed is that it is no longer
  silent: `WidecolumnMigrateHost.migrate` (not in a task) observes the pool's watch (`observe` of
  `AttachWatch`, `@leyyo/core` 2.0.270, the floor of `@leyyo/widecolumn-migrate` since: told after
  `WidecolumnHost` took the connection, cannot refuse or break the attach), and an attach after a
  pass logs the developer warning `leyyo.widecolumn.migrate.late.source` (`skipped`, `hint`, `fix`),
  once per name: `skipped` names `migrations` when `WIDECOLUMN_MIGRATE_ON_START` is on and the
  migrate pass ran, `seeds` when `WIDECOLUMN_SEED_ON_START` is on and the seed pass ran. So one
  attached in a bootstrap hook between the two passes is warned of its migrations only: it still
  gets its seeds, unmigrated. Not a warning when nothing is skipped: the check of the history alone
  (`WIDECOLUMN_MIGRATE_SHOULD_CHECK`, on by default) would make every application that attaches at
  runtime warn, for a step that only warns itself. The warning opens nothing and counts no pending
  steps (that needs the history, so an open connection); the fix it names is
  `widecolumnMigrate.migrate(['--<tech>', name])` (and `seed`) after the attach, or attaching before
  the host (`@OnBootstrap({ before: [WidecolumnHost] })`). Unlike sql, document and search there is
  no late pass that runs the steps of one attached inside a later hook; that stays open in
  record-39. `WidecolumnHost`'s `unwatch()` at shutdown ends the observer. No test id was reserved
  for it: it is asserted inside an existing test of `workspaces/migrate/test/migrate.test.ts`.
  Changed the next day (below): only one attached while the application runs is still warned of.
- A connection attached after `WidecolumnMigrateHost.migrate` ran gets its steps in the same start
  (decided by proposal (2026-12-24); record-39 of leyyo/common-mono). Before, one attached in a
  later bootstrap hook still got its seeds, on a schema that was never migrated. `createStartRuns`
  of `@leyyo/migrate` remembers which connections had their steps, and the hosts only call it:
  `WidecolumnMigrateHost.migrate` runs the first pass, `WidecolumnSeedHost.seed` (end of bootstrap)
  first migrates (or checks) what was attached since, whether the seeds are on or not, and
  `WidecolumnMigrateHost.finish` (`@OnVerify`) does both for what a ready hook attached, before the
  application counts as running. The lock, the history, `WIDECOLUMN_MIGRATE_SHOULD_CHECK` and a
  failing step (it stops the start) are those of an early connection, since every pass goes through
  `migrateRunner`. Without a late connection a later pass reads the list and nothing else. In a task
  all three do nothing: the task runs after the bootstrap stage, over everything attached by then.
  While the application runs nothing runs by itself, since no start is left to fail; the warning
  `leyyo.widecolumn.migrate.late.source` stays for it. The logic is in `@leyyo/migrate` and not
  here, one copy for the areas (widecolumn-t199, widecolumn-t200).
- An optional connection that is down at start stops nothing (2026-12-24; `createStartRuns` of
  `@leyyo/migrate` 2.0.32, the floor of the migrate package). Before, its failed run stopped a start
  with `WIDECOLUMN_MIGRATE_ON_START`, although `.optional()` promises the opposite. The others get
  their steps; its own run on its return (`Connection.onRestore`), migrations before seeds. The
  optional state is read from `connections` under the area name `widecolumn`, the one
  `WidecolumnHost` registers with (widecolumn-t201, widecolumn-t202).
